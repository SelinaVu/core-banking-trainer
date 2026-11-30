import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateLoanSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { generateRepaymentSchedule } from "@/engines/rules/credit-saving-engine";
import { buildLoanDisbursementEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const loans = await prisma.loanContract.findMany({
    where: { classroomId: session.classroom.id },
    include: {
      customer: { select: { id: true, cifNo: true, fullName: true, customerType: true } },
      workingAccount: { select: { id: true, accountNo: true, currency: true } },
      schedules: { orderBy: { installmentNo: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    loans: loans.map((l) => {
      const dueOrOverdueInt = l.schedules
        .filter((s) => s.status === "OVERDUE" || s.status === "DUE")
        .reduce(
          (acc, s) =>
            acc + (s.interestDueMinor > s.interestPaidMinor ? s.interestDueMinor - s.interestPaidMinor : 0n),
          0n,
        );
      const duePrincipal = l.schedules
        .filter((s) => s.status === "DUE")
        .reduce(
          (acc, s) =>
            acc + (s.principalDueMinor > s.principalPaidMinor ? s.principalDueMinor - s.principalPaidMinor : 0n),
          0n,
        );
      const totalDueTodayMinor =
        l.overduePrincipalMinor +
        l.penaltyIntMinor +
        (dueOrOverdueInt > l.accruedIntMinor ? dueOrOverdueInt : l.accruedIntMinor) +
        duePrincipal;
      const maxDaysPastDue = l.schedules.reduce((m, s) => Math.max(m, s.daysPastDue), 0);

      return {
        id: l.id,
        contractRef: l.contractRef,
        currency: l.currency,
        principalMinor: l.principalMinor.toString(),
        outstandingMinor: l.outstandingMinor.toString(),
        accruedIntMinor: l.accruedIntMinor.toString(),
        overduePrincipalMinor: l.overduePrincipalMinor.toString(),
        penaltyIntMinor: l.penaltyIntMinor.toString(),
        totalDueTodayMinor: totalDueTodayMinor.toString(),
        maxDaysPastDue,
        interestRateBps: l.interestRateBps,
        termMonths: l.termMonths,
        repaymentMethod: l.repaymentMethod,
        loanGroup: l.loanGroup,
        openDate: l.openDate,
        maturityDate: l.maturityDate,
        status: l.status,
        customer: l.customer,
        workingAccount: l.workingAccount,
        schedules: l.schedules.map((s) => ({
          id: s.id,
          installmentNo: s.installmentNo,
          dueDate: s.dueDate,
          principalDueMinor: s.principalDueMinor.toString(),
          interestDueMinor: s.interestDueMinor.toString(),
          principalPaidMinor: s.principalPaidMinor.toString(),
          interestPaidMinor: s.interestPaidMinor.toString(),
          daysPastDue: s.daysPastDue,
          status: s.status,
        })),
      };
    }),
  });
}

/**
 * POST /api/loans — Create Loan Contract & Disbursement (CR-LOAN — SPEC 02 §3.2).
 * Auto-generates RepaymentSchedule; escalates to L3 if above KSV limit; disburses DR 2111 / CR 4211 upon AUTHORIZE.
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên / Chuyên viên QHKH (L1) mới được lập hợp đồng vay." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateLoanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu hợp đồng vay không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const openDate = session.classroom.businessDate;

    const [customer, disbCasa] = await Promise.all([
      prisma.customer.findFirst({ where: { id: input.customerId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.disbursementCasaAccountId, classroomId } }),
    ]);

    if (!customer || customer.status !== "ACTIVE") {
      return NextResponse.json({ error: "Không tìm thấy khách hàng đang hoạt động." }, { status: 400 });
    }
    if (
      !disbCasa ||
      disbCasa.status !== "ACTIVE" ||
      disbCasa.accountType !== "CASA" ||
      disbCasa.customerId !== customer.id ||
      disbCasa.currency !== input.currency
    ) {
      return NextResponse.json(
        { error: `Tài khoản giải ngân phải là CASA ${input.currency} đang ACTIVE thuộc đúng khách hàng.` },
        { status: 400 },
      );
    }

    const principalMinor = toMinorUnits(input.principalDisplay, input.currency);
    const interestRateBps = Math.round(input.annualRatePct * 100);
    const schedule = generateRepaymentSchedule({
      principalMinor,
      annualRateBps: interestRateBps,
      termMonths: input.termMonths,
      openDate,
      repaymentMethod: input.repaymentMethod,
    });
    const maturityDate = schedule[schedule.length - 1]?.dueDate ?? openDate;

    return await withClassroomWriteLock(classroomId, async () => {
      const ldRef = await allocateNextTxRef(prisma, classroomId, "LD", openDate);

      const prefixPattern = `301-${input.currency}-`;
      const existing = await prisma.account.findMany({
        where: { classroomId, accountNo: { startsWith: prefixPattern } },
        select: { accountNo: true },
      });
      const existingSet = new Set(existing.map((e) => e.accountNo));
      const cifDigits = customer.cifNo.replace(/\D/g, "").slice(0, 7).padEnd(7, "0");
      let seq = existing.length + 1;
      let workingAccNo = `${prefixPattern}${cifDigits}${seq}`;
      while (existingSet.has(workingAccNo)) {
        seq += 1;
        workingAccNo = `${prefixPattern}${cifDigits}${seq}`;
      }

      let fxMidRate = 1n;
      if (input.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: input.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(principalMinor, input.currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const created = await prisma.$transaction(async (tx) => {
        const workingAccount = await tx.account.create({
          data: {
            classroomId,
            accountNo: workingAccNo,
            customerId: customer.id,
            accountType: "LOAN_WORKING",
            categoryCode: "3001",
            productLine: `LOAN.${input.repaymentMethod}`,
            currency: input.currency,
            accountTitle: `TK VAY ${ldRef} - ${customer.shortName}`,
            shortTitle: customer.shortName,
            ledgerBalanceMinor: 0n,
            blockedMinor: 0n,
            interestRateBps,
            status: "PENDING_APPROVAL",
            openDate,
          },
        });

        const glEntries = buildLoanDisbursementEntries({
          contractRef: ldRef,
          currency: input.currency,
          principalMinor,
          loanWorkingAccountId: workingAccount.id,
          loanWorkingAccountLabel: `${workingAccount.accountNo} - ${workingAccount.accountTitle}`,
          disbursementCasaAccountId: disbCasa.id,
          disbursementCasaAccountLabel: `${disbCasa.accountNo} - ${disbCasa.accountTitle}`,
          valueDate: openDate,
        });
        if (!validateGlEntries(glEntries).valid) {
          throw new Error("INVALID_LOAN_GL");
        }

        const payload = {
          ...input,
          contractRef: ldRef,
          loanWorkingAccountId: workingAccount.id,
          loanWorkingAccountNo: workingAccount.accountNo,
          disbursementCasaAccountNo: disbCasa.accountNo,
          principalMinor: principalMinor.toString(),
          interestRateBps,
          openDate,
          maturityDate,
          schedulePreview: schedule.map((s) => ({
            installmentNo: s.installmentNo,
            dueDate: s.dueDate,
            principalDueMinor: s.principalDueMinor.toString(),
            interestDueMinor: s.interestDueMinor.toString(),
          })),
        };

        const attemptId = await resolveActiveAttemptId(
          classroomId,
          session.user.id,
          session.user.role,
          body?.attemptId,
        );

        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: ldRef,
            module: "CREDIT",
            txType: "CR_LOAN",
            currency: input.currency,
            amountMinor: principalMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative: `GIAI NGAN HD VAY ${ldRef} (${input.termMonths}M @ ${input.annualRatePct}% - ${input.repaymentMethod}): ${input.purpose}`,
            valueDate: openDate,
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
            comment: `Trình duyệt hợp đồng vay & giải ngân ${ldRef} (${input.principalDisplay} ${input.currency}, ${input.termMonths} kỳ).`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "CR_LOAN_CREATE",
            entityType: "Transaction",
            entityId: ldRef,
            summary: `Lập hợp đồng vay ${ldRef} cho CIF ${customer.cifNo} (${input.principalDisplay} ${input.currency}).`,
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
            maturityDate,
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/loans error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi lập hợp đồng vay." }, { status: 500 });
  }
}
