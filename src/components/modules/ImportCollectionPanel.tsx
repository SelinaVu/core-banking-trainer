"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileCheck2,
  FilePlus2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { formatMoney, toMinorUnits } from "@/lib/money";
import {
  computeCollectionPayment,
  computeSpotFx,
  validateCollectionRegister,
  type CollectionType,
  type RemittingType,
} from "@/engines/rules/collection-engine";
import {
  buildCollectionFeeEntries,
  buildCollectionOffBalanceEntries,
  buildCollectionPaymentEntries,
  buildSpotFxEntries,
} from "@/engines/gl/gl-engine";
import { generateMt400, generateMt410, generateMt412, generateMt499 } from "@/engines/swift/mt400-generator";
import { generateMt202 } from "@/engines/swift/mt700-generator";
import { addDaysIso } from "@/engines/rules/ucp600-engine";

interface CustomerItem {
  id: string;
  cifNo: string;
  customerType: string;
  shortName: string;
  fullName: string;
  englishName: string | null;
  address: string;
  englishAddress: string | null;
}

interface AccountItem {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  accountTitle: string;
  bicCode: string | null;
  availableBalanceMinor: string;
  status: string;
  customer: { cifNo: string; fullName: string; customerType: string } | null;
}

interface CollectionDocItem {
  id: string;
  docRef: string;
  docCategory: string;
  subType: string;
  currency: string;
  amountMinor: string;
  outstandingMinor: string;
  issuingDate: string;
  maturityDate: string | null;
  amendmentNo: number;
  status: string;
  data: Record<string, unknown>;
  customer: { id: string; cifNo: string; fullName: string; englishName: string | null };
}

interface FxRateItem {
  currency: string;
  buyRateMinor: string;
  sellRateMinor: string;
  midRateMinor: string;
}

type ColTab = "REG" | "ACC" | "FX" | "PAY" | "AMDCAN" | "MSG";

export function ImportCollectionPanel() {
  const { session, businessDate, t, refreshTick, triggerRefresh, openTab } = useWorkstation();
  const isMaker = session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";

  const [activeTab, setActiveTab] = useState<ColTab>("REG");
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [docs, setDocs] = useState<CollectionDocItem[]>([]);
  const [fxRates, setFxRates] = useState<FxRateItem[]>([]);
  const [selectedDocId, setSelectedDocId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // ---------------- TAB 1: COL-REG ----------------
  const [regType, setRegType] = useState<CollectionType>("DP");
  const [remittingType, setRemittingType] = useState<RemittingType>("A");
  const [remittingBankBic, setRemittingBankBic] = useState("BKCHCNBJ45A");
  const [remittingBankName, setRemittingBankName] = useState("BANK OF CHINA SHANGHAI BRANCH");
  const [remittingBankRef, setRemittingBankRef] = useState("BOC-COL-2026-88");
  const [draweeCustomerId, setDraweeCustomerId] = useState("");
  const [drawerCustomerNo, setDrawerCustomerNo] = useState("");
  const [drawerName, setDrawerName] = useState("SHANGHAI PRECISION MACHINERY CO., LTD");
  const [drawerAddress, setDrawerAddress] = useState("88 PUDONG AVENUE, SHANGHAI, CHINA");
  const [regCurrency, setRegCurrency] = useState<"USD" | "EUR" | "JPY" | "VND">("USD");
  const [regAmount, setRegAmount] = useState(20000);
  const [regMaturityDate, setRegMaturityDate] = useState(addDaysIso(businessDate, 60));
  const [regTenor, setRegTenor] = useState("AT SIGHT");
  const [regCommodity, setRegCommodity] = useState("INDUSTRIAL MACHINERY PARTS");
  const [regInvoiceNo, setRegInvoiceNo] = useState("INV-2026-0099");
  const [regCreateMt410, setRegCreateMt410] = useState(true);
  const [regMt410Info72, setRegMt410Info72] = useState("/ACC/DOCS RECEIVED IN GOOD ORDER");
  const [regWaive, setRegWaive] = useState(false);
  const [regAmort, setRegAmort] = useState(false);
  const [regAdviseFee, setRegAdviseFee] = useState(25);
  const [regCableFee, setRegCableFee] = useState(10);
  const [regChargeAcctId, setRegChargeAcctId] = useState("");

  // ---------------- TAB 2: COL-ACC (D/A) ----------------
  const [accMaturityDate, setAccMaturityDate] = useState(addDaysIso(businessDate, 60));
  const [accRemarks, setAccRemarks] = useState("CHAP NHAN THANH TOAN BCT DA");
  const [accCreateMt412, setAccCreateMt412] = useState(true);
  const [accInfo72, setAccInfo72] = useState("/ACC/DRAFT ACCEPTED AT MATURITY");
  const [accWaive, setAccWaive] = useState(false);
  const [accFee, setAccFee] = useState(20);
  const [accCable, setAccCable] = useState(10);

  // ---------------- TAB 3: TF-FX ----------------
  const [fxCustomerId, setFxCustomerId] = useState("");
  const [fxSellCurrency, setFxSellCurrency] = useState<"USD" | "EUR" | "JPY">("USD");
  const [fxSellAmount, setFxSellAmount] = useState(20000);
  const [fxRate, setFxRate] = useState(22800);
  const [fxDebitVndId, setFxDebitVndId] = useState("");
  const [fxCreditFcyId, setFxCreditFcyId] = useState("");
  const [fxNarrative, setFxNarrative] = useState("");

  // ---------------- TAB 4: COL-PAY ----------------
  const [payDrawingAmt, setPayDrawingAmt] = useState(20000);
  const [payDebitAcctId, setPayDebitAcctId] = useState("");
  const [payNostroAcctId, setPayNostroAcctId] = useState("");
  const [payBenBankBic, setPayBenBankBic] = useState("BKCHCNBJ45A");
  const [payCreateMt400, setPayCreateMt400] = useState(true);
  const [payCreateMt103, setPayCreateMt103] = useState(false);
  const [payBenAcct59, setPayBenAcct59] = useState("/CN880012345678");
  const [payPartyBFee, setPayPartyBFee] = useState(30);
  const [payPartyBCable, setPayPartyBCable] = useState(10);
  const [payPartyAFee, setPayPartyAFee] = useState(0);
  const [payWaive, setPayWaive] = useState(false);
  const [payRemarks, setPayRemarks] = useState("");

  // ---------------- TAB 5: COL-AMD / COL-CAN ----------------
  const [amdSubMode, setAmdSubMode] = useState<"AMEND" | "CANCEL">("AMEND");
  const [amdTypeAttempt, setAmdTypeAttempt] = useState<CollectionType>("DP");
  const [amdNewAmt, setAmdNewAmt] = useState(25000);
  const [amdNewMaturity, setAmdNewMaturity] = useState("");
  const [amdDrawerAddress, setAmdDrawerAddress] = useState("");
  const [amdFee, setAmdFee] = useState(20);
  const [amdCable, setAmdCable] = useState(10);
  const [amdWaive, setAmdWaive] = useState(false);
  const [canRemark, setCanRemark] = useState("HUY BCT NHO THU THEO CHI THI KH");
  const [canFee, setCanFee] = useState(25);
  const [canCable, setCanCable] = useState(10);

  // ---------------- TAB 6: MT499/999 ----------------
  const [msgMtType, setMsgMtType] = useState<"MT499" | "MT999">("MT499");
  const [msgReceiverBic, setMsgReceiverBic] = useState("BKCHCNBJ45A");
  const [msgNarrative79, setMsgNarrative79] = useState("WE REFER TO YOUR COLLECTION. PLEASE CONFIRM PAYMENT INSTRUCTION.");
  const [msgCableFee, setMsgCableFee] = useState(10);
  const [msgWaive, setMsgWaive] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, aRes, colRes, dRes] = await Promise.all([
        fetch("/api/customers", { cache: "no-store" }),
        fetch("/api/accounts", { cache: "no-store" }),
        fetch("/api/trade-finance/collection", { cache: "no-store" }),
        fetch("/api/dashboard", { cache: "no-store" }),
      ]);
      if (cRes.ok) {
        const d = await cRes.json();
        const list = (d.customers ?? []) as CustomerItem[];
        setCustomers(list);
        const corp = list.find((c) => c.customerType === "CORPORATE") ?? list[0];
        if (corp) {
          setDraweeCustomerId((prev) => prev || corp.id);
          setFxCustomerId((prev) => prev || corp.id);
        }
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setAccounts((d.accounts ?? []) as AccountItem[]);
      }
      if (colRes.ok) {
        const d = await colRes.json();
        const list = (d.docs ?? []) as CollectionDocItem[];
        setDocs(list);
        const firstActive = list.find((x) => x.status === "ACTIVE") ?? list[0];
        if (firstActive) {
          setSelectedDocId((prev) => prev || firstActive.id);
        }
      }
      if (dRes.ok) {
        const d = await dRes.json();
        const rates = (d.fxRates ?? []) as FxRateItem[];
        setFxRates(rates);
        const usd = rates.find((r) => r.currency === "USD");
        if (usd) setFxRate(Number(usd.sellRateMinor));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const activeDocs = useMemo(() => docs.filter((d) => d.status === "ACTIVE"), [docs]);
  const selectedDoc = useMemo(
    () => docs.find((d) => d.id === selectedDocId) ?? activeDocs[0] ?? null,
    [docs, selectedDocId, activeDocs],
  );

  // Auto-sync defaults when selectedDoc changes
  useEffect(() => {
    if (!selectedDoc) return;
    const outDisplay =
      selectedDoc.currency === "VND" || selectedDoc.currency === "JPY"
        ? Number(selectedDoc.outstandingMinor)
        : Number(selectedDoc.outstandingMinor) / 100;
    setPayDrawingAmt(outDisplay > 0 ? outDisplay : 1000);
    setAmdNewAmt(outDisplay > 0 ? outDisplay : 1000);
    setAmdTypeAttempt(selectedDoc.docCategory === "COLLECTION_DA" ? "DA" : "DP");
    setAmdNewMaturity(selectedDoc.maturityDate || addDaysIso(businessDate, 30));
    setAmdDrawerAddress(String(selectedDoc.data?.drawerAddress ?? ""));
    const remBic = String(selectedDoc.data?.remittingBankBic || "BKCHCNBJ45A");
    setPayBenBankBic(remBic);
    setMsgReceiverBic(remBic);
    if (selectedDoc.customer?.id) {
      setFxCustomerId(selectedDoc.customer.id);
    }
    if (selectedDoc.currency === "USD" || selectedDoc.currency === "EUR" || selectedDoc.currency === "JPY") {
      setFxSellCurrency(selectedDoc.currency);
      setFxSellAmount(outDisplay > 0 ? outDisplay : 1000);
    }

    // Match customer TF_DEPOSIT/CASA and NOSTRO accounts for selectedDoc
    const custAccts = accounts.filter(
      (a) => a.status === "ACTIVE" && a.customer?.cifNo === selectedDoc.customer?.cifNo,
    );
    const tfDep = custAccts.find((a) => a.accountType === "TF_DEPOSIT" && a.currency === selectedDoc.currency);
    const fcyCasa = custAccts.find((a) => a.accountType === "CASA" && a.currency === selectedDoc.currency);
    setPayDebitAcctId(tfDep?.id ?? fcyCasa?.id ?? "");
    const nostro = accounts.find(
      (a) => a.status === "ACTIVE" && a.accountType === "NOSTRO" && a.currency === selectedDoc.currency,
    );
    setPayNostroAcctId(nostro?.id ?? "");
  }, [selectedDoc, accounts, businessDate]);

  // Auto-select FX accounts when fxCustomerId / fxSellCurrency changes
  useEffect(() => {
    const cust = customers.find((c) => c.id === fxCustomerId);
    if (!cust) return;
    const custAccts = accounts.filter((a) => a.status === "ACTIVE" && a.customer?.cifNo === cust.cifNo);
    const vndCasa = custAccts.find((a) => a.accountType === "CASA" && a.currency === "VND");
    const fcyAcct =
      custAccts.find((a) => a.accountType === "TF_DEPOSIT" && a.currency === fxSellCurrency) ??
      custAccts.find((a) => a.accountType === "CASA" && a.currency === fxSellCurrency);
    setFxDebitVndId(vndCasa?.id ?? "");
    setFxCreditFcyId(fcyAcct?.id ?? "");
    const rateRow = fxRates.find((r) => r.currency === fxSellCurrency);
    if (rateRow) setFxRate(Number(rateRow.sellRateMinor));
  }, [fxCustomerId, fxSellCurrency, customers, accounts, fxRates]);

  // Auto-select charge account for COL-REG
  const draweeAccounts = useMemo(() => {
    const cust = customers.find((c) => c.id === draweeCustomerId);
    if (!cust) return [];
    return accounts.filter(
      (a) =>
        a.status === "ACTIVE" &&
        a.customer?.cifNo === cust.cifNo &&
        a.accountType === "CASA" &&
        a.currency === regCurrency,
    );
  }, [customers, draweeCustomerId, accounts, regCurrency]);

  useEffect(() => {
    setRegChargeAcctId(draweeAccounts[0]?.id ?? "");
  }, [draweeAccounts]);

  // ---------------- LIVE PREVIEWS ----------------
  const regPreview = useMemo(() => {
    const amountMinor = toMinorUnits(regAmount || 0, regCurrency);
    const adviseMinor = toMinorUnits(regAdviseFee || 0, regCurrency);
    const cableMinor = toMinorUnits(regCableFee || 0, regCurrency);
    const val = validateCollectionRegister({
      collectionType: regType,
      remittingType,
      remittingBankBic,
      remittingBankName,
      remittingBankRef,
      drawerCustomerNo,
      drawerName,
      drawerAddress,
      currency: regCurrency,
      amountMinor,
      docsReceivedDate: businessDate,
      maturityDate: regType === "DP" ? businessDate : regMaturityDate,
      tenor: regTenor,
      invoiceNo: regInvoiceNo,
      waiveCharges: regWaive,
      amortCharges: regAmort,
      adviseFeeMinor: adviseMinor,
      cableFeeMinor: cableMinor,
    });
    const chargeAcct = draweeAccounts.find((a) => a.id === regChargeAcctId) ?? draweeAccounts[0] ?? null;
    const gl = [
      ...buildCollectionOffBalanceEntries({
        colRef: "TF-PREVIEW",
        direction: "ADD",
        currency: regCurrency,
        amountMinor,
        valueDate: businessDate,
        narrative: `KHAI BAO BCT ${regType}`,
      }),
      ...buildCollectionFeeEntries({
        ref: "TF-PREVIEW",
        currency: regCurrency,
        waiveCharges: regWaive,
        chargeAccountId: chargeAcct?.id ?? null,
        chargeAccountLabel: chargeAcct ? `${chargeAcct.accountNo}` : "CASA KH",
        serviceFeeMinor: adviseMinor,
        cableFeeMinor: cableMinor,
        valueDate: businessDate,
        feeLabel: "IC.ADVISE",
      }),
    ];
    const mt410 = regCreateMt410
      ? generateMt410({
          colRef: "TF-YYDDD-XXXXX",
          remittingBankBic: remittingBankBic || "BKCHCNBJ45A",
          remittingBankRef,
          valueDate: businessDate,
          currency: regCurrency,
          amountMinor,
          senderToReceiverInfo72: regMt410Info72,
        })
      : null;
    return { val, gl, mt410 };
  }, [
    regAmount,
    regCurrency,
    regAdviseFee,
    regCableFee,
    regType,
    remittingType,
    remittingBankBic,
    remittingBankName,
    remittingBankRef,
    drawerCustomerNo,
    drawerName,
    drawerAddress,
    businessDate,
    regMaturityDate,
    regTenor,
    regInvoiceNo,
    regWaive,
    regAmort,
    draweeAccounts,
    regChargeAcctId,
    regCreateMt410,
    regMt410Info72,
  ]);

  const fxPreview = useMemo(() => {
    const sellMinor = toMinorUnits(fxSellAmount || 0, fxSellCurrency);
    const calc = computeSpotFx({
      buyCurrency: "VND",
      sellCurrency: fxSellCurrency,
      sellAmountMinor: sellMinor,
      rateVndPerUnit: BigInt(Math.max(1, Math.round(fxRate || 1))),
    });
    const debitAcc = accounts.find((a) => a.id === fxDebitVndId);
    const creditAcc = accounts.find((a) => a.id === fxCreditFcyId);
    const gl =
      calc.valid && debitAcc && creditAcc
        ? buildSpotFxEntries({
            fxRef: "FX-PREVIEW",
            buyCurrency: "VND",
            sellCurrency: fxSellCurrency,
            buyAmountVndMinor: calc.buyAmountVndMinor,
            sellAmountMinor: sellMinor,
            debitVndAccountId: debitAcc.id,
            debitVndAccountLabel: debitAcc.accountNo,
            creditFcyAccountId: creditAcc.id,
            creditFcyAccountLabel: creditAcc.accountNo,
            creditFcyGlCode: creditAcc.accountType === "TF_DEPOSIT" ? "4271" : "4211",
            valueDate: businessDate,
            narrative: `NH BAN ${fxSellCurrency}${fxSellAmount}*${fxRate}`,
          })
        : [];
    return { calc, gl };
  }, [fxSellAmount, fxSellCurrency, fxRate, accounts, fxDebitVndId, fxCreditFcyId, businessDate]);

  const payPreview = useMemo(() => {
    if (!selectedDoc) return null;
    const ccy = selectedDoc.currency;
    const drawingMinor = toMinorUnits(payDrawingAmt || 0, ccy);
    const calc = computeCollectionPayment({
      drawingAmountMinor: drawingMinor,
      remainingOffBalanceMinor: BigInt(selectedDoc.outstandingMinor),
      waiveCharges: payWaive,
      amortCharges: false,
      partyBPaymentFeeMinor: toMinorUnits(payPartyBFee || 0, ccy),
      partyBCableFeeMinor: toMinorUnits(payPartyBCable || 0, ccy),
      partyAFeeMinor: toMinorUnits(payPartyAFee || 0, ccy),
      createMt103: payCreateMt103,
      drawerName: String(selectedDoc.data?.drawerName ?? ""),
      drawerAddress: String(selectedDoc.data?.drawerAddress ?? ""),
      beneficiaryBankBic: payBenBankBic,
    });
    const debitAcc = accounts.find((a) => a.id === payDebitAcctId);
    const nostroAcc = accounts.find((a) => a.id === payNostroAcctId);
    const gl =
      debitAcc && nostroAcc && calc.valid
        ? buildCollectionPaymentEntries({
            paymentRef: `${selectedDoc.docRef}-P1`,
            colRef: selectedDoc.docRef,
            currency: ccy,
            drawingAmountMinor: calc.derived.drawingAmountMinor,
            proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor,
            partyBPaymentFeeMinor: calc.derived.partyBPaymentFeeMinor,
            partyBCableFeeMinor: calc.derived.partyBCableFeeMinor,
            partyBVatMinor: calc.derived.partyBVatMinor,
            partyAFeeMinor: calc.derived.partyAFeeMinor,
            partyAVatMinor: calc.derived.partyAVatMinor,
            offBalanceReleaseMinor: calc.derived.offBalanceReleaseMinor,
            debitAccountId: debitAcc.id,
            debitAccountLabel: debitAcc.accountNo,
            debitGlCode: debitAcc.accountType === "TF_DEPOSIT" ? "4271" : "4211",
            nostroAccountId: nostroAcc.id,
            nostroAccountLabel: nostroAcc.accountNo,
            partyAChargeAccountId: debitAcc.id,
            partyAChargeAccountLabel: debitAcc.accountNo,
            valueDate: businessDate,
          })
        : [];
    const mt202 = generateMt202({
      settlementRef: `${selectedDoc.docRef}-P1`,
      relatedRef: String(selectedDoc.data?.remittingBankRef || selectedDoc.docRef),
      nostroBankBic: nostroAcc?.bicCode ?? "CHASUS33XXX",
      beneficiaryBankBic: payBenBankBic,
      valueDate: businessDate,
      currency: ccy,
      amountCreditedMinor: calc.derived.proceedsRemitted33AMinor,
    });
    const mt400 = payCreateMt400
      ? generateMt400({
          paymentRef: `${selectedDoc.docRef}-P1`,
          remittingBankBic: String(selectedDoc.data?.remittingBankBic || payBenBankBic),
          remittingBankRef: String(selectedDoc.data?.remittingBankRef || selectedDoc.docRef),
          valueDate: businessDate,
          currency: ccy,
          amountCollected32AMinor: calc.derived.drawingAmountMinor,
          proceedsRemitted33AMinor: calc.derived.proceedsRemitted33AMinor,
          nostroBankBic: nostroAcc?.bicCode ?? "CHASUS33XXX",
          accountWithBankBic: payBenBankBic,
          partyBChargesDetail71B: `/COMM/${ccy}${payPartyBFee} /CABLE/${ccy}${payPartyBCable} /VAT/10PCT`,
        })
      : null;
    return { calc, gl, mt202, mt400 };
  }, [
    selectedDoc,
    payDrawingAmt,
    payWaive,
    payPartyBFee,
    payPartyBCable,
    payPartyAFee,
    payCreateMt103,
    payBenBankBic,
    accounts,
    payDebitAcctId,
    payNostroAcctId,
    businessDate,
    payCreateMt400,
  ]);

  const accMt412Preview = useMemo(() => {
    if (!selectedDoc || !accCreateMt412) return null;
    return generateMt412({
      colRef: selectedDoc.docRef,
      remittingBankBic: String(selectedDoc.data?.remittingBankBic || "BKCHCNBJ45A"),
      remittingBankRef: String(selectedDoc.data?.remittingBankRef || selectedDoc.docRef),
      maturityDate: accMaturityDate,
      currency: selectedDoc.currency,
      amountMinor: BigInt(selectedDoc.outstandingMinor),
      senderToReceiverInfo72: accInfo72,
    });
  }, [selectedDoc, accCreateMt412, accMaturityDate, accInfo72]);

  const msgPreview = useMemo(() => {
    if (!selectedDoc) return null;
    return generateMt499({
      fmRef: "FM-YYDDD-XXXXX",
      mtType: msgMtType,
      receiverBic: msgReceiverBic,
      relatedRef: selectedDoc.docRef,
      narrative79: msgNarrative79,
    });
  }, [selectedDoc, msgMtType, msgReceiverBic, msgNarrative79]);

  // ---------------- SUBMIT HANDLERS ----------------
  async function postJson(url: string, body: unknown, successMsg: (data: Record<string, unknown>) => string) {
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error ?? "Giao dịch thất bại." });
        return;
      }
      setBanner({ type: "ok", text: successMsg(data) });
      triggerRefresh();
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối máy chủ." });
    } finally {
      setSubmitting(false);
    }
  }

  const fxCustomerAccounts = useMemo(() => {
    const cust = customers.find((c) => c.id === fxCustomerId);
    if (!cust) return [];
    return accounts.filter((a) => a.status === "ACTIVE" && a.customer?.cifNo === cust.cifNo);
  }, [customers, fxCustomerId, accounts]);

  const payCustomerAccounts = useMemo(() => {
    if (!selectedDoc) return [];
    return accounts.filter(
      (a) =>
        a.status === "ACTIVE" &&
        a.customer?.cifNo === selectedDoc.customer?.cifNo &&
        a.currency === selectedDoc.currency &&
        (a.accountType === "TF_DEPOSIT" || a.accountType === "CASA"),
    );
  }, [accounts, selectedDoc]);

  const payNostroAccounts = useMemo(() => {
    if (!selectedDoc) return [];
    return accounts.filter(
      (a) => a.status === "ACTIVE" && a.accountType === "NOSTRO" && a.currency === selectedDoc.currency,
    );
  }, [accounts, selectedDoc]);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Header & Interactive Workflow Pipeline */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-[#0B1F3A]">
              {t(
                "Nhờ thu Nhập khẩu (D/P & D/A) & Spot FX (SPEC 04)",
                "Inward Documentary Collection (D/P & D/A) & Spot FX",
              )}
            </h1>
            <p className="text-xs text-slate-500">
              Fastpath: <span className="font-mono font-semibold text-[#15489F]">COL-OPS</span> •{" "}
              {t(
                "Vòng đời trọn vẹn: MT410 → Chấp nhận MT412 → Mua FX (4711) → Thanh toán MT202/MT400/MT103 → Ngoại bảng 9221/9999",
                "Full lifecycle: MT410 → D/A MT412 → Spot FX (4711) → Payment MT202/MT400/MT103 → Off-Balance 9221/9999",
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("Mở Hàng đợi KSV (QUEUE)", "Open Approval Queue")}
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

        {/* 6-step Pipeline Tabs */}
        <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              { id: "REG", code: "COL-REG", label: "1. Khai báo (MT410)", icon: FilePlus2 },
              { id: "ACC", code: "COL-ACC", label: "2. Chấp nhận D/A (MT412)", icon: FileCheck2 },
              { id: "FX", code: "TF-FX", label: "3. Mua Ngoại tệ (4711)", icon: ArrowRightLeft },
              { id: "PAY", code: "COL-PAY", label: "4. Thanh toán (MT400/202)", icon: CreditCard },
              { id: "AMDCAN", code: "COL-AMD/CAN", label: "5. Tu chỉnh / Hủy", icon: Edit3 },
              { id: "MSG", code: "TF-MSG", label: "6. Tra soát (MT499/999)", icon: MessageSquare },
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
                className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? "border-[#15489F] bg-[#15489F] text-white shadow-xs"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white"
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Icon className="h-3.5 w-3.5" />
                  <span className="font-mono text-[10px] font-bold opacity-85">{tab.code}</span>
                </div>
                <span className="mt-0.5 text-[11px] font-semibold">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Role Notice / Action Banner */}
      {!isMaker && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            {t(
              "Bạn đang ở vai trò Kiểm soát/Giám đốc. Chuyển sang vai trò Teller (L1) ở góc trên phải để khởi tạo lệnh, sau đó duyệt tại QUEUE.",
              "Switch to Teller (L1) to initiate collection transactions, then approve in QUEUE.",
            )}
          </span>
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
              {t("Duyệt ngay trên QUEUE →", "Approve in QUEUE →")}
            </button>
          )}
        </div>
      )}

      {/* Active Collection Selector Bar for post-registration tabs */}
      {activeTab !== "REG" && activeTab !== "FX" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sky-900">{t("Chọn BCT Nhờ thu đang ACTIVE:", "Active Collection:")}</span>
            <select
              value={selectedDoc?.id ?? ""}
              onChange={(e) => setSelectedDocId(e.target.value)}
              className="rounded-lg border border-sky-300 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-900"
            >
              {activeDocs.length === 0 ? (
                <option value="">-- Chưa có BCT ACTIVE (hãy khai báo & duyệt COL-REG trước) --</option>
              ) : (
                activeDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.docRef} ({d.subType}) • {d.customer.cifNo} • Dư OB: {formatMoney(d.outstandingMinor, d.currency)}
                  </option>
                ))
              )}
            </select>
          </div>
          {selectedDoc && (
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-sky-900">
              <span>
                Loại: <strong>{selectedDoc.subType}</strong>
              </span>
              <span>
                Đáo hạn: <strong>{selectedDoc.maturityDate || "—"}</strong>
              </span>
              <span>
                Tracer: <strong>{String(selectedDoc.data?.tracerDate ?? "—")}</strong>
              </span>
              <span>
                Ngoại bảng 9221: <strong>{formatMoney(selectedDoc.outstandingMinor, selectedDoc.currency)}</strong>
              </span>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1: COL-REG ==================== */}
      {activeTab === "REG" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              postJson(
                "/api/trade-finance/collection",
                {
                  collectionType: regType,
                  remittingType,
                  remittingBankBic,
                  remittingBankName,
                  remittingBankRef,
                  draweeCustomerId,
                  drawerCustomerNo,
                  drawerName,
                  drawerAddress,
                  currency: regCurrency,
                  amountDisplay: Number(regAmount),
                  maturityDate: regType === "DP" ? businessDate : regMaturityDate,
                  tenor: regTenor,
                  commodity: regCommodity,
                  invoiceNo: regInvoiceNo,
                  createMt410: regCreateMt410,
                  mt410Info72: regMt410Info72,
                  waiveCharges: regWaive,
                  amortCharges: regAmort,
                  chargeAccountId: regChargeAcctId || undefined,
                  adviseFeeDisplay: Number(regAdviseFee),
                  cableFeeDisplay: Number(regCableFee),
                },
                (d) => {
                  const tx = d.transaction as { txRef: string; tracerDate: string };
                  return `Đã lập khai báo BCT ${regType} (${tx.txRef}) vào hàng đợi KSV L2! Tracer Date: ${tx.tracerDate}.`;
                },
              );
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-slate-900">
              COL-REG — Khai báo Bộ chứng từ Nhờ thu Nhập khẩu (D/P & D/A)
            </h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">1. Collection Type *</label>
                <select
                  value={regType}
                  onChange={(e) => {
                    const v = e.target.value as CollectionType;
                    setRegType(v);
                    setRegTenor(v === "DP" ? "AT SIGHT" : "60 DAYS SIGHT");
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="DP">DP — Trả ngay (Documents against Payment)</option>
                  <option value="DA">DA — Trả chậm (Documents against Acceptance)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">2.1 Remitting Type *</label>
                <select
                  value={remittingType}
                  onChange={(e) => setRemittingType(e.target.value as RemittingType)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="A">A — SWIFT BIC (Auto)</option>
                  <option value="B">B — Tên & Chi nhánh</option>
                  <option value="C">C — Tên & Địa chỉ đầy đủ</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">2.2 Remitting BIC</label>
                <input
                  type="text"
                  disabled={remittingType !== "A"}
                  value={remittingBankBic}
                  onChange={(e) => setRemittingBankBic(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">2.3 Remitting Bank Name *</label>
                <input
                  type="text"
                  value={remittingBankName}
                  onChange={(e) => setRemittingBankName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">2.4 Remitting Bank Ref (:21:) *</label>
                <input
                  type="text"
                  value={remittingBankRef}
                  onChange={(e) => setRemittingBankRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">3.1 Drawee (Nhà nhập khẩu — CIF) *</label>
                <select
                  value={draweeCustomerId}
                  onChange={(e) => setDraweeCustomerId(e.target.value)}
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
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  4.1 Drawer Cus No <span className="text-amber-700">(Để trống theo SPEC 04!)</span>
                </label>
                <input
                  type="text"
                  value={drawerCustomerNo}
                  onChange={(e) => setDrawerCustomerNo(e.target.value)}
                  placeholder="Bỏ trống — Nhà XK không có CIF tại NH thu hộ"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">4.2 Drawer Name (Nhà xuất khẩu) *</label>
                <input
                  type="text"
                  value={drawerName}
                  onChange={(e) => setDrawerName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">4.3 Drawer Address (cho MT103 :59:) *</label>
                <input
                  type="text"
                  value={drawerAddress}
                  onChange={(e) => setDrawerAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">5. Currency</label>
                <select
                  value={regCurrency}
                  onChange={(e) => setRegCurrency(e.target.value as "USD" | "EUR" | "JPY" | "VND")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="JPY">JPY</option>
                  <option value="VND">VND</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">6. Amount *</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={regAmount}
                  onChange={(e) => setRegAmount(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">8. Maturity Date</label>
                <input
                  type="date"
                  disabled={regType === "DP"}
                  value={regType === "DP" ? businessDate : regMaturityDate}
                  onChange={(e) => setRegMaturityDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">9. Tenor</label>
                <input
                  type="text"
                  value={regTenor}
                  onChange={(e) => setRegTenor(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">12. Commodity *</label>
                <input
                  type="text"
                  value={regCommodity}
                  onChange={(e) => setRegCommodity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">19. Invoice No *</label>
                <input
                  type="text"
                  value={regInvoiceNo}
                  onChange={(e) => setRegInvoiceNo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            {/* Tab MT410 + Charges compact */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={regCreateMt410}
                    onChange={(e) => setRegCreateMt410(e.target.checked)}
                  />
                  Phát điện SWIFT MT410 (Thông báo đã nhận BCT)
                </label>
                <div className="flex items-center gap-3 text-xs">
                  <label className="flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={regWaive}
                      onChange={(e) => setRegWaive(e.target.checked)}
                    />
                    Waive (L3)
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={regAmort}
                      onChange={(e) => setRegAmort(e.target.checked)}
                    />
                    Amort (Bắt buộc NO)
                  </label>
                </div>
              </div>
              {regCreateMt410 && (
                <input
                  type="text"
                  value={regMt410Info72}
                  onChange={(e) => setRegMt410Info72(e.target.value)}
                  placeholder=":72: Sender to Receiver Information"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs"
                />
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500">IC.ADVISE ({regCurrency})</label>
                  <input
                    type="number"
                    min={0}
                    disabled={regWaive}
                    value={regAdviseFee}
                    onChange={(e) => setRegAdviseFee(Number(e.target.value))}
                    className="font-num w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500">IC.CABLE ({regCurrency})</label>
                  <input
                    type="number"
                    min={0}
                    disabled={regWaive}
                    value={regCableFee}
                    onChange={(e) => setRegCableFee(Number(e.target.value))}
                    className="font-num w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500">TK thu phí (CASA)</label>
                  <select
                    disabled={regWaive}
                    value={regChargeAcctId}
                    onChange={(e) => setRegChargeAcctId(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] disabled:bg-slate-100"
                  >
                    {draweeAccounts.length === 0 ? (
                      <option value="">(Không có CASA {regCurrency})</option>
                    ) : (
                      draweeAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.accountNo} ({formatMoney(a.availableBalanceMinor, a.currency, false)})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </div>

            {regPreview.val.violations.length > 0 && (
              <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                {regPreview.val.violations.map((v, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      <strong>[{v.code}]</strong> {v.messageVi}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="submit"
              disabled={!isMaker || submitting || !regPreview.val.valid}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#15489F] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "Đang gửi KSV..." : `Trình KSV duyệt Khai báo BCT ${regType} (COL-REG)`}
            </button>
          </form>

          {/* Right Live Preview: GL + MT410 */}
          <div className="space-y-3 lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h3 className="text-xs font-bold text-slate-900">
                Live GL Preview (Ngoại bảng 9221/9999 & Phí IC.ADVISE + VAT 10%)
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Tracer Date tự động (+30 ngày): <strong className="font-mono text-sky-700">{regPreview.val.derived.tracerDate}</strong>
              </p>
              <div className="mt-2 space-y-1.5 text-[11px]">
                {regPreview.gl.map((g, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center justify-between rounded px-2.5 py-1.5 ${
                      g.ledgerType === "OFF_BALANCE" ? "bg-indigo-50 text-indigo-900" : "bg-slate-50 text-slate-800"
                    }`}
                  >
                    <div>
                      <span className="font-mono font-bold">
                        {g.side === "DEBIT" ? "DR" : "CR"} {g.glCode}
                      </span>
                      <span className="ml-1.5 text-[10px] opacity-75">[{g.ledgerType}]</span>
                    </div>
                    <span className="font-num font-bold">{formatMoney(g.amountMinor, g.currency)}</span>
                  </div>
                ))}
              </div>
            </div>

            {regPreview.mt410 && (
              <div className="rounded-xl border border-slate-800 bg-[#0B1F3A] p-4 text-slate-100 shadow-xs">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-sky-300">SWIFT FIN MT410 PREVIEW</span>
                  <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">ACK RECEIPT</span>
                </div>
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-300">
                  {regPreview.mt410.rawText}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: COL-ACC (D/A ACCEPTANCE) ==================== */}
      {activeTab === "ACC" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!selectedDoc) return;
              postJson(
                "/api/trade-finance/collection/lifecycle",
                {
                  operation: "ACCEPT",
                  colDocId: selectedDoc.id,
                  maturityDate: accMaturityDate,
                  remarks: accRemarks,
                  createMt412: accCreateMt412,
                  mt412Info72: accInfo72,
                  waiveCharges: accWaive,
                  amortCharges: false,
                  acceptFeeDisplay: Number(accFee),
                  cableFeeDisplay: Number(accCable),
                },
                (d) => `Đã trình KSV duyệt Chấp nhận D/A ${(d.transaction as { txRef: string }).txRef} (MT412)!`,
              );
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-slate-900">COL-ACC — Chấp nhận Thanh toán Hối phiếu D/A (MT412)</h2>
            {selectedDoc && selectedDoc.docCategory !== "COLLECTION_DA" && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                Hồ sơ đang chọn ({selectedDoc.docRef}) là <strong>DP (Trả ngay)</strong>. Nghiệp vụ Chấp nhận (MT412) chỉ áp dụng cho <strong>DA (Trả chậm)</strong>!
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Maturity Date (Ngày đáo hạn D/A) *</label>
                <input
                  type="date"
                  value={accMaturityDate}
                  onChange={(e) => setAccMaturityDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Remarks</label>
                <input
                  type="text"
                  value={accRemarks}
                  onChange={(e) => setAccRemarks(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">IC.ACCEPT</label>
                <input
                  type="number"
                  min={0}
                  disabled={accWaive}
                  value={accFee}
                  onChange={(e) => setAccFee(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">IC.CABLE</label>
                <input
                  type="number"
                  min={0}
                  disabled={accWaive}
                  value={accCable}
                  onChange={(e) => setAccCable(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <input type="checkbox" checked={accWaive} onChange={(e) => setAccWaive(e.target.checked)} />
                  Waive (L3)
                </label>
              </div>
            </div>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <input type="checkbox" checked={accCreateMt412} onChange={(e) => setAccCreateMt412(e.target.checked)} />
                Phát điện SWIFT MT412 (Thông báo Chấp nhận & Ngày đáo hạn)
              </label>
              {accCreateMt412 && (
                <input
                  type="text"
                  value={accInfo72}
                  onChange={(e) => setAccInfo72(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              )}
            </div>
            <button
              type="submit"
              disabled={!isMaker || submitting || !selectedDoc || selectedDoc.docCategory !== "COLLECTION_DA"}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              Trình KSV duyệt Chấp nhận D/A & Ghi nhận Đáo hạn EOD
            </button>
          </form>

          <div className="lg:col-span-5">
            {accMt412Preview && (
              <div className="rounded-xl border border-slate-800 bg-[#0B1F3A] p-4 text-slate-100">
                <div className="mb-1.5 font-mono text-xs font-bold text-sky-300">SWIFT FIN MT412 PREVIEW</div>
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-300">
                  {accMt412Preview.rawText}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: TF-FX (SPOT FX) ==================== */}
      {activeTab === "FX" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              postJson(
                "/api/trade-finance/fx",
                {
                  tfDocId: selectedDoc?.id ?? "",
                  tfRef: selectedDoc?.docRef ?? "",
                  customerId: fxCustomerId,
                  buyCurrency: "VND",
                  sellCurrency: fxSellCurrency,
                  sellAmountDisplay: Number(fxSellAmount),
                  rateVndPerUnit: Number(fxRate),
                  debitVndAccountId: fxDebitVndId,
                  creditFcyAccountId: fxCreditFcyId,
                  narrative: fxNarrative,
                },
                (d) => {
                  const tx = d.transaction as { txRef: string; buyAmountVndMinor: string };
                  return `Đã lập giao dịch Spot FX (${tx.txRef}) quy đổi ${formatMoney(tx.buyAmountVndMinor, "VND")} vào hàng đợi KSV!`;
                },
              );
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-slate-900">
              TF-FX — Ngân hàng Bán Ngoại tệ Giao ngay cho Thanh toán TF (SPEC 04 §2.5.1)
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Khách hàng (Counterparty) *</label>
                <select
                  value={fxCustomerId}
                  onChange={(e) => setFxCustomerId(e.target.value)}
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
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Liên kết BCT (Tùy chọn)</label>
                <select
                  value={selectedDoc?.id ?? ""}
                  onChange={(e) => setSelectedDocId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="">-- Không gắn BCT --</option>
                  {activeDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.docRef} ({d.subType} {formatMoney(d.outstandingMinor, d.currency)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Sell Currency (NH bán)</label>
                <select
                  value={fxSellCurrency}
                  onChange={(e) => setFxSellCurrency(e.target.value as "USD" | "EUR" | "JPY")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="JPY">JPY</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Sell Amount ({fxSellCurrency}) *</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={fxSellAmount}
                  onChange={(e) => setFxSellAmount(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Tỷ giá bán (VND / 1 {fxSellCurrency}) *</label>
                <input
                  type="number"
                  min={1}
                  value={fxRate}
                  onChange={(e) => setFxRate(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-sky-800"
                />
              </div>
            </div>

            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              Buy Amount (VND trích từ KH):{" "}
              <strong className="font-num text-sm">
                {fxPreview.calc.valid ? formatMoney(fxPreview.calc.buyAmountVndMinor, "VND") : "—"}
              </strong>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">TK Trích nợ (CASA VND) *</label>
                <select
                  value={fxDebitVndId}
                  onChange={(e) => setFxDebitVndId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {fxCustomerAccounts
                    .filter((a) => a.accountType === "CASA" && a.currency === "VND")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountNo} ({formatMoney(a.availableBalanceMinor, "VND", false)})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  TK Ghi có ({fxSellCurrency} — CASA / TF_DEPOSIT) *
                </label>
                <select
                  value={fxCreditFcyId}
                  onChange={(e) => setFxCreditFcyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {fxCustomerAccounts
                    .filter((a) => (a.accountType === "CASA" || a.accountType === "TF_DEPOSIT") && a.currency === fxSellCurrency)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountNo} [{a.accountType}] ({formatMoney(a.availableBalanceMinor, a.currency, false)})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <input
              type="text"
              value={fxNarrative}
              onChange={(e) => setFxNarrative(e.target.value)}
              placeholder={`Diễn giải mẫu: NH BAN ${fxSellCurrency}${fxSellAmount}*${fxRate} THANH TOAN ${selectedDoc?.docRef ?? "TF"}`}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />

            <button
              type="submit"
              disabled={!isMaker || submitting || !fxDebitVndId || !fxCreditFcyId}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Trình KSV duyệt Bán Ngoại tệ Spot FX (GL 4711)
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5">
            <h3 className="text-xs font-bold text-slate-900">Live GL Preview — Vị thế Ngoại tệ 4711 (Cân đối 2 đồng tiền)</h3>
            <div className="mt-2 space-y-1.5 text-[11px]">
              {fxPreview.gl.map((g, idx) => (
                <div key={idx} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                  <div>
                    <span className="font-mono font-bold text-slate-900">
                      {g.side === "DEBIT" ? "DR" : "CR"} {g.glCode}
                    </span>
                    <span className="ml-1.5 text-[10px] text-slate-500">{g.accountLabel}</span>
                  </div>
                  <span className="font-num font-bold text-slate-900">{formatMoney(g.amountMinor, g.currency)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: COL-PAY ==================== */}
      {activeTab === "PAY" && selectedDoc && payPreview && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              postJson(
                "/api/trade-finance/collection/lifecycle",
                {
                  operation: "PAY",
                  colDocId: selectedDoc.id,
                  drawingAmountDisplay: Number(payDrawingAmt),
                  debitAccountId: payDebitAcctId,
                  nostroAccountId: payNostroAcctId,
                  beneficiaryBankBic: payBenBankBic,
                  accountWithBankBic: payBenBankBic,
                  paymentRemarks: payRemarks,
                  createMt400: payCreateMt400,
                  createMt103: payCreateMt103,
                  beneficiaryAccount59: payBenAcct59,
                  waiveCharges: payWaive,
                  amortCharges: false,
                  partyBPaymentFeeDisplay: Number(payPartyBFee),
                  partyBCableFeeDisplay: Number(payPartyBCable),
                  partyAFeeDisplay: Number(payPartyAFee),
                },
                (d) =>
                  `Đã trình KSV duyệt Thanh toán BCT ${(d.transaction as { txRef: string }).txRef} (MT202${payCreateMt400 ? "+MT400" : ""}${payCreateMt103 ? "+MT103" : ""})!`,
              );
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-slate-900">
              COL-PAY — Thanh toán BCT Nhờ thu ({selectedDoc.docRef} — {selectedDoc.subType})
            </h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Drawing Amount ({selectedDoc.currency}) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={payDrawingAmt}
                  onChange={(e) => setPayDrawingAmt(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">:58A: Beneficiary Bank BIC *</label>
                <input
                  type="text"
                  value={payBenBankBic}
                  onChange={(e) => setPayBenBankBic(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  6. DR from Account (TK Ký quỹ TF / CASA) *
                </label>
                <select
                  value={payDebitAcctId}
                  onChange={(e) => setPayDebitAcctId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {payCustomerAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNo} [{a.accountType}] ({formatMoney(a.availableBalanceMinor, a.currency, false)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">8. Nostro Account *</label>
                <select
                  value={payNostroAcctId}
                  onChange={(e) => setPayNostroAcctId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  {payNostroAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNo} ({a.bicCode}) — {formatMoney(a.availableBalanceMinor, a.currency, false)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.PAYMENT (Bên B)</label>
                <input
                  type="number"
                  min={0}
                  disabled={payWaive}
                  value={payPartyBFee}
                  onChange={(e) => setPayPartyBFee(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.CABLE (Bên B)</label>
                <input
                  type="number"
                  min={0}
                  disabled={payWaive}
                  value={payPartyBCable}
                  onChange={(e) => setPayPartyBCable(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">Phí Bên A (CASA)</label>
                <input
                  type="number"
                  min={0}
                  disabled={payWaive}
                  value={payPartyAFee}
                  onChange={(e) => setPayPartyAFee(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-1.5 text-xs font-semibold">
                  <input type="checkbox" checked={payWaive} onChange={(e) => setPayWaive(e.target.checked)} />
                  Waive (L3)
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <label className="flex items-center gap-1.5 font-semibold">
                <input type="checkbox" checked={payCreateMt400} onChange={(e) => setPayCreateMt400(e.target.checked)} />
                Create MT400 (Thông báo TT)
              </label>
              <label className="flex items-center gap-1.5 font-semibold">
                <input type="checkbox" checked={payCreateMt103} onChange={(e) => setPayCreateMt103(e.target.checked)} />
                Create MT103 (Trả thẳng TK thụ hưởng)
              </label>
              {payCreateMt103 && (
                <input
                  type="text"
                  value={payBenAcct59}
                  onChange={(e) => setPayBenAcct59(e.target.value)}
                  placeholder="/Số TK thụ hưởng :59:"
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                />
              )}
            </div>

            {/* Golden Formula Verification Strip */}
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900">
              <div>
                <div className="text-[10px] opacity-75">MT400 :32A: (Collected)</div>
                <div className="font-num font-bold">
                  {formatMoney(payPreview.calc.derived.drawingAmountMinor, selectedDoc.currency)}
                </div>
              </div>
              <div>
                <div className="text-[10px] opacity-75">Phí Bên B + VAT 10%</div>
                <div className="font-num font-bold text-amber-800">
                  -{formatMoney(payPreview.calc.derived.partyBTotalMinor, selectedDoc.currency)}
                </div>
              </div>
              <div>
                <div className="text-[10px] opacity-75">MT400 :33A: = MT202 :32A:</div>
                <div className="font-num font-bold text-emerald-800">
                  {formatMoney(payPreview.calc.derived.proceedsRemitted33AMinor, selectedDoc.currency)}
                </div>
              </div>
            </div>

            {payPreview.calc.violations.length > 0 && (
              <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                {payPreview.calc.violations.map((v, i) => (
                  <div key={i}>
                    <strong>[{v.code}]</strong> {v.messageVi}
                  </div>
                ))}
              </div>
            )}

            <input
              type="text"
              value={payRemarks}
              onChange={(e) => setPayRemarks(e.target.value)}
              placeholder={`Diễn giải: THANH TOAN ${selectedDoc.subType} ${selectedDoc.docRef}`}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />

            <button
              type="submit"
              disabled={!isMaker || submitting || !payPreview.calc.valid}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Trình KSV duyệt Thanh toán BCT (MT202 + MT400 + Xuất 9221)
            </button>
          </form>

          <div className="space-y-3 lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h3 className="text-xs font-bold text-slate-900">Live GL Preview (Nội bảng + Xuất ngoại bảng 9221)</h3>
              <div className="mt-2 space-y-1 text-[11px]">
                {payPreview.gl.map((g, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center justify-between rounded px-2 py-1 ${
                      g.ledgerType === "OFF_BALANCE" ? "bg-indigo-50 text-indigo-900" : "bg-slate-50"
                    }`}
                  >
                    <span className="font-mono font-bold">
                      {g.side === "DEBIT" ? "DR" : "CR"} {g.glCode}
                    </span>
                    <span className="font-num font-bold">{formatMoney(g.amountMinor, g.currency)}</span>
                  </div>
                ))}
              </div>
            </div>
            {payPreview.mt400 && (
              <div className="rounded-xl border border-slate-800 bg-[#0B1F3A] p-3.5 text-slate-100">
                <div className="mb-1 font-mono text-[11px] font-bold text-sky-300">SWIFT MT400 (ADVICE OF PAYMENT)</div>
                <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed text-emerald-300">
                  {payPreview.mt400.rawText}
                </pre>
              </div>
            )}
            <div className="rounded-xl border border-slate-800 bg-[#0B1F3A] p-3.5 text-slate-100">
              <div className="mb-1 font-mono text-[11px] font-bold text-sky-300">SWIFT MT202 (INTERBANK COVER)</div>
              <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed text-amber-200">
                {payPreview.mt202.rawText}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: COL-AMD / COL-CAN ==================== */}
      {activeTab === "AMDCAN" && selectedDoc && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAmdSubMode("AMEND")}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                amdSubMode === "AMEND" ? "bg-[#0E326F] text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              COL-AMD — Tu chỉnh BCT (.1, .2)
            </button>
            <button
              type="button"
              onClick={() => setAmdSubMode("CANCEL")}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                amdSubMode === "CANCEL" ? "bg-[#C5050C] text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              COL-CAN — Hủy BCT & Xuất sạch Ngoại bảng 9221
            </button>
          </div>

          {amdSubMode === "AMEND" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postJson(
                  "/api/trade-finance/collection/lifecycle",
                  {
                    operation: "AMEND",
                    colDocId: selectedDoc.id,
                    collectionType: amdTypeAttempt,
                    newAmountDisplay: Number(amdNewAmt),
                    newMaturityDate: amdNewMaturity,
                    drawerAddress: amdDrawerAddress,
                    waiveCharges: amdWaive,
                    amortCharges: false,
                    amendFeeDisplay: Number(amdFee),
                    cableFeeDisplay: Number(amdCable),
                  },
                  (d) => `Đã trình KSV duyệt Tu chỉnh BCT ${(d.transaction as { txRef: string }).txRef}!`,
                );
              }}
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Loại nhờ thu <span className="text-red-600">(Cấm đổi DP ↔ DA)</span>
                </label>
                <select
                  value={amdTypeAttempt}
                  onChange={(e) => setAmdTypeAttempt(e.target.value as CollectionType)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="DP">DP</option>
                  <option value="DA">DA</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Trị giá BCT mới ({selectedDoc.currency}) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={amdNewAmt}
                  onChange={(e) => setAmdNewAmt(Number(e.target.value))}
                  className="font-num w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Ngày đáo hạn mới</label>
                <input
                  type="date"
                  value={amdNewMaturity}
                  onChange={(e) => setAmdNewMaturity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Địa chỉ Bên đòi tiền (Drawer Address — cập nhật nếu cần phát MT103)
                </label>
                <input
                  type="text"
                  value={amdDrawerAddress}
                  onChange={(e) => setAmdDrawerAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.AMEND</label>
                <input
                  type="number"
                  min={0}
                  disabled={amdWaive}
                  value={amdFee}
                  onChange={(e) => setAmdFee(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.CABLE</label>
                <input
                  type="number"
                  min={0}
                  disabled={amdWaive}
                  value={amdCable}
                  onChange={(e) => setAmdCable(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-1.5 text-xs font-semibold">
                  <input type="checkbox" checked={amdWaive} onChange={(e) => setAmdWaive(e.target.checked)} />
                  Waive (L3)
                </label>
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={!isMaker || submitting}
                  className="rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
                >
                  Trình KSV duyệt Tu chỉnh BCT (COL-AMD)
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postJson(
                  "/api/trade-finance/collection/lifecycle",
                  {
                    operation: "CANCEL",
                    colDocId: selectedDoc.id,
                    cancelRemark: canRemark,
                    waiveCharges: amdWaive,
                    amortCharges: false,
                    cancelFeeDisplay: Number(canFee),
                    cableFeeDisplay: Number(canCable),
                  },
                  (d) => `Đã trình KSV duyệt Hủy BCT ${(d.transaction as { txRef: string }).txRef} & xuất ngoại bảng 9221!`,
                );
              }}
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Lý do hủy BCT *</label>
                <input
                  type="text"
                  value={canRemark}
                  onChange={(e) => setCanRemark(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.CANCEL</label>
                <input
                  type="number"
                  min={0}
                  disabled={amdWaive}
                  value={canFee}
                  onChange={(e) => setCanFee(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">IC.CABLE</label>
                <input
                  type="number"
                  min={0}
                  disabled={amdWaive}
                  value={canCable}
                  onChange={(e) => setCanCable(Number(e.target.value))}
                  className="font-num w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-1.5 text-xs font-semibold">
                  <input type="checkbox" checked={amdWaive} onChange={(e) => setAmdWaive(e.target.checked)} />
                  Waive (L3)
                </label>
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={!isMaker || submitting}
                  className="flex items-center gap-1.5 rounded-lg bg-[#C5050C] px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Trình KSV duyệt Hủy BCT & Xuất ngoại bảng ({formatMoney(selectedDoc.outstandingMinor, selectedDoc.currency)})
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ==================== TAB 6: MT499 / MT999 ==================== */}
      {activeTab === "MSG" && selectedDoc && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              postJson(
                "/api/trade-finance/collection/lifecycle",
                {
                  operation: "MESSAGE",
                  colDocId: selectedDoc.id,
                  mtType: msgMtType,
                  receiverBic: msgReceiverBic,
                  narrative79: msgNarrative79,
                  waiveCharges: msgWaive,
                  cableFeeDisplay: Number(msgCableFee),
                },
                (d) => `Đã trình KSV duyệt điện tra soát ${msgMtType} (${(d.transaction as { txRef: string }).txRef})!`,
              );
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-slate-900">TF-MSG — Điện tra soát Nhờ thu (MT499 / MT999)</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Loại điện</label>
                <select
                  value={msgMtType}
                  onChange={(e) => setMsgMtType(e.target.value as "MT499" | "MT999")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="MT499">MT499 — Free Format Collection Message</option>
                  <option value="MT999">MT999 — General Free Format Message</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Receiver SWIFT BIC *</label>
                <input
                  type="text"
                  value={msgReceiverBic}
                  onChange={(e) => setMsgReceiverBic(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">:79: Narrative *</label>
              <textarea
                rows={4}
                value={msgNarrative79}
                onChange={(e) => setMsgNarrative79(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="flex items-center gap-4">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500">Điện phí ({selectedDoc.currency})</label>
                <input
                  type="number"
                  min={0}
                  disabled={msgWaive}
                  value={msgCableFee}
                  onChange={(e) => setMsgCableFee(Number(e.target.value))}
                  className="font-num rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <label className="mt-3 flex items-center gap-1.5 text-xs font-semibold">
                <input type="checkbox" checked={msgWaive} onChange={(e) => setMsgWaive(e.target.checked)} />
                Waive (L3)
              </label>
            </div>
            <button
              type="submit"
              disabled={!isMaker || submitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E326F] px-4 py-2 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Trình KSV duyệt Điện tra soát {msgMtType}
            </button>
          </form>
          <div className="lg:col-span-5">
            {msgPreview && (
              <div className="rounded-xl border border-slate-800 bg-[#0B1F3A] p-4 text-slate-100">
                <div className="mb-1.5 font-mono text-xs font-bold text-sky-300">SWIFT FIN {msgMtType} PREVIEW</div>
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-300">
                  {msgPreview.rawText}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== LIVE COLLECTION REGISTRY TABLE ==================== */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <h3 className="text-xs font-bold text-slate-900">
            Sổ theo dõi BCT Nhờ thu Nhập khẩu ({docs.length} hồ sơ trong DB)
          </h3>
          <span className="font-mono text-[11px] text-slate-500">Ngoại bảng 9221 / 9999</span>
        </div>
        <table className="w-full text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
            <tr>
              <th className="px-3 py-2">Số tham chiếu</th>
              <th className="px-3 py-2">Loại</th>
              <th className="px-3 py-2">Drawee (Nhà NK)</th>
              <th className="px-3 py-2 text-right">Trị giá gốc</th>
              <th className="px-3 py-2 text-right">Dư Ngoại bảng 9221</th>
              <th className="px-3 py-2">Đáo hạn / Tracer</th>
              <th className="px-3 py-2">Trạng thái</th>
              <th className="px-3 py-2 text-right">Thao tác nhanh</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {docs.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                  Chưa có BCT Nhờ thu nào được duyệt. Hãy khai báo ở tab COL-REG và duyệt trên QUEUE.
                </td>
              </tr>
            ) : (
              docs.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono font-bold text-[#0B1F3A]">
                    {d.docRef}
                    {d.amendmentNo > 0 && (
                      <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] text-sky-800">.{d.amendmentNo}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                      {d.subType}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">{d.customer.fullName}</div>
                    <div className="font-mono text-[10px] text-slate-400">CIF {d.customer.cifNo}</div>
                  </td>
                  <td className="font-num px-3 py-2 text-right font-semibold">
                    {formatMoney(d.amountMinor, d.currency)}
                  </td>
                  <td className="font-num px-3 py-2 text-right font-bold text-indigo-700">
                    {formatMoney(d.outstandingMinor, d.currency)}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                    <div>Mat: {d.maturityDate || "—"}</div>
                    <div className="text-[10px] text-slate-400">Trc: {String(d.data?.tracerDate ?? "—")}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        d.status === "ACTIVE"
                          ? "bg-emerald-100 text-emerald-800"
                          : d.status === "FULLY_SETTLED"
                            ? "bg-sky-100 text-sky-800"
                            : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {d.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {d.status === "ACTIVE" && (
                      <div className="flex justify-end gap-1">
                        {d.subType === "DA" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDocId(d.id);
                              setActiveTab("ACC");
                            }}
                            className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 hover:bg-amber-200"
                          >
                            MT412
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDocId(d.id);
                            setActiveTab("FX");
                          }}
                          className="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900 hover:bg-sky-200"
                        >
                          FX
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDocId(d.id);
                            setActiveTab("PAY");
                          }}
                          className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 hover:bg-emerald-200"
                        >
                          Thanh toán
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
