import { describe, expect, it } from "vitest";
import { convertToVndMinor, formatMoney, fromMinorUnits, toMinorUnits } from "@/lib/money";
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from "@/lib/auth";

describe("Money Decimal Precision & Auth Token Helpers", () => {
  it("converts decimal amounts to minor units with exact half-up rounding (no IEEE-754 drift)", () => {
    expect(toMinorUnits(1.005, "USD")).toBe(101n);
    expect(toMinorUnits("1234567.895", "USD")).toBe(123_456_790n);
    expect(toMinorUnits(500_000_000, "VND")).toBe(500_000_000n);
    expect(fromMinorUnits(120_000_00n, "USD")).toBe(120_000);
    expect(formatMoney(120_000_00n, "USD")).toBe("120,000.00 USD");
    expect(convertToVndMinor(10_000_00n, "USD", 25_400n)).toBe(254_000_000n);
  });

  it("hashes passwords and signs/verifies HMAC session tokens securely", () => {
    const hash = hashPassword("123456");
    expect(verifyPassword("123456", hash)).toBe(true);
    expect(verifyPassword("wrong", hash)).toBe(false);

    const token = signSessionToken("user-123");
    expect(verifySessionToken(token)).toBe("user-123");
    expect(verifySessionToken("user-123.00000000000000000000000000000000")).toBeNull();
    expect(verifySessionToken(undefined)).toBeNull();
  });
});
