export type TxPrefix = "TT" | "FT" | "TF" | "LD" | "SV" | "FX" | "LP" | "CH" | "FM" | "EOD";

/**
 * Computes 1-based Julian day-of-year (001..366) from a YYYY-MM-DD date string.
 * Uses UTC dates to avoid local timezone DST shifts.
 */
export function getJulianDayOfYear(isoDate: string): { yy: string; ddd: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`INVALID_ISO_DATE: "${isoDate}" must match YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const dateUtc = Date.UTC(year, month - 1, day);
  const startOfYearUtc = Date.UTC(year, 0, 1);

  const checkDate = new Date(dateUtc);
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    throw new Error(`INVALID_CALENDAR_DATE: "${isoDate}"`);
  }

  const dayOfYear = Math.floor((dateUtc - startOfYearUtc) / 86_400_000) + 1;
  return {
    yy: String(year).slice(-2),
    ddd: String(dayOfYear).padStart(3, "0"),
  };
}

/**
 * Formats a Temenos T24-style transaction reference:
 * e.g. generateTxRef("TT", "2026-11-26", 1) -> "TT-26330-00001"
 */
export function generateTxRef(prefix: TxPrefix, businessDate: string, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 99999) {
    throw new Error(`INVALID_SEQUENCE: ${sequence}`);
  }
  const { yy, ddd } = getJulianDayOfYear(businessDate);
  const seqStr = String(sequence).padStart(5, "0");
  return `${prefix}-${yy}${ddd}-${seqStr}`;
}
