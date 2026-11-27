import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type")?.trim();
  const q = searchParams.get("q")?.trim() ?? "";

  const accounts = await prisma.account.findMany({
    where: {
      classroomId: session.classroom.id,
      ...(type ? { accountType: type } : {}),
      ...(q
        ? {
            OR: [
              { accountNo: { contains: q } },
              { accountTitle: { contains: q } },
              { bicCode: { contains: q } },
            ],
          }
        : {}),
    },
    include: {
      customer: { select: { cifNo: true, fullName: true, customerType: true } },
    },
    orderBy: [{ accountType: "asc" }, { accountNo: "asc" }],
  });

  return NextResponse.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      accountNo: a.accountNo,
      accountType: a.accountType,
      categoryCode: a.categoryCode,
      productLine: a.productLine,
      currency: a.currency,
      accountTitle: a.accountTitle,
      shortTitle: a.shortTitle,
      bicCode: a.bicCode,
      ledgerBalanceMinor: a.ledgerBalanceMinor.toString(),
      blockedMinor: a.blockedMinor.toString(),
      availableBalanceMinor: (a.ledgerBalanceMinor - a.blockedMinor).toString(),
      status: a.status,
      openDate: a.openDate,
      customer: a.customer,
    })),
  });
}
