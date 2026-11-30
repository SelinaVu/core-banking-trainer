"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Code2,
  FileCheck2,
  FileText,
  Lock,
  Send,
  Workflow,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { BankingField } from "@/components/ui/BankingField";
import {
  addDaysIso,
  computeLcSettlementAmounts,
  computeSupplementalProvisionMinor,
  validateLcAmendUcp600,
  validateLcDocumentUcp600,
} from "@/engines/rules/ucp600-engine";
import {
  generateMt202,
  generateMt707,
  generateMt734,
  generateMt756,
} from "@/engines/swift/mt700-generator";
import {
  buildLcAmendEntries,
  buildLcOffBalanceReleaseEntries,
  buildLcSettlementEntries,
  buildTfProvisionEntries,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { formatMoney, fromMinorUnits, toMinorUnits } from "@/lib/money";

interface ActiveLcDoc {
  id: string;
  docRef: string;
  subType: string;
  currency: string;
  amountMinor: string;
  outstandingMinor: string;
  provPercent: number;
  issuingDate: string;
  expiryDate: string | null;
  contingentExpiryDate: string | null;
  status: string;
  data: Record<string, unknown>;
  customer: { cifNo: string; fullName: string };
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

type OpTab = "PROVISION" | "DOCUMENT" | "SETTLE" | "AMEND" | "CANCEL";

export function ImportLcLifecyclePanel() {
  const { session, t, businessDate, openTab, refreshTick, triggerRefresh } = useWorkstation();

  const [docs, setDocs] = useState<ActiveLcDoc[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedDocId, setSelectedDocId] = useState("");
  const [opTab, setOpTab] = useState<OpTab>("PROVISION");
  const [rightTab, setRightTab] = useState<"GL" | "SWIFT">("GL");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // 1. TF-PRV (Supplemental Provision)
  const [prvDrawingInput, setPrvDrawingInput] = useState("20000");
  const [prvAmountInput, setPrvAmountInput] = useState("18000");
  const [prvCasaId, setPrvCasaId] = useState("");
  const [prvTfId, setPrvTfId] = useState("");
  const [prvNarrative, setPrvNarrative] = useState("KY QUY BO SUNG THANH TOAN BCT #1");

  // 2. LC-DOC (Register Compliant / Discrepant MT734)
  const [docPresentorBic, setDocPresentorBic] = useState("BKCHCNBJ45A");
  const [docPresentorRef, setDocPresentorRef] = useState("EXP-2026-001");
  const [docAmountInput, setDocAmountInput] = useState("20000");
  const [docShipDate, setDocShipDate] = useState(businessDate);
  const [docRecvDate, setDocRecvDate] = useState(() => addDaysIso(businessDate, 5));
  const [docDisposal, setDocDisposal] = useState<"HOLD" | "RETURN" | "PREVINST" | "NOTIFY">("HOLD");
  const [docDiscrepancyFee, setDocDiscrepancyFee] = useState("50");
  const [docManualDisc, setDocManualDisc] = useState("");

  // 3. LC-SET (Sight Payment / Mature Acceptance -> MT202 + MT756)
  const [setDrawType, setSetDrawType] = useState<"SP" | "MA">("SP");
  const [setDrawingInput, setSetDrawingInput] = useState("20000");
  const [setTfId, setSetTfId] = useState("");
  const [setNostroId, setSetNostroId] = useState("");
  const [setBenBankBic, setSetBenBankBic] = useState("BKCHCNBJ45A");
  const [setPresentorBic, setSetPresentorBic] = useState("BKCHCNBJ45A");
  const [setPresentorRef, setSetPresentorRef] = useState("EXP-2026-001");
  const [setFullyUtilised, setSetFullyUtilised] = useState(false);
  const [setWaive, setSetWaive] = useState(false);
  const [setPartyBFee, setSetPartyBFee] = useState("50");
  const [setPartyAFee, setSetPartyAFee] = useState("0");

  // 4. LC-AMD (MT707)
  const [amdNewAmount, setAmdNewAmount] = useState("150000");
  const [amdNewShipDate, setAmdNewShipDate] = useState(() => addDaysIso(businessDate, 75));
  const [amdNewExpiryDate, setAmdNewExpiryDate] = useState(() => addDaysIso(businessDate, 105));
  const [amdNarrative, setAmdNarrative] = useState("INCREASE L/C AMOUNT AND EXTEND SHIPMENT/EXPIRY BY 15 DAYS");
  const [amdFee, setAmdFee] = useState("50");
  const [amdCable, setAmdCable] = useState("20");
  const [amdAmort, setAmdAmort] = useState(true);
  const [amdWaive, setAmdWaive] = useState(false);

  // 5. LC-CAN
  const [canRemark, setCanRemark] = useState("HUY L/C THEO DE NGHI KHACH HANG & XAC NHAN BEN THU HUONG");
  const [canFee, setCanFee] = useState("30");
  const [canCable, setCanCable] = useState("15");
  const [canWaive, setCanWaive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/trade-finance/lc", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/accounts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([lcData, accData]) => {
        if (cancelled) return;
        if (Array.isArray(lcData?.docs)) {
          const active = (lcData.docs as ActiveLcDoc[]).filter((d) => d.status === "ACTIVE");
          setDocs(active);
          if (active.length > 0 && !active.some((d) => d.id === selectedDocId)) {
            setSelectedDocId(active[0].id);
          }
        }
        if (Array.isArray(accData?.accounts)) {
          setAccounts(accData.accounts as AccountOption[]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const activeDoc = docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null;
  const currency = activeDoc?.currency ?? "USD";

  // Sync defaults when active L/C changes
  useEffect(() => {
    if (!activeDoc) return;
    const origAmt = fromMinorUnits(activeDoc.amountMinor, activeDoc.currency);
    setAmdNewAmount(String(origAmt + 20000));
    if (activeDoc.expiryDate) {
      setAmdNewExpiryDate(addDaysIso(activeDoc.expiryDate, 15));
    }
    if (typeof activeDoc.data.latestShipmentDate === "string") {
      setAmdNewShipDate(addDaysIso(activeDoc.data.latestShipmentDate, 15));
    }
    if (typeof activeDoc.data.advisingBankBic === "string") {
      setDocPresentorBic(activeDoc.data.advisingBankBic);
      setSetBenBankBic(activeDoc.data.advisingBankBic);
      setSetPresentorBic(activeDoc.data.advisingBankBic);
    }
  }, [activeDoc?.id]);

  // Recalculate supplemental provision formula whenever prvDrawingInput or activeDoc changes
  const supCalc = useMemo(() => {
    const drawMinor = toMinorUnits(Math.max(0, Number(prvDrawingInput) || 0), currency);
    return computeSupplementalProvisionMinor(drawMinor, activeDoc?.provPercent ?? 10);
  }, [prvDrawingInput, currency, activeDoc?.provPercent]);

  useEffect(() => {
    setPrvAmountInput(String(fromMinorUnits(supCalc.supplementalProvisionMinor, currency)));
  }, [supCalc.supplementalProvisionMinor, currency]);

  const casaAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.accountType === "CASA" &&
          a.currency === currency &&
          (!activeDoc || a.customer?.cifNo === activeDoc.customer.cifNo),
      ),
    [accounts, currency, activeDoc],
  );
  const tfAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.accountType === "TF_DEPOSIT" &&
          a.currency === currency &&
          (!activeDoc || a.customer?.cifNo === activeDoc.customer.cifNo),
      ),
    [accounts, currency, activeDoc],
  );
  const nostroAccounts = useMemo(
    () => accounts.filter((a) => a.accountType === "NOSTRO" && a.currency === currency),
    [accounts, currency],
  );

  useEffect(() => {
    if (casaAccounts.length > 0 && !casaAccounts.some((a) => a.id === prvCasaId)) {
      setPrvCasaId(casaAccounts[0].id);
    }
    if (tfAccounts.length > 0 && !tfAccounts.some((a) => a.id === prvTfId)) {
      setPrvTfId(tfAccounts[0].id);
      setSetTfId(tfAccounts[0].id);
    }
    if (nostroAccounts.length > 0 && !nostroAccounts.some((a) => a.id === setNostroId)) {
      setSetNostroId(nostroAccounts[0].id);
    }
  }, [casaAccounts, tfAccounts, nostroAccounts]);

  // Live UCP 600 Document Examination preview
  const docCheck = useMemo(() => {
    if (!activeDoc) return null;
    const presentations = (activeDoc.data.presentations as unknown[] | undefined) ?? [];
    return validateLcDocumentUcp600({
      lcAmountMinor: BigInt(activeDoc.amountMinor),
      lcRemainingOffBalanceMinor: BigInt(activeDoc.outstandingMinor),
      tolerancePlusPct: Number(activeDoc.data.tolerancePlusPct ?? 0),
      latestShipmentDate: String(activeDoc.data.latestShipmentDate ?? activeDoc.expiryDate ?? businessDate),
      expiryDate: String(activeDoc.expiryDate ?? businessDate),
      presentationDays: Number(activeDoc.data.presentationDays ?? 21),
      partialShipments:
        activeDoc.data.partialShipments === "NOT ALLOWED" ? "NOT ALLOWED" : "ALLOWED",
      existingDrawingsCount: presentations.length,
      documentAmountMinor: toMinorUnits(Math.max(0, Number(docAmountInput) || 0), currency),
      shipmentDate: docShipDate,
      docsReceivedDate: docRecvDate,
    });
  }, [activeDoc, docAmountInput, currency, docShipDate, docRecvDate, businessDate]);

  // Live Settlement calculation
  const setCalc = useMemo(() => {
    if (!activeDoc) return null;
    return computeLcSettlementAmounts({
      drawingAmountMinor: toMinorUnits(Math.max(0, Number(setDrawingInput) || 0), currency),
      partyBFeeMinor: toMinorUnits(Math.max(0, Number(setPartyBFee) || 0), currency),
      partyAFeeMinor: toMinorUnits(Math.max(0, Number(setPartyAFee) || 0), currency),
      waiveCharges: setWaive,
      remainingOffBalanceMinor: BigInt(activeDoc.outstandingMinor),
      fullyUtilised: setFullyUtilised,
    });
  }, [activeDoc, setDrawingInput, setPartyBFee, setPartyAFee, setWaive, setFullyUtilised, currency]);

  // Live Amend calculation
  const amdCheck = useMemo(() => {
    if (!activeDoc) return null;
    return validateLcAmendUcp600({
      oldOffBalanceMinor: BigInt(activeDoc.outstandingMinor),
      newAmountMinor: toMinorUnits(Math.max(0, Number(amdNewAmount) || 0), currency),
      tolerancePlusPct: Number(activeDoc.data.tolerancePlusPct ?? 0),
      newLatestShipmentDate: amdNewShipDate,
      newExpiryDate: amdNewExpiryDate,
      amendFeeMinor: toMinorUnits(Math.max(0, Number(amdFee) || 0), currency),
      waiveCharges: amdWaive,
      amortCharges: amdAmort,
    });
  }, [activeDoc, amdNewAmount, currency, amdNewShipDate, amdNewExpiryDate, amdFee, amdWaive, amdAmort]);

  // Live GL Entries Preview per active tab
  const liveGl = useMemo(() => {
    if (!activeDoc) return [];
    const casaObj = casaAccounts.find((a) => a.id === prvCasaId) ?? casaAccounts[0];
    const tfObj = tfAccounts.find((a) => a.id === (opTab === "SETTLE" ? setTfId : prvTfId)) ?? tfAccounts[0];
    const nostroObj = nostroAccounts.find((a) => a.id === setNostroId) ?? nostroAccounts[0];

    if (opTab === "PROVISION" && casaObj && tfObj) {
      const amt = toMinorUnits(Math.max(0, Number(prvAmountInput) || 0), currency);
      if (amt <= 0n) return [];
      return buildTfProvisionEntries({
        txRef: "FT-PREVIEW",
        lcRef: activeDoc.docRef,
        currency,
        amountMinor: amt,
        debitCasaAccountId: casaObj.id,
        debitCasaAccountLabel: `${casaObj.accountNo} - ${casaObj.accountTitle}`,
        tfDepositAccountId: tfObj.id,
        tfDepositAccountLabel: `${tfObj.accountNo} - ${tfObj.accountTitle}`,
        valueDate: businessDate,
        narrative: prvNarrative,
      });
    }
    if (opTab === "SETTLE" && setCalc && tfObj && nostroObj && setCalc.drawingAmountMinor > 0n) {
      return buildLcSettlementEntries({
        settlementRef: `${activeDoc.docRef}-S01`,
        lcRef: activeDoc.docRef,
        currency,
        drawingAmountMinor: setCalc.drawingAmountMinor,
        amountCreditedMinor: setCalc.amountCreditedMinor,
        partyBFeeMinor: setCalc.partyBFeeMinor,
        partyBVatMinor: setCalc.partyBVatMinor,
        partyAFeeMinor: setCalc.partyAFeeMinor,
        partyAVatMinor: setCalc.partyAVatMinor,
        offBalanceReleaseMinor: setCalc.offBalanceReleaseMinor,
        tfDepositAccountId: tfObj.id,
        tfDepositAccountLabel: `${tfObj.accountNo} - ${tfObj.accountTitle}`,
        nostroAccountId: nostroObj.id,
        nostroAccountLabel: `${nostroObj.accountNo} - ${nostroObj.accountTitle}`,
        partyAChargeAccountId: casaObj?.id ?? null,
        partyAChargeAccountLabel: casaObj ? `${casaObj.accountNo} - ${casaObj.accountTitle}` : "",
        valueDate: businessDate,
        drawType: setDrawType,
      });
    }
    if (opTab === "AMEND" && amdCheck) {
      return buildLcAmendEntries({
        amendRef: `${activeDoc.docRef}.1`,
        lcRef: activeDoc.docRef,
        currency,
        offBalanceDeltaMinor: amdCheck.offBalanceDeltaMinor,
        waiveCharges: amdWaive,
        amortCharges: amdAmort,
        chargeAccountId: casaObj?.id ?? null,
        chargeAccountLabel: casaObj ? `${casaObj.accountNo} - ${casaObj.accountTitle}` : "",
        amendFeeMinor: toMinorUnits(Math.max(0, Number(amdFee) || 0), currency),
        cableFeeMinor: toMinorUnits(Math.max(0, Number(amdCable) || 0), currency),
        valueDate: businessDate,
      });
    }
    if (opTab === "CANCEL") {
      return buildLcOffBalanceReleaseEntries({
        lcRef: activeDoc.docRef,
        currency,
        amountMinor: BigInt(activeDoc.outstandingMinor),
        valueDate: businessDate,
        narrative: `HUY L/C ${activeDoc.docRef}`,
      });
    }
    return [];
  }, [
    activeDoc,
    opTab,
    casaAccounts,
    tfAccounts,
    nostroAccounts,
    prvCasaId,
    prvTfId,
    prvAmountInput,
    prvNarrative,
    setTfId,
    setNostroId,
    setCalc,
    setDrawType,
    amdCheck,
    amdWaive,
    amdAmort,
    amdFee,
    amdCable,
    currency,
    businessDate,
  ]);

  // Live SWIFT Preview per active tab
  const liveSwift = useMemo(() => {
    if (!activeDoc) return "";
    const nostroObj = nostroAccounts.find((a) => a.id === setNostroId) ?? nostroAccounts[0];

    if (opTab === "DOCUMENT" && docCheck) {
      const discs = [
        ...docCheck.discrepancies.map((d) => `[${d.code}] ${d.messageEn}`),
        ...(docManualDisc.trim() ? [docManualDisc.trim()] : []),
      ];
      if (discs.length === 0) {
        return `// BCT HỢP LỆ (NO DISCREPANCIES)\n// Trace Date (5 banking days UCP 600 Art. 14b): ${docCheck.traceDate}\n// Không phát sinh điện từ chối MT734.`;
      }
      return generateMt734({
        docRef: `${activeDoc.docRef}-01`,
        presentorBankBic: docPresentorBic,
        presentorRef: docPresentorRef,
        utilizationDate: docRecvDate,
        currency,
        documentAmountMinor: toMinorUnits(Math.max(0, Number(docAmountInput) || 0), currency),
        discrepancyFeeMinor: toMinorUnits(Math.max(0, Number(docDiscrepancyFee) || 0), currency),
        disposalOfDocs: docDisposal,
        discrepancies: discs,
      }).rawText;
    }

    if (opTab === "SETTLE" && setCalc) {
      const m202 = generateMt202({
        settlementRef: `${activeDoc.docRef}-S01`,
        relatedRef: setPresentorRef || activeDoc.docRef,
        nostroBankBic: nostroObj?.bicCode ?? "CHASUS33XXX",
        beneficiaryBankBic: setBenBankBic,
        valueDate: businessDate,
        currency,
        amountCreditedMinor: setCalc.amountCreditedMinor,
      });
      const m756 = generateMt756({
        settlementRef: `${activeDoc.docRef}-S01`,
        presentorBankBic: setPresentorBic,
        presentorRef: setPresentorRef || `${activeDoc.docRef}-S01`,
        valueDate: businessDate,
        currency,
        drawingAmountMinor: setCalc.drawingAmountMinor,
        amountCreditedMinor: setCalc.amountCreditedMinor,
        nostroBankBic: nostroObj?.bicCode ?? "CHASUS33XXX",
      });
      return `${m202.rawText}\n\n${m756.rawText}`;
    }

    if (opTab === "AMEND") {
      const newAmtMinor = toMinorUnits(Math.max(0, Number(amdNewAmount) || 0), currency);
      return generateMt707({
        lcRef: activeDoc.docRef,
        amendmentNo: 1,
        amendDate: businessDate,
        advisingBankBic: String(activeDoc.data.advisingBankBic ?? "BKCHCNBJ45A"),
        beneficiaryName: String(activeDoc.data.beneficiaryName ?? ""),
        currency,
        amountDeltaMinor: newAmtMinor - BigInt(activeDoc.amountMinor),
        newAmountMinor: newAmtMinor,
        newExpiryDate: amdNewExpiryDate,
        newLatestShipmentDate: amdNewShipDate,
        narrative79: amdNarrative,
      }).rawText;
    }

    return "// Chọn tab Khai báo BCT (MT734), Quyết toán (MT202+MT756) hoặc Tu chỉnh (MT707) để xem điện SWIFT.";
  }, [
    activeDoc,
    opTab,
    docCheck,
    docManualDisc,
    docPresentorBic,
    docPresentorRef,
    docRecvDate,
    docAmountInput,
    docDiscrepancyFee,
    docDisposal,
    setCalc,
    setPresentorRef,
    setBenBankBic,
    setPresentorBic,
    nostroAccounts,
    setNostroId,
    amdNewAmount,
    amdNewExpiryDate,
    amdNewShipDate,
    amdNarrative,
    currency,
    businessDate,
  ]);

  const canCreate = session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";
  const glValid = liveGl.length >= 2 ? validateGlEntries(liveGl).valid : true;

  async function handleSubmitOperation() {
    if (!canCreate || !activeDoc) return;
    setSubmitting(true);
    setNotice(null);
    try {
      let url = "/api/trade-finance/lc/lifecycle";
      let payload: Record<string, unknown> = {};

      if (opTab === "PROVISION") {
        url = "/api/trade-finance/provision";
        payload = {
          lcDocId: activeDoc.id,
          debitCasaAccountId: prvCasaId,
          tfDepositAccountId: prvTfId,
          amountDisplay: Number(prvAmountInput) || 0,
          narrative: prvNarrative,
        };
      } else if (opTab === "DOCUMENT") {
        payload = {
          operation: "REGISTER_DOC",
          lcDocId: activeDoc.id,
          presentorBankBic: docPresentorBic,
          presentorRef: docPresentorRef,
          documentAmountDisplay: Number(docAmountInput) || 0,
          shipmentDate: docShipDate,
          docsReceivedDate: docRecvDate,
          disposalOfDocs: docDisposal,
          manualDiscrepancies: docManualDisc.trim() ? [docManualDisc.trim()] : [],
          discrepancyFeeDisplay: Number(docDiscrepancyFee) || 0,
        };
      } else if (opTab === "SETTLE") {
        payload = {
          operation: "SETTLE",
          lcDocId: activeDoc.id,
          drawType: setDrawType,
          drawingAmountDisplay: Number(setDrawingInput) || 0,
          tfDepositAccountId: setTfId,
          nostroAccountId: setNostroId,
          beneficiaryBankBic: setBenBankBic,
          presentorBankBic: setPresentorBic,
          presentorRef: setPresentorRef,
          fullyUtilised: setFullyUtilised,
          waiveCharges: setWaive,
          partyBFeeDisplay: Number(setPartyBFee) || 0,
          partyAFeeDisplay: Number(setPartyAFee) || 0,
          partyAChargeAccountId: prvCasaId,
        };
      } else if (opTab === "AMEND") {
        payload = {
          operation: "AMEND",
          lcDocId: activeDoc.id,
          newAmountDisplay: Number(amdNewAmount) || 0,
          newExpiryDate: amdNewExpiryDate,
          newLatestShipmentDate: amdNewShipDate,
          narrative79: amdNarrative,
          waiveCharges: amdWaive,
          amortCharges: amdAmort,
          chargeAccountId: prvCasaId,
          amendFeeDisplay: Number(amdFee) || 0,
          cableFeeDisplay: Number(amdCable) || 0,
        };
      } else {
        payload = {
          operation: "CANCEL",
          lcDocId: activeDoc.id,
          cancelRemark: canRemark,
          waiveCharges: canWaive,
          chargeAccountId: prvCasaId,
          cancelFeeDisplay: Number(canFee) || 0,
          cableFeeDisplay: Number(canCable) || 0,
        };
      }

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: data.error ?? "Không thể gửi nghiệp vụ L/C." });
      } else {
        setNotice({
          type: "ok",
          text: `Đã tạo giao dịch ${data.transaction.txRef} vào hàng đợi KSV (PENDING_L2).`,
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
              LC-OPS
            </span>
            <h1 className="font-display text-base font-bold text-[#031634]">
              {t("Xử lý Vòng đời Import L/C (TF-PRV • BCT MT734 • Quyết toán MT202/756 • Tu chỉnh MT707)", "Import L/C Post-Issuance Lifecycle Workbench")}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            SPEC 05 • Trọn vòng đời L/C sau phát hành • Ngày nghiệp vụ:{" "}
            <strong className="font-mono text-[#0E326F]">{businessDate}</strong>
          </p>
        </div>

        <button
          type="button"
          disabled={submitting || !canCreate || !activeDoc}
          onClick={() => void handleSubmitOperation()}
          className={`flex items-center gap-1.5 rounded-[5px] px-3.5 py-1.5 text-xs font-semibold text-white transition ${
            canCreate && activeDoc
              ? "bg-[#15489F] hover:bg-[#113B85] disabled:opacity-60"
              : "cursor-not-allowed bg-slate-400"
          }`}
        >
          {canCreate ? <Send className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {t("Nộp KSV duyệt (PENDING_L2)", "Submit to KSV (L2)")}
        </button>
      </div>

      {/* Active L/C Selector Strip */}
      <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
        {docs.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Chưa có Import L/C nào ở trạng thái <strong>ACTIVE</strong>. Hãy phát hành &amp; duyệt 3 cấp một L/C ở <strong>LC-ISS → QUEUE</strong> trước.
            </span>
            <button
              type="button"
              onClick={() => openTab("LC-ISS")}
              className="rounded bg-[#15489F] px-3 py-1 text-xs font-semibold text-white hover:bg-[#113B85]"
            >
              Mở LC-ISS →
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <label className="font-display mb-1 block text-[11px] font-bold text-slate-500 uppercase">
                Chọn Import L/C đang ACTIVE
              </label>
              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-[#031634]"
              >
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.docRef} ({d.subType}) — {d.customer.fullName} — OB: {formatMoney(d.outstandingMinor, d.currency)}
                  </option>
                ))}
              </select>
            </div>
            {activeDoc && (
              <div className="grid grid-cols-3 gap-2 text-xs lg:col-span-7">
                <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">Trị giá L/C / Ký quỹ</div>
                  <div className="font-num font-bold text-[#031634]">
                    {formatMoney(activeDoc.amountMinor, activeDoc.currency)} ({activeDoc.provPercent}%)
                  </div>
                </div>
                <div className="rounded border border-indigo-200 bg-indigo-50/60 px-2.5 py-1.5">
                  <div className="text-[10px] text-indigo-700">Dư Ngoại bảng (9211)</div>
                  <div className="font-num font-bold text-indigo-900">
                    {formatMoney(activeDoc.outstandingMinor, activeDoc.currency)}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">31D / Contingent (+15d)</div>
                  <div className="font-mono text-[11px] font-bold text-slate-800">
                    {activeDoc.expiryDate} → {activeDoc.contingentExpiryDate}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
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
              className="flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Mở Hàng đợi QUEUE <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {activeDoc && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: 5 Operation Tabs */}
          <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs lg:col-span-7">
            <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
              {(
                [
                  { id: "PROVISION", label: "1. Ký quỹ bổ sung (TF-PRV)" },
                  { id: "DOCUMENT", label: "2. Khai báo BCT (MT734)" },
                  { id: "SETTLE", label: "3. Quyết toán (MT202/756)" },
                  { id: "AMEND", label: "4. Tu chỉnh (MT707)" },
                  { id: "CANCEL", label: "5. Hủy L/C" },
                ] as const
              ).map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => {
                    setOpTab(tb.id);
                    if (tb.id === "DOCUMENT") setRightTab("SWIFT");
                  }}
                  className={`rounded-[5px] px-2.5 py-1.5 text-xs font-semibold transition ${
                    opTab === tb.id
                      ? "bg-[#0E326F] text-white"
                      : "text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  {tb.label}
                </button>
              ))}
            </div>

            <div className="space-y-3.5 p-4">
              {/* TAB 1: TF-PRV */}
              {opTab === "PROVISION" && (
                <>
                  <div className="rounded border border-blue-200 bg-blue-50/60 px-3 py-2 text-xs text-[#0E326F]">
                    <div className="font-semibold">Công thức Ký quỹ bổ sung (SPEC 05 Mục 2.2):</div>
                    <div className="mt-0.5 font-mono text-[11px]">
                      Ký quỹ bổ sung = Trị giá BCT − (Trị giá BCT × {activeDoc.provPercent}%) ={" "}
                      <strong>{formatMoney(supCalc.supplementalProvisionMinor, currency)}</strong>{" "}
                      (Phân bổ ký quỹ gốc: {formatMoney(supCalc.allocatedInitialMarginMinor, currency)})
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BankingField label={`Trị giá đòi tiền BCT (${currency})`}>
                      <input
                        type="number"
                        value={prvDrawingInput}
                        onChange={(e) => setPrvDrawingInput(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label={`Số tiền Ký quỹ bổ sung (${currency})`} state="synced" syncBadge="AUTO CALC">
                      <input
                        type="number"
                        value={prvAmountInput}
                        onChange={(e) => setPrvAmountInput(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-sm font-bold text-[#0E326F]"
                      />
                    </BankingField>
                    <BankingField label="TK CASA trích nợ (4211)">
                      <select
                        value={prvCasaId}
                        onChange={(e) => setPrvCasaId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {casaAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountNo} ({formatMoney(a.availableBalanceMinor, a.currency)})
                          </option>
                        ))}
                      </select>
                    </BankingField>
                    <BankingField label="TK Ký quỹ TF ghi có (4271)">
                      <select
                        value={prvTfId}
                        onChange={(e) => setPrvTfId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {tfAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountNo} ({formatMoney(a.availableBalanceMinor, a.currency)})
                          </option>
                        ))}
                      </select>
                    </BankingField>
                  </div>
                  <BankingField label="Diễn giải ký quỹ">
                    <input
                      type="text"
                      value={prvNarrative}
                      onChange={(e) => setPrvNarrative(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </>
              )}

              {/* TAB 2: REGISTER DOC (No Discrepancies / MT734) */}
              {opTab === "DOCUMENT" && docCheck && (
                <>
                  <div
                    className={`rounded-[5px] border px-3 py-2 text-xs ${
                      docCheck.isClean
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-red-200 bg-[#FEF2F2] text-[#C5050C]"
                    }`}
                  >
                    <div className="font-display flex items-center gap-1.5 font-bold">
                      <FileCheck2 className="h-4 w-4" />
                      {docCheck.isClean
                        ? `BCT HỢP LỆ (No Discrepancies) • Trace Date (5 ngày làm việc): ${docCheck.traceDate}`
                        : `PHÁT HIỆN ${docCheck.discrepancies.length} LỖI BẤT HỢP LỆ UCP 600 → Tự động sinh điện MT734`}
                    </div>
                    {docCheck.discrepancies.map((d, i) => (
                      <div key={i} className="mt-1 text-[11px]">
                        • <strong className="font-mono">[{d.code}]</strong> {d.messageVi}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BankingField label="NH xuất trình BIC (Presentor Bank)" required>
                      <input
                        type="text"
                        value={docPresentorBic}
                        onChange={(e) => setDocPresentorBic(e.target.value.toUpperCase())}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label="Số Ref NH xuất trình (:21:)" required>
                      <input
                        type="text"
                        value={docPresentorRef}
                        onChange={(e) => setDocPresentorRef(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label={`Trị giá BCT xuất trình (${currency})`} required>
                      <input
                        type="number"
                        value={docAmountInput}
                        onChange={(e) => setDocAmountInput(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-sm font-bold"
                      />
                    </BankingField>
                    <BankingField label="Trace Date (UCP 600 Điều 14b)" state="synced" syncBadge="5 WORKING DAYS">
                      <input
                        type="text"
                        readOnly
                        value={docCheck.traceDate}
                        className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-[#0E326F]"
                      />
                    </BankingField>
                    <BankingField label="Ngày giao hàng trên B/L (so với :44C:)" required>
                      <input
                        type="date"
                        value={docShipDate}
                        onChange={(e) => setDocShipDate(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label="Ngày nhận BCT (so với :31D: & :48:)" required>
                      <input
                        type="date"
                        value={docRecvDate}
                        onChange={(e) => setDocRecvDate(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label="Disposal of Docs (:77B: cho MT734)">
                      <select
                        value={docDisposal}
                        onChange={(e) =>
                          setDocDisposal(e.target.value as "HOLD" | "RETURN" | "PREVINST" | "NOTIFY")
                        }
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        <option value="HOLD">HOLD — Giữ chứng từ chờ chỉ thị</option>
                        <option value="RETURN">RETURN — Hoàn trả chứng từ</option>
                        <option value="PREVINST">PREVINST — Theo chỉ thị trước đó</option>
                        <option value="NOTIFY">NOTIFY — Thông báo tiếp</option>
                      </select>
                    </BankingField>
                    <BankingField label={`Phí bất hợp lệ (:73: ${currency})`}>
                      <input
                        type="number"
                        value={docDiscrepancyFee}
                        onChange={(e) => setDocDiscrepancyFee(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                  </div>
                  <BankingField label="Ghi nhận thêm lỗi bất hợp lệ thủ công (:77J: tùy chọn)">
                    <input
                      type="text"
                      value={docManualDisc}
                      onChange={(e) => setDocManualDisc(e.target.value)}
                      placeholder="VD: INVOICE NOT SIGNED BY BENEFICIARY"
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </>
              )}

              {/* TAB 3: SETTLE (MT202 + MT756 + OB Release) */}
              {opTab === "SETTLE" && setCalc && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BankingField label="Loại Quyết toán (Draw Type)">
                      <select
                        value={setDrawType}
                        onChange={(e) => setSetDrawType(e.target.value as "SP" | "MA")}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                      >
                        <option value="SP">SP — Sight Payment (Trả ngay)</option>
                        <option value="MA">MA — Mature Acceptance (Trả chậm đáo hạn)</option>
                      </select>
                    </BankingField>
                    <BankingField
                      label={`Số tiền thanh toán BCT (${currency})`}
                      state="synced"
                      syncBadge={`Net 32A/33A: ${formatMoney(setCalc.amountCreditedMinor, currency)}`}
                    >
                      <input
                        type="number"
                        value={setDrawingInput}
                        onChange={(e) => setSetDrawingInput(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-sm font-bold"
                      />
                    </BankingField>
                    <BankingField label="20. TK Ký quỹ TF trích nợ (4271)">
                      <select
                        value={setTfId}
                        onChange={(e) => setSetTfId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {tfAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountNo} (Khả dụng: {formatMoney(a.availableBalanceMinor, a.currency)})
                          </option>
                        ))}
                      </select>
                    </BankingField>
                    <BankingField label="26. TK Nostro chi trả (1111)">
                      <select
                        value={setNostroId}
                        onChange={(e) => setSetNostroId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {nostroAccounts.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.accountNo} ({n.bicCode})
                          </option>
                        ))}
                      </select>
                    </BankingField>
                    <BankingField label={`Phí bên B khấu trừ (${currency}, +10% VAT)`}>
                      <input
                        type="number"
                        min="0"
                        disabled={setWaive}
                        value={setPartyBFee}
                        onChange={(e) => setSetPartyBFee(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label={`Phí bên A thu riêng (${currency}, +10% VAT)`}>
                      <input
                        type="number"
                        min="0"
                        disabled={setWaive}
                        value={setPartyAFee}
                        onChange={(e) => setSetPartyAFee(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label="NH thụ hưởng BIC (MT202 :58A:)">
                      <input
                        type="text"
                        value={setBenBankBic}
                        onChange={(e) => setSetBenBankBic(e.target.value.toUpperCase())}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label="Số Ref NH xuất trình (MT756 :20:)">
                      <input
                        type="text"
                        value={setPresentorRef}
                        onChange={(e) => setSetPresentorRef(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                  </div>
                  <div className="flex flex-wrap gap-4 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <label className="flex items-center gap-2 font-semibold text-[#031634]">
                      <input
                        type="checkbox"
                        checked={setFullyUtilised}
                        onChange={(e) => setSetFullyUtilised(e.target.checked)}
                      />
                      30. Fully Utilised = YES (Xuất hết toàn bộ số dư Ngoại bảng 9211 còn lại)
                    </label>
                    <label className="flex items-center gap-2 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={setWaive}
                        onChange={(e) => setSetWaive(e.target.checked)}
                      />
                      Miễn phí (L3)
                    </label>
                  </div>
                </>
              )}

              {/* TAB 4: AMEND (MT707) */}
              {opTab === "AMEND" && amdCheck && (
                <>
                  {amdCheck.violations.length > 0 && (
                    <div className="rounded border border-red-200 bg-[#FEF2F2] px-3 py-2 text-xs text-[#C5050C]">
                      {amdCheck.violations.map((v, i) => (
                        <div key={i}>• [{v.code}] {v.messageVi}</div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <BankingField label={`Trị giá L/C mới (${currency})`}>
                      <input
                        type="number"
                        value={amdNewAmount}
                        onChange={(e) => setAmdNewAmount(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label="Ngày giao hàng mới (:44C:)">
                      <input
                        type="date"
                        value={amdNewShipDate}
                        onChange={(e) => setAmdNewShipDate(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label="Ngày hết hạn mới (:31E:)">
                      <input
                        type="date"
                        value={amdNewExpiryDate}
                        onChange={(e) => setAmdNewExpiryDate(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </BankingField>
                    <BankingField label={`Phí tu chỉnh (${currency})`}>
                      <input
                        type="number"
                        disabled={amdWaive}
                        value={amdFee}
                        onChange={(e) => setAmdFee(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label={`Điện phí MT707 (${currency})`}>
                      <input
                        type="number"
                        disabled={amdWaive}
                        value={amdCable}
                        onChange={(e) => setAmdCable(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <div className="flex flex-col justify-center gap-1 text-xs">
                      <label className="flex items-center gap-1.5 font-semibold">
                        <input
                          type="checkbox"
                          checked={amdAmort}
                          onChange={(e) => setAmdAmort(e.target.checked)}
                        />
                        Amort Charges (4881)
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={amdWaive}
                          onChange={(e) => setAmdWaive(e.target.checked)}
                        />
                        Waive Charges (L3)
                      </label>
                    </div>
                  </div>
                  <BankingField label="Nội dung tu chỉnh (:79: Narrative)">
                    <textarea
                      rows={2}
                      value={amdNarrative}
                      onChange={(e) => setAmdNarrative(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </>
              )}

              {/* TAB 5: CANCEL */}
              {opTab === "CANCEL" && (
                <div className="space-y-3">
                  <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Hủy L/C <strong>{activeDoc.docRef}</strong> sẽ tự động xuất toàn bộ số dư cam kết ngoại bảng còn lại (
                    <strong>{formatMoney(activeDoc.outstandingMinor, currency)}</strong> — DR 9999 / CR 9211) sau khi được duyệt.
                  </div>
                  <BankingField label="Lý do hủy L/C (Cancel Remark)" required>
                    <input
                      type="text"
                      value={canRemark}
                      onChange={(e) => setCanRemark(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <BankingField label={`Phí hủy (${currency})`}>
                      <input
                        type="number"
                        disabled={canWaive}
                        value={canFee}
                        onChange={(e) => setCanFee(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <BankingField label={`Điện phí (${currency})`}>
                      <input
                        type="number"
                        disabled={canWaive}
                        value={canCable}
                        onChange={(e) => setCanCable(e.target.value)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold"
                      />
                    </BankingField>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 text-xs font-medium">
                        <input
                          type="checkbox"
                          checked={canWaive}
                          onChange={(e) => setCanWaive(e.target.checked)}
                        />
                        Miễn phí hủy (L3)
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Live GL & SWIFT */}
          <div className="flex flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs lg:col-span-5">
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
                  Live GL
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("SWIFT")}
                  className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold ${
                    rightTab === "SWIFT" ? "bg-[#0E326F] text-white" : "text-slate-600"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  SWIFT FIN
                </button>
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ring-1 ${
                  glValid
                    ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                    : "bg-red-50 text-[#C5050C] ring-red-200"
                }`}
              >
                {liveGl.length > 0 ? (glValid ? "Σ DR === Σ CR" : "UNBALANCED") : "DOC / MSG"}
              </span>
            </div>

            {rightTab === "GL" ? (
              <div className="flex-1 overflow-y-auto p-3.5">
                {liveGl.length === 0 ? (
                  <div className="flex h-40 flex-col items-center justify-center gap-2 text-center text-xs text-slate-400">
                    <Workflow className="h-6 w-6 text-slate-300" />
                    Nghiệp vụ đăng ký BCT không phát sinh bút toán GL — chuyển sang tab SWIFT FIN để xem MT734 (nếu bất hợp lệ).
                  </div>
                ) : (
                  <table className="w-full overflow-hidden rounded-[5px] border border-slate-200 text-[11px]">
                    <thead className="bg-slate-50 text-[10px] text-slate-500">
                      <tr>
                        <th className="px-2 py-1.5 text-left">Book / Side</th>
                        <th className="px-2 py-1.5 text-left">GL / Tài khoản</th>
                        <th className="px-2 py-1.5 text-right">{currency}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveGl.map((e, i) => (
                        <tr key={i}>
                          <td className="px-2 py-1.5 font-mono text-[10px] font-bold">
                            <span
                              className={`mr-1 rounded px-1 py-0.5 ${
                                e.ledgerType === "OFF_BALANCE"
                                  ? "bg-indigo-100 text-indigo-800"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {e.ledgerType === "OFF_BALANCE" ? "OFF" : "ON"}
                            </span>
                            <span className={e.side === "DEBIT" ? "text-amber-700" : "text-[#0E326F]"}>
                              {e.side === "DEBIT" ? "DR" : "CR"}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-slate-700">
                            <strong className="font-mono">{e.glCode}</strong> — {e.accountLabel}
                          </td>
                          <td className="font-num px-2 py-1.5 text-right font-semibold">
                            {formatMoney(e.amountMinor, e.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : (
              <div className="flex-1 bg-[#031634] p-4">
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-emerald-300">
                  {liveSwift}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
