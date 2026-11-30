"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Code2,
  FileText,
  Globe2,
  Lock,
  Mail,
  Send,
  ShieldAlert,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { BankingField } from "@/components/ui/BankingField";
import {
  TTR_TX_TYPE_META,
  validateTtrTransaction,
  type TtrChargeBearer,
  type TtrTxType,
} from "@/engines/rules/ttr-engine";
import { generateMt103, generateMt199 } from "@/engines/swift/mt103-generator";
import { buildTtrEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor, formatMoney, toMinorUnits } from "@/lib/money";

interface CustomerOption {
  id: string;
  cifNo: string;
  customerType: "RETAIL" | "CORPORATE";
  fullName: string;
  englishName: string | null;
  address: string;
  englishAddress?: string | null;
}

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  bicCode: string | null;
  accountTitle: string;
  availableBalanceMinor: string;
  customer: { cifNo: string; fullName: string } | null;
}

interface FxRateItem {
  currency: string;
  midRateMinor: string;
}

interface TtrTxItem {
  id: string;
  txRef: string;
  txType: string;
  currency: string;
  amountMinor: string;
  status: string;
  valueDate: string;
  narrative: string;
}

type TtrTab = "TRANSFER" | "MT103" | "CHARGES" | "MT199";

export function TtrPanel() {
  const { session, locale, t, businessDate, openTab, refreshTick, triggerRefresh } =
    useWorkstation();

  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [fxRates, setFxRates] = useState<FxRateItem[]>([]);
  const [recentTtrs, setRecentTtrs] = useState<TtrTxItem[]>([]);

  const [tab, setTab] = useState<TtrTab>("TRANSFER");
  const [rightTab, setRightTab] = useState<"GL" | "SWIFT">("GL");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Tab 1: Account Transfer
  const [txType, setTxType] = useState<TtrTxType>("OTC1");
  const [customerId, setCustomerId] = useState("");
  const [orderingName, setOrderingName] = useState("MINH PHAT IMPORT EXPORT CO., LTD");
  const [orderingAddress, setOrderingAddress] = useState(
    "245 CONG HOA ST, TAN BINH DIST, HCMC, VIETNAM",
  );
  const [countryCode, setCountryCode] = useState("US");
  const [commodity, setCommodity] = useState("ELECTRONIC COMPONENTS");
  const [otherInfo, setOtherInfo] = useState("Cam kết bổ sung chứng từ trong vòng 60 ngày");
  const [debitAccountId, setDebitAccountId] = useState("");
  const [creditNostroAccountId, setCreditNostroAccountId] = useState("");
  const [amountInput, setAmountInput] = useState("10000");
  const [remarks, setRemarks] = useState("CHUYEN TIEN/MINH PHAT/HD SO MP-2026-01");

  // Tab 2: MT103
  const [accountWithBankOption, setAccountWithBankOption] = useState<"A" | "B" | "D">("A");
  const [accountWithBankBic, setAccountWithBankBic] = useState("CITIUS33XXX");
  const [accountWithBankName, setAccountWithBankName] = useState("CITIBANK N.A. NEW YORK");
  const [intermediaryBankBic, setIntermediaryBankBic] = useState("");
  const [beneficiaryAccount, setBeneficiaryAccount] = useState("/US89CITIUS33001928374");
  const [beneficiaryName, setBeneficiaryName] = useState("GLOBAL SEMICONDUCTOR INC.");
  const [beneficiaryAddress, setBeneficiaryAddress] = useState("SILICON VALLEY, CA, USA");
  const [remittanceInfo, setRemittanceInfo] = useState("PAYMENT FOR INV NO. GS-2026-88 CONTRACT MP-2026-01");
  const [chargeBearer, setChargeBearer] = useState<TtrChargeBearer>("SHA");
  const [senderToReceiverInfo, setSenderToReceiverInfo] = useState("/ACC/URGENT WIRE");

  // Tab 3: Charge Commission
  const [waiveCharges, setWaiveCharges] = useState(false);
  const [chargeAccountId, setChargeAccountId] = useState("");
  const [commissionInput, setCommissionInput] = useState("20");
  const [cableInput, setCableInput] = useState("5");

  // Tab 4: MT199 Free Format Inquiry
  const [mt199FtRef, setMt199FtRef] = useState("");
  const [mt199ReceiverBic, setMt199ReceiverBic] = useState("CHASUS33XXX");
  const [mt199RelatedRef, setMt199RelatedRef] = useState("NON-REF");
  const [mt199Narrative, setMt199Narrative] = useState(
    "PLS AMEND BENEFICIARY ADDRESS ON OUR MT103 TO READ: 100 TECH PARK, SAN JOSE, CA, USA.",
  );
  const [mt199CableFee, setMt199CableFee] = useState("5");
  const [mt199Waive, setMt199Waive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/customers", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/accounts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/dashboard", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/trade-finance/ttr", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([custData, accData, dashData, ttrData]) => {
        if (cancelled) return;
        if (Array.isArray(custData?.customers)) {
          const list = custData.customers as CustomerOption[];
          setCustomers(list);
          if (list.length > 0 && !customerId) {
            const corp = list.find((c) => c.customerType === "CORPORATE") ?? list[0];
            setCustomerId(corp.id);
            setOrderingName(corp.englishName ?? corp.fullName);
            setOrderingAddress(corp.englishAddress ?? corp.address);
          }
        }
        if (Array.isArray(accData?.accounts)) {
          setAccounts(accData.accounts as AccountOption[]);
        }
        if (Array.isArray(dashData?.fxRates)) {
          setFxRates(dashData.fxRates as FxRateItem[]);
        }
        if (Array.isArray(ttrData?.transactions)) {
          const list = ttrData.transactions as TtrTxItem[];
          setRecentTtrs(list);
          if (list.length > 0 && !mt199FtRef) {
            const firstWire = list.find((x) => x.txType !== "MT199") ?? list[0];
            setMt199FtRef(firstWire.txRef);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const selectedCustomer = customers.find((c) => c.id === customerId) ?? customers[0] ?? null;

  const fcyCasaAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.accountType === "CASA" &&
          a.currency !== "VND" &&
          (!selectedCustomer || a.customer?.cifNo === selectedCustomer.cifNo),
      ),
    [accounts, selectedCustomer],
  );

  const nostroAccounts = useMemo(
    () => accounts.filter((a) => a.accountType === "NOSTRO"),
    [accounts],
  );

  useEffect(() => {
    if (fcyCasaAccounts.length > 0 && !fcyCasaAccounts.some((a) => a.id === debitAccountId)) {
      setDebitAccountId(fcyCasaAccounts[0].id);
      setChargeAccountId(fcyCasaAccounts[0].id);
    }
  }, [fcyCasaAccounts]);

  const debitAcct = fcyCasaAccounts.find((a) => a.id === debitAccountId) ?? fcyCasaAccounts[0] ?? null;
  const currency = debitAcct?.currency ?? "USD";

  useEffect(() => {
    if (
      nostroAccounts.length > 0 &&
      !nostroAccounts.some((a) => a.id === creditNostroAccountId)
    ) {
      const sameCcy = nostroAccounts.find((a) => a.currency === currency) ?? nostroAccounts[0];
      setCreditNostroAccountId(sameCcy.id);
    }
  }, [nostroAccounts, currency]);

  const nostroAcct =
    nostroAccounts.find((a) => a.id === creditNostroAccountId) ?? nostroAccounts[0] ?? null;
  const chargeAcct = fcyCasaAccounts.find((a) => a.id === chargeAccountId) ?? debitAcct;

  const amountDisplay = Math.max(0, Number(amountInput) || 0);
  const amountMinor = toMinorUnits(amountDisplay, currency);
  const commissionMinor = toMinorUnits(Math.max(0, Number(commissionInput) || 0), currency);
  const cableMinor = toMinorUnits(Math.max(0, Number(cableInput) || 0), currency);

  const validation = useMemo(
    () =>
      validateTtrTransaction({
        txType,
        customerType: selectedCustomer?.customerType ?? "CORPORATE",
        debitCurrency: currency,
        creditCurrency: nostroAcct?.currency ?? currency,
        amountMinor,
        chargeBearer,
        beneficiaryAccount,
        beneficiaryName,
        accountWithBankOption,
        accountWithBankBic,
        accountWithBankName,
        intermediaryBankBic,
        senderToReceiverInfo,
        waiveCharges,
        commissionMinor,
        cableMinor,
      }),
    [
      txType,
      selectedCustomer?.customerType,
      currency,
      nostroAcct?.currency,
      amountMinor,
      chargeBearer,
      beneficiaryAccount,
      beneficiaryName,
      accountWithBankOption,
      accountWithBankBic,
      accountWithBankName,
      intermediaryBankBic,
      senderToReceiverInfo,
      waiveCharges,
      commissionMinor,
      cableMinor,
    ],
  );

  const fxMidRate = useMemo(() => {
    const f = fxRates.find((r) => r.currency === currency);
    return f ? BigInt(f.midRateMinor) : 25400n;
  }, [fxRates, currency]);

  const amountVndEquiv = convertToVndMinor(amountMinor, currency, fxMidRate);
  const ksvLimit = BigInt(session?.classroom.ksvApprovalLimitMinor ?? "500000000");
  const escalation = useMemo(
    () =>
      evaluateEscalation({
        amountVndEquivMinor: amountVndEquiv,
        ksvLimitVndMinor: ksvLimit,
        waiveCharges,
      }),
    [amountVndEquiv, ksvLimit, waiveCharges],
  );

  const glEntries = useMemo(() => {
    if (!debitAcct || !nostroAcct) return [];
    return buildTtrEntries({
      ftRef: "FT-PREVIEW",
      currency,
      amountMinor,
      debitAccountId: debitAcct.id,
      debitAccountLabel: `${debitAcct.accountNo} - ${debitAcct.accountTitle}`,
      nostroAccountId: nostroAcct.id,
      nostroAccountLabel: `${nostroAcct.accountNo} - ${nostroAcct.accountTitle}`,
      chargeAccountId: chargeAcct?.id ?? debitAcct.id,
      chargeAccountLabel: chargeAcct
        ? `${chargeAcct.accountNo} - ${chargeAcct.accountTitle}`
        : debitAcct.accountNo,
      chargeBearer,
      waiveCharges,
      commissionMinor,
      cableMinor,
      valueDate: businessDate,
      narrative: remarks,
    });
  }, [
    debitAcct,
    nostroAcct,
    chargeAcct,
    currency,
    amountMinor,
    chargeBearer,
    waiveCharges,
    commissionMinor,
    cableMinor,
    businessDate,
    remarks,
  ]);

  const glValid = useMemo(
    () => (glEntries.length >= 2 ? validateGlEntries(glEntries).valid : false),
    [glEntries],
  );

  const swiftPreview = useMemo(() => {
    if (tab === "MT199") {
      return generateMt199({
        fmRef: "FM-PREVIEW",
        relatedFtRef: mt199FtRef || "FT-26330-00001",
        receiverBic: mt199ReceiverBic,
        relatedBankRef: mt199RelatedRef,
        narrative79: mt199Narrative,
      });
    }
    return generateMt103({
      ftRef: "FT-PREVIEW",
      valueDate: businessDate,
      currency,
      interbankSettle32AMinor: validation.derived.interbankSettle32AMinor,
      instructedAmount33BMinor: validation.derived.instructedAmount33BMinor,
      orderingAccountNo: debitAcct?.accountNo ?? "101-USD-20000012",
      orderingCustomerName: orderingName,
      orderingCustomerAddress: orderingAddress,
      nostroBankBic: nostroAcct?.bicCode ?? "CHASUS33XXX",
      intermediaryBankBic,
      accountWithBankOption,
      accountWithBankBic,
      accountWithBankName,
      beneficiaryAccount,
      beneficiaryName,
      beneficiaryAddress,
      remittanceInfo70: remittanceInfo,
      chargeBearer71A: chargeBearer,
      senderCharges71FMinor: validation.derived.senderCharges71FMinor,
      senderToReceiverInfo72: senderToReceiverInfo,
    });
  }, [
    tab,
    mt199FtRef,
    mt199ReceiverBic,
    mt199RelatedRef,
    mt199Narrative,
    businessDate,
    currency,
    validation.derived,
    debitAcct?.accountNo,
    orderingName,
    orderingAddress,
    nostroAcct?.bicCode,
    intermediaryBankBic,
    accountWithBankOption,
    accountWithBankBic,
    accountWithBankName,
    beneficiaryAccount,
    beneficiaryName,
    beneficiaryAddress,
    remittanceInfo,
    chargeBearer,
    senderToReceiverInfo,
  ]);

  const canCreate = session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";

  async function handleSubmitTtr() {
    if (!canCreate || !selectedCustomer || !debitAcct || !nostroAcct) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/trade-finance/ttr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          txType,
          customerId: selectedCustomer.id,
          orderingCustomerName: orderingName,
          orderingCustomerAddress: orderingAddress,
          countryCode,
          commodity,
          otherInfo,
          debitAccountId: debitAcct.id,
          creditNostroAccountId: nostroAcct.id,
          currency,
          amountDisplay,
          accountWithBankOption,
          accountWithBankBic,
          accountWithBankName,
          intermediaryBankBic,
          beneficiaryAccount,
          beneficiaryName,
          beneficiaryAddress,
          remittanceInfo,
          chargeBearer,
          senderToReceiverInfo,
          waiveCharges,
          chargeAccountId: chargeAcct?.id,
          commissionDisplay: Number(commissionInput) || 0,
          cableDisplay: Number(cableInput) || 0,
          remarks,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: data.error ?? "Không thể gửi lệnh TTR." });
      } else {
        setNotice({
          type: "ok",
          text: `Đã lưu lệnh TTR ${data.transaction.txRef} vào hàng đợi KSV (PENDING_L2).`,
        });
        triggerRefresh();
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối máy chủ." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitMt199() {
    if (!canCreate) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/trade-finance/ttr/mt199", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relatedFtRef: mt199FtRef,
          receiverBic: mt199ReceiverBic,
          relatedBankRef: mt199RelatedRef,
          narrative79: mt199Narrative,
          chargeAccountId: chargeAcct?.id,
          cableFeeDisplay: Number(mt199CableFee) || 0,
          waiveCharges: mt199Waive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: data.error ?? "Không thể gửi điện MT199." });
      } else {
        setNotice({
          type: "ok",
          text: `Đã tạo điện tra soát MT199 (${data.transaction.txRef}) vào hàng đợi KSV (PENDING_L2).`,
        });
        triggerRefresh();
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối máy chủ." });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#0E326F] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
              TTR-IN
            </span>
            <h1 className="font-display text-base font-bold text-[#031634]">
              {t("Chuyển tiền Quốc tế (TTR — SWIFT MT103 & MT199)", "Overseas Funds Transfer (MT103 / MT199)")}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            SPEC 03 • OTC1/OTC2/OTS1/OTS2/OTP1 • Phí SHA / OUR / BEN + TTCABLE + VAT 10% • Value Date:{" "}
            <strong className="font-mono text-[#0E326F]">{businessDate}</strong>
          </p>
        </div>

        <button
          type="button"
          disabled={submitting || !canCreate}
          onClick={() => void (tab === "MT199" ? handleSubmitMt199() : handleSubmitTtr())}
          className={`flex items-center gap-1.5 rounded-[5px] px-3.5 py-1.5 text-xs font-semibold text-white transition ${
            canCreate
              ? "bg-[#15489F] hover:bg-[#113B85] disabled:opacity-60"
              : "cursor-not-allowed bg-slate-400"
          }`}
        >
          {canCreate ? <Send className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {tab === "MT199"
            ? t("Gửi duyệt MT199 (L2)", "Submit MT199 (L2)")
            : escalation.requiresDirector
              ? t("Nộp TTR KSV L2 (→ GĐ L3)", "Submit TTR L2 (→ L3)")
              : t("Nộp TTR KSV duyệt (L2)", "Submit TTR to KSV (L2)")}
        </button>
      </div>

      {notice && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-3.5 py-2.5 text-xs font-medium ${
            notice.type === "err"
              ? "border-red-200 bg-[#FEF2F2] text-[#C5050C]"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === "err" ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            )}
            <span>{notice.text}</span>
          </div>
          {notice.type === "ok" && (
            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
            >
              Mở Hàng đợi QUEUE <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 3 SPEC 03 Tabs + MT199 Inquiry Tab */}
        <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs lg:col-span-7">
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
            {(
              [
                { id: "TRANSFER", label: "1. Account Transfer" },
                { id: "MT103", label: "2. SWIFT MT103" },
                { id: "CHARGES", label: "3. Charges (SHA/OUR/BEN)" },
                { id: "MT199", label: "4. Tra soát MT199" },
              ] as const
            ).map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => {
                  setTab(tb.id);
                  if (tb.id === "MT199") setRightTab("SWIFT");
                }}
                className={`rounded-[5px] px-3 py-1.5 text-xs font-semibold transition ${
                  tab === tb.id
                    ? "bg-[#0E326F] text-white"
                    : "text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>

          <div className="space-y-3.5 p-4">
            {tab === "TRANSFER" && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField
                    label="Loại hình TTR (Transaction Type)"
                    required
                    state="synced"
                    syncBadge={`Fee: ${validation.derived.commissionCode}`}
                  >
                    <select
                      value={txType}
                      onChange={(e) => setTxType(e.target.value as TtrTxType)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                    >
                      {(Object.keys(TTR_TX_TYPE_META) as TtrTxType[]).map((k) => (
                        <option key={k} value={k}>
                          {k} — {locale === "en" ? TTR_TX_TYPE_META[k].labelEn : TTR_TX_TYPE_META[k].labelVi}
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField
                    label="Khách hàng ra lệnh (Order Customer CIF)"
                    required
                    state={
                      validation.violations.some((v) => v.code === "TTR_CUSTOMER_TYPE_MISMATCH")
                        ? "error"
                        : "synced"
                    }
                    syncBadge={selectedCustomer?.customerType ?? "—"}
                  >
                    <select
                      value={customerId}
                      onChange={(e) => {
                        setCustomerId(e.target.value);
                        const c = customers.find((x) => x.id === e.target.value);
                        if (c) {
                          setOrderingName(c.englishName ?? c.fullName);
                          setOrderingAddress(c.englishAddress ?? c.address);
                        }
                      }}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.cifNo} ({c.customerType}) — {c.fullName}
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField label="Tài khoản trích nợ (Debit Acct No.)" required>
                    <select
                      value={debitAccountId}
                      onChange={(e) => setDebitAccountId(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      {fcyCasaAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.accountNo} ({acc.currency} — {formatMoney(acc.availableBalanceMinor, acc.currency)})
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField
                    label="Tài khoản Nostro ghi có (Credit Account)"
                    required
                    state={
                      validation.violations.some((v) => v.code === "TTR_CCY_MISMATCH")
                        ? "error"
                        : "default"
                    }
                  >
                    <select
                      value={creditNostroAccountId}
                      onChange={(e) => setCreditNostroAccountId(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      {nostroAccounts.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.accountNo} ({n.currency}) — {n.bicCode}
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField
                    label={`Số tiền chuyển (${currency})`}
                    swiftTag=":33B:"
                    required
                    helperText={`≈ ${formatMoney(amountVndEquiv, "VND")} • 32A Net: ${formatMoney(validation.derived.interbankSettle32AMinor, currency)}`}
                  >
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-sm font-bold text-[#031634]"
                    />
                  </BankingField>

                  <BankingField label="Mã quốc gia thụ hưởng (ISO-2)" required>
                    <input
                      type="text"
                      maxLength={2}
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs uppercase"
                    />
                  </BankingField>

                  <BankingField label="Hàng hóa / Mục đích (Commodity)">
                    <input
                      type="text"
                      value={commodity}
                      onChange={(e) => setCommodity(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </BankingField>

                  <BankingField label="Thông tin bổ sung (Other Info)">
                    <input
                      type="text"
                      value={otherInfo}
                      onChange={(e) => setOtherInfo(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </BankingField>
                </div>

                <BankingField label="Diễn giải hạch toán (Add Remarks)" required>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>
              </>
            )}

            {tab === "MT103" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField
                    label="Số TK / IBAN Người thụ hưởng (bắt buộc dấu /)"
                    swiftTag=":59A.1:"
                    required
                    state={
                      validation.violations.some((v) => v.code === "TTR_59A_MISSING_SLASH")
                        ? "error"
                        : "default"
                    }
                    helperText="VD: /GB29NWBK60161331926819"
                  >
                    <input
                      type="text"
                      value={beneficiaryAccount}
                      onChange={(e) => setBeneficiaryAccount(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold"
                    />
                  </BankingField>

                  <BankingField label="Tên Người thụ hưởng" swiftTag=":59:" required>
                    <input
                      type="text"
                      value={beneficiaryName}
                      onChange={(e) => setBeneficiaryName(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField label="Option NH thụ hưởng (:57:)">
                    <select
                      value={accountWithBankOption}
                      onChange={(e) => setAccountWithBankOption(e.target.value as "A" | "B" | "D")}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      <option value="A">Option A (SWIFT BIC)</option>
                      <option value="B">Option B (Name &amp; Branch)</option>
                      <option value="D">Option D (Name &amp; Address)</option>
                    </select>
                  </BankingField>

                  <BankingField
                    label="NH thụ hưởng BIC"
                    swiftTag=":57A:"
                    required={accountWithBankOption === "A"}
                  >
                    <input
                      type="text"
                      disabled={accountWithBankOption !== "A"}
                      value={accountWithBankBic}
                      onChange={(e) => setAccountWithBankBic(e.target.value.toUpperCase())}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold disabled:bg-slate-100"
                    />
                  </BankingField>

                  <BankingField
                    label="Tên / Địa chỉ NH thụ hưởng (:57B/D:)"
                    required={accountWithBankOption !== "A"}
                  >
                    <input
                      type="text"
                      value={accountWithBankName}
                      onChange={(e) => setAccountWithBankName(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField label="Địa chỉ Người thụ hưởng (:59:)">
                    <input
                      type="text"
                      value={beneficiaryAddress}
                      onChange={(e) => setBeneficiaryAddress(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField label="NH trung gian BIC (Tùy chọn)" swiftTag=":56A:">
                    <input
                      type="text"
                      value={intermediaryBankBic}
                      onChange={(e) => setIntermediaryBankBic(e.target.value.toUpperCase())}
                      placeholder="VD: DEUTDEFFXXX"
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label="Bên chịu phí (Details of Charges)"
                    swiftTag=":71A:"
                    required
                    state="synced"
                    syncBadge={
                      chargeBearer === "BEN"
                        ? `71F: ${formatMoney(validation.derived.senderCharges71FMinor, currency)}`
                        : "Charge Separate"
                    }
                  >
                    <select
                      value={chargeBearer}
                      onChange={(e) => setChargeBearer(e.target.value as TtrChargeBearer)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                    >
                      <option value="SHA">SHA — Phí chia đôi (Shared)</option>
                      <option value="OUR">OUR — Người chuyển chịu toàn bộ</option>
                      <option value="BEN">BEN — Trừ phí vào tiền chuyển (32A = 33B − 71F)</option>
                    </select>
                  </BankingField>
                </div>

                <BankingField label="Nội dung thanh toán (Remittance Info)" swiftTag=":70:" required>
                  <input
                    type="text"
                    value={remittanceInfo}
                    onChange={(e) => setRemittanceInfo(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>

                <BankingField
                  label="Thông tin gửi NH nhận điện (bắt buộc tiền tố /REC/, /ACC/, /BNF/)"
                  swiftTag=":72:"
                  state={
                    validation.violations.some((v) => v.code === "TTR_72_INVALID_PREFIX")
                      ? "error"
                      : "default"
                  }
                >
                  <input
                    type="text"
                    value={senderToReceiverInfo}
                    onChange={(e) => setSenderToReceiverInfo(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>
              </div>
            )}

            {tab === "CHARGES" && (
              <div className="space-y-3">
                <label className="flex items-center justify-between rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="flex items-center gap-2 font-semibold text-[#212529]">
                    <input
                      type="checkbox"
                      checked={waiveCharges}
                      onChange={(e) => setWaiveCharges(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#15489F]"
                    />
                    Miễn phí chuyển tiền &amp; điện phí (Waive Charges → L3 Escalation)
                  </span>
                  <span className="font-mono text-[10px] font-bold text-indigo-700">
                    {validation.derived.commissionCode}
                  </span>
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BankingField label={`Phí dịch vụ ${validation.derived.commissionCode} (${currency})`}>
                    <input
                      type="number"
                      min="0"
                      disabled={waiveCharges}
                      value={commissionInput}
                      onChange={(e) => setCommissionInput(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold disabled:bg-slate-100"
                    />
                  </BankingField>
                  <BankingField label={`Điện phí TTCABLE (${currency})`}>
                    <input
                      type="number"
                      min="0"
                      disabled={waiveCharges}
                      value={cableInput}
                      onChange={(e) => setCableInput(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold disabled:bg-slate-100"
                    />
                  </BankingField>
                  <BankingField label="Thuế VAT 10% (4531)" state="synced" syncBadge="AUTO">
                    <input
                      type="text"
                      readOnly
                      value={formatMoney(validation.derived.vatMinor, currency)}
                      className="font-num w-full rounded-[5px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-right text-xs font-bold text-[#0E326F]"
                    />
                  </BankingField>
                </div>

                <BankingField label="Tài khoản thu phí (Charge Account — áp dụng cho SHA/OUR)">
                  <select
                    value={chargeAccountId}
                    onChange={(e) => setChargeAccountId(e.target.value)}
                    disabled={chargeBearer === "BEN"}
                    className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                  >
                    {fcyCasaAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountNo} ({formatMoney(acc.availableBalanceMinor, acc.currency)})
                      </option>
                    ))}
                  </select>
                </BankingField>
              </div>
            )}

            {tab === "MT199" && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                  <Mail className="h-4 w-4 text-indigo-700" />
                  Soạn điện tự do <strong>MT199</strong> tra soát / tu chỉnh lệnh TTR đã gửi (kèm điện phí TTCABLE + VAT 10%).
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BankingField label="Số lệnh FT gốc" swiftTag=":20:" required>
                    <input
                      type="text"
                      value={mt199FtRef}
                      onChange={(e) => setMt199FtRef(e.target.value)}
                      placeholder="FT-26330-00003"
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold"
                    />
                  </BankingField>
                  <BankingField label="SWIFT BIC NH nhận" required>
                    <input
                      type="text"
                      value={mt199ReceiverBic}
                      onChange={(e) => setMt199ReceiverBic(e.target.value.toUpperCase())}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold"
                    />
                  </BankingField>
                  <BankingField label="Related Reference" swiftTag=":21:">
                    <input
                      type="text"
                      value={mt199RelatedRef}
                      onChange={(e) => setMt199RelatedRef(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </div>

                <BankingField label="Nội dung tra soát / tu chỉnh" swiftTag=":79:" required>
                  <textarea
                    rows={3}
                    value={mt199Narrative}
                    onChange={(e) => setMt199Narrative(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField label={`Điện phí TTCABLE (${currency})`}>
                    <input
                      type="number"
                      min="0"
                      disabled={mt199Waive}
                      value={mt199CableFee}
                      onChange={(e) => setMt199CableFee(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                    />
                  </BankingField>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={mt199Waive}
                        onChange={(e) => setMt199Waive(e.target.checked)}
                      />
                      Miễn phí tra soát (L3 Escalation)
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Rule Violations + Escalation + Live GL + SWIFT MT103/MT199 */}
        <div className="flex flex-col space-y-3 lg:col-span-5">
          {tab !== "MT199" && validation.violations.length > 0 && (
            <div className="rounded-[6px] border border-red-200 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#C5050C]">
              <div className="font-display flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Lỗi chuẩn SWIFT MT103 / SPEC 03 ({validation.violations.length})
              </div>
              <div className="mt-1 space-y-1 text-[11px]">
                {validation.violations.map((v, i) => (
                  <div key={i}>
                    • <strong className="font-mono">[{v.code}]</strong> {v.messageVi}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab !== "MT199" && escalation.requiresDirector && (
            <div className="rounded-[6px] border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
              <div className="font-display flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0 text-indigo-700" />
                Yêu cầu Giám đốc CN (L3) duyệt sau KSV L2
              </div>
              {escalation.reasons.map((r, i) => (
                <div key={i} className="mt-1 text-[11px]">• {r}</div>
              ))}
            </div>
          )}

          <div className="flex flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRightTab("GL")}
                  className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold ${
                    rightTab === "GL" ? "bg-[#0E326F] text-white" : "text-slate-600"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Live GL ({chargeBearer})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("SWIFT")}
                  className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold ${
                    rightTab === "SWIFT" ? "bg-[#0E326F] text-white" : "text-slate-600"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {tab === "MT199" ? "SWIFT MT199" : "SWIFT MT103"}
                </button>
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ring-1 ${
                  glValid
                    ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                    : "bg-slate-100 text-slate-600 ring-slate-200"
                }`}
              >
                {glValid ? "Σ DR === Σ CR" : "READY"}
              </span>
            </div>

            {rightTab === "GL" ? (
              <div className="flex-1 overflow-y-auto p-3.5">
                <table className="w-full overflow-hidden rounded-[5px] border border-slate-200 text-[11px]">
                  <thead className="bg-slate-50 text-[10px] text-slate-500">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Side</th>
                      <th className="px-2 py-1.5 text-left">GL / Tài khoản</th>
                      <th className="px-2 py-1.5 text-right">{currency}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {glEntries.map((row, i) => (
                      <tr key={i}>
                        <td className="px-2 py-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              row.side === "DEBIT"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-[#15489F]/10 text-[#0E326F]"
                            }`}
                          >
                            {row.side === "DEBIT" ? "DR" : "CR"}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-slate-700">
                          <strong className="font-mono">{row.glCode}</strong> — {row.accountLabel}
                        </td>
                        <td className="font-num px-2 py-1.5 text-right font-semibold">
                          {formatMoney(row.amountMinor, row.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex-1 bg-[#031634] p-4">
                <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-blue-300">
                  <span>SWIFT FIN {swiftPreview.mtType}</span>
                  <span>{swiftPreview.receiverBic}</span>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-emerald-300">
                  {swiftPreview.rawText}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent TTR Registry */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-[#031634]">
          <span className="flex items-center gap-1.5 uppercase">
            <Globe2 className="h-3.5 w-3.5 text-[#15489F]" />
            Lịch sử Lệnh Chuyển tiền Quốc tế TTR &amp; Điện MT199 ({recentTtrs.length})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">FT / FM Ref</th>
                <th className="px-3 py-2 text-left">Type</th>
                <th className="px-3 py-2 text-left">Value Date</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-left">Status</th>
                <th className="px-3 py-2 text-left">Narrative</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentTtrs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                    Chưa có lệnh chuyển tiền quốc tế TTR nào.
                  </td>
                </tr>
              ) : (
                recentTtrs.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono font-bold text-[#15489F]">{item.txRef}</td>
                    <td className="px-3 py-2 font-mono text-[11px] font-semibold">{item.txType}</td>
                    <td className="px-3 py-2 font-mono text-slate-500">{item.valueDate}</td>
                    <td className="font-num px-3 py-2 text-right font-semibold">
                      {formatMoney(item.amountMinor, item.currency)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[10px] font-bold">{item.status}</td>
                    <td className="max-w-xs truncate px-3 py-2 text-slate-600">{item.narrative}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
