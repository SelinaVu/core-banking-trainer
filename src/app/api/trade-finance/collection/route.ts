import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateCollectionSchema, serializeGlEntries, type GlEntryInput } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { validateCollectionRegister } from "@/engines/rules/collection-engine";
import { generateMt410 } from "@/engines/swift/mt400-generator";
import {
  buildCollectionFeeEntries,
  buildCollectionOffBalanceEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const docs = await prisma.tradeFinanceDoc.findMany({
    where: {
      classroomId: session.classroom.id,
      docCategory: { in: ["COLLECTION_DP", "COLLECTION_DA"] },
    },
    include: {
      customer: { select: { id: true, cifNo: true, fullName: true, englishName: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({
    docs: docs.map((d) => ({
      id: d.id,
      docRef: d.docRef,
      docCategory: d.docCategory,
      subType: d.subType,
      currency: d.currency,
      amountMinor: d.amountMinor.toString(),
      outstandingMinor: d.outstandingMinor.toString(),
      issuingDate: d.issuingDate,
      maturityDate: d.maturityDate,
      amendmentNo: d.amendmentNo,
      status: d.status,
      data: JSON.parse(d.dataJson),
      customer: d.customer,
      createdAt: d.createdAt.toISOString(),
    })),
  });
}

/**
 * POST /api/trade-finance/collection — Register Inward Documentary Collection (COL-REG, SPEC 04 §2.1).
 * Off-Balance DR 9221 / CR 9999 + optional MT410 + IC.ADVISE/IC.CABLE fees.
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được khai báo BCT Nhờ thu nhập khẩu." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateCollectionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu khai báo BCT Nhờ thu không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const docsReceivedDate = session.classroom.businessDate;

    const drawee = await prisma.customer.findFirst({
      where: { id: input.draweeCustomerId, classroomId },
    });
    if (!drawee || drawee.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Không tìm thấy khách hàng Bên trả tiền (Drawee) đang hoạt động." },
        { status: 400 },
      );
    }

    const amountMinor = toMinorUnits(input.amountDisplay, input.currency);
    const adviseFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.adviseFeeDisplay, input.currency);
    const cableFeeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, input.currency);

    const validation = validateCollectionRegister({
      collectionType: input.collectionType,
      remittingType: input.remittingType,
      remittingBankBic: input.remittingBankBic,
      remittingBankName: input.remittingBankName,
      remittingBankRef: input.remittingBankRef,
      drawerCustomerNo: input.drawerCustomerNo,
      drawerName: input.drawerName,
      drawerAddress: input.drawerAddress,
      currency: input.currency,
      amountMinor,
      docsReceivedDate,
      maturityDate: input.maturityDate,
      tenor: input.tenor,
      invoiceNo: input.invoiceNo,
      waiveCharges: input.waiveCharges,
      amortCharges: input.amortCharges,
      adviseFeeMinor,
      cableFeeMinor,
    });

    if (!validation.valid) {
      const crit = validation.violations.find((v) => v.severity === "CRITICAL");
      return NextResponse.json(
        {
          error: crit?.messageVi ?? "Hồ sơ Nhờ thu nhập khẩu vi phạm quy tắc SPEC 04.",
          violations: validation.violations,
        },
        { status: 400 },
      );
    }

    // Validate charge account (strict customerId & CASA ownership per BUG-018)
    const chargeAcct =
      validation.derived.totalFeeWithVatMinor > 0n
        ? input.chargeAccountId
          ? await prisma.account.findFirst({ where: { id: input.chargeAccountId, classroomId } })
          : await prisma.account.findFirst({
              where: {
                classroomId,
                customerId: drawee.id,
                accountType: "CASA",
                currency: input.currency,
                status: "ACTIVE",
              },
            })
        : null;

    if (validation.derived.totalFeeWithVatMinor > 0n) {
      if (
        !chargeAcct ||
        chargeAcct.status !== "ACTIVE" ||
        chargeAcct.accountType !== "CASA" ||
        chargeAcct.customerId !== drawee.id ||
        chargeAcct.currency !== input.currency
      ) {
        return NextResponse.json(
          {
            error: `Thiếu tài khoản CASA ${input.currency} hợp lệ của khách hàng để thu phí thông báo nhờ thu (hoặc bật Miễn phí để trình L3).`,
          },
          { status: 400 },
        );
      }
      if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < validation.derived.totalFeeWithVatMinor) {
        return NextResponse.json(
          { error: `Số dư khả dụng tài khoản ${chargeAcct.accountNo} không đủ để thu phí thông báo nhờ thu.` },
          { status: 400 },
        );
      }
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const colRef = await allocateNextTxRef(prisma, classroomId, "TF", docsReceivedDate);

      const glEntries: GlEntryInput[] = [
        ...buildCollectionOffBalanceEntries({
          colRef,
          direction: "ADD",
          currency: input.currency,
          amountMinor,
          valueDate: docsReceivedDate,
          narrative: `KHAI BAO BCT NHO THU ${input.collectionType} ${colRef} / ${drawee.shortName}`,
        }),
        ...buildCollectionFeeEntries({
          ref: colRef,
          currency: input.currency,
          waiveCharges: input.waiveCharges,
          chargeAccountId: chargeAcct?.id ?? null,
          chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
          serviceFeeMinor: adviseFeeMinor,
          cableFeeMinor,
          valueDate: docsReceivedDate,
          feeLabel: "PHI THONG BAO BCT (IC.ADVISE)",
        }),
      ];

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL Nhờ thu không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      const mt410 = input.createMt410
        ? generateMt410({
            colRef,
            remittingBankBic: input.remittingBankBic || "BKCHCNBJ45A",
            remittingBankRef: input.remittingBankRef,
            valueDate: docsReceivedDate,
            currency: input.currency,
            amountMinor,
            senderToReceiverInfo72: input.mt410Info72,
          })
        : null;

      let fxMidRate = 1n;
      if (input.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: input.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(amountMinor, input.currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: input.waiveCharges,
      });

      const txType = input.collectionType === "DA" ? "COL_REG_DA" : "COL_REG_DP";
      const narrative = `KHAI BAO BCT ${input.collectionType} ${colRef} / ${drawee.shortName} <- ${input.drawerName}`;

      const payload = {
        ...input,
        colRef,
        docsReceivedDate,
        maturityDate: validation.derived.effectiveMaturityDate,
        tenor: validation.derived.effectiveTenor,
        tracerDate: validation.derived.tracerDate,
        draweeCifNo: drawee.cifNo,
        draweeName: drawee.englishName || drawee.fullName,
        draweeAddress: drawee.englishAddress || drawee.address,
        amountMinor: amountMinor.toString(),
        adviseFeeMinor: adviseFeeMinor.toString(),
        cableFeeMinor: cableFeeMinor.toString(),
        totalFeeWithVatMinor: validation.derived.totalFeeWithVatMinor.toString(),
        chargeAccountId: chargeAcct?.id ?? null,
        chargeAccountNo: chargeAcct?.accountNo ?? null,
        spec04Violations: validation.violations,
        swiftPreview: mt410 ? { mt410 } : {},
      };

      const attemptId = await resolveActiveAttemptId(
        classroomId,
        session.user.id,
        session.user.role,
        body?.attemptId,
      );

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: colRef,
            module: "COLLECTION",
            txType,
            currency: input.currency,
            amountMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative,
            valueDate: docsReceivedDate,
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
            comment: `Trình KSV (L2) duyệt khai báo BCT Nhờ thu ${input.collectionType} (${colRef})${mt410 ? " & điện MT410" : ""}.`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "COL_REG_CREATE",
            entityType: "Transaction",
            entityId: colRef,
            summary: `Khai báo BCT Nhờ thu ${input.collectionType} ${colRef} trị giá ${input.amountDisplay} ${input.currency}.`,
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
            tracerDate: validation.derived.tracerDate,
            maturityDate: validation.derived.effectiveMaturityDate,
            escalationReasons: escalation.reasons,
            warnings: validation.violations.filter((v) => v.severity === "WARNING"),
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/collection error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi khai báo BCT Nhờ thu nhập khẩu." },
      { status: 500 },
    );
  }
}
