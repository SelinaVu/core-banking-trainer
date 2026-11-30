export const CURRENCY_DECIMALS: Record<string, number> = {
  VND: 0,
  JPY: 0,
  USD: 2,
  EUR: 2,
};

export function getCurrencyDecimals(currency: string): number {
  return CURRENCY_DECIMALS[currency.toUpperCase()] ?? 2;
}

export function getCurrencyScale(currency: string): bigint {
  const decimals = getCurrencyDecimals(currency);
  return BigInt(10 ** decimals);
}

/**
 * Deterministic decimal-to-minor-units conversion using string arithmetic (half-up rounding)
 * to eliminate IEEE-754 binary floating-point drift (e.g. 1.005 USD -> 101n, not 100n).
 */
export function toMinorUnits(displayAmount: number | string, currency: string): bigint {
  const decimals = getCurrencyDecimals(currency);
  const raw =
    typeof displayAmount === "number"
      ? Number.isFinite(displayAmount)
        ? displayAmount.toString()
        : "0"
      : displayAmount.trim().replaceAll(",", "");

  if (!raw || raw === "0" || raw === "-0") return 0n;

  // Handle scientific notation if ever passed (e.g. 1e-7 or 1e9)
  let normalized = raw;
  if (/e/i.test(normalized)) {
    const num = Number(normalized);
    if (!Number.isFinite(num)) return 0n;
    normalized = num.toFixed(decimals + 6);
  }

  const negative = normalized.startsWith("-");
  const unsigned = normalized.replace(/^[+-]/, "");
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const cleanWhole = wholePart.replace(/\D/g, "") || "0";
  const cleanFrac = fracPart.replace(/\D/g, "");

  const paddedFrac = cleanFrac.padEnd(decimals + 1, "0");
  const mainFrac = decimals > 0 ? paddedFrac.slice(0, decimals) : "";
  const roundDigit = Number(paddedFrac[decimals] ?? "0");

  const scale = 10n ** BigInt(decimals);
  let minor = BigInt(cleanWhole) * scale + (mainFrac ? BigInt(mainFrac) : 0n);
  if (roundDigit >= 5) {
    minor += 1n;
  }

  return negative ? -minor : minor;
}

export function fromMinorUnits(minor: bigint | number | string, currency: string): number {
  const decimals = getCurrencyDecimals(currency);
  const val = typeof minor === "bigint" ? Number(minor) : Number(minor);
  return val / 10 ** decimals;
}

export function formatMoney(
  minor: bigint | number | string,
  currency: string,
  includeCurrency = true,
): string {
  const decimals = getCurrencyDecimals(currency);
  const num = fromMinorUnits(minor, currency);
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
  return includeCurrency ? `${formatted} ${currency}` : formatted;
}

/**
 * Converts an amount in minor units of `currency` into VND minor units (VND integer)
 * given `midRateVndPerUnit` (e.g. 25400n for 1 USD = 25,400 VND).
 */
export function convertToVndMinor(
  amountMinor: bigint,
  currency: string,
  midRateVndPerUnit: bigint,
): bigint {
  if (currency.toUpperCase() === "VND") {
    return amountMinor;
  }
  const scale = getCurrencyScale(currency);
  return (amountMinor * midRateVndPerUnit) / scale;
}
