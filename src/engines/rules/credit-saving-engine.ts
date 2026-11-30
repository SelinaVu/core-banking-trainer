import { addDaysIso, diffDaysIso } from "@/engines/rules/ucp600-engine";

export type SavingInterestMethod = "ARREAR" | "PERIODIC" | "DISCOUNTED";
export type SavingRolloverOption = "NONE" | "PRINCIPAL" | "PRINCIPAL_AND_INTEREST";
export type LoanRepaymentMethod = "EQUAL_PRINCIPAL" | "ANNUITY" | "BULLET";

export interface SavingAccountMeta {
  interestMethod: SavingInterestMethod;
  termMonths: number;
  maturityDate: string;
  rolloverOption: SavingRolloverOption;
  linkedCasaAccountId: string;
  linkedCasaAccountNo: string;
  accruedIntMinor: string; // bigint string accumulated via EOD
  prepaidIntMinor: string; // bigint string paid upfront if DISCOUNTED
  demandRateBps: number; // default 20 bps (0.20%/yr) for pre-closure
}

export interface SavingOpenCalc {
  termDays: number;
  maturityDate: string;
  prepaidInterestMinor: bigint;
  expectedMaturityInterestMinor: bigint;
}

/**
 * Pure calculation for opening a Term Saving Deposit (SAV-OPEN — SPEC 02 §2.2 & EOD-001).
 * Uses 30 calendar days per month (e.g., 3M = 90 days) and ACT/365 basis per SBV convention.
 */
export function computeSavingOpenTerms(params: {
  principalMinor: bigint;
  annualRateBps: number;
  termMonths: number;
  openDate: string;
  interestMethod: SavingInterestMethod;
}): SavingOpenCalc {
  const termDays = Math.max(1, params.termMonths * 30);
  const maturityDate = addDaysIso(params.openDate, termDays);
  const fullTermInterestMinor =
    (params.principalMinor * BigInt(params.annualRateBps) * BigInt(termDays)) / (10000n * 365n);

  return {
    termDays,
    maturityDate,
    prepaidInterestMinor: params.interestMethod === "DISCOUNTED" ? fullTermInterestMinor : 0n,
    expectedMaturityInterestMinor: fullTermInterestMinor,
  };
}

export interface SavingClosureCalc {
  isPreClosure: boolean;
  actualDays: number;
  earnedInterestMinor: bigint;
  accruedSettledMinor: bigint; // portion settled from GL 4911
  additionalExpenseMinor: bigint; // portion posted directly to GL 8010 (not yet accrued)
  accrualReversalMinor: bigint; // excess 4911 reversed back to 8010 on pre-closure
  prepaidClawbackMinor: bigint; // excess upfront interest clawed back from principal on DISCOUNTED pre-closure
  netPayoutToCustomerMinor: bigint;
}

/**
 * Pure calculation for Saving Maturity Closure or Early Pre-Closure (SAV-CLS — SPEC 02 §2.2).
 * - On pre-closure: recalculates interest at non-term demand rate (default 0.20%/yr) on actual days,
 *   reversing excess EOD accrual (DR 4911 / CR 8010) or clawing back excess DISCOUNTED upfront interest.
 */
export function computeSavingClosure(params: {
  principalMinor: bigint;
  annualRateBps: number;
  demandRateBps: number;
  interestMethod: SavingInterestMethod;
  openDate: string;
  maturityDate: string;
  closeDate: string;
  accruedIntMinor: bigint;
  prepaidIntMinor: bigint;
}): SavingClosureCalc {
  const actualDays = Math.max(0, diffDaysIso(params.openDate, params.closeDate));
  const isPreClosure = diffDaysIso(params.closeDate, params.maturityDate) > 0;

  if (params.interestMethod === "DISCOUNTED") {
    const rateBps = isPreClosure ? params.demandRateBps : params.annualRateBps;
    const earned =
      (params.principalMinor * BigInt(rateBps) * BigInt(actualDays)) / (10000n * 365n);
    const prepaidClawbackMinor =
      isPreClosure && params.prepaidIntMinor > earned ? params.prepaidIntMinor - earned : 0n;
    const netPayout =
      params.principalMinor > prepaidClawbackMinor
        ? params.principalMinor - prepaidClawbackMinor
        : 0n;

    return {
      isPreClosure,
      actualDays,
      earnedInterestMinor: earned,
      accruedSettledMinor: 0n,
      additionalExpenseMinor: 0n,
      accrualReversalMinor: 0n,
      prepaidClawbackMinor,
      netPayoutToCustomerMinor: netPayout,
    };
  }

  // ARREAR / PERIODIC
  const effectiveRateBps = isPreClosure ? params.demandRateBps : params.annualRateBps;
  const earnedInterestMinor =
    (params.principalMinor * BigInt(effectiveRateBps) * BigInt(actualDays)) / (10000n * 365n);

  let accruedSettledMinor = 0n;
  let additionalExpenseMinor = 0n;
  let accrualReversalMinor = 0n;

  if (params.accruedIntMinor >= earnedInterestMinor) {
    accruedSettledMinor = earnedInterestMinor;
    accrualReversalMinor = params.accruedIntMinor - earnedInterestMinor;
  } else {
    accruedSettledMinor = params.accruedIntMinor;
    additionalExpenseMinor = earnedInterestMinor - params.accruedIntMinor;
  }

  return {
    isPreClosure,
    actualDays,
    earnedInterestMinor,
    accruedSettledMinor,
    additionalExpenseMinor,
    accrualReversalMinor,
    prepaidClawbackMinor: 0n,
    netPayoutToCustomerMinor: params.principalMinor + earnedInterestMinor,
  };
}

export interface GeneratedScheduleItem {
  installmentNo: number;
  dueDate: string;
  principalDueMinor: bigint;
  interestDueMinor: bigint;
  totalDueMinor: bigint;
  remainingBalanceAfterMinor: bigint;
}

/**
 * Pure Loan Repayment Schedule Generator (CR-LOAN — SPEC 02 §3.2):
 * Supports EQUAL_PRINCIPAL, ANNUITY, and BULLET using deterministic integer minor units.
 * Guarantees Σ(principalDueMinor) === principalMinor exactly.
 */
export function generateRepaymentSchedule(params: {
  principalMinor: bigint;
  annualRateBps: number;
  termMonths: number;
  openDate: string;
  repaymentMethod: LoanRepaymentMethod;
}): GeneratedScheduleItem[] {
  const n = Math.max(1, params.termMonths);
  const items: GeneratedScheduleItem[] = [];
  let remaining = params.principalMinor;

  const monthlyRateFloat = params.annualRateBps / 10000 / 12;
  const annuityPaymentApprox =
    params.repaymentMethod === "ANNUITY" && monthlyRateFloat > 0
      ? BigInt(
          Math.round(
            (Number(params.principalMinor) *
              (monthlyRateFloat * Math.pow(1 + monthlyRateFloat, n))) /
              (Math.pow(1 + monthlyRateFloat, n) - 1),
          ),
        )
      : params.principalMinor / BigInt(n);

  const baseEqualPrincipal = params.principalMinor / BigInt(n);

  for (let i = 1; i <= n; i++) {
    const dueDate = addDaysIso(params.openDate, i * 30);
    const interestDueMinor = (remaining * BigInt(params.annualRateBps) * 30n) / (10000n * 365n);

    let principalDueMinor: bigint;
    if (i === n) {
      principalDueMinor = remaining;
    } else if (params.repaymentMethod === "BULLET") {
      principalDueMinor = 0n;
    } else if (params.repaymentMethod === "ANNUITY") {
      const candidate =
        annuityPaymentApprox > interestDueMinor ? annuityPaymentApprox - interestDueMinor : 0n;
      principalDueMinor = candidate > remaining ? remaining : candidate;
    } else {
      // EQUAL_PRINCIPAL
      principalDueMinor = baseEqualPrincipal > remaining ? remaining : baseEqualPrincipal;
    }

    remaining -= principalDueMinor;
    items.push({
      installmentNo: i,
      dueDate,
      principalDueMinor,
      interestDueMinor,
      totalDueMinor: principalDueMinor + interestDueMinor,
      remainingBalanceAfterMinor: remaining,
    });
  }

  return items;
}

export interface RepaymentScheduleInput {
  id: string;
  installmentNo: number;
  dueDate: string;
  principalDueMinor: bigint;
  interestDueMinor: bigint;
  principalPaidMinor: bigint;
  interestPaidMinor: bigint;
  daysPastDue: number;
  status: string;
}

export interface LoanRepaymentAllocation {
  totalAppliedMinor: bigint;
  overduePrincipalPaidMinor: bigint;
  penaltyInterestPaidMinor: bigint;
  inTermInterestPaidMinor: bigint;
  accruedReceivableSettledMinor: bigint; // portion credited to GL 2911
  directInterestIncomeMinor: bigint; // portion credited to GL 7020 (penalty + unaccrued)
  inTermPrincipalPaidMinor: bigint;
  prepaymentPrincipalPaidMinor: bigint;
  totalPrincipalPaidMinor: bigint;
  totalInterestPaidMinor: bigint;
  unappliedExcessMinor: bigint;
  nextOutstandingMinor: bigint;
  nextAccruedIntMinor: bigint;
  nextOverduePrincipalMinor: bigint;
  nextPenaltyIntMinor: bigint;
  nextLoanStatus: "ACTIVE" | "PAID_OFF";
  scheduleUpdates: Array<{
    id: string;
    principalPaidMinor: bigint;
    interestPaidMinor: bigint;
    daysPastDue: number;
    status: string;
  }>;
}

/**
 * Pure 5-Tier Priority Loan Repayment Allocation Engine (CR-PAY — SPEC 02 §3.4):
 * Priority order:
 *  1. Overdue Principal (schedules with status === "OVERDUE")
 *  2. Penalty Interest (150% overdue penalty)
 *  3. In-Term Interest (OVERDUE & DUE schedules interest + accruedIntMinor)
 *  4. In-Term Principal Due (schedules with status === "DUE")
 *  5. Early Prepayment Principal (UPCOMING schedules)
 */
export function allocateLoanRepayment(params: {
  paymentAmountMinor: bigint;
  outstandingMinor: bigint;
  accruedIntMinor: bigint;
  penaltyIntMinor: bigint;
  schedules: RepaymentScheduleInput[];
}): LoanRepaymentAllocation {
  let pool = params.paymentAmountMinor > 0n ? params.paymentAmountMinor : 0n;

  const working = params.schedules
    .map((s) => ({ ...s }))
    .sort((a, b) => a.installmentNo - b.installmentNo);

  let overduePrincipalPaidMinor = 0n;
  let penaltyInterestPaidMinor = 0n;
  let inTermInterestPaidMinor = 0n;
  let inTermPrincipalPaidMinor = 0n;
  let prepaymentPrincipalPaidMinor = 0n;

  // Priority 1: Overdue Principal
  for (const s of working) {
    if (pool <= 0n) break;
    if (s.status !== "OVERDUE") continue;
    const remP = s.principalDueMinor > s.principalPaidMinor ? s.principalDueMinor - s.principalPaidMinor : 0n;
    const pay = pool < remP ? pool : remP;
    if (pay > 0n) {
      s.principalPaidMinor += pay;
      overduePrincipalPaidMinor += pay;
      pool -= pay;
    }
  }

  // Priority 2: Overdue Penalty Interest (150%)
  if (pool > 0n && params.penaltyIntMinor > 0n) {
    const pay = pool < params.penaltyIntMinor ? pool : params.penaltyIntMinor;
    penaltyInterestPaidMinor = pay;
    pool -= pay;
  }

  // Priority 3: In-Term Interest (OVERDUE + DUE schedules, or accruedIntMinor)
  for (const s of working) {
    if (pool <= 0n) break;
    if (s.status !== "OVERDUE" && s.status !== "DUE") continue;
    const remI = s.interestDueMinor > s.interestPaidMinor ? s.interestDueMinor - s.interestPaidMinor : 0n;
    const pay = pool < remI ? pool : remI;
    if (pay > 0n) {
      s.interestPaidMinor += pay;
      inTermInterestPaidMinor += pay;
      pool -= pay;
    }
  }
  // If accruedIntMinor still exceeds schedule interest paid (e.g., mid-month payoff), settle remaining accrued interest
  if (pool > 0n && params.accruedIntMinor > inTermInterestPaidMinor) {
    const remAccrued = params.accruedIntMinor - inTermInterestPaidMinor;
    const pay = pool < remAccrued ? pool : remAccrued;
    inTermInterestPaidMinor += pay;
    pool -= pay;
  }

  // Priority 4: In-Term Principal Due (status === "DUE")
  for (const s of working) {
    if (pool <= 0n) break;
    if (s.status !== "DUE") continue;
    const remP = s.principalDueMinor > s.principalPaidMinor ? s.principalDueMinor - s.principalPaidMinor : 0n;
    const pay = pool < remP ? pool : remP;
    if (pay > 0n) {
      s.principalPaidMinor += pay;
      inTermPrincipalPaidMinor += pay;
      pool -= pay;
    }
  }

  // Priority 5: Early Prepayment Principal (UPCOMING schedules)
  for (const s of working) {
    if (pool <= 0n) break;
    if (s.status !== "UPCOMING") continue;
    const remP = s.principalDueMinor > s.principalPaidMinor ? s.principalDueMinor - s.principalPaidMinor : 0n;
    const pay = pool < remP ? pool : remP;
    if (pay > 0n) {
      s.principalPaidMinor += pay;
      prepaymentPrincipalPaidMinor += pay;
      pool -= pay;
    }
  }

  // Re-evaluate schedule statuses & remaining overdue principal
  let nextOverduePrincipalMinor = 0n;
  const scheduleUpdates = working.map((s) => {
    const remP = s.principalDueMinor > s.principalPaidMinor ? s.principalDueMinor - s.principalPaidMinor : 0n;
    const remI = s.interestDueMinor > s.interestPaidMinor ? s.interestDueMinor - s.interestPaidMinor : 0n;
    let nextStatus = s.status;
    let nextDpd = s.daysPastDue;
    if (remP === 0n && remI === 0n) {
      nextStatus = "PAID";
      nextDpd = 0;
    } else if (nextStatus === "OVERDUE") {
      nextOverduePrincipalMinor += remP;
    }
    return {
      id: s.id,
      principalPaidMinor: s.principalPaidMinor,
      interestPaidMinor: s.interestPaidMinor,
      daysPastDue: nextDpd,
      status: nextStatus,
    };
  });

  const totalPrincipalPaidMinor =
    overduePrincipalPaidMinor + inTermPrincipalPaidMinor + prepaymentPrincipalPaidMinor;
  const totalInterestPaidMinor = penaltyInterestPaidMinor + inTermInterestPaidMinor;
  const totalAppliedMinor = totalPrincipalPaidMinor + totalInterestPaidMinor;

  // Accounting split: accrued receivable (GL 2911) vs direct income (GL 7020)
  const accruedReceivableSettledMinor =
    inTermInterestPaidMinor <= params.accruedIntMinor
      ? inTermInterestPaidMinor
      : params.accruedIntMinor;
  const directInterestIncomeMinor = totalInterestPaidMinor - accruedReceivableSettledMinor;

  const nextOutstandingMinor =
    params.outstandingMinor > totalPrincipalPaidMinor
      ? params.outstandingMinor - totalPrincipalPaidMinor
      : 0n;
  const nextAccruedIntMinor =
    params.accruedIntMinor > accruedReceivableSettledMinor
      ? params.accruedIntMinor - accruedReceivableSettledMinor
      : 0n;
  const nextPenaltyIntMinor =
    params.penaltyIntMinor > penaltyInterestPaidMinor
      ? params.penaltyIntMinor - penaltyInterestPaidMinor
      : 0n;

  return {
    totalAppliedMinor,
    overduePrincipalPaidMinor,
    penaltyInterestPaidMinor,
    inTermInterestPaidMinor,
    accruedReceivableSettledMinor,
    directInterestIncomeMinor,
    inTermPrincipalPaidMinor,
    prepaymentPrincipalPaidMinor,
    totalPrincipalPaidMinor,
    totalInterestPaidMinor,
    unappliedExcessMinor: pool,
    nextOutstandingMinor,
    nextAccruedIntMinor,
    nextOverduePrincipalMinor,
    nextPenaltyIntMinor,
    nextLoanStatus: nextOutstandingMinor === 0n && nextPenaltyIntMinor === 0n ? "PAID_OFF" : "ACTIVE",
    scheduleUpdates,
  };
}
