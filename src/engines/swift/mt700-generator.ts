import { getCurrencyDecimals } from "@/lib/money";

export const ISSUING_BANK_BIC = "TDTUVNVXAXXX";

/**
 * Validates standard ISO 9362 SWIFT BIC (8 or 11 uppercase alphanumeric chars).
 */
export function isValidSwiftBic(bic: string): boolean {
  const normalized = bic.trim().toUpperCase();
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(normalized);
}

/**
 * Formats ISO YYYY-MM-DD into SWIFT YYMMDD.
 */
export function formatSwiftDate(isoDate: string): string {
  const clean = isoDate.trim().replaceAll("-", "");
  if (clean.length === 8) {
    return clean.slice(2);
  }
  return clean.slice(0, 6);
}

/**
 * Formats minor units into SWIFT FIN amount syntax (comma decimal separator, e.g. 120000,00).
 */
export function formatSwiftAmount(amountMinor: bigint, currency: string): string {
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) {
    return `${amountMinor.toString()},`;
  }
  const scale = BigInt(10 ** decimals);
  const whole = amountMinor / scale;
  const frac = (amountMinor % scale).toString().padStart(decimals, "0");
  return `${whole.toString()},${frac}`;
}

export function formatTolerance39A(plusPct: number, minusPct: number): string {
  const p = String(Math.max(0, Math.min(99, Math.round(plusPct)))).padStart(2, "0");
  const m = String(Math.max(0, Math.min(99, Math.round(minusPct)))).padStart(2, "0");
  return `${p}/${m}`;
}

export interface GeneratedSwiftMessage {
  mtType: "MT700" | "MT740" | "MT707" | "MT734" | "MT202" | "MT756";
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  relatedRef: string | null;
  rawText: string;
  tags: Record<string, string>;
}

export interface Mt700Input {
  lcRef: string;
  issuingDate: string;
  expiryDate: string;
  expiryPlace: string;
  applicantName: string;
  applicantAddress: string;
  beneficiaryName: string;
  beneficiaryAddress?: string;
  advisingBankBic: string;
  currency: string;
  amountMinor: bigint;
  tolerancePlusPct: number;
  toleranceMinusPct: number;
  availableWith?: string;
  availableBy: string;
  draftsAt?: string;
  drawee?: string;
  partialShipments?: "ALLOWED" | "NOT ALLOWED";
  transhipment?: "ALLOWED" | "NOT ALLOWED";
  portOfLoading?: string;
  portOfDischarge?: string;
  latestShipmentDate: string;
  goodsDescription: string;
  documentsRequired?: string;
  additionalConditions?: string;
  chargesClause?: string;
  presentationDays?: number;
  confirmationInstructions?: "WITHOUT" | "CONFIRM" | "MAY ADD";
  reimbursingBankBic?: string;
  reimbursingBankName?: string;
}

export function generateMt700(input: Mt700Input): GeneratedSwiftMessage {
  const receiverBic = input.advisingBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const issueSwift = formatSwiftDate(input.issuingDate);
  const expirySwift = formatSwiftDate(input.expiryDate);
  const shipSwift = formatSwiftDate(input.latestShipmentDate);
  const swiftAmt = formatSwiftAmount(input.amountMinor, input.currency);

  const orderedFields: Array<[string, string]> = [
    ["27", "1/1"],
    ["40A", "IRREVOCABLE"],
    ["20", input.lcRef],
    ["31C", issueSwift],
    ["40E", "UCP LATEST VERSION"],
    ["31D", `${expirySwift}${input.expiryPlace.trim().toUpperCase().slice(0, 29)}`],
    ["50", `${input.applicantName.trim().toUpperCase()}\n${input.applicantAddress.trim().toUpperCase()}`],
    [
      "59",
      input.beneficiaryAddress?.trim()
        ? `${input.beneficiaryName.trim().toUpperCase()}\n${input.beneficiaryAddress.trim().toUpperCase()}`
        : input.beneficiaryName.trim().toUpperCase(),
    ],
    ["32B", `${input.currency.toUpperCase()}${swiftAmt}`],
  ];

  if (input.tolerancePlusPct > 0 || input.toleranceMinusPct > 0) {
    orderedFields.push(["39A", formatTolerance39A(input.tolerancePlusPct, input.toleranceMinusPct)]);
  }

  orderedFields.push([
    "41D",
    `${(input.availableWith?.trim() || "ANY BANK").toUpperCase()}\nBY ${input.availableBy.toUpperCase()}`,
  ]);

  if (input.draftsAt?.trim()) {
    orderedFields.push(["42C", input.draftsAt.trim().toUpperCase()]);
  }
  if (input.drawee?.trim()) {
    orderedFields.push(["42A", input.drawee.trim().toUpperCase()]);
  }

  orderedFields.push(["43P", input.partialShipments ?? "ALLOWED"]);
  orderedFields.push(["43T", input.transhipment ?? "ALLOWED"]);

  if (input.portOfLoading?.trim()) {
    orderedFields.push(["44E", input.portOfLoading.trim().toUpperCase()]);
  }
  if (input.portOfDischarge?.trim()) {
    orderedFields.push(["44F", input.portOfDischarge.trim().toUpperCase()]);
  }

  orderedFields.push(["44C", shipSwift]);
  orderedFields.push(["45A", input.goodsDescription.trim().toUpperCase()]);

  if (input.documentsRequired?.trim()) {
    orderedFields.push(["46A", input.documentsRequired.trim().toUpperCase()]);
  }
  if (input.additionalConditions?.trim()) {
    orderedFields.push(["47A", input.additionalConditions.trim().toUpperCase()]);
  }

  orderedFields.push([
    "71D",
    input.chargesClause?.trim().toUpperCase() ||
      "ALL BANKING CHARGES OUTSIDE VIETNAM ARE FOR BENEFICIARY'S ACCOUNT",
  ]);
  orderedFields.push(["48", `${input.presentationDays ?? 21} DAYS AFTER SHIPMENT DATE`]);
  orderedFields.push(["49", input.confirmationInstructions ?? "WITHOUT"]);

  if (input.reimbursingBankBic?.trim()) {
    orderedFields.push(["53A", input.reimbursingBankBic.trim().toUpperCase()]);
  } else if (input.reimbursingBankName?.trim()) {
    orderedFields.push(["53D", input.reimbursingBankName.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I700${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([tag, val]) => `:${tag}:${val}`),
    `-}`,
  ];

  return {
    mtType: "MT700",
    senderBic,
    receiverBic,
    senderRef: input.lcRef,
    relatedRef: null,
    rawText: lines.join("\n"),
    tags,
  };
}

export interface Mt740Input {
  lcRef: string;
  expiryDate: string;
  expiryPlace: string;
  reimbursingBankBic: string;
  availableWith?: string;
  beneficiaryName: string;
  currency: string;
  amountMinor: bigint;
  tolerancePlusPct: number;
  toleranceMinusPct: number;
  draftsAt?: string;
  reimbursingChargeBearer: "CLM" | "OUR";
  senderToReceiverInfo?: string;
}

export function generateMt740(input: Mt740Input): GeneratedSwiftMessage {
  const receiverBic = input.reimbursingBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const expirySwift = formatSwiftDate(input.expiryDate);
  const swiftAmt = formatSwiftAmount(input.amountMinor, input.currency);

  const orderedFields: Array<[string, string]> = [
    ["20", input.lcRef],
    ["40F", "URR LATEST VERSION"],
    ["31D", `${expirySwift}${input.expiryPlace.trim().toUpperCase().slice(0, 29)}`],
    ["41D", (input.availableWith?.trim() || "ANY BANK").toUpperCase()],
    ["59", input.beneficiaryName.trim().toUpperCase()],
    ["32B", `${input.currency.toUpperCase()}${swiftAmt}`],
  ];

  if (input.tolerancePlusPct > 0 || input.toleranceMinusPct > 0) {
    orderedFields.push(["39A", formatTolerance39A(input.tolerancePlusPct, input.toleranceMinusPct)]);
  }
  if (input.draftsAt?.trim()) {
    orderedFields.push(["42C", input.draftsAt.trim().toUpperCase()]);
  }

  orderedFields.push(["71A", input.reimbursingChargeBearer]);
  if (input.senderToReceiverInfo?.trim()) {
    orderedFields.push(["72", input.senderToReceiverInfo.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I740${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([tag, val]) => `:${tag}:${val}`),
    `-}`,
  ];

  return {
    mtType: "MT740",
    senderBic,
    receiverBic,
    senderRef: input.lcRef,
    relatedRef: input.lcRef,
    rawText: lines.join("\n"),
    tags,
  };
}

/**
 * SWIFT FIN MT707 — Amendment to a Documentary Credit (SPEC 05 Section 2.3).
 */
export function generateMt707(input: {
  lcRef: string;
  amendmentNo: number;
  amendDate: string;
  advisingBankBic: string;
  beneficiaryName: string;
  currency: string;
  amountDeltaMinor: bigint; // >0 increase (:32B:), <0 decrease (:33B:)
  newAmountMinor: bigint;
  newExpiryDate: string;
  newLatestShipmentDate: string;
  narrative79?: string;
}): GeneratedSwiftMessage {
  const receiverBic = input.advisingBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const ccy = input.currency.toUpperCase();

  const orderedFields: Array<[string, string]> = [
    ["20", input.lcRef],
    ["21", "NONREF"],
    ["26E", String(input.amendmentNo)],
    ["30", formatSwiftDate(input.amendDate)],
    ["59", input.beneficiaryName.trim().toUpperCase()],
    ["31E", formatSwiftDate(input.newExpiryDate)],
  ];

  if (input.amountDeltaMinor > 0n) {
    orderedFields.push(["32B", `${ccy}${formatSwiftAmount(input.amountDeltaMinor, ccy)}`]);
  } else if (input.amountDeltaMinor < 0n) {
    orderedFields.push(["33B", `${ccy}${formatSwiftAmount(-input.amountDeltaMinor, ccy)}`]);
  }
  orderedFields.push(["34B", `${ccy}${formatSwiftAmount(input.newAmountMinor, ccy)}`]);
  orderedFields.push(["44C", formatSwiftDate(input.newLatestShipmentDate)]);

  if (input.narrative79?.trim()) {
    orderedFields.push(["79", input.narrative79.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I707${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT707",
    senderBic,
    receiverBic,
    senderRef: `${input.lcRef}.${input.amendmentNo}`,
    relatedRef: input.lcRef,
    rawText: lines.join("\n"),
    tags,
  };
}

/**
 * SWIFT FIN MT734 — Advice of Refusal (Discrepancies under UCP 600, SPEC 05 Section 2.4).
 */
export function generateMt734(input: {
  docRef: string;
  presentorBankBic: string;
  presentorRef: string;
  utilizationDate: string;
  currency: string;
  documentAmountMinor: bigint;
  discrepancyFeeMinor: bigint;
  disposalOfDocs: "HOLD" | "RETURN" | "PREVINST" | "NOTIFY";
  discrepancies: string[];
}): GeneratedSwiftMessage {
  const receiverBic = input.presentorBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const ccy = input.currency.toUpperCase();

  const orderedFields: Array<[string, string]> = [
    ["20", input.docRef],
    ["21", input.presentorRef.trim().toUpperCase() || "NONREF"],
    ["32A", `${formatSwiftDate(input.utilizationDate)}${ccy}${formatSwiftAmount(input.documentAmountMinor, ccy)}`],
  ];

  if (input.discrepancyFeeMinor > 0n) {
    orderedFields.push(["73", `DISCREPANCY FEE ${ccy} ${formatSwiftAmount(input.discrepancyFeeMinor, ccy)}`]);
  }

  orderedFields.push(["77J", input.discrepancies.map((d, i) => `+ ${i + 1}. ${d.toUpperCase()}`).join("\n")]);
  orderedFields.push(["77B", input.disposalOfDocs]);

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I734${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT734",
    senderBic,
    receiverBic,
    senderRef: input.docRef,
    relatedRef: input.presentorRef || null,
    rawText: lines.join("\n"),
    tags,
  };
}

/**
 * SWIFT FIN MT202 — General Financial Institution Transfer for L/C Settlement (SPEC 05 Section 2.5).
 */
export function generateMt202(input: {
  settlementRef: string;
  relatedRef: string;
  nostroBankBic: string;
  beneficiaryBankBic: string;
  intermediaryBankBic?: string;
  valueDate: string;
  currency: string;
  amountCreditedMinor: bigint;
  senderToReceiverInfo?: string;
}): GeneratedSwiftMessage {
  const receiverBic = input.nostroBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const ccy = input.currency.toUpperCase();

  const orderedFields: Array<[string, string]> = [
    ["20", input.settlementRef],
    ["21", input.relatedRef.trim().toUpperCase() || "NONREF"],
    ["32A", `${formatSwiftDate(input.valueDate)}${ccy}${formatSwiftAmount(input.amountCreditedMinor, ccy)}`],
  ];

  if (input.intermediaryBankBic?.trim()) {
    orderedFields.push(["56A", input.intermediaryBankBic.trim().toUpperCase()]);
  }
  orderedFields.push(["58A", input.beneficiaryBankBic.trim().toUpperCase()]);

  if (input.senderToReceiverInfo?.trim()) {
    orderedFields.push(["72", input.senderToReceiverInfo.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I202${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT202",
    senderBic,
    receiverBic,
    senderRef: input.settlementRef,
    relatedRef: input.relatedRef,
    rawText: lines.join("\n"),
    tags,
  };
}

/**
 * SWIFT FIN MT756 — Advice of Reimbursement or Payment (SPEC 05 Section 2.5).
 */
export function generateMt756(input: {
  settlementRef: string;
  presentorBankBic: string;
  presentorRef: string;
  valueDate: string;
  currency: string;
  drawingAmountMinor: bigint;
  amountCreditedMinor: bigint;
  nostroBankBic: string;
  senderToReceiverInfo?: string;
}): GeneratedSwiftMessage {
  const receiverBic = input.presentorBankBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const ccy = input.currency.toUpperCase();

  const orderedFields: Array<[string, string]> = [
    ["20", input.presentorRef.trim().toUpperCase() || input.settlementRef],
    ["21", input.settlementRef],
    ["32B", `${ccy}${formatSwiftAmount(input.drawingAmountMinor, ccy)}`],
    ["33A", `${formatSwiftDate(input.valueDate)}${ccy}${formatSwiftAmount(input.amountCreditedMinor, ccy)}`],
    ["53A", input.nostroBankBic.trim().toUpperCase()],
  ];

  if (input.senderToReceiverInfo?.trim()) {
    orderedFields.push(["72", input.senderToReceiverInfo.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I756${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT756",
    senderBic,
    receiverBic,
    senderRef: input.settlementRef,
    relatedRef: input.presentorRef || null,
    rawText: lines.join("\n"),
    tags,
  };
}
