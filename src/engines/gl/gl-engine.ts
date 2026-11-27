import type { GlEntryInput, LedgerType } from "@/types/banking";

export interface GlValidationError {
  code:
    | "EMPTY_ENTRIES"
    | "INVALID_AMOUNT"
    | "UNBALANCED_LEDGER_ENTRY"
    | "MIXED_LEDGER_TYPE";
  message: string;
  details?: Record<string, string>;
}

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
