import { getCurrencyDecimals } from "@/lib/money";

/**
 * Converts integer minor units into a plain decimal string (exact BigInt math,
 * no thousands separator) suitable for Microsoft Excel CSV numeric cells.
 * e.g. 1500050n USD -> "15000.50", 50000000n VND -> "50000000"
 */
export function minorToPlainDecimal(minor: bigint | string, currency: string): string {
  const val = typeof minor === "bigint" ? minor : BigInt(minor || "0");
  const decimals = getCurrencyDecimals(currency);
  const negative = val < 0n;
  const abs = negative ? -val : val;

  if (decimals === 0) {
    return `${negative ? "-" : ""}${abs.toString()}`;
  }

  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const frac = (abs % divisor).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;
const PLAIN_NUMERIC_VALUE = /^-?\d+(\.\d+)?$/;

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let raw = String(value);
  if (CSV_FORMULA_PREFIX.test(raw) && !PLAIN_NUMERIC_VALUE.test(raw)) {
    raw = `'${raw}`;
  }
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

export interface StatementCsvRow {
  id: string;
  valueDate: string;
  txRef: string;
  ledgerType: string;
  side: "DEBIT" | "CREDIT";
  glCode: string;
  accountNo: string | null;
  currency: string;
  amountMinor: string;
  narrative: string;
}

export function buildStatementCsv(params: {
  rows: StatementCsvRow[];
  runningMap?: Map<string, bigint>;
  hasAccountScope: boolean;
  accountNo?: string;
  currency?: string;
  openingBalanceMinor?: bigint;
  closingBalanceMinor?: bigint;
  fromDate?: string;
  toDate?: string;
}): string {
  const header = [
    "ValueDate",
    "TxRef",
    "LedgerType",
    "GLCode",
    "AccountNo",
    "Currency",
    "Debit",
    "Credit",
    "RunningBalance",
    "Narrative",
  ];

  const lines: string[] = [header.join(",")];

  if (
    params.hasAccountScope &&
    params.accountNo &&
    params.currency &&
    params.openingBalanceMinor !== undefined
  ) {
    lines.push(
      [
        params.fromDate || "",
        "OPENING",
        "ON_BALANCE",
        "",
        params.accountNo,
        params.currency,
        "",
        "",
        minorToPlainDecimal(params.openingBalanceMinor, params.currency),
        "SO DU DAU KY / OPENING BALANCE",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  for (const r of params.rows) {
    const debitStr =
      r.side === "DEBIT" ? minorToPlainDecimal(r.amountMinor, r.currency) : "";
    const creditStr =
      r.side === "CREDIT" ? minorToPlainDecimal(r.amountMinor, r.currency) : "";
    const runVal = params.hasAccountScope ? params.runningMap?.get(r.id) : undefined;
    const runStr =
      runVal !== undefined ? minorToPlainDecimal(runVal, r.currency) : "";

    lines.push(
      [
        r.valueDate,
        r.txRef,
        r.ledgerType,
        r.glCode,
        r.accountNo ?? "",
        r.currency,
        debitStr,
        creditStr,
        runStr,
        r.narrative,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  if (
    params.hasAccountScope &&
    params.accountNo &&
    params.currency &&
    params.closingBalanceMinor !== undefined
  ) {
    lines.push(
      [
        params.toDate || "",
        "CLOSING",
        "ON_BALANCE",
        "",
        params.accountNo,
        params.currency,
        "",
        "",
        minorToPlainDecimal(params.closingBalanceMinor, params.currency),
        "SO DU CUOI KY / CLOSING BALANCE",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  // UTF-8 BOM + CRLF for seamless Microsoft Excel Vietnamese rendering
  return `\uFEFF${lines.join("\r\n")}`;
}

export interface GlCsvRow {
  valueDate: string;
  txRef: string;
  ledgerType: string;
  side: "DEBIT" | "CREDIT";
  glCode: string;
  glNameVi: string;
  accountNo: string | null;
  currency: string;
  amountMinor: string;
  narrative: string;
}

export function buildGlLedgerCsv(rows: GlCsvRow[]): string {
  const header = [
    "ValueDate",
    "TxRef",
    "LedgerType",
    "Side",
    "GLCode",
    "GLName",
    "AccountNo",
    "Currency",
    "Debit",
    "Credit",
    "Narrative",
  ];

  const lines = [
    header.join(","),
    ...rows.map((r) =>
      [
        r.valueDate,
        r.txRef,
        r.ledgerType,
        r.side,
        r.glCode,
        r.glNameVi,
        r.accountNo ?? "",
        r.currency,
        r.side === "DEBIT" ? minorToPlainDecimal(r.amountMinor, r.currency) : "",
        r.side === "CREDIT" ? minorToPlainDecimal(r.amountMinor, r.currency) : "",
        r.narrative,
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];

  return `\uFEFF${lines.join("\r\n")}`;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
