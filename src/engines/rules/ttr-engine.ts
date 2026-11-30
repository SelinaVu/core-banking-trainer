import { isValidSwiftBic } from "@/engines/swift/mt700-generator";

export type TtrTxType = "OTC1" | "OTC2" | "OTS1" | "OTS2" | "OTP1";
export type TtrChargeBearer = "SHA" | "OUR" | "BEN";
export type TtrCommissionCode = "TTCHRGADV" | "TTCHRGREC" | "TTCHRGIND";

export const TTR_TX_TYPE_META: Record<
  TtrTxType,
  {
    code: TtrTxType;
    labelVi: string;
    labelEn: string;
    requiredCustomerType: "CORPORATE" | "RETAIL";
    commissionCode: TtrCommissionCode;
  }
> = {
  OTC1: {
    code: "OTC1",
    labelVi: "DN trả trước nhập khẩu hàng hóa",
    labelEn: "Corporate Advance Payment (Goods)",
    requiredCustomerType: "CORPORATE",
    commissionCode: "TTCHRGADV",
  },
  OTC2: {
    code: "OTC2",
    labelVi: "DN trả sau nhập khẩu hàng hóa",
    labelEn: "Corporate Post-Shipment Payment (Goods)",
    requiredCustomerType: "CORPORATE",
    commissionCode: "TTCHRGREC",
  },
  OTS1: {
    code: "OTS1",
    labelVi: "DN trả trước sử dụng dịch vụ",
    labelEn: "Corporate Advance Payment (Services)",
    requiredCustomerType: "CORPORATE",
    commissionCode: "TTCHRGADV",
  },
  OTS2: {
    code: "OTS2",
    labelVi: "DN trả sau sử dụng dịch vụ",
    labelEn: "Corporate Post-Payment (Services)",
    requiredCustomerType: "CORPORATE",
    commissionCode: "TTCHRGREC",
  },
  OTP1: {
    code: "OTP1",
    labelVi: "Cá nhân chuyển tiền (Du học / Trợ cấp / Kiều hối)",
    labelEn: "Retail Outward Remittance (Tuition / Support)",
    requiredCustomerType: "RETAIL",
    commissionCode: "TTCHRGIND",
  },
};

export interface TtrViolation {
  fieldPath: string;
  fieldLabel: string;
  code: string;
  severity: "CRITICAL" | "WARNING";
  messageVi: string;
  messageEn: string;
}

export interface TtrValidationInput {
  txType: TtrTxType;
  customerType: "RETAIL" | "CORPORATE";
  debitCurrency: string;
  creditCurrency: string; // Nostro currency
  amountMinor: bigint;
  chargeBearer: TtrChargeBearer; // :71A: SHA | OUR | BEN
  beneficiaryAccount: string; // :59A.1: must start with '/'
  beneficiaryName: string;
  accountWithBankOption: "A" | "B" | "D";
  accountWithBankBic: string; // :57A:
  accountWithBankName?: string;
  intermediaryBankBic?: string; // :56A: optional
  senderToReceiverInfo?: string; // :72: must start with /REC/, /ACC/, or /BNF/
  waiveCharges: boolean;
  commissionMinor: bigint;
  cableMinor: bigint;
}

export interface TtrDerivedValues {
  commissionCode: TtrCommissionCode;
  effectiveCommissionMinor: bigint;
  effectiveCableMinor: bigint;
  totalChargeMinor: bigint;
  vatMinor: bigint;
  totalFeeWithVatMinor: bigint;
  instructedAmount33BMinor: bigint;
  interbankSettle32AMinor: bigint;
  senderCharges71FMinor: bigint;
}

export interface TtrValidationResult {
  valid: boolean;
  violations: TtrViolation[];
  derived: TtrDerivedValues;
}

export function getTtrCommissionCode(txType: TtrTxType): TtrCommissionCode {
  return TTR_TX_TYPE_META[txType].commissionCode;
}

/**
 * Pure TTR (Overseas Funds Transfer — MT103) Rule Engine per SPEC 03.
 */
export function validateTtrTransaction(input: TtrValidationInput): TtrValidationResult {
  const violations: TtrViolation[] = [];
  const meta = TTR_TX_TYPE_META[input.txType];

  const effectiveCommissionMinor = input.waiveCharges ? 0n : input.commissionMinor;
  const effectiveCableMinor = input.waiveCharges ? 0n : input.cableMinor;
  const totalChargeMinor = effectiveCommissionMinor + effectiveCableMinor;
  const vatMinor = (totalChargeMinor * 10n) / 100n;
  const totalFeeWithVatMinor = totalChargeMinor + vatMinor;

  const instructedAmount33BMinor = input.amountMinor;
  const senderCharges71FMinor = input.chargeBearer === "BEN" ? totalFeeWithVatMinor : 0n;
  const interbankSettle32AMinor =
    input.chargeBearer === "BEN"
      ? input.amountMinor > totalFeeWithVatMinor
        ? input.amountMinor - totalFeeWithVatMinor
        : 0n
      : input.amountMinor;

  // Rule 1: Customer Type vs Transaction Type (OTC*/OTS* -> Corporate, OTP1 -> Retail)
  if (input.customerType !== meta.requiredCustomerType) {
    violations.push({
      fieldPath: "txType",
      fieldLabel: "Loại hình chuyển tiền (Transaction Type)",
      code: "TTR_CUSTOMER_TYPE_MISMATCH",
      severity: "CRITICAL",
      messageVi: `Loại giao dịch ${input.txType} yêu cầu khách hàng ${meta.requiredCustomerType} (hiện chọn CIF ${input.customerType}).`,
      messageEn: `Transaction type ${input.txType} requires a ${meta.requiredCustomerType} customer (got ${input.customerType}).`,
    });
  }

  // Rule 2: Debit Currency === Credit Currency (Nostro)
  if (input.debitCurrency.toUpperCase() !== input.creditCurrency.toUpperCase()) {
    violations.push({
      fieldPath: "creditNostroAccountId",
      fieldLabel: "Tài khoản Nostro (Credit Currency)",
      code: "TTR_CCY_MISMATCH",
      severity: "CRITICAL",
      messageVi: `Loại tiền trích nợ (${input.debitCurrency}) và loại tiền Nostro ghi có (${input.creditCurrency}) phải trùng khớp. Không bán ngoại tệ tại màn hình TTR-IN.`,
      messageEn: `Debit currency (${input.debitCurrency}) must match Nostro credit currency (${input.creditCurrency}).`,
    });
  }

  // Rule 3: Amount > 0
  if (input.amountMinor <= 0n) {
    violations.push({
      fieldPath: "amountDisplay",
      fieldLabel: "Số tiền chuyển (:33B:)",
      code: "TTR_INVALID_AMOUNT",
      severity: "CRITICAL",
      messageVi: "Số tiền chuyển tiền quốc tế phải lớn hơn 0.",
      messageEn: "Transfer amount must be greater than 0.",
    });
  }

  // Rule 4: BEN charges must not exceed instructed amount
  if (input.chargeBearer === "BEN" && input.amountMinor <= totalFeeWithVatMinor) {
    violations.push({
      fieldPath: "chargeBearer",
      fieldLabel: "Chi tiết phí (:71A: BEN)",
      code: "TTR_BEN_EXCEEDS_AMOUNT",
      severity: "CRITICAL",
      messageVi: "Phí khấu trừ (71A = BEN) không thể lớn hơn hoặc bằng số tiền chuyển.",
      messageEn: "BEN charges cannot equal or exceed instructed transfer amount.",
    });
  }

  // Rule 5: :59A.1: Beneficiary Account MUST start with '/' (SPEC 03 Section 2 & 5)
  const trimmedBenAcct = input.beneficiaryAccount.trim();
  if (!trimmedBenAcct.startsWith("/") || trimmedBenAcct.length < 5) {
    violations.push({
      fieldPath: "beneficiaryAccount",
      fieldLabel: "Số TK người thụ hưởng (:59A.1:)",
      code: "TTR_59A_MISSING_SLASH",
      severity: "CRITICAL",
      messageVi: "Sai chuẩn SWIFT MT103 :59A.1: — Bắt buộc có dấu '/' đứng trước số tài khoản / IBAN (VD: /GB29NWBK60161331926819).",
      messageEn: "SWIFT MT103 :59A.1: must start with '/' before the beneficiary account or IBAN.",
    });
  }

  // Rule 6: :57A: Account With Institution BIC
  if (input.accountWithBankOption === "A") {
    if (!isValidSwiftBic(input.accountWithBankBic)) {
      violations.push({
        fieldPath: "accountWithBankBic",
        fieldLabel: "NH thụ hưởng BIC (:57A:)",
        code: "TTR_INVALID_57A_BIC",
        severity: "CRITICAL",
        messageVi: `Mã SWIFT BIC ngân hàng thụ hưởng (:57A: "${input.accountWithBankBic}") không hợp lệ (cần 8 hoặc 11 ký tự).`,
        messageEn: `Beneficiary bank SWIFT BIC (:57A: "${input.accountWithBankBic}") is invalid.`,
      });
    }
  } else if (!input.accountWithBankName?.trim()) {
    violations.push({
      fieldPath: "accountWithBankName",
      fieldLabel: "Tên NH thụ hưởng (:57B/D:)",
      code: "TTR_MISSING_57_NAME",
      severity: "CRITICAL",
      messageVi: "Khi chọn Option B/D cho :57:, bắt buộc nhập tên & chi nhánh/địa chỉ Ngân hàng thụ hưởng.",
      messageEn: "Account With Institution name is required for Option B/D.",
    });
  }

  // Optional :56A: Intermediary BIC check
  if (input.intermediaryBankBic?.trim() && !isValidSwiftBic(input.intermediaryBankBic)) {
    violations.push({
      fieldPath: "intermediaryBankBic",
      fieldLabel: "NH trung gian BIC (:56A:)",
      code: "TTR_INVALID_56A_BIC",
      severity: "CRITICAL",
      messageVi: `Mã SWIFT BIC ngân hàng trung gian (:56A: "${input.intermediaryBankBic}") không hợp lệ.`,
      messageEn: `Intermediary bank SWIFT BIC (:56A: "${input.intermediaryBankBic}") is invalid.`,
    });
  }

  // Rule 7: :72: Sender to Receiver Info prefix check (/REC/, /ACC/, /BNF/)
  const info72 = input.senderToReceiverInfo?.trim() ?? "";
  if (
    info72.length > 0 &&
    !info72.startsWith("/REC/") &&
    !info72.startsWith("/ACC/") &&
    !info72.startsWith("/BNF/")
  ) {
    violations.push({
      fieldPath: "senderToReceiverInfo",
      fieldLabel: "Thông tin gửi NH (:72:)",
      code: "TTR_72_INVALID_PREFIX",
      severity: "CRITICAL",
      messageVi: "Trường :72: bắt buộc mở đầu bằng tiền tố chuẩn SWIFT: /REC/, /ACC/ hoặc /BNF/.",
      messageEn: "Field :72: must begin with a standard codeword: /REC/, /ACC/, or /BNF/.",
    });
  }

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    derived: {
      commissionCode: meta.commissionCode,
      effectiveCommissionMinor,
      effectiveCableMinor,
      totalChargeMinor,
      vatMinor,
      totalFeeWithVatMinor,
      instructedAmount33BMinor,
      interbankSettle32AMinor,
      senderCharges71FMinor,
    },
  };
}
