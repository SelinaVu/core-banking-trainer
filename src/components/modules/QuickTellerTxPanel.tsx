"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Send, ShieldAlert } from "lucide-react";
import {
  buildCashDepositEntries,
  buildInternalTransferEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor, formatMoney, toMinorUnits } from "@/lib/money";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  accountTitle: string;
  ledgerBalanceMinor: string;
  availableBalanceMinor: string;
  status: string;
}

export function QuickTellerTxPanel() {
  const { session, t, openTab, refreshTick, triggerRefresh } = useWorkstation();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [txType, setTxType] = useState<"TT_DEP" | "TT_TRF">("TT_DEP");
  const [debitAccountId, setDebitAccountId] = useState("");
  const [creditAccountId, setCreditAccountId] = useState("");
  const [amountInput, setAmountInput] = useState("600000000");
  const [feeInput, setFeeInput] = useState("50000");
  const [waiveCharges, setWaiveCharges] = useState(false);
  const [narrative, setNarrative] = useState(
    "NOP TIEN MAT BO SUNG VON / CONG TY TNHH XNK MINH PHAT",
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    txRef: string;
    escalationReasons: string[];
  } | null>(null);

  useEffect(() => {
    fetch("/api/accounts", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.accounts) {
          const customerAccts = (data.accounts as AccountOption[]).filter(
            (a) => a.accountType !== "NOSTRO" && a.status === "ACTIVE",
          );
          setAccounts(customerAccts);
          if (!creditAccountId && customerAccts.length > 0) {
            const defaultVnd =
              customerAccts.find((a) => a.currency === "VND" && a.accountNo.includes("2000001")) ??
              customerAccts.find((a) => a.currency === "VND") ??
              customerAccts[0];
            setCreditAccountId(defaultVnd.id);
          }
          if (!debitAccountId && customerAccts.length > 1) {
            const otherVnd =
              customerAccts.find((a) => a.currency === "VND" && !a.accountNo.includes("2000001")) ??
              customerAccts[1];
            setDebitAccountId(otherVnd.id);
          }
        }
      })
      .catch(() => {});
  }, [refreshTick]);

  const selectedCredit = accounts.find((a) => a.id === creditAccountId) ?? null;
  const selectedDebit = accounts.find((a) => a.id === debitAccountId) ?? null;
  const currency = selectedCredit?.currency ?? "VND";

  const amountNum = Number(amountInput) || 0;
  const feeNum = txType === "TT_TRF" ? Number(feeInput) || 0 : 0;

  const preview = useMemo(() => {
    if (!selectedCredit || amountNum <= 0 || !session) return null;
    const amountMinor = toMinorUnits(amountNum, currency);
    const feeMinor = toMinorUnits(feeNum, currency);

    const entries =
      txType === "TT_DEP"
        ? buildCashDepositEntries({
            creditAccountId: selectedCredit.id,
            creditAccountLabel: `${selectedCredit.accountNo} - ${selectedCredit.accountTitle}`,
            currency,
            amountMinor,
            valueDate: session.classroom.businessDate,
            narrative: narrative || "TELLER DEPOSIT",
          })
        : selectedDebit
          ? buildInternalTransferEntries({
              debitAccountId: selectedDebit.id,
              debitAccountLabel: `${selectedDebit.accountNo} - ${selectedDebit.accountTitle}`,
              creditAccountId: selectedCredit.id,
              creditAccountLabel: `${selectedCredit.accountNo} - ${selectedCredit.accountTitle}`,
              currency,
              amountMinor,
              feeMinor,
              waiveCharges,
              valueDate: session.classroom.businessDate,
              narrative: narrative || "INTERNAL TRANSFER",
            })
          : [];

    const validation = entries.length >= 2 ? validateGlEntries(entries) : null;
    const approxMidRate = currency === "USD" ? 25400n : currency === "EUR" ? 27200n : 1n;
    const vndEquiv = convertToVndMinor(amountMinor, currency, approxMidRate);
    const escalation = evaluateEscalation({
      amountVndEquivMinor: vndEquiv,
      ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
      waiveCharges,
    });

    return { entries, validation, escalation, vndEquiv };
  }, [selectedCredit, selectedDebit, amountNum, feeNum, currency, txType, waiveCharges, narrative, session]);

  if (!session) return null;
  const canCreate = session.user.role === "TELLER_L1" || session.user.role === "ADMIN";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreatedResult(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          txType,
          debitAccountId: txType === "TT_TRF" ? debitAccountId : undefined,
          creditAccountId,
          currency,
          amountDisplay: amountNum,
          feeDisplay: feeNum,
          waiveCharges,
          narrative,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Không thể khởi tạo giao dịch.");
      } else {
        setCreatedResult({
          txRef: data.transaction.txRef,
          escalationReasons: data.transaction.escalationReasons ?? [],
        });
        triggerRefresh();
      }
    } catch {
      setError("Lỗi kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            {t("Giao dịch Quầy: Nộp tiền mặt & Chuyển khoản nội bộ", "Teller Cash Deposit & Transfer")}
          </h1>
          <p className="text-xs text-slate-500">
            Fastpath: <span className="font-mono font-semibold text-sky-700">TT-DEP</span> •{" "}
            {t(
              "Dữ liệu đang nhập được giữ nguyên khi chuyển sang tab khác.",
              "Form state persists across multi-tab switching.",
            )}
          </p>
        </div>

        <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTxType("TT_DEP")}
            className={`rounded-md px-3 py-1 font-semibold transition ${
              txType === "TT_DEP" ? "bg-[#0B1F3A] text-white" : "text-slate-600"
            }`}
          >
            {t("Nộp tiền mặt (TT_DEP)", "Cash Deposit")}
          </button>
          <button
            type="button"
            onClick={() => setTxType("TT_TRF")}
            className={`rounded-md px-3 py-1 font-semibold transition ${
              txType === "TT_TRF" ? "bg-[#0B1F3A] text-white" : "text-slate-600"
            }`}
          >
            {t("Chuyển khoản nội bộ (TT_TRF)", "Internal Transfer")}
          </button>
        </div>
      </div>

      {!canCreate && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            {t(
              `Bạn đang ở vai trò ${session.user.role}. Hãy chuyển sang vai L1 Teller (teller1) trên thanh góc phải để khởi tạo giao dịch mới.`,
              `Current role is ${session.user.role}. Switch to L1 Teller (teller1) to initiate a transaction.`,
            )}
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {createdResult && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>
              Đã trình duyệt giao dịch{" "}
              <strong className="font-mono">{createdResult.txRef}</strong> vào hàng đợi{" "}
              <strong>KSV Lớp 2 (PENDING_L2)</strong>!
              {createdResult.escalationReasons.length > 0 &&
                " (Sẽ tự động đẩy lên Giám đốc CN Lớp 3 sau khi KSV kiểm soát.)"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => openTab("QUEUE")}
            className="rounded bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800"
          >
            {t("Mở Hàng đợi Duyệt →", "Open Approval Queue →")}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7"
        >
          {txType === "TT_TRF" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                {t("Tài khoản Ghi nợ (Debit Account)", "Debit Account")} *
              </label>
              <select
                value={debitAccountId}
                onChange={(e) => setDebitAccountId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountNo} | {a.accountTitle} ({formatMoney(a.availableBalanceMinor, a.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {t("Tài khoản Ghi có (Credit Account)", "Credit Account")} *
            </label>
            <select
              value={creditAccountId}
              onChange={(e) => setCreditAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.accountNo} | {a.accountTitle} ({formatMoney(a.ledgerBalanceMinor, a.currency)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                {t(`Số tiền (${currency})`, `Amount (${currency})`)} *
              </label>
              <input
                type="number"
                min={currency === "VND" ? "1" : "0.01"}
                step={currency === "VND" ? "1" : "0.01"}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="font-num w-full rounded-lg border border-slate-300 px-3 py-2 text-right text-sm font-bold text-slate-900 focus:border-sky-600 focus:outline-none"
              />
            </div>

            {txType === "TT_TRF" ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {t(`Phí dịch vụ chưa VAT (${currency})`, `Fee excl. VAT (${currency})`)}
                </label>
                <input
                  type="number"
                  min="0"
                  step={currency === "VND" ? "1" : "0.01"}
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  disabled={waiveCharges}
                  className="font-num w-full rounded-lg border border-slate-300 px-3 py-2 text-right text-sm text-slate-900 disabled:bg-slate-100"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {t("Loại tiền (Currency)", "Currency")}
                </label>
                <input
                  type="text"
                  value={currency}
                  readOnly
                  className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 font-mono text-sm font-semibold text-slate-600"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <input
              id="waiveCharges"
              type="checkbox"
              checked={waiveCharges}
              onChange={(e) => setWaiveCharges(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-sky-600"
            />
            <label htmlFor="waiveCharges" className="text-xs font-medium text-slate-700">
              {t(
                "Miễn phí dịch vụ (Waive Charges = YES → Yêu cầu Giám đốc CN Lớp 3 phê duyệt)",
                "Waive Charges = YES (Triggers L3 Director Escalation)",
              )}
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {t("Diễn giải giao dịch (Narrative)", "Transaction Narrative")} *
            </label>
            <textarea
              rows={2}
              value={narrative}
              onChange={(e) => setNarrative(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="submit"
              disabled={!canCreate || submitting}
              className="flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163766] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting
                ? t("Đang trình duyệt...", "Submitting...")
                : t("Commit Data (Trình KSV Lớp 2)", "Commit Data (Submit to L2)")}
            </button>
          </div>
        </form>

        {/* Right Side: Auto-Escalation Check + Live GL Preview */}
        <div className="space-y-4 lg:col-span-5">
          {/* Escalation Box */}
          <div
            className={`rounded-xl border p-4 shadow-xs ${
              preview?.escalation.requiresDirector
                ? "border-indigo-300 bg-indigo-50/70"
                : "border-emerald-200 bg-emerald-50/60"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              {preview?.escalation.requiresDirector ? (
                <>
                  <ShieldAlert className="h-4 w-4 text-indigo-700" />
                  <span className="text-indigo-900">
                    {t("Cần phê duyệt 3 cấp (L1 → L2 → L3 Giám đốc CN)", "3-Tier Escalation Required (L3)")}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                  <span className="text-emerald-900">
                    {t("Trong thẩm quyền KSV Lớp 2 (L1 → L2)", "Within KSV L2 Authority")}
                  </span>
                </>
              )}
            </div>
            <div className="mt-2 space-y-1 text-[11px] text-slate-700">
              <div>
                {t("Quy đổi VND:", "VND Equivalent:")}{" "}
                <strong className="font-num">
                  {formatMoney(preview?.vndEquiv ?? 0n, "VND")}
                </strong>
              </div>
              {preview?.escalation.reasons.map((r, i) => (
                <div key={i} className="rounded bg-white/80 px-2 py-1 text-indigo-900">
                  • {r}
                </div>
              ))}
            </div>
          </div>

          {/* Live GL Preview */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-bold tracking-wider text-slate-600 uppercase">
                {t("Xem trước Hạch toán Kép (Live GL Preview)", "Live Double-Entry GL Preview")}
              </h2>
              {preview?.validation?.valid && (
                <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                  Σ DR === Σ CR
                </span>
              )}
            </div>
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-1.5">Side</th>
                  <th className="py-1.5">GL / TK</th>
                  <th className="py-1.5 text-right">{t("Số tiền", "Amount")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(preview?.entries ?? []).map((e, idx) => (
                  <tr key={idx}>
                    <td className="py-1.5">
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
                    <td className="py-1.5 font-mono text-slate-700">
                      <div className="font-semibold">{e.glCode}</div>
                      <div className="max-w-44 truncate text-[10px] text-slate-400">
                        {e.accountLabel}
                      </div>
                    </td>
                    <td className="font-num py-1.5 text-right font-semibold text-slate-900">
                      {formatMoney(e.amountMinor, e.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
