import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  deserializeGlEntries,
  serializeGlEntries,
  TxActionRequestSchema,
  type GlEntryInput,
  type SerializedGlEntry,
  type TxStatus,
} from "@/types/banking";
import {
  buildCashDepositEntries,
  buildImportLcIssueEntries,
  buildInternalTransferEntries,
  buildReversalEntries,
  buildTtrEntries,
  computeAccountBalanceDelta,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { transitionTransaction } from "@/engines/approval/approval-engine";
import {
  computeDefaultLcCharges,
  validateImportLcUcp600,
  type AvailableByCode,
  type LcTypeCode,
} from "@/engines/rules/ucp600-engine";
import {
  validateTtrTransaction,
  type TtrChargeBearer,
  type TtrTxType,
} from "@/engines/rules/ttr-engine";
import { generateMt700, generateMt740 } from "@/engines/swift/mt700-generator";
import { generateMt103 } from "@/engines/swift/mt103-generator";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";

class InsufficientBalanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientBalanceError";
  }
}

class ConcurrentStateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConcurrentStateConflictError";
  }
}

class LcLifecycleStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LcLifecycleStateError";
  }
}

interface SwiftPayloadItem {
  mtType: string;
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  relatedRef: string | null;
  rawText: string;
  tags: Record<string, string>;
}

const LC_ISSUE_TYPES = new Set(["ILCP", "ILCD", "ILCA", "ILCM", "ILCS", "ILCU"]);

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const body = await req.json();
    const parsed = TxActionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu thao tác không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const reqData = parsed.data;
    const classroomId = session.classroom.id;

    return await withClassroomWriteLock(classroomId, async () => {
    const txRecord = await prisma.transaction.findFirst({
      where: { id, classroomId },
    });
    if (!txRecord) {
      return NextResponse.json({ error: "Không tìm thấy giao dịch." }, { status: 404 });
    }

    let nextPayload = JSON.parse(txRecord.payloadJson) as Record<string, unknown>;
    let nextAmountMinor = txRecord.amountMinor;
    let nextAmountVndEquivMinor = txRecord.amountVndEquivMinor;
    let nextWaiveCharges = txRecord.waiveCharges;
    let nextNarrative = txRecord.narrative;
    let nextTxType = txRecord.txType;
    let nextGlEntries: GlEntryInput[] = deserializeGlEntries(
      JSON.parse(txRecord.glPreviewJson) as SerializedGlEntry[],
    );

    // =========================================================================
    // RESUBMIT: Rebuild validation, GL preview & SWIFT preview for Teller / TTR / LC-ISS
    // =========================================================================
    if (reqData.action === "RESUBMIT" && reqData.updatedPayload) {
      const upd = reqData.updatedPayload;
      nextPayload = { ...nextPayload, ...upd };
      const currency = txRecord.currency;
      const amountDisplay = Number(nextPayload.amountDisplay ?? 0);
      nextWaiveCharges = Boolean(nextPayload.waiveCharges);
      nextAmountMinor = toMinorUnits(amountDisplay, currency);

      if (nextAmountMinor <= 0n && txRecord.txType !== "MT199") {
        return NextResponse.json(
          { error: "Số tiền giao dịch khi gửi lại phải lớn hơn 0." },
          { status: 400 },
        );
      }

      let fxMidRate = 1n;
      if (currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      nextAmountVndEquivMinor = convertToVndMinor(nextAmountMinor, currency, fxMidRate);

      if (txRecord.module === "TTR" && txRecord.txType !== "MT199") {
        const ttrType = String(nextPayload.txType ?? txRecord.txType) as TtrTxType;
        const chargeBearer = String(nextPayload.chargeBearer ?? "SHA") as TtrChargeBearer;
        const commissionMinor = toMinorUnits(Number(nextPayload.commissionDisplay ?? 20), currency);
        const cableMinor = toMinorUnits(Number(nextPayload.cableDisplay ?? 5), currency);

        const [customer, debitAcct, nostroAcct] = await Promise.all([
          nextPayload.customerId
            ? prisma.customer.findFirst({ where: { id: String(nextPayload.customerId), classroomId } })
            : null,
          prisma.account.findFirst({ where: { id: String(nextPayload.debitAccountId), classroomId } }),
          prisma.account.findFirst({ where: { id: String(nextPayload.creditNostroAccountId), classroomId } }),
        ]);

        if (
          !debitAcct ||
          debitAcct.status !== "ACTIVE" ||
          debitAcct.accountType !== "CASA" ||
          debitAcct.currency !== currency ||
          (customer && debitAcct.customerId !== customer.id)
        ) {
          return NextResponse.json(
            {
              error: `Tài khoản trích nợ phải là CASA đang ACTIVE, thuộc đúng khách hàng và khớp loại tiền ${currency}.`,
            },
            { status: 400 },
          );
        }
        if (
          !nostroAcct ||
          nostroAcct.status !== "ACTIVE" ||
          nostroAcct.accountType !== "NOSTRO" ||
          nostroAcct.currency !== currency
        ) {
          return NextResponse.json(
            { error: `Tài khoản Nostro ghi có phải đang ACTIVE và khớp loại tiền ${currency}.` },
            { status: 400 },
          );
        }

        const validation = validateTtrTransaction({
          txType: ttrType,
          customerType: (customer?.customerType ??
            String(nextPayload.customerType ?? "CORPORATE")) as "RETAIL" | "CORPORATE",
          debitCurrency: debitAcct.currency,
          creditCurrency: nostroAcct.currency,
          amountMinor: nextAmountMinor,
          chargeBearer,
          beneficiaryAccount: String(nextPayload.beneficiaryAccount ?? ""),
          beneficiaryName: String(nextPayload.beneficiaryName ?? ""),
          accountWithBankOption: (nextPayload.accountWithBankOption as "A" | "B" | "D") ?? "A",
          accountWithBankBic: String(nextPayload.accountWithBankBic ?? ""),
          accountWithBankName: String(nextPayload.accountWithBankName ?? ""),
          intermediaryBankBic: String(nextPayload.intermediaryBankBic ?? ""),
          senderToReceiverInfo: String(nextPayload.senderToReceiverInfo ?? ""),
          waiveCharges: nextWaiveCharges,
          commissionMinor,
          cableMinor,
        });

        if (!validation.valid) {
          const crit = validation.violations.find((v) => v.severity === "CRITICAL");
          return NextResponse.json(
            { error: crit?.messageVi ?? "Lệnh TTR sau sửa vẫn vi phạm chuẩn SWIFT MT103.", violations: validation.violations },
            { status: 400 },
          );
        }

        const chargeAcct =
          nextPayload.chargeAccountId && String(nextPayload.chargeAccountId) !== debitAcct.id
            ? await prisma.account.findFirst({ where: { id: String(nextPayload.chargeAccountId), classroomId } })
            : debitAcct;

        const neededOnDebit =
          nextAmountMinor +
          (chargeBearer !== "BEN" && chargeAcct?.id === debitAcct.id
            ? validation.derived.totalFeeWithVatMinor
            : 0n);
        if (debitAcct.ledgerBalanceMinor - debitAcct.blockedMinor < neededOnDebit) {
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
            { error: `Số dư khả dụng tài khoản Nostro ${nostroAcct.accountNo} không đủ.` },
            { status: 400 },
          );
        }
        if (chargeBearer !== "BEN" && validation.derived.totalFeeWithVatMinor > 0n) {
          if (
            !chargeAcct ||
            chargeAcct.status !== "ACTIVE" ||
            chargeAcct.accountType !== "CASA" ||
            chargeAcct.currency !== currency ||
            (customer && chargeAcct.customerId !== customer.id)
          ) {
            return NextResponse.json(
              {
                error: `Tài khoản thu phí phải là CASA đang ACTIVE, thuộc đúng khách hàng và cùng loại tiền ${currency}.`,
              },
              { status: 400 },
            );
          }
          if (
            chargeAcct.id !== debitAcct.id &&
            chargeAcct.ledgerBalanceMinor - chargeAcct.blockedMinor <
              validation.derived.totalFeeWithVatMinor
          ) {
            return NextResponse.json(
              { error: `Số dư tài khoản thu phí ${chargeAcct.accountNo} không đủ.` },
              { status: 400 },
            );
          }
        }

        nextTxType = ttrType;
        nextNarrative = `CHUYEN TIEN ${ttrType} / ${String(nextPayload.orderingCustomerName ?? "")} -> ${String(nextPayload.beneficiaryName ?? "")}`;

        nextGlEntries = buildTtrEntries({
          ftRef: txRecord.txRef,
          currency,
          amountMinor: nextAmountMinor,
          debitAccountId: debitAcct.id,
          debitAccountLabel: `${debitAcct.accountNo} - ${debitAcct.accountTitle}`,
          nostroAccountId: nostroAcct.id,
          nostroAccountLabel: `${nostroAcct.accountNo} - ${nostroAcct.accountTitle}`,
          chargeAccountId: chargeAcct?.id ?? debitAcct.id,
          chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}` : "",
          chargeBearer,
          waiveCharges: nextWaiveCharges,
          commissionMinor,
          cableMinor,
          valueDate: session.classroom.businessDate,
          narrative: nextNarrative,
        });

        const mt103 = generateMt103({
          ftRef: txRecord.txRef,
          valueDate: session.classroom.businessDate,
          currency,
          interbankSettle32AMinor: validation.derived.interbankSettle32AMinor,
          instructedAmount33BMinor: validation.derived.instructedAmount33BMinor,
          orderingAccountNo: debitAcct.accountNo,
          orderingCustomerName: String(nextPayload.orderingCustomerName ?? ""),
          orderingCustomerAddress: String(nextPayload.orderingCustomerAddress ?? ""),
          nostroBankBic: nostroAcct.bicCode ?? "CHASUS33XXX",
          intermediaryBankBic: String(nextPayload.intermediaryBankBic ?? ""),
          accountWithBankOption: (nextPayload.accountWithBankOption as "A" | "B" | "D") ?? "A",
          accountWithBankBic: String(nextPayload.accountWithBankBic ?? ""),
          accountWithBankName: String(nextPayload.accountWithBankName ?? ""),
          beneficiaryAccount: String(nextPayload.beneficiaryAccount ?? ""),
          beneficiaryName: String(nextPayload.beneficiaryName ?? ""),
          beneficiaryAddress: String(nextPayload.beneficiaryAddress ?? ""),
          remittanceInfo70: String(nextPayload.remittanceInfo ?? ""),
          chargeBearer71A: chargeBearer,
          senderCharges71FMinor: validation.derived.senderCharges71FMinor,
          senderToReceiverInfo72: String(nextPayload.senderToReceiverInfo ?? ""),
        });

        nextPayload = {
          ...nextPayload,
          txType: ttrType,
          debitAccountNo: debitAcct.accountNo,
          creditNostroAccountNo: nostroAcct.accountNo,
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
      } else if (txRecord.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(txRecord.txType)) {
        const lcType = String(nextPayload.lcType ?? txRecord.txType) as LcTypeCode;
        const availableBy = String(nextPayload.availableBy ?? "PAYMENT") as AvailableByCode;
        const issuingDate = String(nextPayload.issuingDate ?? session.classroom.businessDate);
        const latestShipmentDate = String(nextPayload.latestShipmentDate ?? "");
        const expiryDate = String(nextPayload.expiryDate ?? "");
        const expiryPlace = String(nextPayload.expiryPlace ?? "");
        const advisingBankBic = String(nextPayload.advisingBankBic ?? "");
        const tolerancePlusPct = Number(nextPayload.tolerancePlusPct ?? 0);
        const toleranceMinusPct = Number(nextPayload.toleranceMinusPct ?? 0);
        const provPercent = Number(nextPayload.provPercent ?? 0);
        const amortCharges = Boolean(nextPayload.amortCharges);
        const generateMt740Flag = Boolean(nextPayload.generateMt740);
        const collectMarginOnIssue = nextPayload.collectMarginOnIssue !== false;

        const defaultCharges = computeDefaultLcCharges(nextAmountMinor, currency);
        const openChargeDisplay = Number(nextPayload.openChargeDisplay ?? 0);
        const cableChargeDisplay = Number(nextPayload.cableChargeDisplay ?? 30);
        const openChargeMinor = nextWaiveCharges
          ? 0n
          : openChargeDisplay > 0
            ? toMinorUnits(openChargeDisplay, currency)
            : defaultCharges.openChargeMinor;
        const cableChargeMinor = nextWaiveCharges
          ? 0n
          : toMinorUnits(cableChargeDisplay, currency);

        const ucpResult = validateImportLcUcp600({
          lcType,
          currency,
          amountMinor: nextAmountMinor,
          tolerancePlusPct,
          toleranceMinusPct,
          issuingDate,
          latestShipmentDate,
          expiryDate,
          expiryPlace,
          advisingBankBic,
          availableBy,
          draftsAt: String(nextPayload.draftsAt ?? ""),
          presentationDays: Number(nextPayload.presentationDays ?? 21),
          provPercent,
          generateMt740: generateMt740Flag,
          reimbursingBankOption: (nextPayload.reimbursingBankOption as "A" | "B" | "D") ?? "A",
          reimbursingBankBic: String(nextPayload.reimbursingBankBic ?? ""),
          reimbursingBankName: String(nextPayload.reimbursingBankName ?? ""),
          waiveCharges: nextWaiveCharges,
          amortCharges,
          openChargeMinor,
          cableChargeMinor,
        });

        if (!ucpResult.valid) {
          const critical = ucpResult.violations.find((v) => v.severity === "CRITICAL");
          return NextResponse.json(
            {
              error: critical?.messageVi ?? "Hồ sơ L/C sau khi sửa vẫn vi phạm quy tắc UCP 600.",
              violations: ucpResult.violations,
            },
            { status: 400 },
          );
        }

        const applicantId = String(nextPayload.applicantCustomerId ?? "");
        const customerAccounts = applicantId
          ? await prisma.account.findMany({
              where: { classroomId, customerId: applicantId, status: "ACTIVE" },
            })
          : [];

        const debitCasa =
          (nextPayload.debitCasaAccountId
            ? customerAccounts.find((a) => a.id === String(nextPayload.debitCasaAccountId))
            : customerAccounts.find((a) => a.accountType === "CASA" && a.currency === currency)) ??
          null;
        const tfDeposit =
          (nextPayload.tfDepositAccountId
            ? customerAccounts.find((a) => a.id === String(nextPayload.tfDepositAccountId))
            : customerAccounts.find(
                (a) => a.accountType === "TF_DEPOSIT" && a.currency === currency,
              )) ?? null;
        const chargeAcct =
          (nextPayload.chargeAccountId
            ? customerAccounts.find((a) => a.id === String(nextPayload.chargeAccountId))
            : debitCasa) ?? null;

        const needsMargin = collectMarginOnIssue && ucpResult.derived.marginAmountMinor > 0n;
        const needsCharges = !nextWaiveCharges && ucpResult.derived.totalChargeMinor > 0n;

        if (needsMargin && (!debitCasa || debitCasa.currency !== currency)) {
          return NextResponse.json(
            { error: `Khách hàng chưa có Tài khoản CASA ${currency} hợp lệ để trích ký quỹ L/C.` },
            { status: 400 },
          );
        }
        if (needsMargin && (!tfDeposit || tfDeposit.currency !== currency)) {
          return NextResponse.json(
            { error: `Khách hàng chưa có Tài khoản Ký quỹ TF (4271) ${currency} hợp lệ.` },
            { status: 400 },
          );
        }
        if (needsCharges && (!chargeAcct || chargeAcct.currency !== currency)) {
          return NextResponse.json(
            { error: `Thiếu tài khoản thu phí ${currency} hợp lệ (hoặc bật Miễn phí để trình L3).` },
            { status: 400 },
          );
        }

        const debitsByAcct = new Map<string, bigint>();
        if (needsMargin && debitCasa) {
          debitsByAcct.set(
            debitCasa.id,
            (debitsByAcct.get(debitCasa.id) ?? 0n) + ucpResult.derived.marginAmountMinor,
          );
        }
        if (needsCharges && chargeAcct) {
          debitsByAcct.set(
            chargeAcct.id,
            (debitsByAcct.get(chargeAcct.id) ?? 0n) + ucpResult.derived.totalChargeMinor,
          );
        }
        for (const [accId, reqMinor] of debitsByAcct.entries()) {
          const acc = customerAccounts.find((a) => a.id === accId);
          if (acc && acc.ledgerBalanceMinor - acc.blockedMinor < reqMinor) {
            return NextResponse.json(
              { error: `Số dư khả dụng tài khoản ${acc.accountNo} không đủ để trích ký quỹ & phí L/C.` },
              { status: 400 },
            );
          }
        }

        const applicantName = String(nextPayload.applicantName ?? "");
        const beneficiaryName = String(nextPayload.beneficiaryName ?? "");
        nextTxType = lcType;
        nextNarrative = `ISSUE ${lcType} ${txRecord.txRef} / ${applicantName} -> ${beneficiaryName}`;

        nextGlEntries = buildImportLcIssueEntries({
          lcRef: txRecord.txRef,
          currency,
          offBalanceCommitmentMinor: ucpResult.derived.offBalanceCommitmentMinor,
          collectMarginOnIssue,
          marginAmountMinor: ucpResult.derived.marginAmountMinor,
          debitCasaAccountId: debitCasa?.id ?? null,
          debitCasaAccountLabel: debitCasa
            ? `${debitCasa.accountNo} - ${debitCasa.accountTitle}`
            : "",
          tfDepositAccountId: tfDeposit?.id ?? null,
          tfDepositAccountLabel: tfDeposit
            ? `${tfDeposit.accountNo} - ${tfDeposit.accountTitle}`
            : "",
          waiveCharges: nextWaiveCharges,
          amortCharges,
          chargeCurrency: currency,
          chargeAccountId: chargeAcct?.id ?? null,
          chargeAccountLabel: chargeAcct
            ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}`
            : "",
          openChargeMinor,
          cableChargeMinor,
          valueDate: issuingDate,
          applicantName,
        });

        const mt700 = generateMt700({
          lcRef: txRecord.txRef,
          issuingDate,
          expiryDate,
          expiryPlace,
          applicantName,
          applicantAddress: String(nextPayload.applicantAddress ?? ""),
          beneficiaryName,
          beneficiaryAddress: String(nextPayload.beneficiaryAddress ?? ""),
          advisingBankBic,
          currency,
          amountMinor: nextAmountMinor,
          tolerancePlusPct,
          toleranceMinusPct,
          availableWith: String(nextPayload.availableWith ?? "ANY BANK"),
          availableBy,
          draftsAt: String(nextPayload.draftsAt ?? ""),
          drawee: String(nextPayload.drawee ?? ""),
          partialShipments:
            nextPayload.partialShipments === "NOT ALLOWED" ? "NOT ALLOWED" : "ALLOWED",
          transhipment: nextPayload.transhipment === "NOT ALLOWED" ? "NOT ALLOWED" : "ALLOWED",
          portOfLoading: String(nextPayload.portOfLoading ?? ""),
          portOfDischarge: String(nextPayload.portOfDischarge ?? ""),
          latestShipmentDate,
          goodsDescription: String(nextPayload.goodsDescription ?? ""),
          documentsRequired: String(nextPayload.documentsRequired ?? ""),
          additionalConditions: String(nextPayload.additionalConditions ?? ""),
          presentationDays: Number(nextPayload.presentationDays ?? 21),
          confirmationInstructions:
            (nextPayload.confirmationInstructions as "WITHOUT" | "CONFIRM" | "MAY ADD") ??
            "WITHOUT",
          reimbursingBankBic: String(nextPayload.reimbursingBankBic ?? ""),
          reimbursingBankName: String(nextPayload.reimbursingBankName ?? ""),
        });

        const mt740 =
          generateMt740Flag &&
          (String(nextPayload.reimbursingBankBic ?? "") ||
            String(nextPayload.reimbursingBankName ?? ""))
            ? generateMt740({
                lcRef: txRecord.txRef,
                expiryDate,
                expiryPlace,
                reimbursingBankBic:
                  String(nextPayload.reimbursingBankBic ?? "") || advisingBankBic,
                availableWith: String(nextPayload.availableWith ?? "ANY BANK"),
                beneficiaryName,
                currency,
                amountMinor: nextAmountMinor,
                tolerancePlusPct,
                toleranceMinusPct,
                draftsAt: String(nextPayload.draftsAt ?? ""),
                reimbursingChargeBearer:
                  nextPayload.reimbursingChargeBearer === "OUR" ? "OUR" : "CLM",
                senderToReceiverInfo: String(nextPayload.mt740SenderToReceiverInfo ?? ""),
              })
            : null;

        const loanPrincipalVndMinor = convertToVndMinor(
          ucpResult.derived.loanPrincipalMinor,
          currency,
          fxMidRate,
        );

        nextPayload = {
          ...nextPayload,
          lcType,
          availableBy,
          debitCasaAccountId: debitCasa?.id ?? null,
          debitCasaAccountNo: debitCasa?.accountNo ?? null,
          tfDepositAccountId: tfDeposit?.id ?? null,
          tfDepositAccountNo: tfDeposit?.accountNo ?? null,
          chargeAccountId: chargeAcct?.id ?? null,
          chargeAccountNo: chargeAcct?.accountNo ?? null,
          contingentExpiryDate: ucpResult.derived.contingentExpiryDate,
          validityDays: ucpResult.derived.validityDays,
          amortMonths: ucpResult.derived.amortMonths,
          marginAmountMinor: ucpResult.derived.marginAmountMinor.toString(),
          loanPrincipalMinor: ucpResult.derived.loanPrincipalMinor.toString(),
          loanPrincipalVndMinor: loanPrincipalVndMinor.toString(),
          offBalanceCommitmentMinor: ucpResult.derived.offBalanceCommitmentMinor.toString(),
          openChargeMinor: openChargeMinor.toString(),
          cableChargeMinor: cableChargeMinor.toString(),
          vatMinor: ucpResult.derived.vatMinor.toString(),
          totalChargeMinor: ucpResult.derived.totalChargeMinor.toString(),
          ucpViolations: ucpResult.violations,
          swiftPreview: { mt700, mt740 },
        };
      } else if (txRecord.module === "TELLER" || txRecord.module === "TRANSFER") {
        // Strict currency, status, self-transfer & available balance validation on RESUBMIT (BUG-003)
        const feeDisplay = Number(nextPayload.feeDisplay ?? 0);
        const feeMinor = toMinorUnits(feeDisplay, currency);
        nextNarrative = String(nextPayload.narrative ?? txRecord.narrative);

        const creditAccount = await prisma.account.findFirst({
          where: { id: String(nextPayload.creditAccountId), classroomId },
        });
        if (!creditAccount || creditAccount.status !== "ACTIVE") {
          return NextResponse.json(
            { error: "Tài khoản ghi có không tồn tại hoặc không ở trạng thái ACTIVE." },
            { status: 400 },
          );
        }
        if (creditAccount.accountType !== "CASA") {
          return NextResponse.json(
            {
              error: `Giao dịch quầy (${txRecord.txType}) chỉ cho phép Tài khoản thanh toán CASA (không cho phép ${creditAccount.accountType}).`,
            },
            { status: 400 },
          );
        }
        if (creditAccount.currency !== currency) {
          return NextResponse.json(
            {
              error: `Loại tiền giao dịch (${currency}) không khớp loại tiền tài khoản ghi có (${creditAccount.currency}).`,
            },
            { status: 400 },
          );
        }

        if (txRecord.txType === "TT_DEP") {
          nextPayload = {
            ...nextPayload,
            creditAccountNo: creditAccount.accountNo,
          };
          nextGlEntries = buildCashDepositEntries({
            creditAccountId: creditAccount.id,
            creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
            currency,
            amountMinor: nextAmountMinor,
            valueDate: session.classroom.businessDate,
            narrative: nextNarrative,
          });
        } else {
          const debitAccountIdStr = String(nextPayload.debitAccountId ?? "");
          if (!debitAccountIdStr) {
            return NextResponse.json(
              { error: "Chuyển khoản nội bộ bắt buộc chọn Tài khoản ghi nợ." },
              { status: 400 },
            );
          }
          if (debitAccountIdStr === creditAccount.id) {
            return NextResponse.json(
              { error: "Tài khoản ghi nợ và tài khoản ghi có không được trùng nhau." },
              { status: 400 },
            );
          }
          const debitAccount = await prisma.account.findFirst({
            where: { id: debitAccountIdStr, classroomId },
          });
          if (!debitAccount || debitAccount.status !== "ACTIVE") {
            return NextResponse.json(
              { error: "Tài khoản ghi nợ không tồn tại hoặc đang bị khóa." },
              { status: 400 },
            );
          }
          if (debitAccount.accountType !== "CASA") {
            return NextResponse.json(
              {
                error: `Tài khoản ghi nợ chuyển khoản nội bộ phải là CASA (không cho phép ${debitAccount.accountType}).`,
              },
              { status: 400 },
            );
          }
          if (debitAccount.currency !== currency) {
            return NextResponse.json(
              {
                error: `Tài khoản ghi nợ (${debitAccount.currency}) và giao dịch (${currency}) phải cùng loại tiền.`,
              },
              { status: 400 },
            );
          }
          const totalRequired =
            nextAmountMinor + (nextWaiveCharges ? 0n : feeMinor + (feeMinor * 10n) / 100n);
          if (debitAccount.ledgerBalanceMinor - debitAccount.blockedMinor < totalRequired) {
            return NextResponse.json(
              { error: "Số dư khả dụng tài khoản ghi nợ không đủ để thực hiện giao dịch + phí." },
              { status: 400 },
            );
          }
          nextPayload = {
            ...nextPayload,
            debitAccountNo: debitAccount.accountNo,
            creditAccountNo: creditAccount.accountNo,
          };
          nextGlEntries = buildInternalTransferEntries({
            debitAccountId: debitAccount.id,
            debitAccountLabel: `${debitAccount.accountNo} - ${debitAccount.accountTitle}`,
            creditAccountId: creditAccount.id,
            creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
            currency,
            amountMinor: nextAmountMinor,
            feeMinor,
            waiveCharges: nextWaiveCharges,
            valueDate: session.classroom.businessDate,
            narrative: nextNarrative,
          });
        }
      }

      if (nextGlEntries.length > 0) {
        const resubmitGlCheck = validateGlEntries(nextGlEntries);
        if (!resubmitGlCheck.valid) {
          return NextResponse.json(
            { error: "Bút toán GL dự kiến sau chỉnh sửa không hợp lệ.", glErrors: resubmitGlCheck.errors },
            { status: 400 },
          );
        }
      }
    }

    const lcProvPercent =
      txRecord.module === "IMPORT_LC" &&
      LC_ISSUE_TYPES.has(txRecord.txType) &&
      nextPayload.provPercent !== undefined
        ? Number(nextPayload.provPercent)
        : undefined;
    const lcLoanPrincipalVndMinor =
      txRecord.module === "IMPORT_LC" &&
      LC_ISSUE_TYPES.has(txRecord.txType) &&
      nextPayload.loanPrincipalVndMinor !== undefined
        ? BigInt(String(nextPayload.loanPrincipalVndMinor))
        : undefined;
    const isDiscrepantDocException = txRecord.txType === "LC_DOC_ERR";

    const decision = transitionTransaction({
      currentStatus: txRecord.status as TxStatus,
      currentVersion: txRecord.version,
      creatorId: txRecord.creatorId,
      checkerId: txRecord.checkerId,
      amountVndEquivMinor: nextAmountVndEquivMinor,
      ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
      waiveCharges: nextWaiveCharges,
      isCreditException: isDiscrepantDocException,
      provPercent: lcProvPercent,
      lcLoanPrincipalVndMinor,
      actor: { id: session.user.id, role: session.user.role },
      action: reqData.action,
      classroomMode: session.classroom.mode,
      comment: reqData.comment,
      discrepancies: reqData.discrepancies,
    });

    if (!decision.ok) {
      return NextResponse.json(
        { error: decision.message, code: decision.code },
        { status: 400 },
      );
    }

    // Only allow empty GL entries for documentary-only notifications or zero-fee/zero-delta operations (BUG-020)
    const allowEmptyGl =
      txRecord.txType === "LC_DOC_OK" ||
      txRecord.txType === "LC_DOC_ERR" ||
      (txRecord.txType === "MT199" && (nextWaiveCharges || nextAmountMinor === 0n)) ||
      (txRecord.txType === "LC_AMD" &&
        BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0")) === 0n &&
        (nextWaiveCharges ||
          BigInt(String(nextPayload.amendFeeMinor ?? "0")) +
            BigInt(String(nextPayload.cableFeeMinor ?? "0")) ===
            0n)) ||
      (txRecord.txType === "LC_CAN" &&
        BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0")) === 0n &&
        (nextWaiveCharges ||
          BigInt(String(nextPayload.cancelFeeMinor ?? "0")) +
            BigInt(String(nextPayload.cableFeeMinor ?? "0")) ===
            0n)) ||
      (txRecord.txType === "COL_ACC" &&
        (nextWaiveCharges ||
          BigInt(String(nextPayload.acceptFeeMinor ?? "0")) +
            BigInt(String(nextPayload.cableFeeMinor ?? "0")) ===
            0n)) ||
      (txRecord.txType === "COL_MSG" &&
        (nextWaiveCharges || BigInt(String(nextPayload.cableFeeMinor ?? "0")) === 0n)) ||
      (txRecord.txType === "COL_AMD" &&
        BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0")) === 0n &&
        (nextWaiveCharges ||
          BigInt(String(nextPayload.amendFeeMinor ?? "0")) +
            BigInt(String(nextPayload.cableFeeMinor ?? "0")) ===
            0n)) ||
      (txRecord.txType === "COL_CAN" &&
        BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0")) === 0n &&
        (nextWaiveCharges ||
          BigInt(String(nextPayload.cancelFeeMinor ?? "0")) +
            BigInt(String(nextPayload.cableFeeMinor ?? "0")) ===
            0n));

    let entriesToPost: GlEntryInput[] = [];
    if (decision.shouldPostGl) {
      entriesToPost = nextGlEntries;
      if (entriesToPost.length > 0 || !allowEmptyGl) {
        const glCheck = validateGlEntries(entriesToPost);
        if (!glCheck.valid) {
          return NextResponse.json(
            { error: "Bút toán sổ cái không cân đối — từ chối hạch toán.", glErrors: glCheck.errors },
            { status: 400 },
          );
        }
      }
    } else if (decision.shouldReverseGl) {
      const postedEntries = await prisma.gLEntry.findMany({
        where: { transactionId: txRecord.id },
      });
      if (postedEntries.length > 0) {
        entriesToPost = buildReversalEntries(
          postedEntries.map((e) => ({
            ledgerType: e.ledgerType as "ON_BALANCE" | "OFF_BALANCE",
            side: e.side as "DEBIT" | "CREDIT",
            glCode: e.glCode,
            accountId: e.accountId,
            currency: e.currency,
            amountMinor: e.amountMinor,
            valueDate: session.classroom.businessDate,
            narrative: e.narrative,
          })),
          session.classroom.businessDate,
          reqData.comment || "DIRECTOR_REVERSAL",
        );
        const revCheck = validateGlEntries(entriesToPost);
        if (!revCheck.valid) {
          return NextResponse.json(
            { error: "Bút toán đảo không cân đối.", glErrors: revCheck.errors },
            { status: 400 },
          );
        }
      }
    }

    const payloadHistory = JSON.parse(txRecord.payloadHistoryJson) as Array<{
      version: number;
      payload: unknown;
    }>;
    if (decision.reviewAction === "RESUBMIT") {
      payloadHistory.push({ version: decision.nextVersion, payload: nextPayload });
    }

    const updated = await prisma.$transaction(async (tx) => {
      // 1. Optimistic state/version claim (BUG-002): prevents double GL posting under parallel APPROVE
      const claim = await tx.transaction.updateMany({
        where: {
          id: txRecord.id,
          classroomId,
          status: txRecord.status,
          version: txRecord.version,
        },
        data: {
          txType: nextTxType,
          status: decision.nextStatus,
          version: decision.nextVersion,
          amountMinor: nextAmountMinor,
          amountVndEquivMinor: nextAmountVndEquivMinor,
          waiveCharges: nextWaiveCharges,
          narrative: nextNarrative,
          payloadJson: JSON.stringify(nextPayload),
          payloadHistoryJson: JSON.stringify(payloadHistory),
          glPreviewJson: JSON.stringify(serializeGlEntries(nextGlEntries)),
          escalationReasonsJson: JSON.stringify(decision.escalationReasons),
          checkerId: decision.setCheckerId ?? txRecord.checkerId,
          directorId: decision.setDirectorId ?? txRecord.directorId,
          authorizedAt: decision.shouldPostGl ? new Date() : txRecord.authorizedAt,
        },
      });
      if (claim.count !== 1) {
        throw new ConcurrentStateConflictError(
          "Trạng thái giao dịch đã được xử lý bởi phiên khác. Vui lòng tải lại hàng đợi.",
        );
      }

      // 2. Balance + currency guard on AUTHORIZE (including NOSTRO correspondent accounts — BUG-013)
      if (decision.shouldPostGl && entriesToPost.length > 0) {
        const netDeltas = new Map<string, bigint>();
        for (const entry of entriesToPost) {
          if (entry.accountId && entry.ledgerType === "ON_BALANCE") {
            const acc = await tx.account.findFirst({
              where: { id: entry.accountId, classroomId },
            });
            if (!acc || acc.currency !== entry.currency) {
              throw new InsufficientBalanceError(
                "Tài khoản hạch toán không tồn tại hoặc lệch loại tiền tệ với bút toán GL.",
              );
            }
            const delta = computeAccountBalanceDelta(entry, acc.accountType);
            netDeltas.set(acc.id, (netDeltas.get(acc.id) ?? 0n) + delta);
          }
        }
        for (const [accId, delta] of netDeltas.entries()) {
          if (delta < 0n) {
            const acc = await tx.account.findUnique({ where: { id: accId } });
            if (
              acc &&
              (acc.accountType === "CASA" ||
                acc.accountType === "SAVING" ||
                acc.accountType === "TF_DEPOSIT" ||
                acc.accountType === "NOSTRO")
            ) {
              const available = acc.ledgerBalanceMinor - acc.blockedMinor;
              if (available + delta < 0n) {
                throw new InsufficientBalanceError(
                  `Số dư khả dụng tài khoản ${acc.accountNo} không đủ tại thời điểm phê duyệt.`,
                );
              }
            }
          }
        }
      }

      // 3. L/C Off-Balance commitment & lifecycle state guard BEFORE posting GL (BUG-013)
      if (decision.shouldPostGl && txRecord.module === "IMPORT_LC") {
        if (nextTxType === "LC_SET_SP" || nextTxType === "LC_SET_MA") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.lcDocId), classroomId },
          });
          const drawingMinor = BigInt(String(nextPayload.drawingAmountMinor ?? "0"));
          const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE") {
            throw new LcLifecycleStateError("Hồ sơ L/C không còn ở trạng thái ACTIVE để quyết toán.");
          }
          if (drawingMinor > doc.outstandingMinor || releaseMinor > doc.outstandingMinor) {
            throw new LcLifecycleStateError(
              `Số tiền quyết toán vượt quá số dư cam kết ngoại bảng còn lại của L/C (${doc.docRef}).`,
            );
          }
        } else if (nextTxType === "LC_CAN") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.lcDocId), classroomId },
          });
          const releasedMinor = BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE" || doc.outstandingMinor !== releasedMinor) {
            throw new LcLifecycleStateError(
              "Trạng thái hoặc số dư cam kết ngoại bảng của L/C đã thay đổi trước khi hủy.",
            );
          }
        } else if (nextTxType === "LC_AMD") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.lcDocId), classroomId },
          });
          const deltaMinor = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE" || doc.outstandingMinor + deltaMinor < 0n) {
            throw new LcLifecycleStateError(
              "Hồ sơ L/C không còn hợp lệ hoặc số dư ngoại bảng không đủ để tu chỉnh giảm.",
            );
          }
        }
      }

      // 3a-bis. COLLECTION Off-Balance commitment & lifecycle guard BEFORE posting GL
      if (decision.shouldPostGl && txRecord.module === "COLLECTION") {
        if (nextTxType === "COL_PAY") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.colDocId), classroomId },
          });
          const drawingMinor = BigInt(String(nextPayload.drawingAmountMinor ?? "0"));
          const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE") {
            throw new LcLifecycleStateError("Hồ sơ BCT Nhờ thu không còn ở trạng thái ACTIVE để thanh toán.");
          }
          if (drawingMinor > doc.outstandingMinor || releaseMinor > doc.outstandingMinor) {
            throw new LcLifecycleStateError(
              `Số tiền thanh toán vượt quá số dư ngoại bảng còn lại của BCT Nhờ thu (${doc.docRef}).`,
            );
          }
        } else if (nextTxType === "COL_CAN") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.colDocId), classroomId },
          });
          const releasedMinor = BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE" || doc.outstandingMinor !== releasedMinor) {
            throw new LcLifecycleStateError(
              "Trạng thái hoặc số dư ngoại bảng của BCT Nhờ thu đã thay đổi trước khi hủy.",
            );
          }
        } else if (nextTxType === "COL_AMD") {
          const doc = await tx.tradeFinanceDoc.findFirst({
            where: { id: String(nextPayload.colDocId), classroomId },
          });
          const deltaMinor = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
          if (!doc || doc.status !== "ACTIVE" || doc.outstandingMinor + deltaMinor < 0n) {
            throw new LcLifecycleStateError(
              "Hồ sơ BCT Nhờ thu không còn hợp lệ hoặc số dư ngoại bảng không đủ để tu chỉnh giảm.",
            );
          }
        }
      }

      // 3a-ter. SAVING & CREDIT lifecycle state guard BEFORE posting GL
      if (decision.shouldPostGl && nextTxType === "SAV_CLS") {
        const sav = await tx.account.findFirst({
          where: { id: String(nextPayload.savingAccountId), classroomId },
        });
        const expectedPrincipal = BigInt(String(nextPayload.principalMinor ?? "0"));
        if (!sav || sav.status !== "ACTIVE" || sav.ledgerBalanceMinor !== expectedPrincipal) {
          throw new LcLifecycleStateError(
            "Trạng thái hoặc số dư sổ tiết kiệm đã thay đổi trước khi tất toán.",
          );
        }
        let savMeta: Record<string, unknown> = {};
        try {
          savMeta = JSON.parse(sav.metaJson) as Record<string, unknown>;
        } catch {
          savMeta = {};
        }
        if (nextPayload.expectedAccruedIntMinor !== undefined) {
          const currentAccrued = BigInt(String(savMeta.accruedIntMinor || "0"));
          const expectedAccrued = BigInt(String(nextPayload.expectedAccruedIntMinor));
          if (currentAccrued !== expectedAccrued) {
            throw new LcLifecycleStateError(
              "Lãi dự thu (4911) của sổ tiết kiệm đã thay đổi sau khi chạy EOD. Vui lòng lập lại lệnh tất toán mới.",
            );
          }
        }
      }
      if (decision.shouldPostGl && nextTxType === "CR_PAY") {
        const loan = await tx.loanContract.findFirst({
          where: { id: String(nextPayload.loanContractId), classroomId },
        });
        const expectedOut = BigInt(String(nextPayload.expectedOutstandingMinor ?? "0"));
        if (!loan || loan.status !== "ACTIVE" || loan.outstandingMinor !== expectedOut) {
          throw new LcLifecycleStateError(
            "Dư nợ hợp đồng vay đã thay đổi trước khi duyệt thu nợ. Vui lòng lập lệnh thu nợ mới.",
          );
        }
        if (nextPayload.expectedAccruedIntMinor !== undefined) {
          const expectedAcc = BigInt(String(nextPayload.expectedAccruedIntMinor));
          const expectedPen = BigInt(String(nextPayload.expectedPenaltyIntMinor ?? "0"));
          if (loan.accruedIntMinor !== expectedAcc || loan.penaltyIntMinor !== expectedPen) {
            throw new LcLifecycleStateError(
              "Lãi dự thu hoặc lãi phạt của hợp đồng vay đã thay đổi sau EOD. Vui lòng lập lệnh thu nợ mới.",
            );
          }
        }
      }

      // 3b. L/C Issuance, Saving & Collection Registration REVERSAL guard BEFORE posting reversal GL (BUG-017, BUG-021)
      if (decision.shouldReverseGl && txRecord.txType === "SAV_OPEN") {
        const sav = nextPayload.savingAccountId
          ? await tx.account.findFirst({
              where: { id: String(nextPayload.savingAccountId), classroomId },
            })
          : null;
        const expectedPrincipal = BigInt(String(nextPayload.principalMinor ?? txRecord.amountMinor.toString()));
        let savMeta: Record<string, unknown> = {};
        if (sav) {
          try {
            savMeta = JSON.parse(sav.metaJson) as Record<string, unknown>;
          } catch {
            savMeta = {};
          }
        }
        const accrued = BigInt(String(savMeta.accruedIntMinor || "0"));
        if (!sav || sav.status !== "ACTIVE" || sav.ledgerBalanceMinor !== expectedPrincipal || accrued > 0n) {
          throw new LcLifecycleStateError(
            `Không thể đảo giao dịch mở sổ tiết kiệm ${txRecord.txRef} vì sổ đã tất toán, thay đổi số dư hoặc đã phát sinh dự thu lãi EOD.`,
          );
        }
      }
      if (decision.shouldReverseGl && txRecord.txType === "SAV_CLS") {
        const sav = nextPayload.savingAccountId
          ? await tx.account.findFirst({
              where: { id: String(nextPayload.savingAccountId), classroomId },
            })
          : null;
        if (!sav || sav.status !== "CLOSED" || sav.ledgerBalanceMinor !== 0n) {
          throw new LcLifecycleStateError(
            `Không thể đảo lệnh tất toán sổ tiết kiệm ${txRecord.txRef} vì trạng thái sổ không hợp lệ.`,
          );
        }
      }
      if (decision.shouldReverseGl && txRecord.txType === "CR_LOAN") {
        const loan = await tx.loanContract.findFirst({
          where: { classroomId, contractRef: txRecord.txRef },
        });
        if (!loan || loan.status !== "ACTIVE" || loan.outstandingMinor !== loan.principalMinor || loan.accruedIntMinor > 0n) {
          throw new LcLifecycleStateError(
            `Không thể đảo giải ngân HĐ vay ${txRecord.txRef} vì đã phát sinh thu nợ hoặc dự thu lãi EOD.`,
          );
        }
      }
      if (decision.shouldReverseGl && txRecord.txType === "CR_PAY") {
        throw new LcLifecycleStateError(
          "Không hỗ trợ đảo trực tiếp giao dịch thu nợ vay (CR_PAY) đã phân bổ vào lịch trả nợ.",
        );
      }
      if (
        decision.shouldReverseGl &&
        txRecord.module === "COLLECTION" &&
        (txRecord.txType === "COL_REG_DP" || txRecord.txType === "COL_REG_DA")
      ) {
        const doc = await tx.tradeFinanceDoc.findFirst({
          where: { classroomId, docRef: txRecord.txRef },
        });
        const initialAmt = BigInt(String(nextPayload.amountMinor ?? txRecord.amountMinor.toString()));
        const docData = doc ? (JSON.parse(doc.dataJson) as Record<string, unknown>) : {};
        const payments = (docData.payments as unknown[] | undefined) ?? [];
        if (
          !doc ||
          doc.status !== "ACTIVE" ||
          doc.amendmentNo > 0 ||
          payments.length > 0 ||
          doc.outstandingMinor !== initialAmt
        ) {
          throw new LcLifecycleStateError(
            `Không thể đảo khai báo BCT Nhờ thu ${txRecord.txRef} vì đã phát sinh tu chỉnh hoặc thanh toán. Vui lòng đảo giao dịch con trước.`,
          );
        }
      }
      if (decision.shouldReverseGl && txRecord.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(txRecord.txType)) {
        const doc = await tx.tradeFinanceDoc.findFirst({
          where: { classroomId, docRef: txRecord.txRef },
        });
        const initialOffBal = BigInt(
          String(nextPayload.offBalanceCommitmentMinor ?? txRecord.amountMinor.toString()),
        );
        const docData = doc ? (JSON.parse(doc.dataJson) as Record<string, unknown>) : {};
        const presentations = (docData.presentations as unknown[] | undefined) ?? [];
        const settlements = (docData.settlements as unknown[] | undefined) ?? [];
        const amortizedTotal = BigInt(
          String((docData.amortState as Record<string, unknown> | undefined)?.amortizedTotalMinor ?? "0"),
        );
        if (
          !doc ||
          doc.status !== "ACTIVE" ||
          doc.amendmentNo > 0 ||
          presentations.length > 0 ||
          settlements.length > 0 ||
          doc.outstandingMinor !== initialOffBal ||
          amortizedTotal > 0n
        ) {
          throw new LcLifecycleStateError(
            `Không thể đảo giao dịch phát hành L/C ${txRecord.txRef} vì đã phát sinh tu chỉnh, quyết toán, BCT hoặc phân bổ phí EOD. Vui lòng đảo các giao dịch con trước.`,
          );
        }
      }

      await tx.transactionReview.create({
        data: {
          transactionId: txRecord.id,
          version: decision.nextVersion,
          action: decision.reviewAction,
          reviewerId: session.user.id,
          reviewerRole: session.user.role,
          comment: reqData.comment,
          discrepanciesJson: JSON.stringify(reqData.discrepancies),
        },
      });

      // 4. Immutable GL posting + atomic Account ledger balance increments
      if (entriesToPost.length > 0) {
        const postingDate = session.classroom.businessDate;
        const txRefForGl = decision.shouldReverseGl ? `${txRecord.txRef}-REV` : txRecord.txRef;

        for (const entry of entriesToPost) {
          await tx.gLEntry.create({
            data: {
              classroomId,
              transactionId: txRecord.id,
              txRef: txRefForGl,
              ledgerType: entry.ledgerType,
              side: entry.side,
              glCode: entry.glCode,
              accountId: entry.accountId,
              currency: entry.currency,
              amountMinor: entry.amountMinor,
              valueDate: entry.valueDate,
              postingDate,
              narrative: entry.narrative,
            },
          });

          if (entry.accountId && entry.ledgerType === "ON_BALANCE") {
            const acc = await tx.account.findUnique({ where: { id: entry.accountId } });
            if (acc) {
              const delta = computeAccountBalanceDelta(entry, acc.accountType);
              await tx.account.update({
                where: { id: acc.id },
                data: { ledgerBalanceMinor: { increment: delta } },
              });
            }
          }
        }
      }

      // Helper to persist all SwiftMessage previews inside payload.swiftPreview
      const swiftPreviewMap = (nextPayload.swiftPreview ?? {}) as Record<
        string,
        SwiftPayloadItem | null | undefined
      >;
      const targetTxId = txRecord.id;

      async function persistSwiftMessages() {
        for (const msg of Object.values(swiftPreviewMap)) {
          if (!msg || !msg.rawText) continue;
          await tx.swiftMessage.create({
            data: {
              classroomId,
              transactionId: targetTxId,
              mtType: msg.mtType,
              senderBic: msg.senderBic,
              receiverBic: msg.receiverBic,
              senderRef: msg.senderRef,
              relatedRef: msg.relatedRef,
              rawText: msg.rawText,
              tagsJson: JSON.stringify(msg.tags ?? {}),
              status: "SENT",
            },
          });
        }
      }

      // =======================================================================
      // MODULE-SPECIFIC SIDE EFFECTS ON AUTHORIZE / REVERSE
      // =======================================================================
      if (decision.shouldPostGl) {
        // 1. TTR (MT103 / MT199)
        if (txRecord.module === "TTR") {
          await persistSwiftMessages();
        }

        // 2. IMPORT_LC Issuance (LC-ISS)
        if (txRecord.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(nextTxType)) {
          const offBalMinor = BigInt(
            String(nextPayload.offBalanceCommitmentMinor ?? nextAmountMinor.toString()),
          );
          const openChargeMinor = BigInt(String(nextPayload.openChargeMinor ?? "0"));
          const amortCharges = Boolean(nextPayload.amortCharges);
          const amortMonths = Math.max(1, Number(nextPayload.amortMonths ?? 1));
          const monthlyAmortMinor =
            amortCharges && !nextWaiveCharges && openChargeMinor > 0n
              ? openChargeMinor / BigInt(amortMonths) || 1n
              : 0n;

          const amortState =
            amortCharges && !nextWaiveCharges && openChargeMinor > 0n
              ? {
                  chargeCurrency: txRecord.currency,
                  unearnedFeeRemainingMinor: openChargeMinor.toString(),
                  monthlyAmortMinor: monthlyAmortMinor.toString(),
                  monthsRemaining: amortMonths,
                  amortizedTotalMinor: "0",
                }
              : undefined;

          await tx.tradeFinanceDoc.upsert({
            where: { classroomId_docRef: { classroomId, docRef: txRecord.txRef } },
            update: {
              status: "ACTIVE",
              amountMinor: nextAmountMinor,
              outstandingMinor: offBalMinor,
              provPercent: Number(nextPayload.provPercent ?? 0),
              expiryDate: String(nextPayload.expiryDate ?? ""),
              contingentExpiryDate: String(nextPayload.contingentExpiryDate ?? ""),
              dataJson: JSON.stringify({ ...nextPayload, amortState }),
            },
            create: {
              classroomId,
              docRef: txRecord.txRef,
              docCategory: "IMPORT_LC",
              subType: nextTxType,
              customerId: String(nextPayload.applicantCustomerId),
              currency: txRecord.currency,
              amountMinor: nextAmountMinor,
              outstandingMinor: offBalMinor,
              provPercent: Number(nextPayload.provPercent ?? 0),
              issuingDate: String(nextPayload.issuingDate ?? session.classroom.businessDate),
              expiryDate: String(nextPayload.expiryDate ?? ""),
              contingentExpiryDate: String(nextPayload.contingentExpiryDate ?? ""),
              status: "ACTIVE",
              dataJson: JSON.stringify({ ...nextPayload, amortState }),
            },
          });

          await persistSwiftMessages();
        }

        // 3. IMPORT_LC Amendment (LC_AMD)
        if (txRecord.module === "IMPORT_LC" && nextTxType === "LC_AMD") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const delta = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
            const nextOutstanding = doc.outstandingMinor + delta > 0n ? doc.outstandingMinor + delta : 0n;

            // Add amortized amend fee to amortState if applicable
            const amendFeeMinor = BigInt(String(nextPayload.amendFeeMinor ?? "0"));
            if (Boolean(nextPayload.amortCharges) && !nextWaiveCharges && amendFeeMinor > 0n) {
              const curAmort = (docData.amortState as Record<string, unknown> | undefined) ?? {
                chargeCurrency: doc.currency,
                unearnedFeeRemainingMinor: "0",
                monthlyAmortMinor: "0",
                monthsRemaining: 1,
                amortizedTotalMinor: "0",
              };
              const newUnearned = BigInt(String(curAmort.unearnedFeeRemainingMinor ?? "0")) + amendFeeMinor;
              const monthsLeft = Math.max(1, Number(curAmort.monthsRemaining ?? 1));
              docData.amortState = {
                ...curAmort,
                unearnedFeeRemainingMinor: newUnearned.toString(),
                monthlyAmortMinor: (newUnearned / BigInt(monthsLeft) || 1n).toString(),
                monthsRemaining: monthsLeft,
              };
            }

            docData.latestShipmentDate = String(nextPayload.newLatestShipmentDate ?? docData.latestShipmentDate);
            docData.expiryDate = String(nextPayload.newExpiryDate ?? doc.expiryDate);

            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                amountMinor: BigInt(String(nextPayload.newAmountMinor ?? doc.amountMinor.toString())),
                outstandingMinor: nextOutstanding,
                expiryDate: String(nextPayload.newExpiryDate ?? doc.expiryDate),
                contingentExpiryDate: String(
                  nextPayload.newContingentExpiryDate ?? doc.contingentExpiryDate,
                ),
                amendmentNo: doc.amendmentNo + 1,
                dataJson: JSON.stringify(docData),
              },
            });
          }
          await persistSwiftMessages();
        }

        // 4. IMPORT_LC Cancel (LC_CAN)
        if (txRecord.module === "IMPORT_LC" && nextTxType === "LC_CAN") {
          await tx.tradeFinanceDoc.updateMany({
            where: { id: String(nextPayload.lcDocId), classroomId },
            data: { status: "CANCELLED", outstandingMinor: 0n },
          });
        }

        // 5. IMPORT_LC Document Presentation (LC_DOC_OK / LC_DOC_ERR)
        if (
          txRecord.module === "IMPORT_LC" &&
          (nextTxType === "LC_DOC_OK" || nextTxType === "LC_DOC_ERR")
        ) {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const presentations = (docData.presentations as unknown[] | undefined) ?? [];
            presentations.push({
              docRef: txRecord.txRef,
              presentorBankBic: nextPayload.presentorBankBic,
              presentorRef: nextPayload.presentorRef,
              documentAmountMinor: nextPayload.documentAmountMinor,
              shipmentDate: nextPayload.shipmentDate,
              docsReceivedDate: nextPayload.docsReceivedDate,
              traceDate: nextPayload.traceDate,
              isClean: nextPayload.isClean,
              allDiscrepancies: nextPayload.allDiscrepancies,
              status: nextPayload.isClean ? "COMPLIANT" : "REFUSED_MT734",
            });
            docData.presentations = presentations;
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: { dataJson: JSON.stringify(docData) },
            });
          }
          await persistSwiftMessages();
        }

        // 6. IMPORT_LC Settlement (LC_SET_SP / LC_SET_MA)
        if (
          txRecord.module === "IMPORT_LC" &&
          (nextTxType === "LC_SET_SP" || nextTxType === "LC_SET_MA")
        ) {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
            const nextOutstanding =
              doc.outstandingMinor > releaseMinor ? doc.outstandingMinor - releaseMinor : 0n;
            const settlements = (docData.settlements as unknown[] | undefined) ?? [];
            settlements.push({
              settlementRef: txRecord.txRef,
              drawType: nextPayload.drawType,
              drawingAmountMinor: nextPayload.drawingAmountMinor,
              amountCreditedMinor: nextPayload.amountCreditedMinor,
              offBalanceReleaseMinor: releaseMinor.toString(),
              fullyUtilised: Boolean(nextPayload.fullyUtilised),
              valueDate: session.classroom.businessDate,
            });
            docData.settlements = settlements;

            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                outstandingMinor: nextOutstanding,
                status: nextOutstanding === 0n ? "FULLY_SETTLED" : "ACTIVE",
                dataJson: JSON.stringify(docData),
              },
            });
          }
          await persistSwiftMessages();
        }

        // 7. COLLECTION Registration (COL_REG_DP / COL_REG_DA)
        if (
          txRecord.module === "COLLECTION" &&
          (nextTxType === "COL_REG_DP" || nextTxType === "COL_REG_DA")
        ) {
          const docCategory = nextTxType === "COL_REG_DA" ? "COLLECTION_DA" : "COLLECTION_DP";
          await tx.tradeFinanceDoc.upsert({
            where: { classroomId_docRef: { classroomId, docRef: txRecord.txRef } },
            update: {
              status: "ACTIVE",
              amountMinor: nextAmountMinor,
              outstandingMinor: nextAmountMinor,
              maturityDate: String(nextPayload.maturityDate ?? ""),
              dataJson: JSON.stringify(nextPayload),
            },
            create: {
              classroomId,
              docRef: txRecord.txRef,
              docCategory,
              subType: nextTxType === "COL_REG_DA" ? "DA" : "DP",
              customerId: String(nextPayload.draweeCustomerId),
              currency: txRecord.currency,
              amountMinor: nextAmountMinor,
              outstandingMinor: nextAmountMinor,
              provPercent: 0,
              issuingDate: String(nextPayload.docsReceivedDate ?? session.classroom.businessDate),
              maturityDate: String(nextPayload.maturityDate ?? ""),
              status: "ACTIVE",
              dataJson: JSON.stringify(nextPayload),
            },
          });
          await persistSwiftMessages();
        }

        // 8. COLLECTION Amendment (COL_AMD)
        if (txRecord.module === "COLLECTION" && nextTxType === "COL_AMD") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const delta = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
            const nextOutstanding = doc.outstandingMinor + delta > 0n ? doc.outstandingMinor + delta : 0n;
            if (nextPayload.newMaturityDate) {
              docData.maturityDate = String(nextPayload.newMaturityDate);
            }
            if (nextPayload.drawerAddress !== undefined && String(nextPayload.drawerAddress).trim()) {
              docData.drawerAddress = String(nextPayload.drawerAddress).trim();
            }
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                amountMinor: BigInt(String(nextPayload.newAmountMinor ?? doc.amountMinor.toString())),
                outstandingMinor: nextOutstanding,
                maturityDate: String(nextPayload.newMaturityDate || doc.maturityDate || ""),
                amendmentNo: doc.amendmentNo + 1,
                dataJson: JSON.stringify(docData),
              },
            });
          }
        }

        // 9. COLLECTION Cancel (COL_CAN)
        if (txRecord.module === "COLLECTION" && nextTxType === "COL_CAN") {
          await tx.tradeFinanceDoc.updateMany({
            where: { id: String(nextPayload.colDocId), classroomId },
            data: { status: "CANCELLED", outstandingMinor: 0n },
          });
        }

        // 10. COLLECTION Accept D/A (COL_ACC -> MT412)
        if (txRecord.module === "COLLECTION" && nextTxType === "COL_ACC") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            docData.accepted = true;
            docData.acceptedAt = session.classroom.businessDate;
            docData.maturityDate = String(nextPayload.maturityDate ?? doc.maturityDate ?? "");
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                maturityDate: String(nextPayload.maturityDate ?? doc.maturityDate ?? ""),
                dataJson: JSON.stringify(docData),
              },
            });
          }
          await persistSwiftMessages();
        }

        // 11. COLLECTION Payment (COL_PAY -> MT202 + MT400 + optional MT103)
        if (txRecord.module === "COLLECTION" && nextTxType === "COL_PAY") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
            const nextOutstanding =
              doc.outstandingMinor > releaseMinor ? doc.outstandingMinor - releaseMinor : 0n;
            const payments = (docData.payments as unknown[] | undefined) ?? [];
            payments.push({
              paymentRef: txRecord.txRef,
              drawingAmountMinor: nextPayload.drawingAmountMinor,
              proceedsRemitted33AMinor: nextPayload.proceedsRemitted33AMinor,
              valueDate: session.classroom.businessDate,
            });
            docData.payments = payments;
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                outstandingMinor: nextOutstanding,
                status: nextOutstanding === 0n ? "FULLY_SETTLED" : "ACTIVE",
                dataJson: JSON.stringify(docData),
              },
            });
          }
          await persistSwiftMessages();
        }

        // 12. COLLECTION Free-Format Message (COL_MSG -> MT499/MT999)
        if (txRecord.module === "COLLECTION" && nextTxType === "COL_MSG") {
          await persistSwiftMessages();
        }

        // 13. SAVING Open (SAV_OPEN) -> activate SAVING account
        if (nextTxType === "SAV_OPEN" && nextPayload.savingAccountId) {
          await tx.account.updateMany({
            where: { id: String(nextPayload.savingAccountId), classroomId },
            data: { status: "ACTIVE" },
          });
        }

        // 14. SAVING Close (SAV_CLS) -> close SAVING account & reset accrued meta
        if (nextTxType === "SAV_CLS" && nextPayload.savingAccountId) {
          const sav = await tx.account.findUnique({ where: { id: String(nextPayload.savingAccountId) } });
          let metaObj: Record<string, unknown> = {};
          if (sav) {
            try {
              metaObj = JSON.parse(sav.metaJson) as Record<string, unknown>;
            } catch {
              metaObj = {};
            }
          }
          metaObj.accruedIntMinor = "0";
          await tx.account.updateMany({
            where: { id: String(nextPayload.savingAccountId), classroomId },
            data: {
              status: "CLOSED",
              closeDate: session.classroom.businessDate,
              metaJson: JSON.stringify(metaObj),
            },
          });
        }

        // 15. CREDIT Loan Disbursement (CR_LOAN) -> activate LOAN_WORKING + create LoanContract & Schedules
        if (txRecord.module === "CREDIT" && nextTxType === "CR_LOAN") {
          const workingAccId = String(nextPayload.loanWorkingAccountId);
          await tx.account.updateMany({
            where: { id: workingAccId, classroomId },
            data: { status: "ACTIVE" },
          });
          const principalMinor = BigInt(String(nextPayload.principalMinor ?? nextAmountMinor.toString()));
          const loan = await tx.loanContract.create({
            data: {
              classroomId,
              contractRef: txRecord.txRef,
              customerId: String(nextPayload.customerId),
              workingAccountId: workingAccId,
              currency: txRecord.currency,
              principalMinor,
              outstandingMinor: principalMinor,
              accruedIntMinor: 0n,
              overduePrincipalMinor: 0n,
              penaltyIntMinor: 0n,
              interestRateBps: Number(nextPayload.interestRateBps ?? 1000),
              termMonths: Number(nextPayload.termMonths ?? 12),
              repaymentMethod: String(nextPayload.repaymentMethod ?? "EQUAL_PRINCIPAL"),
              loanGroup: 1,
              openDate: String(nextPayload.openDate ?? session.classroom.businessDate),
              maturityDate: String(nextPayload.maturityDate ?? session.classroom.businessDate),
              status: "ACTIVE",
            },
          });
          const schedList = (nextPayload.schedulePreview ?? []) as Array<{
            installmentNo: number;
            dueDate: string;
            principalDueMinor: string;
            interestDueMinor: string;
          }>;
          for (const s of schedList) {
            await tx.repaymentSchedule.create({
              data: {
                loanContractId: loan.id,
                installmentNo: s.installmentNo,
                dueDate: s.dueDate,
                principalDueMinor: BigInt(s.principalDueMinor),
                interestDueMinor: BigInt(s.interestDueMinor),
                principalPaidMinor: 0n,
                interestPaidMinor: 0n,
                daysPastDue: 0,
                status: "UPCOMING",
              },
            });
          }
        }

        // 16. CREDIT Loan Repayment (CR_PAY) -> update LoanContract & RepaymentSchedules
        if (txRecord.module === "CREDIT" && nextTxType === "CR_PAY") {
          const loanId = String(nextPayload.loanContractId);
          await tx.loanContract.update({
            where: { id: loanId },
            data: {
              outstandingMinor: BigInt(String(nextPayload.nextOutstandingMinor ?? "0")),
              accruedIntMinor: BigInt(String(nextPayload.nextAccruedIntMinor ?? "0")),
              overduePrincipalMinor: BigInt(String(nextPayload.nextOverduePrincipalMinor ?? "0")),
              penaltyIntMinor: BigInt(String(nextPayload.nextPenaltyIntMinor ?? "0")),
              status: String(nextPayload.nextLoanStatus ?? "ACTIVE"),
            },
          });
          const schedUpdates = (nextPayload.scheduleUpdates ?? []) as Array<{
            id: string;
            principalPaidMinor: string;
            interestPaidMinor: string;
            daysPastDue: number;
            status: string;
          }>;
          for (const su of schedUpdates) {
            await tx.repaymentSchedule.update({
              where: { id: su.id },
              data: {
                principalPaidMinor: BigInt(su.principalPaidMinor),
                interestPaidMinor: BigInt(su.interestPaidMinor),
                daysPastDue: su.daysPastDue,
                status: su.status,
              },
            });
          }
        }
      } else if (decision.shouldReverseGl) {
        // Reversal side-effects
        await tx.swiftMessage.updateMany({
          where: { transactionId: txRecord.id },
          data: { status: "CANCELLED" },
        });

        if (txRecord.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(txRecord.txType)) {
          await tx.tradeFinanceDoc.updateMany({
            where: { classroomId, docRef: txRecord.txRef },
            data: { status: "REVERSED", outstandingMinor: 0n },
          });
        } else if (
          txRecord.module === "IMPORT_LC" &&
          (txRecord.txType === "LC_SET_SP" || txRecord.txType === "LC_SET_MA")
        ) {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                outstandingMinor: doc.outstandingMinor + releaseMinor,
                status: "ACTIVE",
              },
            });
          }
        } else if (txRecord.module === "IMPORT_LC" && txRecord.txType === "LC_CAN") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const restored = BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0"));
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: { outstandingMinor: restored, status: "ACTIVE" },
            });
          }
        } else if (txRecord.module === "IMPORT_LC" && txRecord.txType === "LC_AMD") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.lcDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const delta = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
            const restored = doc.outstandingMinor - delta > 0n ? doc.outstandingMinor - delta : 0n;
            const prevExp = String(nextPayload.oldExpiryDate ?? doc.expiryDate ?? "");
            const prevContExp = String(
              nextPayload.oldContingentExpiryDate ?? doc.contingentExpiryDate ?? "",
            );
            if (nextPayload.oldLatestShipmentDate) {
              docData.latestShipmentDate = String(nextPayload.oldLatestShipmentDate);
            }
            if (prevExp) docData.expiryDate = prevExp;
            if (nextPayload.oldAmortState !== undefined) {
              if (nextPayload.oldAmortState === null) delete docData.amortState;
              else docData.amortState = nextPayload.oldAmortState;
            }
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                outstandingMinor: restored,
                amountMinor: BigInt(String(nextPayload.oldAmountMinor ?? doc.amountMinor.toString())),
                expiryDate: prevExp || doc.expiryDate,
                contingentExpiryDate: prevContExp || doc.contingentExpiryDate,
                amendmentNo: Math.max(0, doc.amendmentNo - 1),
                dataJson: JSON.stringify(docData),
              },
            });
          }
        } else if (
          txRecord.module === "COLLECTION" &&
          (txRecord.txType === "COL_REG_DP" || txRecord.txType === "COL_REG_DA")
        ) {
          await tx.tradeFinanceDoc.updateMany({
            where: { classroomId, docRef: txRecord.txRef },
            data: { status: "REVERSED", outstandingMinor: 0n },
          });
        } else if (txRecord.module === "COLLECTION" && txRecord.txType === "COL_PAY") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const releaseMinor = BigInt(String(nextPayload.offBalanceReleaseMinor ?? "0"));
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: { outstandingMinor: doc.outstandingMinor + releaseMinor, status: "ACTIVE" },
            });
          }
        } else if (txRecord.module === "COLLECTION" && txRecord.txType === "COL_CAN") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const restored = BigInt(String(nextPayload.releasedOffBalanceMinor ?? "0"));
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: { outstandingMinor: restored, status: "ACTIVE" },
            });
          }
        } else if (txRecord.module === "COLLECTION" && txRecord.txType === "COL_AMD") {
          const doc = await tx.tradeFinanceDoc.findUnique({
            where: { id: String(nextPayload.colDocId) },
          });
          if (doc) {
            const docData = JSON.parse(doc.dataJson) as Record<string, unknown>;
            const delta = BigInt(String(nextPayload.offBalanceDeltaMinor ?? "0"));
            const restored = doc.outstandingMinor - delta > 0n ? doc.outstandingMinor - delta : 0n;
            if (nextPayload.oldDrawerAddress !== undefined) {
              docData.drawerAddress = String(nextPayload.oldDrawerAddress);
            }
            const prevMat = String(nextPayload.oldMaturityDate ?? doc.maturityDate ?? "");
            if (prevMat) docData.maturityDate = prevMat;
            await tx.tradeFinanceDoc.update({
              where: { id: doc.id },
              data: {
                outstandingMinor: restored,
                amountMinor: BigInt(String(nextPayload.oldAmountMinor ?? doc.amountMinor.toString())),
                maturityDate: prevMat || doc.maturityDate,
                amendmentNo: Math.max(0, doc.amendmentNo - 1),
                dataJson: JSON.stringify(docData),
              },
            });
          }
        } else if (txRecord.txType === "SAV_OPEN" && nextPayload.savingAccountId) {
          await tx.account.updateMany({
            where: { id: String(nextPayload.savingAccountId), classroomId },
            data: { status: "CLOSED", closeDate: session.classroom.businessDate },
          });
        } else if (txRecord.txType === "SAV_CLS" && nextPayload.savingAccountId) {
          const sav = await tx.account.findUnique({ where: { id: String(nextPayload.savingAccountId) } });
          let metaObj: Record<string, unknown> = {};
          if (sav) {
            try {
              metaObj = JSON.parse(sav.metaJson) as Record<string, unknown>;
            } catch {
              metaObj = {};
            }
          }
          if (nextPayload.expectedAccruedIntMinor !== undefined) {
            metaObj.accruedIntMinor = String(nextPayload.expectedAccruedIntMinor);
          }
          await tx.account.updateMany({
            where: { id: String(nextPayload.savingAccountId), classroomId },
            data: { status: "ACTIVE", closeDate: null, metaJson: JSON.stringify(metaObj) },
          });
        } else if (txRecord.txType === "CR_LOAN") {
          await tx.loanContract.updateMany({
            where: { classroomId, contractRef: txRecord.txRef },
            data: { status: "REVERSED", outstandingMinor: 0n },
          });
          if (nextPayload.loanWorkingAccountId) {
            await tx.account.updateMany({
              where: { id: String(nextPayload.loanWorkingAccountId), classroomId },
              data: { status: "CLOSED", closeDate: session.classroom.businessDate },
            });
          }
        }
      }

      if (decision.reviewAction === "REVERT" && txRecord.attemptId) {
        await tx.studentAttempt.updateMany({
          where: { id: txRecord.attemptId, classroomId },
          data: { revertCount: { increment: 1 } },
        });
      }

      await tx.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: `TX_${decision.reviewAction}`,
          entityType: "Transaction",
          entityId: txRecord.txRef,
          summary: `${decision.reviewAction} giao dịch ${txRecord.txRef} (v${decision.nextVersion}) -> ${decision.nextStatus}${reqData.comment ? `: ${reqData.comment}` : ""}`,
        },
      });

      return {
        id: txRecord.id,
        txRef: txRecord.txRef,
        status: decision.nextStatus,
        version: decision.nextVersion,
      };
    });

    return NextResponse.json({
      transaction: {
        id: updated.id,
        txRef: updated.txRef,
        status: updated.status,
        version: updated.version,
        reviewAction: decision.reviewAction,
        postedGlCount: entriesToPost.length,
      },
    });
    });
  } catch (err) {
    if (err instanceof InsufficientBalanceError || err instanceof LcLifecycleStateError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ConcurrentStateConflictError) {
      return NextResponse.json({ error: err.message, code: "CONCURRENT_STATE_CONFLICT" }, { status: 409 });
    }
    console.error("POST /api/transactions/[id]/action error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi xử lý phê duyệt." }, { status: 500 });
  }
}
