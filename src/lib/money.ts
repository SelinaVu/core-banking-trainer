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

export function toMinorUnits(displayAmount: number, currency: string): bigint {
  const decimals = getCurrencyDecimals(currency);
  const factor = 10 ** decimals;
  return BigInt(Math.round(displayAmount * factor));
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
