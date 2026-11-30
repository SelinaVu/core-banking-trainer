"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Code2,
  FileText,
  GraduationCap,
  Lock,
  RotateCcw,
  Send,
  ShieldAlert,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { BankingField } from "@/components/ui/BankingField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { WorkflowStepper, type WorkflowStepItem } from "@/components/ui/WorkflowStep";
import {
  addDaysIso,
  computeDefaultLcCharges,
  LC_TYPE_META,
  validateImportLcUcp600,
  type AvailableByCode,
  type LcTypeCode,
} from "@/engines/rules/ucp600-engine";
import { generateMt700, generateMt740 } from "@/engines/swift/mt700-generator";
import { buildImportLcIssueEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { convertToVndMinor, formatMoney, fromMinorUnits, toMinorUnits } from "@/lib/money";
import type { TxStatus } from "@/types/banking";

interface CorporateCifOption {
  id: string;
  cifNo: string;
  fullName: string;
  englishName: string | null;
  address: string;
  englishAddress?: string | null;
  customerType: string;
}

interface AccountOption {
  id: string;
  accountNo: string;
  accountType: string;
  currency: string;
  accountTitle: string;
  availableBalanceMinor: string;
  customer: { cifNo: string; fullName: string } | null;
}

interface FxRateItem {
  currency: string;
  midRateMinor: string;
}

interface IssuedLcDoc {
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
  customer: { cifNo: string; fullName: string };
}

type FormTab = "MAIN" | "MT700" | "MT740" | "CHARGES";

export function ImportLcPanel() {
  const {
    session,
    locale,
    t,
    businessDate,
    learningMode,
    setGuidedDrawerOpen,
    openTab,
    refreshTick,
    triggerRefresh,
  } = useWorkstation();

  const [applicants, setApplicants] = useState<CorporateCifOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [fxRates, setFxRates] = useState<FxRateItem[]>([]);
  const [issuedDocs, setIssuedDocs] = useState<IssuedLcDoc[]>([]);

  const [formTab, setFormTab] = useState<FormTab>("MAIN");
  const [rightTab, setRightTab] = useState<"GL" | "MT700" | "MT740">("GL");
  const [lcStatus, setLcStatus] = useState<TxStatus>("DRAFT");
  const [createdTxRef, setCreatedTxRef] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Tab 1: Main
  const [lcType, setLcType] = useState<LcTypeCode>("ILCP");
  const [applicantCustomerId, setApplicantCustomerId] = useState("");
  const [applicantName, setApplicantName] = useState("MINH PHAT IMPORT EXPORT CO., LTD");
  const [applicantAddress, setApplicantAddress] = useState(
    "245 CONG HOA ST, TAN BINH DIST, HCMC, VIETNAM",
  );
  const [currency, setCurrency] = useState<"USD" | "EUR">("USD");
  const [amountInput, setAmountInput] = useState("120000");
  const [tolerancePlusPct, setTolerancePlusPct] = useState(5);
  const [toleranceMinusPct, setToleranceMinusPct] = useState(5);
  const [expiryDate, setExpiryDate] = useState(() => addDaysIso(businessDate, 90));
  const [expiryPlace, setExpiryPlace] = useState("CHINA (COUNTER OF ADVISING BANK)");
  const [contractNo, setContractNo] = useState("MP-2026/08");
  const [commodity] = useState("INDUSTRIAL ELECTRONIC COMPONENTS");
  const [beneficiaryName, setBeneficiaryName] = useState("SHENZHEN TECH COMPONENTS LTD.");
  const [beneficiaryAddress] = useState(
    "HI-TECH PARK, NANSHAN DIST, SHENZHEN, CHINA",
  );
  const [advisingBankBic, setAdvisingBankBic] = useState("BKCHCNBJ45A");
  const [reimbursingBankOption, setReimbursingBankOption] = useState<"A" | "B" | "D">("A");
  const [reimbursingBankBic, setReimbursingBankBic] = useState("CHASUS33XXX");
  const [reimbursingBankName, setReimbursingBankName] = useState("JPMORGAN CHASE BANK N.A. NEW YORK");
  const [provPercent, setProvPercent] = useState(10);
  const [collectMarginOnIssue, setCollectMarginOnIssue] = useState(true);
  const [debitCasaAccountId, setDebitCasaAccountId] = useState("");
  const [tfDepositAccountId, setTfDepositAccountId] = useState("");

  // Tab 2: MT700
  const [availableWith, setAvailableWith] = useState("ANY BANK");
  const [availableBy, setAvailableBy] = useState<AvailableByCode>("PAYMENT");
  const [draftsAt, setDraftsAt] = useState("AT SIGHT");
  const [partialShipments, setPartialShipments] = useState<"ALLOWED" | "NOT ALLOWED">("ALLOWED");
  const [transhipment, setTranshipment] = useState<"ALLOWED" | "NOT ALLOWED">("ALLOWED");
  const [portOfLoading, setPortOfLoading] = useState("SHENZHEN PORT, CHINA");
  const [portOfDischarge, setPortOfDischarge] = useState("CAT LAI PORT, HCMC, VIETNAM");
  const [latestShipmentDate, setLatestShipmentDate] = useState(() =>
    addDaysIso(businessDate, 60),
  );
  const [goodsDescription, setGoodsDescription] = useState(
    "INDUSTRIAL ELECTRONIC CAPACITORS & PCB MODULES AS PER SALES CONTRACT NO. MP-2026/08 (CIF CAT LAI PORT)",
  );
  const [documentsRequired, setDocumentsRequired] = useState(
    "+ SIGNED COMMERCIAL INVOICE IN TRIPLICATE\n+ FULL SET 3/3 CLEAN ON BOARD OCEAN B/L\n+ PACKING LIST IN TRIPLICATE",
  );
  const [additionalConditions, setAdditionalConditions] = useState(
    "ALL DOCUMENTS MUST INDICATE L/C NUMBER AND CONTRACT NO. MP-2026/08.",
  );
  const [presentationDays, setPresentationDays] = useState(21);
  const [confirmationInstructions, setConfirmationInstructions] = useState<
    "WITHOUT" | "CONFIRM" | "MAY ADD"
  >("WITHOUT");

  // Tab 3: MT740
  const [generateMt740Flag, setGenerateMt740Flag] = useState(false);
  const [reimbursingChargeBearer, setReimbursingChargeBearer] = useState<"CLM" | "OUR">("CLM");
  const [mt740SenderToReceiverInfo, setMt740SenderToReceiverInfo] = useState(
    "/ACC/REIMBURSEMENT SUBJECT TO URR 725",
  );

  // Tab 4: Charges
  const [waiveCharges, setWaiveCharges] = useState(false);
  const [amortCharges, setAmortCharges] = useState(true);
  const [chargeAccountId, setChargeAccountId] = useState("");
  const [openChargeInput, setOpenChargeInput] = useState("180");
  const [cableChargeInput, setCableChargeInput] = useState("30");
  const [chargeRemarks, setChargeRemarks] = useState("Standard Import L/C issuance charges");

  // Re-sync default dates when businessDate changes via Instant EOD
  useEffect(() => {
    setLatestShipmentDate(addDaysIso(businessDate, 60));
    setExpiryDate(addDaysIso(businessDate, 90));
  }, [businessDate]);

  // Load real DB corporate CIFs, accounts, FX rates, and issued TradeFinanceDocs
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/customers", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/accounts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/dashboard", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/trade-finance/lc", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([custData, accData, dashData, lcData]) => {
        if (cancelled) return;
        if (Array.isArray(custData?.customers)) {
          const corps = (custData.customers as CorporateCifOption[]).filter(
            (c) => c.customerType === "CORPORATE",
          );
          setApplicants(corps);
          if (corps.length > 0 && !applicantCustomerId) {
            const first = corps[0];
            setApplicantCustomerId(first.id);
            setApplicantName(first.englishName ?? first.fullName);
            setApplicantAddress(first.englishAddress ?? first.address);
          }
        }
        if (Array.isArray(accData?.accounts)) {
          setAccounts(accData.accounts as AccountOption[]);
        }
        if (Array.isArray(dashData?.fxRates)) {
          setFxRates(dashData.fxRates as FxRateItem[]);
        }
        if (Array.isArray(lcData?.docs)) {
          setIssuedDocs(lcData.docs as IssuedLcDoc[]);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const selectedApplicant =
    applicants.find((a) => a.id === applicantCustomerId) ?? applicants[0] ?? null;

  // Filter accounts belonging to selected corporate customer & currency
  const eligibleCasaAccounts = useMemo(() => {
    return accounts.filter(
      (a) =>
        a.accountType === "CASA" &&
        a.currency === currency &&
        (!selectedApplicant || a.customer?.cifNo === selectedApplicant.cifNo),
    );
  }, [accounts, currency, selectedApplicant]);

  const eligibleTfAccounts = useMemo(() => {
    return accounts.filter(
      (a) =>
        a.accountType === "TF_DEPOSIT" &&
        a.currency === currency &&
        (!selectedApplicant || a.customer?.cifNo === selectedApplicant.cifNo),
    );
  }, [accounts, currency, selectedApplicant]);

  // Auto-select default accounts when currency/customer changes
  useEffect(() => {
    if (
      eligibleCasaAccounts.length > 0 &&
      !eligibleCasaAccounts.some((a) => a.id === debitCasaAccountId)
    ) {
      setDebitCasaAccountId(eligibleCasaAccounts[0].id);
      setChargeAccountId(eligibleCasaAccounts[0].id);
    } else if (eligibleCasaAccounts.length === 0) {
      setDebitCasaAccountId("");
      setChargeAccountId("");
    }
    if (
      eligibleTfAccounts.length > 0 &&
      !eligibleTfAccounts.some((a) => a.id === tfDepositAccountId)
    ) {
      setTfDepositAccountId(eligibleTfAccounts[0].id);
    } else if (eligibleTfAccounts.length === 0) {
      setTfDepositAccountId("");
    }
  }, [eligibleCasaAccounts, eligibleTfAccounts]);

  // Auto-update default open charge (0.15%, min 50) when amount or currency changes
  useEffect(() => {
    const amtNum = Number(amountInput) || 0;
    if (amtNum > 0) {
      const def = computeDefaultLcCharges(toMinorUnits(amtNum, currency), currency);
      setOpenChargeInput(String(fromMinorUnits(def.openChargeMinor, currency)));
    }
  }, [amountInput, currency]);

  const debitCasaObj = eligibleCasaAccounts.find((a) => a.id === debitCasaAccountId) ?? null;
  const tfDepositObj = eligibleTfAccounts.find((a) => a.id === tfDepositAccountId) ?? null;
  const chargeAccountObj = eligibleCasaAccounts.find((a) => a.id === chargeAccountId) ?? debitCasaObj;

  const amountDisplay = Math.max(0, Number(amountInput) || 0);
  const amountMinor = toMinorUnits(amountDisplay, currency);
  const openChargeMinor = waiveCharges
    ? 0n
    : toMinorUnits(Math.max(0, Number(openChargeInput) || 0), currency);
  const cableChargeMinor = waiveCharges
    ? 0n
    : toMinorUnits(Math.max(0, Number(cableChargeInput) || 0), currency);

  const fxMidRate = useMemo(() => {
    const found = fxRates.find((r) => r.currency === currency);
    return found ? BigInt(found.midRateMinor) : currency === "EUR" ? 27200n : 25400n;
  }, [fxRates, currency]);

  // Pure UCP 600 Validation Engine
  const ucpResult = useMemo(
    () =>
      validateImportLcUcp600({
        lcType,
        currency,
        amountMinor,
        tolerancePlusPct,
        toleranceMinusPct,
        issuingDate: businessDate,
        latestShipmentDate,
        expiryDate,
        expiryPlace,
        advisingBankBic,
        availableBy,
        draftsAt,
        presentationDays,
        provPercent,
        generateMt740: generateMt740Flag,
        reimbursingBankOption,
        reimbursingBankBic,
        reimbursingBankName,
        waiveCharges,
        amortCharges,
        openChargeMinor,
        cableChargeMinor,
      }),
    [
      lcType,
      currency,
      amountMinor,
      tolerancePlusPct,
      toleranceMinusPct,
      businessDate,
      latestShipmentDate,
      expiryDate,
      expiryPlace,
      advisingBankBic,
      availableBy,
      draftsAt,
      presentationDays,
      provPercent,
      generateMt740Flag,
      reimbursingBankOption,
      reimbursingBankBic,
      reimbursingBankName,
      waiveCharges,
      amortCharges,
      openChargeMinor,
      cableChargeMinor,
    ],
  );

  const amountVndEquivMinor = convertToVndMinor(amountMinor, currency, fxMidRate);
  const loanPrincipalVndMinor = convertToVndMinor(
    ucpResult.derived.loanPrincipalMinor,
    currency,
    fxMidRate,
  );
  const ksvLimitVnd = BigInt(session?.classroom.ksvApprovalLimitMinor ?? "500000000");

  const escalation = useMemo(
    () =>
      evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: ksvLimitVnd,
        waiveCharges,
        provPercent,
        lcLoanPrincipalVndMinor: loanPrincipalVndMinor,
      }),
    [amountVndEquivMinor, ksvLimitVnd, waiveCharges, provPercent, loanPrincipalVndMinor],
  );

  // Pure GL Engine Live Preview
  const previewRef = createdTxRef ?? "TF-PREVIEW-00001";
  const glEntries = useMemo(
    () =>
      buildImportLcIssueEntries({
        lcRef: previewRef,
        currency,
        offBalanceCommitmentMinor: ucpResult.derived.offBalanceCommitmentMinor,
        collectMarginOnIssue,
        marginAmountMinor: ucpResult.derived.marginAmountMinor,
        debitCasaAccountId: debitCasaObj?.id ?? "PREVIEW-CASA",
        debitCasaAccountLabel: debitCasaObj
          ? `${debitCasaObj.accountNo} - ${debitCasaObj.accountTitle}`
          : `CASA ${currency} (${selectedApplicant?.cifNo ?? "CORP"})`,
        tfDepositAccountId: tfDepositObj?.id ?? "PREVIEW-TF",
        tfDepositAccountLabel: tfDepositObj
          ? `${tfDepositObj.accountNo} - ${tfDepositObj.accountTitle}`
          : `4271 - TK Ký quỹ TF (${currency})`,
        waiveCharges,
        amortCharges,
        chargeCurrency: currency,
        chargeAccountId: chargeAccountObj?.id ?? "PREVIEW-CHG",
        chargeAccountLabel: chargeAccountObj
          ? `${chargeAccountObj.accountNo} - ${chargeAccountObj.accountTitle}`
          : `CASA ${currency} — Thu phí L/C`,
        openChargeMinor,
        cableChargeMinor,
        valueDate: businessDate,
        applicantName,
      }),
    [
      previewRef,
      currency,
      ucpResult.derived.offBalanceCommitmentMinor,
      ucpResult.derived.marginAmountMinor,
      collectMarginOnIssue,
      debitCasaObj,
      tfDepositObj,
      chargeAccountObj,
      selectedApplicant?.cifNo,
      waiveCharges,
      amortCharges,
      openChargeMinor,
      cableChargeMinor,
      businessDate,
      applicantName,
    ],
  );

  const glValidation = useMemo(() => validateGlEntries(glEntries), [glEntries]);
  const onBalanceEntries = glEntries.filter((e) => e.ledgerType === "ON_BALANCE");
  const offBalanceEntries = glEntries.filter((e) => e.ledgerType === "OFF_BALANCE");

  // Pure SWIFT Generators
  const mt700Preview = useMemo(
    () =>
      generateMt700({
        lcRef: previewRef,
        issuingDate: businessDate,
        expiryDate,
        expiryPlace,
        applicantName,
        applicantAddress,
        beneficiaryName,
        beneficiaryAddress,
        advisingBankBic,
        currency,
        amountMinor,
        tolerancePlusPct,
        toleranceMinusPct,
        availableWith,
        availableBy,
        draftsAt,
        partialShipments,
        transhipment,
        portOfLoading,
        portOfDischarge,
        latestShipmentDate,
        goodsDescription,
        documentsRequired,
        additionalConditions,
        presentationDays,
        confirmationInstructions,
        reimbursingBankBic: generateMt740Flag ? reimbursingBankBic : undefined,
        reimbursingBankName: generateMt740Flag ? reimbursingBankName : undefined,
      }),
    [
      previewRef,
      businessDate,
      expiryDate,
      expiryPlace,
      applicantName,
      applicantAddress,
      beneficiaryName,
      beneficiaryAddress,
      advisingBankBic,
      currency,
      amountMinor,
      tolerancePlusPct,
      toleranceMinusPct,
      availableWith,
      availableBy,
      draftsAt,
      partialShipments,
      transhipment,
      portOfLoading,
      portOfDischarge,
      latestShipmentDate,
      goodsDescription,
      documentsRequired,
      additionalConditions,
      presentationDays,
      confirmationInstructions,
      generateMt740Flag,
      reimbursingBankBic,
      reimbursingBankName,
    ],
  );

  const mt740Preview = useMemo(() => {
    if (!generateMt740Flag) return null;
    return generateMt740({
      lcRef: previewRef,
      expiryDate,
      expiryPlace,
      reimbursingBankBic: reimbursingBankBic || advisingBankBic,
      availableWith,
      beneficiaryName,
      currency,
      amountMinor,
      tolerancePlusPct,
      toleranceMinusPct,
      draftsAt,
      reimbursingChargeBearer,
      senderToReceiverInfo: mt740SenderToReceiverInfo,
    });
  }, [
    generateMt740Flag,
    previewRef,
    expiryDate,
    expiryPlace,
    reimbursingBankBic,
    advisingBankBic,
    availableWith,
    beneficiaryName,
    currency,
    amountMinor,
    tolerancePlusPct,
    toleranceMinusPct,
    draftsAt,
    reimbursingChargeBearer,
    mt740SenderToReceiverInfo,
  ]);

  const canCreate =
    session?.user.role === "TELLER_L1" || session?.user.role === "ADMIN";

  const activeStepNum =
    createdTxRef !== null
      ? 5
      : formTab === "MAIN"
        ? 1
        : formTab === "MT700"
          ? 2
          : formTab === "MT740"
            ? 3
            : 4;

  const steps: WorkflowStepItem[] = [
    {
      stepNumber: 1,
      title: t("1. Main & CIF", "1. Main & CIF"),
      subtitle: selectedApplicant?.cifNo ?? "CORP",
      status: activeStepNum > 1 ? "done" : activeStepNum === 1 ? "active" : "upcoming",
    },
    {
      stepNumber: 2,
      title: t("2. Điện MT700", "2. SWIFT MT700"),
      subtitle: "UCP 600",
      status: activeStepNum > 2 ? "done" : activeStepNum === 2 ? "active" : "upcoming",
    },
    {
      stepNumber: 3,
      title: t("3. Bồi hoàn MT740", "3. MT740 Reimb."),
      subtitle: generateMt740Flag ? "ENABLED" : "OPTIONAL",
      status: activeStepNum > 3 ? "done" : activeStepNum === 3 ? "active" : "upcoming",
    },
    {
      stepNumber: 4,
      title: t("4. Phí & Amort", "4. Charges & Amort"),
      subtitle: amortCharges ? "4881 Amort" : "7113 Direct",
      status: activeStepNum > 4 ? "done" : activeStepNum === 4 ? "active" : "upcoming",
    },
    {
      stepNumber: 5,
      title: t("5. Nộp KSV (L2)", "5. Submit L2"),
      subtitle: escalation.requiresDirector ? "L2 → L3" : "L2 KSV",
      status: activeStepNum === 5 ? "active" : "upcoming",
    },
  ];

  function handleLcTypeChange(nextType: LcTypeCode) {
    setLcType(nextType);
    setAvailableBy(LC_TYPE_META[nextType].expectedAvailableBy);
    if (nextType === "ILCP" || nextType === "ILCS") {
      setDraftsAt("AT SIGHT");
    } else if (nextType === "ILCA" || nextType === "ILCU") {
      setDraftsAt("90 DAYS FROM B/L DATE");
    } else {
      setDraftsAt("");
    }
  }

  function handleApplicantChange(id: string) {
    setApplicantCustomerId(id);
    const found = applicants.find((a) => a.id === id);
    if (found) {
      setApplicantName(found.englishName ?? found.fullName);
      setApplicantAddress(found.englishAddress ?? found.address);
    }
  }

  async function handleSubmitLc() {
    if (!canCreate) {
      setSubmitNotice({
        type: "err",
        text: t(
          "Chỉ Giao dịch viên (L1) mới được khởi tạo hồ sơ L/C. Hãy chuyển vai sang teller1 ở Header.",
          "Only Teller (L1) can initiate L/C issuance. Switch role to teller1 in Header.",
        ),
      });
      return;
    }
    if (!ucpResult.valid) {
      const firstCrit = ucpResult.violations.find((v) => v.severity === "CRITICAL");
      setSubmitNotice({
        type: "err",
        text: firstCrit?.messageVi ?? "Vui lòng khắc phục lỗi UCP 600 trước khi gửi duyệt.",
      });
      return;
    }

    setSubmitting(true);
    setSubmitNotice(null);
    try {
      const res = await fetch("/api/trade-finance/lc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lcType,
          applicantCustomerId: selectedApplicant?.id ?? "",
          applicantName,
          applicantAddress,
          currency,
          amountDisplay,
          tolerancePlusPct,
          toleranceMinusPct,
          expiryDate,
          expiryPlace,
          contractNo,
          commodity,
          beneficiaryName,
          beneficiaryAddress,
          advisingBankBic,
          reimbursingBankOption,
          reimbursingBankBic,
          reimbursingBankName,
          provPercent,
          collectMarginOnIssue,
          debitCasaAccountId: debitCasaObj?.id,
          tfDepositAccountId: tfDepositObj?.id,
          availableWith,
          availableBy,
          draftsAt,
          partialShipments,
          transhipment,
          portOfLoading,
          portOfDischarge,
          latestShipmentDate,
          goodsDescription,
          documentsRequired,
          additionalConditions,
          presentationDays,
          confirmationInstructions,
          generateMt740: generateMt740Flag,
          reimbursingChargeBearer,
          mt740SenderToReceiverInfo,
          waiveCharges,
          amortCharges,
          chargeAccountId: chargeAccountObj?.id,
          openChargeDisplay: Number(openChargeInput) || 0,
          cableChargeDisplay: Number(cableChargeInput) || 0,
          chargeRemarks,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitNotice({
          type: "err",
          text: data.error ?? "Không thể lưu hồ sơ phát hành L/C.",
        });
      } else {
        setCreatedTxRef(data.transaction.txRef);
        setLcStatus("PENDING_L2");
        setSubmitNotice({
          type: "ok",
          text: escalation.requiresDirector
            ? t(
                `Đã lưu DB hồ sơ ${data.transaction.txRef} ở trạng thái PENDING_L2. Sau khi KSV (L2) kiểm soát sẽ tự động Escalate lên Giám đốc (L3) — GL chưa hạch toán cho tới khi L3 Authorize.`,
                `Saved ${data.transaction.txRef} as PENDING_L2. After KSV (L2) review, it auto-escalates to Director (L3) before GL posting.`,
              )
            : t(
                `Đã lưu DB hồ sơ ${data.transaction.txRef} vào hàng đợi KSV (PENDING_L2).`,
                `Saved ${data.transaction.txRef} to KSV L2 Approval Queue (PENDING_L2).`,
              ),
        });
        triggerRefresh();
      }
    } catch {
      setSubmitNotice({ type: "err", text: "Lỗi kết nối máy chủ khi gửi hồ sơ L/C." });
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setCreatedTxRef(null);
    setLcStatus("DRAFT");
    setSubmitNotice(null);
    setFormTab("MAIN");
    setLcType("ILCP");
    setAvailableBy("PAYMENT");
    setAmountInput("120000");
    setTolerancePlusPct(5);
    setToleranceMinusPct(5);
    setLatestShipmentDate(addDaysIso(businessDate, 60));
    setExpiryDate(addDaysIso(businessDate, 90));
    setProvPercent(10);
    setCollectMarginOnIssue(true);
    setWaiveCharges(false);
    setAmortCharges(true);
    setGenerateMt740Flag(false);
  }

  const criticalViolations = ucpResult.violations.filter((v) => v.severity === "CRITICAL");
  const warningViolations = ucpResult.violations.filter((v) => v.severity === "WARNING");

  return (
    <div className="mx-auto max-w-7xl space-y-3.5">
      {/* Screen Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#0E326F] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
              LC-ISS
            </span>
            <h1 className="font-display text-base font-bold text-[#031634]">
              {t("Phát hành L/C Nhập khẩu (UCP 600 • MT700/MT740)", "Import L/C Issuance (UCP 600)")}
            </h1>
            <span className="font-mono text-xs font-bold text-[#15489F]">
              {createdTxRef ?? "TF-AUTO"}
            </span>
            <StatusBadge status={lcStatus} locale={locale} size="md" />
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {t(
              `Ngày phát hành (COB): ${businessDate} • Contingent Expiry (+15d): ${ucpResult.derived.contingentExpiryDate} • Tỷ giá Mid: 1 ${currency} = ${fxMidRate.toString()} VND`,
              `Issue COB: ${businessDate} • Contingent Expiry (+15d): ${ucpResult.derived.contingentExpiryDate} • Mid FX: ${fxMidRate.toString()} VND`,
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {learningMode === "guided" && (
            <button
              type="button"
              onClick={() => setGuidedDrawerOpen(true)}
              className="flex items-center gap-1 rounded-[5px] border border-[#15489F]/30 bg-[#15489F]/5 px-2.5 py-1.5 text-xs font-semibold text-[#15489F] hover:bg-[#15489F]/10"
            >
              <GraduationCap className="h-3.5 w-3.5" />
              {t("Gợi ý UCP 600", "UCP 600 Coach")}
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1 rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("Lập hồ sơ mới", "New Draft")}
          </button>
          <button
            type="button"
            disabled={submitting || !canCreate}
            onClick={() => void handleSubmitLc()}
            className={`flex items-center gap-1.5 rounded-[5px] px-3.5 py-1.5 text-xs font-semibold text-white transition ${
              canCreate
                ? "bg-[#15489F] hover:bg-[#113B85] disabled:opacity-60"
                : "cursor-not-allowed bg-slate-400"
            }`}
          >
            {canCreate ? <Send className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {submitting
              ? t("Đang lưu DB...", "Submitting...")
              : escalation.requiresDirector
                ? t("Nộp KSV L2 (→ GĐ L3)", "Submit L2 (→ L3)")
                : t("Nộp KSV duyệt (L2)", "Submit to KSV (L2)")}
          </button>
        </div>
      </div>

      {/* 5-Step Workflow Pipeline */}
      <WorkflowStepper
        steps={steps}
        onStepClick={(s) => {
          if (s === 1) setFormTab("MAIN");
          if (s === 2) setFormTab("MT700");
          if (s === 3) setFormTab("MT740");
          if (s === 4) setFormTab("CHARGES");
        }}
      />

      {submitNotice && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-3.5 py-2.5 text-xs font-medium ${
            submitNotice.type === "err"
              ? "border-red-200 bg-[#FEF2F2] text-[#C5050C]"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {submitNotice.type === "err" ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            )}
            <span>{submitNotice.text}</span>
          </div>
          {submitNotice.type === "ok" && (
            <button
              type="button"
              onClick={() => openTab("QUEUE")}
              className="flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
            >
              {t("Mở Hàng đợi Duyệt (QUEUE)", "Open Approval Queue")}
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Main Split Workbench: Left 4-Tab Form (7 cols) | Right Live GL & SWIFT (5 cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 4-Tab SPEC 05 Form */}
        <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs lg:col-span-7">
          {/* 4 Sub-tabs per SPEC 05 */}
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
            {(
              [
                { id: "MAIN", label: t("1. Main (Thông tin chính)", "1. Main") },
                { id: "MT700", label: t("2. MT700 (Điện phát hành)", "2. MT700") },
                { id: "MT740", label: t("3. MT740 (Bồi hoàn)", "3. MT740") },
                { id: "CHARGES", label: t("4. Charges (Phí & Amort)", "4. Charges") },
              ] as const
            ).map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setFormTab(tb.id)}
                className={`rounded-[5px] px-3 py-1.5 text-xs font-semibold transition ${
                  formTab === tb.id
                    ? "bg-[#0E326F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>

          <div className="space-y-4 p-4">
            {/* TAB 1: MAIN */}
            {formTab === "MAIN" && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField
                    label={t("Loại hình L/C (L/C Type)", "L/C Type")}
                    required
                    state="synced"
                    syncBadge={`41D: ${availableBy}`}
                  >
                    <select
                      value={lcType}
                      onChange={(e) => handleLcTypeChange(e.target.value as LcTypeCode)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-[#031634]"
                    >
                      {(Object.keys(LC_TYPE_META) as LcTypeCode[]).map((code) => (
                        <option key={code} value={code}>
                          {code} — {locale === "en" ? LC_TYPE_META[code].labelEn : LC_TYPE_META[code].labelVi}
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField
                    label={t("Người yêu cầu mở L/C (Corporate CIF)", "Applicant (Corporate CIF)")}
                    swiftTag=":50:"
                    required
                    state="synced"
                    syncBadge={selectedApplicant?.cifNo ?? "—"}
                  >
                    <select
                      value={applicantCustomerId}
                      onChange={(e) => handleApplicantChange(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#212529]"
                    >
                      {applicants.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.cifNo} — {c.fullName}
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField
                    label={t("Tên Applicant trên điện SWIFT", "Applicant Name (English)")}
                    swiftTag=":50:"
                    required
                  >
                    <input
                      type="text"
                      value={applicantName}
                      onChange={(e) => setApplicantName(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label={t("Số Hợp đồng Ngoại thương", "Sales Contract No.")}
                  >
                    <input
                      type="text"
                      value={contractNo}
                      onChange={(e) => setContractNo(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label={t("Người thụ hưởng (Beneficiary)", "Beneficiary Name")}
                    swiftTag=":59:"
                    required
                  >
                    <input
                      type="text"
                      value={beneficiaryName}
                      onChange={(e) => setBeneficiaryName(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label={t("NH Thông báo (Advising Bank BIC)", "Advising Bank BIC")}
                    swiftTag=":57A:"
                    required
                    state={
                      criticalViolations.some((v) => v.fieldPath === "advisingBankBic")
                        ? "error"
                        : "default"
                    }
                  >
                    <input
                      type="text"
                      value={advisingBankBic}
                      onChange={(e) => setAdvisingBankBic(e.target.value.toUpperCase())}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-semibold"
                    />
                  </BankingField>
                </div>

                {/* Amount, Tolerance & Dates */}
                <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                  <BankingField
                    label={t("Loại tiền & Trị giá L/C", "Currency & Amount")}
                    swiftTag=":32B:"
                    required
                    helperText={`≈ ${formatMoney(amountVndEquivMinor, "VND")}`}
                    className="sm:col-span-2"
                  >
                    <div className="flex gap-1.5">
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value as "USD" | "EUR")}
                        className="w-20 rounded-[5px] border border-slate-300 bg-slate-50 px-2 py-1.5 font-mono text-xs font-bold"
                      >
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        className="font-num flex-1 rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-sm font-bold text-[#031634]"
                      />
                    </div>
                  </BankingField>

                  <BankingField
                    label={t("Dung sai (+% / -%)", "Tolerance (+% / -%)")}
                    swiftTag=":39A:"
                    helperText={`Max OB: ${formatMoney(ucpResult.derived.offBalanceCommitmentMinor, currency)}`}
                  >
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="0"
                        max="99"
                        value={tolerancePlusPct}
                        onChange={(e) => setTolerancePlusPct(Number(e.target.value) || 0)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2 py-1.5 text-center text-xs font-bold"
                      />
                      <span className="font-mono text-xs text-slate-400">/</span>
                      <input
                        type="number"
                        min="0"
                        max="99"
                        value={toleranceMinusPct}
                        onChange={(e) => setToleranceMinusPct(Number(e.target.value) || 0)}
                        className="font-num w-full rounded-[5px] border border-slate-300 px-2 py-1.5 text-center text-xs font-bold"
                      />
                    </div>
                  </BankingField>

                  <BankingField
                    label={t("Ngày hết hiệu lực", "Expiry Date")}
                    swiftTag=":31D:"
                    required
                    state={
                      criticalViolations.some((v) => v.fieldPath === "expiryDate")
                        ? "error"
                        : "default"
                    }
                    helperText={`Hiệu lực: ${ucpResult.derived.validityDays} ngày`}
                  >
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label={t("Contingent Expiry (+15d)", "Contingent Expiry")}
                    state="synced"
                    syncBadge="AUTO +15D"
                    helperText={t("Ngày EOD tự xuất ngoại bảng", "Auto EOD off-bal release")}
                  >
                    <input
                      type="text"
                      readOnly
                      value={ucpResult.derived.contingentExpiryDate}
                      className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-indigo-800"
                    />
                  </BankingField>

                  <BankingField label={t("Nơi hết hạn", "Expiry Place")} swiftTag=":31D:">
                    <input
                      type="text"
                      value={expiryPlace}
                      onChange={(e) => setExpiryPlace(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </div>

                {/* Margin & Accounts (Combo 1A) */}
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BankingField
                      label={t("Tỷ lệ ký quỹ (Prov %)", "Margin Provision (%)")}
                      state="synced"
                      syncBadge={formatMoney(ucpResult.derived.marginAmountMinor, currency)}
                      helperText={`Loan Principal (Rủi ro TD): ${formatMoney(ucpResult.derived.loanPrincipalMinor, currency)}`}
                    >
                      <div className="flex items-center gap-1.5 pt-0.5">
                        {[0, 10, 20, 50, 100].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => setProvPercent(pct)}
                            className={`rounded-[4px] border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                              provPercent === pct
                                ? "border-[#15489F] bg-[#15489F] text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:border-[#15489F]"
                            }`}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </BankingField>

                    <div className="flex flex-col justify-center">
                      <label className="flex items-center gap-2 rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#212529]">
                        <input
                          type="checkbox"
                          checked={collectMarginOnIssue}
                          onChange={(e) => setCollectMarginOnIssue(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#15489F]"
                        />
                        <span>
                          {t(
                            "Trích ký quỹ phát hành ngay (CASA → TK 4271)",
                            "Collect issuance margin now (CASA → 4271)",
                          )}
                        </span>
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BankingField
                      label={t("TK CASA trích ký quỹ (4211)", "Debit CASA Account (4211)")}
                    >
                      <select
                        value={debitCasaAccountId}
                        onChange={(e) => setDebitCasaAccountId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {eligibleCasaAccounts.length === 0 ? (
                          <option value="">Không có TK CASA {currency}</option>
                        ) : (
                          eligibleCasaAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.accountNo} (Khả dụng: {formatMoney(acc.availableBalanceMinor, acc.currency)})
                            </option>
                          ))
                        )}
                      </select>
                    </BankingField>

                    <BankingField
                      label={t("TK Ký quỹ TF nhận tiền (4271)", "TF Margin Deposit Account (4271)")}
                    >
                      <select
                        value={tfDepositAccountId}
                        onChange={(e) => setTfDepositAccountId(e.target.value)}
                        className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      >
                        {eligibleTfAccounts.length === 0 ? (
                          <option value="">Không có TK Ký quỹ TF {currency}</option>
                        ) : (
                          eligibleTfAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.accountNo} (Số dư: {formatMoney(acc.availableBalanceMinor, acc.currency)})
                            </option>
                          ))
                        )}
                      </select>
                    </BankingField>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: MT700 */}
            {formTab === "MT700" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField
                    label={t("Available With", "Available With")}
                    swiftTag=":41D:"
                  >
                    <input
                      type="text"
                      value={availableWith}
                      onChange={(e) => setAvailableWith(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField
                    label={t("Available By (phải khớp L/C Type)", "Available By")}
                    swiftTag=":41D:"
                    state={
                      criticalViolations.some((v) => v.fieldPath === "availableBy")
                        ? "error"
                        : "synced"
                    }
                    syncBadge={`Expected: ${ucpResult.derived.expectedAvailableBy}`}
                  >
                    <select
                      value={availableBy}
                      onChange={(e) => setAvailableBy(e.target.value as AvailableByCode)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                    >
                      <option value="PAYMENT">PAYMENT</option>
                      <option value="DEF PAYMENT">DEF PAYMENT</option>
                      <option value="ACCEPTANCE">ACCEPTANCE</option>
                      <option value="MIXED PYMT">MIXED PYMT</option>
                      <option value="NEGOTIATION">NEGOTIATION</option>
                    </select>
                  </BankingField>

                  <BankingField label={t("Ngày giao hàng muộn nhất", "Latest Shipment Date")} swiftTag=":44C:" required>
                    <input
                      type="date"
                      value={latestShipmentDate}
                      onChange={(e) => setLatestShipmentDate(e.target.value)}
                      className={`w-full rounded-[5px] border px-2.5 py-1.5 font-mono text-xs ${
                        criticalViolations.some((v) => v.fieldPath === "latestShipmentDate")
                          ? "border-[#C5050C] text-[#C5050C]"
                          : "border-slate-300"
                      }`}
                    />
                  </BankingField>

                  <BankingField
                    label={t("Thời hạn xuất trình chứng từ (ngày)", "Presentation Period (Days)")}
                    swiftTag=":48:"
                    helperText={`Khoảng cách 44C → 31D: ${ucpResult.derived.presentationGapDays} ngày`}
                  >
                    <input
                      type="number"
                      min="1"
                      max="90"
                      value={presentationDays}
                      onChange={(e) => setPresentationDays(Number(e.target.value) || 21)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                    />
                  </BankingField>

                  <BankingField label={t("Kỳ hạn hối phiếu", "Drafts At")} swiftTag=":42C:">
                    <input
                      type="text"
                      value={draftsAt}
                      onChange={(e) => setDraftsAt(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField label={t("Xác nhận L/C", "Confirmation Instructions")} swiftTag=":49:">
                    <select
                      value={confirmationInstructions}
                      onChange={(e) =>
                        setConfirmationInstructions(
                          e.target.value as "WITHOUT" | "CONFIRM" | "MAY ADD",
                        )
                      }
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      <option value="WITHOUT">WITHOUT</option>
                      <option value="CONFIRM">CONFIRM</option>
                      <option value="MAY ADD">MAY ADD</option>
                    </select>
                  </BankingField>

                  <BankingField label={t("Giao hàng từng phần", "Partial Shipments")} swiftTag=":43P:">
                    <select
                      value={partialShipments}
                      onChange={(e) =>
                        setPartialShipments(e.target.value as "ALLOWED" | "NOT ALLOWED")
                      }
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      <option value="ALLOWED">ALLOWED</option>
                      <option value="NOT ALLOWED">NOT ALLOWED</option>
                    </select>
                  </BankingField>

                  <BankingField label={t("Chuyển tải", "Transhipment")} swiftTag=":43T:">
                    <select
                      value={transhipment}
                      onChange={(e) =>
                        setTranshipment(e.target.value as "ALLOWED" | "NOT ALLOWED")
                      }
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      <option value="ALLOWED">ALLOWED</option>
                      <option value="NOT ALLOWED">NOT ALLOWED</option>
                    </select>
                  </BankingField>

                  <BankingField label={t("Cảng xếp hàng", "Port of Loading")} swiftTag=":44E:">
                    <input
                      type="text"
                      value={portOfLoading}
                      onChange={(e) => setPortOfLoading(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>

                  <BankingField label={t("Cảng dỡ hàng", "Port of Discharge")} swiftTag=":44F:" required>
                    <input
                      type="text"
                      value={portOfDischarge}
                      onChange={(e) => setPortOfDischarge(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </BankingField>
                </div>

                <BankingField label={t("Mô tả hàng hóa & Incoterms", "Description of Goods")} swiftTag=":45A:" required>
                  <textarea
                    rows={2}
                    value={goodsDescription}
                    onChange={(e) => setGoodsDescription(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>

                <BankingField label={t("Chứng từ yêu cầu", "Documents Required")} swiftTag=":46A:">
                  <textarea
                    rows={3}
                    value={documentsRequired}
                    onChange={(e) => setDocumentsRequired(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>

                <BankingField label={t("Điều kiện bổ sung", "Additional Conditions")} swiftTag=":47A:">
                  <input
                    type="text"
                    value={additionalConditions}
                    onChange={(e) => setAdditionalConditions(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>
              </div>
            )}

            {/* TAB 3: MT740 */}
            {formTab === "MT740" && (
              <div className="space-y-3">
                <label className="flex items-center justify-between rounded-[6px] border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="flex items-center gap-2 font-semibold text-[#031634]">
                    <input
                      type="checkbox"
                      checked={generateMt740Flag}
                      onChange={(e) => {
                        setGenerateMt740Flag(e.target.checked);
                        if (e.target.checked) setRightTab("MT740");
                      }}
                      className="h-3.5 w-3.5 accent-[#15489F]"
                    />
                    {t(
                      "Generate MT740 — Điện ủy quyền bồi hoàn (Authorization to Reimburse)",
                      "Generate MT740 — Authorization to Reimburse",
                    )}
                  </span>
                  <span className="rounded bg-indigo-100 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-800">
                    URR 725
                  </span>
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BankingField label="Reimbursing Bank Option">
                    <select
                      value={reimbursingBankOption}
                      onChange={(e) =>
                        setReimbursingBankOption(e.target.value as "A" | "B" | "D")
                      }
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      <option value="A">Option A (SWIFT BIC)</option>
                      <option value="B">Option B (Location)</option>
                      <option value="D">Option D (Name & Address)</option>
                    </select>
                  </BankingField>

                  <BankingField
                    label={t("NH Bồi hoàn BIC", "Reimbursing Bank BIC")}
                    swiftTag=":53A:"
                  >
                    <input
                      type="text"
                      disabled={reimbursingBankOption !== "A"}
                      value={reimbursingBankBic}
                      onChange={(e) => setReimbursingBankBic(e.target.value.toUpperCase())}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                    />
                  </BankingField>

                  <BankingField
                    label={t("Phí NH Bồi hoàn", "Reimbursing Bank's Charge")}
                    swiftTag=":71A:"
                  >
                    <select
                      value={reimbursingChargeBearer}
                      onChange={(e) =>
                        setReimbursingChargeBearer(e.target.value as "CLM" | "OUR")
                      }
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                    >
                      <option value="CLM">CLM — NH đòi bồi hoàn chịu (Mặc định)</option>
                      <option value="OUR">OUR — NH phát hành chịu</option>
                    </select>
                  </BankingField>
                </div>

                <BankingField label={t("Tên Ngân hàng Bồi hoàn", "Reimbursing Bank Name")}>
                  <input
                    type="text"
                    value={reimbursingBankName}
                    onChange={(e) => setReimbursingBankName(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>

                <BankingField label={t("Thông tin gửi NH Bồi hoàn", "Sender to Receiver Info")} swiftTag=":72:">
                  <input
                    type="text"
                    value={mt740SenderToReceiverInfo}
                    onChange={(e) => setMt740SenderToReceiverInfo(e.target.value)}
                    className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </BankingField>
              </div>
            )}

            {/* TAB 4: CHARGES */}
            {formTab === "CHARGES" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex items-center justify-between rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <span className="flex items-center gap-2 font-semibold text-[#212529]">
                      <input
                        type="checkbox"
                        checked={waiveCharges}
                        onChange={(e) => setWaiveCharges(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#15489F]"
                      />
                      {t("Miễn phí phát hành (Waive Charges)", "Waive Issuance Charges")}
                    </span>
                    <span className="font-mono text-[10px] font-bold text-indigo-700">
                      {waiveCharges ? "L3 Escalation" : "Standard"}
                    </span>
                  </label>

                  <label
                    className={`flex items-center justify-between rounded-[5px] border px-3 py-2 text-xs ${
                      criticalViolations.some((v) => v.fieldPath === "amortCharges")
                        ? "border-[#C5050C] bg-[#FEF2F2] text-[#C5050C]"
                        : "border-slate-200 bg-slate-50 text-[#212529]"
                    }`}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={amortCharges}
                        onChange={(e) => setAmortCharges(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#15489F]"
                      />
                      {t("Phân bổ phí (Amort Charges → 4881)", "Amort Charges (→ GL 4881)")}
                    </span>
                    <span className="font-mono text-[10px] font-bold">
                      {ucpResult.derived.requiresAmortization
                        ? `Bắt buộc (${ucpResult.derived.amortMonths} kỳ)`
                        : "≤ 30d (Optional)"}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BankingField
                    label={t(`Phí mở L/C (Open charge — ${currency})`, `Open Charge (${currency})`)}
                    helperText={amortCharges ? "Hạch toán Có 4881 (Chờ phân bổ)" : "Hạch toán Có 7113 (Thu ngay)"}
                  >
                    <input
                      type="number"
                      min="0"
                      step="10"
                      disabled={waiveCharges}
                      value={openChargeInput}
                      onChange={(e) => setOpenChargeInput(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold disabled:bg-slate-100"
                    />
                  </BankingField>

                  <BankingField
                    label={t(`Điện phí (Cable charge — ${currency})`, `Cable Charge (${currency})`)}
                    helperText="Hạch toán Có 7119 (GL_INC_CABLE)"
                  >
                    <input
                      type="number"
                      min="0"
                      step="5"
                      disabled={waiveCharges}
                      value={cableChargeInput}
                      onChange={(e) => setCableChargeInput(e.target.value)}
                      className="font-num w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-right text-xs font-bold disabled:bg-slate-100"
                    />
                  </BankingField>

                  <BankingField
                    label={t("VAT đầu ra 10% (4531)", "Output VAT 10% (4531)")}
                    state="synced"
                    syncBadge="AUTO"
                  >
                    <input
                      type="text"
                      readOnly
                      value={formatMoney(ucpResult.derived.vatMinor, currency)}
                      className="font-num w-full rounded-[5px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-right text-xs font-bold text-[#0E326F]"
                    />
                  </BankingField>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BankingField label={t("Tài khoản thu phí (Charge Acct)", "Charge Account")}>
                    <select
                      value={chargeAccountId}
                      onChange={(e) => setChargeAccountId(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      {eligibleCasaAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.accountNo} ({formatMoney(acc.availableBalanceMinor, acc.currency)})
                        </option>
                      ))}
                    </select>
                  </BankingField>

                  <BankingField label={t("Ghi chú thu phí", "Charge Remarks")}>
                    <input
                      type="text"
                      value={chargeRemarks}
                      onChange={(e) => setChargeRemarks(e.target.value)}
                      className="w-full rounded-[5px] border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </BankingField>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Live UCP 600 Alerts + Escalation + Live GL + SWIFT MT700/MT740 */}
        <div className="flex flex-col space-y-3 lg:col-span-5">
          {/* UCP 600 Violations Banner */}
          {(criticalViolations.length > 0 || warningViolations.length > 0) && (
            <div
              className={`rounded-[6px] border px-3.5 py-2.5 text-xs ${
                criticalViolations.length > 0
                  ? "border-red-200 bg-[#FEF2F2] text-[#C5050C]"
                  : "border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              <div className="font-display flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {criticalViolations.length > 0
                  ? t(`Vi phạm UCP 600 (${criticalViolations.length} lỗi chặn gửi)`, `UCP 600 Blocking Errors (${criticalViolations.length})`)
                  : t(`Cảnh báo UCP 600 (${warningViolations.length})`, `UCP 600 Warnings (${warningViolations.length})`)}
              </div>
              <div className="mt-1 space-y-1 text-[11px]">
                {ucpResult.violations.map((v, i) => (
                  <div key={i}>
                    • <strong className="font-mono">[{v.code}]</strong>{" "}
                    {locale === "en" ? v.messageEn : v.messageVi}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* L3 Escalation Notice */}
          {escalation.requiresDirector && (
            <div className="rounded-[6px] border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
              <div className="font-display flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0 text-indigo-700" />
                {t("Tự động Escalate lên Giám đốc CN (L3) sau bước KSV L2", "Auto-Escalates to Director (L3) after L2 KSV")}
              </div>
              <div className="mt-1 space-y-0.5 text-[11px] text-indigo-800">
                {escalation.reasons.map((r, i) => (
                  <div key={i}>• {r}</div>
                ))}
              </div>
            </div>
          )}

          {/* Switcher: Live GL | SWIFT MT700 | SWIFT MT740 */}
          <div className="flex flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRightTab("GL")}
                  className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold transition ${
                    rightTab === "GL"
                      ? "bg-[#0E326F] text-white"
                      : "text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Live GL
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("MT700")}
                  className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold transition ${
                    rightTab === "MT700"
                      ? "bg-[#0E326F] text-white"
                      : "text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  MT700
                </button>
                {generateMt740Flag && (
                  <button
                    type="button"
                    onClick={() => setRightTab("MT740")}
                    className={`flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-semibold transition ${
                      rightTab === "MT740"
                        ? "bg-indigo-700 text-white"
                        : "text-slate-600 hover:bg-slate-200/70"
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    MT740
                  </button>
                )}
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ring-1 ${
                  glValidation.valid
                    ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                    : "bg-red-50 text-[#C5050C] ring-red-200"
                }`}
              >
                {glValidation.valid ? "Σ DR === Σ CR" : "UNBALANCED"}
              </span>
            </div>

            {rightTab === "GL" ? (
              <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
                {/* A. On-Balance Sheet GL */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-display text-[11px] font-bold tracking-wide text-[#031634] uppercase">
                      {t("A. Bút toán Nội bảng (ON_BALANCE)", "A. On-Balance Sheet")}
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-slate-500">
                      4211 / 4271 / {amortCharges ? "4881" : "7113"} / 7119 / 4531
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-[5px] border border-slate-200">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-[10px] font-bold text-slate-500">
                        <tr>
                          <th className="px-2 py-1.5 text-left">Side</th>
                          <th className="px-2 py-1.5 text-left">GL / Tài khoản</th>
                          <th className="px-2 py-1.5 text-right">{currency}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {onBalanceEntries.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="px-2 py-3 text-center text-slate-400">
                              {t("Không phát sinh ký quỹ / phí nội bảng.", "No on-balance entries.")}
                            </td>
                          </tr>
                        ) : (
                          onBalanceEntries.map((row, idx) => (
                            <tr key={idx}>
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
                                <strong className="font-mono text-[#031634]">{row.glCode}</strong> —{" "}
                                {row.accountLabel}
                              </td>
                              <td className="font-num px-2 py-1.5 text-right font-semibold text-[#212529]">
                                {formatMoney(row.amountMinor, row.currency)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* B. Off-Balance Sheet GL (DR 9211 / CR 9999 per SPEC 05 & SPEC 06) */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-display text-[11px] font-bold tracking-wide text-indigo-900 uppercase">
                      {t("B. Bút toán Ngoại bảng (OFF_BALANCE)", "B. Off-Balance Sheet")}
                    </span>
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700">
                      DR 9211 / CR 9999
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-[5px] border border-indigo-200/80">
                    <table className="w-full text-[11px]">
                      <thead className="bg-indigo-50/70 text-[10px] font-bold text-indigo-800">
                        <tr>
                          <th className="px-2 py-1.5 text-left">Side</th>
                          <th className="px-2 py-1.5 text-left">GL Cam kết</th>
                          <th className="px-2 py-1.5 text-right">{currency}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-indigo-100/70">
                        {offBalanceEntries.map((row, idx) => (
                          <tr key={idx} className="bg-white">
                            <td className="px-2 py-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  row.side === "DEBIT"
                                    ? "bg-indigo-100 text-indigo-800"
                                    : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {row.side === "DEBIT" ? "DR" : "CR"}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-slate-700">
                              <strong className="font-mono text-indigo-900">{row.glCode}</strong> —{" "}
                              {row.accountLabel}
                            </td>
                            <td className="font-num px-2 py-1.5 text-right font-bold text-indigo-950">
                              {formatMoney(row.amountMinor, row.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 bg-[#031634] p-4">
                <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-blue-300">
                  <span>
                    {rightTab === "MT740"
                      ? "SWIFT FIN MT740 — AUTHORIZATION TO REIMBURSE"
                      : "SWIFT FIN MT700 — ISSUE OF A DOCUMENTARY CREDIT"}
                  </span>
                  <span>{rightTab === "MT740" ? "URR 725" : "UCP 600"}</span>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-emerald-300">
                  {rightTab === "MT740" && mt740Preview
                    ? mt740Preview.rawText
                    : mt700Preview.rawText}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Real Issued Import L/C Registry (TradeFinanceDoc from DB) */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <span className="font-display text-xs font-bold text-[#031634] uppercase">
            {t(
              `Danh mục Import L/C đã phát hành chính thức (${issuedDocs.length})`,
              `Issued Import L/C Registry (${issuedDocs.length})`,
            )}
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            TradeFinanceDoc • Live DB
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">L/C Ref</th>
                <th className="px-3 py-2 text-left">Type</th>
                <th className="px-3 py-2 text-left">Applicant</th>
                <th className="px-3 py-2 text-right">Trị giá L/C</th>
                <th className="px-3 py-2 text-right">Dư Ngoại bảng (9211)</th>
                <th className="px-3 py-2 text-left">Expiry / Contingent (+15d)</th>
                <th className="px-3 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {issuedDocs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    {t(
                      "Chưa có Import L/C nào ở trạng thái AUTHORIZED. Hãy lập hồ sơ phía trên và duyệt 3 cấp tại tab QUEUE.",
                      "No authorized Import L/Cs yet. Submit an L/C above and authorize it in QUEUE.",
                    )}
                  </td>
                </tr>
              ) : (
                issuedDocs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono font-bold text-[#15489F]">{doc.docRef}</td>
                    <td className="px-3 py-2 font-mono text-[11px] font-semibold">{doc.subType}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {doc.customer.cifNo} — {doc.customer.fullName}
                    </td>
                    <td className="font-num px-3 py-2 text-right font-semibold">
                      {formatMoney(doc.amountMinor, doc.currency)}
                    </td>
                    <td className="font-num px-3 py-2 text-right font-bold text-indigo-800">
                      {formatMoney(doc.outstandingMinor, doc.currency)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {doc.expiryDate} →{" "}
                      <strong className="text-indigo-700">{doc.contingentExpiryDate}</strong>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                          doc.status === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-800"
                            : doc.status === "EXPIRED_CLOSED"
                              ? "bg-slate-200 text-slate-700"
                              : "bg-red-100 text-[#C5050C]"
                        }`}
                      >
                        {doc.status}
                      </span>
                    </td>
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
