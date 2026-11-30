import { isValidSwiftBic } from "@/engines/swift/mt700-generator";

export type LcTypeCode = "ILCP" | "ILCD" | "ILCA" | "ILCM" | "ILCS" | "ILCU";
export type AvailableByCode =
  | "PAYMENT"
  | "DEF PAYMENT"
  | "ACCEPTANCE"
  | "MIXED PYMT"
  | "NEGOTIATION";

export const LC_TYPE_META: Record<
  LcTypeCode,
  {
    code: LcTypeCode;
    labelVi: string;
    labelEn: string;
    expectedAvailableBy: AvailableByCode;
    requiresDraft: boolean;
  }
> = {
  ILCP: {
    code: "ILCP",
    labelVi: "L/C thanh toán ngay (Sight Payment)",
    labelEn: "Import L/C — Sight Payment",
    expectedAvailableBy: "PAYMENT",
    requiresDraft: false,
  },
  ILCD: {
    code: "ILCD",
    labelVi: "L/C trả chậm (Deferred Payment)",
    labelEn: "Import L/C — Deferred Payment",
    expectedAvailableBy: "DEF PAYMENT",
    requiresDraft: false,
  },
  ILCA: {
    code: "ILCA",
    labelVi: "L/C chấp nhận (Acceptance)",
    labelEn: "Import L/C — Acceptance",
    expectedAvailableBy: "ACCEPTANCE",
    requiresDraft: true,
  },
  ILCM: {
    code: "ILCM",
    labelVi: "L/C hỗn hợp (Mixed Payment)",
    labelEn: "Import L/C — Mixed Payment",
    expectedAvailableBy: "MIXED PYMT",
    requiresDraft: false,
  },
  ILCS: {
    code: "ILCS",
    labelVi: "L/C thương lượng trả ngay (Sight Negotiation)",
    labelEn: "Import L/C — Sight Negotiation",
    expectedAvailableBy: "NEGOTIATION",
    requiresDraft: false,
  },
  ILCU: {
    code: "ILCU",
    labelVi: "L/C thương lượng trả chậm (Usance Negotiation)",
    labelEn: "Import L/C — Usance Negotiation",
    expectedAvailableBy: "NEGOTIATION",
    requiresDraft: true,
  },
};

export interface Ucp600Violation {
  fieldPath: string;
  fieldLabel: string;
  code: string;
  severity: "CRITICAL" | "WARNING";
  messageVi: string;
  messageEn: string;
}

export interface ImportLcValidationInput {
  lcType: LcTypeCode;
  currency: string;
  amountMinor: bigint;
  tolerancePlusPct: number;
  toleranceMinusPct: number;
  issuingDate: string; // YYYY-MM-DD
  latestShipmentDate: string; // YYYY-MM-DD (:44C:)
  expiryDate: string; // YYYY-MM-DD (:31D:)
  expiryPlace: string;
  advisingBankBic: string;
  availableBy: AvailableByCode;
  draftsAt?: string;
  presentationDays?: number;
  provPercent: number;
  generateMt740: boolean;
  reimbursingBankOption?: "A" | "B" | "D";
  reimbursingBankBic?: string;
  reimbursingBankName?: string;
  waiveCharges: boolean;
  amortCharges: boolean;
  openChargeMinor: bigint;
  cableChargeMinor: bigint;
}

export interface ImportLcDerivedValues {
  validityDays: number;
  presentationGapDays: number;
  contingentExpiryDate: string;
  requiresAmortization: boolean;
  amortMonths: number;
  marginAmountMinor: bigint;
  loanPrincipalMinor: bigint;
  offBalanceCommitmentMinor: bigint;
  vatMinor: bigint;
  totalChargeMinor: bigint;
  expectedAvailableBy: AvailableByCode;
}

export interface ImportLcValidationResult {
  valid: boolean;
  violations: Ucp600Violation[];
  derived: ImportLcDerivedValues;
}

function parseUtcDate(isoDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

/**
 * Adds a signed number of calendar days to a YYYY-MM-DD date string using UTC.
 */
export function addDaysIso(isoDate: string, days: number): string {
  const dt = parseUtcDate(isoDate);
  if (!dt) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns (endIso - startIso) in whole calendar days.
 */
export function diffDaysIso(startIso: string, endIso: string): number {
  const start = parseUtcDate(startIso);
  const end = parseUtcDate(endIso);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

/**
 * SPEC 05 Rule: Contingent Expiry Date === Expiry Date + 15 calendar days.
 */
export function computeContingentExpiryDate(expiryDate: string): string {
  return addDaysIso(expiryDate, 15);
}

/**
 * Counts how many calendar month-end boundaries are crossed when moving
 * strictly forward from `fromIso` to `toIso`.
 * E.g. 2026-11-26 -> 2026-12-01 crosses Nov->Dec = 1.
 * E.g. 2026-11-26 -> 2026-11-30 crosses 0 (month end completes on Dec 1 or next month).
 */
export function countMonthEndCrossings(fromIso: string, toIso: string): number {
  const from = parseUtcDate(fromIso);
  const to = parseUtcDate(toIso);
  if (!from || !to || to <= from) return 0;

  const fromMonthIndex = from.getUTCFullYear() * 12 + from.getUTCMonth();
  const toMonthIndex = to.getUTCFullYear() * 12 + to.getUTCMonth();
  return Math.max(0, toMonthIndex - fromMonthIndex);
}

/**
 * Computes default L/C open charge (0.15%, minimum 50 USD/EUR in minor units)
 * and cable charge (30 USD/EUR in minor units).
 */
export function computeDefaultLcCharges(
  amountMinor: bigint,
  currency: string,
): { openChargeMinor: bigint; cableChargeMinor: bigint } {
  const scale = currency.toUpperCase() === "VND" || currency.toUpperCase() === "JPY" ? 1n : 100n;
  const minOpen = 50n * scale;
  const calculatedOpen = (amountMinor * 15n) / 10000n; // 0.15%
  const openChargeMinor = calculatedOpen > minOpen ? calculatedOpen : minOpen;
  const cableChargeMinor = 30n * scale;
  return { openChargeMinor, cableChargeMinor };
}

/**
 * Pure UCP 600 & SPEC 05 validation engine for Import L/C Issuance (LC-ISS).
 */
export function validateImportLcUcp600(
  input: ImportLcValidationInput,
): ImportLcValidationResult {
  const violations: Ucp600Violation[] = [];
  const meta = LC_TYPE_META[input.lcType];

  const validityDays = diffDaysIso(input.issuingDate, input.expiryDate);
  const presentationGapDays = diffDaysIso(input.latestShipmentDate, input.expiryDate);
  const contingentExpiryDate = computeContingentExpiryDate(input.expiryDate);
  const requiresAmortization = validityDays > 30;
  const amortMonths = Math.max(1, Math.ceil(Math.max(validityDays, 1) / 30));

  const safeProv = Math.max(0, Math.min(100, Math.round(input.provPercent)));
  const safeTolPlus = Math.max(0, Math.min(99, Math.round(input.tolerancePlusPct)));

  const marginAmountMinor = (input.amountMinor * BigInt(safeProv)) / 100n;
  const loanPrincipalMinor =
    input.amountMinor > marginAmountMinor ? input.amountMinor - marginAmountMinor : 0n;
  const offBalanceCommitmentMinor =
    (input.amountMinor * BigInt(100 + safeTolPlus)) / 100n;

  const effectiveOpen = input.waiveCharges ? 0n : input.openChargeMinor;
  const effectiveCable = input.waiveCharges ? 0n : input.cableChargeMinor;
  const feeSubtotal = effectiveOpen + effectiveCable;
  const vatMinor = (feeSubtotal * 10n) / 100n;
  const totalChargeMinor = feeSubtotal + vatMinor;

  // 1. Amount > 0
  if (input.amountMinor <= 0n) {
    violations.push({
      fieldPath: "amountDisplay",
      fieldLabel: "Trị giá L/C (:32B:)",
      code: "UCP600_INVALID_AMOUNT",
      severity: "CRITICAL",
      messageVi: "Trị giá L/C (:32B:) bắt buộc lớn hơn 0.",
      messageEn: "Documentary credit amount (:32B:) must be greater than 0.",
    });
  }

  // 2. Tolerance 39A bounds
  if (
    input.tolerancePlusPct < 0 ||
    input.tolerancePlusPct > 99 ||
    input.toleranceMinusPct < 0 ||
    input.toleranceMinusPct > 99
  ) {
    violations.push({
      fieldPath: "tolerancePlusPct",
      fieldLabel: "Dung sai (:39A:)",
      code: "UCP600_INVALID_39A",
      severity: "CRITICAL",
      messageVi: "Dung sai :39A: phải nằm trong khoảng 0% – 99%.",
      messageEn: "Tolerance :39A: must be between 0% and 99%.",
    });
  }

  // 3. Margin ratio 0..100
  if (input.provPercent < 0 || input.provPercent > 100) {
    violations.push({
      fieldPath: "provPercent",
      fieldLabel: "Tỷ lệ ký quỹ (Prov %)",
      code: "INVALID_PROV_PERCENT",
      severity: "CRITICAL",
      messageVi: "Tỷ lệ ký quỹ phát hành phải từ 0% đến 100%.",
      messageEn: "Provision margin percentage must be between 0% and 100%.",
    });
  }

  // 4. Expiry Date > Issuing Date
  if (validityDays <= 0) {
    violations.push({
      fieldPath: "expiryDate",
      fieldLabel: "Ngày hết hiệu lực (:31D:)",
      code: "UCP600_EXPIRY_BEFORE_ISSUE",
      severity: "CRITICAL",
      messageVi: `Ngày hết hiệu lực (:31D: ${input.expiryDate}) phải lớn hơn ngày phát hành (:31C: ${input.issuingDate}).`,
      messageEn: `Expiry Date (:31D: ${input.expiryDate}) must be after Issuing Date (:31C: ${input.issuingDate}).`,
    });
  }

  // 5. Latest Shipment Date (44C) <= Expiry Date (31D)
  if (presentationGapDays < 0) {
    violations.push({
      fieldPath: "latestShipmentDate",
      fieldLabel: "Ngày giao hàng muộn nhất (:44C:)",
      code: "UCP600_44C_AFTER_31D",
      severity: "CRITICAL",
      messageVi: `Vi phạm UCP 600: Ngày giao hàng muộn nhất (:44C: ${input.latestShipmentDate}) không được sau Ngày hết hạn (:31D: ${input.expiryDate}).`,
      messageEn: `UCP 600 Violation: Latest Shipment Date (:44C: ${input.latestShipmentDate}) cannot be after Expiry Date (:31D: ${input.expiryDate}).`,
    });
  } else if (presentationGapDays < 21) {
    violations.push({
      fieldPath: "expiryDate",
      fieldLabel: "Khoảng cách xuất trình (:44C: → :31D:)",
      code: "UCP600_ART14C_SHORT_PERIOD",
      severity: "WARNING",
      messageVi: `Cảnh báo UCP 600 Điều 14c: Khoảng cách xuất trình chứng từ chỉ ${presentationGapDays} ngày (< 21 ngày tiêu chuẩn).`,
      messageEn: `UCP 600 Art. 14c Warning: Presentation window is only ${presentationGapDays} days (< 21 standard days).`,
    });
  }

  // 6. Latest Shipment Date before Issuing Date warning
  if (diffDaysIso(input.issuingDate, input.latestShipmentDate) < 0) {
    violations.push({
      fieldPath: "latestShipmentDate",
      fieldLabel: "Ngày giao hàng muộn nhất (:44C:)",
      code: "UCP600_44C_BEFORE_ISSUE",
      severity: "WARNING",
      messageVi: `Ngày giao hàng muộn nhất (:44C:) đang nhỏ hơn ngày phát hành L/C (:31C: ${input.issuingDate}).`,
      messageEn: `Latest Shipment Date (:44C:) precedes L/C Issuing Date (:31C: ${input.issuingDate}).`,
    });
  }

  // 7. L/C Type <-> MT700 :41D: By consistency
  if (input.availableBy !== meta.expectedAvailableBy) {
    violations.push({
      fieldPath: "availableBy",
      fieldLabel: "Available By (:41D:)",
      code: "UCP600_LC_TYPE_41D_MISMATCH",
      severity: "CRITICAL",
      messageVi: `Loại L/C ${input.lcType} bắt buộc :41D: Available By = "${meta.expectedAvailableBy}" (hiện chọn "${input.availableBy}").`,
      messageEn: `L/C Type ${input.lcType} requires :41D: Available By = "${meta.expectedAvailableBy}" (got "${input.availableBy}").`,
    });
  }

  // 8. Drafts :42C: required for Acceptance / Usance Negotiation
  if (meta.requiresDraft && !input.draftsAt?.trim()) {
    violations.push({
      fieldPath: "draftsAt",
      fieldLabel: "Kỳ hạn Hối phiếu (:42C:)",
      code: "UCP600_MISSING_42C",
      severity: "WARNING",
      messageVi: `Loại L/C ${input.lcType} nên khai báo kỳ hạn hối phiếu ở tag :42C: (VD: 90 DAYS FROM B/L DATE).`,
      messageEn: `L/C Type ${input.lcType} should specify Drafts At (:42C:, e.g. 90 DAYS FROM B/L DATE).`,
    });
  }

  // 9. Advising Bank SWIFT BIC validation
  if (!isValidSwiftBic(input.advisingBankBic)) {
    violations.push({
      fieldPath: "advisingBankBic",
      fieldLabel: "NH Thông báo BIC (:57A:)",
      code: "SWIFT_INVALID_ADVISING_BIC",
      severity: "CRITICAL",
      messageVi: `Mã SWIFT BIC NH thông báo "${input.advisingBankBic}" không hợp lệ (yêu cầu 8 hoặc 11 ký tự chuẩn ISO 9362).`,
      messageEn: `Advising Bank SWIFT BIC "${input.advisingBankBic}" is invalid (must be 8 or 11 ISO 9362 characters).`,
    });
  }

  // 10. MT740 requires Reimbursing Bank (SPEC 05 Section 2.1 Tab 3)
  if (input.generateMt740) {
    const opt = input.reimbursingBankOption ?? "A";
    if (opt === "A") {
      if (!isValidSwiftBic(input.reimbursingBankBic ?? "")) {
        violations.push({
          fieldPath: "reimbursingBankBic",
          fieldLabel: "NH Bồi hoàn BIC (:53A: / MT740)",
          code: "MT740_INVALID_REIMBURSING_BIC",
          severity: "CRITICAL",
          messageVi: "Khi bật Generate MT740 với Option A, bắt buộc nhập mã SWIFT BIC hợp lệ của Ngân hàng Bồi hoàn.",
          messageEn: "When Generate MT740 is enabled with Option A, a valid Reimbursing Bank BIC is required.",
        });
      }
    } else if (!input.reimbursingBankName?.trim()) {
      violations.push({
        fieldPath: "reimbursingBankName",
        fieldLabel: "Tên NH Bồi hoàn (MT740)",
        code: "MT740_MISSING_REIMBURSING_NAME",
        severity: "CRITICAL",
        messageVi: "Khi bật Generate MT740 với Option B/D, bắt buộc nhập tên Ngân hàng Bồi hoàn.",
        messageEn: "When Generate MT740 is enabled with Option B/D, Reimbursing Bank Name is required.",
      });
    }
  }

  // 11. SPEC 05 Amortization Rule: validity > 30 days -> Amort Charges MUST be YES for Open Charge
  if (
    requiresAmortization &&
    !input.waiveCharges &&
    input.openChargeMinor > 0n &&
    !input.amortCharges
  ) {
    violations.push({
      fieldPath: "amortCharges",
      fieldLabel: "Phân bổ phí (Amort Charges)",
      code: "SPEC05_AMORT_REQUIRED",
      severity: "CRITICAL",
      messageVi: `L/C có hiệu lực ${validityDays} ngày (> 30 ngày): Bắt buộc bật Amort Charges = YES để hạch toán phí phát hành vào TK 4881 chờ phân bổ qua EOD.`,
      messageEn: `L/C validity is ${validityDays} days (> 30d): Amort Charges MUST be YES so open charge posts to GL 4881 for monthly EOD amortization.`,
    });
  }

  const hasCritical = violations.some((v) => v.severity === "CRITICAL");

  return {
    valid: !hasCritical,
    violations,
    derived: {
      validityDays,
      presentationGapDays,
      contingentExpiryDate,
      requiresAmortization,
      amortMonths,
      marginAmountMinor,
      loanPrincipalMinor,
      offBalanceCommitmentMinor,
      vatMinor,
      totalChargeMinor,
      expectedAvailableBy: meta.expectedAvailableBy,
    },
  };
}

/**
 * Adds N banking working days (Mon-Fri, excluding Sat/Sun) to an ISO YYYY-MM-DD date.
 * Used for UCP 600 Art. 14b Trace Date (5 banking days after receipt of documents).
 */
export function addBankingDaysIso(isoDate: string, bankingDays: number): string {
  const dt = parseUtcDate(isoDate);
  if (!dt || bankingDays <= 0) return isoDate;
  let added = 0;
  while (added < bankingDays) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const dow = dt.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      added += 1;
    }
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * SPEC 05 Section 2.2 Supplemental Margin Provision Formula:
 * Supplemental Provision = Drawing Amount - (Drawing Amount * Prov%)
 */
export function computeSupplementalProvisionMinor(
  drawingAmountMinor: bigint,
  provPercent: number,
): { allocatedInitialMarginMinor: bigint; supplementalProvisionMinor: bigint } {
  const safeProv = Math.max(0, Math.min(100, Math.round(provPercent)));
  const allocatedInitialMarginMinor = (drawingAmountMinor * BigInt(safeProv)) / 100n;
  const supplementalProvisionMinor =
    drawingAmountMinor > allocatedInitialMarginMinor
      ? drawingAmountMinor - allocatedInitialMarginMinor
      : 0n;
  return { allocatedInitialMarginMinor, supplementalProvisionMinor };
}

export interface LcDocumentValidationInput {
  lcAmountMinor: bigint;
  lcRemainingOffBalanceMinor: bigint;
  tolerancePlusPct: number;
  latestShipmentDate: string; // :44C:
  expiryDate: string; // :31D:
  presentationDays: number; // :48: (default 21)
  partialShipments: "ALLOWED" | "NOT ALLOWED";
  existingDrawingsCount: number;
  documentAmountMinor: bigint;
  shipmentDate: string;
  docsReceivedDate: string;
}

export interface LcDocumentDiscrepancy {
  code: string;
  fieldPath: string;
  messageVi: string;
  messageEn: string;
}

export interface LcDocumentValidationResult {
  isClean: boolean;
  discrepancies: LcDocumentDiscrepancy[];
  traceDate: string;
  maxPresentDate: string;
}

/**
 * Automated UCP 600 Document Examination Engine (SPEC 05 Section 2.4 & LC-003).
 */
export function validateLcDocumentUcp600(
  input: LcDocumentValidationInput,
): LcDocumentValidationResult {
  const discrepancies: LcDocumentDiscrepancy[] = [];
  const traceDate = addBankingDaysIso(input.docsReceivedDate, 5);
  const periodLimitDate = addDaysIso(input.shipmentDate, Math.max(1, input.presentationDays));
  const maxPresentDate =
    diffDaysIso(periodLimitDate, input.expiryDate) >= 0 ? periodLimitDate : input.expiryDate;

  // 1. Overdrawing beyond remaining L/C balance (+ tolerance 39A)
  if (input.documentAmountMinor > input.lcRemainingOffBalanceMinor) {
    discrepancies.push({
      code: "UCP600_EXCEEDS_39A",
      fieldPath: "documentAmountDisplay",
      messageVi: `Trị giá BCT vượt số dư cam kết còn lại kèm dung sai :39A: (Tối đa: ${input.lcRemainingOffBalanceMinor.toString()} minor).`,
      messageEn: "Document amount exceeds remaining L/C balance including :39A: tolerance.",
    });
  }

  // 2. Late Shipment (Shipment Date > 44C)
  if (diffDaysIso(input.latestShipmentDate, input.shipmentDate) > 0) {
    discrepancies.push({
      code: "UCP600_LATE_SHIPMENT_44C",
      fieldPath: "shipmentDate",
      messageVi: `Giao hàng trễ: Ngày giao hàng (${input.shipmentDate}) sau ngày giao hàng muộn nhất :44C: (${input.latestShipmentDate}).`,
      messageEn: `Late shipment: Shipment date (${input.shipmentDate}) is after :44C: (${input.latestShipmentDate}).`,
    });
  }

  // 3. Presentation after L/C Expiry (31D)
  if (diffDaysIso(input.expiryDate, input.docsReceivedDate) > 0) {
    discrepancies.push({
      code: "UCP600_EXPIRED_31D",
      fieldPath: "docsReceivedDate",
      messageVi: `L/C đã hết hiệu lực: Ngày nhận BCT (${input.docsReceivedDate}) sau ngày hết hạn :31D: (${input.expiryDate}).`,
      messageEn: `Credit expired: Presentation date (${input.docsReceivedDate}) is after :31D: (${input.expiryDate}).`,
    });
  }

  // 4. Late Presentation beyond Period :48: (default 21 days after shipment)
  const daysAfterShipment = diffDaysIso(input.shipmentDate, input.docsReceivedDate);
  if (daysAfterShipment > input.presentationDays) {
    discrepancies.push({
      code: "UCP600_LATE_PRESENTATION_48",
      fieldPath: "docsReceivedDate",
      messageVi: `Xuất trình trễ hạn :48:: Nhận BCT sau ngày giao hàng ${daysAfterShipment} ngày (vượt quy định ${input.presentationDays} ngày).`,
      messageEn: `Late presentation (:48:): Presented ${daysAfterShipment} days after shipment (limit ${input.presentationDays} days).`,
    });
  } else if (daysAfterShipment < 0) {
    discrepancies.push({
      code: "UCP600_DOCS_BEFORE_SHIPMENT",
      fieldPath: "docsReceivedDate",
      messageVi: "Ngày nhận BCT đang nhỏ hơn Ngày giao hàng trên vận đơn.",
      messageEn: "Document receipt date cannot precede shipment date.",
    });
  }

  // 5. Partial Shipments prohibited (:43P: NOT ALLOWED)
  if (
    input.partialShipments === "NOT ALLOWED" &&
    (input.existingDrawingsCount > 0 || input.documentAmountMinor < input.lcAmountMinor)
  ) {
    discrepancies.push({
      code: "UCP600_PARTIAL_SHIPMENT_43P",
      fieldPath: "documentAmountDisplay",
      messageVi: "Giao hàng từng phần bị cấm (:43P: NOT ALLOWED) nhưng BCT chỉ xuất trình một phần trị giá L/C.",
      messageEn: "Partial shipment occurred while :43P: is NOT ALLOWED.",
    });
  }

  return {
    isClean: discrepancies.length === 0,
    discrepancies,
    traceDate,
    maxPresentDate,
  };
}

export interface LcSettlementCalculation {
  drawingAmountMinor: bigint;
  partyBFeeMinor: bigint;
  partyBVatMinor: bigint;
  partyBTotalMinor: bigint;
  amountCreditedMinor: bigint; // = MT202 :32A: = MT756 :33A:
  partyAFeeMinor: bigint;
  partyAVatMinor: bigint;
  partyATotalMinor: bigint;
  offBalanceReleaseMinor: bigint;
  nextRemainingOffBalanceMinor: bigint;
}

/**
 * SPEC 05 Section 2.5 Settlement Calculation (Sight Payment / Mature Acceptance).
 */
export function computeLcSettlementAmounts(params: {
  drawingAmountMinor: bigint;
  partyBFeeMinor: bigint;
  partyAFeeMinor: bigint;
  waiveCharges: boolean;
  remainingOffBalanceMinor: bigint;
  fullyUtilised: boolean;
}): LcSettlementCalculation {
  const partyBFeeMinor = params.waiveCharges ? 0n : params.partyBFeeMinor;
  const partyBVatMinor = (partyBFeeMinor * 10n) / 100n;
  const partyBTotalMinor = partyBFeeMinor + partyBVatMinor;

  const amountCreditedMinor =
    params.drawingAmountMinor > partyBTotalMinor
      ? params.drawingAmountMinor - partyBTotalMinor
      : 0n;

  const partyAFeeMinor = params.waiveCharges ? 0n : params.partyAFeeMinor;
  const partyAVatMinor = (partyAFeeMinor * 10n) / 100n;
  const partyATotalMinor = partyAFeeMinor + partyAVatMinor;

  const offBalanceReleaseMinor = params.fullyUtilised
    ? params.remainingOffBalanceMinor
    : params.drawingAmountMinor <= params.remainingOffBalanceMinor
      ? params.drawingAmountMinor
      : params.remainingOffBalanceMinor;

  const nextRemainingOffBalanceMinor =
    params.remainingOffBalanceMinor > offBalanceReleaseMinor
      ? params.remainingOffBalanceMinor - offBalanceReleaseMinor
      : 0n;

  return {
    drawingAmountMinor: params.drawingAmountMinor,
    partyBFeeMinor,
    partyBVatMinor,
    partyBTotalMinor,
    amountCreditedMinor,
    partyAFeeMinor,
    partyAVatMinor,
    partyATotalMinor,
    offBalanceReleaseMinor,
    nextRemainingOffBalanceMinor,
  };
}

export interface LcAmendValidationResult {
  valid: boolean;
  violations: Ucp600Violation[];
  offBalanceDeltaMinor: bigint;
  newOffBalanceCommitmentMinor: bigint;
  newContingentExpiryDate: string;
  isAmountIncrease: boolean;
}

/**
 * SPEC 05 Section 2.3 L/C Amendment validation (MT707).
 */
export function validateLcAmendUcp600(params: {
  oldOffBalanceMinor: bigint;
  newAmountMinor: bigint;
  tolerancePlusPct: number;
  newLatestShipmentDate: string;
  newExpiryDate: string;
  amendFeeMinor: bigint;
  waiveCharges: boolean;
  amortCharges: boolean;
}): LcAmendValidationResult {
  const violations: Ucp600Violation[] = [];
  const safeTol = Math.max(0, Math.min(99, Math.round(params.tolerancePlusPct)));
  const newOffBalanceCommitmentMinor =
    (params.newAmountMinor * BigInt(100 + safeTol)) / 100n;
  const offBalanceDeltaMinor = newOffBalanceCommitmentMinor - params.oldOffBalanceMinor;
  const isAmountIncrease = offBalanceDeltaMinor > 0n;
  const newContingentExpiryDate = computeContingentExpiryDate(params.newExpiryDate);

  if (params.newAmountMinor <= 0n) {
    violations.push({
      fieldPath: "newAmountDisplay",
      fieldLabel: "Trị giá L/C mới",
      code: "UCP600_INVALID_AMOUNT",
      severity: "CRITICAL",
      messageVi: "Trị giá L/C sau tu chỉnh phải lớn hơn 0.",
      messageEn: "Amended L/C amount must be greater than 0.",
    });
  }

  if (diffDaysIso(params.newLatestShipmentDate, params.newExpiryDate) < 0) {
    violations.push({
      fieldPath: "newExpiryDate",
      fieldLabel: "Ngày hết hạn mới (:31D:)",
      code: "UCP600_44C_AFTER_31D",
      severity: "CRITICAL",
      messageVi: "Ngày hết hạn mới (:31D:) không được nhỏ hơn ngày giao hàng muộn nhất (:44C:).",
      messageEn: "New expiry date (:31D:) cannot precede latest shipment date (:44C:).",
    });
  }

  if (
    isAmountIncrease &&
    !params.waiveCharges &&
    params.amendFeeMinor > 0n &&
    !params.amortCharges
  ) {
    violations.push({
      fieldPath: "amortCharges",
      fieldLabel: "Phân bổ phí tu chỉnh (Amort Charges)",
      code: "SPEC05_AMEND_AMORT_REQUIRED",
      severity: "CRITICAL",
      messageVi: "Tu chỉnh tăng trị giá L/C bắt buộc bật Amort Charges = YES (hạch toán TK 4881 chờ phân bổ).",
      messageEn: "L/C amount increase amendment requires Amort Charges = YES (GL 4881).",
    });
  }

  return {
    valid: !violations.some((v) => v.severity === "CRITICAL"),
    violations,
    offBalanceDeltaMinor,
    newOffBalanceCommitmentMinor,
    newContingentExpiryDate,
    isAmountIncrease,
  };
}
