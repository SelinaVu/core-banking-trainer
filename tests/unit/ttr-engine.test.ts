import { describe, expect, it } from "vitest";
import { validateTtrTransaction } from "@/engines/rules/ttr-engine";
import { generateMt103, generateMt199 } from "@/engines/swift/mt103-generator";
import { buildTtrEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor } from "@/lib/money";

describe("TTR Overseas Funds Transfer Engine (SPEC 03 — TTR-001..004)", () => {
  it("validates TTR-001 (OTC1 USD 10,000 SHA, TTCHRGADV 20 + TTCABLE 5 + VAT 2.50)", () => {
    const amountMinor = 10_000_00n;
    const res = validateTtrTransaction({
      txType: "OTC1",
      customerType: "CORPORATE",
      debitCurrency: "USD",
      creditCurrency: "USD",
      amountMinor,
      chargeBearer: "SHA",
      beneficiaryAccount: "/US89CITIUS33001928374",
      beneficiaryName: "GLOBAL SEMICONDUCTOR INC.",
      accountWithBankOption: "A",
      accountWithBankBic: "CITIUS33XXX",
      senderToReceiverInfo: "/ACC/URGENT",
      waiveCharges: false,
      commissionMinor: 20_00n,
      cableMinor: 5_00n,
    });

    expect(res.valid).toBe(true);
    expect(res.derived.commissionCode).toBe("TTCHRGADV");
    expect(res.derived.vatMinor).toBe(2_50n);
    expect(res.derived.totalFeeWithVatMinor).toBe(27_50n);
    expect(res.derived.instructedAmount33BMinor).toBe(10_000_00n);
    expect(res.derived.interbankSettle32AMinor).toBe(10_000_00n);
    expect(res.derived.senderCharges71FMinor).toBe(0n);

    // Within KSV L2 limit (10,000 * 25,400 = 254M <= 500M VND)
    const vndEquiv = convertToVndMinor(amountMinor, "USD", 25400n);
    const esc = evaluateEscalation({
      amountVndEquivMinor: vndEquiv,
      ksvLimitVndMinor: 500_000_000n,
      waiveCharges: false,
    });
    expect(esc.requiresDirector).toBe(false);

    const entries = buildTtrEntries({
      ftRef: "FT-26330-00001",
      currency: "USD",
      amountMinor,
      debitAccountId: "casa-1",
      debitAccountLabel: "101-USD-20000012",
      nostroAccountId: "nostro-1",
      nostroAccountLabel: "901-USD-CHASUS33",
      chargeAccountId: "casa-1",
      chargeAccountLabel: "101-USD-20000012",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionMinor: 20_00n,
      cableMinor: 5_00n,
      valueDate: "2026-11-26",
      narrative: "TTR-001",
    });
    const glCheck = validateGlEntries(entries);
    expect(glCheck.valid).toBe(true);
    expect(glCheck.summaries[0].totalDebitMinor).toBe(10_027_50n);
  });

  it("validates TTR-002 (OTC2 USD 50,000 BEN -> L3 Escalation, 71F = 60.50, 32A = 49,939.50)", () => {
    const amountMinor = 50_000_00n;
    const res = validateTtrTransaction({
      txType: "OTC2",
      customerType: "CORPORATE",
      debitCurrency: "USD",
      creditCurrency: "USD",
      amountMinor,
      chargeBearer: "BEN",
      beneficiaryAccount: "/GB29NWBK60161331926819",
      beneficiaryName: "LONDON INDUSTRIAL LTD",
      accountWithBankOption: "A",
      accountWithBankBic: "NWBKGB2LXXX",
      waiveCharges: false,
      commissionMinor: 50_00n,
      cableMinor: 5_00n,
    });

    expect(res.valid).toBe(true);
    expect(res.derived.commissionCode).toBe("TTCHRGREC");
    expect(res.derived.vatMinor).toBe(5_50n);
    expect(res.derived.senderCharges71FMinor).toBe(60_50n);
    expect(res.derived.interbankSettle32AMinor).toBe(49_939_50n);

    const vndEquiv = convertToVndMinor(amountMinor, "USD", 25400n);
    expect(
      evaluateEscalation({
        amountVndEquivMinor: vndEquiv,
        ksvLimitVndMinor: 500_000_000n,
        waiveCharges: false,
      }).requiresDirector,
    ).toBe(true);

    const mt103 = generateMt103({
      ftRef: "FT-26330-00002",
      valueDate: "2026-11-26",
      currency: "USD",
      interbankSettle32AMinor: res.derived.interbankSettle32AMinor,
      instructedAmount33BMinor: res.derived.instructedAmount33BMinor,
      orderingAccountNo: "101-USD-20000012",
      orderingCustomerName: "MINH PHAT IMEX",
      orderingCustomerAddress: "HCMC, VIETNAM",
      nostroBankBic: "CHASUS33XXX",
      accountWithBankOption: "A",
      accountWithBankBic: "NWBKGB2LXXX",
      beneficiaryAccount: "/GB29NWBK60161331926819",
      beneficiaryName: "LONDON INDUSTRIAL LTD",
      remittanceInfo70: "INV 2026-02",
      chargeBearer71A: "BEN",
      senderCharges71FMinor: res.derived.senderCharges71FMinor,
    });
    expect(mt103.rawText).toContain(":32A:261126USD49939,50");
    expect(mt103.rawText).toContain(":33B:USD50000,00");
    expect(mt103.rawText).toContain(":71F:USD60,50");

    const entries = buildTtrEntries({
      ftRef: "FT-26330-00002",
      currency: "USD",
      amountMinor,
      debitAccountId: "casa-1",
      debitAccountLabel: "101-USD-20000012",
      nostroAccountId: "nostro-1",
      nostroAccountLabel: "901-USD-CHASUS33",
      chargeAccountId: "casa-1",
      chargeAccountLabel: "101-USD-20000012",
      chargeBearer: "BEN",
      waiveCharges: false,
      commissionMinor: 50_00n,
      cableMinor: 5_00n,
      valueDate: "2026-11-26",
      narrative: "TTR-002",
    });
    expect(validateGlEntries(entries).valid).toBe(true);
    const nostroCr = entries.find((e) => e.glCode === "1111" && e.side === "CREDIT");
    expect(nostroCr?.amountMinor).toBe(49_939_50n);
  });

  it("catches TTR-003 Smart Diff errors (Retail using OTC1, missing '/' on :59A.1:, invalid :72: prefix)", () => {
    const res = validateTtrTransaction({
      txType: "OTC1",
      customerType: "RETAIL",
      debitCurrency: "USD",
      creditCurrency: "EUR", // mismatch
      amountMinor: 5_000_00n,
      chargeBearer: "SHA",
      beneficiaryAccount: "GB29NWBK60161331926819", // missing leading slash!
      beneficiaryName: "UNIVERSITY OF MELBOURNE",
      accountWithBankOption: "A",
      accountWithBankBic: "ANZBAU3MXXX",
      senderToReceiverInfo: "PLEASE PAY FAST", // missing /REC/ /ACC/ /BNF/
      waiveCharges: false,
      commissionMinor: 10_00n,
      cableMinor: 5_00n,
    });

    expect(res.valid).toBe(false);
    expect(res.violations.some((v) => v.code === "TTR_CUSTOMER_TYPE_MISMATCH")).toBe(true);
    expect(res.violations.some((v) => v.code === "TTR_CCY_MISMATCH")).toBe(true);
    expect(res.violations.some((v) => v.code === "TTR_59A_MISSING_SLASH")).toBe(true);
    expect(res.violations.some((v) => v.code === "TTR_72_INVALID_PREFIX")).toBe(true);
  });

  it("generates TTR-004 MT199 free-format inquiry message", () => {
    const mt199 = generateMt199({
      fmRef: "FM-26330-00004",
      relatedFtRef: "FT-26330-00001",
      receiverBic: "CHASUS33XXX",
      narrative79: "PLS AMEND BENEFICIARY ADDRESS",
    });
    expect(mt199.mtType).toBe("MT199");
    expect(mt199.rawText).toContain(":20:FT-26330-00001");
    expect(mt199.rawText).toContain(":21:NON-REF");
    expect(mt199.rawText).toContain(":79:PLS AMEND BENEFICIARY ADDRESS");
  });
});
