import type { GlEntryInput, LedgerType } from "@/types/banking";

export interface GlValidationError {
  code:
    | "EMPTY_ENTRIES"
    | "INVALID_AMOUNT"
    | "MISSING_ACCOUNT_BINDING"
    | "UNBALANCED_LEDGER_ENTRY"
    | "MIXED_LEDGER_TYPE";
  message: string;
  details?: Record<string, string>;
}

const SUBLEDGER_REQUIRED_GL_CODES = new Set(["1111", "2111", "4211", "4231", "4271"]);

export interface GlBalanceSummary {
  ledgerType: LedgerType;
  currency: string;
  totalDebitMinor: bigint;
  totalCreditMinor: bigint;
  isBalanced: boolean;
}

export interface GlValidationResult {
  valid: boolean;
  errors: GlValidationError[];
  summaries: GlBalanceSummary[];
}

/**
 * Pure double-entry ledger validator (SPEC 06 Section 1.1):
 * - At least 2 entries required
 * - Every amount must be strictly > 0n
 * - Entries cannot mix ON_BALANCE and OFF_BALANCE within a single unbalanced pair
 * - For every (ledgerType, currency) bucket: sum(DEBIT) === sum(CREDIT)
 */
export function validateGlEntries(entries: GlEntryInput[]): GlValidationResult {
  const errors: GlValidationError[] = [];

  if (entries.length < 2) {
    errors.push({
      code: "EMPTY_ENTRIES",
      message: "Double-entry ledger requires at least 2 entries (1 Debit and 1 Credit).",
    });
    return { valid: false, errors, summaries: [] };
  }

  for (const entry of entries) {
    if (entry.amountMinor <= 0n) {
      errors.push({
        code: "INVALID_AMOUNT",
        message: `GL entry ${entry.glCode} (${entry.side}) must have amountMinor > 0.`,
        details: { glCode: entry.glCode, amountMinor: entry.amountMinor.toString() },
      });
    }
    if (
      entry.ledgerType === "ON_BALANCE" &&
      SUBLEDGER_REQUIRED_GL_CODES.has(entry.glCode) &&
      (!entry.accountId || !entry.accountId.trim())
    ) {
      errors.push({
        code: "MISSING_ACCOUNT_BINDING",
        message: `Sub-ledger GL entry ${entry.glCode} (${entry.side}) requires a valid customer/correspondent accountId.`,
        details: { glCode: entry.glCode, side: entry.side },
      });
    }
  }

  const buckets = new Map<
    string,
    { ledgerType: LedgerType; currency: string; debit: bigint; credit: bigint }
  >();

  for (const entry of entries) {
    const key = `${entry.ledgerType}::${entry.currency.toUpperCase()}`;
    const bucket = buckets.get(key) ?? {
      ledgerType: entry.ledgerType,
      currency: entry.currency.toUpperCase(),
      debit: 0n,
      credit: 0n,
    };
    if (entry.side === "DEBIT") {
      bucket.debit += entry.amountMinor;
    } else {
      bucket.credit += entry.amountMinor;
    }
    buckets.set(key, bucket);
  }

  // Detect mixed ON_BALANCE / OFF_BALANCE cross-posting when both ledger types are unbalanced in opposite directions
  const onCurrencies = new Map<string, bigint>();
  const offCurrencies = new Map<string, bigint>();

  const summaries: GlBalanceSummary[] = [];
  for (const bucket of buckets.values()) {
    const isBalanced = bucket.debit === bucket.credit;
    summaries.push({
      ledgerType: bucket.ledgerType,
      currency: bucket.currency,
      totalDebitMinor: bucket.debit,
      totalCreditMinor: bucket.credit,
      isBalanced,
    });
    if (bucket.ledgerType === "ON_BALANCE") {
      onCurrencies.set(bucket.currency, bucket.debit - bucket.credit);
    } else {
      offCurrencies.set(bucket.currency, bucket.debit - bucket.credit);
    }
  }

  for (const [currency, onDiff] of onCurrencies.entries()) {
    const offDiff = offCurrencies.get(currency);
    if (offDiff !== undefined && onDiff !== 0n && onDiff + offDiff === 0n) {
      errors.push({
        code: "MIXED_LEDGER_TYPE",
        message: `Entries mix ON_BALANCE and OFF_BALANCE for currency ${currency}.`,
        details: { currency },
      });
    }
  }

  for (const summary of summaries) {
    if (!summary.isBalanced) {
      errors.push({
        code: "UNBALANCED_LEDGER_ENTRY",
        message: `Unbalanced ${summary.ledgerType} entries for ${summary.currency}: Debit=${summary.totalDebitMinor.toString()} !== Credit=${summary.totalCreditMinor.toString()}`,
        details: {
          ledgerType: summary.ledgerType,
          currency: summary.currency,
          debit: summary.totalDebitMinor.toString(),
          credit: summary.totalCreditMinor.toString(),
        },
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    summaries,
  };
}

/**
 * Generates exact reversal entries (swapping DEBIT <-> CREDIT) for immutable ledger reversals.
 */
export function buildReversalEntries(
  originalEntries: GlEntryInput[],
  valueDate: string,
  reason = "REVERSAL",
): GlEntryInput[] {
  return originalEntries.map((entry) => ({
    ...entry,
    side: entry.side === "DEBIT" ? "CREDIT" : "DEBIT",
    valueDate,
    narrative: `[REV: ${reason}] ${entry.narrative}`,
  }));
}

/**
 * Computes balance change for an Account record when a GL entry posts to it.
 * - Liability/Customer Deposit accounts (CASA, SAVING, TF_DEPOSIT): CREDIT +, DEBIT -
 * - Asset accounts (NOSTRO, LOAN_WORKING): DEBIT +, CREDIT -
 */
export function computeAccountBalanceDelta(entry: GlEntryInput, accountType: string): bigint {
  if (entry.ledgerType !== "ON_BALANCE" || !entry.accountId) {
    return 0n;
  }
  const isAssetAccount = accountType === "NOSTRO" || accountType === "LOAN_WORKING";
  if (isAssetAccount) {
    return entry.side === "DEBIT" ? entry.amountMinor : -entry.amountMinor;
  }
  return entry.side === "CREDIT" ? entry.amountMinor : -entry.amountMinor;
}

export function buildCashDepositEntries(params: {
  creditAccountId: string;
  creditAccountLabel: string;
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "1011",
      accountId: null,
      accountLabel: "1011 - Quỹ tiền mặt tại quầy GDV (Cash Till)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4211",
      accountId: params.creditAccountId,
      accountLabel: params.creditAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

export function buildInternalTransferEntries(params: {
  debitAccountId: string;
  debitAccountLabel: string;
  creditAccountId: string;
  creditAccountLabel: string;
  currency: string;
  amountMinor: bigint;
  feeMinor: bigint;
  waiveCharges: boolean;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4211",
      accountId: params.creditAccountId,
      accountLabel: params.creditAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];

  if (!params.waiveCharges && params.feeMinor > 0n) {
    const vatMinor = (params.feeMinor * 10n) / 100n;
    const totalFeeMinor = params.feeMinor + vatMinor;
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.debitAccountId,
        accountLabel: params.debitAccountLabel,
        currency: params.currency,
        amountMinor: totalFeeMinor,
        valueDate: params.valueDate,
        narrative: `PHI CHUYEN KHOAN + VAT 10% / ${params.narrative}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7111",
        accountId: null,
        accountLabel: "7111 - Thu phí dịch vụ thanh toán",
        currency: params.currency,
        amountMinor: params.feeMinor,
        valueDate: params.valueDate,
        narrative: `PHI CHUYEN KHOAN / ${params.narrative}`,
      },
    );
    if (vatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: vatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI / ${params.narrative}`,
      });
    }
  }

  return entries;
}

export interface BuildImportLcIssueGlParams {
  lcRef: string;
  currency: string;
  offBalanceCommitmentMinor: bigint;
  collectMarginOnIssue: boolean;
  marginAmountMinor: bigint;
  debitCasaAccountId: string | null;
  debitCasaAccountLabel: string;
  tfDepositAccountId: string | null;
  tfDepositAccountLabel: string;
  waiveCharges: boolean;
  amortCharges: boolean;
  chargeCurrency: string;
  chargeAccountId: string | null;
  chargeAccountLabel: string;
  openChargeMinor: bigint;
  cableChargeMinor: bigint;
  valueDate: string;
  applicantName: string;
}

/**
 * Builds On-Balance (margin transfer + issuance/cable charges + VAT 10% + 4881/7113)
 * and Off-Balance (DR 9211 OB_LC_COMMIT_DR / CR 9999 OB_CONTRA_CR) GL entries for LC-ISS
 * strictly per SPEC 05 Section 3 & SPEC 06 Chart of Accounts.
 */
export function buildImportLcIssueEntries(params: BuildImportLcIssueGlParams): GlEntryInput[] {
  const entries: GlEntryInput[] = [];
  const baseNarr = `PHAT HANH IMPORT L/C ${params.lcRef} / ${params.applicantName}`;

  // 1. Off-Balance Sheet Contingent Commitment (DR 9211 / CR 9999)
  if (params.offBalanceCommitmentMinor > 0n) {
    entries.push(
      {
        ledgerType: "OFF_BALANCE",
        side: "DEBIT",
        glCode: "9211",
        accountId: null,
        accountLabel: "9211 - Cam kết trong nghiệp vụ L/C nhập khẩu (OB_LC_COMMIT_DR)",
        currency: params.currency,
        amountMinor: params.offBalanceCommitmentMinor,
        valueDate: params.valueDate,
        narrative: `NHAP NGOAI BANG CAM KET ${baseNarr}`,
      },
      {
        ledgerType: "OFF_BALANCE",
        side: "CREDIT",
        glCode: "9999",
        accountId: null,
        accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
        currency: params.currency,
        amountMinor: params.offBalanceCommitmentMinor,
        valueDate: params.valueDate,
        narrative: `DOI UNG NGOAI BANG ${baseNarr}`,
      },
    );
  }

  // 2. On-Balance Sheet Margin Provision (DR 4211 CASA / CR 4271 TF_DEPOSIT)
  if (params.collectMarginOnIssue && params.marginAmountMinor > 0n) {
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.debitCasaAccountId,
        accountLabel: params.debitCasaAccountLabel,
        currency: params.currency,
        amountMinor: params.marginAmountMinor,
        valueDate: params.valueDate,
        narrative: `TRICH KY QUY PHAT HANH ${baseNarr}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4271",
        accountId: params.tfDepositAccountId,
        accountLabel: params.tfDepositAccountLabel,
        currency: params.currency,
        amountMinor: params.marginAmountMinor,
        valueDate: params.valueDate,
        narrative: `KY QUY DAM BAO ${baseNarr}`,
      },
    );
  }

  // 3. On-Balance Sheet Charges (Open Charge -> 4881 if Amort else 7113; Cable -> 7119; VAT 10% -> 4531)
  const effectiveOpen = params.waiveCharges ? 0n : params.openChargeMinor;
  const effectiveCable = params.waiveCharges ? 0n : params.cableChargeMinor;
  const feeSubtotal = effectiveOpen + effectiveCable;

  if (feeSubtotal > 0n) {
    const vatMinor = (feeSubtotal * 10n) / 100n;
    const totalFeeDebit = feeSubtotal + vatMinor;

    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.chargeAccountId,
      accountLabel: params.chargeAccountLabel,
      currency: params.chargeCurrency,
      amountMinor: totalFeeDebit,
      valueDate: params.valueDate,
      narrative: `THU PHI PHAT HANH + DIEN PHI + VAT 10% / ${params.lcRef}`,
    });

    if (effectiveOpen > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: params.amortCharges ? "4881" : "7113",
        accountId: null,
        accountLabel: params.amortCharges
          ? "4881 - Doanh thu phí chờ phân bổ (GL_UNEARNED_FEE)"
          : "7113 - Thu phí dịch vụ Thư tín dụng L/C (GL_INC_LC_OPEN)",
        currency: params.chargeCurrency,
        amountMinor: effectiveOpen,
        valueDate: params.valueDate,
        narrative: params.amortCharges
          ? `PHI MO L/C CHO PHAN BO (AMORT=YES) / ${params.lcRef}`
          : `PHI DICH VU MO L/C / ${params.lcRef}`,
      });
    }

    if (effectiveCable > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7119",
        accountId: null,
        accountLabel: "7119 - Thu điện phí SWIFT (GL_INC_CABLE)",
        currency: params.chargeCurrency,
        amountMinor: effectiveCable,
        valueDate: params.valueDate,
        narrative: `DIEN PHI SWIFT MT700 / ${params.lcRef}`,
      });
    }

    if (vatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.chargeCurrency,
        amountMinor: vatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI PHAT HANH L/C / ${params.lcRef}`,
      });
    }
  }

  return entries;
}

/**
 * Off-balance release entry (DR 9999 / CR 9211) when L/C expires past Contingent Expiry,
 * is cancelled, or is settled.
 */
export function buildLcOffBalanceReleaseEntries(params: {
  lcRef: string;
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "OFF_BALANCE",
      side: "DEBIT",
      glCode: "9999",
      accountId: null,
      accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "OFF_BALANCE",
      side: "CREDIT",
      glCode: "9211",
      accountId: null,
      accountLabel: "9211 - Cam kết trong nghiệp vụ L/C nhập khẩu (OB_LC_COMMIT_DR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * Monthly or final amortization of deferred L/C issuance fee (DR 4881 / CR 7113).
 */
export function buildLcFeeAmortizationEntries(params: {
  lcRef: string;
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4881",
      accountId: null,
      accountLabel: "4881 - Doanh thu phí chờ phân bổ (GL_UNEARNED_FEE)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7113",
      accountId: null,
      accountLabel: "7113 - Thu phí dịch vụ Thư tín dụng L/C (GL_INC_LC_OPEN)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * EOD Deposit Interest Accrual (DR 8010 / CR 4911).
 */
export function buildDepositAccrualEntries(params: {
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "8010",
      accountId: null,
      accountLabel: "8010 - Chi phí trả lãi tiền gửi (GL_EXP_DEPOSIT_INT)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4911",
      accountId: null,
      accountLabel: "4911 - Lãi phải trả tiền gửi khách hàng (GL_ACCRUED_INT_PAYABLE)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * EOD Loan Interest Receivable Accrual for Group 1 loans (DR 2911 / CR 7020).
 */
export function buildLoanInterestAccrualEntries(params: {
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "2911",
      accountId: null,
      accountLabel: "2911 - Lãi phải thu từ cho vay (GL_ACCRUED_INT_RECEIVABLE)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7020",
      accountId: null,
      accountLabel: "7020 - Thu lãi cho vay (GL_INC_LOAN_INT)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * TTR Overseas Funds Transfer GL Entries (SPEC 03 Section 4: SHA/OUR vs BEN).
 */
export function buildTtrEntries(params: {
  ftRef: string;
  currency: string;
  amountMinor: bigint;
  debitAccountId: string;
  debitAccountLabel: string;
  nostroAccountId: string;
  nostroAccountLabel: string;
  chargeAccountId: string | null;
  chargeAccountLabel: string;
  chargeBearer: "SHA" | "OUR" | "BEN";
  waiveCharges: boolean;
  commissionMinor: bigint;
  cableMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [];
  const effComm = params.waiveCharges ? 0n : params.commissionMinor;
  const effCable = params.waiveCharges ? 0n : params.cableMinor;
  const totalFee = effComm + effCable;
  const vatMinor = (totalFee * 10n) / 100n;
  const totalFeeWithVat = totalFee + vatMinor;

  if (params.chargeBearer === "BEN") {
    const netNostroCredit =
      params.amountMinor > totalFeeWithVat ? params.amountMinor - totalFeeWithVat : 0n;

    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `TTR BEN (33B) ${params.ftRef} / ${params.narrative}`,
    });

    if (netNostroCredit > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "1111",
        accountId: params.nostroAccountId,
        accountLabel: params.nostroAccountLabel,
        currency: params.currency,
        amountMinor: netNostroCredit,
        valueDate: params.valueDate,
        narrative: `TTR BEN NET NOSTRO (32A) ${params.ftRef}`,
      });
    }
    if (effComm > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7111",
        accountId: null,
        accountLabel: "7111 - Thu phí dịch vụ chuyển tiền quốc tế (GL_INC_TT_COMM)",
        currency: params.currency,
        amountMinor: effComm,
        valueDate: params.valueDate,
        narrative: `PHI CHUYEN TIEN TTR (BEN) / ${params.ftRef}`,
      });
    }
    if (effCable > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7119",
        accountId: null,
        accountLabel: "7119 - Thu điện phí SWIFT (GL_INC_CABLE)",
        currency: params.currency,
        amountMinor: effCable,
        valueDate: params.valueDate,
        narrative: `DIEN PHI TTCABLE (BEN) / ${params.ftRef}`,
      });
    }
    if (vatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: vatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI TTR (BEN) / ${params.ftRef}`,
      });
    }
    return entries;
  }

  // SHA / OUR: Principal wire + separate fee debit from Charge Account
  entries.push(
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `TTR ${params.chargeBearer} ${params.ftRef} / ${params.narrative}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1111",
      accountId: params.nostroAccountId,
      accountLabel: params.nostroAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `GHI CO NOSTRO TTR ${params.ftRef}`,
    },
  );

  if (totalFeeWithVat > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.chargeAccountId,
      accountLabel: params.chargeAccountLabel,
      currency: params.currency,
      amountMinor: totalFeeWithVat,
      valueDate: params.valueDate,
      narrative: `THU PHI CHUYEN TIEN + TTCABLE + VAT 10% / ${params.ftRef}`,
    });
    if (effComm > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7111",
        accountId: null,
        accountLabel: "7111 - Thu phí dịch vụ chuyển tiền quốc tế (GL_INC_TT_COMM)",
        currency: params.currency,
        amountMinor: effComm,
        valueDate: params.valueDate,
        narrative: `PHI DICH VU TTR / ${params.ftRef}`,
      });
    }
    if (effCable > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7119",
        accountId: null,
        accountLabel: "7119 - Thu điện phí SWIFT (GL_INC_CABLE)",
        currency: params.currency,
        amountMinor: effCable,
        valueDate: params.valueDate,
        narrative: `DIEN PHI SWIFT TTCABLE / ${params.ftRef}`,
      });
    }
    if (vatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: vatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI TTR / ${params.ftRef}`,
      });
    }
  }

  return entries;
}

/**
 * TF Provision Transfer (TF-PRV): DR 4211 CASA / CR 4271 TF_DEPOSIT (SPEC 05 Section 2.2).
 */
export function buildTfProvisionEntries(params: {
  txRef: string;
  lcRef: string;
  currency: string;
  amountMinor: bigint;
  debitCasaAccountId: string;
  debitCasaAccountLabel: string;
  tfDepositAccountId: string;
  tfDepositAccountLabel: string;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitCasaAccountId,
      accountLabel: params.debitCasaAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `KY QUY BO SUNG ${params.lcRef} / ${params.narrative}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4271",
      accountId: params.tfDepositAccountId,
      accountLabel: params.tfDepositAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `NHAN KY QUY TF ${params.lcRef} (${params.txRef})`,
    },
  ];
}

/**
 * L/C Amendment GL Entries (SPEC 05 Section 2.3 & 3):
 * Off-balance increase (DR 9211 / CR 9999) or decrease (DR 9999 / CR 9211) + Amendment Fees.
 */
export function buildLcAmendEntries(params: {
  amendRef: string;
  lcRef: string;
  currency: string;
  offBalanceDeltaMinor: bigint;
  waiveCharges: boolean;
  amortCharges: boolean;
  chargeAccountId: string | null;
  chargeAccountLabel: string;
  amendFeeMinor: bigint;
  cableFeeMinor: bigint;
  valueDate: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [];

  if (params.offBalanceDeltaMinor > 0n) {
    entries.push(
      {
        ledgerType: "OFF_BALANCE",
        side: "DEBIT",
        glCode: "9211",
        accountId: null,
        accountLabel: "9211 - Cam kết L/C nhập khẩu (OB_LC_COMMIT_DR)",
        currency: params.currency,
        amountMinor: params.offBalanceDeltaMinor,
        valueDate: params.valueDate,
        narrative: `TU CHINH TANG NGOAI BANG L/C ${params.amendRef}`,
      },
      {
        ledgerType: "OFF_BALANCE",
        side: "CREDIT",
        glCode: "9999",
        accountId: null,
        accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
        currency: params.currency,
        amountMinor: params.offBalanceDeltaMinor,
        valueDate: params.valueDate,
        narrative: `DOI UNG TU CHINH TANG L/C ${params.amendRef}`,
      },
    );
  } else if (params.offBalanceDeltaMinor < 0n) {
    const absDelta = -params.offBalanceDeltaMinor;
    entries.push(
      ...buildLcOffBalanceReleaseEntries({
        lcRef: params.lcRef,
        currency: params.currency,
        amountMinor: absDelta,
        valueDate: params.valueDate,
        narrative: `TU CHINH GIAM NGOAI BANG L/C ${params.amendRef}`,
      }),
    );
  }

  const effFee = params.waiveCharges ? 0n : params.amendFeeMinor;
  const effCable = params.waiveCharges ? 0n : params.cableFeeMinor;
  const sub = effFee + effCable;
  if (sub > 0n) {
    const vat = (sub * 10n) / 100n;
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.chargeAccountId,
      accountLabel: params.chargeAccountLabel,
      currency: params.currency,
      amountMinor: sub + vat,
      valueDate: params.valueDate,
      narrative: `THU PHI TU CHINH L/C + VAT 10% / ${params.amendRef}`,
    });
    if (effFee > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: params.amortCharges ? "4881" : "7113",
        accountId: null,
        accountLabel: params.amortCharges
          ? "4881 - Doanh thu phí chờ phân bổ (GL_UNEARNED_FEE)"
          : "7113 - Thu phí dịch vụ L/C (GL_INC_LC_OPEN)",
        currency: params.currency,
        amountMinor: effFee,
        valueDate: params.valueDate,
        narrative: `PHI TU CHINH L/C ${params.amendRef}`,
      });
    }
    if (effCable > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7119",
        accountId: null,
        accountLabel: "7119 - Thu điện phí SWIFT (GL_INC_CABLE)",
        currency: params.currency,
        amountMinor: effCable,
        valueDate: params.valueDate,
        narrative: `DIEN PHI MT707 / ${params.amendRef}`,
      });
    }
    if (vat > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: vat,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI TU CHINH / ${params.amendRef}`,
      });
    }
  }

  return entries;
}

/**
 * L/C Settlement GL Entries (Sight Payment SP / Mature Acceptance MA — SPEC 05 Section 2.5 & 3):
 * - ON_BALANCE: DR 4271 TF Deposit (Drawing Amt) / CR 1111 Nostro (Amount Credited) + CR 7113 + CR 4531 (Party B)
 *   + optional Party A charge from CASA
 * - OFF_BALANCE: DR 9999 / CR 9211 (Drawing Amt or full remaining if Fully Utilised = YES)
 */
export function buildLcSettlementEntries(params: {
  settlementRef: string;
  lcRef: string;
  currency: string;
  drawingAmountMinor: bigint;
  amountCreditedMinor: bigint;
  partyBFeeMinor: bigint;
  partyBVatMinor: bigint;
  partyAFeeMinor: bigint;
  partyAVatMinor: bigint;
  offBalanceReleaseMinor: bigint;
  tfDepositAccountId: string;
  tfDepositAccountLabel: string;
  nostroAccountId: string;
  nostroAccountLabel: string;
  partyAChargeAccountId: string | null;
  partyAChargeAccountLabel: string;
  valueDate: string;
  drawType: "SP" | "MA";
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [];

  // 1. On-Balance Settlement (DR 4271 Deposit -> CR 1111 Nostro + Party B Fee + VAT)
  entries.push({
    ledgerType: "ON_BALANCE",
    side: "DEBIT",
    glCode: "4271",
    accountId: params.tfDepositAccountId,
    accountLabel: params.tfDepositAccountLabel,
    currency: params.currency,
    amountMinor: params.drawingAmountMinor,
    valueDate: params.valueDate,
    narrative: `QUYET TOAN L/C (${params.drawType}) ${params.settlementRef}`,
  });

  if (params.amountCreditedMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1111",
      accountId: params.nostroAccountId,
      accountLabel: params.nostroAccountLabel,
      currency: params.currency,
      amountMinor: params.amountCreditedMinor,
      valueDate: params.valueDate,
      narrative: `THANH TOAN NOSTRO MT202/MT756 ${params.settlementRef}`,
    });
  }

  if (params.partyBFeeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7113",
      accountId: null,
      accountLabel: "7113 - Thu phí dịch vụ L/C (Party B)",
      currency: params.currency,
      amountMinor: params.partyBFeeMinor,
      valueDate: params.valueDate,
      narrative: `PHI THANH TOAN L/C (PARTY B) / ${params.settlementRef}`,
    });
  }

  if (params.partyBVatMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4531",
      accountId: null,
      accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
      currency: params.currency,
      amountMinor: params.partyBVatMinor,
      valueDate: params.valueDate,
      narrative: `VAT 10% PHI THANH TOAN L/C (PARTY B) / ${params.settlementRef}`,
    });
  }

  // Optional Party A charges from Applicant CASA
  const partyATotal = params.partyAFeeMinor + params.partyAVatMinor;
  if (partyATotal > 0n) {
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.partyAChargeAccountId,
        accountLabel: params.partyAChargeAccountLabel,
        currency: params.currency,
        amountMinor: partyATotal,
        valueDate: params.valueDate,
        narrative: `THU PHI THANH TOAN L/C (PARTY A) + VAT / ${params.settlementRef}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7113",
        accountId: null,
        accountLabel: "7113 - Thu phí dịch vụ L/C (Party A)",
        currency: params.currency,
        amountMinor: params.partyAFeeMinor,
        valueDate: params.valueDate,
        narrative: `PHI DICH VU THANH TOAN L/C (PARTY A) / ${params.settlementRef}`,
      },
    );
    if (params.partyAVatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: params.partyAVatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI PARTY A / ${params.settlementRef}`,
      });
    }
  }

  // 2. Off-Balance Release (DR 9999 / CR 9211)
  if (params.offBalanceReleaseMinor > 0n) {
    entries.push(
      ...buildLcOffBalanceReleaseEntries({
        lcRef: params.lcRef,
        currency: params.currency,
        amountMinor: params.offBalanceReleaseMinor,
        valueDate: params.valueDate,
        narrative: `XUAT NGOAI BANG QUYET TOAN L/C ${params.settlementRef}`,
      }),
    );
  }

  return entries;
}

/**
 * EOD Off-Balance Tracking for Overdue Penalty Interest (150%) and Non-Performing Loan Interest
 * (Groups 2..5) per SBV / NHNN accounting standards (DR 9410 / CR 9999).
 * Income (7020) is only recognized on-balance upon actual cash collection.
 */
export function buildOverdueLoanOffBalanceEntries(params: {
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "OFF_BALANCE",
      side: "DEBIT",
      glCode: "9410",
      accountId: null,
      accountLabel: "9410 - Lãi cho vay và phí phải thu chưa thu được (OB_OVERDUE_INT_DR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "OFF_BALANCE",
      side: "CREDIT",
      glCode: "9999",
      accountId: null,
      accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * Inward Documentary Collection Off-Balance Entries (SPEC 04 §3):
 * - ADD (COL-REG / COL-AMD increase): DR 9221 (OB_COLL_INWARD_DR) / CR 9999 (OB_CONTRA_CR)
 * - RELEASE (COL-AMD decrease / COL-CAN / COL-PAY): DR 9999 / CR 9221
 */
export function buildCollectionOffBalanceEntries(params: {
  colRef: string;
  direction: "ADD" | "RELEASE";
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  if (params.amountMinor <= 0n) return [];
  if (params.direction === "ADD") {
    return [
      {
        ledgerType: "OFF_BALANCE",
        side: "DEBIT",
        glCode: "9221",
        accountId: null,
        accountLabel: "9221 - Bộ chứng từ nhờ thu nhập khẩu (OB_COLL_INWARD_DR)",
        currency: params.currency,
        amountMinor: params.amountMinor,
        valueDate: params.valueDate,
        narrative: params.narrative,
      },
      {
        ledgerType: "OFF_BALANCE",
        side: "CREDIT",
        glCode: "9999",
        accountId: null,
        accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
        currency: params.currency,
        amountMinor: params.amountMinor,
        valueDate: params.valueDate,
        narrative: `DOI UNG NGOAI BANG NHO THU ${params.colRef}`,
      },
    ];
  }
  return [
    {
      ledgerType: "OFF_BALANCE",
      side: "DEBIT",
      glCode: "9999",
      accountId: null,
      accountLabel: "9999 - Tài khoản đối ứng ngoại bảng (OB_CONTRA_CR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "OFF_BALANCE",
      side: "CREDIT",
      glCode: "9221",
      accountId: null,
      accountLabel: "9221 - Xuất BCT nhờ thu nhập khẩu (OB_COLL_INWARD_DR)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: `XUAT NGOAI BANG NHO THU ${params.colRef}`,
    },
  ];
}

/**
 * Inward Documentary Collection Service & Cable Fee Entries (SPEC 04 §2 & §3):
 * DR 4211 (CASA KH) / CR 7112 (GL_INC_TF_COLL) + CR 7119 (GL_INC_CABLE) + CR 4531 (VAT 10%).
 * Always emits DR 4211 when subFee > 0n so validateGlEntries catches MISSING_ACCOUNT_BINDING.
 */
export function buildCollectionFeeEntries(params: {
  ref: string;
  currency: string;
  waiveCharges: boolean;
  chargeAccountId: string | null;
  chargeAccountLabel: string;
  serviceFeeMinor: bigint;
  cableFeeMinor: bigint;
  valueDate: string;
  feeLabel: string;
}): GlEntryInput[] {
  if (params.waiveCharges) return [];
  const sub = params.serviceFeeMinor + params.cableFeeMinor;
  if (sub <= 0n) return [];
  const vat = (sub * 10n) / 100n;
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.chargeAccountId,
      accountLabel: params.chargeAccountLabel,
      currency: params.currency,
      amountMinor: sub + vat,
      valueDate: params.valueDate,
      narrative: `${params.feeLabel} + VAT 10% / ${params.ref}`,
    },
  ];
  if (params.serviceFeeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7112",
      accountId: null,
      accountLabel: "7112 - Thu phí dịch vụ Nhờ thu nhập khẩu (GL_INC_TF_COLL)",
      currency: params.currency,
      amountMinor: params.serviceFeeMinor,
      valueDate: params.valueDate,
      narrative: `${params.feeLabel} / ${params.ref}`,
    });
  }
  if (params.cableFeeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7119",
      accountId: null,
      accountLabel: "7119 - Thu điện phí SWIFT (GL_INC_CABLE)",
      currency: params.currency,
      amountMinor: params.cableFeeMinor,
      valueDate: params.valueDate,
      narrative: `DIEN PHI IC.CABLE / ${params.ref}`,
    });
  }
  if (vat > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4531",
      accountId: null,
      accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
      currency: params.currency,
      amountMinor: vat,
      valueDate: params.valueDate,
      narrative: `VAT 10% ${params.feeLabel} / ${params.ref}`,
    });
  }
  return entries;
}

/**
 * Spot FX Sale for Trade Finance (TF-FX — SPEC 04 §2.5.1 & §3):
 * Bank buys VND from customer and sells FCY (USD/EUR/JPY):
 * - VND leg: DR 4211 (Customer VND CASA) / CR 4711 (GL_FX_POSITION)
 * - FCY leg: DR 4711 (GL_FX_POSITION) / CR 4211 or 4271 (Customer FCY CASA / TF Deposit)
 * Perfectly balanced per (ON_BALANCE, VND) and (ON_BALANCE, sellCurrency).
 */
export function buildSpotFxEntries(params: {
  fxRef: string;
  buyCurrency: "VND";
  sellCurrency: string;
  buyAmountVndMinor: bigint;
  sellAmountMinor: bigint;
  debitVndAccountId: string;
  debitVndAccountLabel: string;
  creditFcyAccountId: string;
  creditFcyAccountLabel: string;
  creditFcyGlCode: "4211" | "4271";
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitVndAccountId,
      accountLabel: params.debitVndAccountLabel,
      currency: params.buyCurrency,
      amountMinor: params.buyAmountVndMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4711",
      accountId: null,
      accountLabel: "4711 - Mua bán ngoại tệ kinh doanh (GL_FX_POSITION)",
      currency: params.buyCurrency,
      amountMinor: params.buyAmountVndMinor,
      valueDate: params.valueDate,
      narrative: `DOI UNG VI THE VND ${params.fxRef}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4711",
      accountId: null,
      accountLabel: "4711 - Mua bán ngoại tệ kinh doanh (GL_FX_POSITION)",
      currency: params.sellCurrency,
      amountMinor: params.sellAmountMinor,
      valueDate: params.valueDate,
      narrative: `VI THE NGOAI TE BAN ${params.fxRef}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: params.creditFcyGlCode,
      accountId: params.creditFcyAccountId,
      accountLabel: params.creditFcyAccountLabel,
      currency: params.sellCurrency,
      amountMinor: params.sellAmountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
}

/**
 * Inward Collection Payment GL Entries (COL-PAY — SPEC 04 §2.5.3 & §3):
 * - ON_BALANCE: DR 4271/4211 (Drawing Amt) / CR 1111 Nostro (Proceeds 33A) + CR 7112 (Party B) + CR 7119 (Cable) + CR 4531 (VAT)
 *   + optional Party A charges from CASA
 * - OFF_BALANCE: DR 9999 / CR 9221 (Drawing Amt)
 */
export function buildCollectionPaymentEntries(params: {
  paymentRef: string;
  colRef: string;
  currency: string;
  drawingAmountMinor: bigint;
  proceedsRemitted33AMinor: bigint;
  partyBPaymentFeeMinor: bigint;
  partyBCableFeeMinor: bigint;
  partyBVatMinor: bigint;
  partyAFeeMinor: bigint;
  partyAVatMinor: bigint;
  offBalanceReleaseMinor: bigint;
  debitAccountId: string;
  debitAccountLabel: string;
  debitGlCode: "4211" | "4271";
  nostroAccountId: string;
  nostroAccountLabel: string;
  partyAChargeAccountId: string | null;
  partyAChargeAccountLabel: string;
  valueDate: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: params.debitGlCode,
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.drawingAmountMinor,
      valueDate: params.valueDate,
      narrative: `THANH TOAN BCT NHO THU ${params.paymentRef}`,
    },
  ];

  if (params.proceedsRemitted33AMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1111",
      accountId: params.nostroAccountId,
      accountLabel: params.nostroAccountLabel,
      currency: params.currency,
      amountMinor: params.proceedsRemitted33AMinor,
      valueDate: params.valueDate,
      narrative: `GHI CO NOSTRO MT202/MT400 ${params.paymentRef}`,
    });
  }

  if (params.partyBPaymentFeeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7112",
      accountId: null,
      accountLabel: "7112 - Thu phí dịch vụ Nhờ thu nhập khẩu (Party B)",
      currency: params.currency,
      amountMinor: params.partyBPaymentFeeMinor,
      valueDate: params.valueDate,
      narrative: `PHI IC.PAYMENT (PARTY B) / ${params.paymentRef}`,
    });
  }

  if (params.partyBCableFeeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7119",
      accountId: null,
      accountLabel: "7119 - Thu điện phí SWIFT (IC.CABLE Party B)",
      currency: params.currency,
      amountMinor: params.partyBCableFeeMinor,
      valueDate: params.valueDate,
      narrative: `DIEN PHI IC.CABLE (PARTY B) / ${params.paymentRef}`,
    });
  }

  if (params.partyBVatMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4531",
      accountId: null,
      accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
      currency: params.currency,
      amountMinor: params.partyBVatMinor,
      valueDate: params.valueDate,
      narrative: `VAT 10% PHI NHO THU (PARTY B) / ${params.paymentRef}`,
    });
  }

  const partyATotal = params.partyAFeeMinor + params.partyAVatMinor;
  if (partyATotal > 0n) {
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.partyAChargeAccountId,
        accountLabel: params.partyAChargeAccountLabel,
        currency: params.currency,
        amountMinor: partyATotal,
        valueDate: params.valueDate,
        narrative: `THU PHI THANH TOAN NHO THU (PARTY A) + VAT / ${params.paymentRef}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7112",
        accountId: null,
        accountLabel: "7112 - Thu phí dịch vụ Nhờ thu nhập khẩu (Party A)",
        currency: params.currency,
        amountMinor: params.partyAFeeMinor,
        valueDate: params.valueDate,
        narrative: `PHI IC.PAYMENT (PARTY A) / ${params.paymentRef}`,
      },
    );
    if (params.partyAVatMinor > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra phải nộp (10%)",
        currency: params.currency,
        amountMinor: params.partyAVatMinor,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI NHO THU (PARTY A) / ${params.paymentRef}`,
      });
    }
  }

  if (params.offBalanceReleaseMinor > 0n) {
    entries.push(
      ...buildCollectionOffBalanceEntries({
        colRef: params.colRef,
        direction: "RELEASE",
        currency: params.currency,
        amountMinor: params.offBalanceReleaseMinor,
        valueDate: params.valueDate,
        narrative: `XUAT NGOAI BANG THANH TOAN BCT ${params.paymentRef}`,
      }),
    );
  }

  return entries;
}

/**
 * Teller Cash Withdrawal (TT_WDR — SPEC 02 §2.1):
 * DR 4211 (Customer CASA) / CR 1011 (GL_CASH_TILL) + optional fee/VAT.
 */
export function buildCashWithdrawalEntries(params: {
  debitAccountId: string;
  debitAccountLabel: string;
  currency: string;
  amountMinor: bigint;
  feeMinor?: bigint;
  waiveCharges?: boolean;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1011",
      accountId: null,
      accountLabel: "1011 - Quỹ tiền mặt tại quầy GDV (GL_CASH_TILL)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
  const effFee = params.waiveCharges ? 0n : params.feeMinor ?? 0n;
  if (effFee > 0n) {
    const vat = (effFee * 10n) / 100n;
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.debitAccountId,
        accountLabel: params.debitAccountLabel,
        currency: params.currency,
        amountMinor: effFee + vat,
        valueDate: params.valueDate,
        narrative: `PHI RUT TIEN MAT + VAT 10%`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7111",
        accountId: null,
        accountLabel: "7111 - Thu phí dịch vụ",
        currency: params.currency,
        amountMinor: effFee,
        valueDate: params.valueDate,
        narrative: `PHI DICH VU RUT TIEN MAT`,
      },
    );
    if (vat > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra (10%)",
        currency: params.currency,
        amountMinor: vat,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI RUT TIEN MAT`,
      });
    }
  }
  return entries;
}

/**
 * Domestic Interbank Transfer Outward via CITAD (TT_TRF_CITAD — SPEC 02 §2.1):
 * DR 4211 (Customer CASA) / CR 1211 (GL_CLEARING_CITAD) + optional fee/VAT.
 */
export function buildCitadTransferEntries(params: {
  debitAccountId: string;
  debitAccountLabel: string;
  currency: string;
  amountMinor: bigint;
  feeMinor: bigint;
  waiveCharges: boolean;
  valueDate: string;
  narrative: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4211",
      accountId: params.debitAccountId,
      accountLabel: params.debitAccountLabel,
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1211",
      accountId: null,
      accountLabel: "1211 - Thanh toán bù trừ liên ngân hàng (GL_CLEARING_CITAD)",
      currency: params.currency,
      amountMinor: params.amountMinor,
      valueDate: params.valueDate,
      narrative: params.narrative,
    },
  ];
  const effFee = params.waiveCharges ? 0n : params.feeMinor;
  if (effFee > 0n) {
    const vat = (effFee * 10n) / 100n;
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: params.debitAccountId,
        accountLabel: params.debitAccountLabel,
        currency: params.currency,
        amountMinor: effFee + vat,
        valueDate: params.valueDate,
        narrative: `PHI CHUYEN KHOAN CITAD + VAT 10%`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "7111",
        accountId: null,
        accountLabel: "7111 - Thu phí dịch vụ chuyển tiền",
        currency: params.currency,
        amountMinor: effFee,
        valueDate: params.valueDate,
        narrative: `PHI CHUYEN KHOAN LIEN NGAN HANG`,
      },
    );
    if (vat > 0n) {
      entries.push({
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4531",
        accountId: null,
        accountLabel: "4531 - Thuế GTGT đầu ra (10%)",
        currency: params.currency,
        amountMinor: vat,
        valueDate: params.valueDate,
        narrative: `VAT 10% PHI CITAD`,
      });
    }
  }
  return entries;
}

/**
 * Open Saving Deposit GL Entries (SAV-OPEN — SPEC 02 §2.2):
 * - Funding: DR 4211 (CASA) or DR 1011 (Cash) / CR 4231 (Saving Account)
 * - If DISCOUNTED: DR 8010 (Deposit Interest Expense) / CR 4211 (Linked CASA) for upfront interest
 */
export function buildSavingOpenEntries(params: {
  savingRef: string;
  currency: string;
  principalMinor: bigint;
  fundingSource: "CASA" | "CASH";
  linkedCasaAccountId: string;
  linkedCasaAccountLabel: string;
  savingAccountId: string;
  savingAccountLabel: string;
  prepaidInterestMinor: bigint;
  valueDate: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: params.fundingSource === "CASH" ? "1011" : "4211",
      accountId: params.fundingSource === "CASH" ? null : params.linkedCasaAccountId,
      accountLabel:
        params.fundingSource === "CASH"
          ? "1011 - Quỹ tiền mặt tại quầy GDV"
          : params.linkedCasaAccountLabel,
      currency: params.currency,
      amountMinor: params.principalMinor,
      valueDate: params.valueDate,
      narrative: `MO SO TIET KIEM ${params.savingRef}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4231",
      accountId: params.savingAccountId,
      accountLabel: params.savingAccountLabel,
      currency: params.currency,
      amountMinor: params.principalMinor,
      valueDate: params.valueDate,
      narrative: `NHAN GUI TIET KIEM ${params.savingRef}`,
    },
  ];

  if (params.prepaidInterestMinor > 0n) {
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "8010",
        accountId: null,
        accountLabel: "8010 - Chi phí trả lãi tiền gửi (Lãi trả trước DISCOUNTED)",
        currency: params.currency,
        amountMinor: params.prepaidInterestMinor,
        valueDate: params.valueDate,
        narrative: `CHI TRA LAI TRUOC DISCOUNTED ${params.savingRef}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4211",
        accountId: params.linkedCasaAccountId,
        accountLabel: params.linkedCasaAccountLabel,
        currency: params.currency,
        amountMinor: params.prepaidInterestMinor,
        valueDate: params.valueDate,
        narrative: `NHAN LAI TIET KIEM TRA TRUOC ${params.savingRef}`,
      },
    );
  }

  return entries;
}

/**
 * Saving Closure / Pre-Closure GL Entries (SAV-CLS — SPEC 02 §2.2):
 * Handles maturity payout, pre-closure demand-rate interest, reversal of excess 4911 accrual,
 * and DISCOUNTED upfront interest clawback.
 */
export function buildSavingCloseEntries(params: {
  savingRef: string;
  currency: string;
  principalMinor: bigint;
  savingAccountId: string;
  savingAccountLabel: string;
  payoutCasaAccountId: string;
  payoutCasaAccountLabel: string;
  accruedSettledMinor: bigint;
  additionalExpenseMinor: bigint;
  accrualReversalMinor: bigint;
  prepaidClawbackMinor: bigint;
  netPayoutToCustomerMinor: bigint;
  valueDate: string;
  isPreClosure: boolean;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4231",
      accountId: params.savingAccountId,
      accountLabel: params.savingAccountLabel,
      currency: params.currency,
      amountMinor: params.principalMinor,
      valueDate: params.valueDate,
      narrative: `${params.isPreClosure ? "TAT TOAN TRUOC HAN" : "TAT TOAN DAO HAN"} ${params.savingRef}`,
    },
  ];

  if (params.accruedSettledMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "4911",
      accountId: null,
      accountLabel: "4911 - Lãi phải trả tiền gửi (Kết chuyển lãi dự chi)",
      currency: params.currency,
      amountMinor: params.accruedSettledMinor,
      valueDate: params.valueDate,
      narrative: `KET CHUYEN LAI DU CHI ${params.savingRef}`,
    });
  }

  if (params.additionalExpenseMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "8010",
      accountId: null,
      accountLabel: "8010 - Chi phí trả lãi tiền gửi (Bổ sung đến ngày tất toán)",
      currency: params.currency,
      amountMinor: params.additionalExpenseMinor,
      valueDate: params.valueDate,
      narrative: `CHI PHI LAI BO SUNG ${params.savingRef}`,
    });
  }

  if (params.netPayoutToCustomerMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4211",
      accountId: params.payoutCasaAccountId,
      accountLabel: params.payoutCasaAccountLabel,
      currency: params.currency,
      amountMinor: params.netPayoutToCustomerMinor,
      valueDate: params.valueDate,
      narrative: `TRA GOC VA LAI SO TIET KIEM ${params.savingRef}`,
    });
  }

  if (params.prepaidClawbackMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "8010",
      accountId: null,
      accountLabel: "8010 - Thu hồi lãi trả trước (Tất toán trước hạn DISCOUNTED)",
      currency: params.currency,
      amountMinor: params.prepaidClawbackMinor,
      valueDate: params.valueDate,
      narrative: `THU HOI LAI TRA TRUOC ${params.savingRef}`,
    });
  }

  // Reversal of excess EOD accrued interest when pre-closing an ARREAR/PERIODIC saving
  if (params.accrualReversalMinor > 0n) {
    entries.push(
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4911",
        accountId: null,
        accountLabel: "4911 - Hoàn nhập lãi dự chi thừa (Tất toán trước hạn)",
        currency: params.currency,
        amountMinor: params.accrualReversalMinor,
        valueDate: params.valueDate,
        narrative: `HOAN NHAP LAI DU CHI THUA ${params.savingRef}`,
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "8010",
        accountId: null,
        accountLabel: "8010 - Giảm chi phí lãi tiền gửi",
        currency: params.currency,
        amountMinor: params.accrualReversalMinor,
        valueDate: params.valueDate,
        narrative: `GIAM CHI PHI LAI DU CHI ${params.savingRef}`,
      },
    );
  }

  return entries;
}

/**
 * Loan Disbursement GL Entries (CR-LOAN — SPEC 02 §3.2):
 * DR 2111 (GL_LOAN_PRINCIPAL -> LOAN_WORKING account) / CR 4211 (Customer CASA account).
 */
export function buildLoanDisbursementEntries(params: {
  contractRef: string;
  currency: string;
  principalMinor: bigint;
  loanWorkingAccountId: string;
  loanWorkingAccountLabel: string;
  disbursementCasaAccountId: string;
  disbursementCasaAccountLabel: string;
  valueDate: string;
}): GlEntryInput[] {
  return [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: "2111",
      accountId: params.loanWorkingAccountId,
      accountLabel: params.loanWorkingAccountLabel,
      currency: params.currency,
      amountMinor: params.principalMinor,
      valueDate: params.valueDate,
      narrative: `GIAI NGAN HOP DONG VAY ${params.contractRef}`,
    },
    {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4211",
      accountId: params.disbursementCasaAccountId,
      accountLabel: params.disbursementCasaAccountLabel,
      currency: params.currency,
      amountMinor: params.principalMinor,
      valueDate: params.valueDate,
      narrative: `NHAN TIEN GIAI NGAN VAY ${params.contractRef}`,
    },
  ];
}

/**
 * Loan Repayment GL Entries (CR-PAY — SPEC 02 §3.4):
 * - ON_BALANCE: DR 4211 (CASA) or DR 1011 (Cash) / CR 2111 (Principal) + CR 2911 (Accrued Int) + CR 7020 (Penalty / Direct Int)
 * - OFF_BALANCE: if penaltyInterestPaidMinor > 0n -> DR 9999 / CR 9410 (Release off-balance overdue penalty tracking)
 */
export function buildLoanRepaymentEntries(params: {
  repayRef: string;
  contractRef: string;
  currency: string;
  fundingSource: "CASA" | "CASH";
  debitCasaAccountId: string | null;
  debitCasaAccountLabel: string;
  loanWorkingAccountId: string;
  loanWorkingAccountLabel: string;
  totalAppliedMinor: bigint;
  totalPrincipalPaidMinor: bigint;
  accruedReceivableSettledMinor: bigint;
  directInterestIncomeMinor: bigint;
  penaltyInterestPaidMinor: bigint;
  valueDate: string;
}): GlEntryInput[] {
  const entries: GlEntryInput[] = [
    {
      ledgerType: "ON_BALANCE",
      side: "DEBIT",
      glCode: params.fundingSource === "CASH" ? "1011" : "4211",
      accountId: params.fundingSource === "CASH" ? null : params.debitCasaAccountId,
      accountLabel:
        params.fundingSource === "CASH"
          ? "1011 - Quỹ tiền mặt tại quầy GDV"
          : params.debitCasaAccountLabel,
      currency: params.currency,
      amountMinor: params.totalAppliedMinor,
      valueDate: params.valueDate,
      narrative: `THU NO VAY ${params.contractRef} (${params.repayRef})`,
    },
  ];

  if (params.totalPrincipalPaidMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "2111",
      accountId: params.loanWorkingAccountId,
      accountLabel: params.loanWorkingAccountLabel,
      currency: params.currency,
      amountMinor: params.totalPrincipalPaidMinor,
      valueDate: params.valueDate,
      narrative: `THU GOC VAY ${params.contractRef} (${params.repayRef})`,
    });
  }

  if (params.accruedReceivableSettledMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "2911",
      accountId: null,
      accountLabel: "2911 - Lãi phải thu từ cho vay (Thu lãi đã dự thu EOD)",
      currency: params.currency,
      amountMinor: params.accruedReceivableSettledMinor,
      valueDate: params.valueDate,
      narrative: `THU LAI DU THU ${params.contractRef} (${params.repayRef})`,
    });
  }

  if (params.directInterestIncomeMinor > 0n) {
    entries.push({
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "7020",
      accountId: null,
      accountLabel: "7020 - Thu lãi cho vay & lãi phạt quá hạn",
      currency: params.currency,
      amountMinor: params.directInterestIncomeMinor,
      valueDate: params.valueDate,
      narrative: `THU LAI PHAT / LAI TRONG NGAY ${params.contractRef} (${params.repayRef})`,
    });
  }

  if (params.penaltyInterestPaidMinor > 0n) {
    entries.push(
      {
        ledgerType: "OFF_BALANCE",
        side: "DEBIT",
        glCode: "9999",
        accountId: null,
        accountLabel: "9999 - Tài khoản đối ứng ngoại bảng",
        currency: params.currency,
        amountMinor: params.penaltyInterestPaidMinor,
        valueDate: params.valueDate,
        narrative: `XUAT NGOAI BANG LAI PHAT DA THU ${params.contractRef}`,
      },
      {
        ledgerType: "OFF_BALANCE",
        side: "CREDIT",
        glCode: "9410",
        accountId: null,
        accountLabel: "9410 - Lãi cho vay chưa thu được (Đã thu bằng tiền)",
        currency: params.currency,
        amountMinor: params.penaltyInterestPaidMinor,
        valueDate: params.valueDate,
        narrative: `GIAM THEO DOI NGOAI BANG LAI PHAT ${params.contractRef}`,
      },
    );
  }

  return entries;
}
