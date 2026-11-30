import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateSavingSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { computeSavingOpenTerms, type SavingAccountMeta } from "@/engines/rules/credit-saving-engine";
import { buildSavingOpenEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accounts = await prisma.account.findMany({
    where: {
      classroomId: session.classroom.id,
      accountType: "SAVING",
    },
    include: {
      customer: { select: { id: true, cifNo: true, fullName: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    savings: accounts.map((a) => {
      let meta: Partial<SavingAccountMeta> = {};
      try {
        meta = JSON.parse(a.metaJson) as Partial<SavingAccountMeta>;
      } catch {
        meta = {};
      }
      return {
        id: a.id,
        accountNo: a.accountNo,
        currency: a.currency,
        accountTitle: a.accountTitle,
        ledgerBalanceMinor: a.ledgerBalanceMinor.toString(),
        interestRateBps: a.interestRateBps,
        status: a.status,
        openDate: a.openDate,
        closeDate: a.closeDate,
        meta,
        customer: a.customer,
      };
    }),
  });
}

/**
 * POST /api/savings — Open Term Saving Deposit (SAV-OPEN: ARREAR / PERIODIC / DISCOUNTED, SPEC 02 §2.2).
 * Creates saving account in PENDING_APPROVAL + PENDING_L2 transaction; activated upon L2/L3 AUTHORIZE.
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) mới được mở sổ tiết kiệm." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateSavingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu mở sổ tiết kiệm không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const openDate = session.classroom.businessDate;

    const [customer, linkedCasa] = await Promise.all([
      prisma.customer.findFirst({ where: { id: input.customerId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.linkedCasaAccountId, classroomId } }),
    ]);

    if (!customer || customer.status !== "ACTIVE") {
      return NextResponse.json({ error: "Không tìm thấy khách hàng đang hoạt động." }, { status: 400 });
    }
    if (
      !linkedCasa ||
      linkedCasa.status !== "ACTIVE" ||
      linkedCasa.accountType !== "CASA" ||
      linkedCasa.customerId !== customer.id ||
      linkedCasa.currency !== input.currency
    ) {
      return NextResponse.json(
        { error: `Tài khoản CASA liên kết phải đang ACTIVE, cùng tiền tệ ${input.currency} và thuộc đúng khách hàng.` },
        { status: 400 },
      );
    }

    const principalMinor = toMinorUnits(input.principalDisplay, input.currency);
    if (
      input.fundingSource === "CASA" &&
      linkedCasa.ledgerBalanceMinor - linkedCasa.blockedMinor < principalMinor
    ) {
      return NextResponse.json(
        { error: `Số dư khả dụng tài khoản CASA ${linkedCasa.accountNo} không đủ để mở sổ tiết kiệm.` },
        { status: 400 },
      );
    }

    const annualRateBps = Math.round(input.annualRatePct * 100);
    const terms = computeSavingOpenTerms({
      principalMinor,
      annualRateBps,
      termMonths: input.termMonths,
      openDate,
      interestMethod: input.interestMethod,
    });

    return await withClassroomWriteLock(classroomId, async () => {
      const svRef = await allocateNextTxRef(prisma, classroomId, "SV", openDate);
      const prefixPattern = `201-${input.currency}-`;
      const existing = await prisma.account.findMany({
        where: { classroomId, accountNo: { startsWith: prefixPattern } },
        select: { accountNo: true },
      });
      const existingSet = new Set(existing.map((e) => e.accountNo));
      const cifDigits = customer.cifNo.replace(/\D/g, "").slice(0, 7).padEnd(7, "0");
      let seq = existing.length + 1;
      let savingAccNo = `${prefixPattern}${cifDigits}${seq}`;
      while (existingSet.has(savingAccNo)) {
        seq += 1;
        savingAccNo = `${prefixPattern}${cifDigits}${seq}`;
      }

      const meta: SavingAccountMeta = {
        interestMethod: input.interestMethod,
        termMonths: input.termMonths,
        maturityDate: terms.maturityDate,
        rolloverOption: input.rolloverOption,
        linkedCasaAccountId: linkedCasa.id,
        linkedCasaAccountNo: linkedCasa.accountNo,
        accruedIntMinor: "0",
        prepaidIntMinor: terms.prepaidInterestMinor.toString(),
        demandRateBps: 20,
      };

      let fxMidRate = 1n;
      if (input.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: input.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(principalMinor, input.currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const created = await prisma.$transaction(async (tx) => {
        const savingAccount = await tx.account.create({
          data: {
            classroomId,
            accountNo: savingAccNo,
            customerId: customer.id,
            accountType: "SAVING",
            categoryCode: "2001",
            productLine: `SAVING.${input.interestMethod}`,
            currency: input.currency,
            accountTitle: `SO TIET KIEM ${input.termMonths}M (${input.interestMethod}) - ${customer.shortName}`,
            shortTitle: customer.shortName,
            ledgerBalanceMinor: 0n,
            blockedMinor: 0n,
            interestRateBps: annualRateBps,
            status: "PENDING_APPROVAL",
            openDate,
            metaJson: JSON.stringify(meta),
          },
        });

        const glEntries = buildSavingOpenEntries({
          savingRef: svRef,
          currency: input.currency,
          principalMinor,
          fundingSource: input.fundingSource,
          linkedCasaAccountId: linkedCasa.id,
          linkedCasaAccountLabel: `${linkedCasa.accountNo} - ${linkedCasa.accountTitle}`,
          savingAccountId: savingAccount.id,
          savingAccountLabel: `${savingAccount.accountNo} - ${savingAccount.accountTitle}`,
          prepaidInterestMinor: terms.prepaidInterestMinor,
          valueDate: openDate,
        });

        const glCheck = validateGlEntries(glEntries);
        if (!glCheck.valid) {
          throw new Error("INVALID_SAVING_GL");
        }

        const payload = {
          ...input,
          svRef,
          savingAccountId: savingAccount.id,
          savingAccountNo: savingAccount.accountNo,
          linkedCasaAccountNo: linkedCasa.accountNo,
          principalMinor: principalMinor.toString(),
          annualRateBps,
          maturityDate: terms.maturityDate,
          prepaidInterestMinor: terms.prepaidInterestMinor.toString(),
          expectedMaturityInterestMinor: terms.expectedMaturityInterestMinor.toString(),
        };

        const attemptId = await resolveActiveAttemptId(
          classroomId,
          session.user.id,
          session.user.role,
          body?.attemptId,
        );

        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: svRef,
            module: "TELLER",
            txType: "SAV_OPEN",
            currency: input.currency,
            amountMinor: principalMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative:
              input.narrative.trim() ||
              `MO SO TIET KIEM ${input.interestMethod} ${input.termMonths}M (${input.annualRatePct}%/YR) ${savingAccNo}`,
            valueDate: openDate,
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
            comment: `Trình KSV duyệt mở sổ tiết kiệm ${savingAccNo} (${input.interestMethod}, ${input.termMonths}M @ ${input.annualRatePct}%).`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "SAV_OPEN_CREATE",
            entityType: "Transaction",
            entityId: svRef,
            summary: `Mở sổ tiết kiệm ${savingAccNo} (${input.principalDisplay} ${input.currency}, ${input.interestMethod}).`,
          },
        });

        return { rec, savingAccount };
      });

      return NextResponse.json(
        {
          transaction: {
            id: created.rec.id,
            txRef: created.rec.txRef,
            status: created.rec.status,
            savingAccountNo: created.savingAccount.accountNo,
            maturityDate: terms.maturityDate,
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/savings error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi mở sổ tiết kiệm." }, { status: 500 });
  }
}
