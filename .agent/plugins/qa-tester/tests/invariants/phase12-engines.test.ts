/**
 * QA Layer 5 — Banking invariants & spec conformance probes for Phase 1-2 engines.
 * Each test name carries the spec reference. A failing test = candidate bug for the report.
 */
import { describe, expect, it } from "vitest";
import type { GlEntryInput } from "@/types/banking";
import {
  buildCashDepositEntries,
  buildImportLcIssueEntries,
  buildInternalTransferEntries,
  buildReversalEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { transitionTransaction, type TransitionInput } from "@/engines/approval/approval-engine";
import { runInstantEodEngine } from "@/engines/eod/eod-engine";
import { generateMt700 } from "@/engines/swift/mt700-generator";
import { toMinorUnits } from "@/lib/money";

const VD = "2026-11-26";

function sumBy(entries: GlEntryInput[], side: "DEBIT" | "CREDIT", ccy: string, ledger = "ON_BALANCE") {
  return entries
    .filter((e) => e.side === side && e.currency === ccy && e.ledgerType === ledger)
    .reduce((a, e) => a + e.amountMinor, 0n);
}

// Simple deterministic PRNG for property-style tests
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("GL engine — double-entry invariants (SPEC06 §1.1)", () => {
  it("INV-GL-01: internal transfer with random amounts/fees is always balanced", () => {
    const r = rng(42);
    for (let i = 0; i < 2000; i++) {
      const amount = BigInt(Math.floor(r() * 1e12) + 1);
      const fee = BigInt(Math.floor(r() * 1e6));
      const entries = buildInternalTransferEntries({
        debitAccountId: "A",
        debitAccountLabel: "A",
        creditAccountId: "B",
        creditAccountLabel: "B",
        currency: "VND",
        amountMinor: amount,
        feeMinor: fee,
        waiveCharges: r() < 0.3,
        valueDate: VD,
        narrative: "QA",
      });
      const v = validateGlEntries(entries);
      expect(v.valid, `amount=${amount} fee=${fee}`).toBe(true);
    }
  });

  it("INV-GL-02: reversal entries net the original to zero per GL code & account", () => {
    const orig = buildInternalTransferEntries({
      debitAccountId: "A",
      debitAccountLabel: "A",
      creditAccountId: "B",
      creditAccountLabel: "B",
      currency: "USD",
      amountMinor: 123456n,
      feeMinor: 1000n,
      waiveCharges: false,
      valueDate: VD,
      narrative: "QA",
    });
    const rev = buildReversalEntries(orig, VD);
    const net = new Map<string, bigint>();
    for (const e of [...orig, ...rev]) {
      const k = `${e.glCode}|${e.accountId}|${e.currency}`;
      net.set(k, (net.get(k) ?? 0n) + (e.side === "DEBIT" ? e.amountMinor : -e.amountMinor));
    }
    for (const [k, v] of net) expect(v, k).toBe(0n);
  });

  it("INV-GL-03: LC issuance with charges in a different currency stays balanced per currency", () => {
    const entries = buildImportLcIssueEntries({
      lcRef: "TF.26330.00001",
      currency: "USD",
      offBalanceCommitmentMinor: 10_500_000n,
      collectMarginOnIssue: true,
      marginAmountMinor: 2_000_000n,
      debitCasaAccountId: "CASA",
      debitCasaAccountLabel: "CASA",
      tfDepositAccountId: "TFD",
      tfDepositAccountLabel: "TFD",
      waiveCharges: false,
      amortCharges: true,
      chargeCurrency: "VND",
      chargeAccountId: "CASA_VND",
      chargeAccountLabel: "CASA VND",
      openChargeMinor: 1_270_000n,
      cableChargeMinor: 762_000n,
      valueDate: VD,
      applicantName: "QA",
    });
    expect(validateGlEntries(entries).valid).toBe(true);
  });

  it("INV-GL-04: LC issuance must NOT silently drop margin/charges when the debit account is missing (SPEC05 §3)", () => {
    const entries = buildImportLcIssueEntries({
      lcRef: "TF.26330.00002",
      currency: "USD",
      offBalanceCommitmentMinor: 10_500_000n,
      collectMarginOnIssue: true,
      marginAmountMinor: 2_000_000n,
      debitCasaAccountId: null,
      debitCasaAccountLabel: "",
      tfDepositAccountId: null,
      tfDepositAccountLabel: "",
      waiveCharges: false,
      amortCharges: true,
      chargeCurrency: "USD",
      chargeAccountId: null,
      chargeAccountLabel: "",
      openChargeMinor: 15_000n,
      cableChargeMinor: 3_000n,
      valueDate: VD,
      applicantName: "QA",
    });
    // Expectation: either the builder signals an error, or margin + fee lines are present.
    const hasMargin = entries.some((e) => e.glCode === "4271");
    const hasFee = entries.some((e) => e.glCode === "4881" || e.glCode === "7113");
    expect(hasMargin && hasFee, "margin (4271) & fee (4881/7113) lines were silently omitted").toBe(true);
  });

  it("INV-GL-05: cash deposit debits till 1011 and credits customer 4211 with equal amounts", () => {
    const e = buildCashDepositEntries({
      creditAccountId: "B",
      creditAccountLabel: "B",
      currency: "VND",
      amountMinor: 5_000_000n,
      valueDate: VD,
      narrative: "QA",
    });
    expect(sumBy(e, "DEBIT", "VND")).toBe(sumBy(e, "CREDIT", "VND"));
  });
});

describe("Money helpers — no floating-point error (core-banking-rules §3)", () => {
  it("INV-MONEY-01: toMinorUnits(1.005, USD) must be 101 (half-up), not lose a cent to float error", () => {
    expect(toMinorUnits(1.005, "USD")).toBe(101n);
  });
  it("INV-MONEY-02: toMinorUnits(1234567.895, USD) must round half-up to 123456790", () => {
    expect(toMinorUnits(1234567.895, "USD")).toBe(123456790n);
  });
});

function baseTx(over: Partial<TransitionInput>): TransitionInput {
  return {
    currentStatus: "PENDING_L2",
    currentVersion: 1,
    creatorId: "teller",
    checkerId: null,
    amountVndEquivMinor: 1_000_000n,
    ksvLimitVndMinor: 500_000_000n,
    waiveCharges: false,
    actor: { id: "ksv", role: "KSV_L2" },
    action: "APPROVE",
    classroomMode: "training",
    ...over,
  };
}

describe("Approval engine — 3-tier & segregation of duties (SPEC06 §2)", () => {
  it("INV-APR-01: Teller can never approve", () => {
    const r = transitionTransaction(baseTx({ actor: { id: "teller", role: "TELLER_L1" } }));
    expect(r.ok).toBe(false);
  });

  it("INV-APR-02: over-limit KSV approval escalates to PENDING_L3 without posting GL (APR-001)", () => {
    const r = transitionTransaction(baseTx({ amountVndEquivMinor: 600_000_000n }));
    expect(r.ok && r.nextStatus === "PENDING_L3" && !r.shouldPostGl).toBe(true);
  });

  it("INV-APR-03: Director should not authorize a PENDING_L2 tx directly, skipping KSV (SPEC06 §2.1, APR-001)", () => {
    const r = transitionTransaction(
      baseTx({ actor: { id: "gd", role: "DIRECTOR_L3" }, currentStatus: "PENDING_L2" }),
    );
    expect(r.ok, "Director authorized PENDING_L2 directly — L2 step bypassed").toBe(false);
  });

  it("INV-APR-04: banking roles (KSV_L2 / DIRECTOR_L3) must never self-approve even in training mode, while Lecturer ADMIN is permitted (SPEC06 §2.3)", () => {
    const ksvSelf = transitionTransaction(
      baseTx({
        creatorId: "u-same",
        actor: { id: "u-same", role: "KSV_L2" },
        currentStatus: "PENDING_L2",
        classroomMode: "training",
      }),
    );
    expect(ksvSelf.ok, "KSV self-approved own transaction in training mode").toBe(false);

    const dirSelf = transitionTransaction(
      baseTx({
        creatorId: "u-same",
        actor: { id: "u-same", role: "DIRECTOR_L3" },
        currentStatus: "PENDING_L3",
        classroomMode: "training",
      }),
    );
    expect(dirSelf.ok, "Director self-approved own transaction in training mode").toBe(false);

    const adminTraining = transitionTransaction(
      baseTx({
        creatorId: "admin",
        actor: { id: "admin", role: "ADMIN" },
        currentStatus: "PENDING_L2",
        classroomMode: "training",
      }),
    );
    expect(adminTraining.ok, "Lecturer ADMIN should have full authority in training mode").toBe(true);
  });

  it("INV-APR-05: revert without reason/discrepancy is rejected (SPEC06 §2)", () => {
    const r = transitionTransaction(baseTx({ action: "REVERT" }));
    expect(r.ok).toBe(false);
  });

  it("INV-APR-06: REVERSE only allowed on AUTHORIZED by Director with reason", () => {
    expect(transitionTransaction(baseTx({ action: "REVERSE", currentStatus: "AUTHORIZED" })).ok).toBe(false);
    const ok = transitionTransaction(
      baseTx({
        action: "REVERSE",
        currentStatus: "AUTHORIZED",
        actor: { id: "gd", role: "DIRECTOR_L3" },
        comment: "Sai số tiền",
      }),
    );
    expect(ok.ok && ok.shouldReverseGl).toBe(true);
  });
});

describe("EOD engine (SPEC02 §4)", () => {
  const loan = (group: number, dueDate: string, status = "DUE") => ({
    id: "L1",
    contractRef: "LD.26001.00001",
    currency: "VND",
    outstandingMinor: 1_000_000_000n,
    accruedIntMinor: 0n,
    overduePrincipalMinor: 0n,
    penaltyIntMinor: 0n,
    interestRateBps: 1000,
    loanGroup: group,
    status: "ACTIVE",
    schedules: [
      {
        id: "S1",
        installmentNo: 1,
        dueDate,
        principalDueMinor: 100_000_000n,
        interestDueMinor: 0n,
        principalPaidMinor: 0n,
        interestPaidMinor: 0n,
        daysPastDue: 0,
        status,
      },
    ],
  });

  it("INV-EOD-01: EOD GL output is always balanced", () => {
    const r = runInstantEodEngine({
      classroomId: "C",
      fromDate: VD,
      toDate: "2027-02-10",
      accounts: [
        { id: "A", accountNo: "1", accountType: "SAVING", currency: "VND", ledgerBalanceMinor: 10n ** 12n, interestRateBps: 550, status: "ACTIVE" },
        { id: "B", accountNo: "2", accountType: "CASA", currency: "USD", ledgerBalanceMinor: 99_999n, interestRateBps: 10, status: "ACTIVE" },
      ],
      loans: [loan(1, "2026-12-15")],
      tradeDocs: [],
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(validateGlEntries(r.glEntries).valid).toBe(true);
  });

  it("INV-EOD-02: overdue penalty interest (150%) is accrued — and should be booked to GL (SPEC02 Task 3)", () => {
    const r = runInstantEodEngine({
      classroomId: "C",
      fromDate: VD,
      toDate: "2027-01-31",
      accounts: [],
      loans: [loan(1, "2026-12-01")],
      tradeDocs: [],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const penalty = BigInt(r.summary.loanPenaltyByCcy.VND ?? "0");
    expect(penalty > 0n).toBe(true);
    // Penalty is tracked on the loan but no GL line carries it (neither on- nor off-balance)
    const glHasPenalty = r.glEntries.some((e) => /PHAT|PENALTY/i.test(e.narrative));
    expect(glHasPenalty, `penalty ${penalty} VND computed but not booked to any GL account`).toBe(true);
  });

  it("INV-EOD-03: loan group must not be auto-upgraded (5 → 1) just because DPD resets (Circular 11/2021 / SPEC02 Task 4)", () => {
    const r = runInstantEodEngine({
      classroomId: "C",
      fromDate: VD,
      toDate: "2026-11-27",
      accounts: [],
      loans: [{ ...loan(5, "2027-06-01"), schedules: [] }],
      tradeDocs: [],
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.loanUpdates[0].loanGroup, "group 5 loan silently upgraded").toBeGreaterThanOrEqual(5);
  });
});

describe("SWIFT MT700 generator (SWIFT FIN MT700 field sequence)", () => {
  it("INV-SWIFT-01: block 4 fields must start with :27:, :40A:, :20:, :31C:, :40E:, :31D:", () => {
    const m = generateMt700({
      lcRef: "TF2633000001",
      issuingDate: "2026-11-26",
      expiryDate: "2027-02-26",
      expiryPlace: "VIETNAM",
      applicantName: "CTY A",
      applicantAddress: "HCM",
      beneficiaryName: "SUPPLIER B",
      advisingBankBic: "BKCHCNBJ",
      currency: "USD",
      amountMinor: 10_000_000n,
      tolerancePlusPct: 5,
      toleranceMinusPct: 5,
      availableBy: "PAYMENT",
      latestShipmentDate: "2027-01-31",
      goodsDescription: "STEEL",
    });
    const tags = m.rawText
      .split("\n")
      .filter((l) => /^:\w+:/.test(l))
      .map((l) => l.split(":")[1]);
    expect(tags.slice(0, 6)).toEqual(["27", "40A", "20", "31C", "40E", "31D"]);
  });
});
