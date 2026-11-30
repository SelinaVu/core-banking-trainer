"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FilePlus2,
  Landmark,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { formatMoney, toMinorUnits } from "@/lib/money";
import {
  allocateLoanRepayment,
  generateRepaymentSchedule,
  type LoanRepaymentMethod,
} from "@/engines/rules/credit-saving-engine";
import { buildLoanDisbursementEntries } from "@/engines/gl/gl-engine";

interface CustomerOption {
  id: string;
  cifNo: string;
  fullName: string;
  customerType: string;
}

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  accountTitle: string;
  availableBalanceMinor: string;
  status: string;
  customer: { cifNo: string; fullName: string; customerType: string } | null;
}

interface LoanScheduleRow {
  id: string;
  installmentNo: number;
  dueDate: string;
  principalDueMinor: string;
  interestDueMinor: string;
  principalPaidMinor: string;
  interestPaidMinor: string;
  daysPastDue: number;
  status: string;
}

interface LoanRow {
  id: string;
  contractRef: string;
  currency: string;
  principalMinor: string;
  outstandingMinor: string;
  accruedIntMinor: string;
  overduePrincipalMinor: string;
  penaltyIntMinor: string;
  totalDueTodayMinor: string;
  maxDaysPastDue: number;
  interestRateBps: number;
  termMonths: number;
  repaymentMethod: string;
  loanGroup: number;
  openDate: string;
  maturityDate: string;
  status: string;
  customer: { id: string; cifNo: string; fullName: string; customerType: string };
  workingAccount: { id: string; accountNo: string; currency: string };
  schedules: LoanScheduleRow[];
}

const LOAN_GROUP_META: Record<number, { label: string; color: string }> = {
  1: { label: "Nhóm 1 — Đủ tiêu chuẩn (<10d)", color: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  2: { label: "Nhóm 2 — Cần chú ý (10–90d)", color: "bg-amber-100 text-amber-900 border-amber-300" },
  3: { label: "Nhóm 3 — Dưới tiêu chuẩn (91–180d)", color: "bg-orange-100 text-orange-900 border-orange-300" },
  4: { label: "Nhóm 4 — Nghi ngờ (181–360d)", color: "bg-red-100 text-red-800 border-red-300" },
  5: { label: "Nhóm 5 — Có khả năng mất vốn (>360d)", color: "bg-red-700 text-white border-red-800" },
};

type CrTab = "STAT" | "LOAN" | "PAY";

export function CreditOperationsPanel() {
  const { session, businessDate, t, refreshTick, triggerRefresh, openTab } = useWorkstation();
  const isMaker = session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";

  const [activeTab, setActiveTab] = useState<CrTab>("STAT");
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // ---------------- TAB 2: CR-LOAN ----------------
  const [loanCustomerId, setLoanCustomerId] = useState("");
  const [loanCasaId, setLoanCasaId] = useState("");
  const [loanCurrency, setLoanCurrency] = useState<"VND" | "USD">("VND");
  const [loanPrincipal, setLoanPrincipal] = useState(120_000_000);
  const [loanTermMonths, setLoanTermMonths] = useState(12);
  const [loanAnnualRate, setLoanAnnualRate] = useState(10.0);
  const [loanMethod, setLoanMethod] = useState<LoanRepaymentMethod>("EQUAL_PRINCIPAL");
  const [loanPurpose, setLoanPurpose] = useState("BO SUNG VON LUU DONG NHAP KHAU");

  // ---------------- TAB 3: CR-PAY ----------------
  const [paySource, setPaySource] = useState<"CASA" | "CASH">("CASA");
  const [payCasaId, setPayCasaId] = useState("");
  const [payAmountDisplay, setPayAmountDisplay] = useState(12_000_000);
  const [payNarrative, setPayNarrative] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, cRes, aRes] = await Promise.all([
        fetch("/api/loans", { cache: "no-store" }),
        fetch("/api/customers", { cache: "no-store" }),
        fetch("/api/accounts", { cache: "no-store" }),
      ]);
      if (lRes.ok) {
        const d = await lRes.json();
        const list = (d.loans ?? []) as LoanRow[];
        setLoans(list);
        if (list.length > 0) {
          setSelectedLoanId((prev) => prev || list[0].id);
        }
      }
      if (cRes.ok) {
        const d = await cRes.json();
        const list = (d.customers ?? []) as CustomerOption[];
        setCustomers(list);
        if (list.length > 0) {
          setLoanCustomerId((prev) => prev || list[0].id);
        }
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setAccounts((d.accounts ?? []) as AccountOption[]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const selectedLoan = useMemo(
    () => loans.find((l) => l.id === selectedLoanId) ?? loans[0] ?? null,
    [loans, selectedLoanId],
  );

  // Auto-select disbursement CASA for CR-LOAN
  const loanCustomerCasas = useMemo(() => {
    const cust = customers.find((c) => c.id === loanCustomerId);
    if (!cust) return [];
    return accounts.filter(
      (a) =>
        a.status === "ACTIVE" &&
        a.accountType === "CASA" &&
        a.currency === loanCurrency &&
        a.customer?.cifNo === cust.cifNo,
    );
  }, [customers, loanCustomerId, accounts, loanCurrency]);

  useEffect(() => {
    setLoanCasaId(loanCustomerCasas[0]?.id ?? "");
  }, [loanCustomerCasas]);

  // Auto-select repayment CASA & suggested due amount when selectedLoan changes
  const payCustomerCasas = useMemo(() => {
    if (!selectedLoan) return [];
    return accounts.filter(
      (a) =>
        a.status === "ACTIVE" &&
        a.accountType === "CASA" &&
        a.currency === selectedLoan.currency &&
        a.customer?.cifNo === selectedLoan.customer.cifNo,
    );
  }, [accounts, selectedLoan]);

  useEffect(() => {
    if (!selectedLoan) return;
    setPayCasaId(payCustomerCasas[0]?.id ?? "");
    const dueMinor = BigInt(selectedLoan.totalDueTodayMinor);
    if (dueMinor > 0n) {
      const disp = selectedLoan.currency === "VND" ? Number(dueMinor) : Number(dueMinor) / 100;
      setPayAmountDisplay(disp);
    }
  }, [selectedLoan, payCustomerCasas]);

  // Live preview for CR-LOAN schedule & GL
  const loanSchedulePreview = useMemo(() => {
    const principalMinor = toMinorUnits(loanPrincipal || 0, loanCurrency);
    if (principalMinor <= 0n) return [];
    return generateRepaymentSchedule({
      principalMinor,
      annualRateBps: Math.round((loanAnnualRate || 1) * 100),
      termMonths: loanTermMonths || 1,
      openDate: businessDate,
      repaymentMethod: loanMethod,
    });
  }, [loanPrincipal, loanCurrency, loanAnnualRate, loanTermMonths, businessDate, loanMethod]);

  const loanDisbGlPreview = useMemo(() => {
    const principalMinor = toMinorUnits(loanPrincipal || 0, loanCurrency);
    const casa = loanCustomerCasas.find((a) => a.id === loanCasaId);
    if (principalMinor <= 0n || !casa) return [];
    return buildLoanDisbursementEntries({
      contractRef: "LD-PREVIEW",
      currency: loanCurrency,
      principalMinor,
      loanWorkingAccountId: "301-AUTO",
      loanWorkingAccountLabel: `301-${loanCurrency}-AUTO (TK Vay)`,
      disbursementCasaAccountId: casa.id,
      disbursementCasaAccountLabel: `${casa.accountNo} - ${casa.accountTitle}`,
      valueDate: businessDate,
    });
  }, [loanPrincipal, loanCurrency, loanCustomerCasas, loanCasaId, businessDate]);

  // Live preview for CR-PAY 5-tier priority allocation
  const repayAllocationPreview = useMemo(() => {
    if (!selectedLoan) return null;
    const payMinor = toMinorUnits(payAmountDisplay || 0, selectedLoan.currency);
    return allocateLoanRepayment({
      paymentAmountMinor: payMinor,
      outstandingMinor: BigInt(selectedLoan.outstandingMinor),
      accruedIntMinor: BigInt(selectedLoan.accruedIntMinor),
      penaltyIntMinor: BigInt(selectedLoan.penaltyIntMinor),
      schedules: selectedLoan.schedules.map((s) => ({
        id: s.id,
        installmentNo: s.installmentNo,
        dueDate: s.dueDate,
        principalDueMinor: BigInt(s.principalDueMinor),
        interestDueMinor: BigInt(s.interestDueMinor),
        principalPaidMinor: BigInt(s.principalPaidMinor),
        interestPaidMinor: BigInt(s.interestPaidMinor),
        daysPastDue: s.daysPastDue,
        status: s.status,
      })),
    });
  }, [selectedLoan, payAmountDisplay]);

  async function handleCreateLoan(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: loanCustomerId,
          disbursementCasaAccountId: loanCasaId,
          currency: loanCurrency,
          principalDisplay: Number(loanPrincipal),
          termMonths: Number(loanTermMonths),
          annualRatePct: Number(loanAnnualRate),
          repaymentMethod: loanMethod,
          purpose: loanPurpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error ?? "Lập hợp đồng vay thất bại." });
        return;
      }
      setBanner({
        type: "ok",
        text: `Đã trình duyệt Hợp đồng vay ${data.transaction.txRef} (đáo hạn ${data.transaction.maturityDate}) lên hàng đợi KSV/L3!`,
      });
      triggerRefresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRepayLoan(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedLoan) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/loans/repay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loanContractId: selectedLoan.id,
          fundingSource: paySource,
          debitCasaAccountId: paySource === "CASA" ? payCasaId : undefined,
          paymentAmountDisplay: Number(payAmountDisplay),
          narrative: payNarrative,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error ?? "Lập lệnh thu nợ thất bại." });
        return;
      }
      setBanner({
        type: "ok",
        text: `Đã trình KSV duyệt lệnh thu nợ ${data.transaction.txRef} cho HĐ ${selectedLoan.contractRef}!`,
      });
      triggerRefresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Header & 3 Sub-tabs */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-[#0B1F3A]">
              {t(
                "Tín dụng & Theo dõi Tình trạng Trả nợ (CR-STAT / CR-LOAN / CR-PAY)",
                "Credit Operations & Loan Repayment Tracking",
              )}
            </h1>
            <p className="text-xs text-slate-500">
              Fastpath: <span className="font-mono font-semibold text-[#15489F]">CR-OPS</span> •{" "}
              {t(
                "Phân loại Nhóm nợ 1–5 Thông tư 31/NHNN • Lãi phạt quá hạn 150% • Thu nợ 5 bậc ưu tiên • Tích hợp Instant EOD",
                "SBV Circular 31 Loan Groups 1–5 • 150% Overdue Penalty • 5-Tier Priority Repayment • Instant EOD",
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openTab("STMT")}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              {t("Chạy EOD Tua ngày (STMT)", "Run EOD Time-Travel")}
            </button>
            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("Hàng đợi duyệt (QUEUE)", "Approval Queue")}
            </button>
            <button
              type="button"
              onClick={loadData}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
              title="Refresh"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {(
            [
              { id: "STAT", code: "CR-STAT", label: "1. Tình trạng Trả nợ & Nhóm nợ 1–5", icon: Activity },
              { id: "LOAN", code: "CR-LOAN", label: "2. Lập HĐ Vay & Lịch trả nợ", icon: FilePlus2 },
              { id: "PAY", code: "CR-PAY", label: "3. Thu nợ Ưu tiên 5 Bậc", icon: CreditCard },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setBanner(null);
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition ${
                  active
                    ? "border-[#15489F] bg-[#15489F] text-white shadow-xs"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div>
                  <div className="font-mono text-[10px] font-bold opacity-80">{tab.code}</div>
                  <div className="text-xs font-semibold">{tab.label}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {!isMaker && activeTab !== "STAT" && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>Chuyển sang vai trò Teller (L1) để khởi tạo HĐ vay hoặc lệnh thu nợ, sau đó duyệt tại QUEUE.</span>
        </div>
      )}

      {banner && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{banner.text}</span>
          </div>
          {banner.type === "ok" && (
            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
            >
              Duyệt trên QUEUE →
            </button>
          )}
        </div>
      )}

      {/* ==================== TAB 1: CR-STAT (REPAYMENT STATUS & LOAN GROUPS 1-5) ==================== */}
      {activeTab === "STAT" && (
        <div className="space-y-4">
          {/* Loan Selector Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
            <div className="flex items-center gap-2 text-xs">
              <Landmark className="h-4 w-4 text-[#0E326F]" />
              <span className="font-bold text-slate-800">Hợp đồng vay ({loans.length}):</span>
              <select
                value={selectedLoan?.id ?? ""}
                onChange={(e) => setSelectedLoanId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold"
              >
                {loans.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.contractRef} • CIF {l.customer.cifNo} ({l.customer.fullName}) • Nhóm {l.loanGroup} • {l.status}
                  </option>
                ))}
              </select>
            </div>
            {selectedLoan && (
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${
                    LOAN_GROUP_META[selectedLoan.loanGroup]?.color ?? "bg-slate-100 text-slate-800"
                  }`}
                >
                  {LOAN_GROUP_META[selectedLoan.loanGroup]?.label ?? `Nhóm ${selectedLoan.loanGroup}`}
                </span>
                {selectedLoan.status === "ACTIVE" && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("PAY")}
                    className="rounded-lg bg-[#0E326F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#15489F]"
                  >
                    Thu nợ ngay (CR-PAY) →
                  </button>
                )}
              </div>
            )}
          </div>

          {selectedLoan ? (
            <>
              {/* 5 Loan Health KPI Cards (SPEC 02 §3.3) */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                  <div className="text-[11px] font-semibold text-slate-500">Dư nợ gốc còn lại</div>
                  <div className="font-num mt-1 text-base font-extrabold text-[#0B1F3A]">
                    {formatMoney(selectedLoan.outstandingMinor, selectedLoan.currency)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    Gốc ban đầu: {formatMoney(selectedLoan.principalMinor, selectedLoan.currency)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                  <div className="text-[11px] font-semibold text-slate-500">Lãi dự thu trong hạn (2911)</div>
                  <div className="font-num mt-1 text-base font-extrabold text-sky-700">
                    {formatMoney(selectedLoan.accruedIntMinor, selectedLoan.currency)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    Lãi suất: {(selectedLoan.interestRateBps / 100).toFixed(2)}%/năm ({selectedLoan.repaymentMethod})
                  </div>
                </div>
                <div
                  className={`rounded-xl border p-3.5 shadow-xs ${
                    BigInt(selectedLoan.overduePrincipalMinor) > 0n
                      ? "border-red-300 bg-red-50"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-600">Nợ gốc quá hạn</div>
                  <div
                    className={`font-num mt-1 text-base font-extrabold ${
                      BigInt(selectedLoan.overduePrincipalMinor) > 0n ? "text-red-700" : "text-slate-700"
                    }`}
                  >
                    {formatMoney(selectedLoan.overduePrincipalMinor, selectedLoan.currency)}
                  </div>
                  <div className="mt-0.5 text-[10px] font-semibold text-red-600">
                    {selectedLoan.maxDaysPastDue > 0
                      ? `Quá hạn tối đa: ${selectedLoan.maxDaysPastDue} ngày`
                      : "Chưa phát sinh quá hạn"}
                  </div>
                </div>
                <div
                  className={`rounded-xl border p-3.5 shadow-xs ${
                    BigInt(selectedLoan.penaltyIntMinor) > 0n
                      ? "border-amber-300 bg-amber-50"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-600">Lãi phạt quá hạn (150% / 9410)</div>
                  <div
                    className={`font-num mt-1 text-base font-extrabold ${
                      BigInt(selectedLoan.penaltyIntMinor) > 0n ? "text-amber-800" : "text-slate-700"
                    }`}
                  >
                    {formatMoney(selectedLoan.penaltyIntMinor, selectedLoan.currency)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    Theo dõi ngoại bảng 9410 đến khi thực thu
                  </div>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 shadow-xs">
                  <div className="text-[11px] font-semibold text-indigo-800">Cần thanh toán hôm nay</div>
                  <div className="font-num mt-1 text-base font-extrabold text-indigo-900">
                    {formatMoney(selectedLoan.totalDueTodayMinor, selectedLoan.currency)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-indigo-600">
                    TK vay: {selectedLoan.workingAccount.accountNo}
                  </div>
                </div>
              </div>

              {/* Repayment Schedule Timeline Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-sky-700" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Lịch trả nợ chi tiết ({selectedLoan.schedules.length} kỳ) — Ngày giải ngân: {selectedLoan.openDate} • Đáo hạn: {selectedLoan.maturityDate}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">COB: {businessDate}</span>
                </div>
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Kỳ</th>
                      <th className="px-3 py-2">Ngày đến hạn</th>
                      <th className="px-3 py-2 text-right">Gốc phải trả</th>
                      <th className="px-3 py-2 text-right">Lãi phải trả</th>
                      <th className="px-3 py-2 text-right">Đã thu Gốc</th>
                      <th className="px-3 py-2 text-right">Đã thu Lãi</th>
                      <th className="px-3 py-2 text-center">Quá hạn (DPD)</th>
                      <th className="px-3 py-2">Trạng thái kỳ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedLoan.schedules.map((s) => (
                      <tr
                        key={s.id}
                        className={
                          s.status === "OVERDUE"
                            ? "bg-red-50/70"
                            : s.status === "DUE"
                              ? "bg-amber-50/70"
                              : s.status === "PAID"
                                ? "bg-emerald-50/40"
                                : ""
                        }
                      >
                        <td className="px-3 py-2 font-mono font-bold">#{s.installmentNo}</td>
                        <td className="px-3 py-2 font-mono">{s.dueDate}</td>
                        <td className="font-num px-3 py-2 text-right font-semibold">
                          {formatMoney(s.principalDueMinor, selectedLoan.currency, false)}
                        </td>
                        <td className="font-num px-3 py-2 text-right">
                          {formatMoney(s.interestDueMinor, selectedLoan.currency, false)}
                        </td>
                        <td className="font-num px-3 py-2 text-right text-emerald-700">
                          {formatMoney(s.principalPaidMinor, selectedLoan.currency, false)}
                        </td>
                        <td className="font-num px-3 py-2 text-right text-emerald-700">
                          {formatMoney(s.interestPaidMinor, selectedLoan.currency, false)}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold">
                          {s.daysPastDue > 0 ? (
                            <span className="text-red-700">{s.daysPastDue} ngày</span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                              s.status === "PAID"
                                ? "bg-emerald-100 text-emerald-800"
                                : s.status === "OVERDUE"
                                  ? "bg-red-600 text-white"
                                  : s.status === "DUE"
                                    ? "bg-amber-200 text-amber-900"
                                    : "bg-sky-100 text-sky-800"
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              Chưa có hợp đồng vay nào. Hãy lập hợp đồng vay mới ở tab CR-LOAN.
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CR-LOAN (NEW LOAN CONTRACT) ==================== */}
      {activeTab === "LOAN" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleCreateLoan}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-6"
          >
            <h2 className="text-sm font-bold text-slate-900">CR-LOAN — Lập Hợp đồng Vay & Giải ngân</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Khách hàng vay (CIF) *</label>
                <select
                  value={loanCustomerId}
                  onChange={(e) => setLoanCustomerId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.cifNo} — {c.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">TK CASA nhận giải ngân *</label>
                <select
                  value={loanCasaId}
                  onChange={(e) => setLoanCasaId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {loanCustomerCasas.length === 0 ? (
                    <option value="">(KH chưa có CASA {loanCurrency})</option>
                  ) : (
                    loanCustomerCasas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountNo} ({formatMoney(a.availableBalanceMinor, a.currency, false)})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Tiền tệ</label>
                <select
                  value={loanCurrency}
                  onChange={(e) => setLoanCurrency(e.target.value as "VND" | "USD")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="VND">VND</option>
                  <option value="USD">USD</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Số tiền vay ({loanCurrency}) *</label>
                <input
                  type="number"
                  min={1}
                  value={loanPrincipal}
                  onChange={(e) => setLoanPrincipal(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Kỳ hạn (Tháng)</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={loanTermMonths}
                  onChange={(e) => setLoanTermMonths(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Lãi suất trong hạn (%/năm) *</label>
                <input
                  type="number"
                  step="0.1"
                  min={0.5}
                  max={35}
                  value={loanAnnualRate}
                  onChange={(e) => setLoanAnnualRate(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Phương thức trả nợ *</label>
                <select
                  value={loanMethod}
                  onChange={(e) => setLoanMethod(e.target.value as LoanRepaymentMethod)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="EQUAL_PRINCIPAL">EQUAL_PRINCIPAL — Gốc đều, lãi giảm dần</option>
                  <option value="ANNUITY">ANNUITY — Gốc + lãi cố định hàng kỳ</option>
                  <option value="BULLET">BULLET — Trả lãi hàng kỳ, gốc cuối kỳ</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">Mục đích vay vốn *</label>
              <input
                type="text"
                value={loanPurpose}
                onChange={(e) => setLoanPurpose(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            {/* Live GL Preview */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="text-[11px] font-bold text-slate-700">Live GL Giải ngân (DR 2111 / CR 4211)</div>
              {loanDisbGlPreview.map((g, idx) => (
                <div key={idx} className="flex items-center justify-between text-[11px]">
                  <span className="font-mono font-bold">
                    {g.side === "DEBIT" ? "DR" : "CR"} {g.glCode} — {g.accountLabel}
                  </span>
                  <span className="font-num font-bold">{formatMoney(g.amountMinor, g.currency)}</span>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={!isMaker || submitting || !loanCasaId}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              {submitting ? "Đang gửi..." : "Trình duyệt Hợp đồng vay & Giải ngân (CR-LOAN)"}
            </button>
          </form>

          {/* Right: Live Schedule Preview */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-6">
            <h3 className="mb-2 text-xs font-bold text-slate-900">
              Xem trước Lịch trả nợ tự động ({loanSchedulePreview.length} kỳ — {loanMethod})
            </h3>
            <table className="w-full text-[11px]">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[10px] text-slate-500">
                <tr>
                  <th className="px-2 py-1.5">Kỳ</th>
                  <th className="px-2 py-1.5">Ngày hạn</th>
                  <th className="px-2 py-1.5 text-right">Gốc</th>
                  <th className="px-2 py-1.5 text-right">Lãi</th>
                  <th className="px-2 py-1.5 text-right">Tổng kỳ</th>
                  <th className="px-2 py-1.5 text-right">Dư nợ sau kỳ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loanSchedulePreview.slice(0, 12).map((s) => (
                  <tr key={s.installmentNo}>
                    <td className="px-2 py-1.5 font-mono font-bold">#{s.installmentNo}</td>
                    <td className="px-2 py-1.5 font-mono">{s.dueDate}</td>
                    <td className="font-num px-2 py-1.5 text-right">{formatMoney(s.principalDueMinor, loanCurrency, false)}</td>
                    <td className="font-num px-2 py-1.5 text-right">{formatMoney(s.interestDueMinor, loanCurrency, false)}</td>
                    <td className="font-num px-2 py-1.5 text-right font-bold">{formatMoney(s.totalDueMinor, loanCurrency, false)}</td>
                    <td className="font-num px-2 py-1.5 text-right text-slate-500">
                      {formatMoney(s.remainingBalanceAfterMinor, loanCurrency, false)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: CR-PAY (5-TIER PRIORITY REPAYMENT) ==================== */}
      {activeTab === "PAY" && selectedLoan && repayAllocationPreview && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleRepayLoan}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-6"
          >
            <h2 className="text-sm font-bold text-slate-900">
              CR-PAY — Thu nợ Trong hạn / Quá hạn ({selectedLoan.contractRef})
            </h2>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">Chọn Hợp đồng vay ACTIVE</label>
              <select
                value={selectedLoan.id}
                onChange={(e) => setSelectedLoanId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-semibold"
              >
                {loans
                  .filter((l) => l.status === "ACTIVE")
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.contractRef} • Dư nợ: {formatMoney(l.outstandingMinor, l.currency)} • Nhóm {l.loanGroup}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Nguồn tiền thu nợ</label>
                <select
                  value={paySource}
                  onChange={(e) => setPaySource(e.target.value as "CASA" | "CASH")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="CASA">Trích tài khoản CASA (4211)</option>
                  <option value="CASH">Nộp tiền mặt tại quầy (1011)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Số tiền khách hàng trả ({selectedLoan.currency}) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={payAmountDisplay}
                  onChange={(e) => setPayAmountDisplay(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
            </div>

            {paySource === "CASA" && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">TK CASA trích thu nợ *</label>
                <select
                  value={payCasaId}
                  onChange={(e) => setPayCasaId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {payCustomerCasas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNo} — Khả dụng: {formatMoney(a.availableBalanceMinor, a.currency)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <input
              type="text"
              value={payNarrative}
              onChange={(e) => setPayNarrative(e.target.value)}
              placeholder={`Diễn giải: THU NO HD VAY ${selectedLoan.contractRef}`}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />

            <button
              type="submit"
              disabled={!isMaker || submitting || repayAllocationPreview.totalAppliedMinor <= 0n}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Trình KSV duyệt Thu nợ (CR-PAY)
            </button>
          </form>

          {/* Right: 5-Tier Priority Allocation Breakdown */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-6 space-y-2.5">
            <h3 className="text-xs font-bold text-slate-900">
              Thứ tự ưu tiên phân bổ thu nợ chuẩn Ngân hàng (SPEC 02 §3.4)
            </h3>
            <div className="space-y-1.5 text-xs">
              {[
                { step: "1. Nợ gốc quá hạn (2111)", val: repayAllocationPreview.overduePrincipalPaidMinor, cls: "bg-red-50 text-red-900" },
                { step: "2. Lãi phạt quá hạn 150% (7020 + xuất 9410)", val: repayAllocationPreview.penaltyInterestPaidMinor, cls: "bg-amber-50 text-amber-900" },
                { step: "3. Lãi trong hạn (2911 dự thu / 7020)", val: repayAllocationPreview.inTermInterestPaidMinor, cls: "bg-sky-50 text-sky-900" },
                { step: "4. Gốc trong hạn đến kỳ (2111)", val: repayAllocationPreview.inTermPrincipalPaidMinor, cls: "bg-slate-50 text-slate-800" },
                { step: "5. Trả nợ gốc trước hạn (2111)", val: repayAllocationPreview.prepaymentPrincipalPaidMinor, cls: "bg-emerald-50 text-emerald-900" },
              ].map((row) => (
                <div key={row.step} className={`flex items-center justify-between rounded-lg px-3 py-2 ${row.cls}`}>
                  <span className="font-semibold">{row.step}</span>
                  <span className="font-num font-bold">{formatMoney(row.val, selectedLoan.currency)}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs font-bold text-[#0B1F3A]">
              <span>Tổng hạch toán thu nợ thực tế:</span>
              <span className="font-num text-sm">
                {formatMoney(repayAllocationPreview.totalAppliedMinor, selectedLoan.currency)}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              Dư nợ gốc sau thu: <strong className="font-num">{formatMoney(repayAllocationPreview.nextOutstandingMinor, selectedLoan.currency)}</strong> • Trạng thái sau thu:{" "}
              <strong className="font-mono">{repayAllocationPreview.nextLoanStatus}</strong>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
