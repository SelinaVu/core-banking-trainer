import { describe, expect, it } from "vitest";
import {
  buildCashDepositEntries,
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
});
