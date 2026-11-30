import { describe, expect, it } from "vitest";
import {
  buildCashDepositEntries,
  buildImportLcIssueEntries,
  buildInternalTransferEntries,
  buildReversalEntries,
  computeAccountBalanceDelta,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import type { GlEntryInput } from "@/types/banking";

describe("GL Double-Entry Engine", () => {
  it("validates balanced on-balance cash deposit entries", () => {
    const entries = buildCashDepositEntries({
      creditAccountId: "acc-1",
      creditAccountLabel: "101-VND-10000011",
      currency: "VND",
      amountMinor: 150_000_000n,
      valueDate: "2026-11-26",
      narrative: "NOP TIEN MAT",
    });

    const result = validateGlEntries(entries);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.summaries).toHaveLength(1);
    expect(result.summaries[0].totalDebitMinor).toBe(150_000_000n);
    expect(result.summaries[0].totalCreditMinor).toBe(150_000_000n);
  });

  it("validates internal transfer with fee + 10% VAT", () => {
    const entries = buildInternalTransferEntries({
      debitAccountId: "acc-1",
      debitAccountLabel: "ACC 1",
      creditAccountId: "acc-2",
      creditAccountLabel: "ACC 2",
      currency: "VND",
      amountMinor: 100_000_000n,
      feeMinor: 100_000n,
      waiveCharges: false,
      valueDate: "2026-11-26",
      narrative: "CHUYEN KHOAN NOI BO",
    });

    const result = validateGlEntries(entries);
    expect(result.valid).toBe(true);
    expect(result.summaries[0].totalDebitMinor).toBe(100_110_000n);
    expect(result.summaries[0].totalCreditMinor).toBe(100_110_000n);
  });

  it("rejects unbalanced ledger entries (GL-001)", () => {
    const badEntries: GlEntryInput[] = [
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "1011",
        accountId: null,
        currency: "VND",
        amountMinor: 100_000n,
        valueDate: "2026-11-26",
        narrative: "Unbalanced debit",
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4211",
        accountId: "acc-1",
        currency: "VND",
        amountMinor: 99_000n,
        valueDate: "2026-11-26",
        narrative: "Unbalanced credit",
      },
    ];

    const result = validateGlEntries(badEntries);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "UNBALANCED_LEDGER_ENTRY")).toBe(true);
  });

  it("rejects mixed ON_BALANCE and OFF_BALANCE cross-posting (GL-001)", () => {
    const mixed: GlEntryInput[] = [
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "4211",
        accountId: "acc-1",
        currency: "USD",
        amountMinor: 10_000_00n,
        valueDate: "2026-11-26",
        narrative: "On balance",
      },
      {
        ledgerType: "OFF_BALANCE",
        side: "CREDIT",
        glCode: "9999",
        accountId: null,
        currency: "USD",
        amountMinor: 10_000_00n,
        valueDate: "2026-11-26",
        narrative: "Off balance",
      },
    ];

    const result = validateGlEntries(mixed);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "MIXED_LEDGER_TYPE")).toBe(true);
  });

  it("rejects zero or negative entry amounts", () => {
    const zero: GlEntryInput[] = [
      {
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "1011",
        accountId: null,
        currency: "VND",
        amountMinor: 0n,
        valueDate: "2026-11-26",
        narrative: "Zero",
      },
      {
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4211",
        accountId: "acc-1",
        currency: "VND",
        amountMinor: 0n,
        valueDate: "2026-11-26",
        narrative: "Zero",
      },
    ];
    const result = validateGlEntries(zero);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "INVALID_AMOUNT")).toBe(true);
  });

  it("generates exact reversal entries netting balance impact to 0 (GL-002)", () => {
    const original = buildCashDepositEntries({
      creditAccountId: "acc-1",
      creditAccountLabel: "101-VND-10000011",
      currency: "VND",
      amountMinor: 250_000_000n,
      valueDate: "2026-11-26",
      narrative: "NOP TIEN MAT",
    });
    const reversed = buildReversalEntries(original, "2026-11-26", "NHAP SAI SO TIEN");
    expect(validateGlEntries(reversed).valid).toBe(true);

    const netDelta = [...original, ...reversed].reduce(
      (sum, entry) => sum + computeAccountBalanceDelta(entry, "CASA"),
      0n,
    );
    expect(netDelta).toBe(0n);
  });

  it("computes balance deltas correctly for liability (CASA) vs asset (NOSTRO) accounts", () => {
    const creditCasa: GlEntryInput = {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "4211",
      accountId: "casa-1",
      currency: "VND",
      amountMinor: 100n,
      valueDate: "2026-11-26",
      narrative: "Deposit",
    };
    const creditNostro: GlEntryInput = {
      ledgerType: "ON_BALANCE",
      side: "CREDIT",
      glCode: "1111",
      accountId: "nostro-1",
      currency: "USD",
      amountMinor: 100n,
      valueDate: "2026-11-26",
      narrative: "Wire out",
    };
    expect(computeAccountBalanceDelta(creditCasa, "CASA")).toBe(100n);
    expect(computeAccountBalanceDelta(creditNostro, "NOSTRO")).toBe(-100n);
  });

  it("builds balanced On-Balance (4211/4271/4881/7119/4531) and Off-Balance (DR 9211 / CR 9999) entries for Import L/C", () => {
    const entries = buildImportLcIssueEntries({
      lcRef: "TF-26330-00003",
      currency: "USD",
      offBalanceCommitmentMinor: 126_000_00n,
      collectMarginOnIssue: true,
      marginAmountMinor: 12_000_00n,
      debitCasaAccountId: "casa-usd",
      debitCasaAccountLabel: "101-USD-20000012",
      tfDepositAccountId: "tf-usd",
      tfDepositAccountLabel: "205-USD-20000013",
      waiveCharges: false,
      amortCharges: true,
      chargeCurrency: "USD",
      chargeAccountId: "casa-usd",
      chargeAccountLabel: "101-USD-20000012",
      openChargeMinor: 180_00n,
      cableChargeMinor: 30_00n,
      valueDate: "2026-11-26",
      applicantName: "MINH PHAT IMEX",
    });

    const validation = validateGlEntries(entries);
    expect(validation.valid).toBe(true);
    expect(validation.summaries).toHaveLength(2);

    const onSummary = validation.summaries.find((s) => s.ledgerType === "ON_BALANCE");
    const offSummary = validation.summaries.find((s) => s.ledgerType === "OFF_BALANCE");

    // Margin 12,000 + Open 180 + Cable 30 + VAT 21 = 12,231.00 USD
    expect(onSummary?.totalDebitMinor).toBe(12_231_00n);
    expect(onSummary?.totalCreditMinor).toBe(12_231_00n);
    // Off-balance commitment = 126,000.00 USD (DR 9211 / CR 9999)
    expect(offSummary?.totalDebitMinor).toBe(126_000_00n);
    expect(offSummary?.totalCreditMinor).toBe(126_000_00n);
    expect(entries.some((e) => e.ledgerType === "OFF_BALANCE" && e.side === "DEBIT" && e.glCode === "9211")).toBe(true);
    expect(entries.some((e) => e.ledgerType === "ON_BALANCE" && e.side === "CREDIT" && e.glCode === "4881")).toBe(true);
    expect(entries.some((e) => e.ledgerType === "ON_BALANCE" && e.side === "CREDIT" && e.glCode === "7119")).toBe(true);
    expect(entries.some((e) => e.ledgerType === "ON_BALANCE" && e.side === "CREDIT" && e.glCode === "4531")).toBe(true);

    // Reversal must net both CASA & TF_DEPOSIT deltas to 0
    const reversed = buildReversalEntries(entries, "2026-11-26", "CANCELLED");
    expect(validateGlEntries(reversed).valid).toBe(true);
    const netCasa = [...entries, ...reversed]
      .filter((e) => e.accountId === "casa-usd")
      .reduce((sum, e) => sum + computeAccountBalanceDelta(e, "CASA"), 0n);
    expect(netCasa).toBe(0n);
  });

  it("rejects customer sub-ledger entries (4211/4271) when accountId is null instead of silently omitting lines", () => {
    const entries = buildImportLcIssueEntries({
      lcRef: "TF-26330-00009",
      currency: "USD",
      offBalanceCommitmentMinor: 100_000_00n,
      collectMarginOnIssue: true,
      marginAmountMinor: 10_000_00n,
      debitCasaAccountId: null,
      debitCasaAccountLabel: "",
      tfDepositAccountId: null,
      tfDepositAccountLabel: "",
      waiveCharges: false,
      amortCharges: true,
      chargeCurrency: "USD",
      chargeAccountId: null,
      chargeAccountLabel: "",
      openChargeMinor: 150_00n,
      cableChargeMinor: 30_00n,
      valueDate: "2026-11-26",
      applicantName: "MINH PHAT IMEX",
    });
    expect(entries.some((e) => e.glCode === "4271")).toBe(true);
    const check = validateGlEntries(entries);
    expect(check.valid).toBe(false);
    expect(check.errors.some((e) => e.code === "MISSING_ACCOUNT_BINDING")).toBe(true);
  });
});
