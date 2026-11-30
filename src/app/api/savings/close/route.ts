import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CloseSavingSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor } from "@/lib/money";
import { computeSavingClosure, type SavingAccountMeta } from "@/engines/rules/credit-saving-engine";
import { buildSavingCloseEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

/**
 * POST /api/savings/close — Close / Pre-Close Term Saving Deposit (SAV-CLS — SPEC 02 §2.2).
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) mới được lập lệnh tất toán sổ tiết kiệm." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CloseSavingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu tất toán sổ tiết kiệm không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const closeDate = session.classroom.businessDate;

    return await withClassroomWriteLock(classroomId, async () => {
      const savingAcc = await prisma.account.findFirst({
        where: { id: input.savingAccountId, classroomId, accountType: "SAVING" },
      });
      if (!savingAcc || savingAcc.status !== "ACTIVE" || savingAcc.ledgerBalanceMinor <= 0n) {
        return NextResponse.json(
          { error: "Sổ tiết kiệm không tồn tại hoặc không ở trạng thái ACTIVE." },
          { status: 400 },
        );
      }

      let meta: Partial<SavingAccountMeta> = {};
      try {
        meta = JSON.parse(savingAcc.metaJson) as Partial<SavingAccountMeta>;
      } catch {
        meta = {};
      }

      const payoutId = input.payoutCasaAccountId || meta.linkedCasaAccountId || "";
      const payoutCasa = payoutId
        ? await prisma.account.findFirst({ where: { id: payoutId, classroomId } })
        : await prisma.account.findFirst({
            where: {
              classroomId,
              customerId: savingAcc.customerId,
              accountType: "CASA",
              currency: savingAcc.currency,
              status: "ACTIVE",
            },
          });

      if (
        !payoutCasa ||
        payoutCasa.status !== "ACTIVE" ||
        payoutCasa.accountType !== "CASA" ||
        payoutCasa.customerId !== savingAcc.customerId ||
        payoutCasa.currency !== savingAcc.currency
      ) {
        return NextResponse.json(
          { error: `Thiếu tài khoản CASA ${savingAcc.currency} hợp lệ của khách hàng để nhận tiền tất toán.` },
          { status: 400 },
        );
      }

      const calc = computeSavingClosure({
        principalMinor: savingAcc.ledgerBalanceMinor,
        annualRateBps: savingAcc.interestRateBps,
        demandRateBps: meta.demandRateBps ?? 20,
        interestMethod: meta.interestMethod ?? "ARREAR",
        openDate: savingAcc.openDate,
        maturityDate: meta.maturityDate ?? savingAcc.openDate,
        closeDate,
        accruedIntMinor: BigInt(meta.accruedIntMinor || "0"),
        prepaidIntMinor: BigInt(meta.prepaidIntMinor || "0"),
      });

      const svRef = await allocateNextTxRef(prisma, classroomId, "SV", closeDate);
      const glEntries = buildSavingCloseEntries({
        savingRef: svRef,
        currency: savingAcc.currency,
        principalMinor: savingAcc.ledgerBalanceMinor,
        savingAccountId: savingAcc.id,
        savingAccountLabel: `${savingAcc.accountNo} - ${savingAcc.accountTitle}`,
        payoutCasaAccountId: payoutCasa.id,
        payoutCasaAccountLabel: `${payoutCasa.accountNo} - ${payoutCasa.accountTitle}`,
        accruedSettledMinor: calc.accruedSettledMinor,
        additionalExpenseMinor: calc.additionalExpenseMinor,
        accrualReversalMinor: calc.accrualReversalMinor,
        prepaidClawbackMinor: calc.prepaidClawbackMinor,
        netPayoutToCustomerMinor: calc.netPayoutToCustomerMinor,
        valueDate: closeDate,
        isPreClosure: calc.isPreClosure,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL tất toán sổ tiết kiệm không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      let fxMidRate = 1n;
      if (savingAcc.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: savingAcc.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(
        calc.netPayoutToCustomerMinor,
        savingAcc.currency,
        fxMidRate,
      );
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const payload = {
        savingAccountId: savingAcc.id,
        savingAccountNo: savingAcc.accountNo,
        payoutCasaAccountId: payoutCasa.id,
        payoutCasaAccountNo: payoutCasa.accountNo,
        principalMinor: savingAcc.ledgerBalanceMinor.toString(),
        expectedAccruedIntMinor: BigInt(meta.accruedIntMinor || "0").toString(),
        isPreClosure: calc.isPreClosure,
        actualDays: calc.actualDays,
        earnedInterestMinor: calc.earnedInterestMinor.toString(),
        accrualReversalMinor: calc.accrualReversalMinor.toString(),
        prepaidClawbackMinor: calc.prepaidClawbackMinor.toString(),
        netPayoutToCustomerMinor: calc.netPayoutToCustomerMinor.toString(),
        remarks: input.remarks,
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
            txRef: svRef,
            module: "TELLER",
            txType: "SAV_CLS",
            currency: savingAcc.currency,
            amountMinor: calc.netPayoutToCustomerMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative: `${calc.isPreClosure ? "TAT TOAN TRUOC HAN" : "TAT TOAN DAO HAN"} ${savingAcc.accountNo} (${calc.actualDays}D)`,
            valueDate: closeDate,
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
            comment: `Trình KSV duyệt ${calc.isPreClosure ? "tất toán trước hạn (tính lãi KKH)" : "tất toán đáo hạn"} sổ ${savingAcc.accountNo}.`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "SAV_CLS_CREATE",
            entityType: "Transaction",
            entityId: svRef,
            summary: `Lập lệnh tất toán sổ ${savingAcc.accountNo} (${calc.isPreClosure ? "Trước hạn" : "Đáo hạn"}).`,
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
            isPreClosure: calc.isPreClosure,
            netPayoutToCustomerMinor: calc.netPayoutToCustomerMinor.toString(),
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/savings/close error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi lập lệnh tất toán sổ tiết kiệm." }, { status: 500 });
  }
}
