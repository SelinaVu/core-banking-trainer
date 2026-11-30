"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Building,
  CheckCircle2,
  PenTool,
  PiggyBank,
  Send,
  ShieldAlert,
} from "lucide-react";
import {
  buildCashDepositEntries,
  buildCashWithdrawalEntries,
  buildCitadTransferEntries,
  buildInternalTransferEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import {
  computeSavingOpenTerms,
  type SavingAccountMeta,
  type SavingInterestMethod,
  type SavingRolloverOption,
} from "@/engines/rules/credit-saving-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor, formatMoney, toMinorUnits } from "@/lib/money";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface CustomerWithSig {
  id: string;
  cifNo: string;
  fullName: string;
  signatureDataUrl: string | null;
}

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  accountTitle: string;
  ledgerBalanceMinor: string;
  availableBalanceMinor: string;
  status: string;
  customer: { cifNo: string; fullName: string; customerType: string } | null;
}

interface SavingRow {
  id: string;
  accountNo: string;
  currency: string;
  accountTitle: string;
  ledgerBalanceMinor: string;
  interestRateBps: number;
  status: string;
  openDate: string;
  closeDate: string | null;
  meta: Partial<SavingAccountMeta>;
  customer: { id: string; cifNo: string; fullName: string } | null;
}

type TellerMode = "TT_DEP" | "TT_WDR" | "TT_TRF" | "TT_TRF_CITAD" | "SAVINGS";

export function QuickTellerTxPanel() {
  const { session, businessDate, t, openTab, refreshTick, triggerRefresh } = useWorkstation();
  const isMaker = session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [customers, setCustomers] = useState<CustomerWithSig[]>([]);
  const [savings, setSavings] = useState<SavingRow[]>([]);

  const [mode, setMode] = useState<TellerMode>("TT_DEP");
  const [debitAccountId, setDebitAccountId] = useState("");
  const [creditAccountId, setCreditAccountId] = useState("");
  const [beneficiaryBankName, setBeneficiaryBankName] = useState("VIETCOMBANK - CN TP.HCM");
  const [beneficiaryExternalAcct, setBeneficiaryExternalAcct] = useState("0071000889911");
  const [amountInput, setAmountInput] = useState("600000000");
  const [feeInput, setFeeInput] = useState("50000");
  const [waiveCharges, setWaiveCharges] = useState(false);
  const [narrative, setNarrative] = useState(
    "NOP TIEN MAT BO SUNG VON / CONG TY TNHH XNK MINH PHAT",
  );

  // Saving state
  const [savCustomerId, setSavCustomerId] = useState("");
  const [savCasaId, setSavCasaId] = useState("");
  const [savFunding, setSavFunding] = useState<"CASA" | "CASH">("CASA");
  const [savCurrency, setSavCurrency] = useState<"VND" | "USD">("VND");
  const [savPrincipal, setSavPrincipal] = useState(100_000_000);
  const [savTermMonths, setSavTermMonths] = useState(3);
  const [savAnnualRate, setSavAnnualRate] = useState(6.0);
  const [savMethod, setSavMethod] = useState<SavingInterestMethod>("ARREAR");
  const [savRollover, setSavRollover] = useState<SavingRolloverOption>("NONE");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    txRef: string;
    escalationReasons: string[];
    detail?: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    const [aRes, cRes, sRes] = await Promise.all([
      fetch("/api/accounts", { cache: "no-store" }),
      fetch("/api/customers", { cache: "no-store" }),
      fetch("/api/savings", { cache: "no-store" }),
    ]);
    if (aRes.ok) {
      const data = await aRes.json();
      const casaAccts = ((data.accounts ?? []) as AccountOption[]).filter(
        (a) => a.accountType === "CASA" && a.status === "ACTIVE",
      );
      setAccounts(casaAccts);
      if (casaAccts.length > 0) {
        setCreditAccountId((prev) => {
          if (prev) return prev;
          const defaultVnd =
            casaAccts.find((a) => a.currency === "VND" && a.accountNo.includes("2000001")) ??
            casaAccts.find((a) => a.currency === "VND") ??
            casaAccts[0];
          return defaultVnd.id;
        });
        setDebitAccountId((prev) => {
          if (prev) return prev;
          const otherVnd =
            casaAccts.find((a) => a.currency === "VND" && !a.accountNo.includes("2000001")) ??
            casaAccts[0];
          return otherVnd.id;
        });
      }
    }
    if (cRes.ok) {
      const data = await cRes.json();
      const list = (data.customers ?? []) as CustomerWithSig[];
      setCustomers(list);
      if (list.length > 0) {
        setSavCustomerId((prev) => prev || list[0].id);
      }
    }
    if (sRes.ok) {
      const data = await sRes.json();
      setSavings((data.savings ?? []) as SavingRow[]);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  // Auto-select linked CASA for Saving
  const savCustomerCasas = useMemo(() => {
    const cust = customers.find((c) => c.id === savCustomerId);
    if (!cust) return [];
    return accounts.filter(
      (a) => a.customer?.cifNo === cust.cifNo && a.currency === savCurrency,
    );
  }, [customers, savCustomerId, accounts, savCurrency]);

  useEffect(() => {
    setSavCasaId(savCustomerCasas[0]?.id ?? "");
  }, [savCustomerCasas]);

  const selectedCredit = accounts.find((a) => a.id === creditAccountId) ?? null;
  const selectedDebit = accounts.find((a) => a.id === debitAccountId) ?? null;
  const activeAccountForCcy = mode === "TT_DEP" ? selectedCredit : selectedDebit ?? selectedCredit;
  const currency = activeAccountForCcy?.currency ?? "VND";

  // Specimen signature of the debit account holder (for TT_WDR / TT_TRF / TT_TRF_CITAD)
  const debitOwnerSignature = useMemo(() => {
    if (!selectedDebit?.customer?.cifNo) return null;
    const cust = customers.find((c) => c.cifNo === selectedDebit.customer?.cifNo);
    return cust ? { fullName: cust.fullName, cifNo: cust.cifNo, sig: cust.signatureDataUrl } : null;
  }, [selectedDebit, customers]);

  const amountNum = Number(amountInput) || 0;
  const feeNum = mode === "TT_DEP" ? 0 : Number(feeInput) || 0;

  const preview = useMemo(() => {
    if (mode === "SAVINGS" || amountNum <= 0 || !session) return null;
    const amountMinor = toMinorUnits(amountNum, currency);
    const feeMinor = toMinorUnits(feeNum, currency);

    let entries = [] as ReturnType<typeof buildCashDepositEntries>;
    if (mode === "TT_DEP" && selectedCredit) {
      entries = buildCashDepositEntries({
        creditAccountId: selectedCredit.id,
        creditAccountLabel: `${selectedCredit.accountNo} - ${selectedCredit.accountTitle}`,
        currency,
        amountMinor,
        valueDate: session.classroom.businessDate,
        narrative: narrative || "TELLER DEPOSIT",
      });
    } else if (mode === "TT_WDR" && selectedDebit) {
      entries = buildCashWithdrawalEntries({
        debitAccountId: selectedDebit.id,
        debitAccountLabel: `${selectedDebit.accountNo} - ${selectedDebit.accountTitle}`,
        currency,
        amountMinor,
        feeMinor,
        waiveCharges,
        valueDate: session.classroom.businessDate,
        narrative: narrative || "CASH WITHDRAWAL",
      });
    } else if (mode === "TT_TRF_CITAD" && selectedDebit) {
      entries = buildCitadTransferEntries({
        debitAccountId: selectedDebit.id,
        debitAccountLabel: `${selectedDebit.accountNo} - ${selectedDebit.accountTitle}`,
        currency,
        amountMinor,
        feeMinor,
        waiveCharges,
        valueDate: session.classroom.businessDate,
        narrative: narrative || "CITAD OUTWARD TRANSFER",
      });
    } else if (mode === "TT_TRF" && selectedDebit && selectedCredit) {
      entries = buildInternalTransferEntries({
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
      });
    }

    const validation = entries.length >= 2 ? validateGlEntries(entries) : null;
    const approxMidRate = currency === "USD" ? 25400n : currency === "EUR" ? 27200n : 1n;
    const vndEquiv = convertToVndMinor(amountMinor, currency, approxMidRate);
    const escalation = evaluateEscalation({
      amountVndEquivMinor: vndEquiv,
      ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
      waiveCharges,
    });

    const newBalanceMinor =
      mode === "TT_DEP" && selectedCredit
        ? BigInt(selectedCredit.ledgerBalanceMinor) + amountMinor
        : selectedDebit
          ? BigInt(selectedDebit.ledgerBalanceMinor) -
            amountMinor -
            (waiveCharges ? 0n : feeMinor + (feeMinor * 10n) / 100n)
          : null;

    return { entries, validation, escalation, vndEquiv, newBalanceMinor };
  }, [mode, selectedCredit, selectedDebit, amountNum, feeNum, currency, waiveCharges, narrative, session]);

  const savOpenPreview = useMemo(() => {
    const pMinor = toMinorUnits(savPrincipal || 0, savCurrency);
    if (pMinor <= 0n) return null;
    return computeSavingOpenTerms({
      principalMinor: pMinor,
      annualRateBps: Math.round((savAnnualRate || 1) * 100),
      termMonths: savTermMonths || 1,
      openDate: businessDate,
      interestMethod: savMethod,
    });
  }, [savPrincipal, savCurrency, savAnnualRate, savTermMonths, businessDate, savMethod]);

  if (!session) return null;

  async function handleSubmitTeller(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "SAVINGS") return;
    setError(null);
    setCreatedResult(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          txType: mode,
          debitAccountId: mode === "TT_DEP" ? undefined : debitAccountId,
          creditAccountId: mode === "TT_DEP" || mode === "TT_TRF" ? creditAccountId : undefined,
          beneficiaryBankName: mode === "TT_TRF_CITAD" ? beneficiaryBankName : "",
          beneficiaryAccountExternal: mode === "TT_TRF_CITAD" ? beneficiaryExternalAcct : "",
          currency,
          amountDisplay: amountNum,
          feeDisplay: feeNum,
          waiveCharges,
          narrative,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Khởi tạo giao dịch thất bại.");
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

  async function handleOpenSaving(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreatedResult(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/savings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: savCustomerId,
          linkedCasaAccountId: savCasaId,
          fundingSource: savFunding,
          currency: savCurrency,
          principalDisplay: Number(savPrincipal),
          termMonths: Number(savTermMonths),
          annualRatePct: Number(savAnnualRate),
          interestMethod: savMethod,
          rolloverOption: savRollover,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Mở sổ tiết kiệm thất bại.");
      } else {
        setCreatedResult({
          txRef: data.transaction.txRef,
          escalationReasons: data.transaction.escalationReasons ?? [],
          detail: `Số sổ ${data.transaction.savingAccountNo} • Đáo hạn ${data.transaction.maturityDate}`,
        });
        triggerRefresh();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCloseSaving(savingAccountId: string) {
    setError(null);
    setCreatedResult(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/savings/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ savingAccountId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Lập lệnh tất toán thất bại.");
      } else {
        setCreatedResult({
          txRef: data.transaction.txRef,
          escalationReasons: data.transaction.escalationReasons ?? [],
          detail: data.transaction.isPreClosure
            ? "Tất toán trước hạn (tính lãi KKH & hoàn nhập dự chi)"
            : "Tất toán đáo hạn",
        });
        triggerRefresh();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-bold text-slate-900">
              {t("Quầy Giao dịch Tiền mặt, CITAD & Tiết kiệm", "Teller Cash, CITAD & Term Saving")}
            </h1>
            <p className="text-xs text-slate-500">
              Fastpath: <span className="font-mono font-semibold text-sky-700">TT-DEP / TT-WDR / TT-TRF / SAV-OPEN</span> •{" "}
              {t("Luồng chuẩn L1 → L2 KSV → L3 Giám đốc CN", "3-Tier Approval Flow")}
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: "TT_DEP", label: "Nộp mặt (TT-DEP)", icon: ArrowDownLeft },
                { id: "TT_WDR", label: "Rút mặt (TT-WDR)", icon: ArrowUpRight },
                { id: "TT_TRF", label: "CK Nội bộ", icon: ArrowLeftRight },
                { id: "TT_TRF_CITAD", label: "CK Liên NH (CITAD)", icon: Building },
                { id: "SAVINGS", label: "Tiết kiệm (SAV-OPEN/CLS)", icon: PiggyBank },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMode(item.id);
                    setError(null);
                    setCreatedResult(null);
                    if (item.id === "TT_WDR") {
                      setFeeInput("0");
                      setNarrative("RUT TIEN MAT TAI QUAY / KHACH HANG");
                    } else if (item.id === "TT_TRF_CITAD") {
                      setFeeInput("22000");
                      setNarrative("CHUYEN KHOAN LIEN NGAN HANG CITAD");
                    } else if (item.id === "TT_DEP") {
                      setNarrative("NOP TIEN MAT BO SUNG VON / KHACH HANG");
                    }
                  }}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    mode === item.id
                      ? "bg-[#0E326F] text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {!isMaker && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>Bạn đang ở vai trò Kiểm soát/Giám đốc. Chuyển sang Teller (L1) để lập lệnh mới.</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {createdResult && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <div>
              Đã trình lệnh <strong className="font-mono">{createdResult.txRef}</strong> vào hàng đợi{" "}
              <strong>KSV Lớp 2 (PENDING_L2)</strong>!
              {createdResult.detail && <span className="ml-1.5 text-emerald-700">({createdResult.detail})</span>}
              {createdResult.escalationReasons.length > 0 && (
                <span className="ml-1.5 font-semibold text-amber-800">
                  [Sẽ tự Escalate L3 sau bước KSV: {createdResult.escalationReasons.join(", ")}]
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => openTab("QUEUE")}
            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
          >
            Mở QUEUE duyệt ngay →
          </button>
        </div>
      )}

      {/* ==================== TELLER CASH / TRANSFER FORM ==================== */}
      {mode !== "SAVINGS" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleSubmitTeller}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Số tiền ({currency}) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="font-num w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900"
                />
              </div>

              {mode !== "TT_DEP" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Phí dịch vụ ({currency})
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      disabled={waiveCharges}
                      value={feeInput}
                      onChange={(e) => setFeeInput(e.target.value)}
                      className="font-num w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                    />
                    <label className="flex shrink-0 items-center gap-1 text-xs font-semibold text-amber-800">
                      <input
                        type="checkbox"
                        checked={waiveCharges}
                        onChange={(e) => setWaiveCharges(e.target.checked)}
                      />
                      Miễn phí (L3)
                    </label>
                  </div>
                </div>
              )}
            </div>

            {mode !== "TT_DEP" && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tài khoản ghi nợ (CASA KH) *
                </label>
                <select
                  value={debitAccountId}
                  onChange={(e) => setDebitAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNo} ({a.currency}) — {a.accountTitle} [Khả dụng:{" "}
                      {formatMoney(a.availableBalanceMinor, a.currency, false)}]
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(mode === "TT_DEP" || mode === "TT_TRF") && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tài khoản ghi có (CASA KH) *
                </label>
                <select
                  value={creditAccountId}
                  onChange={(e) => setCreditAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNo} ({a.currency}) — {a.accountTitle} [Dư:{" "}
                      {formatMoney(a.ledgerBalanceMinor, a.currency, false)}]
                    </option>
                  ))}
                </select>
              </div>
            )}

            {mode === "TT_TRF_CITAD" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Ngân hàng thụ hưởng (CITAD)
                  </label>
                  <input
                    type="text"
                    value={beneficiaryBankName}
                    onChange={(e) => setBeneficiaryBankName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Số TK thụ hưởng ngoài hệ thống
                  </label>
                  <input
                    type="text"
                    value={beneficiaryExternalAcct}
                    onChange={(e) => setBeneficiaryExternalAcct(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {/* Specimen Signature Verification Box (SPEC 01 §2.3 & SPEC 02 §2.1) */}
            {mode !== "TT_DEP" && debitOwnerSignature && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2">
                <div className="text-xs text-sky-900">
                  <div className="flex items-center gap-1.5 font-bold">
                    <PenTool className="h-3.5 w-3.5" /> Đối chiếu Chữ ký mẫu chủ TK (CIF {debitOwnerSignature.cifNo})
                  </div>
                  <div className="text-[11px] opacity-80">{debitOwnerSignature.fullName}</div>
                </div>
                {debitOwnerSignature.sig ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={debitOwnerSignature.sig}
                    alt="Specimen Signature"
                    className="h-10 max-w-[160px] rounded border border-sky-200 bg-white px-2 object-contain"
                  />
                ) : (
                  <span className="rounded bg-white px-2 py-1 text-[10px] font-semibold text-slate-500 border border-slate-200">
                    Chưa đăng ký ảnh chữ ký (mở CIF-ENQ để ký mẫu)
                  </span>
                )}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Diễn giải giao dịch *</label>
              <input
                type="text"
                value={narrative}
                onChange={(e) => setNarrative(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            {preview?.newBalanceMinor !== null && preview?.newBalanceMinor !== undefined && (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-600">Số dư dự kiến sau hạch toán (New Balance):</span>
                <span
                  className={`font-num font-bold ${
                    preview.newBalanceMinor < 0n ? "text-red-700" : "text-emerald-700"
                  }`}
                >
                  {formatMoney(preview.newBalanceMinor, currency)}
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={!isMaker || submitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "Đang gửi KSV..." : "Trình KSV Phê duyệt (PENDING_L2)"}
            </button>
          </form>

          {/* Right: Live GL Preview + Escalation */}
          <div className="space-y-3 lg:col-span-5">
            {preview?.escalation.requiresDirector && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <div className="font-bold">⚡ Cảnh báo Auto-Escalation lên Giám đốc L3</div>
                <div className="mt-1 text-[11px]">
                  Giao dịch sẽ qua KSV (L2) xác nhận rồi chuyển tiếp Giám đốc Chi nhánh (L3) duyệt do:{" "}
                  <strong className="font-mono">{preview.escalation.reasons.join(", ")}</strong>.
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h3 className="text-xs font-bold text-slate-900">Live GL Preview (Σ Nợ === Σ Có)</h3>
              <div className="mt-2 space-y-1.5 text-[11px]">
                {preview?.entries.map((e, i) => (
                  <div key={i} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                    <div>
                      <span className="font-mono font-bold">
                        {e.side === "DEBIT" ? "DR" : "CR"} {e.glCode}
                      </span>
                      <div className="text-[10px] text-slate-500">{e.accountLabel}</div>
                    </div>
                    <span className="font-num font-bold">{formatMoney(e.amountMinor, e.currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ==================== SAV-OPEN / SAV-CLS ==================== */
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <form
              onSubmit={handleOpenSaving}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
            >
              <h2 className="text-sm font-bold text-slate-900">
                SAV-OPEN — Mở Sổ Tiết kiệm (Arrear / Periodic / Discounted)
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Khách hàng (CIF) *</label>
                  <select
                    value={savCustomerId}
                    onChange={(e) => setSavCustomerId(e.target.value)}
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
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">TK CASA liên kết *</label>
                  <select
                    value={savCasaId}
                    onChange={(e) => setSavCasaId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  >
                    {savCustomerCasas.length === 0 ? (
                      <option value="">(KH chưa có CASA {savCurrency})</option>
                    ) : (
                      savCustomerCasas.map((a) => (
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
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Nguồn tiền</label>
                  <select
                    value={savFunding}
                    onChange={(e) => setSavFunding(e.target.value as "CASA" | "CASH")}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="CASA">Trích CASA</option>
                    <option value="CASH">Nộp tiền mặt</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Tiền tệ</label>
                  <select
                    value={savCurrency}
                    onChange={(e) => setSavCurrency(e.target.value as "VND" | "USD")}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs"
                  >
                    <option value="VND">VND</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Số tiền gửi *</label>
                  <input
                    type="number"
                    min={1}
                    value={savPrincipal}
                    onChange={(e) => setSavPrincipal(Number(e.target.value))}
                    className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Kỳ hạn (Tháng)</label>
                  <select
                    value={savTermMonths}
                    onChange={(e) => setSavTermMonths(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    {[1, 3, 6, 12, 24].map((m) => (
                      <option key={m} value={m}>
                        {m} tháng ({m * 30}d)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Lãi suất (%/năm)</label>
                  <input
                    type="number"
                    step="0.1"
                    min={0.1}
                    max={20}
                    value={savAnnualRate}
                    onChange={(e) => setSavAnnualRate(Number(e.target.value))}
                    className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Phương thức trả lãi</label>
                  <select
                    value={savMethod}
                    onChange={(e) => setSavMethod(e.target.value as SavingInterestMethod)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold"
                  >
                    <option value="ARREAR">ARREAR (Cuối kỳ)</option>
                    <option value="PERIODIC">PERIODIC (Định kỳ)</option>
                    <option value="DISCOUNTED">DISCOUNTED (Trả trước)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Đáo hạn / Tái tục</label>
                  <select
                    value={savRollover}
                    onChange={(e) => setSavRollover(e.target.value as SavingRolloverOption)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="NONE">Tất toán về CASA</option>
                    <option value="PRINCIPAL">Tái tục gốc</option>
                    <option value="PRINCIPAL_AND_INTEREST">Tái tục gốc + lãi</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={!isMaker || submitting || !savCasaId}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
              >
                <PiggyBank className="h-3.5 w-3.5" />
                Trình KSV duyệt Mở Sổ Tiết kiệm (SAV-OPEN)
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5 space-y-2 text-xs">
              <h3 className="font-bold text-slate-900">Dự tính Lãi & Ngày đáo hạn (ACT/365)</h3>
              {savOpenPreview && (
                <div className="space-y-1.5 rounded-lg bg-slate-50 p-3">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Ngày mở → Đáo hạn:</span>
                    <strong className="font-mono">
                      {businessDate} → {savOpenPreview.maturityDate} ({savOpenPreview.termDays}d)
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Lãi dự kiến trọn kỳ:</span>
                    <strong className="font-num text-emerald-700">
                      {formatMoney(savOpenPreview.expectedMaturityInterestMinor, savCurrency)}
                    </strong>
                  </div>
                  {savOpenPreview.prepaidInterestMinor > 0n && (
                    <div className="flex justify-between text-amber-800">
                      <span>Chi trả ngay hôm nay (DISCOUNTED):</span>
                      <strong className="font-num">
                        {formatMoney(savOpenPreview.prepaidInterestMinor, savCurrency)}
                      </strong>
                    </div>
                  )}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Sau khi KSV duyệt sổ, bạn có thể mở <strong>STMT → Instant EOD</strong> tua +30d/+90d để xem tự động dự chi lãi (8010/4911) và đáo hạn trả gốc+lãi về CASA (EOD-001).
              </p>
            </div>
          </div>

          {/* Active & Closed Savings Registry with Pre-Closure button */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-900">
              Danh mục Sổ Tiết kiệm ({savings.length} sổ) — Hỗ trợ Tất toán trước hạn (SAV-CLS)
            </div>
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
                <tr>
                  <th className="px-3 py-2">Số Sổ</th>
                  <th className="px-3 py-2">Khách hàng</th>
                  <th className="px-3 py-2">Phương thức / Tái tục</th>
                  <th className="px-3 py-2 text-right">Số dư gốc (4231)</th>
                  <th className="px-3 py-2 text-right">Lãi dự chi EOD (4911)</th>
                  <th className="px-3 py-2">Đáo hạn</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {savings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-5 text-center text-slate-400">
                      Chưa có sổ tiết kiệm nào. Hãy mở sổ ở trên và duyệt trên QUEUE.
                    </td>
                  </tr>
                ) : (
                  savings.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono font-bold text-[#0B1F3A]">{s.accountNo}</td>
                      <td className="px-3 py-2">
                        {s.customer ? `${s.customer.cifNo} — ${s.customer.fullName}` : "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {s.meta?.interestMethod ?? "ARREAR"} ({(s.interestRateBps / 100).toFixed(2)}%) •{" "}
                        {s.meta?.rolloverOption ?? "NONE"}
                      </td>
                      <td className="font-num px-3 py-2 text-right font-bold">
                        {formatMoney(s.ledgerBalanceMinor, s.currency)}
                      </td>
                      <td className="font-num px-3 py-2 text-right text-sky-700">
                        {formatMoney(s.meta?.accruedIntMinor ?? "0", s.currency)}
                      </td>
                      <td className="px-3 py-2 font-mono">{s.meta?.maturityDate ?? "—"}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                            s.status === "ACTIVE"
                              ? "bg-emerald-100 text-emerald-800"
                              : s.status === "CLOSED"
                                ? "bg-slate-200 text-slate-600"
                                : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {s.status === "ACTIVE" && isMaker && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleCloseSaving(s.id)}
                            className="rounded bg-amber-100 px-2.5 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-200"
                          >
                            Tất toán (SAV-CLS)
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
