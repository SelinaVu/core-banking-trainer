"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  FastForward,
  History,
  Lock,
  Play,
  Printer,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import { buildStatementCsv, downloadTextFile } from "@/lib/export-utils";
import { addDaysIso, diffDaysIso } from "@/engines/rules/ucp600-engine";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  productLine: string;
  currency: string;
  accountTitle: string;
  ledgerBalanceMinor: string;
  blockedMinor: string;
  availableBalanceMinor: string;
  customer: { cifNo: string; fullName: string } | null;
}

interface GlRow {
  id: string;
  txRef: string;
  ledgerType: string;
  side: "DEBIT" | "CREDIT";
  glCode: string;
  glNameVi: string;
  glNameEn: string;
  accountNo: string | null;
  currency: string;
  amountMinor: string;
  valueDate: string;
  narrative: string;
}

interface EodRunRecord {
  id: string;
  fromDate: string;
  toDate: string;
  durationMs: number;
  executedBy: { username: string; fullName: string };
  summary: {
    daysElapsed: number;
    totalGlEntries: number;
    accountsAccruedCount: number;
    lcsAmortizedCount: number;
    lcsExpiredClosedCount: number;
    loansDowngradedCount: number;
    alerts?: string[];
    eodTxRef?: string;
  };
  createdAt: string;
}

interface EodLoanInfo {
  id: string;
  contractRef: string;
  currency: string;
  outstandingMinor: string;
  accruedIntMinor: string;
  overduePrincipalMinor: string;
  penaltyIntMinor: string;
  loanGroup: number;
  status: string;
}

interface EodLcInfo {
  id: string;
  docRef: string;
  subType: string;
  currency: string;
  outstandingMinor: string;
  expiryDate: string | null;
  contingentExpiryDate: string | null;
  status: string;
}

export function AccountStatementPanel() {
  const {
    session,
    locale,
    t,
    businessDate,
    refreshSession,
    eodModalOpen,
    setEodModalOpen,
    queueCounts,
    refreshTick,
    triggerRefresh,
  } = useWorkstation();

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedAccountNo, setSelectedAccountNo] = useState<string>("ALL");
  const [ledgerTab, setLedgerTab] = useState<"ON_BALANCE" | "OFF_BALANCE">("ON_BALANCE");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [glEntries, setGlEntries] = useState<GlRow[]>([]);
  const [eodRuns, setEodRuns] = useState<EodRunRecord[]>([]);
  const [eodLoans, setEodLoans] = useState<EodLoanInfo[]>([]);
  const [eodLcs, setEodLcs] = useState<EodLcInfo[]>([]);
  const [loading, setLoading] = useState(true);

  // Instant EOD Modal State
  const [targetDate, setTargetDate] = useState<string>(() => addDaysIso(businessDate, 1));
  const [allowWithPending, setAllowWithPending] = useState<boolean>(true);
  const [eodRunning, setEodRunning] = useState(false);
  const [eodError, setEodError] = useState<string | null>(null);
  const [eodReceipt, setEodReceipt] = useState<{
    fromDate: string;
    toDate: string;
    durationMs: number;
    eodTxRef: string;
    totalGlEntries: number;
    lcsExpiredClosedCount: number;
    lcsAmortizedCount: number;
    loansDowngradedCount: number;
    alerts: string[];
  } | null>(null);

  useEffect(() => {
    setTargetDate(addDaysIso(businessDate, 1));
  }, [businessDate]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetch("/api/accounts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/gl?ledgerType=ALL", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/eod/history", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([accData, glData, eodData]) => {
        if (cancelled) return;
        if (accData?.accounts) {
          const list = accData.accounts as AccountOption[];
          setAccounts(list);
          if (list.length > 0 && selectedAccountNo === "ALL") {
            setSelectedAccountNo(list[0].accountNo);
          }
        }
        if (glData?.entries) {
          setGlEntries(glData.entries as GlRow[]);
        }
        if (eodData) {
          setEodRuns(eodData.runs ?? []);
          setEodLoans(eodData.loans ?? []);
          setEodLcs(eodData.tradeDocs ?? []);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const activeAccount = accounts.find((a) => a.accountNo === selectedAccountNo) ?? null;

  const canRunEod =
    session?.user.role === "DIRECTOR_L3" || session?.user.role === "ADMIN";
  const pendingTotal = queueCounts.pendingL2 + queueCounts.pendingL3;
  const computedJumpDays = diffDaysIso(businessDate, targetDate);

  const displayedRows = useMemo(() => {
    let rows = glEntries.filter((row) => row.ledgerType === ledgerTab);

    if (ledgerTab === "ON_BALANCE" && selectedAccountNo !== "ALL") {
      rows = rows.filter((row) => row.accountNo === selectedAccountNo);
    }

    if (fromDate) {
      rows = rows.filter((row) => row.valueDate >= fromDate);
    }
    if (toDate) {
      rows = rows.filter((row) => row.valueDate <= toDate);
    }

    return rows;
  }, [glEntries, ledgerTab, selectedAccountNo, fromDate, toDate]);

  // Compute Opening / Total Debit / Total Credit / Closing & per-row Running Balance (SPEC 01 Section 4.2)
  const statementStats = useMemo(() => {
    const isAsset =
      activeAccount?.accountType === "NOSTRO" || activeAccount?.accountType === "LOAN_WORKING";
    const allAccountRows =
      ledgerTab === "ON_BALANCE" && activeAccount
        ? glEntries.filter(
            (r) => r.ledgerType === "ON_BALANCE" && r.accountNo === activeAccount.accountNo,
          )
        : [];

    const fullClosingBalance = activeAccount ? BigInt(activeAccount.ledgerBalanceMinor) : 0n;

    // Walk backward from current persisted closing balance across ALL account rows to get true per-row running balance
    const runningMap = new Map<string, bigint>();
    let cursor = fullClosingBalance;
    for (const r of allAccountRows) {
      runningMap.set(r.id, cursor);
      const amt = BigInt(r.amountMinor);
      const rowDelta = isAsset
        ? r.side === "DEBIT"
          ? amt
          : -amt
        : r.side === "CREDIT"
          ? amt
          : -amt;
      cursor -= rowDelta;
    }

    // Compute period totals (respecting optional fromDate / toDate slice)
    const periodRows = allAccountRows.filter(
      (r) => (!fromDate || r.valueDate >= fromDate) && (!toDate || r.valueDate <= toDate),
    );
    let totalDebit = 0n;
    let totalCredit = 0n;
    for (const r of periodRows) {
      const amt = BigInt(r.amountMinor);
      if (r.side === "DEBIT") totalDebit += amt;
      else totalCredit += amt;
    }

    // Closing balance of the selected period = running balance of newest row in period (or current balance if no toDate)
    const closingBalance =
      periodRows.length > 0
        ? (runningMap.get(periodRows[0].id) ?? fullClosingBalance)
        : fullClosingBalance;
    const netChange = isAsset ? totalDebit - totalCredit : totalCredit - totalDebit;
    const openingBalance = closingBalance - netChange;

    return {
      hasAccountScope: Boolean(activeAccount && ledgerTab === "ON_BALANCE"),
      openingBalance,
      totalDebit,
      totalCredit,
      closingBalance,
      runningMap,
    };
  }, [activeAccount, glEntries, ledgerTab, fromDate, toDate]);

  function handleExportCsv() {
    const csv = buildStatementCsv({
      rows: displayedRows,
      runningMap: statementStats.runningMap,
      hasAccountScope: statementStats.hasAccountScope,
      accountNo: activeAccount?.accountNo,
      currency: activeAccount?.currency,
      openingBalanceMinor: statementStats.openingBalance,
      closingBalanceMinor: statementStats.closingBalance,
      fromDate: fromDate || undefined,
      toDate: toDate || businessDate,
    });
    const acctSlug = activeAccount ? activeAccount.accountNo : "ALL";
    downloadTextFile(
      `TDTU_Statement_${acctSlug}_${ledgerTab}_${businessDate}.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
  }

  async function handleRunInstantEod() {
    if (!canRunEod || eodRunning) return;
    if (computedJumpDays <= 0) {
      setEodError("Ngày đích EOD phải lớn hơn ngày nghiệp vụ hiện tại.");
      return;
    }
    setEodRunning(true);
    setEodError(null);

    try {
      const res = await fetch("/api/eod/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetDate,
          allowWithPending,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEodError(data.error ?? "Chạy Instant EOD thất bại.");
      } else {
        setEodReceipt({
          fromDate: data.eodRun.fromDate,
          toDate: data.eodRun.toDate,
          durationMs: data.eodRun.durationMs,
          eodTxRef: data.eodRun.eodTxRef,
          totalGlEntries: data.eodRun.summary.totalGlEntries,
          lcsExpiredClosedCount: data.eodRun.summary.lcsExpiredClosedCount,
          lcsAmortizedCount: data.eodRun.summary.lcsAmortizedCount,
          loansDowngradedCount: data.eodRun.summary.loansDowngradedCount,
          alerts: data.eodRun.summary.alerts ?? [],
        });
        setEodModalOpen(false);
        await refreshSession();
        triggerRefresh();
      }
    } catch {
      setEodError("Lỗi kết nối máy chủ khi chạy Instant EOD.");
    } finally {
      setEodRunning(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Official A4 Print-Only Bank Statement Letterhead */}
      <div className="print-only border-b-2 border-[#031634] pb-3">
        <div className="flex items-start justify-between">
          <div>
            <div className="font-display text-sm font-extrabold text-[#031634]">
              NGÂN HÀNG TMCP MÔ PHỎNG TDTU (TDTU BANK)
            </div>
            <div className="text-xs font-semibold text-slate-700">
              {session?.classroom.branchName} • Mã CN: {session?.classroom.branchCode}
            </div>
            <div className="font-mono text-[11px] text-slate-500">
              Lớp: {session?.classroom.code} • Ngày COB: {businessDate}
            </div>
          </div>
          <div className="text-right">
            <div className="font-display text-base font-extrabold text-[#031634] uppercase">
              SAO KÊ TÀI KHOẢN
            </div>
            <div className="font-mono text-[11px] text-slate-600">
              ACCOUNT STATEMENT ({ledgerTab === "ON_BALANCE" ? "ON-BALANCE" : "OFF-BALANCE"})
            </div>
            <div className="font-mono text-[11px] text-slate-500">
              Kỳ sao kê: {fromDate || "Từ đầu"} → {toDate || businessDate}
            </div>
          </div>
        </div>
        {activeAccount && (
          <div className="mt-2 grid grid-cols-2 gap-2 rounded border border-slate-300 bg-slate-50 p-2 text-xs">
            <div>
              Số TK: <strong className="font-mono">{activeAccount.accountNo}</strong> ({activeAccount.currency})
            </div>
            <div>
              Chủ TK: <strong>{activeAccount.customer?.fullName ?? activeAccount.accountTitle}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Header Strip */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#0E326F] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
              STMT
            </span>
            <h1 className="font-display text-base font-bold text-[#031634]">
              {t(
                "Sao kê Tài khoản (Nội / Ngoại bảng) & Instant EOD",
                "Account Statement (On / Off-Balance) & Instant EOD",
              )}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {t("Ngày nghiệp vụ hệ thống (DB COB):", "Persisted System COB Date:")}{" "}
            <strong className="font-mono text-[#0E326F]">{businessDate}</strong> •{" "}
            {session?.classroom.code}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#212529] hover:border-[#15489F] hover:text-[#15489F]"
          >
            <Printer className="h-3.5 w-3.5" />
            {t("In Sao kê A4", "Print A4")}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#212529] hover:border-[#15489F] hover:text-[#15489F]"
          >
            <Download className="h-3.5 w-3.5" />
            {t("Xuất CSV", "Export CSV")}
          </button>

          <button
            type="button"
            onClick={() => {
              if (canRunEod) {
                setEodError(null);
                setEodModalOpen(true);
              }
            }}
            disabled={!canRunEod}
            title={
              canRunEod
                ? t("Mở hộp thoại chạy Cuối ngày Tức thì (L3)", "Open Instant EOD Time Travel (L3)")
                : t(
                    "Chỉ Giám đốc CN (L3) hoặc Admin mới có quyền chạy EOD — đổi vai trò ở Header",
                    "Director L3 / Admin authority required — switch role in Header",
                  )
            }
            className={`flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-semibold transition ${
              canRunEod
                ? "bg-indigo-700 text-white hover:bg-indigo-800"
                : "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
            }`}
          >
            {canRunEod ? <FastForward className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {t("Instant EOD Time Travel (L3)", "Instant EOD Time Travel (L3)")}
          </button>

          <button
            type="button"
            onClick={triggerRefresh}
            className="rounded-[5px] border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Real EOD Execution Receipt Banner */}
      {eodReceipt && (
        <div className="no-print space-y-1.5 rounded-[6px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                Instant EOD hoàn tất ({eodReceipt.fromDate} → {eodReceipt.toDate}) trong{" "}
                <strong className="font-mono">{eodReceipt.durationMs}ms</strong> • Ref:{" "}
                <strong className="font-mono">{eodReceipt.eodTxRef}</strong> •{" "}
                {eodReceipt.totalGlEntries} bút toán GL đã ghi DB (Σ DR === Σ CR)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEodReceipt(null)}
              className="text-emerald-700 hover:text-emerald-950"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-3 pl-6 font-mono text-[11px] text-emerald-800">
            <span>L/C phân bổ phí: {eodReceipt.lcsAmortizedCount}</span>
            <span>• L/C xuất ngoại bảng hết hạn: {eodReceipt.lcsExpiredClosedCount}</span>
            <span>• HĐ vay chuyển nhóm nợ: {eodReceipt.loansDowngradedCount}</span>
          </div>
          {eodReceipt.alerts.length > 0 && (
            <div className="space-y-0.5 pl-6 text-[11px] text-amber-900">
              {eodReceipt.alerts.map((a, idx) => (
                <div key={idx}>⚠ {a}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Account Selector & 3 Balance Summary Cards */}
      <div className="no-print grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs lg:col-span-4">
          <label className="font-display mb-1.5 block text-[11px] font-bold tracking-wide text-slate-500 uppercase">
            {t("Chọn Tài khoản tra cứu", "Select Account")}
          </label>
          <select
            value={selectedAccountNo}
            onChange={(e) => setSelectedAccountNo(e.target.value)}
            className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs font-semibold text-[#031634]"
          >
            <option value="ALL">{t("Tất cả tài khoản chi nhánh", "All Branch Accounts")}</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.accountNo}>
                {acc.accountNo} ({acc.currency}) — {acc.accountTitle}
              </option>
            ))}
          </select>
          {activeAccount && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
              <span>{activeAccount.customer?.fullName ?? activeAccount.productLine}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0E326F]">
                {activeAccount.accountType}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-8">
          <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500">
              {t("Số dư ghi sổ (Ledger)", "Ledger Balance")}
            </div>
            <div className="font-num mt-1.5 text-lg font-bold text-[#031634]">
              {activeAccount
                ? formatMoney(activeAccount.ledgerBalanceMinor, activeAccount.currency)
                : "—"}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-400">GL On-Balance Book</div>
          </div>

          <div className="rounded-[6px] border border-amber-200 bg-amber-50/40 p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-amber-800">
              {t("Phong tỏa / Ký quỹ (Blocked)", "Blocked / Margin Hold")}
            </div>
            <div className="font-num mt-1.5 text-lg font-bold text-amber-900">
              {activeAccount
                ? formatMoney(activeAccount.blockedMinor, activeAccount.currency)
                : "—"}
            </div>
            <div className="mt-0.5 text-[10px] text-amber-700/80">TF Deposit &amp; Hold</div>
          </div>

          <div className="rounded-[6px] border border-emerald-200 bg-emerald-50/40 p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-emerald-800">
              {t("Số dư khả dụng (Available)", "Available Balance")}
            </div>
            <div className="font-num mt-1.5 text-lg font-bold text-emerald-900">
              {activeAccount
                ? formatMoney(activeAccount.availableBalanceMinor, activeAccount.currency)
                : "—"}
            </div>
            <div className="mt-0.5 text-[10px] text-emerald-700/80">Ledger − Blocked</div>
          </div>
        </div>
      </div>

      {/* Statement Table with On-Balance vs Off-Balance Segmented Tabs */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs">
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLedgerTab("ON_BALANCE")}
              className={`rounded-[5px] px-3 py-1.5 text-xs font-semibold transition ${
                ledgerTab === "ON_BALANCE"
                  ? "bg-[#0E326F] text-white"
                  : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
              }`}
            >
              {t("Nội bảng (On-Balance 1xxx–8xxx)", "On-Balance Sheet (1xxx–8xxx)")}
            </button>
            <button
              type="button"
              onClick={() => setLedgerTab("OFF_BALANCE")}
              className={`rounded-[5px] px-3 py-1.5 text-xs font-semibold transition ${
                ledgerTab === "OFF_BALANCE"
                  ? "bg-indigo-700 text-white"
                  : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
              }`}
            >
              {t("Ngoại bảng (Off-Balance 9xxx • L/C)", "Off-Balance Sheet (9xxx • L/C)")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <span>{t("Từ:", "From:")}</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-[11px] text-[#031634]"
              />
            </label>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <span>{t("Đến:", "To:")}</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-[11px] text-[#031634]"
              />
            </label>
            {(fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setFromDate("");
                  setToDate("");
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
              >
                {t("Xóa lọc", "Clear")}
              </button>
            )}
            <span className="font-mono text-[11px] text-slate-500">
              {displayedRows.length} {t("bút toán thật từ DB", "persisted DB entries")}
            </span>
          </div>
        </div>

        {statementStats.hasAccountScope && activeAccount && (
          <div className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-[#0E326F]/[0.03] px-4 py-2.5 text-xs sm:grid-cols-4">
            <div>
              <span className="text-[10px] font-semibold text-slate-500 uppercase">Số dư đầu kỳ (Opening)</span>
              <div className="font-num font-bold text-[#031634]">
                {formatMoney(statementStats.openingBalance, activeAccount.currency)}
              </div>
            </div>
            <div>
              <span className="text-[10px] font-semibold text-amber-700 uppercase">Tổng PS Nợ (Total DR)</span>
              <div className="font-num font-bold text-amber-800">
                {formatMoney(statementStats.totalDebit, activeAccount.currency)}
              </div>
            </div>
            <div>
              <span className="text-[10px] font-semibold text-emerald-700 uppercase">Tổng PS Có (Total CR)</span>
              <div className="font-num font-bold text-emerald-800">
                {formatMoney(statementStats.totalCredit, activeAccount.currency)}
              </div>
            </div>
            <div>
              <span className="text-[10px] font-semibold text-[#15489F] uppercase">Số dư cuối kỳ (Closing)</span>
              <div className="font-num font-bold text-[#0E326F]">
                {formatMoney(statementStats.closingBalance, activeAccount.currency)}
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Value Date</th>
                <th className="px-4 py-2 text-left font-semibold">Tx Ref</th>
                <th className="px-4 py-2 text-left font-semibold">GL Code</th>
                <th className="px-4 py-2 text-left font-semibold">{t("Diễn giải", "Narrative")}</th>
                <th className="px-4 py-2 text-right font-semibold">{t("Phát sinh Nợ (DR)", "Debit (DR)")}</th>
                <th className="px-4 py-2 text-right font-semibold">{t("Phát sinh Có (CR)", "Credit (CR)")}</th>
                <th className="px-4 py-2 text-right font-semibold">{t("Số dư lũy kế", "Running Bal.")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    {ledgerTab === "OFF_BALANCE"
                      ? t(
                          "Chưa có bút toán Ngoại bảng nào trong DB. Hãy phát hành & duyệt 3 cấp một Import L/C (LC-ISS → QUEUE) để ghi nhận cam kết 9211/9999.",
                          "No Off-Balance entries in DB yet. Issue and authorize an Import L/C to post 9211/9999.",
                        )
                      : t("Chưa có bút toán Nội bảng phát sinh.", "No On-Balance entries found.")}
                  </td>
                </tr>
              ) : (
                displayedRows.map((row) => {
                  const runBal = statementStats.runningMap.get(row.id);
                  return (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-slate-600">{row.valueDate}</td>
                      <td className="px-4 py-2 font-mono font-bold text-[#15489F]">{row.txRef}</td>
                      <td className="px-4 py-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#0E326F]">
                          {row.glCode}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-500">
                          {locale === "en" ? row.glNameEn : row.glNameVi}
                        </span>
                      </td>
                      <td className="max-w-xs truncate px-4 py-2 text-[#212529]">{row.narrative}</td>
                      <td className="font-num px-4 py-2 text-right font-semibold text-amber-800">
                        {row.side === "DEBIT" ? formatMoney(row.amountMinor, row.currency) : "—"}
                      </td>
                      <td className="font-num px-4 py-2 text-right font-semibold text-emerald-800">
                        {row.side === "CREDIT" ? formatMoney(row.amountMinor, row.currency) : "—"}
                      </td>
                      <td className="font-num px-4 py-2 text-right font-bold text-[#031634]">
                        {runBal !== undefined ? formatMoney(runBal, row.currency) : "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Print-Only Statement Signature Footer */}
      <div className="print-only print-break-avoid mt-6 border-t border-slate-300 pt-4 text-xs">
        <div className="grid grid-cols-2 gap-8 text-center">
          <div>
            <div className="font-bold uppercase">Giao dịch viên lập sao kê</div>
            <div className="text-[10px] italic text-slate-500">(Ký, ghi rõ họ tên)</div>
            <div className="mt-10 font-semibold">{session?.user.fullName}</div>
          </div>
          <div>
            <div className="font-bold uppercase">Kiểm soát viên xác nhận</div>
            <div className="text-[10px] italic text-slate-500">(Ký, đóng dấu chi nhánh)</div>
            <div className="mt-10 font-semibold">{session?.classroom.branchName}</div>
          </div>
        </div>
      </div>

      {/* EOD Impact Monitor: Loans (Circular 31) + L/Cs + EodRun History */}
      <div className="no-print grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Live Portfolio Status (Loans + L/Cs) */}
        <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display mb-2.5 text-xs font-bold text-[#031634] uppercase">
            {t("Theo dõi Danh mục chịu tác động EOD (Vay & L/C)", "EOD Portfolio Monitor (Loans & L/Cs)")}
          </div>
          <div className="space-y-2.5 text-xs">
            {eodLoans.map((l) => (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-slate-200 bg-slate-50/70 px-3 py-2"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-[#0E326F]">{l.contractRef}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        l.loanGroup >= 2
                          ? "bg-[#FEF2F2] text-[#C5050C] ring-1 ring-red-200"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      Nhóm {l.loanGroup} (TT31)
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Dự thu lãi: {formatMoney(l.accruedIntMinor, l.currency)} • Quá hạn:{" "}
                    {formatMoney(l.overduePrincipalMinor, l.currency)} • Phạt 150%:{" "}
                    {formatMoney(l.penaltyIntMinor, l.currency)}
                  </div>
                </div>
                <div className="font-num font-bold text-[#031634]">
                  {formatMoney(l.outstandingMinor, l.currency)}
                </div>
              </div>
            ))}

            {eodLcs.map((lc) => (
              <div
                key={lc.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-indigo-200/80 bg-indigo-50/40 px-3 py-2"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-indigo-900">{lc.docRef}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                      {lc.status}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-600">
                    Expiry: {lc.expiryDate} • Contingent (+15d): {lc.contingentExpiryDate}
                  </div>
                </div>
                <div className="font-num font-bold text-indigo-900">
                  OB: {formatMoney(lc.outstandingMinor, lc.currency)}
                </div>
              </div>
            ))}

            {eodLoans.length === 0 && eodLcs.length === 0 && (
              <div className="py-4 text-center text-slate-400">
                Chưa có khoản vay hoặc L/C đang theo dõi.
              </div>
            )}
          </div>
        </div>

        {/* EodRun History Table */}
        <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#031634] uppercase">
            <History className="h-3.5 w-3.5 text-indigo-700" />
            {t(`Biên bản Chạy Cuối ngày (EodRun: ${eodRuns.length})`, `EOD Run History (${eodRuns.length})`)}
          </div>
          {eodRuns.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              {t("Chưa có lần chạy Instant EOD nào trong lớp học này.", "No EOD runs recorded yet.")}
            </div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {eodRuns.slice(0, 6).map((run) => (
                <div
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-slate-200 px-3 py-2"
                >
                  <div>
                    <div className="font-mono font-bold text-[#031634]">
                      {run.fromDate} → {run.toDate}{" "}
                      <span className="text-indigo-700">(+{run.summary.daysElapsed}d)</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {run.executedBy.username} • {run.summary.totalGlEntries} GL •{" "}
                      {run.summary.lcsExpiredClosedCount} L/C closed •{" "}
                      {run.summary.loansDowngradedCount} loan downgrade
                    </div>
                  </div>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                    {run.durationMs}ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* INSTANT EOD TIME TRAVEL MODAL (Director L3) */}
      {eodModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#031634]/65 p-4 backdrop-blur-[2px]"
          onClick={() => !eodRunning && setEodModalOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-[6px] border border-slate-300 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-[3px] w-full bg-indigo-600" />

            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-[5px] bg-indigo-700 text-white">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-bold text-[#031634]">
                    {t("Instant EOD Time Travel (Chạy Cuối Ngày DB)", "Instant EOD Time Travel (Real COB)")}
                  </h2>
                  <p className="font-mono text-[11px] text-slate-500">
                    L3 Branch Director • {session?.classroom.code} • {session?.user.username}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={eodRunning}
                onClick={() => setEodModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5 text-xs">
              {eodError && (
                <div className="rounded-[5px] border border-red-200 bg-[#FEF2F2] px-3 py-2 font-medium text-[#C5050C]">
                  {eodError}
                </div>
              )}

              {/* Current Date -> Target Date */}
              <div className="flex items-center justify-between rounded-[6px] border border-indigo-200 bg-indigo-50/70 p-3.5">
                <div>
                  <div className="text-[10px] font-bold text-indigo-700 uppercase">
                    {t("Ngày hiện tại (COB)", "Current Date")}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold text-[#031634]">
                    {businessDate}
                  </div>
                </div>
                <FastForward className="h-5 w-5 text-indigo-600" />
                <div className="text-right">
                  <div className="text-[10px] font-bold text-indigo-700 uppercase">
                    {t("Ngày đích EOD", "Target Date")}
                  </div>
                  <input
                    type="date"
                    value={targetDate}
                    min={addDaysIso(businessDate, 1)}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="mt-0.5 rounded border border-indigo-300 bg-white px-2 py-0.5 font-mono text-sm font-bold text-indigo-800"
                  />
                </div>
              </div>

              {/* Quick Jump Presets */}
              <div>
                <div className="mb-1.5 font-semibold text-slate-700">
                  {t("Chọn nhanh bước nhảy Time-Travel:", "Quick Time-Travel Jump:")}
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[
                    { days: 1, label: "+1D" },
                    { days: 15, label: "+15D" },
                    { days: 30, label: "+30D" },
                    { days: 45, label: "+45D" },
                    { days: 110, label: "+110D" },
                  ].map((opt) => (
                    <button
                      key={opt.days}
                      type="button"
                      disabled={eodRunning}
                      onClick={() => setTargetDate(addDaysIso(businessDate, opt.days))}
                      className={`rounded-[5px] border py-1.5 font-mono text-xs font-bold transition ${
                        computedJumpDays === opt.days
                          ? "border-indigo-600 bg-indigo-700 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-indigo-400"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Pre-EOD Pending Guard */}
              {pendingTotal > 0 && (
                <div className="space-y-2 rounded-[6px] border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>
                      {t(
                        `Pre-EOD Guard: Còn ${pendingTotal} giao dịch chưa duyệt (L2/L3).`,
                        `Pre-EOD Guard: ${pendingTotal} pending L2/L3 transactions in queue.`,
                      )}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={allowWithPending}
                      onChange={(e) => setAllowWithPending(e.target.checked)}
                      className="h-3.5 w-3.5 accent-indigo-700"
                    />
                    {t(
                      "Giữ nguyên hàng đợi chờ duyệt và tiếp tục chạy Instant EOD",
                      "Keep pending queue intact and proceed with Instant EOD",
                    )}
                  </label>
                </div>
              )}

              {/* Real Pipeline Description */}
              <div className="space-y-1.5 rounded-[6px] border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
                <div className="font-display font-bold text-slate-700 uppercase">
                  {t("Pipeline 5 tác vụ Atomic Batch (DB thật)", "Atomic Batch COB Pipeline")}
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  1. Dự chi lãi CASA/Tiết kiệm ACT/365 (DR 8010 / CR 4911)
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  2. Dự thu lãi vay (2911/7020), phạt quá hạn 150% &amp; Nhóm nợ 1–5 (TT31)
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  3. Phân bổ phí L/C (DR 4881 / CR 7113) theo mốc cuối tháng
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  4. Xuất ngoại bảng L/C quá hạn Contingent Expiry +15d (DR 9999 / CR 9211)
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  5. Ghi biên bản EodRun &amp; tăng Classroom.businessDate cô lập theo lớp
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                disabled={eodRunning}
                onClick={() => setEodModalOpen(false)}
                className="rounded-[5px] border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {t("Hủy", "Cancel")}
              </button>
              <button
                type="button"
                disabled={eodRunning || !canRunEod || computedJumpDays <= 0}
                onClick={() => void handleRunInstantEod()}
                className="flex items-center gap-1.5 rounded-[5px] bg-indigo-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" />
                {eodRunning
                  ? t("Đang chạy Atomic Batch...", "Running Atomic Batch...")
                  : t(`Chạy Instant EOD (+${Math.max(0, computedJumpDays)}D)`, `Execute EOD (+${Math.max(0, computedJumpDays)}D)`)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
