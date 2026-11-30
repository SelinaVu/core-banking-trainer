import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const ledgerType = searchParams.get("ledgerType")?.trim();
  const glCode = searchParams.get("glCode")?.trim();

  const whereClause = {
    classroomId: session.classroom.id,
    ...(ledgerType && ledgerType !== "ALL" ? { ledgerType } : {}),
    ...(glCode ? { glCode } : {}),
  };

  const [chartOfAccounts, entries, groupedTotals] = await Promise.all([
    prisma.chartOfAccount.findMany({ orderBy: { glCode: "asc" } }),
    prisma.gLEntry.findMany({
      where: whereClause,
      include: {
        account: { select: { accountNo: true, accountTitle: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 200,
    }),
    prisma.gLEntry.groupBy({
      by: ["ledgerType", "currency", "side"],
      where: whereClause,
      _sum: { amountMinor: true },
    }),
  ]);

  const coaMap = new Map(chartOfAccounts.map((c) => [c.glCode, c]));

  // Compute balance proof across ALL matching classroom GL entries (unaffected by take: 200)
  const totalsMap = new Map<
    string,
    { ledgerType: string; currency: string; debitMinor: bigint; creditMinor: bigint }
  >();
  for (const g of groupedTotals) {
    const key = `${g.ledgerType}::${g.currency}`;
    const item = totalsMap.get(key) ?? {
      ledgerType: g.ledgerType,
      currency: g.currency,
      debitMinor: 0n,
      creditMinor: 0n,
    };
    const sumMinor = g._sum.amountMinor ?? 0n;
    if (g.side === "DEBIT") item.debitMinor += sumMinor;
    else item.creditMinor += sumMinor;
    totalsMap.set(key, item);
  }

  return NextResponse.json({
    chartOfAccounts,
    balanceProof: Array.from(totalsMap.values()).map((b) => ({
      ledgerType: b.ledgerType,
      currency: b.currency,
      debitMinor: b.debitMinor.toString(),
      creditMinor: b.creditMinor.toString(),
      isBalanced: b.debitMinor === b.creditMinor,
    })),
    entries: entries.map((e) => {
      const coa = coaMap.get(e.glCode);
      return {
        id: e.id,
        txRef: e.txRef,
        ledgerType: e.ledgerType,
        side: e.side,
        glCode: e.glCode,
        glNameVi: coa?.nameVi ?? e.glCode,
        glNameEn: coa?.nameEn ?? e.glCode,
        accountNo: e.account?.accountNo ?? null,
        accountTitle: e.account?.accountTitle ?? null,
        currency: e.currency,
        amountMinor: e.amountMinor.toString(),
        valueDate: e.valueDate,
        postingDate: e.postingDate,
        narrative: e.narrative,
        createdAt: e.createdAt.toISOString(),
      };
    }),
  });
}
