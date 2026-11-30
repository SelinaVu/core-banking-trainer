import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateMt199Schema, serializeGlEntries, type GlEntryInput } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { isValidSwiftBic } from "@/engines/swift/mt700-generator";
import { generateMt199 } from "@/engines/swift/mt103-generator";
import { validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) mới được soạn điện tra soát MT199." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateMt199Schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu điện MT199 không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    if (!isValidSwiftBic(input.receiverBic)) {
      return NextResponse.json(
        { error: `Mã SWIFT BIC ngân hàng nhận điện (${input.receiverBic}) không hợp lệ.` },
        { status: 400 },
      );
    }

    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    const chargeAcct = input.chargeAccountId
      ? await prisma.account.findFirst({ where: { id: input.chargeAccountId, classroomId } })
      : null;

    const currency = chargeAcct?.currency ?? "USD";
    const feeMinor = input.waiveCharges ? 0n : toMinorUnits(input.cableFeeDisplay, currency);
    const vatMinor = (feeMinor * 10n) / 100n;
    const totalDebit = feeMinor + vatMinor;

    if (!input.waiveCharges && totalDebit > 0n) {
      if (!chargeAcct || chargeAcct.status !== "ACTIVE") {
        return NextResponse.json(
          {
            error:
              "Bắt buộc chọn tài khoản thu điện phí MT199 hợp lệ đang ACTIVE (hoặc bật Miễn phí để trình Giám đốc L3).",
          },
          { status: 400 },
        );
      }
      if (chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor < totalDebit) {
        return NextResponse.json(
          { error: `Số dư tài khoản thu phí ${chargeAcct.accountNo} không đủ để thu điện phí MT199.` },
          { status: 400 },
        );
      }
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const fmRef = await allocateNextTxRef(prisma, classroomId, "FM", valueDate);

      const glEntries: GlEntryInput[] = [];
      if (totalDebit > 0n && chargeAcct) {
        glEntries.push(
          {
            ledgerType: "ON_BALANCE",
            side: "DEBIT",
            glCode: "4211",
            accountId: chargeAcct.id,
            accountLabel: `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}`,
            currency,
            amountMinor: totalDebit,
            valueDate,
            narrative: `THU DIEN PHI TRA SOAT MT199 + VAT / ${input.relatedFtRef}`,
          },
          {
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "7119",
            accountId: null,
            accountLabel: "7119 - Thu điện phí SWIFT (TTCABLE)",
            currency,
            amountMinor: feeMinor,
            valueDate,
            narrative: `DIEN PHI TTCABLE MT199 / ${input.relatedFtRef}`,
          },
        );
        if (vatMinor > 0n) {
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "4531",
            accountId: null,
            accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
            currency,
            amountMinor: vatMinor,
            valueDate,
            narrative: `VAT 10% DIEN PHI MT199 / ${input.relatedFtRef}`,
          });
        }
        const glCheck = validateGlEntries(glEntries);
        if (!glCheck.valid) {
          return NextResponse.json({ error: "Bút toán phí MT199 không cân đối." }, { status: 400 });
        }
      }

      const mt199 = generateMt199({
        fmRef,
        relatedFtRef: input.relatedFtRef,
        receiverBic: input.receiverBic,
        relatedBankRef: input.relatedBankRef,
        narrative79: input.narrative79,
      });

      let fxMidRate = 1n;
      if (currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(totalDebit, currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: input.waiveCharges,
      });

      const payload = {
        ...input,
        fmRef,
        chargeAccountNo: chargeAcct?.accountNo ?? null,
        feeMinor: feeMinor.toString(),
        vatMinor: vatMinor.toString(),
        swiftPreview: { mt199 },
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
            txRef: fmRef,
            module: "TTR",
            txType: "MT199",
            currency,
            amountMinor: totalDebit,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative: `MT199 TRA SOAT ${input.relatedFtRef} -> ${input.receiverBic}`,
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
            comment: `Trình KSV (L2) duyệt điện tra soát MT199 cho giao dịch ${input.relatedFtRef}.`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "MT199_CREATE",
            entityType: "Transaction",
            entityId: fmRef,
            summary: `Khởi tạo điện tra soát MT199 (${fmRef}) liên kết ${input.relatedFtRef}.`,
          },
        });

        return rec;
      });

      return NextResponse.json(
        { transaction: { id: created.id, txRef: created.txRef, status: created.status } },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/ttr/mt199 error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi tạo điện MT199." }, { status: 500 });
  }
}
