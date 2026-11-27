import { describe, expect, it } from "vitest";
import { generateTxRef, getJulianDayOfYear } from "@/lib/julian-id";

describe("Temenos T24 Julian Transaction ID Generator", () => {
  it("computes Julian day 330 for 2026-11-26 (matching observed Viet Victory T24 IDs)", () => {
    expect(getJulianDayOfYear("2026-11-26")).toEqual({ yy: "26", ddd: "330" });
    expect(generateTxRef("TT", "2026-11-26", 1)).toBe("TT-26330-00001");
    expect(generateTxRef("TF", "2026-11-26", 42)).toBe("TF-26330-00042");
  });

  it("handles leap year Dec 31 (day 366)", () => {
    expect(getJulianDayOfYear("2024-12-31")).toEqual({ yy: "24", ddd: "366" });
    expect(generateTxRef("LD", "2024-12-31", 7)).toBe("LD-24366-00007");
  });

  it("rejects invalid dates and sequences", () => {
    expect(() => getJulianDayOfYear("2026-02-30")).toThrow("INVALID_CALENDAR_DATE");
    expect(() => generateTxRef("TT", "2026-11-26", 0)).toThrow("INVALID_SEQUENCE");
  });
});
