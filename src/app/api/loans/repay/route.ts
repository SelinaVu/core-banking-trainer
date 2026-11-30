import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { RepayLoanSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { allocateLoanRepayment } from "@/engines/rules/credit-saving-engine";
import { buildLoanRepaymentEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

/**
 * POST /api/loans/repay — Loan & Past Due Repayment (CR-PAY — SPEC 02 §3.4).
 * Applies 5-tier priority allocation (Overdue Principal -> Penalty -> In-Term Int -> In-Term Principal -> Prepayment).
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) mới được lập lệnh thu nợ vay." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = RepayLoanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu thu nợ vay không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    return await withClassroomWriteLock(classroomId, async () => {
      const loan = await prisma.loanContract.findFirst({
        where: { id: input.loanContractId, classroomId },
        include: {
          workingAccount: true,
          schedules: { orderBy: { installmentNo: "asc" } },
        },
      });
      if (!loan || loan.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "Không tìm thấy hợp đồng vay đang ACTIVE." },
          { status: 400 },
        );
      }

      const debitCasa =
        input.fundingSource === "CASA"
          ? input.debitCasaAccountId
            ? await prisma.account.findFirst({ where: { id: input.debitCasaAccountId, classroomId } })
            : await prisma.account.findFirst({
                where: {
                  classroomId,
                  customerId: loan.customerId,
                  accountType: "CASA",
                  currency: loan.currency,
                  status: "ACTIVE",
                },
              })
          : null;

      if (input.fundingSource === "CASA") {
        if (
          !debitCasa ||
          debitCasa.status !== "ACTIVE" ||
          debitCasa.accountType !== "CASA" ||
          debitCasa.customerId !== loan.customerId ||
          debitCasa.currency !== loan.currency
        ) {
          return NextResponse.json(
            { error: `Tài khoản CASA thu nợ phải đang ACTIVE, cùng tiền tệ ${loan.currency} và thuộc đúng khách hàng.` },
            { status: 400 },
          );
        }
      }

      const paymentMinor = toMinorUnits(input.paymentAmountDisplay, loan.currency);
      const alloc = allocateLoanRepayment({
        paymentAmountMinor: paymentMinor,
        outstandingMinor: loan.outstandingMinor,
        accruedIntMinor: loan.accruedIntMinor,
        penaltyIntMinor: loan.penaltyIntMinor,
        schedules: loan.schedules.map((s) => ({
          id: s.id,
          installmentNo: s.installmentNo,
          dueDate: s.dueDate,
          principalDueMinor: s.principalDueMinor,
          interestDueMinor: s.interestDueMinor,
          principalPaidMinor: s.principalPaidMinor,
          interestPaidMinor: s.interestPaidMinor,
          daysPastDue: s.daysPastDue,
          status: s.status,
        })),
      });

      if (alloc.totalAppliedMinor <= 0n) {
        return NextResponse.json(
          { error: "Hợp đồng vay không còn nghĩa vụ nợ cần thanh toán." },
          { status: 400 },
        );
      }

      if (
        input.fundingSource === "CASA" &&
        debitCasa &&
        debitCasa.ledgerBalanceMinor - debitCasa.blockedMinor < alloc.totalAppliedMinor
      ) {
        return NextResponse.json(
          { error: `Số dư khả dụng tài khoản ${debitCasa.accountNo} không đủ để thu nợ vay.` },
          { status: 400 },
        );
      }

      const lpRef = await allocateNextTxRef(prisma, classroomId, "LP", valueDate);
      const glEntries = buildLoanRepaymentEntries({
        repayRef: lpRef,
        contractRef: loan.contractRef,
        currency: loan.currency,
        fundingSource: input.fundingSource,
        debitCasaAccountId: debitCasa?.id ?? null,
        debitCasaAccountLabel: debitCasa ? `${debitCasa.accountNo} - ${debitCasa.accountTitle}` : "",
        loanWorkingAccountId: loan.workingAccountId,
        loanWorkingAccountLabel: `${loan.workingAccount.accountNo} - ${loan.workingAccount.accountTitle}`,
        totalAppliedMinor: alloc.totalAppliedMinor,
        totalPrincipalPaidMinor: alloc.totalPrincipalPaidMinor,
        accruedReceivableSettledMinor: alloc.accruedReceivableSettledMinor,
        directInterestIncomeMinor: alloc.directInterestIncomeMinor,
        penaltyInterestPaidMinor: alloc.penaltyInterestPaidMinor,
        valueDate,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL thu nợ vay không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      let fxMidRate = 1n;
      if (loan.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: loan.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(alloc.totalAppliedMinor, loan.currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const payload = {
        loanContractId: loan.id,
        contractRef: loan.contractRef,
        fundingSource: input.fundingSource,
        debitCasaAccountId: debitCasa?.id ?? null,
        debitCasaAccountNo: debitCasa?.accountNo ?? null,
        expectedOutstandingMinor: loan.outstandingMinor.toString(),
        expectedAccruedIntMinor: loan.accruedIntMinor.toString(),
        expectedPenaltyIntMinor: loan.penaltyIntMinor.toString(),
        totalAppliedMinor: alloc.totalAppliedMinor.toString(),
        overduePrincipalPaidMinor: alloc.overduePrincipalPaidMinor.toString(),
        penaltyInterestPaidMinor: alloc.penaltyInterestPaidMinor.toString(),
        inTermInterestPaidMinor: alloc.inTermInterestPaidMinor.toString(),
        accruedReceivableSettledMinor: alloc.accruedReceivableSettledMinor.toString(),
        directInterestIncomeMinor: alloc.directInterestIncomeMinor.toString(),
        inTermPrincipalPaidMinor: alloc.inTermPrincipalPaidMinor.toString(),
        prepaymentPrincipalPaidMinor: alloc.prepaymentPrincipalPaidMinor.toString(),
        totalPrincipalPaidMinor: alloc.totalPrincipalPaidMinor.toString(),
        nextOutstandingMinor: alloc.nextOutstandingMinor.toString(),
        nextAccruedIntMinor: alloc.nextAccruedIntMinor.toString(),
        nextOverduePrincipalMinor: alloc.nextOverduePrincipalMinor.toString(),
        nextPenaltyIntMinor: alloc.nextPenaltyIntMinor.toString(),
        nextLoanStatus: alloc.nextLoanStatus,
        scheduleUpdates: alloc.scheduleUpdates.map((u) => ({
          id: u.id,
          principalPaidMinor: u.principalPaidMinor.toString(),
          interestPaidMinor: u.interestPaidMinor.toString(),
          daysPastDue: u.daysPastDue,
          status: u.status,
        })),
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
            txRef: lpRef,
            module: "CREDIT",
            txType: "CR_PAY",
            currency: loan.currency,
            amountMinor: alloc.totalAppliedMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative:
              input.narrative.trim() ||
              `THU NO HD VAY ${loan.contractRef} (GOC: ${alloc.totalPrincipalPaidMinor.toString()} / LAI: ${alloc.totalInterestPaidMinor.toString()})`,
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
            comment: `Trình KSV duyệt thu nợ HĐ vay ${loan.contractRef} (${lpRef}).`,
          },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "CR_PAY_CREATE",
            entityType: "Transaction",
            entityId: lpRef,
            summary: `Lập lệnh thu nợ ${lpRef} cho HĐ ${loan.contractRef}.`,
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
            totalAppliedMinor: alloc.totalAppliedMinor.toString(),
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/loans/repay error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi lập lệnh thu nợ vay." }, { status: 500 });
  }
}
