"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  Undo2,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import type { FieldDiscrepancy, SerializedGlEntry, TxStatus } from "@/types/banking";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface ReviewRecord {
  id: string;
  version: number;
  action: string;
  reviewerRole: string;
  reviewerName: string;
  comment: string;
  discrepancies: FieldDiscrepancy[];
  createdAt: string;
}

interface TxRecord {
  id: string;
  txRef: string;
  module: string;
  txType: string;
  currency: string;
  amountMinor: string;
  amountVndEquivMinor: string;
  waiveCharges: boolean;
  narrative: string;
  valueDate: string;
  status: TxStatus;
  version: number;
  payload: Record<string, unknown>;
  glPreview: SerializedGlEntry[];
  escalationReasons: string[];
  creator: { id: string; username: string; fullName: string; role: string };
  checker: { id: string; username: string; fullName: string; role: string } | null;
  director: { id: string; username: string; fullName: string; role: string } | null;
  reviews: ReviewRecord[];
  updatedAt: string;
}

const STATUS_BADGES: Record<TxStatus, { labelVi: string; labelEn: string; cls: string }> = {
  DRAFT: { labelVi: "Nháp", labelEn: "DRAFT", cls: "bg-slate-100 text-slate-700" },
  PENDING_L2: { labelVi: "Chờ KSV (L2)", labelEn: "PENDING_L2", cls: "bg-amber-100 text-amber-800" },
  PENDING_L3: { labelVi: "Chờ GĐ CN (L3)", labelEn: "PENDING_L3", cls: "bg-indigo-100 text-indigo-800" },
  REVERTED: { labelVi: "Trả về sửa (REV)", labelEn: "REVERTED", cls: "bg-rose-100 text-rose-800" },
  AUTHORIZED: { labelVi: "Đã duyệt (AUT)", labelEn: "AUTHORIZED", cls: "bg-emerald-100 text-emerald-800" },
  REVERSED: { labelVi: "Đã đảo (RVS)", labelEn: "REVERSED", cls: "bg-slate-200 text-slate-600 line-through" },
};

const FIELD_OPTIONS = [
  { path: "narrative", label: "Diễn giải giao dịch (Narrative)" },
  { path: "amountDisplay", label: "Số tiền giao dịch (Amount)" },
  { path: "creditAccountId", label: "Tài khoản Ghi có (Credit Account)" },
  { path: "debitAccountId", label: "Tài khoản Ghi nợ (Debit Account)" },
  { path: "waiveCharges", label: "Miễn phí dịch vụ (Waive Charges)" },
];

const ERROR_CODE_OPTIONS = [
  { code: "INVALID_NARRATIVE", label: "Sai quy chuẩn diễn giải / Thiếu số HĐ" },
  { code: "WRONG_AMOUNT", label: "Sai số tiền so với chứng từ gốc" },
  { code: "WRONG_ACCOUNT", label: "Chọn nhầm số tài khoản khách hàng" },
  { code: "UNAUTHORIZED_WAIVE", label: "Miễn phí chưa có tờ trình phê duyệt" },
];

export function ApprovalQueuePanel() {
  const { session, t, refreshTick, triggerRefresh } = useWorkstation();
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // KSV / Director review controls
  const [reviewComment, setReviewComment] = useState("");
  const [discrepancies, setDiscrepancies] = useState<FieldDiscrepancy[]>([]);
  const [newFieldPath, setNewFieldPath] = useState("narrative");
  const [newErrorCode, setNewErrorCode] = useState("INVALID_NARRATIVE");
  const [newFieldComment, setNewFieldComment] = useState("");

  // Teller inline fix controls for REVERTED transactions
  const [fixAmount, setFixAmount] = useState("");
  const [fixNarrative, setFixNarrative] = useState("");
  const [fixWaive, setFixWaive] = useState(false);

  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const url =
      statusFilter === "ALL"
        ? "/api/transactions"
        : `/api/transactions?status=${encodeURIComponent(statusFilter)}`;
    fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.transactions) {
          const list = data.transactions as TxRecord[];
          setTxs(list);
          if (list.length > 0 && !list.some((x) => x.id === selectedId)) {
            setSelectedId(list[0].id);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [statusFilter, refreshTick, session?.user.id]);

  const selected = txs.find((x) => x.id === selectedId) ?? txs[0] ?? null;

  useEffect(() => {
    if (!selected) return;
    setReviewComment("");
    setDiscrepancies([]);
    setActionMsg(null);
    setFixAmount(String(selected.payload.amountDisplay ?? ""));
    setFixNarrative(selected.narrative);
    setFixWaive(selected.waiveCharges);
  }, [selected?.id, selected?.version, selected?.status]);

  if (!session) return null;

  const role = session.user.role;
  const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);
  const selectedExceedsL2 =
    selected !== null &&
    (BigInt(selected.amountVndEquivMinor) > ksvLimit || selected.waiveCharges);

  const latestRevertReview = selected?.reviews.find((r) => r.action === "REVERT") ?? null;
  const revertedFields = new Set(
    (latestRevertReview?.discrepancies ?? []).map((d) => d.fieldPath),
  );

  function addDiscrepancy() {
    const fieldMeta = FIELD_OPTIONS.find((f) => f.path === newFieldPath);
    const errMeta = ERROR_CODE_OPTIONS.find((e) => e.code === newErrorCode);
    setDiscrepancies((prev) => [
      ...prev,
      {
        fieldPath: newFieldPath,
        fieldLabel: fieldMeta?.label ?? newFieldPath,
        errorCode: newErrorCode,
        severity: "CRITICAL",
        comment: newFieldComment.trim() || errMeta?.label || "Sai thông tin nghiệp vụ",
      },
    ]);
    setNewFieldComment("");
  }

  async function runAction(
    action: "APPROVE" | "REVERT" | "RESUBMIT" | "REVERSE",
  ) {
    if (!selected) return;
    setBusy(true);
    setActionMsg(null);
    try {
      const body: Record<string, unknown> = {
        action,
        comment: reviewComment,
        discrepancies: action === "REVERT" ? discrepancies : [],
      };
      if (action === "RESUBMIT") {
        body.updatedPayload = {
          amountDisplay: Number(fixAmount),
          narrative: fixNarrative,
          waiveCharges: fixWaive,
        };
      }

      const res = await fetch(`/api/transactions/${selected.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ type: "err", text: data.error ?? "Thao tác thất bại." });
      } else {
        setActionMsg({
          type: "ok",
          text: `${data.transaction.reviewAction} thành công → Trạng thái mới: ${data.transaction.status}${
            data.transaction.postedGlCount > 0
              ? ` (Đã ghi ${data.transaction.postedGlCount} bút toán vào Sổ cái GL)`
              : ""
          }`,
        });
        setReviewComment("");
        setDiscrepancies([]);
        triggerRefresh();
      }
    } catch {
      setActionMsg({ type: "err", text: "Lỗi kết nối máy chủ." });
    } finally {
      setBusy(false);
    }
  }

  const canKsvAct = role === "KSV_L2" && selected?.status === "PENDING_L2";
  const canDirectorApprove =
    (role === "DIRECTOR_L3" || role === "ADMIN") &&
    (selected?.status === "PENDING_L3" || selected?.status === "PENDING_L2");
  const canDirectorReverse =
    (role === "DIRECTOR_L3" || role === "ADMIN") && selected?.status === "AUTHORIZED";
  const canTellerFix =
    (role === "TELLER_L1" || role === "ADMIN") && selected?.status === "REVERTED";

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: "ALL", vi: "Tất cả", en: "All" },
            { key: "PENDING_L2", vi: "Chờ KSV (L2)", en: "Pending L2" },
            { key: "PENDING_L3", vi: "Chờ Giám đốc (L3)", en: "Pending L3" },
            { key: "REVERTED", vi: "Trả về sửa (REV)", en: "Reverted" },
            { key: "AUTHORIZED", vi: "Đã duyệt (AUT)", en: "Authorized" },
            { key: "REVERSED", vi: "Đã đảo (RVS)", en: "Reversed" },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setStatusFilter(f.key)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                statusFilter === f.key
                  ? "bg-[#0B1F3A] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {t(f.vi, f.en)}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={triggerRefresh}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("Làm mới", "Refresh")}
        </button>
      </div>

      {/* Master-Detail Workbench */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Queue List */}
        <div className="overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-5">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-600 uppercase">
            {t(`Danh sách Giao dịch (${txs.length})`, `Transaction Queue (${txs.length})`)}
          </div>
          <div className="divide-y divide-slate-100">
            {txs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                {t("Không có giao dịch nào trong bộ lọc này.", "No transactions in this view.")}
              </div>
            ) : (
              txs.map((tx) => {
                const badge = STATUS_BADGES[tx.status];
                const isSelected = selected?.id === tx.id;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setSelectedId(tx.id)}
                    className={`w-full px-4 py-3 text-left transition ${
                      isSelected ? "bg-sky-50 ring-1 ring-inset ring-sky-300" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#0B1F3A]">
                          {tx.txRef}
                        </span>
                        <span className="rounded bg-slate-200 px-1 font-mono text-[10px] font-semibold text-slate-600">
                          v{tx.version}
                        </span>
                      </div>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                        {t(badge.labelVi, badge.labelEn)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between">
                      <span className="text-[11px] font-medium text-slate-500">
                        {tx.module} • {tx.txType}
                      </span>
                      <span className="font-num text-sm font-bold text-slate-900">
                        {formatMoney(tx.amountMinor, tx.currency)}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[11px] text-slate-500">{tx.narrative}</div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: 3-Tier Inspection & Tra soát Panel */}
        <div className="overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
          {!selected ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              {t("Chọn một giao dịch để kiểm soát & tra soát.", "Select a transaction to inspect.")}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-mono text-base font-bold text-[#0B1F3A]">
                      {selected.txRef}
                    </h2>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                      Version {selected.version}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                        STATUS_BADGES[selected.status].cls
                      }`}
                    >
                      {t(
                        STATUS_BADGES[selected.status].labelVi,
                        STATUS_BADGES[selected.status].labelEn,
                      )}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Maker: <strong>{selected.creator.fullName}</strong> • Value Date:{" "}
                    <span className="font-mono">{selected.valueDate}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-num text-lg font-bold text-slate-900">
                    {formatMoney(selected.amountMinor, selected.currency)}
                  </div>
                  <div className="font-num text-[11px] text-slate-500">
                    ≈ {formatMoney(selected.amountVndEquivMinor, "VND")}
                  </div>
                </div>
              </div>

              {/* 3-Tier Approval Stepper */}
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                  <div className="font-bold text-emerald-800">1. Teller (L1)</div>
                  <div className="truncate text-[10px] text-emerald-700">
                    {selected.creator.username} (v{selected.version})
                  </div>
                </div>
                <div
                  className={`rounded-lg border p-2 ${
                    selected.checker
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : selected.status === "PENDING_L2"
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
                >
                  <div className="font-bold">2. KSV (L2)</div>
                  <div className="truncate text-[10px]">
                    {selected.checker ? selected.checker.username : t("Đang chờ kiểm soát", "Awaiting L2")}
                  </div>
                </div>
                <div
                  className={`rounded-lg border p-2 ${
                    selected.director
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : selected.status === "PENDING_L3"
                        ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                        : selectedExceedsL2
                          ? "border-indigo-200 bg-indigo-50/40 text-indigo-700"
                          : "border-slate-200 bg-slate-50 text-slate-400"
                  }`}
                >
                  <div className="font-bold">3. Giám đốc (L3)</div>
                  <div className="truncate text-[10px]">
                    {selected.director
                      ? selected.director.username
                      : selectedExceedsL2
                        ? t("Bắt buộc vượt hạn mức", "Escalation Required")
                        : t("Không yêu cầu", "Not Required")}
                  </div>
                </div>
              </div>

              {actionMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    actionMsg.type === "ok"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {actionMsg.text}
                </div>
              )}

              {/* Escalation Alert */}
              {selected.escalationReasons.length > 0 && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                  <div className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="h-4 w-4 text-indigo-700" />
                    {t("Cảnh báo thẩm quyền Lớp 3 (Escalation)", "L3 Escalation Triggered")}
                  </div>
                  {selected.escalationReasons.map((r, idx) => (
                    <div key={idx} className="mt-1 text-[11px]">
                      • {r}
                    </div>
                  ))}
                </div>
              )}

              {/* Transaction Details */}
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <span className="text-slate-500">Loại GD:</span>{" "}
                  <strong className="font-mono">{selected.txType}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Miễn phí (Waive):</span>{" "}
                  <strong className="font-mono">{selected.waiveCharges ? "YES" : "NO"}</strong>
                </div>
                {Boolean(selected.payload.debitAccountNo) && (
                  <div>
                    <span className="text-slate-500">TK Nợ:</span>{" "}
                    <strong className="font-mono">{String(selected.payload.debitAccountNo)}</strong>
                  </div>
                )}
                <div>
                  <span className="text-slate-500">TK Có:</span>{" "}
                  <strong className="font-mono">
                    {String(selected.payload.creditAccountNo ?? "")}
                  </strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500">Diễn giải:</span>{" "}
                  <strong className="font-mono text-slate-900">{selected.narrative}</strong>
                </div>
              </div>

              {/* Live GL Preview Table */}
              <div>
                <div className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                  {t("Bút toán Sổ cái (GL Entries)", "GL Double-Entry Impact")}
                </div>
                <table className="w-full rounded border border-slate-200 text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Side</th>
                      <th className="px-2 py-1.5 text-left">GL / Tài khoản</th>
                      <th className="px-2 py-1.5 text-right">Số tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selected.glPreview.map((e, i) => (
                      <tr key={i}>
                        <td className="px-2 py-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              e.side === "DEBIT"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-800"
                            }`}
                          >
                            {e.side === "DEBIT" ? "DR (Nợ)" : "CR (Có)"}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 font-mono text-[11px] text-slate-700">
                          <strong>{e.glCode}</strong> — {e.accountLabel}
                        </td>
                        <td className="font-num px-2 py-1.5 text-right font-semibold">
                          {formatMoney(e.amountMinor, e.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* TELLER INLINE FIX WORKBENCH WHEN REVERTED */}
              {canTellerFix && (
                <div className="space-y-3 rounded-xl border-2 border-rose-300 bg-rose-50/70 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
                    <AlertCircle className="h-4 w-4 text-rose-600" />
                    {t(
                      "Giao dịch bị KSV trả về sửa — Vui lòng khắc phục các lỗi tra soát bên dưới:",
                      "Reverted by Supervisor — Fix flagged discrepancies below:",
                    )}
                  </div>

                  {latestRevertReview && (
                    <div className="space-y-1.5 rounded-lg bg-white p-3 text-xs">
                      <div className="font-semibold text-rose-800">
                        Nhận xét từ {latestRevertReview.reviewerName}:{" "}
                        <span className="font-normal text-slate-700">
                          {latestRevertReview.comment || "(Xem chi tiết từng trường)"}
                        </span>
                      </div>
                      {latestRevertReview.discrepancies.map((d, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900"
                        >
                          <strong className="font-mono">[{d.errorCode}]</strong> {d.fieldLabel}:{" "}
                          {d.comment}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Số tiền ({selected.currency})
                        {revertedFields.has("amountDisplay") && (
                          <span className="ml-1 text-rose-600">• Trường bị báo lỗi!</span>
                        )}
                      </label>
                      <input
                        type="number"
                        value={fixAmount}
                        onChange={(e) => setFixAmount(e.target.value)}
                        className={`font-num w-full rounded-lg border px-3 py-1.5 text-right text-sm font-bold ${
                          revertedFields.has("amountDisplay")
                            ? "border-rose-500 bg-white ring-2 ring-rose-200"
                            : "border-slate-300 bg-white"
                        }`}
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={fixWaive}
                          onChange={(e) => setFixWaive(e.target.checked)}
                        />
                        Miễn phí (Waive Charges)
                      </label>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Diễn giải (Narrative)
                        {revertedFields.has("narrative") && (
                          <span className="ml-1 text-rose-600">• Trường bị báo lỗi!</span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={fixNarrative}
                        onChange={(e) => setFixNarrative(e.target.value)}
                        className={`w-full rounded-lg border px-3 py-1.5 font-mono text-xs ${
                          revertedFields.has("narrative")
                            ? "border-rose-500 bg-white ring-2 ring-rose-200"
                            : "border-slate-300 bg-white"
                        }`}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction("RESUBMIT")}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163766] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {t(
                      `Gửi duyệt lại (Tạo Version ${selected.version + 1})`,
                      `Resubmit as Version ${selected.version + 1}`,
                    )}
                  </button>
                </div>
              )}

              {/* KSV / DIRECTOR ACTION WORKBENCH */}
              {(canKsvAct || canDirectorApprove) && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-bold text-slate-800">
                    {t(
                      "Công cụ Kiểm soát & Tra soát lỗi từng trường (Smart Audit Workbench)",
                      "Supervisor / Director Control & Field Discrepancy Workbench",
                    )}
                  </div>

                  {/* Field Discrepancy Picker */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <select
                      value={newFieldPath}
                      onChange={(e) => setNewFieldPath(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-4"
                    >
                      {FIELD_OPTIONS.map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newErrorCode}
                      onChange={(e) => setNewErrorCode(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-4"
                    >
                      {ERROR_CODE_OPTIONS.map((e) => (
                        <option key={e.code} value={e.code}>
                          {e.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newFieldComment}
                      onChange={(e) => setNewFieldComment(e.target.value)}
                      placeholder="Ghi chú lỗi cụ thể..."
                      className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3"
                    />
                    <button
                      type="button"
                      onClick={addDiscrepancy}
                      className="flex items-center justify-center rounded bg-rose-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 sm:col-span-1"
                      title="Gắn lỗi trường này"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {discrepancies.length > 0 && (
                    <div className="space-y-1">
                      {discrepancies.map((d, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900"
                        >
                          <span>
                            <strong className="font-mono">[{d.errorCode}]</strong> {d.fieldLabel}:{" "}
                            {d.comment}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDiscrepancies((prev) => prev.filter((_, idx) => idx !== i))
                            }
                            className="text-rose-500 hover:text-rose-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <input
                    type="text"
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder={t(
                      "Nhận xét duyệt / lý do trả về sửa...",
                      "Approval note or revert reason...",
                    )}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("APPROVE")}
                      className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                        canKsvAct && selectedExceedsL2
                          ? "bg-indigo-700 hover:bg-indigo-800"
                          : "bg-emerald-700 hover:bg-emerald-800"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {canKsvAct && selectedExceedsL2
                        ? t("Xác nhận & Đẩy lên Giám đốc (L3)", "Verify & Escalate to L3")
                        : t("Authorize (Phê duyệt & Ghi sổ GL)", "Authorize & Post GL")}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("REVERT")}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      {t("Revert (Trả về Teller sửa)", "Revert to Teller")}
                    </button>
                  </div>
                </div>
              )}

              {/* DIRECTOR REVERSE ACTION */}
              {canDirectorReverse && (
                <div className="space-y-2 rounded-xl border border-slate-300 bg-slate-50 p-4">
                  <div className="text-xs font-bold text-slate-800">
                    {t(
                      "Thẩm quyền Giám đốc CN (L3): Đảo bút toán bất biến (Reverse)",
                      "L3 Director Authority: Immutable Ledger Reversal",
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Nhập lý do đảo bút toán..."
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("REVERSE")}
                      className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reverse
                    </button>
                  </div>
                </div>
              )}

              {/* Review History Timeline */}
              <div>
                <div className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                  {t("Lịch sử Kiểm soát & Tra soát", "Review & Discrepancy History")}
                </div>
                <div className="space-y-1.5">
                  {selected.reviews.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                            {r.action} (v{r.version})
                          </span>
                          <span className="ml-2 font-semibold text-slate-800">
                            {r.reviewerName}
                          </span>
                        </div>
                        <span className="text-slate-400">
                          {new Date(r.createdAt).toLocaleString("vi-VN")}
                        </span>
                      </div>
                      {r.comment && <div className="mt-1 text-slate-600">{r.comment}</div>}
                      {r.discrepancies.length > 0 && (
                        <div className="mt-1 space-y-1">
                          {r.discrepancies.map((d, idx) => (
                            <div key={idx} className="font-mono text-[10px] text-rose-700">
                              ↳ [{d.errorCode}] {d.fieldLabel}: {d.comment}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
