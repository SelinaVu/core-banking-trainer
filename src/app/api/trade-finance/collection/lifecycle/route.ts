import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  CollectionLifecycleRequestSchema,
  serializeGlEntries,
  type GlEntryInput,
} from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import {
  computeCollectionPayment,
  validateCollectionAccept,
  validateCollectionAmend,
  type CollectionType,
} from "@/engines/rules/collection-engine";
import { generateMt400, generateMt412, generateMt499 } from "@/engines/swift/mt400-generator";
import { generateMt202, isValidSwiftBic } from "@/engines/swift/mt700-generator";
import { generateMt103 } from "@/engines/swift/mt103-generator";
import {
  buildCollectionFeeEntries,
  buildCollectionOffBalanceEntries,
  buildCollectionPaymentEntries,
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
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được khởi tạo nghiệp vụ Nhờ thu NK." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CollectionLifecycleRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu nghiệp vụ Nhờ thu không hợp lệ.", issues: parsed.error.issues },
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
      const colDoc = await prisma.tradeFinanceDoc.findFirst({
        where: {
          id: input.colDocId,
          classroomId,
          docCategory: { in: ["COLLECTION_DP", "COLLECTION_DA"] },
        },
        include: { customer: true },
      });
      if (!colDoc || colDoc.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "Không tìm thấy hồ sơ BCT Nhờ thu nhập khẩu đang ở trạng thái ACTIVE." },
          { status: 400 },
        );
      }

      const colData = JSON.parse(colDoc.dataJson) as Record<string, unknown>;
      const currency = colDoc.currency;
      const originalType: CollectionType = colDoc.docCategory === "COLLECTION_DA" ? "DA" : "DP";

      let fxMidRate = 1n;
      if (currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);

      async function resolveCustomerChargeAccount(chargeAccountId?: string) {
        return chargeAccountId
          ? prisma.account.findFirst({ where: { id: chargeAccountId, classroomId } })
          : prisma.account.findFirst({
              where: {
                classroomId,
                customerId: colDoc!.customerId,
                accountType: "CASA",
                currency,
                status: "ACTIVE",
              },
            });
      }

      // =========================================================================
      // 1. COL-AMD: Amend Collection (.1, .2 + Off-Balance Delta; DP <-> DA forbidden)
      // =========================================================================
      if (input.operation === "AMEND") {
        const newAmountMinor = toMinorUnits(input.newAmountDisplay, currency);
        const amendFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.amendFeeDisplay, currency);
        const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);

        const check = validateCollectionAmend({
          originalType,
          requestedType: input.collectionType,
          oldOutstandingMinor: colDoc.outstandingMinor,
          newAmountMinor,
          waiveCharges: input.waiveCharges,
          amortCharges: input.amortCharges,
          amendFeeMinor,
          cableFeeMinor,
        });

        if (!check.valid) {
          return NextResponse.json(
            {
              error: check.violations[0]?.messageVi ?? "Tu chỉnh BCT Nhờ thu vi phạm SPEC 04.",
              violations: check.violations,
            },
            { status: 400 },
          );
        }

        const chargeAcct =
          check.totalFeeWithVatMinor > 0n ? await resolveCustomerChargeAccount(input.chargeAccountId) : null;
        if (check.totalFeeWithVatMinor > 0n) {
          if (
            !chargeAcct ||
            chargeAcct.status !== "ACTIVE" ||
            chargeAcct.accountType !== "CASA" ||
            chargeAcct.customerId !== colDoc.customerId ||
            chargeAcct.currency !== currency
          ) {
            return NextResponse.json(
              { error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu phí tu chỉnh nhờ thu.` },
              { status: 400 },
            );
          }
          if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < check.totalFeeWithVatMinor) {
            return NextResponse.json(
              { error: `Số dư tài khoản ${chargeAcct.accountNo} không đủ để thu phí tu chỉnh.` },
              { status: 400 },
            );
          }
        }

        const nextAmendNo = colDoc.amendmentNo + 1;
        const txRef = await ensureUniqueTxRef(classroomId, `${colDoc.docRef}.${nextAmendNo}`);
        const glEntries: GlEntryInput[] = [];

        if (check.offBalanceDeltaMinor > 0n) {
          glEntries.push(
            ...buildCollectionOffBalanceEntries({
              colRef: colDoc.docRef,
              direction: "ADD",
              currency,
              amountMinor: check.offBalanceDeltaMinor,
              valueDate,
              narrative: `TU CHINH TANG TIEN ${colDoc.docRef}`,
            }),
          );
        } else if (check.offBalanceDeltaMinor < 0n) {
          glEntries.push(
            ...buildCollectionOffBalanceEntries({
              colRef: colDoc.docRef,
              direction: "RELEASE",
              currency,
              amountMinor: -check.offBalanceDeltaMinor,
              valueDate,
              narrative: `TU CHINH GIAM TIEN ${colDoc.docRef}`,
            }),
          );
        }

        glEntries.push(
          ...buildCollectionFeeEntries({
            ref: txRef,
            currency,
            waiveCharges: input.waiveCharges,
            chargeAccountId: chargeAcct?.id ?? null,
            chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
            serviceFeeMinor: amendFeeMinor,
            cableFeeMinor,
            valueDate,
            feeLabel: "PHI TU CHINH BCT (IC.AMEND)",
          }),
        );

        if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
          return NextResponse.json({ error: "Bút toán GL tu chỉnh nhờ thu không cân đối." }, { status: 400 });
        }

        const absDelta =
          check.offBalanceDeltaMinor >= 0n ? check.offBalanceDeltaMinor : -check.offBalanceDeltaMinor;
        const amountVndEquivMinor = convertToVndMinor(
          absDelta > 0n ? absDelta : newAmountMinor,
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
          colRef: colDoc.docRef,
          amendmentNo: nextAmendNo,
          oldAmountMinor: colDoc.amountMinor.toString(),
          oldMaturityDate: colDoc.maturityDate ?? "",
          oldDrawerAddress: String(colData.drawerAddress ?? ""),
          newAmountMinor: newAmountMinor.toString(),
          offBalanceDeltaMinor: check.offBalanceDeltaMinor.toString(),
          amendFeeMinor: amendFeeMinor.toString(),
          cableFeeMinor: cableFeeMinor.toString(),
        };

        const created = await prisma.$transaction(async (tx) => {
          const rec = await tx.transaction.create({
            data: {
              classroomId,
              txRef,
              module: "COLLECTION",
              txType: "COL_AMD",
              currency,
              amountMinor: absDelta > 0n ? absDelta : newAmountMinor,
              amountVndEquivMinor,
              waiveCharges: input.waiveCharges,
              narrative: `TU CHINH BCT ${txRef} (NEW: ${input.newAmountDisplay} ${currency})`,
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
              comment: `Trình KSV duyệt tu chỉnh BCT Nhờ thu ${txRef}.`,
            },
          });
          await tx.auditLog.create({
            data: {
              classroomId,
              userId: session.user.id,
              actorRole: session.user.role,
              action: "COL_AMD_CREATE",
              entityType: "Transaction",
              entityId: txRef,
              summary: `Tạo yêu cầu tu chỉnh BCT Nhờ thu ${txRef}.`,
            },
          });
          return rec;
        });

        return NextResponse.json(
          { transaction: { id: created.id, txRef: created.txRef, status: created.status } },
          { status: 201 },
        );
      }

      // =========================================================================
      // 2. COL-CAN: Cancel Collection (Full Off-Balance Release 9999/9221 + IC.CANCEL)
      // =========================================================================
      if (input.operation === "CANCEL") {
        if (input.amortCharges) {
          return NextResponse.json(
            { error: "Phí hủy Nhờ thu bắt buộc chọn Amort Charges = NO." },
            { status: 400 },
          );
        }
        const txRef = await ensureUniqueTxRef(classroomId, `${colDoc.docRef}-CAN`);
        const cancelFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cancelFeeDisplay, currency);
        const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);
        const subFee = cancelFeeMinor + cableFeeMinor;
        const totalFee = subFee + (subFee * 10n) / 100n;

        const chargeAcct = totalFee > 0n ? await resolveCustomerChargeAccount(input.chargeAccountId) : null;
        if (totalFee > 0n) {
          if (
            !chargeAcct ||
            chargeAcct.status !== "ACTIVE" ||
            chargeAcct.accountType !== "CASA" ||
            chargeAcct.customerId !== colDoc.customerId ||
            chargeAcct.currency !== currency
          ) {
            return NextResponse.json(
              { error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu phí hủy BCT.` },
              { status: 400 },
            );
          }
          if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < totalFee) {
            return NextResponse.json(
              { error: `Số dư tài khoản ${chargeAcct.accountNo} không đủ để thu phí hủy BCT.` },
              { status: 400 },
            );
          }
        }

        const glEntries: GlEntryInput[] = [
          ...buildCollectionOffBalanceEntries({
            colRef: colDoc.docRef,
            direction: "RELEASE",
            currency,
            amountMinor: colDoc.outstandingMinor,
            valueDate,
            narrative: `HUY ${originalType} ${colDoc.docRef}: ${input.cancelRemark}`,
          }),
          ...buildCollectionFeeEntries({
            ref: txRef,
            currency,
            waiveCharges: input.waiveCharges,
            chargeAccountId: chargeAcct?.id ?? null,
            chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
            serviceFeeMinor: cancelFeeMinor,
            cableFeeMinor,
            valueDate,
            feeLabel: "PHI HUY BCT (IC.CANCEL)",
          }),
        ];

        if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
          return NextResponse.json({ error: "Bút toán GL hủy BCT không cân đối." }, { status: 400 });
        }

        const amountVndEquivMinor = convertToVndMinor(colDoc.outstandingMinor, currency, fxMidRate);
        const escalation = evaluateEscalation({
          amountVndEquivMinor,
          ksvLimitVndMinor: ksvLimit,
          waiveCharges: input.waiveCharges,
        });

        const payload = {
          ...input,
          colRef: colDoc.docRef,
          releasedOffBalanceMinor: colDoc.outstandingMinor.toString(),
          cancelFeeMinor: cancelFeeMinor.toString(),
          cableFeeMinor: cableFeeMinor.toString(),
        };

        const created = await prisma.$transaction(async (tx) => {
          const rec = await tx.transaction.create({
            data: {
              classroomId,
              txRef,
              module: "COLLECTION",
              txType: "COL_CAN",
              currency,
              amountMinor: colDoc.outstandingMinor,
              amountVndEquivMinor,
              waiveCharges: input.waiveCharges,
              narrative: `HUY ${originalType} ${colDoc.docRef}: ${input.cancelRemark}`,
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
              comment: `Trình KSV duyệt hủy BCT ${colDoc.docRef} & xuất ngoại bảng 9221.`,
            },
          });
          await tx.auditLog.create({
            data: {
              classroomId,
              userId: session.user.id,
              actorRole: session.user.role,
              action: "COL_CAN_CREATE",
              entityType: "Transaction",
              entityId: txRef,
              summary: `Tạo yêu cầu hủy BCT Nhờ thu ${colDoc.docRef}.`,
            },
          });
          return rec;
        });

        return NextResponse.json(
          { transaction: { id: created.id, txRef: created.txRef, status: created.status } },
          { status: 201 },
        );
      }

      // =========================================================================
      // 3. COL-ACC: Accept D/A Draft (MT412 + Maturity Date + IC.ACCEPT)
      // =========================================================================
      if (input.operation === "ACCEPT") {
        const acceptFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.acceptFeeDisplay, currency);
        const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);

        const check = validateCollectionAccept({
          collectionType: originalType,
          valueDate,
          maturityDate: input.maturityDate,
          waiveCharges: input.waiveCharges,
          amortCharges: input.amortCharges,
          acceptFeeMinor,
          cableFeeMinor,
        });

        if (!check.valid) {
          return NextResponse.json(
            {
              error: check.violations[0]?.messageVi ?? "Chấp nhận BCT D/A không hợp lệ.",
              violations: check.violations,
            },
            { status: 400 },
          );
        }

        const chargeAcct =
          check.totalFeeWithVatMinor > 0n ? await resolveCustomerChargeAccount(input.chargeAccountId) : null;
        if (check.totalFeeWithVatMinor > 0n) {
          if (
            !chargeAcct ||
            chargeAcct.status !== "ACTIVE" ||
            chargeAcct.accountType !== "CASA" ||
            chargeAcct.customerId !== colDoc.customerId ||
            chargeAcct.currency !== currency
          ) {
            return NextResponse.json(
              { error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu phí chấp nhận D/A.` },
              { status: 400 },
            );
          }
          if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < check.totalFeeWithVatMinor) {
            return NextResponse.json(
              { error: `Số dư tài khoản ${chargeAcct.accountNo} không đủ để thu phí chấp nhận D/A.` },
              { status: 400 },
            );
          }
        }

        const txRef = await ensureUniqueTxRef(classroomId, `${colDoc.docRef}-ACC`);
        const glEntries = buildCollectionFeeEntries({
          ref: txRef,
          currency,
          waiveCharges: input.waiveCharges,
          chargeAccountId: chargeAcct?.id ?? null,
          chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
          serviceFeeMinor: acceptFeeMinor,
          cableFeeMinor,
          valueDate,
          feeLabel: "PHI CHAP NHAN D/A (IC.ACCEPT)",
        });

        if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
          return NextResponse.json({ error: "Bút toán phí chấp nhận D/A không cân đối." }, { status: 400 });
        }

        const mt412 = input.createMt412
          ? generateMt412({
              colRef: colDoc.docRef,
              remittingBankBic: String(colData.remittingBankBic || "BKCHCNBJ45A"),
              remittingBankRef: String(colData.remittingBankRef || colDoc.docRef),
              maturityDate: input.maturityDate,
              currency,
              amountMinor: colDoc.outstandingMinor,
              senderToReceiverInfo72: input.mt412Info72,
            })
          : null;

        const amountVndEquivMinor = convertToVndMinor(check.totalFeeWithVatMinor, currency, fxMidRate);
        const escalation = evaluateEscalation({
          amountVndEquivMinor,
          ksvLimitVndMinor: ksvLimit,
          waiveCharges: input.waiveCharges,
        });

        const payload = {
          ...input,
          colRef: colDoc.docRef,
          oldMaturityDate: colDoc.maturityDate ?? "",
          acceptFeeMinor: acceptFeeMinor.toString(),
          cableFeeMinor: cableFeeMinor.toString(),
          swiftPreview: mt412 ? { mt412 } : {},
        };

        const created = await prisma.$transaction(async (tx) => {
          const rec = await tx.transaction.create({
            data: {
              classroomId,
              txRef,
              module: "COLLECTION",
              txType: "COL_ACC",
              currency,
              amountMinor: colDoc.outstandingMinor,
              amountVndEquivMinor,
              waiveCharges: input.waiveCharges,
              narrative:
                input.remarks.trim() ||
                `CHAP NHAN THANH TOAN DA ${colDoc.docRef} (MATURITY: ${input.maturityDate})`,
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
              comment: `Trình KSV duyệt chấp nhận D/A ${colDoc.docRef} (Maturity: ${input.maturityDate})${mt412 ? " & MT412" : ""}.`,
            },
          });
          await tx.auditLog.create({
            data: {
              classroomId,
              userId: session.user.id,
              actorRole: session.user.role,
              action: "COL_ACC_CREATE",
              entityType: "Transaction",
              entityId: txRef,
              summary: `Tạo yêu cầu chấp nhận D/A ${colDoc.docRef} đáo hạn ${input.maturityDate}.`,
            },
          });
          return rec;
        });

        return NextResponse.json(
          { transaction: { id: created.id, txRef: created.txRef, status: created.status } },
          { status: 201 },
        );
      }

      // =========================================================================
      // 4. TF-MSG: Free Format Trace Message (MT499 / MT999)
      // =========================================================================
      if (input.operation === "MESSAGE") {
        if (!isValidSwiftBic(input.receiverBic)) {
          return NextResponse.json(
            { error: `Mã SWIFT BIC ngân hàng nhận điện (${input.receiverBic}) không hợp lệ.` },
            { status: 400 },
          );
        }
        const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);
        const totalFee = cableFeeMinor + (cableFeeMinor * 10n) / 100n;
        const chargeAcct = totalFee > 0n ? await resolveCustomerChargeAccount(input.chargeAccountId) : null;
        if (totalFee > 0n) {
          if (
            !chargeAcct ||
            chargeAcct.status !== "ACTIVE" ||
            chargeAcct.accountType !== "CASA" ||
            chargeAcct.customerId !== colDoc.customerId ||
            chargeAcct.currency !== currency
          ) {
            return NextResponse.json(
              { error: `Thiếu tài khoản CASA ${currency} hợp lệ của khách hàng để thu điện phí ${input.mtType}.` },
              { status: 400 },
            );
          }
          if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < totalFee) {
            return NextResponse.json(
              { error: `Số dư tài khoản ${chargeAcct.accountNo} không đủ để thu điện phí ${input.mtType}.` },
              { status: 400 },
            );
          }
        }

        const fmRef = await allocateNextTxRef(prisma, classroomId, "FM", valueDate);
        const glEntries = buildCollectionFeeEntries({
          ref: fmRef,
          currency,
          waiveCharges: input.waiveCharges,
          chargeAccountId: chargeAcct?.id ?? null,
          chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
          serviceFeeMinor: 0n,
          cableFeeMinor,
          valueDate,
          feeLabel: `DIEN PHI TRA SOAT ${input.mtType}`,
        });

        if (glEntries.length > 0 && !validateGlEntries(glEntries).valid) {
          return NextResponse.json({ error: "Bút toán phí tra soát không cân đối." }, { status: 400 });
        }

        const msg = generateMt499({
          fmRef,
          mtType: input.mtType,
          receiverBic: input.receiverBic,
          relatedRef: colDoc.docRef,
          narrative79: input.narrative79,
        });

        const amountVndEquivMinor = convertToVndMinor(totalFee, currency, fxMidRate);
        const escalation = evaluateEscalation({
          amountVndEquivMinor,
          ksvLimitVndMinor: ksvLimit,
          waiveCharges: input.waiveCharges,
        });

        const payload = {
          ...input,
          colRef: colDoc.docRef,
          fmRef,
          cableFeeMinor: cableFeeMinor.toString(),
          swiftPreview: { [input.mtType.toLowerCase()]: msg },
        };

        const created = await prisma.$transaction(async (tx) => {
          const rec = await tx.transaction.create({
            data: {
              classroomId,
              txRef: fmRef,
              module: "COLLECTION",
              txType: "COL_MSG",
              currency,
              amountMinor: totalFee,
              amountVndEquivMinor,
              waiveCharges: input.waiveCharges,
              narrative: `${input.mtType} TRA SOAT ${colDoc.docRef} -> ${input.receiverBic}`,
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
              comment: `Trình KSV duyệt điện tra soát ${input.mtType} cho BCT ${colDoc.docRef}.`,
            },
          });
          await tx.auditLog.create({
            data: {
              classroomId,
              userId: session.user.id,
              actorRole: session.user.role,
              action: "COL_MSG_CREATE",
              entityType: "Transaction",
              entityId: fmRef,
              summary: `Tạo điện tra soát ${input.mtType} (${fmRef}) cho BCT ${colDoc.docRef}.`,
            },
          });
          return rec;
        });

        return NextResponse.json(
          { transaction: { id: created.id, txRef: created.txRef, status: created.status } },
          { status: 201 },
        );
      }

      // =========================================================================
      // 5. COL-PAY: Collection Payment (MT202 + MT400 + optional MT103 + OB Release 9999/9221)
      // =========================================================================
      const [debitAcct, nostroAcct] = await Promise.all([
        prisma.account.findFirst({ where: { id: input.debitAccountId, classroomId } }),
        prisma.account.findFirst({ where: { id: input.nostroAccountId, classroomId } }),
      ]);

      if (
        !debitAcct ||
        debitAcct.status !== "ACTIVE" ||
        (debitAcct.accountType !== "TF_DEPOSIT" && debitAcct.accountType !== "CASA") ||
        debitAcct.customerId !== colDoc.customerId ||
        debitAcct.currency !== currency
      ) {
        return NextResponse.json(
          {
            error: `Tài khoản trích thanh toán BCT phải là TF_DEPOSIT hoặc CASA ${currency} đang ACTIVE thuộc đúng khách hàng.`,
          },
          { status: 400 },
        );
      }
      if (!nostroAcct || nostroAcct.status !== "ACTIVE" || nostroAcct.accountType !== "NOSTRO" || nostroAcct.currency !== currency) {
        return NextResponse.json(
          { error: `Tài khoản Nostro thanh toán phải đang ACTIVE và cùng loại tiền ${currency}.` },
          { status: 400 },
        );
      }

      const drawingAmountMinor = toMinorUnits(input.drawingAmountDisplay, currency);
      const partyBPaymentFeeMinor = toMinorUnits(input.partyBPaymentFeeDisplay, currency);
      const partyBCableFeeMinor = toMinorUnits(input.partyBCableFeeDisplay, currency);
      const partyAFeeMinor = toMinorUnits(input.partyAFeeDisplay, currency);

      const calc = computeCollectionPayment({
        drawingAmountMinor,
        remainingOffBalanceMinor: colDoc.outstandingMinor,
        waiveCharges: input.waiveCharges,
        amortCharges: input.amortCharges,
        partyBPaymentFeeMinor,
        partyBCableFeeMinor,
        partyAFeeMinor,
        createMt103: input.createMt103,
        drawerName: String(colData.drawerName ?? ""),
        drawerAddress: String(colData.drawerAddress ?? ""),
        beneficiaryBankBic: input.beneficiaryBankBic,
      });

      if (!calc.valid) {
        return NextResponse.json(
          {
            error: calc.violations[0]?.messageVi ?? "Thanh toán BCT Nhờ thu vi phạm quy tắc SPEC 04.",
            violations: calc.violations,
          },
          { status: 400 },
        );
      }

      if (debitAcct.ledgerBalanceMinor - debitAcct.blockedMinor < drawingAmountMinor) {
        return NextResponse.json(
          {
            error: `Số dư khả dụng tài khoản ${debitAcct.accountNo} không đủ để thanh toán BCT. Hãy mua FX (TF-FX) hoặc Ký quỹ (TF-PRV) trước!`,
          },
          { status: 400 },
        );
      }
      if (nostroAcct.ledgerBalanceMinor - nostroAcct.blockedMinor < calc.derived.proceedsRemitted33AMinor) {
        return NextResponse.json(
          { error: `Số dư khả dụng tài khoản Nostro ${nostroAcct.accountNo} không đủ để thanh toán quốc tế.` },
          { status: 400 },
        );
      }

      const partyAChargeAcct =
        calc.derived.partyATotalMinor > 0n
          ? await resolveCustomerChargeAccount(input.partyAChargeAccountId)
          : null;

      if (calc.derived.partyATotalMinor > 0n) {
        if (
          !partyAChargeAcct ||
          partyAChargeAcct.status !== "ACTIVE" ||
          partyAChargeAcct.accountType !== "CASA" ||
          partyAChargeAcct.customerId !== colDoc.customerId ||
          partyAChargeAcct.currency !== currency
        ) {
          return NextResponse.json(
            { error: `Tài khoản thu phí bên A phải là CASA ${currency} hợp lệ của khách hàng.` },
            { status: 400 },
          );
        }
        const totalNeededOnPartyA =
          partyAChargeAcct.id === debitAcct.id
            ? drawingAmountMinor + calc.derived.partyATotalMinor
            : calc.derived.partyATotalMinor;
        if (partyAChargeAcct.ledgerBalanceMinor - partyAChargeAcct.blockedMinor < totalNeededOnPartyA) {
          return NextResponse.json(
            { error: `Số dư tài khoản thu phí bên A (${partyAChargeAcct.accountNo}) không đủ.` },
            { status: 400 },
          );
        }
      }

      const existingPayments = (colData.payments as unknown[] | undefined) ?? [];
      const paySeq = existingPayments.length + 1;
      const paymentRef = await ensureUniqueTxRef(classroomId, `${colDoc.docRef}-P${paySeq}`);

      const glEntries = buildCollectionPaymentEntries({
        paymentRef,
        colRef: colDoc.docRef,
        currency,
        drawingAmountMinor: calc.derived.drawingAmountMinor,
        proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor,
        partyBPaymentFeeMinor: calc.derived.partyBPaymentFeeMinor,
        partyBCableFeeMinor: calc.derived.partyBCableFeeMinor,
        partyBVatMinor: calc.derived.partyBVatMinor,
        partyAFeeMinor: calc.derived.partyAFeeMinor,
        partyAVatMinor: calc.derived.partyAVatMinor,
        offBalanceReleaseMinor: calc.derived.offBalanceReleaseMinor,
        debitAccountId: debitAcct.id,
        debitAccountLabel: `${debitAcct.accountNo} - ${debitAcct.accountTitle}`,
        debitGlCode: debitAcct.accountType === "TF_DEPOSIT" ? "4271" : "4211",
        nostroAccountId: nostroAcct.id,
        nostroAccountLabel: `${nostroAcct.accountNo} - ${nostroAcct.accountTitle}`,
        partyAChargeAccountId: partyAChargeAcct?.id ?? null,
        partyAChargeAccountLabel: partyAChargeAcct
          ? `${partyAChargeAcct.accountNo} - ${partyAChargeAcct.accountTitle}`
          : "",
        valueDate,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL thanh toán nhờ thu không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      const remittingBankRef = String(colData.remittingBankRef || colDoc.docRef);
      const remittingBankBic = String(colData.remittingBankBic || input.beneficiaryBankBic);

      const mt202 = generateMt202({
        settlementRef: paymentRef,
        relatedRef: remittingBankRef,
        nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
        beneficiaryBankBic: input.beneficiaryBankBic,
        valueDate,
        currency,
        amountCreditedMinor: calc.derived.proceedsRemitted33AMinor,
        senderToReceiverInfo: input.info72 || `/REC/PAYMENT ${originalType} ${colDoc.docRef}`,
      });

      const mt400 = input.createMt400
        ? generateMt400({
            paymentRef,
            remittingBankBic,
            remittingBankRef,
            valueDate,
            currency,
            amountCollected32AMinor: calc.derived.drawingAmountMinor,
            proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor,
            nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
            accountWithBankBic: input.accountWithBankBic || input.beneficiaryBankBic,
            partyBChargesDetail71B:
              calc.derived.partyBTotalMinor > 0n
                ? `/COMM/${currency}${input.partyBPaymentFeeDisplay}\n/CABLE/${currency}${input.partyBCableFeeDisplay}\n/VAT/10PCT`
                : undefined,
            senderToReceiverInfo72: input.info72 || `/ACC/COLLECTION ${colDoc.docRef} PAID`,
          })
        : null;

      const mt103 = input.createMt103
        ? generateMt103({
            ftRef: paymentRef,
            valueDate,
            currency,
            interbankSettle32AMinor: calc.derived.proceedsRemitted33AMinor,
            instructedAmount33BMinor: calc.derived.drawingAmountMinor,
            orderingAccountNo: debitAcct.accountNo,
            orderingCustomerName: String(colData.draweeName ?? colDoc.customer.fullName),
            orderingCustomerAddress: String(colData.draweeAddress ?? colDoc.customer.address),
            nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
            accountWithBankOption: "A",
            accountWithBankBic: input.accountWithBankBic || input.beneficiaryBankBic,
            beneficiaryAccount:
              input.beneficiaryAccount59.startsWith("/")
                ? input.beneficiaryAccount59
                : `/${input.beneficiaryAccount59 || "BENEFICIARY"}`,
            beneficiaryName: String(colData.drawerName ?? ""),
            beneficiaryAddress: String(colData.drawerAddress ?? ""),
            remittanceInfo70: `PAYMENT ${originalType} ${colDoc.docRef} INV ${String(colData.invoiceNo ?? "")}`,
            chargeBearer71A: input.mt103ChargeBearer,
            senderCharges71FMinor:
              input.mt103ChargeBearer === "BEN" ? calc.derived.partyBTotalMinor : 0n,
            senderToReceiverInfo72: input.info72,
          })
        : null;

      const amountVndEquivMinor = convertToVndMinor(drawingAmountMinor, currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: input.waiveCharges,
      });

      const payload = {
        ...input,
        colRef: colDoc.docRef,
        paymentRef,
        debitAccountNo: debitAcct.accountNo,
        nostroAccountNo: nostroAcct.accountNo,
        drawingAmountMinor: calc.derived.drawingAmountMinor.toString(),
        proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor.toString(),
        partyBPaymentFeeMinor: calc.derived.partyBPaymentFeeMinor.toString(),
        partyBCableFeeMinor: calc.derived.partyBCableFeeMinor.toString(),
        partyBVatMinor: calc.derived.partyBVatMinor.toString(),
        partyBTotalMinor: calc.derived.partyBTotalMinor.toString(),
        offBalanceReleaseMinor: calc.derived.offBalanceReleaseMinor.toString(),
        nextRemainingOffBalanceMinor: calc.derived.nextRemainingOffBalanceMinor.toString(),
        swiftPreview: {
          mt202,
          ...(mt400 ? { mt400 } : {}),
          ...(mt103 ? { mt103 } : {}),
        },
      };

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: paymentRef,
            module: "COLLECTION",
            txType: "COL_PAY",
            currency,
            amountMinor: drawingAmountMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative:
              input.paymentRemarks.trim() ||
              `THANH TOAN ${originalType} ${colDoc.docRef} (${paymentRef})`,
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
            comment: `Trình KSV duyệt thanh toán BCT ${colDoc.docRef} (MT202${mt400 ? " + MT400" : ""}${mt103 ? " + MT103" : ""} + Xuất ngoại bảng 9221).`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "COL_PAY_CREATE",
            entityType: "Transaction",
            entityId: paymentRef,
            summary: `Tạo lệnh thanh toán BCT Nhờ thu ${paymentRef} trị giá ${input.drawingAmountDisplay} ${currency}.`,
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
            proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor.toString(),
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/collection/lifecycle error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi xử lý nghiệp vụ Nhờ thu nhập khẩu." },
      { status: 500 },
    );
  }
}
