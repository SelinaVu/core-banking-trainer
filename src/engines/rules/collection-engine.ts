import { addDaysIso, diffDaysIso } from "@/engines/rules/ucp600-engine";
import { isValidSwiftBic } from "@/engines/swift/mt700-generator";
import { convertToVndMinor } from "@/lib/money";

export type CollectionType = "DP" | "DA";
export type RemittingType = "A" | "B" | "C";
export type CollectionChargeParty = "A" | "AC" | "B" | "BC";

export interface CollectionViolation {
  code: string;
  fieldPath: string;
  severity: "CRITICAL" | "WARNING";
  messageVi: string;
  messageEn: string;
}

export interface CollectionRegisterInput {
  collectionType: CollectionType;
  remittingType: RemittingType;
  remittingBankBic?: string;
  remittingBankName: string;
  remittingBankRef: string;
  drawerCustomerNo?: string;
  drawerName: string;
  drawerAddress: string;
  currency: string;
  amountMinor: bigint;
  docsReceivedDate: string;
  maturityDate: string;
  tenor: string;
  invoiceNo: string;
  waiveCharges: boolean;
  amortCharges: boolean;
  adviseFeeMinor: bigint;
  cableFeeMinor: bigint;
}

export interface CollectionRegisterResult {
  valid: boolean;
  violations: CollectionViolation[];
  derived: {
    tracerDate: string;
    effectiveMaturityDate: string;
    effectiveTenor: string;
    feeSubtotalMinor: bigint;
    vatMinor: bigint;
    totalFeeWithVatMinor: bigint;
  };
}

/**
 * Pure domain validator for Inward Documentary Collection Registration (COL-REG — SPEC 04 §2.1 & §4).
 */
export function validateCollectionRegister(
  input: CollectionRegisterInput,
): CollectionRegisterResult {
  const violations: CollectionViolation[] = [];

  if (input.amountMinor <= 0n) {
    violations.push({
      code: "SPEC04_INVALID_AMOUNT",
      fieldPath: "amountDisplay",
      severity: "CRITICAL",
      messageVi: "Trị giá bộ chứng từ nhờ thu phải lớn hơn 0.",
      messageEn: "Collection amount must be strictly positive.",
    });
  }

  // SPEC 04 §2.1 #4.1 & §4: Drawer (Exporter) has no CIF at Collecting Bank -> MUST be left blank
  if (input.drawerCustomerNo && input.drawerCustomerNo.trim().length > 0) {
    violations.push({
      code: "SPEC04_DRAWER_CIF_FORBIDDEN",
      fieldPath: "drawerCustomerNo",
      severity: "CRITICAL",
      messageVi:
        "Sai quy định SPEC 04 (#4.1): Phải bỏ trống Drawer Cus No vì Bên đòi tiền (Nhà XK) không có mã CIF tại NH thu hộ.",
      messageEn:
        "SPEC 04 #4.1 violation: Drawer Cus No must be left blank (Exporter has no CIF at collecting bank).",
    });
  }

  // Remitting Type A requires valid SWIFT BIC; B/C require full bank name/address
  if (input.remittingType === "A") {
    if (!input.remittingBankBic || !isValidSwiftBic(input.remittingBankBic)) {
      violations.push({
        code: "SPEC04_INVALID_REMITTING_BIC",
        fieldPath: "remittingBankBic",
        severity: "CRITICAL",
        messageVi: "Remitting Type A bắt buộc nhập mã SWIFT BIC Ngân hàng nhờ thu hợp lệ (8 hoặc 11 ký tự).",
        messageEn: "Remitting Type A requires a valid ISO 9362 SWIFT BIC (8 or 11 characters).",
      });
    }
  } else if (!input.remittingBankName || input.remittingBankName.trim().length < 3) {
    violations.push({
      code: "SPEC04_MISSING_REMITTING_NAME",
      fieldPath: "remittingBankName",
      severity: "CRITICAL",
      messageVi: `Remitting Type ${input.remittingType} bắt buộc nhập tên & địa chỉ Ngân hàng nhờ thu.`,
      messageEn: `Remitting Type ${input.remittingType} requires Remitting Bank name & address.`,
    });
  }

  // SPEC 04 §2.1 Tab 3 & §4: Collection fees are NEVER amortized
  if (input.amortCharges) {
    violations.push({
      code: "SPEC04_AMORT_NOT_ALLOWED",
      fieldPath: "amortCharges",
      severity: "CRITICAL",
      messageVi: "Sai quy định SPEC 04: Nghiệp vụ Nhờ thu nhập khẩu bắt buộc chọn Amort Charges = NO.",
      messageEn: "SPEC 04 violation: Documentary Collection fees must have Amort Charges = NO.",
    });
  }

  const effectiveMaturityDate =
    input.collectionType === "DP"
      ? input.docsReceivedDate
      : input.maturityDate || addDaysIso(input.docsReceivedDate, 30);

  if (
    input.collectionType === "DA" &&
    diffDaysIso(input.docsReceivedDate, effectiveMaturityDate) < 0
  ) {
    violations.push({
      code: "SPEC04_MATURITY_BEFORE_RECEIVED",
      fieldPath: "maturityDate",
      severity: "CRITICAL",
      messageVi: "Ngày đáo hạn (Maturity Date) của BCT D/A không được nhỏ hơn Ngày nhận BCT.",
      messageEn: "D/A Maturity Date cannot be earlier than Docs Received Date.",
    });
  }

  if (!input.drawerAddress || input.drawerAddress.trim().length < 5) {
    violations.push({
      code: "SPEC04_DRAWER_ADDRESS_SHORT",
      fieldPath: "drawerAddress",
      severity: "WARNING",
      messageVi:
        "Địa chỉ Bên đòi tiền (Drawer) đang quá ngắn — nếu thanh toán bằng MT103 về sau sẽ phải tu chỉnh bổ sung địa chỉ.",
      messageEn: "Drawer address is brief; full address will be required if paying via MT103.",
    });
  }

  const effectiveTenor =
    input.tenor.trim() || (input.collectionType === "DP" ? "AT SIGHT" : "30 DAYS SIGHT");
  const tracerDate = addDaysIso(input.docsReceivedDate, 30);

  const feeSubtotalMinor = input.waiveCharges ? 0n : input.adviseFeeMinor + input.cableFeeMinor;
  const vatMinor = (feeSubtotalMinor * 10n) / 100n;
  const totalFeeWithVatMinor = feeSubtotalMinor + vatMinor;

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    derived: {
      tracerDate,
      effectiveMaturityDate,
      effectiveTenor,
      feeSubtotalMinor,
      vatMinor,
      totalFeeWithVatMinor,
    },
  };
}

export interface CollectionAmendInput {
  originalType: CollectionType;
  requestedType?: CollectionType;
  oldOutstandingMinor: bigint;
  newAmountMinor: bigint;
  waiveCharges: boolean;
  amortCharges: boolean;
  amendFeeMinor: bigint;
  cableFeeMinor: bigint;
}

export interface CollectionAmendResult {
  valid: boolean;
  violations: CollectionViolation[];
  offBalanceDeltaMinor: bigint;
  feeSubtotalMinor: bigint;
  vatMinor: bigint;
  totalFeeWithVatMinor: bigint;
}

/**
 * Pure domain validator for Collection Amendment (COL-AMD — SPEC 04 §2.2 & §4).
 * Strictly forbids switching DP <-> DA in Amend.
 */
export function validateCollectionAmend(input: CollectionAmendInput): CollectionAmendResult {
  const violations: CollectionViolation[] = [];

  if (input.requestedType && input.requestedType !== input.originalType) {
    violations.push({
      code: "SPEC04_DP_DA_SWITCH_FORBIDDEN",
      fieldPath: "collectionType",
      severity: "CRITICAL",
      messageVi:
        "Cấm đổi loại nhờ thu giữa DP ↔ DA khi Tu chỉnh (COL-AMD). Bắt buộc Hủy BCT cũ (COL-CAN) và Khai báo mới (COL-REG).",
      messageEn:
        "Switching between DP and DA is forbidden in Amend. You must Cancel (COL-CAN) and Register a new Collection.",
    });
  }

  if (input.newAmountMinor <= 0n) {
    violations.push({
      code: "SPEC04_INVALID_NEW_AMOUNT",
      fieldPath: "newAmountDisplay",
      severity: "CRITICAL",
      messageVi: "Trị giá BCT sau tu chỉnh phải lớn hơn 0.",
      messageEn: "Amended collection amount must be greater than 0.",
    });
  }

  if (input.amortCharges) {
    violations.push({
      code: "SPEC04_AMORT_NOT_ALLOWED",
      fieldPath: "amortCharges",
      severity: "CRITICAL",
      messageVi: "Phí tu chỉnh Nhờ thu bắt buộc chọn Amort Charges = NO.",
      messageEn: "Collection amendment fees must have Amort Charges = NO.",
    });
  }

  const offBalanceDeltaMinor = input.newAmountMinor - input.oldOutstandingMinor;
  const feeSubtotalMinor = input.waiveCharges ? 0n : input.amendFeeMinor + input.cableFeeMinor;
  const vatMinor = (feeSubtotalMinor * 10n) / 100n;

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    offBalanceDeltaMinor,
    feeSubtotalMinor,
    vatMinor,
    totalFeeWithVatMinor: feeSubtotalMinor + vatMinor,
  };
}

export interface CollectionAcceptInput {
  collectionType: CollectionType;
  valueDate: string;
  maturityDate: string;
  waiveCharges: boolean;
  amortCharges: boolean;
  acceptFeeMinor: bigint;
  cableFeeMinor: bigint;
}

export interface CollectionAcceptResult {
  valid: boolean;
  violations: CollectionViolation[];
  feeSubtotalMinor: bigint;
  vatMinor: bigint;
  totalFeeWithVatMinor: bigint;
}

/**
 * Pure domain validator for D/A Acceptance (COL-ACC / MT412 — SPEC 04 §2.4).
 */
export function validateCollectionAccept(input: CollectionAcceptInput): CollectionAcceptResult {
  const violations: CollectionViolation[] = [];

  if (input.collectionType !== "DA") {
    violations.push({
      code: "SPEC04_ACCEPT_DA_ONLY",
      fieldPath: "collectionType",
      severity: "CRITICAL",
      messageVi: "Nghiệp vụ Chấp nhận hối phiếu (COL-ACC / MT412) chỉ áp dụng cho BCT Trả chậm (DA).",
      messageEn: "Acceptance (COL-ACC / MT412) applies only to D/A collections.",
    });
  }

  if (diffDaysIso(input.valueDate, input.maturityDate) < 0) {
    violations.push({
      code: "SPEC04_MATURITY_IN_PAST",
      fieldPath: "maturityDate",
      severity: "CRITICAL",
      messageVi: "Ngày đáo hạn chấp nhận (Maturity Date) không được nhỏ hơn ngày nghiệp vụ hiện tại.",
      messageEn: "Acceptance Maturity Date cannot be earlier than current business date.",
    });
  }

  if (input.amortCharges) {
    violations.push({
      code: "SPEC04_AMORT_NOT_ALLOWED",
      fieldPath: "amortCharges",
      severity: "CRITICAL",
      messageVi: "Phí chấp nhận D/A bắt buộc chọn Amort Charges = NO.",
      messageEn: "D/A acceptance fees must have Amort Charges = NO.",
    });
  }

  const feeSubtotalMinor = input.waiveCharges ? 0n : input.acceptFeeMinor + input.cableFeeMinor;
  const vatMinor = (feeSubtotalMinor * 10n) / 100n;

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    feeSubtotalMinor,
    vatMinor,
    totalFeeWithVatMinor: feeSubtotalMinor + vatMinor,
  };
}

export interface CollectionPaymentInput {
  drawingAmountMinor: bigint;
  remainingOffBalanceMinor: bigint;
  waiveCharges: boolean;
  amortCharges: boolean;
  partyBPaymentFeeMinor: bigint;
  partyBCableFeeMinor: bigint;
  partyAFeeMinor: bigint;
  createMt103: boolean;
  drawerName: string;
  drawerAddress: string;
  beneficiaryBankBic: string;
}

export interface CollectionPaymentResult {
  valid: boolean;
  violations: CollectionViolation[];
  derived: {
    drawingAmountMinor: bigint;
    partyBPaymentFeeMinor: bigint;
    partyBCableFeeMinor: bigint;
    partyBSubtotalMinor: bigint;
    partyBVatMinor: bigint;
    partyBTotalMinor: bigint;
    proceedsRemitted33AMinor: bigint;
    partyAFeeMinor: bigint;
    partyAVatMinor: bigint;
    partyATotalMinor: bigint;
    offBalanceReleaseMinor: bigint;
    nextRemainingOffBalanceMinor: bigint;
  };
}

/**
 * Pure calculation & validation for Collection Payment (COL-PAY — SPEC 04 §2.5.3 & COL-002):
 * MT400 :32A: = Drawing Amount
 * MT400 :33A: = MT202 :32A: = Drawing Amount - Party B Fees * 1.10 (incl. 10% VAT)
 */
export function computeCollectionPayment(
  input: CollectionPaymentInput,
): CollectionPaymentResult {
  const violations: CollectionViolation[] = [];

  if (input.drawingAmountMinor <= 0n) {
    violations.push({
      code: "SPEC04_INVALID_DRAWING",
      fieldPath: "drawingAmountDisplay",
      severity: "CRITICAL",
      messageVi: "Số tiền thanh toán BCT phải lớn hơn 0.",
      messageEn: "Drawing amount must be strictly positive.",
    });
  }

  if (input.drawingAmountMinor > input.remainingOffBalanceMinor) {
    violations.push({
      code: "SPEC04_EXCEEDS_OUTSTANDING",
      fieldPath: "drawingAmountDisplay",
      severity: "CRITICAL",
      messageVi: "Số tiền thanh toán vượt quá số dư ngoại bảng còn lại của BCT nhờ thu.",
      messageEn: "Drawing amount exceeds remaining collection off-balance outstanding.",
    });
  }

  if (!isValidSwiftBic(input.beneficiaryBankBic)) {
    violations.push({
      code: "SPEC04_INVALID_BEN_BANK_BIC",
      fieldPath: "beneficiaryBankBic",
      severity: "CRITICAL",
      messageVi: "Mã SWIFT BIC Ngân hàng nhận tiền (:58A: MT202) không hợp lệ.",
      messageEn: "Beneficiary bank SWIFT BIC (:58A: MT202) is invalid.",
    });
  }

  if (input.amortCharges) {
    violations.push({
      code: "SPEC04_AMORT_NOT_ALLOWED",
      fieldPath: "amortCharges",
      severity: "CRITICAL",
      messageVi: "Phí thanh toán Nhờ thu bắt buộc chọn Amort Charges = NO.",
      messageEn: "Collection payment fees must have Amort Charges = NO.",
    });
  }

  if (
    input.createMt103 &&
    (!input.drawerName.trim() || input.drawerAddress.trim().length < 5)
  ) {
    violations.push({
      code: "SPEC04_MT103_MISSING_DRAWER_ADDR",
      fieldPath: "createMt103",
      severity: "CRITICAL",
      messageVi:
        "Chọn Create MT103 = YES nhưng thông tin Bên đòi tiền (:59: Tên/Địa chỉ) chưa đầy đủ. Phải quay lại COL-AMD tu chỉnh trước!",
      messageEn:
        "Create MT103 = YES requires full Drawer name & address for :59:. Amend collection via COL-AMD first.",
    });
  }

  const effBPay = input.waiveCharges ? 0n : input.partyBPaymentFeeMinor;
  const effBCable = input.waiveCharges ? 0n : input.partyBCableFeeMinor;
  const partyBSubtotalMinor = effBPay + effBCable;
  const partyBVatMinor = (partyBSubtotalMinor * 10n) / 100n;
  const partyBTotalMinor = partyBSubtotalMinor + partyBVatMinor;

  const effAFee = input.waiveCharges ? 0n : input.partyAFeeMinor;
  const partyAVatMinor = (effAFee * 10n) / 100n;
  const partyATotalMinor = effAFee + partyAVatMinor;

  if (!input.waiveCharges && partyBTotalMinor >= input.drawingAmountMinor) {
    violations.push({
      code: "SPEC04_FEE_EXCEEDS_DRAWING",
      fieldPath: "partyBPaymentFeeDisplay",
      severity: "CRITICAL",
      messageVi: "Tổng phí bên B (kèm VAT 10%) không được lớn hơn hoặc bằng số tiền thanh toán BCT.",
      messageEn: "Party B charges plus VAT cannot exceed or equal drawing amount.",
    });
  }

  const proceedsRemitted33AMinor =
    input.drawingAmountMinor > partyBTotalMinor
      ? input.drawingAmountMinor - partyBTotalMinor
      : 0n;

  const offBalanceReleaseMinor =
    input.drawingAmountMinor <= input.remainingOffBalanceMinor
      ? input.drawingAmountMinor
      : input.remainingOffBalanceMinor;

  const nextRemainingOffBalanceMinor =
    input.remainingOffBalanceMinor > offBalanceReleaseMinor
      ? input.remainingOffBalanceMinor - offBalanceReleaseMinor
      : 0n;

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    derived: {
      drawingAmountMinor: input.drawingAmountMinor,
      partyBPaymentFeeMinor: effBPay,
      partyBCableFeeMinor: effBCable,
      partyBSubtotalMinor,
      partyBVatMinor,
      partyBTotalMinor,
      proceedsRemitted33AMinor,
      partyAFeeMinor: effAFee,
      partyAVatMinor,
      partyATotalMinor,
      offBalanceReleaseMinor,
      nextRemainingOffBalanceMinor,
    },
  };
}

export interface SpotFxInput {
  buyCurrency: "VND";
  sellCurrency: "USD" | "EUR" | "JPY";
  sellAmountMinor: bigint;
  rateVndPerUnit: bigint;
}

export interface SpotFxResult {
  valid: boolean;
  error?: string;
  buyAmountVndMinor: bigint;
  sellAmountMinor: bigint;
}

/**
 * Pure Spot FX calculation for TF-FX (SPEC 04 §2.5.1 & COL-002):
 * Bank buys VND from customer and sells FCY (USD/EUR/JPY):
 * Buy Amount (VND) = Sell Amount (FCY) * Rate
 */
export function computeSpotFx(input: SpotFxInput): SpotFxResult {
  if (input.sellAmountMinor <= 0n) {
    return {
      valid: false,
      error: "Số tiền ngoại tệ bán (Sell Amount) phải lớn hơn 0.",
      buyAmountVndMinor: 0n,
      sellAmountMinor: 0n,
    };
  }
  if (input.rateVndPerUnit <= 0n) {
    return {
      valid: false,
      error: "Tỷ giá bán ngoại tệ (Rate) phải lớn hơn 0.",
      buyAmountVndMinor: 0n,
      sellAmountMinor: input.sellAmountMinor,
    };
  }

  const buyAmountVndMinor = convertToVndMinor(
    input.sellAmountMinor,
    input.sellCurrency,
    input.rateVndPerUnit,
  );

  if (buyAmountVndMinor <= 0n) {
    return {
      valid: false,
      error: "Giá trị quy đổi VND phải lớn hơn 0.",
      buyAmountVndMinor: 0n,
      sellAmountMinor: input.sellAmountMinor,
    };
  }

  return {
    valid: true,
    buyAmountVndMinor,
    sellAmountMinor: input.sellAmountMinor,
  };
}
