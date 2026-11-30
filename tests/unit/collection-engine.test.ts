import { describe, expect, it } from "vitest";
import {
  computeCollectionPayment,
  computeSpotFx,
  validateCollectionAccept,
  validateCollectionAmend,
  validateCollectionRegister,
} from "@/engines/rules/collection-engine";
import {
  buildCollectionFeeEntries,
  buildCollectionOffBalanceEntries,
  buildCollectionPaymentEntries,
  buildSpotFxEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import {
  generateMt400,
  generateMt410,
  generateMt412,
  generateMt499,
} from "@/engines/swift/mt400-generator";
import { runInstantEodEngine } from "@/engines/eod/eod-engine";

function extractBlock4Tags(rawText: string): string[] {
  return rawText
    .split("\n")
    .filter((l) => /^:\w+:/.test(l))
    .map((l) => l.split(":")[1]);
}

describe("SPEC 04 — Inward Documentary Collection & Spot FX Engine", () => {
  it("COL-001: Register DP USD 20,000 (+MT410) → Amend +10k → Amend -15k leaves USD 15,000 OB; blocks Drawer CIF, Amort=YES, and DP↔DA switch", () => {
    // Reject Drawer Cus No (#4.1) and Amort=YES
    const badReg = validateCollectionRegister({
      collectionType: "DP",
      remittingType: "A",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankName: "BANK OF CHINA",
      remittingBankRef: "BOC-001",
      drawerCustomerNo: "2000001", // forbidden!
      drawerName: "SHANGHAI CO",
      drawerAddress: "SHANGHAI CHINA",
      currency: "USD",
      amountMinor: 20_000_00n,
      docsReceivedDate: "2026-11-26",
      maturityDate: "2026-11-26",
      tenor: "AT SIGHT",
      invoiceNo: "INV-01",
      waiveCharges: false,
      amortCharges: true, // forbidden!
      adviseFeeMinor: 25_00n,
      cableFeeMinor: 10_00n,
    });
    expect(badReg.valid).toBe(false);
    expect(badReg.violations.map((v) => v.code)).toContain("SPEC04_DRAWER_CIF_FORBIDDEN");
    expect(badReg.violations.map((v) => v.code)).toContain("SPEC04_AMORT_NOT_ALLOWED");

    // Valid COL-REG
    const goodReg = validateCollectionRegister({
      collectionType: "DP",
      remittingType: "A",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankName: "BANK OF CHINA",
      remittingBankRef: "BOC-001",
      drawerCustomerNo: "",
      drawerName: "SHANGHAI CO",
      drawerAddress: "88 PUDONG RD, SHANGHAI, CHINA",
      currency: "USD",
      amountMinor: 20_000_00n,
      docsReceivedDate: "2026-11-26",
      maturityDate: "2026-11-26",
      tenor: "AT SIGHT",
      invoiceNo: "INV-01",
      waiveCharges: false,
      amortCharges: false,
      adviseFeeMinor: 25_00n,
      cableFeeMinor: 10_00n,
    });
    expect(goodReg.valid).toBe(true);
    expect(goodReg.derived.tracerDate).toBe("2026-12-26");
    expect(goodReg.derived.totalFeeWithVatMinor).toBe(38_50n);

    // Off-balance +20k -> +10k -> -15k => net 15k
    const obAdd = buildCollectionOffBalanceEntries({
      colRef: "TF-26330-00001",
      direction: "ADD",
      currency: "USD",
      amountMinor: 20_000_00n,
      valueDate: "2026-11-26",
      narrative: "COL-REG DP",
    });
    expect(validateGlEntries(obAdd).valid).toBe(true);

    const amdUp = validateCollectionAmend({
      originalType: "DP",
      requestedType: "DP",
      oldOutstandingMinor: 20_000_00n,
      newAmountMinor: 30_000_00n,
      waiveCharges: false,
      amortCharges: false,
      amendFeeMinor: 20_00n,
      cableFeeMinor: 10_00n,
    });
    expect(amdUp.valid).toBe(true);
    expect(amdUp.offBalanceDeltaMinor).toBe(10_000_00n);

    const amdDown = validateCollectionAmend({
      originalType: "DP",
      requestedType: "DP",
      oldOutstandingMinor: 30_000_00n,
      newAmountMinor: 15_000_00n,
      waiveCharges: false,
      amortCharges: false,
      amendFeeMinor: 20_00n,
      cableFeeMinor: 10_00n,
    });
    expect(amdDown.valid).toBe(true);
    expect(amdDown.offBalanceDeltaMinor).toBe(-15_000_00n);

    // Forbid DP <-> DA switch
    const badSwitch = validateCollectionAmend({
      originalType: "DP",
      requestedType: "DA",
      oldOutstandingMinor: 15_000_00n,
      newAmountMinor: 15_000_00n,
      waiveCharges: false,
      amortCharges: false,
      amendFeeMinor: 0n,
      cableFeeMinor: 0n,
    });
    expect(badSwitch.valid).toBe(false);
    expect(badSwitch.violations[0]?.code).toBe("SPEC04_DP_DA_SWITCH_FORBIDDEN");
  });

  it("COL-002: Spot FX USD 20,000 @ 22,800 = VND 456,000,000 (GL 4711 balanced) + COL-PAY (Party B USD 30+10 + 10% VAT = 44 → Proceeds 19,956, OB released to 0)", () => {
    const fx = computeSpotFx({
      buyCurrency: "VND",
      sellCurrency: "USD",
      sellAmountMinor: 20_000_00n,
      rateVndPerUnit: 22_800n,
    });
    expect(fx.valid).toBe(true);
    expect(fx.buyAmountVndMinor).toBe(456_000_000n);

    const fxGl = buildSpotFxEntries({
      fxRef: "FX-26330-00001",
      buyCurrency: "VND",
      sellCurrency: "USD",
      buyAmountVndMinor: fx.buyAmountVndMinor,
      sellAmountMinor: fx.sellAmountMinor,
      debitVndAccountId: "CASA-VND",
      debitVndAccountLabel: "CASA VND",
      creditFcyAccountId: "TF-DEP-USD",
      creditFcyAccountLabel: "TF DEP USD",
      creditFcyGlCode: "4271",
      valueDate: "2026-11-26",
      narrative: "NH BAN USD20000*22800",
    });
    expect(validateGlEntries(fxGl).valid).toBe(true);

    const pay = computeCollectionPayment({
      drawingAmountMinor: 20_000_00n,
      remainingOffBalanceMinor: 20_000_00n,
      waiveCharges: false,
      amortCharges: false,
      partyBPaymentFeeMinor: 30_00n,
      partyBCableFeeMinor: 10_00n,
      partyAFeeMinor: 0n,
      createMt103: false,
      drawerName: "SHANGHAI CO",
      drawerAddress: "88 PUDONG RD, SHANGHAI, CHINA",
      beneficiaryBankBic: "BKCHCNBJ45A",
    });
    expect(pay.valid).toBe(true);
    expect(pay.derived.partyBVatMinor).toBe(4_00n);
    expect(pay.derived.partyBTotalMinor).toBe(44_00n);
    expect(pay.derived.proceedsRemitted33AMinor).toBe(19_956_00n);
    expect(pay.derived.nextRemainingOffBalanceMinor).toBe(0n);

    const payGl = buildCollectionPaymentEntries({
      paymentRef: "TF-26330-00001-P1",
      colRef: "TF-26330-00001",
      currency: "USD",
      drawingAmountMinor: pay.derived.drawingAmountMinor,
      proceedsRemitted33AMinor: pay.derived.proceedsRemitted33AMinor,
      partyBPaymentFeeMinor: pay.derived.partyBPaymentFeeMinor,
      partyBCableFeeMinor: pay.derived.partyBCableFeeMinor,
      partyBVatMinor: pay.derived.partyBVatMinor,
      partyAFeeMinor: 0n,
      partyAVatMinor: 0n,
      offBalanceReleaseMinor: pay.derived.offBalanceReleaseMinor,
      debitAccountId: "TF-DEP-USD",
      debitAccountLabel: "TF DEP USD",
      debitGlCode: "4271",
      nostroAccountId: "NOSTRO-USD",
      nostroAccountLabel: "NOSTRO USD",
      partyAChargeAccountId: null,
      partyAChargeAccountLabel: "",
      valueDate: "2026-11-26",
    });
    expect(validateGlEntries(payGl).valid).toBe(true);
  });

  it("COL-003: D/A Acceptance (MT412) rejects DP, and Instant EOD triggers Maturity & Tracer alerts on due date", () => {
    const dpAccept = validateCollectionAccept({
      collectionType: "DP",
      valueDate: "2026-11-26",
      maturityDate: "2027-01-25",
      waiveCharges: false,
      amortCharges: false,
      acceptFeeMinor: 20_00n,
      cableFeeMinor: 10_00n,
    });
    expect(dpAccept.valid).toBe(false);
    expect(dpAccept.violations[0]?.code).toBe("SPEC04_ACCEPT_DA_ONLY");

    const daAccept = validateCollectionAccept({
      collectionType: "DA",
      valueDate: "2026-11-26",
      maturityDate: "2027-01-25",
      waiveCharges: false,
      amortCharges: false,
      acceptFeeMinor: 20_00n,
      cableFeeMinor: 10_00n,
    });
    expect(daAccept.valid).toBe(true);

    const eod = runInstantEodEngine({
      classroomId: "cls-1",
      fromDate: "2026-11-26",
      toDate: "2027-01-25",
      accounts: [],
      loans: [],
      tradeDocs: [
        {
          id: "col-1",
          docRef: "TF-26330-00002",
          docCategory: "COLLECTION_DA",
          currency: "USD",
          outstandingMinor: 25_000_00n,
          expiryDate: null,
          contingentExpiryDate: null,
          maturityDate: "2027-01-25",
          status: "ACTIVE",
          dataJson: JSON.stringify({
            accepted: true,
            acceptedAt: "2026-11-26",
            tracerDate: "2026-12-26",
          }),
        },
      ],
    });
    expect(eod.ok).toBe(true);
    if (eod.ok) {
      expect(eod.summary.collectionsMaturedAlertsCount).toBe(1);
      expect(eod.summary.collectionsTracerAlertsCount).toBe(1);
      expect(eod.summary.alerts.some((a) => a.includes("TF-26330-00002") && a.includes("ĐẾN HẠN"))).toBe(true);
    }
  });

  it("COL-004 & SWIFT FIN Tag Order: Cancel fee GL balanced, MT410/MT412/MT400/MT499 Block 4 tags strictly ordered", () => {
    const cancelGl = [
      ...buildCollectionOffBalanceEntries({
        colRef: "TF-26330-00003",
        direction: "RELEASE",
        currency: "USD",
        amountMinor: 12_000_00n,
        valueDate: "2026-11-26",
        narrative: "CANCEL DP",
      }),
      ...buildCollectionFeeEntries({
        ref: "TF-26330-00003-CAN",
        currency: "USD",
        waiveCharges: false,
        chargeAccountId: "CASA-USD",
        chargeAccountLabel: "CASA USD",
        serviceFeeMinor: 25_00n,
        cableFeeMinor: 10_00n,
        valueDate: "2026-11-26",
        feeLabel: "IC.CANCEL",
      }),
    ];
    expect(validateGlEntries(cancelGl).valid).toBe(true);

    const mt410 = generateMt410({
      colRef: "TF-26330-00001",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankRef: "BOC-01",
      valueDate: "2026-11-26",
      currency: "USD",
      amountMinor: 20_000_00n,
      senderToReceiverInfo72: "/ACC/OK",
    });
    expect(extractBlock4Tags(mt410.rawText)).toEqual(["20", "21", "32A", "72"]);

    const mt412 = generateMt412({
      colRef: "TF-26330-00002",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankRef: "BOC-02",
      maturityDate: "2027-01-25",
      currency: "USD",
      amountMinor: 25_000_00n,
      senderToReceiverInfo72: "/ACC/ACCEPTED",
    });
    expect(extractBlock4Tags(mt412.rawText)).toEqual(["20", "21", "32A", "72"]);

    const mt400 = generateMt400({
      paymentRef: "TF-26330-00001-P1",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankRef: "BOC-01",
      valueDate: "2026-11-26",
      currency: "USD",
      amountCollected32AMinor: 20_000_00n,
      proceedsRemitted33AMinor: 19_956_00n,
      nostroBankBic: "CHASUS33XXX",
      accountWithBankBic: "BKCHCNBJ45A",
      partyBChargesDetail71B: "/COMM/USD30 /CABLE/USD10 /VAT/10PCT",
      senderToReceiverInfo72: "/ACC/PAID",
    });
    expect(extractBlock4Tags(mt400.rawText)).toEqual([
      "20",
      "21",
      "32A",
      "33A",
      "53A",
      "54A",
      "71B",
      "72",
    ]);

    const mt499 = generateMt499({
      fmRef: "FM-26330-00001",
      mtType: "MT499",
      receiverBic: "BKCHCNBJ45A",
      relatedRef: "TF-26330-00001",
      narrative79: "PLEASE CONFIRM",
    });
    expect(extractBlock4Tags(mt499.rawText)).toEqual(["20", "21", "79"]);
  });
});
