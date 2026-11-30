import { describe, expect, it } from "vitest";
import {
  addBankingDaysIso,
  computeContingentExpiryDate,
  computeDefaultLcCharges,
  computeLcSettlementAmounts,
  computeSupplementalProvisionMinor,
  validateImportLcUcp600,
  validateLcAmendUcp600,
  validateLcDocumentUcp600,
} from "@/engines/rules/ucp600-engine";
import {
  generateMt202,
  generateMt707,
  generateMt734,
  generateMt756,
} from "@/engines/swift/mt700-generator";
import { buildLcAmendEntries, buildLcSettlementEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor } from "@/lib/money";

describe("UCP 600 & SPEC 05 Import L/C Rule Engine", () => {
  it("passes LC-001 Golden Case (ILCP USD 120,000, +5/-5%, 90d, Prov 10%, MT740=YES, Amort=YES)", () => {
    const amountMinor = 120_000_00n;
    const { openChargeMinor, cableChargeMinor } = computeDefaultLcCharges(amountMinor, "USD");

    const res = validateImportLcUcp600({
      lcType: "ILCP",
      currency: "USD",
      amountMinor,
      tolerancePlusPct: 5,
      toleranceMinusPct: 5,
      issuingDate: "2026-11-26",
      latestShipmentDate: "2027-01-25",
      expiryDate: "2027-02-24", // +90 days
      expiryPlace: "CHINA",
      advisingBankBic: "BKCHCNBJ45A",
      availableBy: "PAYMENT",
      provPercent: 10,
      generateMt740: true,
      reimbursingBankOption: "A",
      reimbursingBankBic: "CHASUS33XXX",
      reimbursingBankName: "JPMORGAN CHASE",
      waiveCharges: false,
      amortCharges: true,
      openChargeMinor,
      cableChargeMinor,
    });

    expect(res.valid).toBe(true);
    expect(res.violations).toHaveLength(0);
    expect(res.derived.validityDays).toBe(90);
    expect(res.derived.contingentExpiryDate).toBe(computeContingentExpiryDate("2027-02-24"));
    expect(res.derived.contingentExpiryDate).toBe("2027-03-11");
    expect(res.derived.requiresAmortization).toBe(true);
    expect(res.derived.marginAmountMinor).toBe(12_000_00n);
    expect(res.derived.loanPrincipalMinor).toBe(108_000_00n);
    expect(res.derived.offBalanceCommitmentMinor).toBe(126_000_00n);

    // Verify L3 Escalation triggers for both amount and LC credit risk
    const amountVnd = convertToVndMinor(amountMinor, "USD", 25400n);
    const loanPrincipalVnd = convertToVndMinor(res.derived.loanPrincipalMinor, "USD", 25400n);
    const esc = evaluateEscalation({
      amountVndEquivMinor: amountVnd,
      ksvLimitVndMinor: 500_000_000n,
      waiveCharges: false,
      provPercent: 10,
      lcLoanPrincipalVndMinor: loanPrincipalVnd,
    });
    expect(esc.requiresDirector).toBe(true);
    expect(esc.reasons.some((r) => r.includes("LC_CREDIT_RISK"))).toBe(true);
  });

  it("blocks CRITICAL violation when 44C Latest Shipment Date > 31D Expiry Date", () => {
    const res = validateImportLcUcp600({
      lcType: "ILCP",
      currency: "USD",
      amountMinor: 50_000_00n,
      tolerancePlusPct: 0,
      toleranceMinusPct: 0,
      issuingDate: "2026-11-26",
      latestShipmentDate: "2027-01-10",
      expiryDate: "2027-01-05",
      expiryPlace: "JAPAN",
      advisingBankBic: "BOTKJPJTXXX",
      availableBy: "PAYMENT",
      provPercent: 100,
      generateMt740: false,
      waiveCharges: false,
      amortCharges: true,
      openChargeMinor: 75_00n,
      cableChargeMinor: 30_00n,
    });

    expect(res.valid).toBe(false);
    expect(res.violations.some((v) => v.code === "UCP600_44C_AFTER_31D")).toBe(true);
  });

  it("blocks CRITICAL violation when validity > 30 days and Amort Charges is NO", () => {
    const res = validateImportLcUcp600({
      lcType: "ILCP",
      currency: "USD",
      amountMinor: 50_000_00n,
      tolerancePlusPct: 0,
      toleranceMinusPct: 0,
      issuingDate: "2026-11-26",
      latestShipmentDate: "2027-01-01",
      expiryDate: "2027-01-25", // 60 days > 30
      expiryPlace: "USA",
      advisingBankBic: "CHASUS33XXX",
      availableBy: "PAYMENT",
      provPercent: 100,
      generateMt740: false,
      waiveCharges: false,
      amortCharges: false,
      openChargeMinor: 75_00n,
      cableChargeMinor: 30_00n,
    });

    expect(res.valid).toBe(false);
    expect(res.violations.some((v) => v.code === "SPEC05_AMORT_REQUIRED")).toBe(true);
  });

  it("blocks CRITICAL violation when L/C Type mismatches :41D: Available By or MT740 lacks BIC", () => {
    const res = validateImportLcUcp600({
      lcType: "ILCA", // expects ACCEPTANCE
      currency: "USD",
      amountMinor: 20_000_00n,
      tolerancePlusPct: 0,
      toleranceMinusPct: 0,
      issuingDate: "2026-11-26",
      latestShipmentDate: "2026-12-05",
      expiryDate: "2026-12-20", // <= 30d so amort optional, < 21d gap -> WARNING
      expiryPlace: "SINGAPORE",
      advisingBankBic: "DBSSSGSGXXX",
      availableBy: "PAYMENT", // mismatch!
      provPercent: 100,
      generateMt740: true,
      reimbursingBankOption: "A",
      reimbursingBankBic: "BAD", // invalid BIC!
      waiveCharges: false,
      amortCharges: false,
      openChargeMinor: 50_00n,
      cableChargeMinor: 30_00n,
    });

    expect(res.valid).toBe(false);
    expect(res.violations.some((v) => v.code === "UCP600_LC_TYPE_41D_MISMATCH")).toBe(true);
    expect(res.violations.some((v) => v.code === "MT740_INVALID_REIMBURSING_BIC")).toBe(true);
    expect(res.violations.some((v) => v.code === "UCP600_ART14C_SHORT_PERIOD")).toBe(true);
  });

  it("passes LC-002 Golden Case (Supplemental Provision 18,000 + Sight Settlement Net 19,945 + OB release 20,000)", () => {
    const drawing = 20_000_00n;
    const prv = computeSupplementalProvisionMinor(drawing, 10);
    expect(prv.allocatedInitialMarginMinor).toBe(2_000_00n);
    expect(prv.supplementalProvisionMinor).toBe(18_000_00n);

    const calc = computeLcSettlementAmounts({
      drawingAmountMinor: drawing,
      partyBFeeMinor: 50_00n,
      partyAFeeMinor: 0n,
      waiveCharges: false,
      remainingOffBalanceMinor: 120_000_00n,
      fullyUtilised: false,
    });
    expect(calc.partyBVatMinor).toBe(5_00n);
    expect(calc.amountCreditedMinor).toBe(19_945_00n);
    expect(calc.offBalanceReleaseMinor).toBe(20_000_00n);
    expect(calc.nextRemainingOffBalanceMinor).toBe(100_000_00n);

    const mt202 = generateMt202({
      settlementRef: "TF-26330-00001-S01",
      relatedRef: "EXP-01",
      nostroBankBic: "CHASUS33XXX",
      beneficiaryBankBic: "BKCHCNBJ45A",
      valueDate: "2026-12-10",
      currency: "USD",
      amountCreditedMinor: calc.amountCreditedMinor,
    });
    const mt756 = generateMt756({
      settlementRef: "TF-26330-00001-S01",
      presentorBankBic: "BKCHCNBJ45A",
      presentorRef: "EXP-01",
      valueDate: "2026-12-10",
      currency: "USD",
      drawingAmountMinor: drawing,
      amountCreditedMinor: calc.amountCreditedMinor,
      nostroBankBic: "CHASUS33XXX",
    });
    expect(mt202.rawText).toContain(":32A:261210USD19945,00");
    expect(mt756.rawText).toContain(":33A:261210USD19945,00");

    const gl = buildLcSettlementEntries({
      settlementRef: "TF-26330-00001-S01",
      lcRef: "TF-26330-00001",
      currency: "USD",
      drawingAmountMinor: drawing,
      amountCreditedMinor: calc.amountCreditedMinor,
      partyBFeeMinor: calc.partyBFeeMinor,
      partyBVatMinor: calc.partyBVatMinor,
      partyAFeeMinor: 0n,
      partyAVatMinor: 0n,
      offBalanceReleaseMinor: calc.offBalanceReleaseMinor,
      tfDepositAccountId: "tf-1",
      tfDepositAccountLabel: "205-USD-20000013",
      nostroAccountId: "nostro-1",
      nostroAccountLabel: "901-USD-CHASUS33",
      partyAChargeAccountId: null,
      partyAChargeAccountLabel: "",
      valueDate: "2026-12-10",
      drawType: "SP",
    });
    expect(validateGlEntries(gl).valid).toBe(true);
  });

  it("passes LC-003 Golden Case (Late shipment > 44C & Exceeds 39A -> Auto detects 2 discrepancies + MT734)", () => {
    // 2026-11-26 is Thursday; +5 banking days -> 2026-12-03 (skips Sat/Sun)
    expect(addBankingDaysIso("2026-11-26", 5)).toBe("2026-12-03");

    const docRes = validateLcDocumentUcp600({
      lcAmountMinor: 120_000_00n,
      lcRemainingOffBalanceMinor: 106_000_00n,
      tolerancePlusPct: 5,
      latestShipmentDate: "2027-01-25",
      expiryDate: "2027-02-24",
      presentationDays: 21,
      partialShipments: "ALLOWED",
      existingDrawingsCount: 1,
      documentAmountMinor: 110_000_00n, // exceeds remaining 106k
      shipmentDate: "2027-01-30", // late after 44C (2027-01-25)
      docsReceivedDate: "2027-02-05",
    });

    expect(docRes.isClean).toBe(false);
    expect(docRes.discrepancies.some((d) => d.code === "UCP600_EXCEEDS_39A")).toBe(true);
    expect(docRes.discrepancies.some((d) => d.code === "UCP600_LATE_SHIPMENT_44C")).toBe(true);

    const mt734 = generateMt734({
      docRef: "TF-26330-00001-02",
      presentorBankBic: "BKCHCNBJ45A",
      presentorRef: "EXP-02",
      utilizationDate: "2027-02-05",
      currency: "USD",
      documentAmountMinor: 110_000_00n,
      discrepancyFeeMinor: 50_00n,
      disposalOfDocs: "HOLD",
      discrepancies: docRes.discrepancies.map((d) => d.messageEn),
    });
    expect(mt734.rawText).toContain(":77J:");
    expect(mt734.rawText).toContain(":77B:HOLD");
  });

  it("enforces Amort Charges = YES on L/C amount increase amendment (MT707)", () => {
    const bad = validateLcAmendUcp600({
      oldOffBalanceMinor: 126_000_00n,
      newAmountMinor: 150_000_00n,
      tolerancePlusPct: 5,
      newLatestShipmentDate: "2027-02-01",
      newExpiryDate: "2027-03-01",
      amendFeeMinor: 50_00n,
      waiveCharges: false,
      amortCharges: false,
    });
    expect(bad.valid).toBe(false);
    expect(bad.violations.some((v) => v.code === "SPEC05_AMEND_AMORT_REQUIRED")).toBe(true);

    const good = validateLcAmendUcp600({
      oldOffBalanceMinor: 126_000_00n,
      newAmountMinor: 150_000_00n,
      tolerancePlusPct: 5,
      newLatestShipmentDate: "2027-02-01",
      newExpiryDate: "2027-03-01",
      amendFeeMinor: 50_00n,
      waiveCharges: false,
      amortCharges: true,
    });
    expect(good.valid).toBe(true);
    expect(good.offBalanceDeltaMinor).toBe(31_500_00n); // 157,500 - 126,000

    const mt707 = generateMt707({
      lcRef: "TF-26330-00001",
      amendmentNo: 1,
      amendDate: "2026-12-01",
      advisingBankBic: "BKCHCNBJ45A",
      beneficiaryName: "SHENZHEN TECH",
      currency: "USD",
      amountDeltaMinor: 30_000_00n,
      newAmountMinor: 150_000_00n,
      newExpiryDate: "2027-03-01",
      newLatestShipmentDate: "2027-02-01",
    });
    expect(mt707.rawText).toContain(":26E:1");
    expect(mt707.rawText).toContain(":32B:USD30000,00");

    const gl = buildLcAmendEntries({
      amendRef: "TF-26330-00001.1",
      lcRef: "TF-26330-00001",
      currency: "USD",
      offBalanceDeltaMinor: good.offBalanceDeltaMinor,
      waiveCharges: false,
      amortCharges: true,
      chargeAccountId: "casa-1",
      chargeAccountLabel: "101-USD-20000012",
      amendFeeMinor: 50_00n,
      cableFeeMinor: 20_00n,
      valueDate: "2026-12-01",
    });
    expect(validateGlEntries(gl).valid).toBe(true);
  });
});
