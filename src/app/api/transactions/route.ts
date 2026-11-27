import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  CreateTellerTxSchema,
  serializeGlEntries,
  type GlEntryInput,
} from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { generateTxRef } from "@/lib/julian-id";
import {
  buildCashDepositEntries,
  buildInternalTransferEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status")?.trim();

  const txs = await prisma.transaction.findMany({
    where: {
      classroomId: session.classroom.id,
      ...(status && status !== "ALL" ? { status } : {}),
    },
    include: {
      creator: { select: { id: true, username: true, fullName: true, role: true } },
      checker: { select: { id: true, username: true, fullName: true, role: true } },
      director: { select: { id: true, username: true, fullName: true, role: true } },
      reviews: {
        include: { reviewer: { select: { username: true, fullName: true, role: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });

  return NextResponse.json({
    transactions: txs.map((t) => ({
      id: t.id,
      txRef: t.txRef,
      module: t.module,
      txType: t.txType,
      currency: t.currency,
      amountMinor: t.amountMinor.toString(),
      amountVndEquivMinor: t.amountVndEquivMinor.toString(),
      waiveCharges: t.waiveCharges,
      narrative: t.narrative,
      valueDate: t.valueDate,
      status: t.status,
      version: t.version,
      payload: JSON.parse(t.payloadJson),
      payloadHistory: JSON.parse(t.payloadHistoryJson),
      glPreview: JSON.parse(t.glPreviewJson),
      escalationReasons: JSON.parse(t.escalationReasonsJson),
      creator: t.creator,
      checker: t.checker,
      director: t.director,
      authorizedAt: t.authorizedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      reviews: t.reviews.map((r) => ({
        id: r.id,
        version: r.version,
        action: r.action,
        reviewerRole: r.reviewerRole,
        reviewerName: r.reviewer.fullName,
        comment: r.comment,
        discrepancies: JSON.parse(r.discrepanciesJson),
        createdAt: r.createdAt.toISOString(),
      })),
    })),
  });
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) hoặc Admin mới được khởi tạo giao dịch mới." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateTellerTxSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu giao dịch không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    const creditAccount = await prisma.account.findFirst({
      where: { id: input.creditAccountId, classroomId },
    });
    if (!creditAccount || creditAccount.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Tài khoản ghi có không tồn tại hoặc không ở trạng thái ACTIVE." },
        { status: 400 },
      );
    }
    if (creditAccount.currency !== input.currency) {
      return NextResponse.json(
        {
          error: `Loại tiền giao dịch (${input.currency}) không khớp loại tiền tài khoản ghi có (${creditAccount.currency}).`,
        },
        { status: 400 },
      );
    }

    const amountMinor = toMinorUnits(input.amountDisplay, input.currency);
    const feeMinor = toMinorUnits(input.feeDisplay, input.currency);

    let debitAccount = null;
    let glEntries: GlEntryInput[];

    if (input.txType === "TT_DEP") {
      glEntries = buildCashDepositEntries({
        creditAccountId: creditAccount.id,
        creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
        currency: input.currency,
        amountMinor,
        valueDate,
        narrative: input.narrative,
      });
    } else {
      if (!input.debitAccountId) {
        return NextResponse.json(
          { error: "Chuyển khoản nội bộ bắt buộc chọn Tài khoản ghi nợ." },
          { status: 400 },
        );
      }
      if (input.debitAccountId === input.creditAccountId) {
        return NextResponse.json(
          { error: "Tài khoản ghi nợ và tài khoản ghi có không được trùng nhau." },
          { status: 400 },
        );
      }
      debitAccount = await prisma.account.findFirst({
        where: { id: input.debitAccountId, classroomId },
      });
      if (!debitAccount || debitAccount.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "Tài khoản ghi nợ không tồn tại hoặc đang bị khóa." },
          { status: 400 },
        );
      }
      if (debitAccount.currency !== input.currency) {
        return NextResponse.json(
          {
            error: `Tài khoản ghi nợ (${debitAccount.currency}) và ghi có (${creditAccount.currency}) phải cùng loại tiền.`,
          },
          { status: 400 },
        );
      }

      const totalRequired =
        amountMinor + (input.waiveCharges ? 0n : feeMinor + (feeMinor * 10n) / 100n);
      const available = debitAccount.ledgerBalanceMinor - debitAccount.blockedMinor;
      if (available < totalRequired) {
        return NextResponse.json(
          { error: "Số dư khả dụng tài khoản ghi nợ không đủ để thực hiện giao dịch + phí." },
          { status: 400 },
        );
      }

      glEntries = buildInternalTransferEntries({
        debitAccountId: debitAccount.id,
        debitAccountLabel: `${debitAccount.accountNo} - ${debitAccount.accountTitle}`,
        creditAccountId: creditAccount.id,
        creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
        currency: input.currency,
        amountMinor,
        feeMinor,
        waiveCharges: input.waiveCharges,
        valueDate,
        narrative: input.narrative,
      });
    }

    const glCheck = validateGlEntries(glEntries);
    if (!glCheck.valid) {
      return NextResponse.json(
        { error: "Bút toán GL dự kiến không cân đối.", glErrors: glCheck.errors },
        { status: 400 },
      );
    }

    let fxMidRate = 1n;
    if (input.currency !== "VND") {
      const fx = await prisma.fxRate.findUnique({
        where: { classroomId_currency: { classroomId, currency: input.currency } },
      });
      fxMidRate = fx?.midRateMinor ?? 25400n;
    }
    const amountVndEquivMinor = convertToVndMinor(amountMinor, input.currency, fxMidRate);

    const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);
    const escalation = evaluateEscalation({
      amountVndEquivMinor,
      ksvLimitVndMinor: ksvLimit,
      waiveCharges: input.waiveCharges,
    });

    const txCount = await prisma.transaction.count({ where: { classroomId } });
    const prefix = input.txType === "TT_DEP" ? "TT" : "FT";
    const txRef = generateTxRef(prefix, valueDate, txCount + 1);

    const payload = {
      ...input,
      debitAccountNo: debitAccount?.accountNo ?? null,
      creditAccountNo: creditAccount.accountNo,
    };

    const created = await prisma.$transaction(async (tx) => {
      const record = await tx.transaction.create({
        data: {
          classroomId,
          txRef,
          module: input.txType === "TT_DEP" ? "TELLER" : "TRANSFER",
          txType: input.txType,
          currency: input.currency,
          amountMinor,
          amountVndEquivMinor,
          waiveCharges: input.waiveCharges,
          narrative: input.narrative,
          valueDate,
          status: "PENDING_L2",
          version: 1,
          payloadJson: JSON.stringify(payload),
          payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
          glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
          escalationReasonsJson: JSON.stringify(escalation.reasons),
          creatorId: session.user.id,
        },
      });

      await tx.transactionReview.create({
        data: {
          transactionId: record.id,
          version: 1,
          action: "SUBMIT",
          reviewerId: session.user.id,
          reviewerRole: session.user.role,
          comment: "Trình Kiểm soát viên (L2) phê duyệt.",
        },
      });

      await tx.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: "TX_CREATE",
          entityType: "Transaction",
          entityId: record.txRef,
          summary: `Khởi tạo giao dịch ${record.txRef} (${record.txType}) số tiền ${input.amountDisplay} ${input.currency}.`,
        },
      });

      return record;
    });

    return NextResponse.json(
      {
        transaction: {
          id: created.id,
          txRef: created.txRef,
          status: created.status,
          escalationReasons: escalation.reasons,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("POST /api/transactions error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi tạo giao dịch." }, { status: 500 });
  }
}
