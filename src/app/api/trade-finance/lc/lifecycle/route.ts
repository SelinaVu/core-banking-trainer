import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { LcLifecycleRequestSchema, serializeGlEntries, type GlEntryInput } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import {
  computeLcSettlementAmounts,
  validateLcAmendUcp600,
  validateLcDocumentUcp600,
} from "@/engines/rules/ucp600-engine";
import {
  generateMt202,
  generateMt707,
  generateMt734,
  generateMt756,
  isValidSwiftBic,
} from "@/engines/swift/mt700-generator";
import {
  buildLcAmendEntries,
  buildLcOffBalanceReleaseEntries,
  buildLcSettlementEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

async function ensureUniqueTxRef(classroomId: string, baseRef: string): Promise<string> {
  let candidate = baseRef;
  let counter = 1;
  while (
    await prisma.transaction.findUnique({
      where: { classroomId_txRef: { classroomId, txRef: candidate } },
    })
  ) {
    counter += 1;
    candidate = `${baseRef}-${counter}`;
  }
  return candidate;
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được khởi tạo nghiệp vụ vòng đời L/C." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = LcLifecycleRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu nghiệp vụ L/C không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;
    const attemptId = await resolveActiveAttemptId(
      classroomId,
      session.user.id,
      session.user.role,
      body?.attemptId,
    );

    return await withClassroomWriteLock(classroomId, async () => {
    const lcDoc = await prisma.tradeFinanceDoc.findFirst({
      where: { id: input.lcDocId, classroomId, docCategory: "IMPORT_LC" },
      include: { customer: true },
    });
    if (!lcDoc || lcDoc.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Không tìm thấy hồ sơ Import L/C đang ở trạng thái ACTIVE." },
        { status: 400 },
      );
    }

    const lcData = JSON.parse(lcDoc.dataJson) as Record<string, unknown>;
    const currency = lcDoc.currency;

    let fxMidRate = 1n;
    if (currency !== "VND") {
      const fx = await prisma.fxRate.findUnique({
        where: { classroomId_currency: { classroomId, currency } },
      });
      fxMidRate = fx?.midRateMinor ?? 25400n;
    }
    const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);

    // =========================================================================
    // 1. LC-AMD: Amendment (MT707 + Off-balance Delta + Amend Fee)
    // =========================================================================
    if (input.operation === "AMEND") {
      const newAmountMinor = toMinorUnits(input.newAmountDisplay, currency);
      const tolPlus = Number(lcData.tolerancePlusPct ?? 0);
      const amendFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.amendFeeDisplay, currency);
      const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);

      const check = validateLcAmendUcp600({
        oldOffBalanceMinor: lcDoc.outstandingMinor,
        newAmountMinor,
        tolerancePlusPct: tolPlus,
        newLatestShipmentDate: input.newLatestShipmentDate,
        newExpiryDate: input.newExpiryDate,
        amendFeeMinor,
        waiveCharges: input.waiveCharges,
        amortCharges: input.amortCharges,
      });

      if (!check.valid) {
        return NextResponse.json(
          { error: check.violations[0]?.messageVi ?? "Tu chỉnh L/C vi phạm UCP 600.", violations: check.violations },
          { status: 400 },
        );
      }

      const chargeAcct = input.chargeAccountId
        ? await prisma.account.findFirst({ where: { id: input.chargeAccountId, classroomId } })
        : await prisma.account.findFirst({
            where: { classroomId, customerId: lcDoc.customerId, accountType: "CASA", currency, status: "ACTIVE" },
          });

      const amendSubFee = amendFeeMinor + cableFeeMinor;
      if (amendSubFee > 0n) {
        const amendTotalDebit = amendSubFee + (amendSubFee * 10n) / 100n;
        if (
          !chargeAcct ||
          chargeAcct.status !== "ACTIVE" ||
          chargeAcct.accountType !== "CASA" ||
          chargeAcct.customerId !== lcDoc.customerId ||
          chargeAcct.currency !== currency
        ) {
          return NextResponse.json(
            {
              error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu phí tu chỉnh L/C (hoặc bật Miễn phí để trình L3).`,
            },
            { status: 400 },
          );
        }
        if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < amendTotalDebit) {
          return NextResponse.json(
            { error: `Số dư khả dụng tài khoản ${chargeAcct.accountNo} không đủ để thu phí tu chỉnh L/C.` },
            { status: 400 },
          );
        }
      }

      const nextAmendNo = lcDoc.amendmentNo + 1;
      const txRef = await ensureUniqueTxRef(classroomId, `${lcDoc.docRef}.${nextAmendNo}`);

      const glEntries = buildLcAmendEntries({
        amendRef: txRef,
        lcRef: lcDoc.docRef,
        currency,
        offBalanceDeltaMinor: check.offBalanceDeltaMinor,
        waiveCharges: input.waiveCharges,
        amortCharges: input.amortCharges,
        chargeAccountId: chargeAcct?.id ?? null,
        chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
        amendFeeMinor,
        cableFeeMinor,
        valueDate,
      });

      if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
        return NextResponse.json({ error: "Bút toán GL tu chỉnh L/C không cân đối." }, { status: 400 });
      }

      const mt707 = generateMt707({
        lcRef: lcDoc.docRef,
        amendmentNo: nextAmendNo,
        amendDate: valueDate,
        advisingBankBic: String(lcData.advisingBankBic ?? "BKCHCNBJ45A"),
        beneficiaryName: String(lcData.beneficiaryName ?? ""),
        currency,
        amountDeltaMinor: newAmountMinor - lcDoc.amountMinor,
        newAmountMinor,
        newExpiryDate: input.newExpiryDate,
        newLatestShipmentDate: input.newLatestShipmentDate,
        narrative79: input.narrative79,
      });

      const absDeltaMinor =
        check.offBalanceDeltaMinor >= 0n ? check.offBalanceDeltaMinor : -check.offBalanceDeltaMinor;
      const amountVndEquivMinor = convertToVndMinor(
        absDeltaMinor > 0n ? absDeltaMinor : newAmountMinor,
        currency,
        fxMidRate,
      );
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: input.waiveCharges,
      });

      const payload = {
        ...input,
        lcRef: lcDoc.docRef,
        amendmentNo: nextAmendNo,
        oldAmountMinor: lcDoc.amountMinor.toString(),
        oldExpiryDate: lcDoc.expiryDate ?? "",
        oldContingentExpiryDate: lcDoc.contingentExpiryDate ?? "",
        oldLatestShipmentDate: String(lcData.latestShipmentDate ?? ""),
        oldAmortState: lcData.amortState ?? null,
        newAmountMinor: newAmountMinor.toString(),
        offBalanceDeltaMinor: check.offBalanceDeltaMinor.toString(),
        newContingentExpiryDate: check.newContingentExpiryDate,
        amendFeeMinor: amendFeeMinor.toString(),
        cableFeeMinor: cableFeeMinor.toString(),
        swiftPreview: { mt707 },
      };

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef,
            module: "IMPORT_LC",
            txType: "LC_AMD",
            currency,
            amountMinor: absDeltaMinor > 0n ? absDeltaMinor : newAmountMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative: `TU CHINH L/C ${txRef} (NEW AMT: ${input.newAmountDisplay} ${currency}, EXP: ${input.newExpiryDate})`,
            valueDate,
            status: "PENDING_L2",
            version: 1,
            payloadJson: JSON.stringify(payload),
            payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
            glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
            escalationReasonsJson: JSON.stringify(escalation.reasons),
            creatorId: session.user.id,
            attemptId,
          },
        });
        await tx.transactionReview.create({
          data: {
            transactionId: rec.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: `Trình KSV duyệt tu chỉnh L/C ${txRef} (MT707).`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "LC_AMD_CREATE",
            entityType: "Transaction",
            entityId: txRef,
            summary: `Tạo yêu cầu tu chỉnh L/C ${txRef} (MT707).`,
          },
        });
        return rec;
      });

      return NextResponse.json({ transaction: { id: created.id, txRef: created.txRef, status: created.status } }, { status: 201 });
    }

    // =========================================================================
    // 2. LC-CAN: Cancel L/C (Full Off-Balance Release + Cancel Fee)
    // =========================================================================
    if (input.operation === "CANCEL") {
      const txRef = await ensureUniqueTxRef(classroomId, `${lcDoc.docRef}-CAN`);
      const cancelFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cancelFeeDisplay, currency);
      const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);

      const chargeAcct = input.chargeAccountId
        ? await prisma.account.findFirst({ where: { id: input.chargeAccountId, classroomId } })
        : await prisma.account.findFirst({
            where: { classroomId, customerId: lcDoc.customerId, accountType: "CASA", currency, status: "ACTIVE" },
          });

      const glEntries: GlEntryInput[] = [];
      if (lcDoc.outstandingMinor > 0n) {
        glEntries.push(
          ...buildLcOffBalanceReleaseEntries({
            lcRef: lcDoc.docRef,
            currency,
            amountMinor: lcDoc.outstandingMinor,
            valueDate,
            narrative: `HUY L/C XUAT TOAN BO NGOAI BANG ${lcDoc.docRef} / ${input.cancelRemark}`,
          }),
        );
      }
      const subFee = cancelFeeMinor + cableFeeMinor;
      if (subFee > 0n) {
        const vat = (subFee * 10n) / 100n;
        if (
          !chargeAcct ||
          chargeAcct.status !== "ACTIVE" ||
          chargeAcct.accountType !== "CASA" ||
          chargeAcct.customerId !== lcDoc.customerId ||
          chargeAcct.currency !== currency
        ) {
          return NextResponse.json(
            {
              error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu phí hủy L/C (hoặc bật Miễn phí để trình L3).`,
            },
            { status: 400 },
          );
        }
        if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < subFee + vat) {
          return NextResponse.json(
            { error: `Số dư khả dụng tài khoản ${chargeAcct.accountNo} không đủ để thu phí hủy L/C.` },
            { status: 400 },
          );
        }
        glEntries.push({
          ledgerType: "ON_BALANCE",
          side: "DEBIT",
          glCode: "4211",
          accountId: chargeAcct.id,
          accountLabel: `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}`,
          currency,
          amountMinor: subFee + vat,
          valueDate,
          narrative: `PHI HUY L/C + VAT 10% / ${lcDoc.docRef}`,
        });
        if (cancelFeeMinor > 0n) {
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "7113",
            accountId: null,
            accountLabel: "7113 - Thu phí dịch vụ L/C",
            currency,
            amountMinor: cancelFeeMinor,
            valueDate,
            narrative: `PHI HUY L/C / ${lcDoc.docRef}`,
          });
        }
        if (cableFeeMinor > 0n) {
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "7119",
            accountId: null,
            accountLabel: "7119 - Thu điện phí SWIFT",
            currency,
            amountMinor: cableFeeMinor,
            valueDate,
            narrative: `DIEN PHI HUY L/C / ${lcDoc.docRef}`,
          });
        }
        if (vat > 0n) {
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "4531",
            accountId: null,
            accountLabel: "4531 - Thuế GTGT đầu ra (10%)",
            currency,
            amountMinor: vat,
            valueDate,
            narrative: `VAT 10% PHI HUY L/C / ${lcDoc.docRef}`,
          });
        }
      }

      if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
        return NextResponse.json({ error: "Bút toán GL hủy L/C không cân đối." }, { status: 400 });
      }

      const amountVndEquivMinor = convertToVndMinor(lcDoc.outstandingMinor, currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: input.waiveCharges,
      });

      const payload = {
        ...input,
        lcRef: lcDoc.docRef,
        releasedOffBalanceMinor: lcDoc.outstandingMinor.toString(),
        cancelFeeMinor: cancelFeeMinor.toString(),
        cableFeeMinor: cableFeeMinor.toString(),
      };

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef,
            module: "IMPORT_LC",
            txType: "LC_CAN",
            currency,
            amountMinor: lcDoc.outstandingMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative: `HUY L/C ${lcDoc.docRef}: ${input.cancelRemark}`,
            valueDate,
            status: "PENDING_L2",
            version: 1,
            payloadJson: JSON.stringify(payload),
            payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
            glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
            escalationReasonsJson: JSON.stringify(escalation.reasons),
            creatorId: session.user.id,
            attemptId,
          },
        });
        await tx.transactionReview.create({
          data: {
            transactionId: rec.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: `Trình KSV duyệt hủy L/C ${lcDoc.docRef} & xuất ngoại bảng.`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "LC_CAN_CREATE",
            entityType: "Transaction",
            entityId: txRef,
            summary: `Tạo yêu cầu hủy L/C ${lcDoc.docRef}.`,
          },
        });
        return rec;
      });

      return NextResponse.json({ transaction: { id: created.id, txRef: created.txRef, status: created.status } }, { status: 201 });
    }

    // =========================================================================
    // 3. LC-DOC: Register Document Presentation (No Discrepancies vs Discrepancies MT734)
    // =========================================================================
    if (input.operation === "REGISTER_DOC") {
      if (!isValidSwiftBic(input.presentorBankBic)) {
        return NextResponse.json({ error: "Mã SWIFT BIC Ngân hàng xuất trình không hợp lệ." }, { status: 400 });
      }

      const documentAmountMinor = toMinorUnits(input.documentAmountDisplay, currency);
      const existingPresentations = (lcData.presentations as unknown[] | undefined) ?? [];

      const ucpDocCheck = validateLcDocumentUcp600({
        lcAmountMinor: lcDoc.amountMinor,
        lcRemainingOffBalanceMinor: lcDoc.outstandingMinor,
        tolerancePlusPct: Number(lcData.tolerancePlusPct ?? 0),
        latestShipmentDate: String(lcData.latestShipmentDate ?? lcDoc.expiryDate ?? valueDate),
        expiryDate: String(lcDoc.expiryDate ?? valueDate),
        presentationDays: Number(lcData.presentationDays ?? 21),
        partialShipments:
          lcData.partialShipments === "NOT ALLOWED" ? "NOT ALLOWED" : "ALLOWED",
        existingDrawingsCount: existingPresentations.length,
        documentAmountMinor,
        shipmentDate: input.shipmentDate,
        docsReceivedDate: input.docsReceivedDate,
      });

      const allDiscrepancies = [
        ...ucpDocCheck.discrepancies.map((d) => `[${d.code}] ${d.messageEn}`),
        ...input.manualDiscrepancies,
      ];
      const isClean = allDiscrepancies.length === 0;
      const docSeq = String(existingPresentations.length + 1).padStart(2, "0");
      const docRef = await ensureUniqueTxRef(classroomId, `${lcDoc.docRef}-${docSeq}`);

      const discrepancyFeeMinor = isClean
        ? 0n
        : toMinorUnits(input.discrepancyFeeDisplay, currency);

      const mt734 = !isClean
        ? generateMt734({
            docRef,
            presentorBankBic: input.presentorBankBic,
            presentorRef: input.presentorRef,
            utilizationDate: input.docsReceivedDate,
            currency,
            documentAmountMinor,
            discrepancyFeeMinor,
            disposalOfDocs: input.disposalOfDocs,
            discrepancies: allDiscrepancies,
          })
        : null;

      const amountVndEquivMinor = convertToVndMinor(documentAmountMinor, currency, fxMidRate);
      // Discrepant docs require Director L3 exception review per SPEC 05 Section 4
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: false,
        isCreditException: !isClean,
      });

      const payload = {
        ...input,
        lcRef: lcDoc.docRef,
        docRef,
        documentAmountMinor: documentAmountMinor.toString(),
        traceDate: ucpDocCheck.traceDate,
        maxPresentDate: ucpDocCheck.maxPresentDate,
        isClean,
        autoDiscrepancies: ucpDocCheck.discrepancies,
        allDiscrepancies,
        swiftPreview: mt734 ? { mt734 } : {},
      };

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: docRef,
            module: "IMPORT_LC",
            txType: isClean ? "LC_DOC_OK" : "LC_DOC_ERR",
            currency,
            amountMinor: documentAmountMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative: isClean
              ? `KHAI BAO BCT HOP LE ${docRef} (${input.documentAmountDisplay} ${currency}, TRACE: ${ucpDocCheck.traceDate})`
              : `KHAI BAO BCT BAT HOP LE MT734 ${docRef} (${allDiscrepancies.length} LOI UCP 600)`,
            valueDate,
            status: "PENDING_L2",
            version: 1,
            payloadJson: JSON.stringify(payload),
            payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
            glPreviewJson: "[]",
            escalationReasonsJson: JSON.stringify(escalation.reasons),
            creatorId: session.user.id,
            attemptId,
          },
        });
        await tx.transactionReview.create({
          data: {
            transactionId: rec.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: isClean
              ? `Trình KSV kiểm soát BCT hợp lệ ${docRef} (Trace Date UCP 600: ${ucpDocCheck.traceDate}).`
              : `Trình KSV/GĐ duyệt điện từ chối MT734 cho BCT bất hợp lệ ${docRef}.`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: isClean ? "LC_DOC_OK_CREATE" : "LC_DOC_ERR_CREATE",
            entityType: "Transaction",
            entityId: docRef,
            summary: `Đăng ký BCT ${docRef} (${isClean ? "Hợp lệ" : `Bất hợp lệ ${allDiscrepancies.length} lỗi — MT734`}).`,
          },
        });
        return rec;
      });

      return NextResponse.json(
        {
          transaction: {
            id: created.id,
            txRef: created.txRef,
            status: created.status,
            isClean,
            traceDate: ucpDocCheck.traceDate,
            discrepancies: ucpDocCheck.discrepancies,
          },
        },
        { status: 201 },
      );
    }

    // =========================================================================
    // 4. LC-SET: Settlement (Sight Payment SP / Mature Acceptance MA + MT202 + MT756 + OB Release)
    // =========================================================================
    if (!isValidSwiftBic(input.beneficiaryBankBic) || !isValidSwiftBic(input.presentorBankBic)) {
      return NextResponse.json(
        { error: "Mã SWIFT BIC ngân hàng thụ hưởng / xuất trình không hợp lệ." },
        { status: 400 },
      );
    }

    const [tfDeposit, nostroAcct] = await Promise.all([
      prisma.account.findFirst({ where: { id: input.tfDepositAccountId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.nostroAccountId, classroomId } }),
    ]);

    if (
      !tfDeposit ||
      tfDeposit.status !== "ACTIVE" ||
      tfDeposit.accountType !== "TF_DEPOSIT" ||
      tfDeposit.customerId !== lcDoc.customerId ||
      tfDeposit.currency !== currency
    ) {
      return NextResponse.json(
        {
          error: `Tài khoản Ký quỹ TF (4271) phải thuộc đúng khách hàng của L/C, đang hoạt động và cùng loại tiền ${currency}.`,
        },
        { status: 400 },
      );
    }
    if (!nostroAcct || nostroAcct.accountType !== "NOSTRO" || nostroAcct.currency !== currency) {
      return NextResponse.json(
        { error: `Tài khoản Nostro chi trả phải cùng loại tiền ${currency}.` },
        { status: 400 },
      );
    }

    const drawingAmountMinor = toMinorUnits(input.drawingAmountDisplay, currency);
    if (drawingAmountMinor > lcDoc.outstandingMinor) {
      return NextResponse.json(
        { error: "Số tiền thanh toán BCT vượt quá số dư cam kết ngoại bảng còn lại của L/C." },
        { status: 400 },
      );
    }
    if (tfDeposit.ledgerBalanceMinor - tfDeposit.blockedMinor < drawingAmountMinor) {
      return NextResponse.json(
        {
          error: `Số dư TK Ký quỹ TF (${tfDeposit.accountNo}) chưa đủ để quyết toán BCT. Hãy thực hiện Ký quỹ bổ sung (TF-PRV) trước!`,
        },
        { status: 400 },
      );
    }

    const partyBFeeMinor = toMinorUnits(input.partyBFeeDisplay, currency);
    const partyAFeeMinor = toMinorUnits(input.partyAFeeDisplay, currency);
    const calc = computeLcSettlementAmounts({
      drawingAmountMinor,
      partyBFeeMinor,
      partyAFeeMinor,
      waiveCharges: input.waiveCharges,
      remainingOffBalanceMinor: lcDoc.outstandingMinor,
      fullyUtilised: input.fullyUtilised,
    });

    if (!input.waiveCharges && calc.partyBTotalMinor >= drawingAmountMinor) {
      return NextResponse.json(
        { error: "Tổng phí bên B (kèm VAT) không được lớn hơn hoặc bằng trị giá thanh toán BCT." },
        { status: 400 },
      );
    }

    if (
      nostroAcct.status !== "ACTIVE" ||
      nostroAcct.ledgerBalanceMinor - nostroAcct.blockedMinor < calc.amountCreditedMinor
    ) {
      return NextResponse.json(
        { error: `Số dư khả dụng tài khoản Nostro ${nostroAcct.accountNo} không đủ để thanh toán L/C.` },
        { status: 400 },
      );
    }

    const partyAChargeAcct =
      calc.partyATotalMinor > 0n
        ? input.partyAChargeAccountId
          ? await prisma.account.findFirst({ where: { id: input.partyAChargeAccountId, classroomId } })
          : await prisma.account.findFirst({
              where: { classroomId, customerId: lcDoc.customerId, accountType: "CASA", currency, status: "ACTIVE" },
            })
        : null;

    if (
      calc.partyATotalMinor > 0n &&
      (!partyAChargeAcct ||
        partyAChargeAcct.status !== "ACTIVE" ||
        partyAChargeAcct.accountType !== "CASA" ||
        partyAChargeAcct.customerId !== lcDoc.customerId ||
        partyAChargeAcct.currency !== currency ||
        partyAChargeAcct.ledgerBalanceMinor - partyAChargeAcct.blockedMinor < calc.partyATotalMinor)
    ) {
      return NextResponse.json(
        {
          error: `Tài khoản thu phí bên A phải là CASA thuộc đúng khách hàng của L/C, đang hoạt động, cùng loại tiền ${currency} và đủ số dư.`,
        },
        { status: 400 },
      );
    }

    const existingSettlements = (lcData.settlements as unknown[] | undefined) ?? [];
    const setSeq = String(existingSettlements.length + 1).padStart(2, "0");
    const settlementRef = await ensureUniqueTxRef(classroomId, `${lcDoc.docRef}-S${setSeq}`);

    const glEntries = buildLcSettlementEntries({
      settlementRef,
      lcRef: lcDoc.docRef,
      currency,
      drawingAmountMinor: calc.drawingAmountMinor,
      amountCreditedMinor: calc.amountCreditedMinor,
      partyBFeeMinor: calc.partyBFeeMinor,
      partyBVatMinor: calc.partyBVatMinor,
      partyAFeeMinor: calc.partyAFeeMinor,
      partyAVatMinor: calc.partyAVatMinor,
      offBalanceReleaseMinor: calc.offBalanceReleaseMinor,
      tfDepositAccountId: tfDeposit.id,
      tfDepositAccountLabel: `${tfDeposit.accountNo} - ${tfDeposit.accountTitle}`,
      nostroAccountId: nostroAcct.id,
      nostroAccountLabel: `${nostroAcct.accountNo} - ${nostroAcct.accountTitle}`,
      partyAChargeAccountId: partyAChargeAcct?.id ?? null,
      partyAChargeAccountLabel: partyAChargeAcct
        ? `${partyAChargeAcct.accountNo} - ${partyAChargeAcct.accountTitle}`
        : "",
      valueDate,
      drawType: input.drawType,
    });

    const glCheck = validateGlEntries(glEntries);
    if (!glCheck.valid) {
      return NextResponse.json(
        { error: "Bút toán GL quyết toán L/C không cân đối.", glErrors: glCheck.errors },
        { status: 400 },
      );
    }

    const mt202 = generateMt202({
      settlementRef,
      relatedRef: input.presentorRef || lcDoc.docRef,
      nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
      beneficiaryBankBic: input.beneficiaryBankBic,
      valueDate,
      currency,
      amountCreditedMinor: calc.amountCreditedMinor,
      senderToReceiverInfo: `/REC/SETTLEMENT UNDER L/C ${lcDoc.docRef}`,
    });

    const mt756 = generateMt756({
      settlementRef,
      presentorBankBic: input.presentorBankBic,
      presentorRef: input.presentorRef || settlementRef,
      valueDate,
      currency,
      drawingAmountMinor: calc.drawingAmountMinor,
      amountCreditedMinor: calc.amountCreditedMinor,
      nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
      senderToReceiverInfo: `/ACC/CHARGES DEDUCTED ${currency}`,
    });

    const amountVndEquivMinor = convertToVndMinor(drawingAmountMinor, currency, fxMidRate);
    const escalation = evaluateEscalation({
      amountVndEquivMinor,
      ksvLimitVndMinor: ksvLimit,
      waiveCharges: input.waiveCharges,
    });

    const payload = {
      ...input,
      lcRef: lcDoc.docRef,
      settlementRef,
      tfDepositAccountNo: tfDeposit.accountNo,
      nostroAccountNo: nostroAcct.accountNo,
      drawingAmountMinor: calc.drawingAmountMinor.toString(),
      amountCreditedMinor: calc.amountCreditedMinor.toString(),
      partyBFeeMinor: calc.partyBFeeMinor.toString(),
      partyBVatMinor: calc.partyBVatMinor.toString(),
      partyBTotalMinor: calc.partyBTotalMinor.toString(),
      offBalanceReleaseMinor: calc.offBalanceReleaseMinor.toString(),
      nextRemainingOffBalanceMinor: calc.nextRemainingOffBalanceMinor.toString(),
      swiftPreview: { mt202, mt756 },
    };

    const created = await prisma.$transaction(async (tx) => {
      const rec = await tx.transaction.create({
        data: {
          classroomId,
          txRef: settlementRef,
          module: "IMPORT_LC",
          txType: input.drawType === "MA" ? "LC_SET_MA" : "LC_SET_SP",
          currency,
          amountMinor: drawingAmountMinor,
          amountVndEquivMinor,
          waiveCharges: input.waiveCharges,
          narrative: `QUYET TOAN L/C (${input.drawType}) ${settlementRef} — NET ${calc.amountCreditedMinor.toString()} / OB RELEASE`,
          valueDate,
          status: "PENDING_L2",
          version: 1,
          payloadJson: JSON.stringify(payload),
          payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
          glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
          escalationReasonsJson: JSON.stringify(escalation.reasons),
          creatorId: session.user.id,
            attemptId,
        },
      });
      await tx.transactionReview.create({
        data: {
          transactionId: rec.id,
          version: 1,
          action: "SUBMIT",
          reviewerId: session.user.id,
          reviewerRole: session.user.role,
          comment: `Trình KSV duyệt quyết toán L/C ${settlementRef} (MT202 + MT756 + Xuất ngoại bảng).`,
        },
      });
      await tx.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: "LC_SETTLE_CREATE",
          entityType: "Transaction",
          entityId: settlementRef,
          summary: `Khởi tạo quyết toán L/C ${settlementRef} (${input.drawType}) trị giá ${input.drawingAmountDisplay} ${currency}.`,
        },
      });
      return rec;
    });

    return NextResponse.json(
      {
        transaction: {
          id: created.id,
          txRef: created.txRef,
          status: created.status,
          escalationReasons: escalation.reasons,
        },
      },
      { status: 201 },
    );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/lc/lifecycle error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi xử lý nghiệp vụ L/C." }, { status: 500 });
  }
}
