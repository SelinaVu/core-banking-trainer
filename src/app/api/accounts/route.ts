import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateAccountSchema } from "@/types/banking";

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

const ACCOUNT_TYPE_META: Record<
  "CASA" | "TF_DEPOSIT" | "SAVING",
  { prefix: string; categoryCode: string; productLine: string; defaultRateBps: number }
> = {
  CASA: {
    prefix: "101",
    categoryCode: "1001",
    productLine: "CURRENT.ACCOUNT",
    defaultRateBps: 20, // 0.20%/yr
  },
  SAVING: {
    prefix: "201",
    categoryCode: "2001",
    productLine: "SAVING.ACCOUNT",
    defaultRateBps: 550, // 5.50%/yr
  },
  TF_DEPOSIT: {
    prefix: "205",
    categoryCode: "2051",
    productLine: "TF.MARGIN.DEPOSIT",
    defaultRateBps: 0,
  },
};

/**
 * POST /api/accounts — Open CASA (101), TF Margin Deposit (205 / TF-DEP), or Saving (201) account (SPEC 01 §3).
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "KSV_L2" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1), KSV (L2) hoặc Admin mới được mở tài khoản khách hàng." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu mở tài khoản không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;

    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, classroomId },
    });
    if (!customer || customer.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Không tìm thấy khách hàng (CIF) đang hoạt động." },
        { status: 400 },
      );
    }

    const meta = ACCOUNT_TYPE_META[input.accountType];

    return await withClassroomWriteLock(classroomId, async () => {
      const prefixPattern = `${meta.prefix}-${input.currency}-`;
      const existing = await prisma.account.findMany({
        where: { classroomId, accountNo: { startsWith: prefixPattern } },
        select: { accountNo: true },
      });

      const cifDigits = customer.cifNo.replace(/\D/g, "").slice(0, 7).padEnd(7, "0");
      let seq = existing.length + 1;
      let accountNo = `${prefixPattern}${cifDigits}${seq}`;
      const existingSet = new Set(existing.map((e) => e.accountNo));
      while (existingSet.has(accountNo)) {
        seq += 1;
        accountNo = `${prefixPattern}${cifDigits}${seq}`;
      }

      const created = await prisma.$transaction(async (tx) => {
        const acc = await tx.account.create({
          data: {
            classroomId,
            accountNo,
            customerId: customer.id,
            accountType: input.accountType,
            categoryCode: meta.categoryCode,
            productLine: meta.productLine,
            currency: input.currency,
            accountTitle: input.accountTitle.trim().toUpperCase(),
            shortTitle: input.shortTitle.trim().toUpperCase() || customer.shortName,
            ledgerBalanceMinor: 0n,
            blockedMinor: 0n,
            interestRateBps: input.interestRateBps > 0 ? input.interestRateBps : meta.defaultRateBps,
            status: "ACTIVE",
            openDate: session.classroom.businessDate,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "ACCOUNT_OPEN",
            entityType: "Account",
            entityId: acc.accountNo,
            summary: `Mở tài khoản ${acc.accountType} ${acc.accountNo} (${acc.currency}) cho CIF ${customer.cifNo} (${customer.fullName}).`,
          },
        });

        return acc;
      });

      return NextResponse.json(
        {
          account: {
            id: created.id,
            accountNo: created.accountNo,
            accountType: created.accountType,
            currency: created.currency,
            status: created.status,
            ledgerBalanceMinor: created.ledgerBalanceMinor.toString(),
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/accounts error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi mở tài khoản mới." }, { status: 500 });
  }
}
