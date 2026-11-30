import {
  formatSwiftAmount,
  formatSwiftDate,
  ISSUING_BANK_BIC,
} from "@/engines/swift/mt700-generator";

export interface CollectionSwiftMessage {
  mtType: string;
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  relatedRef: string | null;
  rawText: string;
  tags: Record<string, string>;
}

const BANK_SENDER_BIC = ISSUING_BANK_BIC;

function normalizeBic11(bic: string): string {
  const clean = bic.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length === 8) return `${clean}XXX`;
  if (clean.length === 11) return clean;
  return "CHASUS33XXX";
}

function buildFinMessage(
  mtType: string,
  receiverBic: string,
  orderedTags: Array<[string, string]>,
): { rawText: string; tags: Record<string, string> } {
  const receiver11 = normalizeBic11(receiverBic);
  const block4Lines = orderedTags.map(([tag, value]) => `:${tag}:${value}`);
  const rawText = [
    `{1:F01${BANK_SENDER_BIC}0000000000}`,
    `{2:I${mtType.replace(/^MT/, "")}${receiver11}N}`,
    `{4:`,
    ...block4Lines,
    `-}`,
  ].join("\n");

  const tags: Record<string, string> = {};
  for (const [k, v] of orderedTags) {
    tags[k] = v;
  }
  return { rawText, tags };
}

/**
 * SWIFT FIN MT410 — Acknowledgement of Documentary Collection (SPEC 04 §2.1 Tab 2).
 * Mandatory Block 4 order: :20:, :21:, :32A: (or :32B:), :72:
 */
export function generateMt410(params: {
  colRef: string;
  remittingBankBic: string;
  remittingBankRef: string;
  valueDate: string;
  currency: string;
  amountMinor: bigint;
  senderToReceiverInfo72?: string;
}): CollectionSwiftMessage {
  const receiverBic = normalizeBic11(params.remittingBankBic);
  const ccy = params.currency.toUpperCase();
  const ordered: Array<[string, string]> = [
    ["20", params.colRef],
    ["21", params.remittingBankRef.trim().toUpperCase() || "NONREF"],
    ["32A", `${formatSwiftDate(params.valueDate)}${ccy}${formatSwiftAmount(params.amountMinor, ccy)}`],
  ];
  if (params.senderToReceiverInfo72?.trim()) {
    ordered.push(["72", params.senderToReceiverInfo72.trim().toUpperCase()]);
  }
  const built = buildFinMessage("MT410", receiverBic, ordered);
  return {
    mtType: "MT410",
    senderBic: BANK_SENDER_BIC,
    receiverBic,
    senderRef: params.colRef,
    relatedRef: params.remittingBankRef.trim().toUpperCase() || "NONREF",
    rawText: built.rawText,
    tags: built.tags,
  };
}

/**
 * SWIFT FIN MT412 — Advice of Acceptance for D/A Collection (SPEC 04 §2.4).
 * Mandatory Block 4 order: :20:, :21:, :32A: (Maturity Date + Ccy + Amt), :72:
 */
export function generateMt412(params: {
  colRef: string;
  remittingBankBic: string;
  remittingBankRef: string;
  maturityDate: string;
  currency: string;
  amountMinor: bigint;
  senderToReceiverInfo72?: string;
}): CollectionSwiftMessage {
  const receiverBic = normalizeBic11(params.remittingBankBic);
  const ccy = params.currency.toUpperCase();
  const ordered: Array<[string, string]> = [
    ["20", params.colRef],
    ["21", params.remittingBankRef.trim().toUpperCase() || "NONREF"],
    ["32A", `${formatSwiftDate(params.maturityDate)}${ccy}${formatSwiftAmount(params.amountMinor, ccy)}`],
  ];
  if (params.senderToReceiverInfo72?.trim()) {
    ordered.push(["72", params.senderToReceiverInfo72.trim().toUpperCase()]);
  }
  const built = buildFinMessage("MT412", receiverBic, ordered);
  return {
    mtType: "MT412",
    senderBic: BANK_SENDER_BIC,
    receiverBic,
    senderRef: params.colRef,
    relatedRef: params.remittingBankRef.trim().toUpperCase() || "NONREF",
    rawText: built.rawText,
    tags: built.tags,
  };
}

/**
 * SWIFT FIN MT400 — Advice of Payment (SPEC 04 §2.5.3 Tab 4).
 * Mandatory Block 4 order: :20:, :21:, :32A: (Collected), :33A: (Proceeds Remitted), :53A:, :54A:, :71B:, :72:
 */
export function generateMt400(params: {
  paymentRef: string;
  remittingBankBic: string;
  remittingBankRef: string;
  valueDate: string;
  currency: string;
  amountCollected32AMinor: bigint;
  proceedsRemitted33AMinor: bigint;
  nostroBankBic: string;
  accountWithBankBic?: string;
  partyBChargesDetail71B?: string;
  senderToReceiverInfo72?: string;
}): CollectionSwiftMessage {
  const receiverBic = normalizeBic11(params.remittingBankBic);
  const ccy = params.currency.toUpperCase();
  const ordered: Array<[string, string]> = [
    ["20", params.paymentRef],
    ["21", params.remittingBankRef.trim().toUpperCase() || "NONREF"],
    [
      "32A",
      `${formatSwiftDate(params.valueDate)}${ccy}${formatSwiftAmount(params.amountCollected32AMinor, ccy)}`,
    ],
    [
      "33A",
      `${formatSwiftDate(params.valueDate)}${ccy}${formatSwiftAmount(params.proceedsRemitted33AMinor, ccy)}`,
    ],
    ["53A", normalizeBic11(params.nostroBankBic)],
  ];
  if (params.accountWithBankBic?.trim()) {
    ordered.push(["54A", normalizeBic11(params.accountWithBankBic)]);
  }
  if (params.partyBChargesDetail71B?.trim()) {
    ordered.push(["71B", params.partyBChargesDetail71B.trim().toUpperCase()]);
  }
  if (params.senderToReceiverInfo72?.trim()) {
    ordered.push(["72", params.senderToReceiverInfo72.trim().toUpperCase()]);
  }

  const built = buildFinMessage("MT400", receiverBic, ordered);
  return {
    mtType: "MT400",
    senderBic: BANK_SENDER_BIC,
    receiverBic,
    senderRef: params.paymentRef,
    relatedRef: params.remittingBankRef.trim().toUpperCase() || "NONREF",
    rawText: built.rawText,
    tags: built.tags,
  };
}

/**
 * SWIFT FIN MT499 / MT999 — Free Format Message for Documentary Collections (SPEC 04 §1 TF-MSG).
 * Mandatory Block 4 order: :20:, :21:, :79:
 */
export function generateMt499(params: {
  fmRef: string;
  mtType: "MT499" | "MT999";
  receiverBic: string;
  relatedRef: string;
  narrative79: string;
}): CollectionSwiftMessage {
  const receiverBic = normalizeBic11(params.receiverBic);
  const ordered: Array<[string, string]> = [
    ["20", params.fmRef],
    ["21", params.relatedRef.trim().toUpperCase() || "NONREF"],
    ["79", params.narrative79.trim().toUpperCase()],
  ];
  const built = buildFinMessage(params.mtType, receiverBic, ordered);
  return {
    mtType: params.mtType,
    senderBic: BANK_SENDER_BIC,
    receiverBic,
    senderRef: params.fmRef,
    relatedRef: params.relatedRef.trim().toUpperCase() || "NONREF",
    rawText: built.rawText,
    tags: built.tags,
  };
}
