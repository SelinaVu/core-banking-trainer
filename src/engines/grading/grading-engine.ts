import type { SerializedGlEntry } from "@/types/banking";

export type FieldComparator =
  | "EXACT"
  | "CASE_INSENSITIVE"
  | "CONTAINS"
  | "STARTS_WITH"
  | "NUMERIC_TOLERANCE"
  | "GTE"
  | "LTE";

export interface ScenarioStepExpectation {
  stepKey: string;
  labelVi: string;
  labelEn: string;
  screenCode: string;
  matchModule: string;
  matchTxTypes: string[];
  requireAuthorized?: boolean;
}

export interface ScenarioFieldExpectation {
  fieldPath: string;
  labelVi: string;
  labelEn: string;
  stepKey?: string;
  expectedValue: string | number | boolean;
  comparator?: FieldComparator;
  tolerance?: number;
  weight: number;
  errorCode: string;
  hintVi: string;
  hintEn?: string;
}

export interface ScenarioExpectedSpec {
  steps: ScenarioStepExpectation[];
  fields: ScenarioFieldExpectation[];
}

export interface ScenarioRubricSpec {
  processWeight: number;
  accuracyWeight: number;
  complianceWeight: number;
  disciplineWeight: number;
  revertPenaltyPerRevert: number;
  criticalViolationPenalty: number;
}

export const DEFAULT_RUBRIC: ScenarioRubricSpec = {
  processWeight: 25,
  accuracyWeight: 40,
  complianceWeight: 25,
  disciplineWeight: 10,
  revertPenaltyPerRevert: 4,
  criticalViolationPenalty: 10,
};

export interface StaticRuleViolation {
  code: string;
  fieldPath: string;
  severity: "CRITICAL" | "WARNING";
  messageVi: string;
  messageEn: string;
}

export type SmartDiffStatus = "MATCH" | "MISMATCH" | "MISSING";

export interface SmartDiffFieldItem {
  fieldPath: string;
  labelVi: string;
  labelEn: string;
  stepKey?: string;
  status: SmartDiffStatus;
  actualValue: string | number | boolean | null;
  expectedValue: string | number | boolean | null; // Masked to null when revealExpected=false
  weight: number;
  errorCode: string;
  hintVi: string;
  hintEn?: string;
}

export interface TransactionSmartDiffResult {
  layer1Violations: StaticRuleViolation[];
  layer2FieldDiffs: SmartDiffFieldItem[];
  scenarioCode?: string;
  scenarioTitle?: string;
  matchedStepKey?: string;
  expectedRevealed: boolean;
  summary: {
    criticalCount: number;
    warningCount: number;
    matchCount: number;
    mismatchCount: number;
    missingCount: number;
  };
}

export interface GradingTransactionInput {
  id: string;
  txRef: string;
  module: string;
  txType: string;
  currency: string;
  amountDisplay?: number;
  waiveCharges: boolean;
  narrative: string;
  status: string;
  version: number;
  payload: Record<string, unknown>;
  glPreview?: SerializedGlEntry[];
  swiftMessages?: Array<{ mtType: string; rawText: string }>;
  createdAt?: string;
}

export interface StepGradingResult {
  stepKey: string;
  labelVi: string;
  labelEn: string;
  screenCode: string;
  status: "COMPLETED" | "PENDING" | "MISSING";
  matchedTxRef: string | null;
  creditRatio: number; // 1 | 0.5 | 0
}

export interface CriterionScore {
  score: number;
  maxScore: number;
  detailVi: string;
}

export interface GradingResult {
  totalScore: number;
  maxScore: number;
  letterGrade: "A+" | "A" | "B+" | "B" | "C" | "D" | "F";
  passed: boolean;
  breakdown: {
    process: CriterionScore;
    accuracy: CriterionScore;
    compliance: CriterionScore;
    discipline: CriterionScore;
  };
  stepResults: StepGradingResult[];
  fieldDiffs: SmartDiffFieldItem[];
  ruleViolations: StaticRuleViolation[];
  revertCount: number;
  revertPenaltyApplied: number;
}

export interface ErrorHeatmapEntry {
  fieldPath: string;
  labelVi: string;
  errorCode: string;
  errorCount: number;
  totalEvaluated: number;
  errorRatePct: number;
}

const LC_ISSUE_TYPES = new Set(["ILCP", "ILCD", "ILCA", "ILCM", "ILCS", "ILCU"]);

function parseDateDaysDiff(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) {
    return null;
  }
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Resolve a dot-separated fieldPath from payload or fallback top-level transaction properties.
 */
export function resolveFieldValue(
  tx: Pick<GradingTransactionInput, "txType" | "currency" | "waiveCharges" | "narrative" | "payload">,
  fieldPath: string,
): unknown {
  const parts = fieldPath.split(".");
  let current: unknown = tx.payload;
  for (const part of parts) {
    if (current !== null && typeof current === "object" && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      current = undefined;
      break;
    }
  }
  if (current !== undefined) return current;

  // Fallback to canonical transaction columns
  if (fieldPath === "txType") return tx.txType;
  if (fieldPath === "currency") return tx.currency;
  if (fieldPath === "waiveCharges") return tx.waiveCharges;
  if (fieldPath === "narrative") return tx.narrative;
  return undefined;
}

function normalizeScalar(v: unknown): string | number | boolean | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return String(v);
}

function compareFieldValue(
  actual: unknown,
  expected: string | number | boolean,
  comparator: FieldComparator = "EXACT",
  tolerance = 0,
): SmartDiffStatus {
  if (actual === undefined || actual === null || (typeof actual === "string" && actual.trim() === "")) {
    return "MISSING";
  }

  switch (comparator) {
    case "CASE_INSENSITIVE": {
      return String(actual).trim().toUpperCase() === String(expected).trim().toUpperCase()
        ? "MATCH"
        : "MISMATCH";
    }
    case "CONTAINS": {
      return String(actual).toUpperCase().includes(String(expected).toUpperCase())
        ? "MATCH"
        : "MISMATCH";
    }
    case "STARTS_WITH": {
      return String(actual).trim().toUpperCase().startsWith(String(expected).trim().toUpperCase())
        ? "MATCH"
        : "MISMATCH";
    }
    case "NUMERIC_TOLERANCE": {
      const aNum = Number(actual);
      const eNum = Number(expected);
      if (Number.isNaN(aNum) || Number.isNaN(eNum)) return "MISMATCH";
      return Math.abs(aNum - eNum) <= tolerance ? "MATCH" : "MISMATCH";
    }
    case "GTE": {
      const aNum = Number(actual);
      const eNum = Number(expected);
      if (Number.isNaN(aNum) || Number.isNaN(eNum)) return "MISMATCH";
      return aNum >= eNum ? "MATCH" : "MISMATCH";
    }
    case "LTE": {
      const aNum = Number(actual);
      const eNum = Number(expected);
      if (Number.isNaN(aNum) || Number.isNaN(eNum)) return "MISMATCH";
      return aNum <= eNum ? "MATCH" : "MISMATCH";
    }
    case "EXACT":
    default: {
      if (typeof expected === "boolean") {
        const aBool =
          typeof actual === "boolean"
            ? actual
            : String(actual).toLowerCase() === "true";
        return aBool === expected ? "MATCH" : "MISMATCH";
      }
      if (typeof expected === "number") {
        const aNum = Number(actual);
        return !Number.isNaN(aNum) && aNum === expected ? "MATCH" : "MISMATCH";
      }
      return String(actual).trim() === String(expected).trim() ? "MATCH" : "MISMATCH";
    }
  }
}

/**
 * Layer 1 Static Business & Accounting Rule Checker (SPEC 06 §3.1).
 * Always runs on every transaction regardless of scenario linkage.
 */
export function runLayer1StaticRules(tx: GradingTransactionInput): StaticRuleViolation[] {
  const violations: StaticRuleViolation[] = [];
  const p = tx.payload ?? {};

  // Universal GL Double-Entry balance check if glPreview is present
  if (Array.isArray(tx.glPreview) && tx.glPreview.length > 0) {
    const sums = new Map<string, { dr: bigint; cr: bigint }>();
    for (const entry of tx.glPreview) {
      const key = `${entry.ledgerType}:${entry.currency}`;
      const bucket = sums.get(key) ?? { dr: 0n, cr: 0n };
      const amt = BigInt(entry.amountMinor || "0");
      if (entry.side === "DEBIT") bucket.dr += amt;
      else bucket.cr += amt;
      sums.set(key, bucket);
    }
    for (const [key, bucket] of sums.entries()) {
      if (bucket.dr !== bucket.cr) {
        violations.push({
          code: "GL_UNBALANCED",
          fieldPath: "glPreview",
          severity: "CRITICAL",
          messageVi: `Bút toán dự kiến mất cân đối (${key}: Nợ ${bucket.dr} ≠ Có ${bucket.cr}).`,
          messageEn: `Unbalanced GL preview (${key}: Dr ${bucket.dr} != Cr ${bucket.cr}).`,
        });
      }
    }
  }

  // Module: TTR (SPEC 03)
  if (tx.module === "TTR" && tx.txType !== "MT199") {
    const benAcct = String(p.beneficiaryAccount ?? "").trim();
    if (!benAcct.startsWith("/")) {
      violations.push({
        code: "TTR_59A_MISSING_SLASH",
        fieldPath: "beneficiaryAccount",
        severity: "CRITICAL",
        messageVi: "Trường SWIFT :59A.1: (Số TK người thụ hưởng) bắt buộc bắt đầu bằng dấu '/'.",
        messageEn: "SWIFT :59A.1: beneficiary account must start with '/'.",
      });
    }
    const bearer = String(p.chargeBearer ?? "");
    if (!["SHA", "OUR", "BEN"].includes(bearer)) {
      violations.push({
        code: "TTR_WRONG_71A",
        fieldPath: "chargeBearer",
        severity: "CRITICAL",
        messageVi: "Trường :71A: bên chịu phí phải là SHA, OUR hoặc BEN.",
        messageEn: "SWIFT :71A: charge bearer must be SHA, OUR, or BEN.",
      });
    }
    const tag72 = String(p.senderToReceiverInfo ?? "").trim();
    if (tag72.length > 0 && !/^\/(REC|ACC|BNF|INS)\//.test(tag72)) {
      violations.push({
        code: "TTR_72_PREFIX",
        fieldPath: "senderToReceiverInfo",
        severity: "WARNING",
        messageVi: "Trường :72: nên bắt đầu bằng tiền tố chuẩn /REC/, /ACC/ hoặc /BNF/.",
        messageEn: "SWIFT :72: should start with /REC/, /ACC/, or /BNF/ prefix.",
      });
    }
    const awbBic = String(p.accountWithBankBic ?? "").trim();
    if (awbBic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(awbBic)) {
      violations.push({
        code: "SWIFT_BIC_ERROR",
        fieldPath: "accountWithBankBic",
        severity: "CRITICAL",
        messageVi: "Mã SWIFT BIC ngân hàng thụ hưởng (:57A:) sai định dạng 8 hoặc 11 ký tự.",
        messageEn: "Invalid SWIFT BIC format (8 or 11 chars) in :57A:.",
      });
    }
  }

  // Module: IMPORT_LC issuance (SPEC 05 — UCP 600)
  if (tx.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(tx.txType)) {
    const latestShip = String(p.latestShipmentDate ?? "");
    const expiry = String(p.expiryDate ?? "");
    const issuing = String(p.issuingDate ?? "");
    if (latestShip && expiry && latestShip > expiry) {
      violations.push({
        code: "UCP600_SHIPMENT",
        fieldPath: "latestShipmentDate",
        severity: "CRITICAL",
        messageVi: "Ngày giao hàng muộn nhất (:44C:) vượt quá ngày hết hiệu lực L/C (:31D:).",
        messageEn: "Latest shipment date (:44C:) cannot exceed L/C expiry date (:31D:).",
      });
    }
    const tolPlus = Number(p.tolerancePlusPct ?? 0);
    if (tolPlus < 0 || tolPlus > 10) {
      violations.push({
        code: "UCP600_AMOUNT_39A",
        fieldPath: "tolerancePlusPct",
        severity: "CRITICAL",
        messageVi: "Dung sai cộng (:39A:) vượt ngưỡng chuẩn UCP 600 (0% - 10%).",
        messageEn: "Positive tolerance (:39A:) must be between 0% and 10%.",
      });
    }
    if (issuing && expiry) {
      const days = parseDateDaysDiff(issuing, expiry);
      if (days !== null && days > 30 && p.amortCharges === false && !tx.waiveCharges) {
        violations.push({
          code: "SPEC05_AMORT_FEE",
          fieldPath: "amortCharges",
          severity: "WARNING",
          messageVi: "L/C thời hạn > 30 ngày cần bật Amort Charges = YES để phân bổ phí qua GL 4881.",
          messageEn: "L/C tenor > 30 days should enable Amort Charges (GL 4881).",
        });
      }
    }
    const advBic = String(p.advisingBankBic ?? "").trim();
    if (advBic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(advBic)) {
      violations.push({
        code: "SWIFT_BIC_ERROR",
        fieldPath: "advisingBankBic",
        severity: "CRITICAL",
        messageVi: "Mã SWIFT BIC ngân hàng thông báo (:57A:) không hợp lệ.",
        messageEn: "Invalid Advising Bank SWIFT BIC.",
      });
    }
  }

  // Module: COLLECTION (SPEC 04)
  if (tx.module === "COLLECTION" && tx.txType === "COL_REG") {
    if (String(p.drawerCustomerNo ?? "").trim() !== "") {
      violations.push({
        code: "COL_DRAWER_CIF_FORBIDDEN",
        fieldPath: "drawerCustomerNo",
        severity: "CRITICAL",
        messageVi: "SPEC 04 #4.1: Không được nhập mã CIF cho Drawer (bên xuất khẩu nước ngoài).",
        messageEn: "SPEC 04 #4.1: Drawer Customer No must remain empty.",
      });
    }
    if (p.amortCharges === true) {
      violations.push({
        code: "COL_AMORT_FORBIDDEN",
        fieldPath: "amortCharges",
        severity: "CRITICAL",
        messageVi: "SPEC 04 #4.2: Phí Nhờ thu nhập khẩu thu ngay, không bật phân bổ Amort Charges.",
        messageEn: "SPEC 04 #4.2: Amort Charges must be disabled for Import Collection.",
      });
    }
  }

  // Narrative hygiene across Teller & Credit
  if ((tx.module === "TELLER" || tx.module === "CREDIT") && tx.narrative.trim().length < 5) {
    violations.push({
      code: "INVALID_NARRATIVE",
      fieldPath: "narrative",
      severity: "WARNING",
      messageVi: "Diễn giải giao dịch quá ngắn (< 5 ký tự), cần ghi rõ nội dung nghiệp vụ.",
      messageEn: "Transaction narrative is too short (< 5 chars).",
    });
  }

  return violations;
}

/**
 * Find which Scenario step matches a transaction.
 */
export function matchTransactionToStep(
  tx: Pick<GradingTransactionInput, "module" | "txType">,
  steps: ScenarioStepExpectation[],
): ScenarioStepExpectation | undefined {
  return steps.find(
    (step) =>
      step.matchModule === tx.module &&
      (step.matchTxTypes.length === 0 || step.matchTxTypes.includes(tx.txType)),
  );
}

/**
 * Full 2-Layer Smart Diff Inspector for Approval Queue (SPEC 06 §3.1).
 */
export function inspectTransactionSmartDiff(params: {
  tx: GradingTransactionInput;
  scenario?: {
    code: string;
    title: string;
    expected: ScenarioExpectedSpec;
  } | null;
  revealExpected: boolean;
}): TransactionSmartDiffResult {
  const { tx, scenario, revealExpected } = params;
  const layer1Violations = runLayer1StaticRules(tx);
  const layer2FieldDiffs: SmartDiffFieldItem[] = [];
  let matchedStepKey: string | undefined;

  if (scenario && scenario.expected) {
    const matchedStep = matchTransactionToStep(tx, scenario.expected.steps);
    matchedStepKey = matchedStep?.stepKey;

    const applicableFields = scenario.expected.fields.filter((f) => {
      if (!f.stepKey) return true;
      if (matchedStepKey) return f.stepKey === matchedStepKey;
      // If scenario has only 1 step and tx is in same module, evaluate all fields so wrong txType is surfaced
      if (scenario.expected.steps.length === 1 && scenario.expected.steps[0].matchModule === tx.module) {
        return true;
      }
      return false;
    });

    for (const field of applicableFields) {
      const rawActual = resolveFieldValue(tx, field.fieldPath);
      const status = compareFieldValue(
        rawActual,
        field.expectedValue,
        field.comparator,
        field.tolerance,
      );
      layer2FieldDiffs.push({
        fieldPath: field.fieldPath,
        labelVi: field.labelVi,
        labelEn: field.labelEn,
        stepKey: field.stepKey,
        status,
        actualValue: normalizeScalar(rawActual),
        expectedValue: revealExpected ? field.expectedValue : null,
        weight: field.weight,
        errorCode: field.errorCode,
        hintVi: field.hintVi,
        hintEn: field.hintEn,
      });
    }
  }

  return {
    layer1Violations,
    layer2FieldDiffs,
    scenarioCode: scenario?.code,
    scenarioTitle: scenario?.title,
    matchedStepKey,
    expectedRevealed: revealExpected,
    summary: {
      criticalCount: layer1Violations.filter((v) => v.severity === "CRITICAL").length,
      warningCount: layer1Violations.filter((v) => v.severity === "WARNING").length,
      matchCount: layer2FieldDiffs.filter((d) => d.status === "MATCH").length,
      mismatchCount: layer2FieldDiffs.filter((d) => d.status === "MISMATCH").length,
      missingCount: layer2FieldDiffs.filter((d) => d.status === "MISSING").length,
    },
  };
}

function computeLetterGrade(score: number): GradingResult["letterGrade"] {
  if (score >= 90) return "A+";
  if (score >= 85) return "A";
  if (score >= 80) return "B+";
  if (score >= 70) return "B";
  if (score >= 60) return "C";
  if (score >= 50) return "D";
  return "F";
}

/**
 * Pure Auto-Grading Engine (SPEC 06 §4.2, 100-point rubric):
 * 1. Process & Steps (25%)
 * 2. Field & SWIFT Accuracy (40%)
 * 3. GL, Fee & UCP 600 Compliance (25%)
 * 4. Operational Discipline / Revert Penalty (10%)
 */
export function gradeStudentAttempt(params: {
  expected: ScenarioExpectedSpec;
  rubric?: Partial<ScenarioRubricSpec>;
  transactions: GradingTransactionInput[];
  revertCount: number;
}): GradingResult {
  const rubric: ScenarioRubricSpec = { ...DEFAULT_RUBRIC, ...(params.rubric ?? {}) };
  const activeTxs = params.transactions.filter((t) => t.status !== "REVERSED");

  // 1. Process Steps Evaluation (default 25 pts)
  const stepResults: StepGradingResult[] = [];
  const stepMatchedTxMap = new Map<string, GradingTransactionInput>();

  for (const step of params.expected.steps) {
    const candidates = activeTxs.filter(
      (tx) =>
        tx.module === step.matchModule &&
        (step.matchTxTypes.length === 0 || step.matchTxTypes.includes(tx.txType)),
    );
    // Prefer AUTHORIZED latest tx, else PENDING_L3 / PENDING_L2, else REVERTED
    const authorized = candidates.find((c) => c.status === "AUTHORIZED");
    const pending = candidates.find(
      (c) => c.status === "PENDING_L3" || c.status === "PENDING_L2",
    );
    const chosen = authorized ?? pending ?? candidates[0];

    if (chosen) {
      stepMatchedTxMap.set(step.stepKey, chosen);
    }

    const requireAuth = step.requireAuthorized !== false;
    let status: StepGradingResult["status"] = "MISSING";
    let creditRatio = 0;

    if (authorized) {
      status = "COMPLETED";
      creditRatio = 1;
    } else if (pending) {
      status = requireAuth ? "PENDING" : "COMPLETED";
      creditRatio = requireAuth ? 0.5 : 1;
    } else if (chosen) {
      status = "PENDING";
      creditRatio = 0.25;
    }

    stepResults.push({
      stepKey: step.stepKey,
      labelVi: step.labelVi,
      labelEn: step.labelEn,
      screenCode: step.screenCode,
      status,
      matchedTxRef: chosen?.txRef ?? null,
      creditRatio,
    });
  }

  const totalSteps = params.expected.steps.length;
  const processScore =
    totalSteps > 0
      ? Math.round(
          (stepResults.reduce((acc, s) => acc + s.creditRatio, 0) / totalSteps) *
            rubric.processWeight,
        )
      : activeTxs.length > 0
        ? rubric.processWeight
        : 0;

  const completedStepsCount = stepResults.filter((s) => s.status === "COMPLETED").length;

  // 2. Field & SWIFT Accuracy Evaluation (default 40 pts)
  const fieldDiffs: SmartDiffFieldItem[] = [];
  let totalWeight = 0;
  let matchedWeight = 0;

  for (const field of params.expected.fields) {
    totalWeight += field.weight;
    const targetTx =
      (field.stepKey ? stepMatchedTxMap.get(field.stepKey) : undefined) ??
      // Fallback: if single-step scenario and student chose wrong txType in same module, inspect latest module tx
      (params.expected.steps.length === 1
        ? activeTxs.find((t) => t.module === params.expected.steps[0].matchModule)
        : undefined) ??
      activeTxs[0];

    if (!targetTx) {
      fieldDiffs.push({
        fieldPath: field.fieldPath,
        labelVi: field.labelVi,
        labelEn: field.labelEn,
        stepKey: field.stepKey,
        status: "MISSING",
        actualValue: null,
        expectedValue: field.expectedValue,
        weight: field.weight,
        errorCode: field.errorCode,
        hintVi: field.hintVi,
        hintEn: field.hintEn,
      });
      continue;
    }

    const rawActual = resolveFieldValue(targetTx, field.fieldPath);
    const status = compareFieldValue(
      rawActual,
      field.expectedValue,
      field.comparator,
      field.tolerance,
    );
    if (status === "MATCH") {
      matchedWeight += field.weight;
    }

    fieldDiffs.push({
      fieldPath: field.fieldPath,
      labelVi: field.labelVi,
      labelEn: field.labelEn,
      stepKey: field.stepKey,
      status,
      actualValue: normalizeScalar(rawActual),
      expectedValue: field.expectedValue,
      weight: field.weight,
      errorCode: field.errorCode,
      hintVi: field.hintVi,
      hintEn: field.hintEn,
    });
  }

  const accuracyScore =
    totalWeight > 0
      ? Math.round((matchedWeight / totalWeight) * rubric.accuracyWeight)
      : activeTxs.length > 0
        ? rubric.accuracyWeight
        : 0;

  const matchedFieldsCount = fieldDiffs.filter((f) => f.status === "MATCH").length;

  // 3. GL, Fee & UCP 600 Compliance (default 25 pts)
  const ruleViolations: StaticRuleViolation[] = [];
  const seenViolationKeys = new Set<string>();
  const txsToAudit =
    stepMatchedTxMap.size > 0 ? Array.from(stepMatchedTxMap.values()) : activeTxs;

  for (const tx of txsToAudit) {
    for (const v of runLayer1StaticRules(tx)) {
      const k = `${v.code}:${v.fieldPath}`;
      if (!seenViolationKeys.has(k)) {
        seenViolationKeys.add(k);
        ruleViolations.push(v);
      }
    }
  }

  let complianceScore = 0;
  if (activeTxs.length > 0) {
    const critCount = ruleViolations.filter((v) => v.severity === "CRITICAL").length;
    const warnCount = ruleViolations.filter((v) => v.severity === "WARNING").length;
    const deduction = critCount * rubric.criticalViolationPenalty + warnCount * 3;
    // Scale baseline by step completion coverage if missing major steps
    const coverageFactor =
      totalSteps > 0
        ? Math.min(1, stepResults.filter((s) => s.creditRatio > 0).length / totalSteps)
        : 1;
    complianceScore = Math.max(
      0,
      Math.round(rubric.complianceWeight * coverageFactor) - deduction,
    );
  }

  // 4. Operational Discipline & Revert Penalty (default 10 pts)
  const revertCount = Math.max(0, Math.floor(params.revertCount));
  const revertPenaltyApplied =
    activeTxs.length > 0 ? Math.min(rubric.disciplineWeight, revertCount * rubric.revertPenaltyPerRevert) : 0;
  const disciplineScore =
    activeTxs.length > 0
      ? Math.max(0, rubric.disciplineWeight - revertPenaltyApplied)
      : 0;

  const maxScore =
    rubric.processWeight +
    rubric.accuracyWeight +
    rubric.complianceWeight +
    rubric.disciplineWeight;
  const totalScore = Math.min(
    maxScore,
    processScore + accuracyScore + complianceScore + disciplineScore,
  );

  return {
    totalScore,
    maxScore,
    letterGrade: computeLetterGrade(totalScore),
    passed: totalScore >= 50,
    breakdown: {
      process: {
        score: processScore,
        maxScore: rubric.processWeight,
        detailVi: `Hoàn tất ${completedStepsCount}/${totalSteps} bước nghiệp vụ được duyệt.`,
      },
      accuracy: {
        score: accuracyScore,
        maxScore: rubric.accuracyWeight,
        detailVi: `Khớp chính xác ${matchedFieldsCount}/${fieldDiffs.length} trường dữ liệu & SWIFT trọng yếu.`,
      },
      compliance: {
        score: complianceScore,
        maxScore: rubric.complianceWeight,
        detailVi:
          activeTxs.length === 0
            ? "Chưa có giao dịch phát sinh để kiểm tra tuân thủ GL/UCP 600."
            : ruleViolations.length === 0
              ? "Không có vi phạm kế toán kép, biểu phí hay chuẩn UCP 600 / SWIFT."
              : `Phát hiện ${ruleViolations.length} vi phạm quy tắc nghiệp vụ.`,
      },
      discipline: {
        score: disciplineScore,
        maxScore: rubric.disciplineWeight,
        detailVi:
          activeTxs.length === 0
            ? "Chưa phát sinh thao tác thực hành."
            : revertCount === 0
              ? "Không bị KSV trả về tra soát (0 lần REVERT)."
              : `Bị KSV trả về ${revertCount} lần (-${revertPenaltyApplied} điểm kỷ luật).`,
      },
    },
    stepResults,
    fieldDiffs,
    ruleViolations,
    revertCount,
    revertPenaltyApplied,
  };
}

/**
 * Aggregates classroom-wide Error Heatmap across graded StudentAttempts (SPEC 06 §4.2).
 */
export function buildClassroomErrorHeatmap(
  gradingResults: GradingResult[],
): ErrorHeatmapEntry[] {
  const stats = new Map<
    string,
    { fieldPath: string; labelVi: string; errorCode: string; errorCount: number; totalEvaluated: number }
  >();

  for (const res of gradingResults) {
    for (const diff of res.fieldDiffs) {
      const key = `${diff.errorCode}::${diff.fieldPath}`;
      const existing = stats.get(key) ?? {
        fieldPath: diff.fieldPath,
        labelVi: diff.labelVi,
        errorCode: diff.errorCode,
        errorCount: 0,
        totalEvaluated: 0,
      };
      existing.totalEvaluated += 1;
      if (diff.status !== "MATCH") {
        existing.errorCount += 1;
      }
      stats.set(key, existing);
    }
  }

  return Array.from(stats.values())
    .filter((entry) => entry.errorCount > 0)
    .map((entry) => ({
      ...entry,
      errorRatePct:
        entry.totalEvaluated > 0
          ? Math.round((entry.errorCount / entry.totalEvaluated) * 100)
          : 0,
    }))
    .sort((a, b) => b.errorCount - a.errorCount || b.errorRatePct - a.errorRatePct);
}
