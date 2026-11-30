/**
 * QA Layer 5 — Phase 4 Trade Finance (TTR MT103/MT199 & Import L/C Lifecycle) invariants.
 */
import { describe, expect, it } from "vitest";
import { validateTtrTransaction } from "@/engines/rules/ttr-engine";
import { generateMt103 } from "@/engines/swift/mt103-generator";
import {
  generateMt202,
  generateMt707,
  generateMt734,
  generateMt756,
} from "@/engines/swift/mt700-generator";
import {
  buildLcAmendEntries,
  buildLcSettlementEntries,
  buildTtrEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import {
  computeLcSettlementAmounts,
  computeSupplementalProvisionMinor,
  validateLcAmendUcp600,
  validateLcDocumentUcp600,
} from "@/engines/rules/ucp600-engine";

function extractBlock4Tags(rawText: string): string[] {
  return rawText
    .split("\n")
    .filter((l) => /^:\w+:/.test(l))
    .map((l) => l.split(":")[1]);
}

describe("TTR Engine & SWIFT MT103 invariants (SPEC 03)", () => {
  it("INV-TTR-01: Golden Case TTR-001 (OTC1 SHA USD 10,000) & TTR-002 (OTC2 BEN USD 50,000) produce balanced GL", () => {
    const sha = buildTtrEntries({
      ftRef: "FT-26330-00010",
      currency: "USD",
      amountMinor: 10_000_00n,
      debitAccountId: "CASA-USD",
      debitAccountLabel: "CASA USD",
      nostroAccountId: "NOSTRO-USD",
      nostroAccountLabel: "NOSTRO USD",
      chargeAccountId: "CASA-USD",
      chargeAccountLabel: "CASA USD",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionMinor: 20_00n,
      cableMinor: 5_00n,
      valueDate: "2026-11-26",
      narrative: "PAYMENT INV 01",
    });
    expect(validateGlEntries(sha).valid).toBe(true);

    const benVal = validateTtrTransaction({
      txType: "OTC2",
      customerType: "CORPORATE",
      debitCurrency: "USD",
      creditCurrency: "USD",
      amountMinor: 50_000_00n,
      chargeBearer: "BEN",
      beneficiaryAccount: "/US1234567890",
      beneficiaryName: "ACME INC",
      accountWithBankOption: "A",
      accountWithBankBic: "CHASUS33XXX",
      waiveCharges: false,
      commissionMinor: 50_00n,
      cableMinor: 5_00n,
    });
    expect(benVal.valid).toBe(true);
    expect(benVal.derived.senderCharges71FMinor).toBe(60_50n);
    expect(benVal.derived.interbankSettle32AMinor).toBe(49_939_50n);

    const benGl = buildTtrEntries({
      ftRef: "FT-26330-00011",
      currency: "USD",
      amountMinor: 50_000_00n,
      debitAccountId: "CASA-USD",
      debitAccountLabel: "CASA USD",
      nostroAccountId: "NOSTRO-USD",
      nostroAccountLabel: "NOSTRO USD",
      chargeAccountId: null,
      chargeAccountLabel: "",
      chargeBearer: "BEN",
      waiveCharges: false,
      commissionMinor: 50_00n,
      cableMinor: 5_00n,
      valueDate: "2026-11-26",
      narrative: "PAYMENT INV 02",
    });
    expect(validateGlEntries(benGl).valid).toBe(true);
  });

  it("INV-TTR-02: buildTtrEntries (SHA/OUR) must NOT silently drop fee GL lines when chargeAccountId is null (SPEC 03 §4.1)", () => {
    const entries = buildTtrEntries({
      ftRef: "FT-26330-00012",
      currency: "USD",
      amountMinor: 10_000_00n,
      debitAccountId: "CASA-USD",
      debitAccountLabel: "CASA USD",
      nostroAccountId: "NOSTRO-USD",
      nostroAccountLabel: "NOSTRO USD",
      chargeAccountId: null,
      chargeAccountLabel: "",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionMinor: 20_00n,
      cableMinor: 5_00n,
      valueDate: "2026-11-26",
      narrative: "TEST",
    });
    const hasFeeIncome = entries.some((e) => e.glCode === "7111");
    expect(hasFeeIncome, "TTR SHA fee lines (7111/7119/4531) were silently dropped when chargeAccountId=null").toBe(true);
  });

  it("INV-SWIFT-02: MT103 Block 4 tags must follow mandatory SWIFT FIN sequence (:20:, :23B:, :32A:, :33B:, :50K:, ..., :59:, :70:, :71A:, :71F:, :72:)", () => {
    const mt103 = generateMt103({
      ftRef: "FT-26330-00010",
      valueDate: "2026-11-26",
      currency: "USD",
      interbankSettle32AMinor: 49_939_50n,
      instructedAmount33BMinor: 50_000_00n,
      orderingAccountNo: "101-USD-20000012",
      orderingCustomerName: "MINH PHAT IMEX",
      orderingCustomerAddress: "HCMC VN",
      nostroBankBic: "CHASUS33XXX",
      accountWithBankOption: "A",
      accountWithBankBic: "CITIUS33XXX",
      beneficiaryAccount: "/US9988776655",
      beneficiaryName: "GLOBAL TECH CORP",
      remittanceInfo70: "INV 2026-88",
      chargeBearer71A: "BEN",
      senderCharges71FMinor: 60_50n,
      senderToReceiverInfo72: "/ACC/URGENT",
    });
    expect(extractBlock4Tags(mt103.rawText)).toEqual([
      "20",
      "23B",
      "32A",
      "33B",
      "50K",
      "53A",
      "57A",
      "59",
      "70",
      "71A",
      "71F",
      "72",
    ]);
  });
});

describe("Import L/C Lifecycle & SWIFT MT707/MT734/MT202/MT756 invariants (SPEC 05)", () => {
  it("INV-LC-01: Golden Case LC-002 supplemental provision & settlement math", () => {
    const prov = computeSupplementalProvisionMinor(20_000_00n, 10);
    expect(prov.supplementalProvisionMinor).toBe(18_000_00n);

    const set = computeLcSettlementAmounts({
      drawingAmountMinor: 20_000_00n,
      partyBFeeMinor: 50_00n,
      partyAFeeMinor: 0n,
      waiveCharges: false,
      remainingOffBalanceMinor: 120_000_00n,
      fullyUtilised: false,
    });
    expect(set.amountCreditedMinor).toBe(19_945_00n);
    expect(set.nextRemainingOffBalanceMinor).toBe(100_000_00n);
  });

  it("INV-LC-02: LC-003 document examination detects late shipment (44C) & overdrawing (39A)", () => {
    const doc = validateLcDocumentUcp600({
      lcAmountMinor: 100_000_00n,
      lcRemainingOffBalanceMinor: 105_000_00n,
      tolerancePlusPct: 5,
      latestShipmentDate: "2027-01-15",
      expiryDate: "2027-02-15",
      presentationDays: 21,
      partialShipments: "ALLOWED",
      existingDrawingsCount: 0,
      documentAmountMinor: 110_000_00n,
      shipmentDate: "2027-01-20",
      docsReceivedDate: "2027-01-25",
    });
    expect(doc.isClean).toBe(false);
    expect(doc.discrepancies.map((d) => d.code)).toContain("UCP600_EXCEEDS_39A");
    expect(doc.discrepancies.map((d) => d.code)).toContain("UCP600_LATE_SHIPMENT_44C");
  });

  it("INV-LC-03: buildLcAmendEntries must NOT silently drop amendment fee lines when chargeAccountId is null", () => {
    const check = validateLcAmendUcp600({
      oldOffBalanceMinor: 105_000_00n,
      newAmountMinor: 120_000_00n,
      tolerancePlusPct: 5,
      newLatestShipmentDate: "2027-02-01",
      newExpiryDate: "2027-03-01",
      amendFeeMinor: 50_00n,
      waiveCharges: false,
      amortCharges: true,
    });
    expect(check.valid).toBe(true);

    const gl = buildLcAmendEntries({
      amendRef: "TF-26330-00001.1",
      lcRef: "TF-26330-00001",
      currency: "USD",
      offBalanceDeltaMinor: check.offBalanceDeltaMinor,
      waiveCharges: false,
      amortCharges: true,
      chargeAccountId: null,
      chargeAccountLabel: "",
      amendFeeMinor: 50_00n,
      cableFeeMinor: 30_00n,
      valueDate: "2026-11-26",
    });
    expect(gl.some((e) => e.glCode === "4881"), "Amend fee (4881) silently dropped when chargeAccountId=null").toBe(true);
  });

  it("INV-LC-04: Party B charges >= drawing amount must produce an invalid/rejected settlement rather than unbalanced GL", () => {
    const calc = computeLcSettlementAmounts({
      drawingAmountMinor: 50_00n,
      partyBFeeMinor: 50_00n, // + 5 USD VAT = 55 USD > 50 USD drawing!
      partyAFeeMinor: 0n,
      waiveCharges: false,
      remainingOffBalanceMinor: 10_000_00n,
      fullyUtilised: false,
    });
    const gl = buildLcSettlementEntries({
      settlementRef: "TF-1-S01",
      lcRef: "TF-1",
      currency: "USD",
      drawingAmountMinor: calc.drawingAmountMinor,
      amountCreditedMinor: calc.amountCreditedMinor,
      partyBFeeMinor: calc.partyBFeeMinor,
      partyBVatMinor: calc.partyBVatMinor,
      partyAFeeMinor: 0n,
      partyAVatMinor: 0n,
      offBalanceReleaseMinor: calc.offBalanceReleaseMinor,
      tfDepositAccountId: "TFD",
      tfDepositAccountLabel: "TFD",
      nostroAccountId: "NOSTRO",
      nostroAccountLabel: "NOSTRO",
      partyAChargeAccountId: null,
      partyAChargeAccountLabel: "",
      valueDate: "2026-11-26",
      drawType: "SP",
    });
    expect(validateGlEntries(gl).valid).toBe(false);
  });

  it("INV-SWIFT-03: MT707, MT734, MT202, and MT756 Block 4 tags follow mandatory SWIFT FIN order", () => {
    const mt707 = generateMt707({
      lcRef: "TF-26330-00001",
      amendmentNo: 1,
      amendDate: "2026-12-01",
      advisingBankBic: "BKCHCNBJ45A",
      beneficiaryName: "SUPPLIER",
      currency: "USD",
      amountDeltaMinor: 10_000_00n,
      newAmountMinor: 130_000_00n,
      newExpiryDate: "2027-03-15",
      newLatestShipmentDate: "2027-02-15",
      narrative79: "EXTEND SHIPMENT",
    });
    expect(extractBlock4Tags(mt707.rawText)).toEqual([
      "20",
      "21",
      "26E",
      "30",
      "59",
      "31E",
      "32B",
      "34B",
      "44C",
      "79",
    ]);

    const mt734 = generateMt734({
      docRef: "TF-26330-00001-01",
      presentorBankBic: "BKCHCNBJ45A",
      presentorRef: "EXP-99",
      utilizationDate: "2027-01-20",
      currency: "USD",
      documentAmountMinor: 20_000_00n,
      discrepancyFeeMinor: 50_00n,
      disposalOfDocs: "HOLD",
      discrepancies: ["LATE SHIPMENT"],
    });
    expect(extractBlock4Tags(mt734.rawText)).toEqual(["20", "21", "32A", "73", "77J", "77B"]);

    const mt202 = generateMt202({
      settlementRef: "TF-26330-00001-S01",
      relatedRef: "EXP-99",
      nostroBankBic: "CHASUS33XXX",
      beneficiaryBankBic: "BKCHCNBJ45A",
      valueDate: "2027-01-20",
      currency: "USD",
      amountCreditedMinor: 19_945_00n,
      senderToReceiverInfo: "/REC/SETTLEMENT",
    });
    expect(extractBlock4Tags(mt202.rawText)).toEqual(["20", "21", "32A", "58A", "72"]);

    const mt756 = generateMt756({
      settlementRef: "TF-26330-00001-S01",
      presentorBankBic: "BKCHCNBJ45A",
      presentorRef: "EXP-99",
      valueDate: "2027-01-20",
      currency: "USD",
      drawingAmountMinor: 20_000_00n,
      amountCreditedMinor: 19_945_00n,
      nostroBankBic: "CHASUS33XXX",
      senderToReceiverInfo: "/ACC/NET",
    });
    expect(extractBlock4Tags(mt756.rawText)).toEqual(["20", "21", "32B", "33A", "53A", "72"]);
  });
});
