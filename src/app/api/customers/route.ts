import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { stripVietnameseDiacritics } from "@/lib/cccd-ocr";
import { CreateCustomerSchema } from "@/types/banking";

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
      dateOfBirth: c.dateOfBirth,
      address: c.address,
      englishAddress: c.englishAddress,
      phone: c.phone,
      email: c.email,
      sector: c.sector,
      industry: c.industry,
      legalRep: c.legalRep,
      chiefAccountant: c.chiefAccountant,
      ubo: c.ubo,
      signatureDataUrl: c.signatureDataUrl,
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

/**
 * POST /api/customers — Open Retail (1XXXXXX) or Corporate (2XXXXXX) CIF + Signature (SPEC 01 §2).
 * Enforces unique docId per classroom (CIF-002: DUPLICATE_DOC_ID).
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "KSV_L2" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1), KSV (L2) hoặc Admin mới được mở hồ sơ CIF." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu hồ sơ khách hàng (CIF) không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const docIdClean = input.docId.trim().toUpperCase();

    // SPEC 01 §2.1 & §2.2 format checks
    if (input.docType === "CCCD" && !/^\d{12}$/.test(docIdClean)) {
      return NextResponse.json(
        { error: "Số CCCD cá nhân phải gồm đúng 12 chữ số.", code: "INVALID_CCCD" },
        { status: 400 },
      );
    }
    if (input.customerType === "CORPORATE" && input.docType === "TAX_ID" && !/^[0-9-]{10,14}$/.test(docIdClean)) {
      return NextResponse.json(
        { error: "Mã số thuế doanh nghiệp phải gồm 10 hoặc 13 chữ số.", code: "INVALID_TAX_ID" },
        { status: 400 },
      );
    }
    if (input.issueDate && input.issueDate > session.classroom.businessDate) {
      return NextResponse.json(
        { error: "Ngày cấp giấy tờ không được lớn hơn ngày nghiệp vụ hiện tại." },
        { status: 400 },
      );
    }

    return await withClassroomWriteLock(classroomId, async () => {
      // Golden Case CIF-002: duplicate docId check in same classroom
      const dup = await prisma.customer.findUnique({
        where: { classroomId_docId: { classroomId, docId: docIdClean } },
      });
      if (dup) {
        return NextResponse.json(
          {
            error: `Giấy tờ định danh (${input.docType}: ${docIdClean}) đã tồn tại cho CIF ${dup.cifNo} trong lớp học.`,
            code: "DUPLICATE_DOC_ID",
          },
          { status: 400 },
        );
      }

      // Generate unique 7-digit CIF: 1XXXXXX for RETAIL, 2XXXXXX for CORPORATE
      const prefix = input.customerType === "CORPORATE" ? "2" : "1";
      const existing = await prisma.customer.findMany({
        where: { classroomId, cifNo: { startsWith: prefix } },
        select: { cifNo: true },
      });
      let maxNum = Number(`${prefix}000000`);
      for (const row of existing) {
        const parsedNum = Number(row.cifNo);
        if (Number.isFinite(parsedNum) && parsedNum > maxNum) {
          maxNum = parsedNum;
        }
      }
      const nextCifNo = String(maxNum + 1);

      const derivedShortName = (
        input.shortName.trim() || stripVietnameseDiacritics(input.fullName)
      )
        .toUpperCase()
        .slice(0, 35);
      const derivedEnglishName = (
        input.englishName.trim() || stripVietnameseDiacritics(input.fullName)
      )
        .toUpperCase()
        .slice(0, 160);
      const derivedEnglishAddress = (
        input.englishAddress.trim() || stripVietnameseDiacritics(input.address)
      )
        .toUpperCase()
        .slice(0, 240);

      const created = await prisma.$transaction(async (tx) => {
        const customer = await tx.customer.create({
          data: {
            classroomId,
            cifNo: nextCifNo,
            customerType: input.customerType,
            shortName: derivedShortName,
            fullName: input.fullName.trim(),
            englishName: derivedEnglishName,
            docType: input.docType,
            docId: docIdClean,
            issueDate: input.issueDate || session.classroom.businessDate,
            issuePlace: input.issuePlace || "CUC CSQLHC VE TTXH",
            dateOfBirth: input.dateOfBirth || null,
            nationality: input.nationality.toUpperCase(),
            address: input.address.trim(),
            englishAddress: derivedEnglishAddress,
            phone: input.phone.trim() || null,
            email: input.email.trim() || null,
            sector:
              input.sector ||
              (input.customerType === "CORPORATE" ? "300-Private Enterprises" : "200-Individuals"),
            industry: input.industry || (input.customerType === "CORPORATE" ? "4690-Import/Export" : "1000-General"),
            legalRep: input.legalRep.trim() || null,
            chiefAccountant: input.chiefAccountant.trim() || null,
            ubo: input.ubo.trim() || null,
            signatureDataUrl: input.signatureDataUrl || null,
            status: "ACTIVE",
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "CIF_CREATE",
            entityType: "Customer",
            entityId: customer.cifNo,
            summary: `Mở mới hồ sơ CIF ${customer.cifNo} (${customer.customerType}) — ${customer.fullName} (${customer.docType}: ${customer.docId}).`,
          },
        });

        return customer;
      });

      return NextResponse.json(
        {
          customer: {
            id: created.id,
            cifNo: created.cifNo,
            customerType: created.customerType,
            fullName: created.fullName,
            status: created.status,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/customers error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi mở hồ sơ CIF." }, { status: 500 });
  }
}
