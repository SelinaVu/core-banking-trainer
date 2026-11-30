import type { GlEntryInput } from "@/types/banking";
import {
  buildDepositAccrualEntries,
  buildLcFeeAmortizationEntries,
  buildLcOffBalanceReleaseEntries,
  buildLoanInterestAccrualEntries,
  buildOverdueLoanOffBalanceEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { addDaysIso, countMonthEndCrossings, diffDaysIso } from "@/engines/rules/ucp600-engine";
import type { SavingAccountMeta } from "@/engines/rules/credit-saving-engine";

export interface EodAccountSnapshot {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  ledgerBalanceMinor: bigint;
  interestRateBps: number;
  status: string;
  metaJson?: string;
}

export interface EodAccountUpdate {
  id: string;
  balanceDeltaMinor: bigint;
  metaJson?: string;
  status?: string;
  closeDate?: string | null;
}

export interface EodScheduleSnapshot {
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

export interface EodLoanSnapshot {
  id: string;
  contractRef: string;
  currency: string;
  outstandingMinor: bigint;
  accruedIntMinor: bigint;
  overduePrincipalMinor: bigint;
  penaltyIntMinor: bigint;
  interestRateBps: number;
  loanGroup: number;
  status: string;
  schedules: EodScheduleSnapshot[];
}

export interface LcAmortState {
  chargeCurrency: string;
  unearnedFeeRemainingMinor: string; // bigint string
  monthlyAmortMinor: string; // bigint string
  monthsRemaining: number;
  amortizedTotalMinor: string; // bigint string
}

export interface EodTradeDocSnapshot {
  id: string;
  docRef: string;
  docCategory: string;
  currency: string;
  outstandingMinor: bigint;
  expiryDate: string | null;
  contingentExpiryDate: string | null;
  maturityDate?: string | null;
  status: string;
  dataJson: string;
}

export interface EodRunInput {
  classroomId: string;
  fromDate: string;
  toDate: string;
  accounts: EodAccountSnapshot[];
  loans: EodLoanSnapshot[];
  tradeDocs: EodTradeDocSnapshot[];
}

export interface EodScheduleUpdate {
  id: string;
  daysPastDue: number;
  status: string;
}

export interface EodLoanUpdate {
  id: string;
  contractRef: string;
  accruedIntMinor: bigint;
  overduePrincipalMinor: bigint;
  penaltyIntMinor: bigint;
  previousLoanGroup: number;
  loanGroup: number;
}

export interface EodTradeDocUpdate {
  id: string;
  docRef: string;
  status: string;
  outstandingMinor: bigint;
  dataJson: string;
  expiredClosed: boolean;
  amortizedFeeMinor: bigint;
  amortCurrency: string;
}

export interface EodSummary {
  classroomId: string;
  fromDate: string;
  toDate: string;
  daysElapsed: number;
  monthEndCrossings: number;
  depositAccrualByCcy: Record<string, string>;
  loanAccrualByCcy: Record<string, string>;
  loanPenaltyByCcy: Record<string, string>;
  lcFeeAmortizedByCcy: Record<string, string>;
  lcOffBalanceReleasedByCcy: Record<string, string>;
  accountsAccruedCount: number;
  savingsMaturedCount?: number;
  loansMovedToOverdueCount: number;
  loansDowngradedCount: number;
  lcsAmortizedCount: number;
  lcsExpiredClosedCount: number;
  collectionsMaturedAlertsCount?: number;
  collectionsTracerAlertsCount?: number;
  totalGlEntries: number;
  alerts: string[];
}

export interface EodRunOutput {
  ok: true;
  glEntries: GlEntryInput[];
  accountUpdates: EodAccountUpdate[];
  loanUpdates: EodLoanUpdate[];
  scheduleUpdates: EodScheduleUpdate[];
  tradeDocUpdates: EodTradeDocUpdate[];
  summary: EodSummary;
}

export interface EodRunError {
  ok: false;
  code: "INVALID_DATE_RANGE" | "GL_VALIDATION_FAILED";
  message: string;
}

export type EodRunResult = EodRunOutput | EodRunError;

/**
 * Circular 31/NHNN Loan Classification (Groups 1..5) based on max days past due.
 */
export function classifyLoanGroupNhnn(maxDaysPastDue: number): number {
  if (maxDaysPastDue < 10) return 1;
  if (maxDaysPastDue <= 90) return 2;
  if (maxDaysPastDue <= 180) return 3;
  if (maxDaysPastDue <= 360) return 4;
  return 5;
}

function addToCcyMap(map: Map<string, bigint>, currency: string, delta: bigint) {
  if (delta <= 0n) return;
  const ccy = currency.toUpperCase();
  map.set(ccy, (map.get(ccy) ?? 0n) + delta);
}

function serializeCcyMap(map: Map<string, bigint>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of map.entries()) {
    out[k] = v.toString();
  }
  return out;
}

/**
 * Pure, deterministic Instant EOD & Time-Travel calculation engine (SPEC 02 Section 4 & SPEC 05).
 * Runs entirely in memory on snapshots for a single `classroomId` (Classroom Isolation),
 * producing balanced GL entries + atomic DB updates in < 10ms.
 */
export function runInstantEodEngine(input: EodRunInput): EodRunResult {
  const daysElapsed = diffDaysIso(input.fromDate, input.toDate);
  if (daysElapsed <= 0 || daysElapsed > 3650) {
    return {
      ok: false,
      code: "INVALID_DATE_RANGE",
      message: `Ngày đích EOD (${input.toDate}) phải lớn hơn ngày hiện tại (${input.fromDate}) và tối đa 3650 ngày.`,
    };
  }

  const monthEndCrossings = countMonthEndCrossings(input.fromDate, input.toDate);
  const glEntries: GlEntryInput[] = [];
  const accountUpdatesMap = new Map<string, EodAccountUpdate>();
  const loanUpdates: EodLoanUpdate[] = [];
  const scheduleUpdates: EodScheduleUpdate[] = [];
  const tradeDocUpdates: EodTradeDocUpdate[] = [];
  const alerts: string[] = [];

  function queueAccountUpdate(
    id: string,
    patch: { balanceDeltaMinor?: bigint; metaJson?: string; status?: string; closeDate?: string | null },
  ) {
    const cur = accountUpdatesMap.get(id) ?? { id, balanceDeltaMinor: 0n };
    accountUpdatesMap.set(id, {
      id,
      balanceDeltaMinor: cur.balanceDeltaMinor + (patch.balanceDeltaMinor ?? 0n),
      metaJson: patch.metaJson !== undefined ? patch.metaJson : cur.metaJson,
      status: patch.status !== undefined ? patch.status : cur.status,
      closeDate: patch.closeDate !== undefined ? patch.closeDate : cur.closeDate,
    });
  }

  const depositAccrualByCcy = new Map<string, bigint>();
  const loanAccrualByCcy = new Map<string, bigint>();
  const loanPenaltyByCcy = new Map<string, bigint>();
  const lcFeeAmortizedByCcy = new Map<string, bigint>();
  const lcOffBalanceReleasedByCcy = new Map<string, bigint>();

  let accountsAccruedCount = 0;
  let savingsMaturedCount = 0;
  let loansMovedToOverdueCount = 0;
  let loansDowngradedCount = 0;
  let lcsAmortizedCount = 0;
  let lcsExpiredClosedCount = 0;
  let collectionsMaturedAlertsCount = 0;
  let collectionsTracerAlertsCount = 0;

  // =========================================================================
  // TASK 1 & 2: Deposit Interest Accrual (CASA & SAVING, ACT/365) & Saving Maturity/Rollover (EOD-001)
  // =========================================================================
  for (const acc of input.accounts) {
    if (
      acc.status !== "ACTIVE" ||
      (acc.accountType !== "CASA" && acc.accountType !== "SAVING") ||
      acc.ledgerBalanceMinor <= 0n ||
      acc.interestRateBps <= 0
    ) {
      continue;
    }

    let savingMeta: SavingAccountMeta | null = null;
    if (acc.accountType === "SAVING" && acc.metaJson) {
      try {
        const parsed = JSON.parse(acc.metaJson) as Partial<SavingAccountMeta>;
        if (parsed && parsed.maturityDate && parsed.interestMethod) {
          savingMeta = {
            interestMethod: parsed.interestMethod,
            termMonths: parsed.termMonths ?? 3,
            maturityDate: parsed.maturityDate,
            rolloverOption: parsed.rolloverOption ?? "NONE",
            linkedCasaAccountId: parsed.linkedCasaAccountId ?? "",
            linkedCasaAccountNo: parsed.linkedCasaAccountNo ?? "",
            accruedIntMinor: parsed.accruedIntMinor ?? "0",
            prepaidIntMinor: parsed.prepaidIntMinor ?? "0",
            demandRateBps: parsed.demandRateBps ?? 20,
          };
        }
      } catch {
        savingMeta = null;
      }
    }

    // DISCOUNTED savings already paid full interest upfront at SAV-OPEN -> skip daily accrual
    if (savingMeta && savingMeta.interestMethod === "DISCOUNTED") {
      if (diffDaysIso(savingMeta.maturityDate, input.toDate) >= 0 && savingMeta.linkedCasaAccountId) {
        savingsMaturedCount += 1;
        glEntries.push(
          {
            ledgerType: "ON_BALANCE",
            side: "DEBIT",
            glCode: "4231",
            accountId: acc.id,
            accountLabel: `${acc.accountNo} (SAVING)`,
            currency: acc.currency,
            amountMinor: acc.ledgerBalanceMinor,
            valueDate: input.toDate,
            narrative: `EOD DAO HAN SO TIET KIEM DISCOUNTED ${acc.accountNo}`,
          },
          {
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "4211",
            accountId: savingMeta.linkedCasaAccountId,
            accountLabel: savingMeta.linkedCasaAccountNo || "Linked CASA",
            currency: acc.currency,
            amountMinor: acc.ledgerBalanceMinor,
            valueDate: input.toDate,
            narrative: `TRA GOC TIET KIEM DAO HAN ${acc.accountNo}`,
          },
        );
        queueAccountUpdate(acc.id, {
          balanceDeltaMinor: -acc.ledgerBalanceMinor,
          status: "CLOSED",
          closeDate: input.toDate,
        });
        queueAccountUpdate(savingMeta.linkedCasaAccountId, {
          balanceDeltaMinor: acc.ledgerBalanceMinor,
        });
        alerts.push(`Sổ tiết kiệm DISCOUNTED ${acc.accountNo} đã đáo hạn (${savingMeta.maturityDate}) và hoàn gốc về CASA.`);
      }
      continue;
    }

    const accrueDays =
      savingMeta && diffDaysIso(savingMeta.maturityDate, input.toDate) >= 0
        ? Math.max(0, Math.min(daysElapsed, diffDaysIso(input.fromDate, savingMeta.maturityDate)))
        : daysElapsed;

    const accruedMinor =
      accrueDays > 0
        ? (acc.ledgerBalanceMinor * BigInt(acc.interestRateBps) * BigInt(accrueDays)) /
          (10000n * 365n)
        : 0n;

    if (accruedMinor > 0n) {
      accountsAccruedCount += 1;
      addToCcyMap(depositAccrualByCcy, acc.currency, accruedMinor);
      glEntries.push(
        ...buildDepositAccrualEntries({
          currency: acc.currency,
          amountMinor: accruedMinor,
          valueDate: input.toDate,
          narrative: `EOD DU CHI LAI ${acc.accountType} ${acc.accountNo} (${accrueDays}D @ ${(acc.interestRateBps / 100).toFixed(2)}%/YR)`,
        }),
      );
    }

    if (savingMeta) {
      const totalAccrued = BigInt(savingMeta.accruedIntMinor || "0") + accruedMinor;
      const isMatured = diffDaysIso(savingMeta.maturityDate, input.toDate) >= 0;

      if (isMatured && savingMeta.linkedCasaAccountId) {
        savingsMaturedCount += 1;
        if (savingMeta.rolloverOption === "PRINCIPAL_AND_INTEREST") {
          // Capitalize interest into saving principal & roll over maturityDate
          if (totalAccrued > 0n) {
            glEntries.push(
              {
                ledgerType: "ON_BALANCE",
                side: "DEBIT",
                glCode: "4911",
                accountId: null,
                accountLabel: "4911 - Kết chuyển lãi dự chi nhập gốc",
                currency: acc.currency,
                amountMinor: totalAccrued,
                valueDate: input.toDate,
                narrative: `EOD NHAP GOC TAI TUC SO ${acc.accountNo}`,
              },
              {
                ledgerType: "ON_BALANCE",
                side: "CREDIT",
                glCode: "4231",
                accountId: acc.id,
                accountLabel: acc.accountNo,
                currency: acc.currency,
                amountMinor: totalAccrued,
                valueDate: input.toDate,
                narrative: `NHAP LAI VAO GOC TAI TUC ${acc.accountNo}`,
              },
            );
          }
          const nextMaturity = addDaysIso(savingMeta.maturityDate, savingMeta.termMonths * 30);
          queueAccountUpdate(acc.id, {
            balanceDeltaMinor: totalAccrued,
            metaJson: JSON.stringify({
              ...savingMeta,
              maturityDate: nextMaturity,
              accruedIntMinor: "0",
            }),
          });
          alerts.push(
            `Sổ tiết kiệm ${acc.accountNo} đáo hạn (${savingMeta.maturityDate}) → Tái tục Gốc + Lãi đến ${nextMaturity}.`,
          );
        } else if (savingMeta.rolloverOption === "PRINCIPAL") {
          // Pay accrued interest to linked CASA & roll over principal
          if (totalAccrued > 0n) {
            glEntries.push(
              {
                ledgerType: "ON_BALANCE",
                side: "DEBIT",
                glCode: "4911",
                accountId: null,
                accountLabel: "4911 - Kết chuyển lãi tiết kiệm đáo hạn",
                currency: acc.currency,
                amountMinor: totalAccrued,
                valueDate: input.toDate,
                narrative: `EOD TRA LAI TIET KIEM ${acc.accountNo}`,
              },
              {
                ledgerType: "ON_BALANCE",
                side: "CREDIT",
                glCode: "4211",
                accountId: savingMeta.linkedCasaAccountId,
                accountLabel: savingMeta.linkedCasaAccountNo || "Linked CASA",
                currency: acc.currency,
                amountMinor: totalAccrued,
                valueDate: input.toDate,
                narrative: `NHAN LAI TIET KIEM DAO HAN ${acc.accountNo}`,
              },
            );
            queueAccountUpdate(savingMeta.linkedCasaAccountId, {
              balanceDeltaMinor: totalAccrued,
            });
          }
          const nextMaturity = addDaysIso(savingMeta.maturityDate, savingMeta.termMonths * 30);
          queueAccountUpdate(acc.id, {
            metaJson: JSON.stringify({
              ...savingMeta,
              maturityDate: nextMaturity,
              accruedIntMinor: "0",
            }),
          });
          alerts.push(
            `Sổ tiết kiệm ${acc.accountNo} đáo hạn (${savingMeta.maturityDate}) → Trả lãi về CASA và Tái tục gốc đến ${nextMaturity}.`,
          );
        } else {
          // NONE: Pay Principal + Accrued Interest to Linked CASA and close saving (EOD-001!)
          const totalPayout = acc.ledgerBalanceMinor + totalAccrued;
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "DEBIT",
            glCode: "4231",
            accountId: acc.id,
            accountLabel: acc.accountNo,
            currency: acc.currency,
            amountMinor: acc.ledgerBalanceMinor,
            valueDate: input.toDate,
            narrative: `EOD TAT TOAN DAO HAN SO TIET KIEM ${acc.accountNo}`,
          });
          if (totalAccrued > 0n) {
            glEntries.push({
              ledgerType: "ON_BALANCE",
              side: "DEBIT",
              glCode: "4911",
              accountId: null,
              accountLabel: "4911 - Kết chuyển lãi phải trả tiền gửi",
              currency: acc.currency,
              amountMinor: totalAccrued,
              valueDate: input.toDate,
              narrative: `EOD KET CHUYEN LAI DAO HAN ${acc.accountNo}`,
            });
          }
          glEntries.push({
            ledgerType: "ON_BALANCE",
            side: "CREDIT",
            glCode: "4211",
            accountId: savingMeta.linkedCasaAccountId,
            accountLabel: savingMeta.linkedCasaAccountNo || "Linked CASA",
            currency: acc.currency,
            amountMinor: totalPayout,
            valueDate: input.toDate,
            narrative: `TRA GOC + LAI TIET KIEM DAO HAN ${acc.accountNo}`,
          });
          queueAccountUpdate(acc.id, {
            balanceDeltaMinor: -acc.ledgerBalanceMinor,
            status: "CLOSED",
            closeDate: input.toDate,
            metaJson: JSON.stringify({ ...savingMeta, accruedIntMinor: "0" }),
          });
          queueAccountUpdate(savingMeta.linkedCasaAccountId, {
            balanceDeltaMinor: totalPayout,
          });
          alerts.push(
            `Sổ tiết kiệm ${acc.accountNo} đã ĐÁO HẠN (${savingMeta.maturityDate}) → Tự động ghi có gốc + lãi vào CASA ${savingMeta.linkedCasaAccountNo}.`,
          );
        }
      } else if (accruedMinor > 0n) {
        queueAccountUpdate(acc.id, {
          metaJson: JSON.stringify({
            ...savingMeta,
            accruedIntMinor: totalAccrued.toString(),
          }),
        });
      }
    }
  }

  // =========================================================================
  // TASK 3 & 4: Loan Interest Accrual, Overdue Marking, Penalty 150%, Group 1-5
  // =========================================================================
  for (const loan of input.loans) {
    if (loan.status !== "ACTIVE" || loan.outstandingMinor <= 0n) {
      continue;
    }

    let maxDaysPastDue = 0;
    let overduePrincipalMinor = 0n;
    let newPenaltyMinor = 0n;
    let hadNewOverdue = false;

    for (const sched of loan.schedules) {
      if (sched.status === "PAID") continue;

      const unpaidPrincipal =
        sched.principalDueMinor > sched.principalPaidMinor
          ? sched.principalDueMinor - sched.principalPaidMinor
          : 0n;

      const dpdTarget = diffDaysIso(sched.dueDate, input.toDate);
      const dpdFrom = Math.max(0, diffDaysIso(sched.dueDate, input.fromDate));

      if (dpdTarget > 0) {
        if (dpdTarget > maxDaysPastDue) maxDaysPastDue = dpdTarget;
        overduePrincipalMinor += unpaidPrincipal;

        if (sched.status !== "OVERDUE") {
          hadNewOverdue = true;
        }

        const deltaOverdueDays = Math.max(0, dpdTarget - dpdFrom);
        if (deltaOverdueDays > 0 && unpaidPrincipal > 0n) {
          // Penalty rate = 150% of in-term rate (SPEC 02 Section 3.2)
          const penalty =
            (unpaidPrincipal *
              BigInt(loan.interestRateBps) *
              150n *
              BigInt(deltaOverdueDays)) /
            (100n * 10000n * 365n);
          newPenaltyMinor += penalty;
        }

        scheduleUpdates.push({
          id: sched.id,
          daysPastDue: dpdTarget,
          status: "OVERDUE",
        });
      } else if (dpdTarget === 0 && sched.status !== "DUE") {
        scheduleUpdates.push({
          id: sched.id,
          daysPastDue: 0,
          status: "DUE",
        });
      }
    }

    // Circular 31/NHNN & Circular 11/2021: routine EOD downgrades on overdue DPD
    // and never silently upgrades bad debt (Groups 2..5) back to Group 1 without formal probation.
    const classifiedGroup = classifyLoanGroupNhnn(maxDaysPastDue);
    const nextLoanGroup = Math.max(loan.loanGroup, classifiedGroup);
    if (hadNewOverdue) {
      loansMovedToOverdueCount += 1;
    }
    if (nextLoanGroup > loan.loanGroup) {
      loansDowngradedCount += 1;
      alerts.push(
        `HĐ vay ${loan.contractRef} quá hạn ${maxDaysPastDue} ngày → Chuyển Nhóm nợ ${loan.loanGroup} → Nhóm ${nextLoanGroup} (Thông tư 31/NHNN).`,
      );
    }

    // Group 1 performing loans accrue interest On-Balance (DR 2911 / CR 7020);
    // Group 2..5 loans stop On-Balance accrual and track uncollected interest Off-Balance (DR 9410 / CR 9999)
    let newAccruedIntMinor = 0n;
    if (loan.interestRateBps > 0) {
      const periodIntMinor =
        (loan.outstandingMinor * BigInt(loan.interestRateBps) * BigInt(daysElapsed)) /
        (10000n * 365n);

      if (nextLoanGroup === 1) {
        newAccruedIntMinor = periodIntMinor;
        if (newAccruedIntMinor > 0n) {
          addToCcyMap(loanAccrualByCcy, loan.currency, newAccruedIntMinor);
          glEntries.push(
            ...buildLoanInterestAccrualEntries({
              currency: loan.currency,
              amountMinor: newAccruedIntMinor,
              valueDate: input.toDate,
              narrative: `EOD DU THU LAI VAY ${loan.contractRef} (${daysElapsed}D @ ${(loan.interestRateBps / 100).toFixed(2)}%/YR)`,
            }),
          );
        }
      } else if (periodIntMinor > 0n) {
        glEntries.push(
          ...buildOverdueLoanOffBalanceEntries({
            currency: loan.currency,
            amountMinor: periodIntMinor,
            valueDate: input.toDate,
            narrative: `EOD THEO DOI NGOAI BANG LAI CHUA THU NHOM ${nextLoanGroup} ${loan.contractRef} (${daysElapsed}D)`,
          }),
        );
      }
    }

    // Overdue Penalty Interest (150%): tracked Off-Balance (DR 9410 / CR 9999) until collected in cash
    if (newPenaltyMinor > 0n) {
      addToCcyMap(loanPenaltyByCcy, loan.currency, newPenaltyMinor);
      glEntries.push(
        ...buildOverdueLoanOffBalanceEntries({
          currency: loan.currency,
          amountMinor: newPenaltyMinor,
          valueDate: input.toDate,
          narrative: `EOD THEO DOI NGOAI BANG LAI PHAT QUA HAN 150% ${loan.contractRef}`,
        }),
      );
    }

    loanUpdates.push({
      id: loan.id,
      contractRef: loan.contractRef,
      accruedIntMinor: loan.accruedIntMinor + newAccruedIntMinor,
      overduePrincipalMinor,
      penaltyIntMinor: loan.penaltyIntMinor + newPenaltyMinor,
      previousLoanGroup: loan.loanGroup,
      loanGroup: nextLoanGroup,
    });
  }

  // =========================================================================
  // TASK 5: Trade Finance — Import L/C Amortization/Expiry & Collection D/A Maturity/Tracer Alerts
  // =========================================================================
  for (const doc of input.tradeDocs) {
    if (doc.status !== "ACTIVE") {
      continue;
    }

    // SPEC 04 §4: Inward Collection D/A Maturity Date & Tracer Date monitoring
    if (doc.docCategory === "COLLECTION_DP" || doc.docCategory === "COLLECTION_DA") {
      let colData: Record<string, unknown> = {};
      try {
        colData = JSON.parse(doc.dataJson) as Record<string, unknown>;
      } catch {
        colData = {};
      }
      const maturityDate = doc.maturityDate || (colData.maturityDate as string | undefined) || null;
      const tracerDate = (colData.tracerDate as string | undefined) || null;
      const isAcceptedDa = doc.docCategory === "COLLECTION_DA" && Boolean(colData.acceptedAt || colData.accepted);

      if (doc.docCategory === "COLLECTION_DA" && maturityDate && doc.outstandingMinor > 0n) {
        const daysToMaturity = diffDaysIso(input.toDate, maturityDate);
        if (daysToMaturity <= 0) {
          collectionsMaturedAlertsCount += 1;
          alerts.push(
            `BCT Nhờ thu D/A ${doc.docRef}${isAcceptedDa ? " (Đã chấp nhận MT412)" : ""} đã ĐẾN HẠN thanh toán (${maturityDate}) — cần thực hiện COL-PAY.`,
          );
        } else if (daysToMaturity <= 7) {
          alerts.push(
            `BCT Nhờ thu D/A ${doc.docRef} sắp đến hạn thanh toán trong ${daysToMaturity} ngày (${maturityDate}).`,
          );
        }
      }

      if (tracerDate && doc.outstandingMinor > 0n && diffDaysIso(tracerDate, input.toDate) >= 0) {
        collectionsTracerAlertsCount += 1;
        alerts.push(
          `BCT Nhờ thu ${doc.docRef} chạm ngày tra soát Tracer Date (${tracerDate}) nhưng chưa thanh toán hết — cần gửi điện tra soát MT499/MT999.`,
        );
      }
      continue;
    }

    if (doc.docCategory !== "IMPORT_LC") {
      continue;
    }

    let parsedData: Record<string, unknown> = {};
    try {
      parsedData = JSON.parse(doc.dataJson) as Record<string, unknown>;
    } catch {
      parsedData = {};
    }

    const amortRaw = parsedData.amortState as LcAmortState | undefined;
    const amortCurrency = amortRaw?.chargeCurrency ?? doc.currency;
    let unearnedRemaining = amortRaw ? BigInt(amortRaw.unearnedFeeRemainingMinor || "0") : 0n;
    const monthlyAmort = amortRaw ? BigInt(amortRaw.monthlyAmortMinor || "0") : 0n;
    let monthsRemaining = amortRaw?.monthsRemaining ?? 0;
    let amortizedTotal = amortRaw ? BigInt(amortRaw.amortizedTotalMinor || "0") : 0n;

    const isPastContingentExpiry =
      Boolean(doc.contingentExpiryDate) && diffDaysIso(doc.contingentExpiryDate!, input.toDate) > 0;

    if (isPastContingentExpiry) {
      // LC-004: Release entire remaining Off-Balance commitment & recognize all remaining unearned fee
      let amortizedNow = 0n;

      if (doc.outstandingMinor > 0n) {
        addToCcyMap(lcOffBalanceReleasedByCcy, doc.currency, doc.outstandingMinor);
        glEntries.push(
          ...buildLcOffBalanceReleaseEntries({
            lcRef: doc.docRef,
            currency: doc.currency,
            amountMinor: doc.outstandingMinor,
            valueDate: input.toDate,
            narrative: `EOD XUAT NGOAI BANG L/C QUA HAN CONTINGENT EXPIRY (${doc.contingentExpiryDate}) / ${doc.docRef}`,
          }),
        );
      }

      if (unearnedRemaining > 0n) {
        amortizedNow = unearnedRemaining;
        amortizedTotal += amortizedNow;
        unearnedRemaining = 0n;
        monthsRemaining = 0;
        lcsAmortizedCount += 1;
        addToCcyMap(lcFeeAmortizedByCcy, amortCurrency, amortizedNow);
        glEntries.push(
          ...buildLcFeeAmortizationEntries({
            lcRef: doc.docRef,
            currency: amortCurrency,
            amountMinor: amortizedNow,
            valueDate: input.toDate,
            narrative: `EOD PHAN BO NOT DOANH THU PHI L/C HET HAN / ${doc.docRef}`,
          }),
        );
      }

      lcsExpiredClosedCount += 1;
      alerts.push(
        `L/C ${doc.docRef} đã quá hạn Contingent Expiry (${doc.contingentExpiryDate}) → Tự động xuất ngoại bảng về 0 và đóng L/C (EXPIRED_CLOSED).`,
      );

      const nextData = {
        ...parsedData,
        ...(amortRaw
          ? {
              amortState: {
                ...amortRaw,
                unearnedFeeRemainingMinor: unearnedRemaining.toString(),
                monthsRemaining,
                amortizedTotalMinor: amortizedTotal.toString(),
              },
            }
          : {}),
        expiredClosedDate: input.toDate,
      };

      tradeDocUpdates.push({
        id: doc.id,
        docRef: doc.docRef,
        status: "EXPIRED_CLOSED",
        outstandingMinor: 0n,
        dataJson: JSON.stringify(nextData),
        expiredClosed: true,
        amortizedFeeMinor: amortizedNow,
        amortCurrency,
      });
      continue;
    }

    // Still ACTIVE: check monthly fee amortization on month-end crossings
    if (monthEndCrossings > 0 && unearnedRemaining > 0n) {
      let amortizedNow: bigint;
      if (monthsRemaining <= monthEndCrossings) {
        amortizedNow = unearnedRemaining;
        unearnedRemaining = 0n;
        monthsRemaining = 0;
      } else {
        const planned = monthlyAmort * BigInt(monthEndCrossings);
        amortizedNow = planned > unearnedRemaining ? unearnedRemaining : planned;
        unearnedRemaining -= amortizedNow;
        monthsRemaining -= monthEndCrossings;
      }

      if (amortizedNow > 0n) {
        amortizedTotal += amortizedNow;
        lcsAmortizedCount += 1;
        addToCcyMap(lcFeeAmortizedByCcy, amortCurrency, amortizedNow);
        glEntries.push(
          ...buildLcFeeAmortizationEntries({
            lcRef: doc.docRef,
            currency: amortCurrency,
            amountMinor: amortizedNow,
            valueDate: input.toDate,
            narrative: `EOD PHAN BO PHI L/C (${monthEndCrossings} KY THANG) / ${doc.docRef}`,
          }),
        );

        const nextData = {
          ...parsedData,
          amortState: {
            ...amortRaw,
            unearnedFeeRemainingMinor: unearnedRemaining.toString(),
            monthsRemaining,
            amortizedTotalMinor: amortizedTotal.toString(),
          },
        };

        tradeDocUpdates.push({
          id: doc.id,
          docRef: doc.docRef,
          status: "ACTIVE",
          outstandingMinor: doc.outstandingMinor,
          dataJson: JSON.stringify(nextData),
          expiredClosed: false,
          amortizedFeeMinor: amortizedNow,
          amortCurrency,
        });
      }
    }

    // Alert if L/C is expiring within 7 days
    if (doc.expiryDate) {
      const daysToExpiry = diffDaysIso(input.toDate, doc.expiryDate);
      if (daysToExpiry >= 0 && daysToExpiry <= 7) {
        alerts.push(`L/C ${doc.docRef} sắp hết hiệu lực trong ${daysToExpiry} ngày (${doc.expiryDate}).`);
      }
    }
  }

  // Validate all generated GL entries obey Double-Entry invariant
  if (glEntries.length > 0) {
    const check = validateGlEntries(glEntries);
    if (!check.valid) {
      return {
        ok: false,
        code: "GL_VALIDATION_FAILED",
        message: check.errors.map((e) => e.message).join("; "),
      };
    }
  }

  return {
    ok: true,
    glEntries,
    accountUpdates: Array.from(accountUpdatesMap.values()),
    loanUpdates,
    scheduleUpdates,
    tradeDocUpdates,
    summary: {
      classroomId: input.classroomId,
      fromDate: input.fromDate,
      toDate: input.toDate,
      daysElapsed,
      monthEndCrossings,
      depositAccrualByCcy: serializeCcyMap(depositAccrualByCcy),
      loanAccrualByCcy: serializeCcyMap(loanAccrualByCcy),
      loanPenaltyByCcy: serializeCcyMap(loanPenaltyByCcy),
      lcFeeAmortizedByCcy: serializeCcyMap(lcFeeAmortizedByCcy),
      lcOffBalanceReleasedByCcy: serializeCcyMap(lcOffBalanceReleasedByCcy),
      accountsAccruedCount,
      savingsMaturedCount,
      loansMovedToOverdueCount,
      loansDowngradedCount,
      lcsAmortizedCount,
      lcsExpiredClosedCount,
      collectionsMaturedAlertsCount,
      collectionsTracerAlertsCount,
      totalGlEntries: glEntries.length,
      alerts,
    },
  };
}
