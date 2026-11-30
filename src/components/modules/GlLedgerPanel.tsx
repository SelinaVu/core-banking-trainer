"use client";

import React, { useEffect, useState } from "react";
import { BookOpen, CheckCircle2, Download, Printer, RefreshCw, ShieldAlert } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { buildGlLedgerCsv, downloadTextFile } from "@/lib/export-utils";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface GlEntryRow {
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

interface CoaRow {
  glCode: string;
  alias: string;
  nameVi: string;
  nameEn: string;
  ledgerType: string;
  normalSide: string;
  category: string;
}

interface BalanceProof {
  ledgerType: string;
  currency: string;
  debitMinor: string;
  creditMinor: string;
  isBalanced: boolean;
}

export function GlLedgerPanel() {
  const { session, businessDate, t, locale, refreshTick, triggerRefresh } = useWorkstation();
  const [ledgerType, setLedgerType] = useState("ALL");
  const [showCoa, setShowCoa] = useState(false);
  const [entries, setEntries] = useState<GlEntryRow[]>([]);
  const [coa, setCoa] = useState<CoaRow[]>([]);
  const [proof, setProof] = useState<BalanceProof[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/gl?ledgerType=${encodeURIComponent(ledgerType)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setEntries(data.entries ?? []);
          setCoa(data.chartOfAccounts ?? []);
          setProof(data.balanceProof ?? []);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ledgerType, refreshTick]);

  function handleExportGlCsv() {
    const csv = buildGlLedgerCsv(entries);
    downloadTextFile(
      `TDTU_GL_${ledgerType}_${businessDate}.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Official A4 Print-Only GL Ledger Letterhead */}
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
              SỔ CÁI KẾ TOÁN KÉP (GL)
            </div>
            <div className="font-mono text-[11px] text-slate-600">
              GENERAL LEDGER REPORT • {ledgerType}
            </div>
          </div>
        </div>
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            {t("Sổ cái Kế toán kép Bất biến (General Ledger)", "Immutable Double-Entry General Ledger")}
          </h1>
          <p className="text-xs text-slate-500">
            Fastpath: <span className="font-mono font-semibold text-sky-700">GL-VIEW</span> •{" "}
            {t("Kiểm chứng tự động Σ Nợ === Σ Có theo từng tiền tệ", "Automated Σ Debit === Σ Credit verification")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={ledgerType}
            onChange={(e) => setLedgerType(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="ALL">{t("Tất cả (Nội & Ngoại bảng)", "All Ledgers")}</option>
            <option value="ON_BALANCE">{t("Nội bảng (ON_BALANCE)", "ON_BALANCE")}</option>
            <option value="OFF_BALANCE">{t("Ngoại bảng (OFF_BALANCE)", "OFF_BALANCE")}</option>
          </select>

          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#15489F] hover:text-[#15489F]"
          >
            <Printer className="h-3.5 w-3.5" />
            {t("In Sổ cái A4", "Print A4")}
          </button>

          <button
            type="button"
            onClick={handleExportGlCsv}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#15489F] hover:text-[#15489F]"
          >
            <Download className="h-3.5 w-3.5" />
            {t("Xuất CSV", "Export CSV")}
          </button>

          <button
            type="button"
            onClick={() => setShowCoa((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              showCoa
                ? "border-sky-600 bg-sky-50 text-sky-800"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t(`Hệ thống TK (${coa.length} mã GL)`, `Chart of Accounts (${coa.length})`)}
          </button>

          <button
            type="button"
            onClick={triggerRefresh}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Balance Proof Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {proof.length === 0 ? (
          <div className="col-span-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
            {t(
              "Chưa có bút toán nào được hạch toán. Hãy phê duyệt một giao dịch ở tab QUEUE để thấy bút toán Nợ/Có tự động ghi nhận tại đây.",
              "No GL entries posted yet. Authorize a transaction in QUEUE to observe live double-entry postings.",
            )}
          </div>
        ) : (
          proof.map((p) => (
            <div
              key={`${p.ledgerType}-${p.currency}`}
              className={`rounded-xl border p-3.5 shadow-xs ${
                p.isBalanced
                  ? "border-emerald-200 bg-emerald-50/70"
                  : "border-red-300 bg-red-50"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="font-mono text-slate-800">
                  {p.ledgerType} • {p.currency}
                </span>
                {p.isBalanced ? (
                  <span className="flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> BALANCED
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-red-700">
                    <ShieldAlert className="h-3.5 w-3.5" /> UNBALANCED
                  </span>
                )}
              </div>
              <div className="mt-2 flex justify-between text-xs">
                <span className="text-slate-500">Σ Debit:</span>
                <span className="font-num font-bold text-slate-900">
                  {formatMoney(p.debitMinor, p.currency)}
                </span>
              </div>
              <div className="mt-0.5 flex justify-between text-xs">
                <span className="text-slate-500">Σ Credit:</span>
                <span className="font-num font-bold text-slate-900">
                  {formatMoney(p.creditMinor, p.currency)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Chart of Accounts Drawer */}
      {showCoa && (
        <div className="no-print overflow-x-auto rounded-xl border border-sky-200 bg-white p-4 shadow-xs">
          <div className="mb-2 text-xs font-bold text-sky-900 uppercase">
            {t("Danh mục 22 Tài khoản Sổ cái chuẩn SPEC 06", "Chart of Accounts (SPEC 06)")}
          </div>
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2">GL Code</th>
                <th className="px-3 py-2">Alias</th>
                <th className="px-3 py-2">Tên Tài khoản</th>
                <th className="px-3 py-2">Loại sổ</th>
                <th className="px-3 py-2">Bản chất</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {coa.map((c) => (
                <tr key={c.glCode} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-mono font-bold text-[#0B1F3A]">{c.glCode}</td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500">{c.alias}</td>
                  <td className="px-3 py-1.5 text-slate-800">
                    {locale === "en" ? c.nameEn : c.nameVi}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[10px]">
                    <span
                      className={`rounded px-1.5 py-0.5 font-semibold ${
                        c.ledgerType === "OFF_BALANCE"
                          ? "bg-purple-100 text-purple-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {c.ledgerType}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-600">
                    {c.normalSide}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Posted GL Entries Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Value Date</th>
                <th className="px-3 py-2.5">Tx Ref</th>
                <th className="px-3 py-2.5">{t("Sổ", "Ledger")}</th>
                <th className="px-3 py-2.5">{t("GL Code & Tên", "GL Code & Name")}</th>
                <th className="px-3 py-2.5">{t("TK Chi tiết", "Account No.")}</th>
                <th className="px-3 py-2.5 text-right">{t("Nợ (Debit)", "Debit")}</th>
                <th className="px-3 py-2.5 text-right">{t("Có (Credit)", "Credit")}</th>
                <th className="px-3 py-2.5">{t("Diễn giải", "Narrative")}</th>
              </tr>
            </thead>
          <tbody className="divide-y divide-slate-100">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  Chưa có bút toán nào trong sổ cái.
                </td>
              </tr>
            ) : (
              entries.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{e.valueDate}</td>
                  <td className="px-3 py-2 font-mono font-bold text-[#0B1F3A]">{e.txRef}</td>
                  <td className="px-3 py-2 font-mono text-[10px]">
                    <span
                      className={`rounded px-1.5 py-0.5 font-semibold ${
                        e.ledgerType === "OFF_BALANCE"
                          ? "bg-purple-100 text-purple-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {e.ledgerType === "OFF_BALANCE" ? "OFF" : "ON"}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono font-bold text-slate-800">{e.glCode}</span>{" "}
                    <span className="text-slate-600">
                      {locale === "en" ? e.glNameEn : e.glNameVi}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-sky-700">
                    {e.accountNo ?? "—"}
                  </td>
                  <td className="font-num px-3 py-2 text-right font-semibold text-amber-800">
                    {e.side === "DEBIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                  </td>
                  <td className="font-num px-3 py-2 text-right font-semibold text-sky-800">
                    {e.side === "CREDIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                  </td>
                  <td className="max-w-52 truncate px-3 py-2 text-slate-600">{e.narrative}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Print-Only GL Signature Footer */}
      <div className="print-only print-break-avoid mt-6 border-t border-slate-300 pt-4 text-xs">
        <div className="grid grid-cols-3 gap-6 text-center">
          <div>
            <div className="font-bold uppercase">Kế toán lập sổ</div>
            <div className="mt-10 font-semibold">{session?.user.fullName}</div>
          </div>
          <div>
            <div className="font-bold uppercase">Kiểm soát trưởng</div>
            <div className="mt-10 font-semibold">(Ký, ghi rõ họ tên)</div>
          </div>
          <div>
            <div className="font-bold uppercase">Giám đốc Chi nhánh</div>
            <div className="mt-10 font-semibold">{session?.classroom.branchName}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
