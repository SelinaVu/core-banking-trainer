import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const classroomId = session.classroom.id;

  const [
    pendingL2Count,
    pendingL3Count,
    revertedCount,
    authorizedCount,
    customerCount,
    accounts,
    fxRates,
    recentLogs,
  ] = await Promise.all([
    prisma.transaction.count({ where: { classroomId, status: "PENDING_L2" } }),
    prisma.transaction.count({ where: { classroomId, status: "PENDING_L3" } }),
    prisma.transaction.count({ where: { classroomId, status: "REVERTED" } }),
    prisma.transaction.count({ where: { classroomId, status: "AUTHORIZED" } }),
    prisma.customer.count({ where: { classroomId } }),
    prisma.account.findMany({
      where: { classroomId, accountType: { in: ["CASA", "SAVING", "TF_DEPOSIT"] } },
      select: { currency: true, ledgerBalanceMinor: true, accountType: true },
    }),
    prisma.fxRate.findMany({ where: { classroomId }, orderBy: { currency: "asc" } }),
    prisma.auditLog.findMany({
      where: { classroomId },
      include: { user: { select: { username: true, fullName: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  let totalCustomerVndMinor = 0n;
  let totalCustomerUsdMinor = 0n;
  for (const acc of accounts) {
    if (acc.currency === "VND") totalCustomerVndMinor += acc.ledgerBalanceMinor;
    if (acc.currency === "USD") totalCustomerUsdMinor += acc.ledgerBalanceMinor;
  }

  return NextResponse.json({
    counts: {
      pendingL2: pendingL2Count,
      pendingL3: pendingL3Count,
      reverted: revertedCount,
      authorized: authorizedCount,
      customers: customerCount,
      accounts: accounts.length,
    },
    totals: {
      customerDepositVndMinor: totalCustomerVndMinor.toString(),
      customerDepositUsdMinor: totalCustomerUsdMinor.toString(),
    },
    fxRates: fxRates.map((r) => ({
      currency: r.currency,
      buyRateMinor: r.buyRateMinor.toString(),
      sellRateMinor: r.sellRateMinor.toString(),
      midRateMinor: r.midRateMinor.toString(),
      effectiveDate: r.effectiveDate,
    })),
    recentLogs: recentLogs.map((l) => ({
      id: l.id,
      action: l.action,
      actorRole: l.actorRole,
      actorName: l.user?.fullName ?? "System",
      entityType: l.entityType,
      entityId: l.entityId,
      summary: l.summary,
      createdAt: l.createdAt.toISOString(),
    })),
  });
}
