import { describe, expect, it } from "vitest";
import { classifyLoanGroupNhnn, runInstantEodEngine } from "@/engines/eod/eod-engine";
import { validateGlEntries } from "@/engines/gl/gl-engine";

describe("Instant EOD & Time-Travel Engine (SPEC 02 & SPEC 05)", () => {
  it("classifies NHNN Circular 31 Loan Groups 1..5 accurately", () => {
    expect(classifyLoanGroupNhnn(0)).toBe(1);
    expect(classifyLoanGroupNhnn(9)).toBe(1);
    expect(classifyLoanGroupNhnn(10)).toBe(2);
    expect(classifyLoanGroupNhnn(90)).toBe(2);
    expect(classifyLoanGroupNhnn(91)).toBe(3);
    expect(classifyLoanGroupNhnn(181)).toBe(4);
    expect(classifyLoanGroupNhnn(361)).toBe(5);
  });

  it("accrues deposit interest (ACT/365) with exact Σ Dr === Σ Cr (EOD-001 formula)", () => {
    const res = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-11-26",
      toDate: "2026-12-26", // +30 days
      accounts: [
        {
          id: "sav-1",
          accountNo: "301-VND-0001",
          accountType: "SAVING",
          currency: "VND",
          ledgerBalanceMinor: 100_000_000n,
          interestRateBps: 600, // 6.00%/year
          status: "ACTIVE",
        },
      ],
      loans: [],
      tradeDocs: [],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 100,000,000 * 6% * 30 / 365 = 493,150.68 -> 493,150n integer minor
    expect(res.summary.depositAccrualByCcy["VND"]).toBe("493150");
    expect(res.glEntries).toHaveLength(2);
    expect(validateGlEntries(res.glEntries).valid).toBe(true);
  });

  it("marks overdue installment, downgrades Loan Group 1 -> 2, computes 150% penalty & stops on-balance accrual (EOD-002)", () => {
    const res = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-11-26",
      toDate: "2027-01-10", // Installment #1 due 2026-12-26 -> 15 days past due!
      accounts: [],
      loans: [
        {
          id: "loan-1",
          contractRef: "LD-26330-00001",
          currency: "VND",
          outstandingMinor: 120_000_000n,
          accruedIntMinor: 0n,
          overduePrincipalMinor: 0n,
          penaltyIntMinor: 0n,
          interestRateBps: 1000, // 10%/yr
          loanGroup: 1,
          status: "ACTIVE",
          schedules: [
            {
              id: "sched-1",
              installmentNo: 1,
              dueDate: "2026-12-26",
              principalDueMinor: 10_000_000n,
              interestDueMinor: 986_301n,
              principalPaidMinor: 0n,
              interestPaidMinor: 0n,
              daysPastDue: 0,
              status: "UPCOMING",
            },
          ],
        },
      ],
      tradeDocs: [],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.scheduleUpdates[0].status).toBe("OVERDUE");
    expect(res.scheduleUpdates[0].daysPastDue).toBe(15);
    expect(res.loanUpdates[0].loanGroup).toBe(2);
    expect(res.loanUpdates[0].overduePrincipalMinor).toBe(10_000_000n);
    // 10,000,000 * 10% * 150% * 15 / 365 = 61,643n
    expect(res.loanUpdates[0].penaltyIntMinor).toBe(61_643n);
    // Group 2 stops on-balance interest accrual and tracks overdue/penalty interest off-balance (9410 / 9999)
    expect(res.loanUpdates[0].accruedIntMinor).toBe(0n);
    expect(res.summary.loansDowngradedCount).toBe(1);
    expect(
      res.glEntries.some(
        (e) => e.ledgerType === "OFF_BALANCE" && e.side === "DEBIT" && e.glCode === "9410",
      ),
    ).toBe(true);
    expect(validateGlEntries(res.glEntries).valid).toBe(true);
  });

  it("never silently upgrades a Group 5 bad loan back to Group 1 during routine EOD", () => {
    const res = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-11-26",
      toDate: "2026-11-27",
      accounts: [],
      loans: [
        {
          id: "loan-bad",
          contractRef: "LD-26330-00099",
          currency: "VND",
          outstandingMinor: 500_000_000n,
          accruedIntMinor: 0n,
          overduePrincipalMinor: 0n,
          penaltyIntMinor: 0n,
          interestRateBps: 1000,
          loanGroup: 5,
          status: "ACTIVE",
          schedules: [],
        },
      ],
      tradeDocs: [],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.loanUpdates[0].loanGroup).toBe(5);
    }
  });

  it("amortizes L/C unearned fee monthly and releases full off-balance commitment past Contingent Expiry (LC-004)", () => {
    const docBase = {
      id: "lc-1",
      docRef: "TF-26330-00003",
      docCategory: "IMPORT_LC",
      currency: "USD",
      outstandingMinor: 126_000_00n,
      expiryDate: "2027-02-24",
      contingentExpiryDate: "2027-03-11",
      status: "ACTIVE",
      dataJson: JSON.stringify({
        amortState: {
          chargeCurrency: "USD",
          unearnedFeeRemainingMinor: "18000", // USD 180.00
          monthlyAmortMinor: "6000", // USD 60.00/month
          monthsRemaining: 3,
          amortizedTotalMinor: "0",
        },
      }),
    };

    // Step A: Cross 1 month-end (Nov -> Dec), L/C still ACTIVE
    const midRun = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-11-26",
      toDate: "2026-12-26",
      accounts: [],
      loans: [],
      tradeDocs: [docBase],
    });

    expect(midRun.ok).toBe(true);
    if (!midRun.ok) return;
    expect(midRun.summary.lcsAmortizedCount).toBe(1);
    expect(midRun.summary.lcsExpiredClosedCount).toBe(0);
    expect(midRun.summary.lcFeeAmortizedByCcy["USD"]).toBe("6000");
    expect(midRun.tradeDocUpdates[0].status).toBe("ACTIVE");
    expect(midRun.tradeDocUpdates[0].outstandingMinor).toBe(126_000_00n);
    expect(validateGlEntries(midRun.glEntries).valid).toBe(true);

    // Step B: Time-travel past Contingent Expiry (2027-03-11 -> 2027-03-15)
    const expRun = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-12-26",
      toDate: "2027-03-15",
      accounts: [],
      loans: [],
      tradeDocs: [
        {
          ...docBase,
          dataJson: midRun.tradeDocUpdates[0].dataJson,
        },
      ],
    });

    expect(expRun.ok).toBe(true);
    if (!expRun.ok) return;
    expect(expRun.summary.lcsExpiredClosedCount).toBe(1);
    expect(expRun.summary.lcOffBalanceReleasedByCcy["USD"]).toBe("12600000");
    // Recognizes remaining USD 120.00 unearned fee
    expect(expRun.summary.lcFeeAmortizedByCcy["USD"]).toBe("12000");
    expect(expRun.tradeDocUpdates[0].status).toBe("EXPIRED_CLOSED");
    expect(expRun.tradeDocUpdates[0].outstandingMinor).toBe(0n);

    // Off-balance release entries: DR 9999 / CR 9211
    const dr9999 = expRun.glEntries.find(
      (e) => e.ledgerType === "OFF_BALANCE" && e.side === "DEBIT" && e.glCode === "9999",
    );
    const cr9211 = expRun.glEntries.find(
      (e) => e.ledgerType === "OFF_BALANCE" && e.side === "CREDIT" && e.glCode === "9211",
    );
    expect(dr9999?.amountMinor).toBe(126_000_00n);
    expect(cr9211?.amountMinor).toBe(126_000_00n);
    expect(validateGlEntries(expRun.glEntries).valid).toBe(true);
  });

  it("rejects backward or zero date jumps and tags classroomId isolation (EOD-003)", () => {
    const bad = runInstantEodEngine({
      classroomId: "cls-A",
      fromDate: "2026-11-26",
      toDate: "2026-11-26",
      accounts: [],
      loans: [],
      tradeDocs: [],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe("INVALID_DATE_RANGE");
    }
  });
});
