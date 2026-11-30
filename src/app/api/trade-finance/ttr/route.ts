import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateTtrSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { validateTtrTransaction } from "@/engines/rules/ttr-engine";
import { generateMt103 } from "@/engines/swift/mt103-generator";
import { buildTtrEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const txs = await prisma.transaction.findMany({
    where: {
      classroomId: session.classroom.id,
      module: "TTR",
    },
    include: {
      swiftMessages: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({
    transactions: txs.map((t) => ({
      id: t.id,
      txRef: t.txRef,
      txType: t.txType,
      currency: t.currency,
      amountMinor: t.amountMinor.toString(),
      status: t.status,
      valueDate: t.valueDate,
      narrative: t.narrative,
      payload: JSON.parse(t.payloadJson),
      swiftMessages: t.swiftMessages.map((s) => ({
        id: s.id,
        mtType: s.mtType,
        receiverBic: s.receiverBic,
        rawText: s.rawText,
        status: s.status,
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
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được khởi tạo lệnh TTR." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateTtrSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu lệnh chuyển tiền quốc tế TTR không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    const [customer, debitAcct, nostroAcct] = await Promise.all([
      prisma.customer.findFirst({ where: { id: input.customerId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.debitAccountId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.creditNostroAccountId, classroomId } }),
    ]);

    if (!customer || customer.status !== "ACTIVE") {
      return NextResponse.json({ error: "Không tìm thấy khách hàng hợp lệ." }, { status: 400 });
    }
    if (
      !debitAcct ||
      debitAcct.status !== "ACTIVE" ||
      debitAcct.accountType !== "CASA" ||
      debitAcct.customerId !== customer.id
    ) {
      return NextResponse.json(
        { error: "Tài khoản trích nợ phải là CASA đang ACTIVE và thuộc đúng khách hàng chuyển tiền." },
        { status: 400 },
      );
    }
    if (!nostroAcct || nostroAcct.accountType !== "NOSTRO" || nostroAcct.status !== "ACTIVE") {
      return NextResponse.json({ error: "Tài khoản Nostro ghi có không hợp lệ." }, { status: 400 });
    }

    const chargeAcct =
      input.chargeAccountId && input.chargeAccountId !== debitAcct.id
        ? await prisma.account.findFirst({ where: { id: input.chargeAccountId, classroomId } })
        : debitAcct;

    if (
      input.chargeBearer !== "BEN" &&
      !input.waiveCharges &&
      chargeAcct &&
      (chargeAcct.accountType !== "CASA" || chargeAcct.customerId !== customer.id)
    ) {
      return NextResponse.json(
        { error: "Tài khoản thu phí TTR phải là CASA thuộc đúng khách hàng chuyển tiền." },
        { status: 400 },
      );
    }

    const amountMinor = toMinorUnits(input.amountDisplay, debitAcct.currency);
    const commissionMinor = toMinorUnits(input.commissionDisplay, debitAcct.currency);
    const cableMinor = toMinorUnits(input.cableDisplay, debitAcct.currency);

    const validation = validateTtrTransaction({
      txType: input.txType,
      customerType: customer.customerType as "RETAIL" | "CORPORATE",
      debitCurrency: debitAcct.currency,
      creditCurrency: nostroAcct.currency,
      amountMinor,
      chargeBearer: input.chargeBearer,
      beneficiaryAccount: input.beneficiaryAccount,
      beneficiaryName: input.beneficiaryName,
      accountWithBankOption: input.accountWithBankOption,
      accountWithBankBic: input.accountWithBankBic,
      accountWithBankName: input.accountWithBankName,
      intermediaryBankBic: input.intermediaryBankBic,
      senderToReceiverInfo: input.senderToReceiverInfo,
      waiveCharges: input.waiveCharges,
      commissionMinor,
      cableMinor,
    });

    if (!validation.valid) {
      const firstCrit = validation.violations.find((v) => v.severity === "CRITICAL");
      return NextResponse.json(
        {
          error: firstCrit?.messageVi ?? "Lệnh TTR vi phạm quy tắc SWIFT MT103 / SPEC 03.",
          violations: validation.violations,
        },
        { status: 400 },
      );
    }

    // Check available balance on customer debit, charge, and bank Nostro accounts
    const totalNeededOnDebit =
      amountMinor +
      (input.chargeBearer !== "BEN" && chargeAcct?.id === debitAcct.id
        ? validation.derived.totalFeeWithVatMinor
        : 0n);
    if (debitAcct.ledgerBalanceMinor - debitAcct.blockedMinor < totalNeededOnDebit) {
      return NextResponse.json(
        { error: `Số dư khả dụng tài khoản ${debitAcct.accountNo} không đủ để chuyển tiền và thu phí.` },
        { status: 400 },
      );
    }
    if (
      nostroAcct.ledgerBalanceMinor - nostroAcct.blockedMinor <
      validation.derived.interbankSettle32AMinor
    ) {
      return NextResponse.json(
        { error: `Số dư khả dụng tài khoản Nostro ${nostroAcct.accountNo} không đủ để thanh toán quốc tế.` },
        { status: 400 },
      );
    }
    if (input.chargeBearer !== "BEN" && validation.derived.totalFeeWithVatMinor > 0n) {
      if (!chargeAcct || chargeAcct.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "Tài khoản thu phí không hợp lệ hoặc đang bị khóa." },
          { status: 400 },
        );
      }
      if (chargeAcct.id !== debitAcct.id) {
        if (chargeAcct.currency !== debitAcct.currency) {
          return NextResponse.json(
            { error: `Tài khoản thu phí (${chargeAcct.currency}) cần cùng loại tiền (${debitAcct.currency}).` },
            { status: 400 },
          );
        }
        if (
          chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor <
          validation.derived.totalFeeWithVatMinor
        ) {
          return NextResponse.json(
            { error: `Số dư tài khoản thu phí ${chargeAcct.accountNo} không đủ.` },
            { status: 400 },
          );
        }
      }
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const ftRef = await allocateNextTxRef(prisma, classroomId, "FT", valueDate);

      const narrative =
        input.remarks.trim() ||
        `CHUYEN TIEN ${input.txType} / ${input.orderingCustomerName} -> ${input.beneficiaryName}`;

      const glEntries = buildTtrEntries({
        ftRef,
        currency: debitAcct.currency,
        amountMinor,
        debitAccountId: debitAcct.id,
        debitAccountLabel: `${debitAcct.accountNo} - ${debitAcct.accountTitle}`,
        nostroAccountId: nostroAcct.id,
        nostroAccountLabel: `${nostroAcct.accountNo} - ${nostroAcct.accountTitle}`,
        chargeAccountId: chargeAcct?.id ?? debitAcct.id,
        chargeAccountLabel: chargeAcct
          ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}`
          : `${debitAcct.accountNo} - ${debitAcct.accountTitle}`,
        chargeBearer: input.chargeBearer,
        waiveCharges: input.waiveCharges,
        commissionMinor,
        cableMinor,
        valueDate,
        narrative,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL TTR không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      const mt103 = generateMt103({
        ftRef,
        valueDate,
        currency: debitAcct.currency,
        interbankSettle32AMinor: validation.derived.interbankSettle32AMinor,
        instructedAmount33BMinor: validation.derived.instructedAmount33BMinor,
        orderingAccountNo: debitAcct.accountNo,
        orderingCustomerName: input.orderingCustomerName,
        orderingCustomerAddress: input.orderingCustomerAddress,
        nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
        intermediaryBankBic: input.intermediaryBankBic,
        accountWithBankOption: input.accountWithBankOption,
        accountWithBankBic: input.accountWithBankBic,
        accountWithBankName: input.accountWithBankName,
        beneficiaryAccount: input.beneficiaryAccount,
        beneficiaryName: input.beneficiaryName,
        beneficiaryAddress: input.beneficiaryAddress,
        remittanceInfo70: input.remittanceInfo,
        chargeBearer71A: input.chargeBearer,
        senderCharges71FMinor: validation.derived.senderCharges71FMinor,
        senderToReceiverInfo72: input.senderToReceiverInfo,
      });

      let fxMidRate = 1n;
      if (debitAcct.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: debitAcct.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(amountMinor, debitAcct.currency, fxMidRate);
      const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: input.waiveCharges,
      });

      const payload = {
        ...input,
        ftRef,
        customerCifNo: customer.cifNo,
        customerType: customer.customerType,
        debitAccountNo: debitAcct.accountNo,
        debitCurrency: debitAcct.currency,
        creditNostroAccountNo: nostroAcct.accountNo,
        creditNostroBic: nostroAcct.bicCode,
        chargeAccountNo: chargeAcct?.accountNo ?? debitAcct.accountNo,
        commissionCode: validation.derived.commissionCode,
        interbankSettle32AMinor: validation.derived.interbankSettle32AMinor.toString(),
        instructedAmount33BMinor: validation.derived.instructedAmount33BMinor.toString(),
        senderCharges71FMinor: validation.derived.senderCharges71FMinor.toString(),
        totalChargeMinor: validation.derived.totalChargeMinor.toString(),
        vatMinor: validation.derived.vatMinor.toString(),
        totalFeeWithVatMinor: validation.derived.totalFeeWithVatMinor.toString(),
        swiftPreview: { mt103 },
      };

      const attemptId = await resolveActiveAttemptId(
        classroomId,
        session.user.id,
        session.user.role,
        body?.attemptId,
      );

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: ftRef,
            module: "TTR",
            txType: input.txType,
            currency: debitAcct.currency,
            amountMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative,
            valueDate,
            status: "PENDING_L2",
            version: 1,
            payloadJson: JSON.stringify(payload),
            payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
            glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
            escalationReasonsJson: JSON.stringify(escalation.reasons),
            creatorId: session.user.id,
            attemptId,
          },
        });

        await tx.transactionReview.create({
          data: {
            transactionId: rec.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: `Trình KSV (L2) kiểm soát lệnh TTR ${input.txType} (${ftRef}) & điện SWIFT MT103.`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "TTR_CREATE",
            entityType: "Transaction",
            entityId: ftRef,
            summary: `Khởi tạo chuyển tiền quốc tế TTR ${ftRef} (${input.txType}, ${input.chargeBearer}) trị giá ${input.amountDisplay} ${debitAcct.currency}.`,
          },
        });

        return rec;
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
    });
  } catch (err) {
    console.error("POST /api/trade-finance/ttr error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi khởi tạo lệnh TTR." },
      { status: 500 },
    );
  }
}
