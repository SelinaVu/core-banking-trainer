import { describe, expect, it } from "vitest";
import {
  formatSwiftAmount,
  formatSwiftDate,
  generateMt700,
  generateMt740,
  isValidSwiftBic,
} from "@/engines/swift/mt700-generator";

describe("SWIFT FIN MT700 & MT740 Generator", () => {
  it("validates ISO 9362 BIC codes and formats FIN dates/amounts correctly", () => {
    expect(isValidSwiftBic("BKCHCNBJ45A")).toBe(true);
    expect(isValidSwiftBic("CHASUS33")).toBe(true);
    expect(isValidSwiftBic("INVALID")).toBe(false);
    expect(formatSwiftDate("2026-11-26")).toBe("261126");
    expect(formatSwiftAmount(120_000_00n, "USD")).toBe("120000,00");
    expect(formatSwiftAmount(500_000_000n, "VND")).toBe("500000000,");
  });

  it("generates compliant SWIFT MT700 and MT740 messages", () => {
    const mt700 = generateMt700({
      lcRef: "TF-26330-00003",
      issuingDate: "2026-11-26",
      expiryDate: "2027-02-24",
      expiryPlace: "CHINA",
      applicantName: "MINH PHAT IMPORT EXPORT CO., LTD",
      applicantAddress: "245 CONG HOA, HCMC, VIETNAM",
      beneficiaryName: "SHENZHEN TECH COMPONENTS LTD.",
      advisingBankBic: "BKCHCNBJ45A",
      currency: "USD",
      amountMinor: 120_000_00n,
      tolerancePlusPct: 5,
      toleranceMinusPct: 5,
      availableWith: "ANY BANK",
      availableBy: "PAYMENT",
      latestShipmentDate: "2027-01-25",
      goodsDescription: "ELECTRONIC CAPACITORS",
      reimbursingBankBic: "CHASUS33XXX",
    });

    expect(mt700.mtType).toBe("MT700");
    expect(mt700.rawText).toContain(":20:TF-26330-00003");
    expect(mt700.rawText).toContain(":31C:261126");
    expect(mt700.rawText).toContain(":31D:270224CHINA");
    expect(mt700.rawText).toContain(":32B:USD120000,00");
    expect(mt700.rawText).toContain(":39A:05/05");
    expect(mt700.rawText).toContain(":44C:270125");
    expect(mt700.rawText).toContain(":53A:CHASUS33XXX");

    const tagOrder = mt700.rawText
      .split("\n")
      .filter((line) => /^:\w+:/.test(line))
      .map((line) => line.split(":")[1]);
    expect(tagOrder.slice(0, 6)).toEqual(["27", "40A", "20", "31C", "40E", "31D"]);

    const mt740 = generateMt740({
      lcRef: "TF-26330-00003",
      expiryDate: "2027-02-24",
      expiryPlace: "CHINA",
      reimbursingBankBic: "CHASUS33XXX",
      beneficiaryName: "SHENZHEN TECH COMPONENTS LTD.",
      currency: "USD",
      amountMinor: 120_000_00n,
      tolerancePlusPct: 5,
      toleranceMinusPct: 5,
      reimbursingChargeBearer: "CLM",
    });

    expect(mt740.mtType).toBe("MT740");
    expect(mt740.receiverBic).toBe("CHASUS33XXX");
    expect(mt740.rawText).toContain(":40F:URR LATEST VERSION");
    expect(mt740.rawText).toContain(":71A:CLM");
  });
});
