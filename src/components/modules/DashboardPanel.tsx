"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import { ROLE_LABELS } from "@/types/banking";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface DashboardData {
  counts: {
    pendingL2: number;
    pendingL3: number;
    reverted: number;
    authorized: number;
    customers: number;
    accounts: number;
  };
  totals: {
    customerDepositVndMinor: string;
    customerDepositUsdMinor: string;
  };
  fxRates: Array<{
    currency: string;
    buyRateMinor: string;
    sellRateMinor: string;
    midRateMinor: string;
    effectiveDate: string;
  }>;
  recentLogs: Array<{
    id: string;
    action: string;
    actorRole: string;
    actorName: string;
    entityType: string;
    entityId: string;
    summary: string;
    createdAt: string;
  }>;
}

export function DashboardPanel() {
  const { session, t, openTab, refreshTick, triggerRefresh } = useWorkstation();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch("/api/dashboard", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json) setData(json);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick, session?.user.id]);

  if (!session) return null;
  const roleMeta = ROLE_LABELS[session.user.role];

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-bold text-slate-900">
              {t("Tổng quan Vận hành Chi nhánh", "Branch Operations Overview")}
            </h1>
            <span className="rounded bg-sky-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-800">
              {roleMeta.short}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {session.classroom.name} • {session.user.fullName} •{" "}
            {t("Ngày nghiệp vụ", "Business Date")}:{" "}
            <strong className="font-mono text-slate-700">{session.classroom.businessDate}</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openTab("TT-DEP")}
            className="rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#163766]"
          >
            + {t("Tạo giao dịch Quầy (TT-DEP)", "New Teller Tx (TT-DEP)")}
          </button>
          <button
            type="button"
            onClick={() => openTab("QUEUE")}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t("Mở Hàng đợi Duyệt (QUEUE)", "Open Approval Queue")}
          </button>
          <button
            type="button"
            onClick={triggerRefresh}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            title="Làm mới"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => openTab("QUEUE")}
          className="rounded-xl border border-amber-200 bg-white p-4 text-left shadow-xs transition hover:border-amber-400"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
            <span>{t("Chờ KSV duyệt (Lớp 2)", "Pending KSV (L2)")}</span>
            <Clock className="h-4 w-4" />
          </div>
          <div className="font-num mt-2 text-2xl font-bold text-slate-900">
            {data?.counts.pendingL2 ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t("Trạng thái UNA / PENDING_L2", "Status UNA / PENDING_L2")}
          </div>
        </button>

        <button
          type="button"
          onClick={() => openTab("QUEUE")}
          className="rounded-xl border border-indigo-200 bg-white p-4 text-left shadow-xs transition hover:border-indigo-400"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-indigo-700">
            <span>{t("Chờ Giám đốc (Lớp 3)", "Pending Director (L3)")}</span>
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div className="font-num mt-2 text-2xl font-bold text-slate-900">
            {data?.counts.pendingL3 ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t("Vượt hạn mức > 500M hoặc Miễn phí", "Over 500M limit or Waive fee")}
          </div>
        </button>

        <button
          type="button"
          onClick={() => openTab("QUEUE")}
          className="rounded-xl border border-rose-200 bg-white p-4 text-left shadow-xs transition hover:border-rose-400"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>{t("Trả về tra soát (REV)", "Reverted for Fix (REV)")}</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="font-num mt-2 text-2xl font-bold text-slate-900">
            {data?.counts.reverted ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t("Cần Teller sửa lỗi & nộp v2", "Requires Teller fix & resubmit")}
          </div>
        </button>

        <button
          type="button"
          onClick={() => openTab("GL-VIEW")}
          className="rounded-xl border border-emerald-200 bg-white p-4 text-left shadow-xs transition hover:border-emerald-400"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>{t("Đã hạch toán (AUT)", "Authorized & Posted")}</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="font-num mt-2 text-2xl font-bold text-slate-900">
            {data?.counts.authorized ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t("Đã ghi Sổ cái GL bất biến", "Posted to immutable GL")}
          </div>
        </button>
      </div>

      {/* Balances + FX Rates */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              {t("Tổng tiền gửi Khách hàng", "Total Customer Deposits")}
            </h2>
            <button
              type="button"
              onClick={() => openTab("ACC-ENQ")}
              className="flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
            >
              {t("Chi tiết", "Details")} <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="space-y-3">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">VND (CASA / Saving)</div>
              <div className="font-num mt-0.5 text-lg font-bold text-slate-900">
                {formatMoney(data?.totals.customerDepositVndMinor ?? "0", "VND")}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">
                {t("USD (CASA / Ký quỹ TF)", "USD (CASA / TF Margin)")}
              </div>
              <div className="font-num mt-0.5 text-lg font-bold text-slate-900">
                {formatMoney(data?.totals.customerDepositUsdMinor ?? "0", "USD")}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-500 uppercase">
              <TrendingUp className="h-3.5 w-3.5 text-sky-600" />
              {t("Bảng tỷ giá niêm yết (FX Rates)", "Published FX Rates")}
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              {session.classroom.businessDate}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
                  <th className="py-2 font-semibold">CCY</th>
                  <th className="py-2 text-right font-semibold">{t("Mua vào (Buy)", "Buy")}</th>
                  <th className="py-2 text-right font-semibold">{t("Trung tâm (Mid)", "Mid")}</th>
                  <th className="py-2 text-right font-semibold">{t("Bán ra (Sell)", "Sell")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.fxRates ?? []).map((r) => (
                  <tr key={r.currency} className="hover:bg-slate-50">
                    <td className="py-2 font-mono font-bold text-slate-800">{r.currency}/VND</td>
                    <td className="font-num py-2 text-right text-slate-700">
                      {formatMoney(r.buyRateMinor, "VND", false)}
                    </td>
                    <td className="font-num py-2 text-right font-semibold text-sky-700">
                      {formatMoney(r.midRateMinor, "VND", false)}
                    </td>
                    <td className="font-num py-2 text-right text-slate-700">
                      {formatMoney(r.sellRateMinor, "VND", false)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Audit Trail */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <h2 className="mb-3 text-xs font-bold tracking-wider text-slate-500 uppercase">
          {t("Nhật ký hoạt động gần đây (Audit Trail)", "Recent Audit Trail")}
        </h2>
        <div className="divide-y divide-slate-100">
          {(data?.recentLogs ?? []).length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">Chưa có nhật ký.</div>
          ) : (
            (data?.recentLogs ?? []).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                    {log.action}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-sky-700">
                    {log.entityId}
                  </span>
                  <span className="text-slate-700">{log.summary}</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {log.actorName} • {new Date(log.createdAt).toLocaleTimeString("vi-VN")}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
