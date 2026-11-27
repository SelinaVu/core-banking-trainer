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

  const [chartOfAccounts, entries] = await Promise.all([
    prisma.chartOfAccount.findMany({ orderBy: { glCode: "asc" } }),
    prisma.gLEntry.findMany({
      where: {
        classroomId: session.classroom.id,
        ...(ledgerType && ledgerType !== "ALL" ? { ledgerType } : {}),
        ...(glCode ? { glCode } : {}),
      },
      include: {
        account: { select: { accountNo: true, accountTitle: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 200,
    }),
  ]);

  const coaMap = new Map(chartOfAccounts.map((c) => [c.glCode, c]));

  // Compute balance proof grouped by (ledgerType, currency)
  const totalsMap = new Map<
    string,
    { ledgerType: string; currency: string; debitMinor: bigint; creditMinor: bigint }
  >();
  for (const e of entries) {
    const key = `${e.ledgerType}::${e.currency}`;
    const item = totalsMap.get(key) ?? {
      ledgerType: e.ledgerType,
      currency: e.currency,
      debitMinor: 0n,
      creditMinor: 0n,
    };
    if (e.side === "DEBIT") item.debitMinor += e.amountMinor;
    else item.creditMinor += e.amountMinor;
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
