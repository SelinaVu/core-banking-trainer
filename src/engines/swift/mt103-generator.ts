import {
  formatSwiftAmount,
  formatSwiftDate,
  ISSUING_BANK_BIC,
} from "@/engines/swift/mt700-generator";
import type { TtrChargeBearer } from "@/engines/rules/ttr-engine";

export interface GeneratedTtrSwift {
  mtType: "MT103" | "MT199";
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  relatedRef: string | null;
  rawText: string;
  tags: Record<string, string>;
}

export interface Mt103Input {
  ftRef: string;
  valueDate: string;
  currency: string;
  interbankSettle32AMinor: bigint;
  instructedAmount33BMinor: bigint;
  orderingAccountNo: string;
  orderingCustomerName: string;
  orderingCustomerAddress: string;
  nostroBankBic: string; // :53A:
  intermediaryBankBic?: string; // :56A:
  accountWithBankOption: "A" | "B" | "D";
  accountWithBankBic?: string; // :57A:
  accountWithBankName?: string; // :57B/D:
  beneficiaryAccount: string; // :59: line 1 (starts with '/')
  beneficiaryName: string;
  beneficiaryAddress?: string;
  remittanceInfo70: string;
  chargeBearer71A: TtrChargeBearer;
  senderCharges71FMinor?: bigint;
  senderToReceiverInfo72?: string;
}

export function generateMt103(input: Mt103Input): GeneratedTtrSwift {
  const receiverBic = (input.nostroBankBic || input.accountWithBankBic || "CHASUS33XXX")
    .trim()
    .toUpperCase()
    .padEnd(11, "X")
    .slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const valSwift = formatSwiftDate(input.valueDate);
  const ccy = input.currency.toUpperCase();

  const orderedFields: Array<[string, string]> = [
    ["20", input.ftRef],
    ["23B", "CRED"],
    ["32A", `${valSwift}${ccy}${formatSwiftAmount(input.interbankSettle32AMinor, ccy)}`],
    ["33B", `${ccy}${formatSwiftAmount(input.instructedAmount33BMinor, ccy)}`],
    [
      "50K",
      `/${input.orderingAccountNo}\n${input.orderingCustomerName.trim().toUpperCase()}\n${input.orderingCustomerAddress.trim().toUpperCase()}`,
    ],
    ["53A", input.nostroBankBic.trim().toUpperCase()],
  ];

  if (input.intermediaryBankBic?.trim()) {
    orderedFields.push(["56A", input.intermediaryBankBic.trim().toUpperCase()]);
  }

  if (input.accountWithBankOption === "A" && input.accountWithBankBic?.trim()) {
    orderedFields.push(["57A", input.accountWithBankBic.trim().toUpperCase()]);
  } else if (input.accountWithBankName?.trim()) {
    orderedFields.push([`57${input.accountWithBankOption}`, input.accountWithBankName.trim().toUpperCase()]);
  }

  const benLines = [
    input.beneficiaryAccount.trim(),
    input.beneficiaryName.trim().toUpperCase(),
    ...(input.beneficiaryAddress?.trim() ? [input.beneficiaryAddress.trim().toUpperCase()] : []),
  ];
  orderedFields.push(["59", benLines.join("\n")]);
  orderedFields.push(["70", input.remittanceInfo70.trim().toUpperCase()]);
  orderedFields.push(["71A", input.chargeBearer71A]);

  if (input.chargeBearer71A === "BEN" && input.senderCharges71FMinor && input.senderCharges71FMinor > 0n) {
    orderedFields.push(["71F", `${ccy}${formatSwiftAmount(input.senderCharges71FMinor, ccy)}`]);
  }

  if (input.senderToReceiverInfo72?.trim()) {
    orderedFields.push(["72", input.senderToReceiverInfo72.trim().toUpperCase()]);
  }

  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I103${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT103",
    senderBic,
    receiverBic,
    senderRef: input.ftRef,
    relatedRef: null,
    rawText: lines.join("\n"),
    tags,
  };
}

export interface Mt199Input {
  fmRef: string;
  relatedFtRef: string;
  receiverBic: string;
  relatedBankRef?: string; // defaults to NON-REF
  narrative79: string;
}

export function generateMt199(input: Mt199Input): GeneratedTtrSwift {
  const receiverBic = input.receiverBic.trim().toUpperCase().padEnd(11, "X").slice(0, 11);
  const senderBic = ISSUING_BANK_BIC;
  const relRef = input.relatedBankRef?.trim() || "NON-REF";

  const orderedFields: Array<[string, string]> = [
    ["20", input.relatedFtRef],
    ["21", relRef],
    ["79", input.narrative79.trim().toUpperCase()],
  ];
  const tags: Record<string, string> = Object.fromEntries(orderedFields);

  const lines = [
    `{1:F01${senderBic}0001000001}`,
    `{2:I199${receiverBic}N}`,
    `{4:`,
    ...orderedFields.map(([k, v]) => `:${k}:${v}`),
    `-}`,
  ];

  return {
    mtType: "MT199",
    senderBic,
    receiverBic,
    senderRef: input.fmRef,
    relatedRef: relRef,
    rawText: lines.join("\n"),
    tags,
  };
}
