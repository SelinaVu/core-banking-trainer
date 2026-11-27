import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() ?? "";

  const customers = await prisma.customer.findMany({
    where: {
      classroomId: session.classroom.id,
      ...(q
        ? {
            OR: [
              { cifNo: { contains: q } },
              { fullName: { contains: q } },
              { shortName: { contains: q } },
              { docId: { contains: q } },
            ],
          }
        : {}),
    },
    include: {
      accounts: {
        orderBy: { accountNo: "asc" },
      },
    },
    orderBy: { cifNo: "asc" },
  });

  return NextResponse.json({
    customers: customers.map((c) => ({
      id: c.id,
      cifNo: c.cifNo,
      customerType: c.customerType,
      shortName: c.shortName,
      fullName: c.fullName,
      englishName: c.englishName,
      docType: c.docType,
      docId: c.docId,
      address: c.address,
      englishAddress: c.englishAddress,
      phone: c.phone,
      email: c.email,
      sector: c.sector,
      industry: c.industry,
      legalRep: c.legalRep,
      chiefAccountant: c.chiefAccountant,
      ubo: c.ubo,
      status: c.status,
      accounts: c.accounts.map((a) => ({
        id: a.id,
        accountNo: a.accountNo,
        accountType: a.accountType,
        currency: a.currency,
        accountTitle: a.accountTitle,
        ledgerBalanceMinor: a.ledgerBalanceMinor.toString(),
        blockedMinor: a.blockedMinor.toString(),
        availableBalanceMinor: (a.ledgerBalanceMinor - a.blockedMinor).toString(),
        status: a.status,
      })),
    })),
  });
}
