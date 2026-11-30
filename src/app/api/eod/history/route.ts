import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const classroomId = session.classroom.id;

  const [runs, activeLcs, loans] = await Promise.all([
    prisma.eodRun.findMany({
      where: { classroomId },
      include: { executedBy: { select: { username: true, fullName: true } } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.tradeFinanceDoc.findMany({
      where: { classroomId, docCategory: "IMPORT_LC" },
      select: {
        id: true,
        docRef: true,
        subType: true,
        currency: true,
        amountMinor: true,
        outstandingMinor: true,
        expiryDate: true,
        contingentExpiryDate: true,
        status: true,
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.loanContract.findMany({
      where: { classroomId },
      select: {
        id: true,
        contractRef: true,
        currency: true,
        outstandingMinor: true,
        accruedIntMinor: true,
        overduePrincipalMinor: true,
        penaltyIntMinor: true,
        loanGroup: true,
        status: true,
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  return NextResponse.json({
    businessDate: session.classroom.businessDate,
    runs: runs.map((r) => ({
      id: r.id,
      fromDate: r.fromDate,
      toDate: r.toDate,
      durationMs: r.durationMs,
      executedBy: r.executedBy,
      summary: JSON.parse(r.summaryJson),
      createdAt: r.createdAt.toISOString(),
    })),
    tradeDocs: activeLcs.map((d) => ({
      ...d,
      amountMinor: d.amountMinor.toString(),
      outstandingMinor: d.outstandingMinor.toString(),
    })),
    loans: loans.map((l) => ({
      ...l,
      outstandingMinor: l.outstandingMinor.toString(),
      accruedIntMinor: l.accruedIntMinor.toString(),
      overduePrincipalMinor: l.overduePrincipalMinor.toString(),
      penaltyIntMinor: l.penaltyIntMinor.toString(),
    })),
  });
}
