import { describe, expect, it } from "vitest";
import {
  allocateLoanRepayment,
  computeSavingClosure,
  computeSavingOpenTerms,
  generateRepaymentSchedule,
} from "@/engines/rules/credit-saving-engine";
import {
  buildCashWithdrawalEntries,
  buildCitadTransferEntries,
  buildLoanDisbursementEntries,
  buildLoanRepaymentEntries,
  buildSavingCloseEntries,
  buildSavingOpenEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { runInstantEodEngine } from "@/engines/eod/eod-engine";

describe("SPEC 02 — Teller, Saving (ARREAR/DISCOUNTED/Pre-Closure), Credit & EOD-001", () => {
  it("EOD-001: ARREAR Saving VND 100M, 3M (90d), 6%/yr -> EOD +30d accrues 493,150/493,151 VND -> EOD +60d matures & credits CASA with principal + 90d interest", () => {
    const terms = computeSavingOpenTerms({
      principalMinor: 100_000_000n,
      annualRateBps: 600,
      termMonths: 3,
      openDate: "2026-11-26",
      interestMethod: "ARREAR",
    });
    expect(terms.termDays).toBe(90);
    expect(terms.maturityDate).toBe("2027-02-24");

    const openGl = buildSavingOpenEntries({
      savingRef: "SV-26330-00001",
      currency: "VND",
      principalMinor: 100_000_000n,
      fundingSource: "CASA",
      linkedCasaAccountId: "CASA-1",
      linkedCasaAccountLabel: "CASA",
      savingAccountId: "SAV-1",
      savingAccountLabel: "SAVING",
      prepaidInterestMinor: 0n,
      valueDate: "2026-11-26",
    });
    expect(validateGlEntries(openGl).valid).toBe(true);

    const initialMeta = JSON.stringify({
      interestMethod: "ARREAR",
      termMonths: 3,
      maturityDate: "2027-02-24",
      rolloverOption: "NONE",
      linkedCasaAccountId: "CASA-1",
      linkedCasaAccountNo: "101-VND-10000011",
      accruedIntMinor: "0",
      prepaidIntMinor: "0",
      demandRateBps: 20,
    });

    // Jump +30 days
    const eod1 = runInstantEodEngine({
      classroomId: "cls-1",
      fromDate: "2026-11-26",
      toDate: "2026-12-26",
      accounts: [
        {
          id: "SAV-1",
          accountNo: "201-VND-10000011",
          accountType: "SAVING",
          currency: "VND",
          ledgerBalanceMinor: 100_000_000n,
          interestRateBps: 600,
          status: "ACTIVE",
          metaJson: initialMeta,
        },
      ],
      loans: [],
      tradeDocs: [],
    });
    expect(eod1.ok).toBe(true);
    if (!eod1.ok) return;
    // 100,000,000 * 600 * 30 / (10000 * 365) = 493,150 VND (integer floor)
    expect(eod1.summary.depositAccrualByCcy.VND).toBe("493150");
    const savUpd1 = eod1.accountUpdates.find((u) => u.id === "SAV-1");
    expect(savUpd1?.metaJson).toBeTruthy();

    // Jump +60 days to maturity (2027-02-24)
    const eod2 = runInstantEodEngine({
      classroomId: "cls-1",
      fromDate: "2026-12-26",
      toDate: "2027-02-24",
      accounts: [
        {
          id: "SAV-1",
          accountNo: "201-VND-10000011",
          accountType: "SAVING",
          currency: "VND",
          ledgerBalanceMinor: 100_000_000n,
          interestRateBps: 600,
          status: "ACTIVE",
          metaJson: savUpd1!.metaJson!,
        },
      ],
      loans: [],
      tradeDocs: [],
    });
    expect(eod2.ok).toBe(true);
    if (!eod2.ok) return;
    expect(eod2.summary.savingsMaturedCount).toBe(1);
    const savClosed = eod2.accountUpdates.find((u) => u.id === "SAV-1");
    const casaCredited = eod2.accountUpdates.find((u) => u.id === "CASA-1");
    expect(savClosed?.status).toBe("CLOSED");
    expect(savClosed?.balanceDeltaMinor).toBe(-100_000_000n);
    // Principal 100M + 30d (493,150) + 60d (986,301) = 101,479,451 VND
    expect(casaCredited?.balanceDeltaMinor).toBe(101_479_451n);
    expect(validateGlEntries(eod2.glEntries).valid).toBe(true);
  });

  it("SAV-CLS Pre-Closure: reverses excess EOD accrual (ARREAR) and claws back upfront interest (DISCOUNTED) with balanced GL", () => {
    const preArrear = computeSavingClosure({
      principalMinor: 100_000_000n,
      annualRateBps: 600,
      demandRateBps: 20,
      interestMethod: "ARREAR",
      openDate: "2026-11-26",
      maturityDate: "2027-02-24",
      closeDate: "2026-12-26", // 30 days actual
      accruedIntMinor: 493_150n,
      prepaidIntMinor: 0n,
    });
    expect(preArrear.isPreClosure).toBe(true);
    // Demand rate 0.20% for 30d = 16,438 VND -> reversal = 493,150 - 16,438 = 476,712 VND
    expect(preArrear.earnedInterestMinor).toBe(16_438n);
    expect(preArrear.accrualReversalMinor).toBe(476_712n);
    const arrearGl = buildSavingCloseEntries({
      savingRef: "SV-26360-00001",
      currency: "VND",
      principalMinor: 100_000_000n,
      savingAccountId: "SAV-1",
      savingAccountLabel: "SAV",
      payoutCasaAccountId: "CASA-1",
      payoutCasaAccountLabel: "CASA",
      ...preArrear,
      valueDate: "2026-12-26",
    });
    expect(validateGlEntries(arrearGl).valid).toBe(true);

    const preDisc = computeSavingClosure({
      principalMinor: 100_000_000n,
      annualRateBps: 600,
      demandRateBps: 20,
      interestMethod: "DISCOUNTED",
      openDate: "2026-11-26",
      maturityDate: "2027-02-24",
      closeDate: "2026-12-26",
      accruedIntMinor: 0n,
      prepaidIntMinor: 1_479_452n,
    });
    expect(preDisc.prepaidClawbackMinor).toBe(1_479_452n - 16_438n);
    expect(preDisc.netPayoutToCustomerMinor).toBe(100_000_000n - preDisc.prepaidClawbackMinor);
    const discGl = buildSavingCloseEntries({
      savingRef: "SV-26360-00002",
      currency: "VND",
      principalMinor: 100_000_000n,
      savingAccountId: "SAV-2",
      savingAccountLabel: "SAV2",
      payoutCasaAccountId: "CASA-1",
      payoutCasaAccountLabel: "CASA",
      ...preDisc,
      valueDate: "2026-12-26",
    });
    expect(validateGlEntries(discGl).valid).toBe(true);
  });

  it("CR-LOAN & CR-PAY: 3 schedule methods sum strictly to principal; 5-tier priority repayment settles Overdue Principal -> Penalty -> Interest -> Due Principal with balanced GL", () => {
    for (const method of ["EQUAL_PRINCIPAL", "ANNUITY", "BULLET"] as const) {
      const sched = generateRepaymentSchedule({
        principalMinor: 120_000_000n,
        annualRateBps: 1000,
        termMonths: 12,
        openDate: "2026-11-26",
        repaymentMethod: method,
      });
      expect(sched.length).toBe(12);
      const sumP = sched.reduce((a, s) => a + s.principalDueMinor, 0n);
      expect(sumP).toBe(120_000_000n);
      expect(sched[11].remainingBalanceAfterMinor).toBe(0n);
    }

    const disbGl = buildLoanDisbursementEntries({
      contractRef: "LD-26330-00009",
      currency: "VND",
      principalMinor: 120_000_000n,
      loanWorkingAccountId: "LOAN-1",
      loanWorkingAccountLabel: "301-VND",
      disbursementCasaAccountId: "CASA-1",
      disbursementCasaAccountLabel: "101-VND",
      valueDate: "2026-11-26",
    });
    expect(validateGlEntries(disbGl).valid).toBe(true);

    // 5-tier priority repayment with partial payment covering overdue principal + penalty + partial interest
    const alloc = allocateLoanRepayment({
      paymentAmountMinor: 11_000_000n,
      outstandingMinor: 120_000_000n,
      accruedIntMinor: 800_000n,
      penaltyIntMinor: 200_000n,
      schedules: [
        {
          id: "s1",
          installmentNo: 1,
          dueDate: "2026-12-26",
          principalDueMinor: 10_000_000n,
          interestDueMinor: 1_000_000n,
          principalPaidMinor: 0n,
          interestPaidMinor: 0n,
          daysPastDue: 15,
          status: "OVERDUE",
        },
        {
          id: "s2",
          installmentNo: 2,
          dueDate: "2027-01-25",
          principalDueMinor: 10_000_000n,
          interestDueMinor: 900_000n,
          principalPaidMinor: 0n,
          interestPaidMinor: 0n,
          daysPastDue: 0,
          status: "UPCOMING",
        },
      ],
    });
    expect(alloc.overduePrincipalPaidMinor).toBe(10_000_000n);
    expect(alloc.penaltyInterestPaidMinor).toBe(200_000n);
    expect(alloc.inTermInterestPaidMinor).toBe(800_000n);
    expect(alloc.accruedReceivableSettledMinor).toBe(800_000n);
    expect(alloc.directInterestIncomeMinor).toBe(200_000n);
    expect(alloc.nextOutstandingMinor).toBe(110_000_000n);
    expect(alloc.nextPenaltyIntMinor).toBe(0n);

    const payGl = buildLoanRepaymentEntries({
      repayRef: "LP-26330-00001",
      contractRef: "LD-26330-00009",
      currency: "VND",
      fundingSource: "CASA",
      debitCasaAccountId: "CASA-1",
      debitCasaAccountLabel: "101-VND",
      loanWorkingAccountId: "LOAN-1",
      loanWorkingAccountLabel: "301-VND",
      totalAppliedMinor: alloc.totalAppliedMinor,
      totalPrincipalPaidMinor: alloc.totalPrincipalPaidMinor,
      accruedReceivableSettledMinor: alloc.accruedReceivableSettledMinor,
      directInterestIncomeMinor: alloc.directInterestIncomeMinor,
      penaltyInterestPaidMinor: alloc.penaltyInterestPaidMinor,
      valueDate: "2027-01-10",
    });
    expect(validateGlEntries(payGl).valid).toBe(true);
    // Releases 9410 off-balance penalty tracking
    expect(payGl.some((e) => e.ledgerType === "OFF_BALANCE" && e.glCode === "9410" && e.side === "CREDIT")).toBe(true);
  });

  it("TT-WDR & TT-TRF-CITAD produce balanced GL entries", () => {
    const wdr = buildCashWithdrawalEntries({
      debitAccountId: "CASA-1",
      debitAccountLabel: "101-VND",
      currency: "VND",
      amountMinor: 50_000_000n,
      feeMinor: 10_000n,
      waiveCharges: false,
      valueDate: "2026-11-26",
      narrative: "WITHDRAW",
    });
    expect(validateGlEntries(wdr).valid).toBe(true);

    const citad = buildCitadTransferEntries({
      debitAccountId: "CASA-1",
      debitAccountLabel: "101-VND",
      currency: "VND",
      amountMinor: 100_000_000n,
      feeMinor: 22_000n,
      waiveCharges: false,
      valueDate: "2026-11-26",
      narrative: "CITAD",
    });
    expect(validateGlEntries(citad).valid).toBe(true);
  });
});
