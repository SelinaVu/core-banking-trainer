"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import { ROLE_LABELS } from "@/types/banking";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { KpiCard } from "@/components/ui/KpiCard";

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
  const {
    session,
    t,
    businessDate,
    learningMode,
    setGuidedDrawerOpen,
    openTab,
    refreshTick,
    triggerRefresh,
  } = useWorkstation();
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
      {/* Branch Operations Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-base font-bold text-[#031634]">
              {t("Tổng quan Vận hành Chi nhánh", "Branch Operations Overview")}
            </h1>
            <span className="rounded-[4px] bg-[#0E326F]/10 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E326F]">
              {roleMeta.short}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {session.classroom.name} • {session.user.fullName} •{" "}
            {t("Ngày nghiệp vụ", "Business Date")}:{" "}
            <strong className="font-mono text-[#212529]">{businessDate}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openTab("LC-ISS")}
            className="flex items-center gap-1.5 rounded-[5px] bg-[#15489F] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#113B85]"
          >
            <FileText className="h-3.5 w-3.5" />
            {t("+ Phát hành L/C (LC-ISS)", "+ Issue Import L/C (LC-ISS)")}
          </button>
          <button
            type="button"
            onClick={() => openTab("TT-DEP")}
            className="rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#212529] transition hover:border-[#15489F] hover:text-[#15489F]"
          >
            {t("Quầy (TT-DEP)", "Teller (TT-DEP)")}
          </button>
          <button
            type="button"
            onClick={() => openTab("STMT")}
            className="flex items-center gap-1 rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#212529] transition hover:border-[#15489F] hover:text-[#15489F]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#0E326F]" />
            {t("Sao kê & EOD", "Statement & EOD")}
          </button>
          <button
            type="button"
            onClick={triggerRefresh}
            className="rounded-[5px] border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#0E326F]"
            title={t("Làm mới dữ liệu", "Refresh")}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Guided Mode Quick-Start Scenarios (automatically hidden in Exam Lock Mode) */}
      {learningMode === "guided" && (
        <div className="rounded-[6px] border border-[#15489F]/25 bg-gradient-to-r from-[#0E326F]/[0.05] via-white to-[#15489F]/[0.04] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-[#15489F]" />
              <span className="font-display text-xs font-bold text-[#031634]">
                {t(
                  "Bài thực hành đề xuất — Guided Learning Mode",
                  "Recommended Lab Scenarios — Guided Mode",
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setGuidedDrawerOpen(true)}
              className="text-[11px] font-semibold text-[#15489F] hover:underline"
            >
              {t("Mở Trợ lý học tập bên phải →", "Open Right Guided Drawer →")}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            <button
              type="button"
              onClick={() => openTab("LC-ISS")}
              className="flex items-start justify-between gap-2 rounded-[5px] border border-slate-200 bg-white p-2.5 text-left transition hover:border-[#15489F] hover:shadow-xs"
            >
              <div>
                <div className="font-mono text-[10px] font-bold text-[#15489F]">
                  LAB 01 • LC-ISS
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[#212529]">
                  {t("Phát hành Import L/C (MT700)", "Import L/C Issuance (MT700)")}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {t("UCP 600 + Ký quỹ + Live GL Ngoại bảng", "UCP 600 + Margin + Live GL")}
                </div>
              </div>
              <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="flex items-start justify-between gap-2 rounded-[5px] border border-slate-200 bg-white p-2.5 text-left transition hover:border-amber-500 hover:shadow-xs"
            >
              <div>
                <div className="font-mono text-[10px] font-bold text-amber-700">
                  LAB 02 • QUEUE
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[#212529]">
                  {t("Kiểm soát & Tra soát Smart Diff", "KSV Smart Diff & Revert")}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {t("Đánh dấu lỗi từng trường & Duyệt L2/L3", "Field discrepancy tagging & L2/L3")}
                </div>
              </div>
              <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => openTab("STMT")}
              className="flex items-start justify-between gap-2 rounded-[5px] border border-slate-200 bg-white p-2.5 text-left transition hover:border-indigo-500 hover:shadow-xs"
            >
              <div>
                <div className="font-mono text-[10px] font-bold text-indigo-700">
                  LAB 03 • STMT / EOD
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[#212529]">
                  {t("Sao kê Nội/Ngoại bảng & EOD", "On/Off-Balance Statement & EOD")}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {t("Chạy Instant EOD Time Travel (GĐ L3)", "Run Instant EOD Time Travel (L3)")}
                </div>
              </div>
              <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>
          </div>
        </div>
      )}

      {/* 3-Tier Operational KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label={t("Chờ KSV duyệt (L2)", "Pending KSV (L2)")}
          value={loading && !data ? "..." : (data?.counts.pendingL2 ?? 0)}
          sublabel={t("Trạng thái UNA / PENDING_L2", "Status UNA / PENDING_L2")}
          tone="amber"
          icon={<Clock className="h-3.5 w-3.5" />}
          onClick={() => openTab("QUEUE")}
        />
        <KpiCard
          label={t("Chờ Giám đốc (L3)", "Pending Director (L3)")}
          value={loading && !data ? "..." : (data?.counts.pendingL3 ?? 0)}
          sublabel={t("Vượt hạn mức > 500M hoặc Miễn phí", "Over 500M limit or Waive fee")}
          tone="indigo"
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
          onClick={() => openTab("QUEUE")}
        />
        <KpiCard
          label={t("Trả về tra soát (REV)", "Reverted for Fix (REV)")}
          value={loading && !data ? "..." : (data?.counts.reverted ?? 0)}
          sublabel={t("Cần Teller sửa lỗi & nộp v2", "Requires Teller fix & resubmit")}
          tone="crimson"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          onClick={() => openTab("QUEUE")}
        />
        <KpiCard
          label={t("Đã hạch toán (AUT)", "Authorized & Posted")}
          value={loading && !data ? "..." : (data?.counts.authorized ?? 0)}
          sublabel={t("Đã ghi Sổ cái GL bất biến", "Posted to immutable GL")}
          tone="emerald"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          onClick={() => openTab("GL-VIEW")}
        />
      </div>

      {/* Balances + FX Rates */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xs font-bold tracking-wider text-slate-500 uppercase">
              {t("Tổng tiền gửi Khách hàng", "Total Customer Deposits")}
            </h2>
            <button
              type="button"
              onClick={() => openTab("ACC-ENQ")}
              className="flex items-center gap-1 text-xs font-semibold text-[#15489F] hover:underline"
            >
              {t("Chi tiết", "Details")} <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="space-y-3">
            <div className="rounded-[5px] border border-slate-200/80 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500">VND (CASA / Saving)</div>
              <div className="font-num mt-0.5 text-lg font-bold text-[#031634]">
                {formatMoney(data?.totals.customerDepositVndMinor ?? "0", "VND")}
              </div>
            </div>
            <div className="rounded-[5px] border border-slate-200/80 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500">
                {t("USD (CASA / Ký quỹ TF)", "USD (CASA / TF Margin)")}
              </div>
              <div className="font-num mt-0.5 text-lg font-bold text-[#031634]">
                {formatMoney(data?.totals.customerDepositUsdMinor ?? "0", "USD")}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-500 uppercase">
              <TrendingUp className="h-3.5 w-3.5 text-[#15489F]" />
              {t("Bảng tỷ giá niêm yết (FX Rates)", "Published FX Rates")}
            </h2>
            <span className="font-mono text-[11px] text-slate-400">{businessDate}</span>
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
                    <td className="py-2 font-mono font-bold text-[#0E326F]">{r.currency}/VND</td>
                    <td className="font-num py-2 text-right text-slate-700">
                      {formatMoney(r.buyRateMinor, "VND", false)}
                    </td>
                    <td className="font-num py-2 text-right font-bold text-[#15489F]">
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
      <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
        <h2 className="font-display mb-3 text-xs font-bold tracking-wider text-slate-500 uppercase">
          {t("Nhật ký hoạt động gần đây (Audit Trail)", "Recent Audit Trail")}
        </h2>
        <div className="divide-y divide-slate-100">
          {(data?.recentLogs ?? []).length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">
              {t("Chưa có nhật ký.", "No audit logs yet.")}
            </div>
          ) : (
            (data?.recentLogs ?? []).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0E326F]">
                    {log.action}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#15489F]">
                    {log.entityId}
                  </span>
                  <span className="text-[#212529]">{log.summary}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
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
