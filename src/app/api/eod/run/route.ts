import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { RunEodRequestSchema, serializeGlEntries } from "@/types/banking";
import { addDaysIso } from "@/engines/rules/ucp600-engine";
import { runInstantEodEngine } from "@/engines/eod/eod-engine";

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "DIRECTOR_L3" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giám đốc Chi nhánh (L3) hoặc Giảng viên/Admin mới có thẩm quyền chạy Instant EOD." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = RunEodRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Tham số chạy EOD không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const startedAt = Date.now();
    const classroomId = session.classroom.id;

    return await withClassroomWriteLock(classroomId, async () => {
      const classroom = await prisma.classroom.findUnique({ where: { id: classroomId } });
      if (!classroom) {
        return NextResponse.json({ error: "Không tìm thấy lớp học." }, { status: 404 });
      }

      const fromDate = classroom.businessDate;
      const toDate = parsed.data.targetDate ?? addDaysIso(fromDate, parsed.data.jumpDays ?? 1);

      // Pre-EOD Pending Guard (SPEC 02 Section 4.1)
      const pendingCount = await prisma.transaction.count({
        where: {
          classroomId,
          status: { in: ["PENDING_L2", "PENDING_L3"] },
        },
      });
      if (pendingCount > 0 && !parsed.data.allowWithPending) {
        return NextResponse.json(
          {
            error: `Còn ${pendingCount} giao dịch đang chờ duyệt (L2/L3). Xác nhận giữ nguyên hàng đợi để tiếp tục chạy EOD.`,
            code: "PENDING_TRANSACTIONS_EXIST",
            pendingCount,
          },
          { status: 409 },
        );
      }

      // Load all active snapshots scoped strictly to classroomId
      const [accounts, loans, tradeDocs] = await Promise.all([
        prisma.account.findMany({
          where: { classroomId, status: "ACTIVE" },
        }),
        prisma.loanContract.findMany({
          where: { classroomId, status: "ACTIVE" },
          include: { schedules: { orderBy: { installmentNo: "asc" } } },
        }),
        prisma.tradeFinanceDoc.findMany({
          where: { classroomId, status: "ACTIVE" },
        }),
      ]);

      // Pure in-memory EOD calculation
      const eodResult = runInstantEodEngine({
        classroomId,
        fromDate,
        toDate,
        accounts: accounts.map((a) => ({
          id: a.id,
          accountNo: a.accountNo,
          accountType: a.accountType,
          currency: a.currency,
          ledgerBalanceMinor: a.ledgerBalanceMinor,
          interestRateBps: a.interestRateBps,
          status: a.status,
          metaJson: a.metaJson,
        })),
        loans: loans.map((l) => ({
          id: l.id,
          contractRef: l.contractRef,
          currency: l.currency,
          outstandingMinor: l.outstandingMinor,
          accruedIntMinor: l.accruedIntMinor,
          overduePrincipalMinor: l.overduePrincipalMinor,
          penaltyIntMinor: l.penaltyIntMinor,
          interestRateBps: l.interestRateBps,
          loanGroup: l.loanGroup,
          status: l.status,
          schedules: l.schedules.map((s) => ({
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
        })),
        tradeDocs: tradeDocs.map((d) => ({
          id: d.id,
          docRef: d.docRef,
          docCategory: d.docCategory,
          currency: d.currency,
          outstandingMinor: d.outstandingMinor,
          expiryDate: d.expiryDate,
          contingentExpiryDate: d.contingentExpiryDate,
          maturityDate: d.maturityDate,
          status: d.status,
          dataJson: d.dataJson,
        })),
      });

      if (!eodResult.ok) {
        return NextResponse.json(
          { error: eodResult.message, code: eodResult.code },
          { status: 400 },
        );
      }

      const eodTxRef = await allocateNextTxRef(prisma, classroomId, "EOD", toDate);

      // Atomic Batch Commit
      const durationMs = Math.max(1, Date.now() - startedAt);

      const committed = await prisma.$transaction(async (tx) => {
        // Optimistic businessDate guard inside DB transaction
        const dateRoll = await tx.classroom.updateMany({
          where: { id: classroomId, businessDate: fromDate },
          data: { businessDate: toDate },
        });
        if (dateRoll.count !== 1) {
          throw new Error("EOD_CONCURRENT_CONFLICT");
        }

        // 1. Post EOD Transaction + Balanced GL Entries (On-Balance + Off-Balance)
        if (eodResult.glEntries.length > 0) {
          const totalVndDebit = eodResult.glEntries
            .filter((e) => e.side === "DEBIT" && e.currency === "VND")
            .reduce((acc, e) => acc + e.amountMinor, 0n);

          const eodTx = await tx.transaction.create({
            data: {
              classroomId,
              txRef: eodTxRef,
              module: "EOD",
              txType: "EOD_BATCH",
              currency: "VND",
              amountMinor: totalVndDebit,
              amountVndEquivMinor: totalVndDebit,
              waiveCharges: false,
              narrative: `INSTANT EOD (${fromDate} -> ${toDate}, +${eodResult.summary.daysElapsed}D)`,
              valueDate: toDate,
              status: "AUTHORIZED",
              version: 1,
              payloadJson: JSON.stringify(eodResult.summary),
              payloadHistoryJson: JSON.stringify([{ version: 1, payload: eodResult.summary }]),
              glPreviewJson: JSON.stringify(serializeGlEntries(eodResult.glEntries)),
              escalationReasonsJson: "[]",
              creatorId: session.user.id,
              directorId: session.user.id,
              authorizedAt: new Date(),
            },
          });

          for (const entry of eodResult.glEntries) {
            await tx.gLEntry.create({
              data: {
                classroomId,
                transactionId: eodTx.id,
                txRef: eodTxRef,
                ledgerType: entry.ledgerType,
                side: entry.side,
                glCode: entry.glCode,
                accountId: entry.accountId,
                currency: entry.currency,
                amountMinor: entry.amountMinor,
                valueDate: entry.valueDate,
                postingDate: toDate,
                narrative: entry.narrative,
              },
            });
          }
        }

        // 1b. Apply Saving Account updates (accruedIntMinor meta, maturity payout/rollover/closure)
        for (const au of eodResult.accountUpdates) {
          await tx.account.update({
            where: { id: au.id },
            data: {
              ...(au.balanceDeltaMinor !== 0n
                ? { ledgerBalanceMinor: { increment: au.balanceDeltaMinor } }
                : {}),
              ...(au.metaJson !== undefined ? { metaJson: au.metaJson } : {}),
              ...(au.status !== undefined ? { status: au.status } : {}),
              ...(au.closeDate !== undefined ? { closeDate: au.closeDate } : {}),
            },
          });
        }

        // 2. Apply RepaymentSchedule updates
        for (const su of eodResult.scheduleUpdates) {
          await tx.repaymentSchedule.update({
            where: { id: su.id },
            data: { daysPastDue: su.daysPastDue, status: su.status },
          });
        }

        // 3. Apply LoanContract updates (accrued, overdue, penalty, Circular 31 loanGroup)
        for (const lu of eodResult.loanUpdates) {
          await tx.loanContract.update({
            where: { id: lu.id },
            data: {
              accruedIntMinor: lu.accruedIntMinor,
              overduePrincipalMinor: lu.overduePrincipalMinor,
              penaltyIntMinor: lu.penaltyIntMinor,
              loanGroup: lu.loanGroup,
            },
          });
        }

        // 4. Apply TradeFinanceDoc updates (amortization + EXPIRED_CLOSED off-balance release)
        for (const tu of eodResult.tradeDocUpdates) {
          await tx.tradeFinanceDoc.update({
            where: { id: tu.id },
            data: {
              status: tu.status,
              outstandingMinor: tu.outstandingMinor,
              dataJson: tu.dataJson,
            },
          });
        }

        const finalDurationMs = Math.max(durationMs, Date.now() - startedAt);
        const eodRun = await tx.eodRun.create({
          data: {
            classroomId,
            fromDate,
            toDate,
            durationMs: finalDurationMs,
            summaryJson: JSON.stringify({ ...eodResult.summary, eodTxRef }),
            executedById: session.user.id,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "EOD_RUN",
            entityType: "Classroom",
            entityId: classroom.code,
            summary: `Instant EOD ${fromDate} → ${toDate} (+${eodResult.summary.daysElapsed}d): ${eodResult.summary.totalGlEntries} bút toán GL, ${eodResult.summary.lcsExpiredClosedCount} L/C hết hạn đóng ngoại bảng, ${eodResult.summary.loansDowngradedCount} khoản vay chuyển nhóm nợ (${finalDurationMs}ms).`,
          },
        });

        return { eodRun, finalDurationMs };
      });

      return NextResponse.json({
        eodRun: {
          id: committed.eodRun.id,
          fromDate,
          toDate,
          durationMs: committed.finalDurationMs,
          eodTxRef,
          summary: eodResult.summary,
          createdAt: committed.eodRun.createdAt.toISOString(),
        },
        newBusinessDate: toDate,
      });
    });
  } catch (err) {
    console.error("POST /api/eod/run error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi chạy Instant EOD." }, { status: 500 });
  }
}
