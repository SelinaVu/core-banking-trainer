import { describe, expect, it } from "vitest";
import {
  buildGlLedgerCsv,
  buildStatementCsv,
  escapeCsvCell,
  minorToPlainDecimal,
} from "@/lib/export-utils";

describe("Export Utilities (Excel UTF-8 BOM CSV & Exact Minor Decimal)", () => {
  it("converts VND/JPY (0 decimals) and USD/EUR (2 decimals) accurately using BigInt", () => {
    expect(minorToPlainDecimal(50_000_000n, "VND")).toBe("50000000");
    expect(minorToPlainDecimal(15_000_50n, "USD")).toBe("15000.50");
    expect(minorToPlainDecimal(-205n, "EUR")).toBe("-2.05");
    expect(minorToPlainDecimal("10000", "JPY")).toBe("10000");
  });

  it("builds Account Statement CSV with UTF-8 BOM, Debit/Credit split, Running Balance, and Opening/Closing rows", () => {
    const rows = [
      {
        id: "r1",
        valueDate: "2026-11-26",
        txRef: "FT.26330.00001",
        ledgerType: "ON_BALANCE",
        side: "DEBIT" as const,
        glCode: "4211",
        accountNo: "101-USD-20000012",
        currency: "USD",
        amountMinor: "1500000",
        narrative: 'TTR "HD-2026-88", thanh toán nhập khẩu',
      },
    ];
    const runningMap = new Map<string, bigint>([["r1", 13_500_000n]]);
    const csv = buildStatementCsv({
      rows,
      runningMap,
      hasAccountScope: true,
      accountNo: "101-USD-20000012",
      currency: "USD",
      openingBalanceMinor: 15_000_000n,
      closingBalanceMinor: 13_500_000n,
      fromDate: "2026-11-01",
      toDate: "2026-11-26",
    });

    // Starts with UTF-8 BOM
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines.length).toBe(4); // header + opening + 1 row + closing
    expect(lines[1]).toContain("OPENING");
    expect(lines[1]).toContain("150000.00");
    expect(lines[2]).toContain("15000.00,,135000.00");
    expect(lines[2]).toContain('"TTR ""HD-2026-88"", thanh toán nhập khẩu"');
    expect(lines[3]).toContain("CLOSING");
    expect(lines[3]).toContain("135000.00");
  });

  it("builds GL Ledger CSV with UTF-8 BOM and separated Debit/Credit columns", () => {
    const csv = buildGlLedgerCsv([
      {
        valueDate: "2026-11-26",
        txRef: "TT.26330.00001",
        ledgerType: "ON_BALANCE",
        side: "DEBIT",
        glCode: "1011",
        glNameVi: "Quỹ tiền mặt",
        accountNo: null,
        currency: "VND",
        amountMinor: "50000000",
        narrative: "Nộp tiền mặt",
      },
      {
        valueDate: "2026-11-26",
        txRef: "TT.26330.00001",
        ledgerType: "ON_BALANCE",
        side: "CREDIT",
        glCode: "4211",
        glNameVi: "Tiền gửi CASA",
        accountNo: "101-VND-10000011",
        currency: "VND",
        amountMinor: "50000000",
        narrative: "Nộp tiền mặt",
      },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("1011,Quỹ tiền mặt,,VND,50000000,,Nộp tiền mặt");
    expect(csv).toContain("4211,Tiền gửi CASA,101-VND-10000011,VND,,50000000,Nộp tiền mặt");
  });

  it("neutralizes CSV formula injection payloads while preserving plain negative decimals (BUG-024)", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
    expect(escapeCsvCell("-1+2")).toBe("'-1+2");
    expect(escapeCsvCell("\t=1+1")).toBe("'\t=1+1");
    // Valid negative numbers must remain numeric for Excel
    expect(escapeCsvCell("-2.05")).toBe("-2.05");
    expect(escapeCsvCell(-50000)).toBe("-50000");
  });
});
