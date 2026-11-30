import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateImportLcSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import {
  computeDefaultLcCharges,
  validateImportLcUcp600,
} from "@/engines/rules/ucp600-engine";
import { generateMt700, generateMt740 } from "@/engines/swift/mt700-generator";
import { buildImportLcIssueEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const docs = await prisma.tradeFinanceDoc.findMany({
    where: {
      classroomId: session.classroom.id,
      docCategory: "IMPORT_LC",
    },
    include: {
      customer: { select: { cifNo: true, fullName: true, englishName: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({
    docs: docs.map((d) => ({
      id: d.id,
      docRef: d.docRef,
      subType: d.subType,
      currency: d.currency,
      amountMinor: d.amountMinor.toString(),
      outstandingMinor: d.outstandingMinor.toString(),
      provPercent: d.provPercent,
      issuingDate: d.issuingDate,
      expiryDate: d.expiryDate,
      contingentExpiryDate: d.contingentExpiryDate,
      status: d.status,
      data: JSON.parse(d.dataJson),
      customer: d.customer,
      createdAt: d.createdAt.toISOString(),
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
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được lập hồ sơ phát hành L/C." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateImportLcSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu hồ sơ L/C không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const issuingDate = session.classroom.businessDate;

    // 1. Resolve Applicant Customer
    const applicant = await prisma.customer.findFirst({
      where: { id: input.applicantCustomerId, classroomId },
    });
    if (!applicant || applicant.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "Không tìm thấy khách hàng doanh nghiệp (Applicant) đang hoạt động." },
        { status: 400 },
      );
    }

    // 2. Compute minor unit amounts & default charges if 0
    const amountMinor = toMinorUnits(input.amountDisplay, input.currency);
    const defaultCharges = computeDefaultLcCharges(amountMinor, input.currency);
    const openChargeMinor = input.waiveCharges
      ? 0n
      : input.openChargeDisplay > 0
        ? toMinorUnits(input.openChargeDisplay, input.currency)
        : defaultCharges.openChargeMinor;
    const cableChargeMinor = input.waiveCharges
      ? 0n
      : toMinorUnits(input.cableChargeDisplay, input.currency);

    // 3. Validate UCP 600 & SPEC 05 business rules
    const ucpResult = validateImportLcUcp600({
      lcType: input.lcType,
      currency: input.currency,
      amountMinor,
      tolerancePlusPct: input.tolerancePlusPct,
      toleranceMinusPct: input.toleranceMinusPct,
      issuingDate,
      latestShipmentDate: input.latestShipmentDate,
      expiryDate: input.expiryDate,
      expiryPlace: input.expiryPlace,
      advisingBankBic: input.advisingBankBic,
      availableBy: input.availableBy,
      draftsAt: input.draftsAt,
      presentationDays: input.presentationDays,
      provPercent: input.provPercent,
      generateMt740: input.generateMt740,
      reimbursingBankOption: input.reimbursingBankOption,
      reimbursingBankBic: input.reimbursingBankBic,
      reimbursingBankName: input.reimbursingBankName,
      waiveCharges: input.waiveCharges,
      amortCharges: input.amortCharges,
      openChargeMinor,
      cableChargeMinor,
    });

    if (!ucpResult.valid) {
      const criticalMsgs = ucpResult.violations
        .filter((v) => v.severity === "CRITICAL")
        .map((v) => v.messageVi);
      return NextResponse.json(
        {
          error: criticalMsgs[0] ?? "Hồ sơ vi phạm quy tắc UCP 600.",
          violations: ucpResult.violations,
        },
        { status: 400 },
      );
    }

    // 4. Resolve accounts for Margin & Charges
    const customerAccounts = await prisma.account.findMany({
      where: { classroomId, customerId: applicant.id, status: "ACTIVE" },
    });

    const debitCasa =
      (input.debitCasaAccountId
        ? customerAccounts.find((a) => a.id === input.debitCasaAccountId)
        : customerAccounts.find(
            (a) => a.accountType === "CASA" && a.currency === input.currency,
          )) ?? null;

    const tfDeposit =
      (input.tfDepositAccountId
        ? customerAccounts.find((a) => a.id === input.tfDepositAccountId)
        : customerAccounts.find(
            (a) => a.accountType === "TF_DEPOSIT" && a.currency === input.currency,
          )) ?? null;

    const chargeAccount =
      (input.chargeAccountId
        ? customerAccounts.find((a) => a.id === input.chargeAccountId)
        : debitCasa) ?? null;

    const needsMargin = input.collectMarginOnIssue && ucpResult.derived.marginAmountMinor > 0n;
    const needsCharges = !input.waiveCharges && ucpResult.derived.totalChargeMinor > 0n;

    if (needsMargin && (!debitCasa || debitCasa.currency !== input.currency)) {
      return NextResponse.json(
        {
          error: `Khách hàng chưa có Tài khoản CASA ${input.currency} hợp lệ để trích ký quỹ phát hành L/C.`,
        },
        { status: 400 },
      );
    }
    if (needsMargin && (!tfDeposit || tfDeposit.currency !== input.currency)) {
      return NextResponse.json(
        {
          error: `Khách hàng chưa có Tài khoản Ký quỹ TF (4271) ${input.currency} để nhận tiền ký quỹ L/C.`,
        },
        { status: 400 },
      );
    }
    if (needsCharges && (!chargeAccount || chargeAccount.currency !== input.currency)) {
      return NextResponse.json(
        {
          error: `Thiếu tài khoản thu phí ${input.currency} hợp lệ (hoặc bật Miễn phí để trình L3).`,
        },
        { status: 400 },
      );
    }

    // Check available balance upfront
    const debitsByAccount = new Map<string, bigint>();
    if (needsMargin && debitCasa) {
      debitsByAccount.set(
        debitCasa.id,
        (debitsByAccount.get(debitCasa.id) ?? 0n) + ucpResult.derived.marginAmountMinor,
      );
    }
    if (needsCharges && chargeAccount) {
      debitsByAccount.set(
        chargeAccount.id,
        (debitsByAccount.get(chargeAccount.id) ?? 0n) + ucpResult.derived.totalChargeMinor,
      );
    }
    for (const [accId, requiredMinor] of debitsByAccount.entries()) {
      const acc = customerAccounts.find((a) => a.id === accId);
      if (acc) {
        const available = acc.ledgerBalanceMinor - acc.blockedMinor;
        if (available < requiredMinor) {
          return NextResponse.json(
            {
              error: `Số dư khả dụng tài khoản ${acc.accountNo} không đủ để trích ký quỹ & phí phát hành L/C.`,
            },
            { status: 400 },
          );
        }
      }
    }

    return await withClassroomWriteLock(classroomId, async () => {
      // 5. Generate unique T24-style TF-YYDDD-XXXXX reference under classroom write lock
      const lcRef = await allocateNextTxRef(prisma, classroomId, "TF", issuingDate);

      // 6. Build GL entries (On-Balance + Off-Balance 9211/9999) and validate
      const glEntries = buildImportLcIssueEntries({
        lcRef,
        currency: input.currency,
        offBalanceCommitmentMinor: ucpResult.derived.offBalanceCommitmentMinor,
        collectMarginOnIssue: input.collectMarginOnIssue,
        marginAmountMinor: ucpResult.derived.marginAmountMinor,
        debitCasaAccountId: debitCasa?.id ?? null,
        debitCasaAccountLabel: debitCasa
          ? `${debitCasa.accountNo} - ${debitCasa.accountTitle}`
          : "",
        tfDepositAccountId: tfDeposit?.id ?? null,
        tfDepositAccountLabel: tfDeposit
          ? `${tfDeposit.accountNo} - ${tfDeposit.accountTitle}`
          : "",
        waiveCharges: input.waiveCharges,
        amortCharges: input.amortCharges,
        chargeCurrency: input.currency,
        chargeAccountId: chargeAccount?.id ?? null,
        chargeAccountLabel: chargeAccount
          ? `${chargeAccount.accountNo} - ${chargeAccount.accountTitle}`
          : "",
        openChargeMinor,
        cableChargeMinor,
        valueDate: issuingDate,
        applicantName: input.applicantName,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL L/C không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      // 7. Generate SWIFT FIN MT700 (+ optional MT740)
      const mt700 = generateMt700({
        lcRef,
        issuingDate,
        expiryDate: input.expiryDate,
        expiryPlace: input.expiryPlace,
        applicantName: input.applicantName,
        applicantAddress: input.applicantAddress,
        beneficiaryName: input.beneficiaryName,
        beneficiaryAddress: input.beneficiaryAddress,
        advisingBankBic: input.advisingBankBic,
        currency: input.currency,
        amountMinor,
        tolerancePlusPct: input.tolerancePlusPct,
        toleranceMinusPct: input.toleranceMinusPct,
        availableWith: input.availableWith,
        availableBy: input.availableBy,
        draftsAt: input.draftsAt,
        drawee: input.drawee,
        partialShipments: input.partialShipments,
        transhipment: input.transhipment,
        portOfLoading: input.portOfLoading,
        portOfDischarge: input.portOfDischarge,
        latestShipmentDate: input.latestShipmentDate,
        goodsDescription: input.goodsDescription,
        documentsRequired: input.documentsRequired,
        additionalConditions: input.additionalConditions,
        presentationDays: input.presentationDays,
        confirmationInstructions: input.confirmationInstructions,
        reimbursingBankBic: input.reimbursingBankBic,
        reimbursingBankName: input.reimbursingBankName,
      });

      const mt740 =
        input.generateMt740 && (input.reimbursingBankBic || input.reimbursingBankName)
          ? generateMt740({
              lcRef,
              expiryDate: input.expiryDate,
              expiryPlace: input.expiryPlace,
              reimbursingBankBic: input.reimbursingBankBic || input.advisingBankBic,
              availableWith: input.availableWith,
              beneficiaryName: input.beneficiaryName,
              currency: input.currency,
              amountMinor,
              tolerancePlusPct: input.tolerancePlusPct,
              toleranceMinusPct: input.toleranceMinusPct,
              draftsAt: input.draftsAt,
              reimbursingChargeBearer: input.reimbursingChargeBearer,
              senderToReceiverInfo: input.mt740SenderToReceiverInfo,
            })
          : null;

      // 8. FX Conversion & 3-Tier Escalation check
      let fxMidRate = 1n;
      if (input.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: input.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(amountMinor, input.currency, fxMidRate);
      const lcLoanPrincipalVndMinor = convertToVndMinor(
        ucpResult.derived.loanPrincipalMinor,
        input.currency,
        fxMidRate,
      );

      const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges: input.waiveCharges,
        provPercent: input.provPercent,
        lcLoanPrincipalVndMinor,
      });

      const narrative = `ISSUE ${input.lcType} ${lcRef} / ${input.applicantName} -> ${input.beneficiaryName}`;

      const payload = {
        ...input,
        lcRef,
        issuingDate,
        applicantCifNo: applicant.cifNo,
        contingentExpiryDate: ucpResult.derived.contingentExpiryDate,
        validityDays: ucpResult.derived.validityDays,
        amortMonths: ucpResult.derived.amortMonths,
        marginAmountMinor: ucpResult.derived.marginAmountMinor.toString(),
        loanPrincipalMinor: ucpResult.derived.loanPrincipalMinor.toString(),
        loanPrincipalVndMinor: lcLoanPrincipalVndMinor.toString(),
        offBalanceCommitmentMinor: ucpResult.derived.offBalanceCommitmentMinor.toString(),
        openChargeMinor: openChargeMinor.toString(),
        cableChargeMinor: cableChargeMinor.toString(),
        vatMinor: ucpResult.derived.vatMinor.toString(),
        totalChargeMinor: ucpResult.derived.totalChargeMinor.toString(),
        debitCasaAccountId: debitCasa?.id ?? null,
        debitCasaAccountNo: debitCasa?.accountNo ?? null,
        tfDepositAccountId: tfDeposit?.id ?? null,
        tfDepositAccountNo: tfDeposit?.accountNo ?? null,
        chargeAccountId: chargeAccount?.id ?? null,
        chargeAccountNo: chargeAccount?.accountNo ?? null,
        ucpViolations: ucpResult.violations,
        swiftPreview: {
          mt700,
          mt740,
        },
      };

      const attemptId = await resolveActiveAttemptId(
        classroomId,
        session.user.id,
        session.user.role,
        body?.attemptId,
      );

      // 9. Persist Transaction in PENDING_L2 (always enters L2 KSV queue first per Banking Invariants)
      const created = await prisma.$transaction(async (tx) => {
        const record = await tx.transaction.create({
          data: {
            classroomId,
            txRef: lcRef,
            module: "IMPORT_LC",
            txType: input.lcType,
            currency: input.currency,
            amountMinor,
            amountVndEquivMinor,
            waiveCharges: input.waiveCharges,
            narrative,
            valueDate: issuingDate,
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
            transactionId: record.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: `Trình hồ sơ phát hành ${input.lcType} (${lcRef}) — KSV (L2) kiểm soát UCP 600 & SWIFT MT700${mt740 ? "/MT740" : ""}.`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "LC_ISS_CREATE",
            entityType: "Transaction",
            entityId: lcRef,
            summary: `Khởi tạo phát hành Import L/C ${lcRef} (${input.lcType}) trị giá ${input.amountDisplay} ${input.currency}, ký quỹ ${input.provPercent}%.`,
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
            contingentExpiryDate: ucpResult.derived.contingentExpiryDate,
            warnings: ucpResult.violations.filter((v) => v.severity === "WARNING"),
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/lc error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi khởi tạo hồ sơ phát hành Import L/C." },
      { status: 500 },
    );
  }
}
