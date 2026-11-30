"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Code2,
  FileText,
  Flag,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  Undo2,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import type { FieldDiscrepancy, SerializedGlEntry, TxStatus } from "@/types/banking";
import type { TransactionSmartDiffResult } from "@/engines/grading/grading-engine";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  PrintableVoucherModal,
  type PrintableSwiftItem,
  type PrintableVoucherData,
} from "@/components/print/PrintableVoucherModal";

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

interface SwiftRecord {
  id: string;
  mtType: string;
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  rawText: string;
  status: string;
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
  attemptId?: string | null;
  scenarioCode?: string | null;
  scenarioTitle?: string | null;
  smartDiff?: TransactionSmartDiffResult;
  payload: Record<string, unknown>;
  glPreview: SerializedGlEntry[];
  escalationReasons: string[];
  creator: { id: string; username: string; fullName: string; role: string };
  checker: { id: string; username: string; fullName: string; role: string } | null;
  director: { id: string; username: string; fullName: string; role: string } | null;
  reviews: ReviewRecord[];
  swiftMessages?: SwiftRecord[];
  updatedAt: string;
}

const TELLER_FIELD_OPTIONS = [
  { path: "narrative", label: "Diễn giải giao dịch (Narrative)" },
  { path: "amountDisplay", label: "Số tiền giao dịch (Amount)" },
  { path: "creditAccountId", label: "Tài khoản Ghi có (Credit Account)" },
  { path: "debitAccountId", label: "Tài khoản Ghi nợ (Debit Account)" },
  { path: "waiveCharges", label: "Miễn phí dịch vụ (Waive Charges)" },
];

const LC_FIELD_OPTIONS = [
  { path: "amountDisplay", label: "Trị giá L/C (:32B: Amount)" },
  { path: "tolerancePlusPct", label: "Dung sai (:39A: Tolerance)" },
  { path: "latestShipmentDate", label: "Ngày giao hàng muộn nhất (:44C:)" },
  { path: "expiryDate", label: "Ngày hết hiệu lực (:31D: Expiry)" },
  { path: "advisingBankBic", label: "NH Thông báo BIC (:57A:)" },
  { path: "provPercent", label: "Tỷ lệ ký quỹ (Prov %)" },
  { path: "amortCharges", label: "Phân bổ phí (Amort Charges 4881)" },
  { path: "waiveCharges", label: "Miễn phí phát hành (Waive Charges)" },
  { path: "goodsDescription", label: "Mô tả hàng hóa (:45A:)" },
];

const TELLER_ERROR_CODES = [
  { code: "INVALID_NARRATIVE", label: "Sai quy chuẩn diễn giải / Thiếu số HĐ" },
  { code: "WRONG_AMOUNT", label: "Sai số tiền so với chứng từ gốc" },
  { code: "WRONG_ACCOUNT", label: "Chọn nhầm số tài khoản khách hàng" },
  { code: "UNAUTHORIZED_WAIVE", label: "Miễn phí chưa có tờ trình phê duyệt" },
];

const LC_ERROR_CODES = [
  { code: "UCP600_EXPIRY", label: "Sai ngày hết hiệu lực :31D: / thiếu 21 ngày xuất trình" },
  { code: "UCP600_SHIPMENT", label: "Sai ngày giao hàng muộn nhất :44C:" },
  { code: "UCP600_AMOUNT_39A", label: "Sai trị giá :32B: hoặc dung sai :39A:" },
  { code: "SWIFT_BIC_ERROR", label: "Sai mã SWIFT BIC NH thông báo / NH bồi hoàn" },
  { code: "SPEC05_AMORT_FEE", label: "Sai cấu hình phân bổ phí 4881 hoặc tỷ lệ ký quỹ" },
  { code: "UCP600_GOODS_45A", label: "Mô tả hàng hóa :45A: không khớp Hợp đồng ngoại thương" },
];

const TTR_FIELD_OPTIONS = [
  { path: "txType", label: "Loại hình TTR (OTC1/OTC2/OTP1)" },
  { path: "amountDisplay", label: "Số tiền chuyển (:33B: / :32A:)" },
  { path: "beneficiaryAccount", label: "Số TK người thụ hưởng (:59A.1:)" },
  { path: "accountWithBankBic", label: "NH thụ hưởng BIC (:57A:)" },
  { path: "chargeBearer", label: "Bên chịu phí (:71A: SHA/OUR/BEN)" },
  { path: "senderToReceiverInfo", label: "Thông tin gửi NH (:72:)" },
  { path: "remittanceInfo", label: "Nội dung thanh toán (:70:)" },
  { path: "waiveCharges", label: "Miễn phí dịch vụ (Waive Charges)" },
];

const TTR_ERROR_CODES = [
  { code: "TTR_59A_MISSING_SLASH", label: "Quên dấu '/' trước số TK/IBAN ở trường :59A.1:" },
  { code: "TTR_WRONG_71A", label: "Chọn sai bên chịu phí SHA/OUR/BEN so với lệnh KH" },
  { code: "TTR_72_PREFIX", label: "Sai tiền tố /REC/, /ACC/, /BNF/ ở trường :72:" },
  { code: "TTR_WRONG_TX_TYPE", label: "Nhầm loại hình chuyển tiền OTC1 / OTC2 / OTP1" },
  { code: "SWIFT_BIC_ERROR", label: "Sai mã SWIFT BIC NH thụ hưởng (:57A:)" },
];

const LC_ISSUE_TYPES = new Set(["ILCP", "ILCD", "ILCA", "ILCM", "ILCS", "ILCU"]);

export function ApprovalQueuePanel() {
  const { session, locale, t, refreshTick, triggerRefresh } = useWorkstation();
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewTab, setPreviewTab] = useState<"GL" | "SWIFT">("GL");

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
  // L/C specific inline fix controls
  const [fixExpiryDate, setFixExpiryDate] = useState("");
  const [fixLatestShipment, setFixLatestShipment] = useState("");
  const [fixAdvisingBic, setFixAdvisingBic] = useState("");
  const [fixProvPercent, setFixProvPercent] = useState("10");
  const [fixTolPlus, setFixTolPlus] = useState("5");
  const [fixAmortCharges, setFixAmortCharges] = useState(true);
  const [fixGoodsDesc, setFixGoodsDesc] = useState("");
  // TTR specific inline fix controls
  const [fixBenAcct, setFixBenAcct] = useState("");
  const [fix57Bic, setFix57Bic] = useState("");
  const [fix71A, setFix71A] = useState<"SHA" | "OUR" | "BEN">("SHA");
  const [fix72Info, setFix72Info] = useState("");
  const [fix70Remit, setFix70Remit] = useState("");

  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [printModal, setPrintModal] = useState<PrintableVoucherData | null>(null);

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
  const isLcIssue =
    selected?.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(selected.txType);
  const isLcOps = selected?.module === "IMPORT_LC" && !isLcIssue;
  const isImportLc = isLcIssue;
  const isTtr = selected?.module === "TTR";

  useEffect(() => {
    setActionMsg(null);
  }, [selected?.id]);

  useEffect(() => {
    if (!selected) return;
    setReviewComment("");
    setDiscrepancies([]);
    setPreviewTab("GL");
    setFixAmount(String(selected.payload.amountDisplay ?? ""));
    setFixNarrative(selected.narrative);
    setFixWaive(selected.waiveCharges);

    if (selected.module === "IMPORT_LC" && LC_ISSUE_TYPES.has(selected.txType)) {
      setNewFieldPath("expiryDate");
      setNewErrorCode("UCP600_EXPIRY");
      setFixExpiryDate(String(selected.payload.expiryDate ?? ""));
      setFixLatestShipment(String(selected.payload.latestShipmentDate ?? ""));
      setFixAdvisingBic(String(selected.payload.advisingBankBic ?? ""));
      setFixProvPercent(String(selected.payload.provPercent ?? 10));
      setFixTolPlus(String(selected.payload.tolerancePlusPct ?? 5));
      setFixAmortCharges(Boolean(selected.payload.amortCharges));
      setFixGoodsDesc(String(selected.payload.goodsDescription ?? ""));
    } else if (selected.module === "TTR") {
      setNewFieldPath("beneficiaryAccount");
      setNewErrorCode("TTR_59A_MISSING_SLASH");
      setFixBenAcct(String(selected.payload.beneficiaryAccount ?? ""));
      setFix57Bic(String(selected.payload.accountWithBankBic ?? ""));
      setFix71A((selected.payload.chargeBearer as "SHA" | "OUR" | "BEN") ?? "SHA");
      setFix72Info(String(selected.payload.senderToReceiverInfo ?? ""));
      setFix70Remit(String(selected.payload.remittanceInfo ?? ""));
    } else {
      setNewFieldPath("narrative");
      setNewErrorCode("INVALID_NARRATIVE");
    }
  }, [selected?.id, selected?.version, selected?.status]);

  if (!session) return null;

  const role = session.user.role;
  const ksvLimit = BigInt(session.classroom.ksvApprovalLimitMinor);
  const selectedExceedsL2 =
    selected !== null &&
    (selected.escalationReasons.length > 0 ||
      BigInt(selected.amountVndEquivMinor) > ksvLimit ||
      selected.waiveCharges);

  const latestRevertReview = selected?.reviews.find((r) => r.action === "REVERT") ?? null;
  const revertedFields = new Set(
    (latestRevertReview?.discrepancies ?? []).map((d) => d.fieldPath),
  );
  const flaggedInDraft = new Set(discrepancies.map((d) => d.fieldPath));

  const fieldOptions = isTtr
    ? TTR_FIELD_OPTIONS
    : isImportLc || isLcOps
      ? LC_FIELD_OPTIONS
      : TELLER_FIELD_OPTIONS;
  const errorCodeOptions = isTtr
    ? TTR_ERROR_CODES
    : isImportLc || isLcOps
      ? LC_ERROR_CODES
      : TELLER_ERROR_CODES;

  function addDiscrepancy(
    overridePath?: string,
    overrideCode?: string,
    overrideLabel?: string,
    overrideComment?: string,
  ) {
    const path = overridePath ?? newFieldPath;
    const code = overrideCode ?? newErrorCode;
    const fieldMeta = fieldOptions.find((f) => f.path === path);
    const errMeta = errorCodeOptions.find((e) => e.code === code);
    setDiscrepancies((prev) => [
      ...prev,
      {
        fieldPath: path,
        fieldLabel: overrideLabel ?? fieldMeta?.label ?? path,
        errorCode: code,
        severity: "CRITICAL",
        comment:
          overrideComment ||
          (!overridePath && newFieldComment.trim()) ||
          errMeta?.label ||
          "Sai thông tin nghiệp vụ so với chứng từ gốc",
      },
    ]);
    if (!overridePath) setNewFieldComment("");
  }

  async function runAction(action: "APPROVE" | "REVERT" | "RESUBMIT" | "REVERSE") {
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
        body.updatedPayload = isImportLc
          ? {
              amountDisplay: Number(fixAmount),
              waiveCharges: fixWaive,
              expiryDate: fixExpiryDate,
              latestShipmentDate: fixLatestShipment,
              advisingBankBic: fixAdvisingBic.toUpperCase(),
              provPercent: Number(fixProvPercent) || 0,
              tolerancePlusPct: Number(fixTolPlus) || 0,
              amortCharges: fixAmortCharges,
              goodsDescription: fixGoodsDesc,
            }
          : isTtr
            ? {
                amountDisplay: Number(fixAmount),
                waiveCharges: fixWaive,
                beneficiaryAccount: fixBenAcct,
                accountWithBankBic: fix57Bic.toUpperCase(),
                chargeBearer: fix71A,
                senderToReceiverInfo: fix72Info,
                remittanceInfo: fix70Remit,
              }
            : {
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
              ? ` (Đã ghi ${data.transaction.postedGlCount} bút toán vào Sổ cái GL Nội/Ngoại bảng)`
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
    (role === "DIRECTOR_L3" && selected?.status === "PENDING_L3") ||
    (role === "ADMIN" &&
      (selected?.status === "PENDING_L3" || selected?.status === "PENDING_L2"));
  const canDirectorReverse =
    (role === "DIRECTOR_L3" || role === "ADMIN") &&
    selected?.status === "AUTHORIZED" &&
    selected.module !== "EOD";
  const canTellerFix =
    (role === "TELLER_L1" || role === "ADMIN") && selected?.status === "REVERTED";
  const canFlagFields = canKsvAct || canDirectorApprove;

  const inspectRows = selected
    ? isImportLc
      ? [
          {
            path: "lcType",
            code: "UCP600_AMOUNT_39A",
            label: "Loại L/C & :41D: Available By",
            value: `${String(selected.payload.lcType ?? selected.txType)} • BY ${String(selected.payload.availableBy ?? "PAYMENT")}`,
          },
          {
            path: "applicant",
            code: "UCP600_GOODS_45A",
            label: "Applicant (:50:) → Beneficiary (:59:)",
            value: `${String(selected.payload.applicantName ?? "")} → ${String(selected.payload.beneficiaryName ?? "")}`,
          },
          {
            path: "advisingBankBic",
            code: "SWIFT_BIC_ERROR",
            label: "NH Thông báo (:57A:) / MT740",
            value: `${String(selected.payload.advisingBankBic ?? "")}${selected.payload.generateMt740 ? ` • MT740 (${String(selected.payload.reimbursingBankBic ?? "")})` : " • No MT740"}`,
          },
          {
            path: "amountDisplay",
            code: "UCP600_AMOUNT_39A",
            label: "Trị giá L/C (:32B:) & Quy đổi",
            value: `${formatMoney(selected.amountMinor, selected.currency)} (≈ ${formatMoney(selected.amountVndEquivMinor, "VND")})`,
          },
          {
            path: "tolerancePlusPct",
            code: "UCP600_AMOUNT_39A",
            label: "Dung sai (:39A:) & Cam kết Ngoại bảng",
            value: `+${String(selected.payload.tolerancePlusPct ?? 0)}% / -${String(selected.payload.toleranceMinusPct ?? 0)}% • OB 9211: ${formatMoney(String(selected.payload.offBalanceCommitmentMinor ?? selected.amountMinor), selected.currency)}`,
          },
          {
            path: "latestShipmentDate",
            code: "UCP600_SHIPMENT",
            label: "Ngày giao hàng muộn nhất (:44C:)",
            value: String(selected.payload.latestShipmentDate ?? "—"),
          },
          {
            path: "expiryDate",
            code: "UCP600_EXPIRY",
            label: "Ngày hết hạn (:31D:) & Contingent (+15d)",
            value: `${String(selected.payload.expiryDate ?? "—")} (${String(selected.payload.expiryPlace ?? "")}) • Contingent: ${String(selected.payload.contingentExpiryDate ?? "—")}`,
          },
          {
            path: "provPercent",
            code: "SPEC05_AMORT_FEE",
            label: "Ký quỹ (Prov %) & Rủi ro TD (Loan Principal)",
            value: `${String(selected.payload.provPercent ?? 0)}% (${formatMoney(String(selected.payload.marginAmountMinor ?? "0"), selected.currency)}) • Loan Principal: ${formatMoney(String(selected.payload.loanPrincipalMinor ?? "0"), selected.currency)}`,
          },
          {
            path: "amortCharges",
            code: "SPEC05_AMORT_FEE",
            label: "Phân bổ phí (Amort) & Miễn phí",
            value: `${selected.payload.amortCharges ? "Amort YES (GL 4881)" : "Amort NO (GL 7113)"} • ${selected.waiveCharges ? "WAIVE FEE (L3)" : `Total Charge: ${formatMoney(String(selected.payload.totalChargeMinor ?? "0"), selected.currency)}`}`,
          },
          {
            path: "goodsDescription",
            code: "UCP600_GOODS_45A",
            label: "Mô tả hàng hóa (:45A:)",
            value: String(selected.payload.goodsDescription ?? ""),
          },
        ]
      : isTtr
        ? [
            {
              path: "txType",
              code: "TTR_WRONG_TX_TYPE",
              label: "Loại hình TTR & Mã phí",
              value: `${selected.txType} (${String(selected.payload.customerType ?? "")}) • ${String(selected.payload.commissionCode ?? "TTCABLE")}`,
            },
            {
              path: "amountDisplay",
              code: "WRONG_AMOUNT",
              label: "Trị giá (:33B:) & Thực chuyển Nostro (:32A:)",
              value: `${formatMoney(selected.amountMinor, selected.currency)} • 32A: ${formatMoney(String(selected.payload.interbankSettle32AMinor ?? selected.amountMinor), selected.currency)}`,
            },
            {
              path: "beneficiaryAccount",
              code: "TTR_59A_MISSING_SLASH",
              label: "Người thụ hưởng (:59A.1: & :59:)",
              value: `${String(selected.payload.beneficiaryAccount ?? "—")} — ${String(selected.payload.beneficiaryName ?? "")}`,
            },
            {
              path: "accountWithBankBic",
              code: "SWIFT_BIC_ERROR",
              label: "NH thụ hưởng (:57A:) & Nostro (:53A:)",
              value: `${String(selected.payload.accountWithBankBic ?? selected.payload.receiverBic ?? "—")} • Nostro: ${String(selected.payload.creditNostroAccountNo ?? "—")}`,
            },
            {
              path: "chargeBearer",
              code: "TTR_WRONG_71A",
              label: "Bên chịu phí (:71A:) & Phí + VAT 10%",
              value: `${String(selected.payload.chargeBearer ?? "SHA")} • Total Fee: ${formatMoney(String(selected.payload.totalFeeWithVatMinor ?? "0"), selected.currency)}`,
            },
            {
              path: "senderToReceiverInfo",
              code: "TTR_72_PREFIX",
              label: "Thông tin gửi NH (:72:) & Nội dung (:70:)",
              value: `${String(selected.payload.senderToReceiverInfo ?? "—")} | ${String(selected.payload.remittanceInfo ?? selected.payload.narrative79 ?? selected.narrative)}`,
            },
          ]
        : isLcOps
          ? [
              {
                path: "lcRef",
                code: "UCP600_AMOUNT_39A",
                label: "Hồ sơ L/C gốc & Nghiệp vụ",
                value: `${String(selected.payload.lcRef ?? selected.txRef)} • ${selected.txType}`,
              },
              {
                path: "amountDisplay",
                code: "UCP600_AMOUNT_39A",
                label: "Giá trị nghiệp vụ / Quy đổi",
                value: `${formatMoney(selected.amountMinor, selected.currency)} (≈ ${formatMoney(selected.amountVndEquivMinor, "VND")})`,
              },
              ...(selected.payload.amountCreditedMinor
                ? [
                    {
                      path: "amountCredited",
                      code: "SPEC05_AMORT_FEE",
                      label: "Số tiền thực chuyển (MT202 :32A: / MT756 :33A:)",
                      value: `${formatMoney(String(selected.payload.amountCreditedMinor), selected.currency)} • Xuất ngoại bảng: ${formatMoney(String(selected.payload.offBalanceReleaseMinor ?? "0"), selected.currency)}`,
                    },
                  ]
                : []),
              ...(selected.payload.traceDate
                ? [
                    {
                      path: "traceDate",
                      code: "UCP600_EXPIRY",
                      label: "Trace Date (5 ngày làm việc UCP 600) & Trạng thái BCT",
                      value: `${String(selected.payload.traceDate)} • ${selected.payload.isClean ? "HỢP LỆ (No Discrepancies)" : `BẤT HỢP LỆ (${((selected.payload.allDiscrepancies as string[] | undefined) ?? []).length} lỗi → MT734)`}`,
                    },
                  ]
                : []),
              {
                path: "narrative",
                code: "INVALID_NARRATIVE",
                label: "Diễn giải nghiệp vụ",
                value: selected.narrative,
              },
            ]
          : [
          {
            path: "amountDisplay",
            code: "WRONG_AMOUNT",
            label: t("Số tiền giao dịch (Amount)", "Transaction Amount"),
            value: `${formatMoney(selected.amountMinor, selected.currency)} (≈ ${formatMoney(selected.amountVndEquivMinor, "VND")})`,
          },
          ...(selected.payload.debitAccountNo
            ? [
                {
                  path: "debitAccountId",
                  code: "WRONG_ACCOUNT",
                  label: t("Tài khoản Ghi nợ (DR Account)", "Debit Account"),
                  value: String(selected.payload.debitAccountNo),
                },
              ]
            : []),
          {
            path: "creditAccountId",
            code: "WRONG_ACCOUNT",
            label: t("Tài khoản Ghi có (CR Account)", "Credit Account"),
            value: String(selected.payload.creditAccountNo ?? "—"),
          },
          {
            path: "waiveCharges",
            code: "UNAUTHORIZED_WAIVE",
            label: t("Miễn phí dịch vụ (Waive Charges)", "Waive Charges"),
            value: selected.waiveCharges ? "YES (Escalation L3)" : "NO (Standard Fee)",
          },
          {
            path: "narrative",
            code: "INVALID_NARRATIVE",
            label: t("Diễn giải giao dịch (Narrative)", "Transaction Narrative"),
            value: selected.narrative,
          },
        ]
    : [];

  const swiftPreviewEntries = Object.entries(
    (selected?.payload.swiftPreview as Record<
      string,
      {
        mtType?: string;
        senderBic?: string;
        receiverBic?: string;
        senderRef?: string;
        rawText?: string;
      } | null | undefined
    >) ?? {},
  ).filter(([, v]) => Boolean(v?.rawText));
  const hasSwift =
    Boolean(selected?.swiftMessages && selected.swiftMessages.length > 0) ||
    swiftPreviewEntries.length > 0;

  function openPrintModal(mode: "VOUCHER" | "SWIFT") {
    if (!selected || !session) return;
    const swiftItems: PrintableSwiftItem[] =
      selected.swiftMessages && selected.swiftMessages.length > 0
        ? selected.swiftMessages.map((m) => ({
            mtType: m.mtType,
            senderBic: m.senderBic,
            receiverBic: m.receiverBic,
            senderRef: m.senderRef,
            rawText: m.rawText,
            status: m.status,
          }))
        : swiftPreviewEntries.map(([key, item]) => ({
            mtType: item?.mtType ?? key.toUpperCase(),
            senderBic: item?.senderBic ?? "TDTUVNVXXXX",
            receiverBic: item?.receiverBic ?? "CORRESPONDENT",
            senderRef: item?.senderRef ?? selected.txRef,
            rawText: item?.rawText ?? "",
            status: "PREVIEW (CHƯA PHÁT ĐIỆN)",
          }));

    setPrintModal({
      mode,
      branchName: session.classroom.branchName,
      branchCode: session.classroom.branchCode,
      classroomCode: session.classroom.code,
      businessDate: session.classroom.businessDate,
      txRef: selected.txRef,
      module: selected.module,
      txType: selected.txType,
      status: selected.status,
      version: selected.version,
      currency: selected.currency,
      amountMinor: selected.amountMinor,
      amountVndEquivMinor: selected.amountVndEquivMinor,
      valueDate: selected.valueDate,
      narrative: selected.narrative,
      creatorName: selected.creator.fullName,
      creatorUsername: selected.creator.username,
      checkerName: selected.checker?.fullName ?? null,
      checkerUsername: selected.checker?.username ?? null,
      directorName: selected.director?.fullName ?? null,
      directorUsername: selected.director?.username ?? null,
      requiresL3: selectedExceedsL2,
      glEntries: selected.glPreview,
      swiftMessages: swiftItems,
    });
  }

  const ucpWarnings = (selected?.payload.ucpViolations as
    | Array<{ code: string; severity: string; messageVi: string }>
    | undefined) ?? [];

  const onBalPreview = selected?.glPreview.filter((e) => e.ledgerType === "ON_BALANCE") ?? [];
  const offBalPreview = selected?.glPreview.filter((e) => e.ledgerType === "OFF_BALANCE") ?? [];

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-slate-200 bg-white px-4 py-2.5 shadow-xs">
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
              className={`rounded-[5px] px-2.5 py-1 text-xs font-semibold transition ${
                statusFilter === f.key
                  ? "bg-[#0E326F] text-white shadow-xs"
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
          className="flex items-center gap-1.5 rounded-[5px] border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("Làm mới", "Refresh")}
        </button>
      </div>

      {/* Master-Detail Workbench */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Queue List */}
        <div className="overflow-y-auto rounded-[6px] border border-slate-200 bg-white shadow-xs lg:col-span-5">
          <div className="font-display border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] font-bold tracking-wide text-[#031634] uppercase">
            {t(`Danh sách Giao dịch (${txs.length})`, `Transaction Queue (${txs.length})`)}
          </div>
          <div className="divide-y divide-slate-100">
            {txs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                {t("Không có giao dịch nào trong bộ lọc này.", "No transactions in this view.")}
              </div>
            ) : (
              txs.map((tx) => {
                const isSelected = selected?.id === tx.id;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setSelectedId(tx.id)}
                    className={`w-full border-l-2 px-4 py-3 text-left transition ${
                      isSelected
                        ? "border-l-[#15489F] bg-[#15489F]/[0.05]"
                        : "border-l-transparent hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#031634]">
                          {tx.txRef}
                        </span>
                        <span className="rounded bg-slate-200 px-1 font-mono text-[10px] font-semibold text-slate-600">
                          v{tx.version}
                        </span>
                        {tx.module === "IMPORT_LC" && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-indigo-800">
                            MT700
                          </span>
                        )}
                      </div>
                      <StatusBadge status={tx.status} locale={locale} />
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between">
                      <span className="text-[11px] font-medium text-slate-500">
                        {tx.module} • {tx.txType}
                      </span>
                      <span className="font-num text-sm font-bold text-[#212529]">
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

        {/* Right: 3-Tier Inspection & Smart Diff Tra soát Panel */}
        <div className="overflow-y-auto rounded-[6px] border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
          {!selected ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              {t(
                "Chọn một giao dịch để kiểm soát & tra soát.",
                "Select a transaction to inspect.",
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-base font-bold text-[#031634]">
                      {selected.txRef}
                    </h2>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                      Version {selected.version}
                    </span>
                    <StatusBadge status={selected.status} locale={locale} size="md" />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Maker: <strong className="text-[#212529]">{selected.creator.fullName}</strong> •
                    Value Date: <span className="font-mono">{selected.valueDate}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-num text-lg font-bold text-[#031634]">
                    {formatMoney(selected.amountMinor, selected.currency)}
                  </div>
                  <div className="font-num text-[11px] text-slate-500">
                    ≈ {formatMoney(selected.amountVndEquivMinor, "VND")}
                  </div>
                </div>
              </div>

              {/* 3-Tier Approval Stepper */}
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-[5px] border border-emerald-200 bg-emerald-50 p-2">
                  <div className="font-display font-bold text-emerald-800">1. Teller (L1)</div>
                  <div className="truncate font-mono text-[10px] text-emerald-700">
                    {selected.creator.username} (v{selected.version})
                  </div>
                </div>
                <div
                  className={`rounded-[5px] border p-2 ${
                    selected.checker
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : selected.status === "PENDING_L2"
                        ? "border-amber-400 bg-amber-50 text-amber-900"
                        : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
                >
                  <div className="font-display font-bold">2. KSV (L2)</div>
                  <div className="truncate font-mono text-[10px]">
                    {selected.checker
                      ? selected.checker.username
                      : t("Đang chờ kiểm soát", "Awaiting L2")}
                  </div>
                </div>
                <div
                  className={`rounded-[5px] border p-2 ${
                    selected.director
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : selected.status === "PENDING_L3"
                        ? "border-indigo-400 bg-indigo-50 text-indigo-900"
                        : selectedExceedsL2
                          ? "border-indigo-200 bg-indigo-50/40 text-indigo-700"
                          : "border-slate-200 bg-slate-50 text-slate-400"
                  }`}
                >
                  <div className="font-display font-bold">3. Giám đốc (L3)</div>
                  <div className="truncate font-mono text-[10px]">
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
                  className={`rounded-[5px] border px-3 py-2 text-xs font-medium ${
                    actionMsg.type === "ok"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-[#FEF2F2] text-[#C5050C]"
                  }`}
                >
                  {actionMsg.text}
                </div>
              )}

              {/* Escalation Alert */}
              {selected.escalationReasons.length > 0 && (
                <div className="rounded-[5px] border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                  <div className="font-display flex items-center gap-1.5 font-bold">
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

              {/* Auto UCP 600 Rule Engine Warnings */}
              {ucpWarnings.length > 0 && (
                <div className="rounded-[5px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <div className="font-display flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    {t("Cảnh báo tự động từ UCP 600 Rule Engine", "Automated UCP 600 Rule Warnings")}
                  </div>
                  {ucpWarnings.map((w, idx) => (
                    <div key={idx} className="mt-1 text-[11px]">
                      • <strong className="font-mono">[{w.code}]</strong> {w.messageVi}
                    </div>
                  ))}
                </div>
              )}

              {/* Automated 2-Layer Smart Diff Inspector (SPEC 06 §3.1) */}
              {selected.smartDiff &&
                (selected.smartDiff.layer1Violations.length > 0 ||
                  selected.smartDiff.layer2FieldDiffs.length > 0) && (
                  <div className="space-y-2.5 rounded-[6px] border border-indigo-200 bg-indigo-50/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldAlert className="h-4 w-4 text-[#0E326F]" />
                        <span className="font-display text-xs font-bold text-[#031634]">
                          {t("Smart Diff Tự động 2 Lớp (SPEC 06)", "2-Layer Auto Smart Diff")}
                        </span>
                        {selected.scenarioCode && (
                          <span className="rounded bg-[#0E326F] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            {selected.scenarioCode}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] font-bold">
                        {selected.smartDiff.summary.criticalCount > 0 && (
                          <span className="rounded bg-[#C5050C] px-1.5 py-0.5 text-white">
                            {selected.smartDiff.summary.criticalCount} CRITICAL
                          </span>
                        )}
                        {selected.smartDiff.summary.mismatchCount > 0 && (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[#C5050C]">
                            {selected.smartDiff.summary.mismatchCount} MISMATCH
                          </span>
                        )}
                        {selected.smartDiff.summary.missingCount > 0 && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                            {selected.smartDiff.summary.missingCount} MISSING
                          </span>
                        )}
                        {selected.smartDiff.summary.matchCount > 0 && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800">
                            {selected.smartDiff.summary.matchCount} MATCH
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Layer 1 Static Rule Violations */}
                    {selected.smartDiff.layer1Violations.length > 0 && (
                      <div className="space-y-1.5">
                        {selected.smartDiff.layer1Violations.map((v, idx) => (
                          <div
                            key={`${v.code}-${idx}`}
                            className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                              v.severity === "CRITICAL"
                                ? "border-red-200 bg-red-50 text-[#C5050C]"
                                : "border-amber-200 bg-amber-50 text-amber-900"
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="mr-1.5 font-mono text-[10px] font-bold">
                                [{v.code}]
                              </span>
                              <span>{t(v.messageVi, v.messageEn)}</span>
                            </div>
                            {canFlagFields && !flaggedInDraft.has(v.fieldPath) && (
                              <button
                                type="button"
                                onClick={() =>
                                  addDiscrepancy(v.fieldPath, v.code, v.fieldPath, v.messageVi)
                                }
                                className="shrink-0 rounded border border-red-300 bg-white px-2 py-0.5 text-[10px] font-bold text-[#C5050C] hover:bg-red-50"
                              >
                                + {t("Gắn lỗi", "Flag")}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Layer 2 Scenario Expected Diff Table */}
                    {selected.smartDiff.layer2FieldDiffs.length > 0 && (
                      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left">{t("Trường kịch bản", "Scenario Field")}</th>
                              <th className="px-2.5 py-1.5 text-left">{t("Sinh viên nhập", "Actual")}</th>
                              <th className="px-2.5 py-1.5 text-left">
                                {selected.smartDiff.expectedRevealed
                                  ? t("Đáp án chuẩn", "Expected")
                                  : t("Đáp án (Đã khóa)", "Expected (Locked)")}
                              </th>
                              <th className="px-2.5 py-1.5 text-right">{t("Trạng thái / Gắn lỗi", "Status / Flag")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selected.smartDiff.layer2FieldDiffs.map((d, idx) => (
                              <tr
                                key={`${d.fieldPath}-${idx}`}
                                className={
                                  d.status === "MATCH"
                                    ? "bg-white"
                                    : d.status === "MISMATCH"
                                      ? "bg-[#FEF2F2]"
                                      : "bg-amber-50/70"
                                }
                              >
                                <td className="px-2.5 py-1.5 font-medium text-slate-700">
                                  {t(d.labelVi, d.labelEn)}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px] font-semibold">
                                  {d.actualValue === null ? "—" : String(d.actualValue)}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px]">
                                  {selected.smartDiff?.expectedRevealed ? (
                                    <span className="font-semibold text-emerald-700">
                                      {d.expectedValue === null ? "—" : String(d.expectedValue)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 italic">Hidden</span>
                                  )}
                                </td>
                                <td className="px-2.5 py-1.5 text-right">
                                  {d.status === "MATCH" ? (
                                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                                      MATCH
                                    </span>
                                  ) : canFlagFields && !flaggedInDraft.has(d.fieldPath) ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        addDiscrepancy(
                                          d.fieldPath,
                                          d.errorCode,
                                          t(d.labelVi, d.labelEn),
                                          d.hintVi,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 rounded bg-[#C5050C] px-2 py-0.5 font-mono text-[10px] font-bold text-white hover:bg-red-800"
                                    >
                                      <Flag className="h-2.5 w-2.5" />
                                      + {t("Gắn lỗi", "Flag")} ({d.status})
                                    </button>
                                  ) : (
                                    <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#C5050C]">
                                      {d.status}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

              {/* Smart Diff Field-by-Field Inspection Table */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-display text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                    {isImportLc
                      ? t("Bảng tra soát Smart Diff — Import L/C (UCP 600 / MT700)", "Smart Diff Audit — Import L/C")
                      : t("Bảng đối chiếu Smart Diff từng trường (Field Audit)", "Smart Diff Field Audit")}
                  </span>
                  {canFlagFields && (
                    <span className="text-[10px] text-slate-500">
                      {t("Bấm cờ để gắn lỗi tra soát", "Click flag to mark discrepancy")}
                    </span>
                  )}
                </div>
                <div className="overflow-hidden rounded-[6px] border border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-1.5 text-left">{t("Trường dữ liệu", "Field")}</th>
                        <th className="px-3 py-1.5 text-left">{t("Giá trị Maker nhập", "Maker Value")}</th>
                        <th className="px-3 py-1.5 text-right">{t("Tra soát", "Audit")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {inspectRows.map((row) => {
                        const isFlagged =
                          flaggedInDraft.has(row.path) || revertedFields.has(row.path);
                        return (
                          <tr
                            key={row.path}
                            className={isFlagged ? "bg-[#FEF2F2]" : "bg-white hover:bg-slate-50"}
                          >
                            <td className="px-3 py-2 font-medium text-slate-600">{row.label}</td>
                            <td className="break-words px-3 py-2 font-mono text-[11px] font-semibold text-[#212529]">
                              {row.value}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {isFlagged ? (
                                <span className="inline-flex items-center gap-1 rounded bg-[#C5050C] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                  <Flag className="h-2.5 w-2.5" />
                                  {t("LỖI", "FLAGGED")}
                                </span>
                              ) : canFlagFields ? (
                                <button
                                  type="button"
                                  onClick={() => addDiscrepancy(row.path, row.code)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:border-[#C5050C] hover:bg-[#FEF2F2] hover:text-[#C5050C]"
                                >
                                  <Flag className="h-2.5 w-2.5" />
                                  {t("Gắn lỗi", "Flag")}
                                </button>
                              ) : (
                                <span className="font-mono text-[10px] text-emerald-700">OK</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Live GL Preview (On/Off-Balance split) & SWIFT Preview Tabs */}
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPreviewTab("GL")}
                      className={`flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-bold ${
                        previewTab === "GL"
                          ? "bg-[#0E326F] text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      <FileText className="h-3 w-3" />
                      {t("Bút toán GL Nội/Ngoại bảng", "GL Entries Preview")}
                    </button>
                    {hasSwift && (
                      <button
                        type="button"
                        onClick={() => setPreviewTab("SWIFT")}
                        className={`flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-bold ${
                          previewTab === "SWIFT"
                            ? "bg-indigo-700 text-white"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        <Code2 className="h-3 w-3" />
                        SWIFT FIN ({selected.swiftMessages?.length ? selected.swiftMessages[0].status : "PREVIEW"})
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openPrintModal("VOUCHER")}
                      className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#031634] hover:border-[#15489F] hover:text-[#15489F]"
                    >
                      <Printer className="h-3 w-3" />
                      {t("In Phiếu Hạch toán", "Print Voucher")}
                    </button>
                    {hasSwift && (
                      <button
                        type="button"
                        onClick={() => openPrintModal("SWIFT")}
                        className="flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                      >
                        <Printer className="h-3 w-3" />
                        {t("In / Tải SWIFT", "Print / Export SWIFT")}
                      </button>
                    )}
                  </div>
                </div>

                {previewTab === "GL" ? (
                  <div className="space-y-2.5">
                    {onBalPreview.length > 0 && (
                      <table className="w-full overflow-hidden rounded-[6px] border border-slate-200 text-xs">
                        <thead className="bg-slate-50 text-[10px] text-slate-500">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">ON-BAL</th>
                            <th className="px-2.5 py-1.5 text-left">GL / Tài khoản</th>
                            <th className="px-2.5 py-1.5 text-right">Số tiền</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {onBalPreview.map((e, i) => (
                            <tr key={i}>
                              <td className="px-2.5 py-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    e.side === "DEBIT"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-[#15489F]/10 text-[#0E326F]"
                                  }`}
                                >
                                  {e.side === "DEBIT" ? "DR" : "CR"}
                                </span>
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                                <strong>{e.glCode}</strong> — {e.accountLabel}
                              </td>
                              <td className="font-num px-2.5 py-1.5 text-right font-semibold">
                                {formatMoney(e.amountMinor, e.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {offBalPreview.length > 0 && (
                      <table className="w-full overflow-hidden rounded-[6px] border border-indigo-200 text-xs">
                        <thead className="bg-indigo-50 text-[10px] text-indigo-800">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">OFF-BAL</th>
                            <th className="px-2.5 py-1.5 text-left">GL Ngoại bảng (9xxx)</th>
                            <th className="px-2.5 py-1.5 text-right">Số tiền</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-indigo-100">
                          {offBalPreview.map((e, i) => (
                            <tr key={i}>
                              <td className="px-2.5 py-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    e.side === "DEBIT"
                                      ? "bg-indigo-100 text-indigo-800"
                                      : "bg-slate-200 text-slate-700"
                                  }`}
                                >
                                  {e.side === "DEBIT" ? "DR" : "CR"}
                                </span>
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                                <strong>{e.glCode}</strong> — {e.accountLabel}
                              </td>
                              <td className="font-num px-2.5 py-1.5 text-right font-bold text-indigo-900">
                                {formatMoney(e.amountMinor, e.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 rounded-[6px] bg-[#031634] p-3.5">
                    {selected.swiftMessages && selected.swiftMessages.length > 0 ? (
                      selected.swiftMessages.map((msg) => (
                        <div key={msg.id} className="space-y-1 border-b border-slate-700 pb-2 last:border-b-0">
                          <div className="flex items-center justify-between font-mono text-[10px] text-blue-300">
                            <span>
                              {msg.mtType} • {msg.senderBic} → {msg.receiverBic}
                            </span>
                            <span className="rounded bg-emerald-900/60 px-1.5 py-0.5 text-emerald-300">
                              {msg.status}
                            </span>
                          </div>
                          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-emerald-300">
                            {msg.rawText}
                          </pre>
                        </div>
                      ))
                    ) : (
                      swiftPreviewEntries.map(([key, item]) => (
                        <div key={key} className="space-y-1 border-b border-slate-700 pb-2 last:border-b-0">
                          <div className="font-mono text-[10px] text-blue-300">
                            {item?.mtType ?? key.toUpperCase()} • PREVIEW (Chưa gửi chính thức)
                          </div>
                          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-emerald-300">
                            {item?.rawText}
                          </pre>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* TELLER INLINE FIX WORKBENCH WHEN REVERTED */}
              {canTellerFix && (
                <div className="space-y-3 rounded-[6px] border-2 border-[#C5050C]/50 bg-[#FEF2F2]/70 p-4">
                  <div className="font-display flex items-center gap-2 text-xs font-bold text-[#C5050C]">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    {t(
                      "Giao dịch bị KSV trả về sửa — Khắc phục các trường viền đỏ bên dưới:",
                      "Reverted by Supervisor — Fix flagged fields below:",
                    )}
                  </div>

                  {latestRevertReview && (
                    <div className="space-y-1.5 rounded-[5px] bg-white p-3 text-xs">
                      <div className="font-semibold text-[#C5050C]">
                        Nhận xét từ {latestRevertReview.reviewerName}:{" "}
                        <span className="font-normal text-slate-700">
                          {latestRevertReview.comment || "(Xem chi tiết từng trường)"}
                        </span>
                      </div>
                      {latestRevertReview.discrepancies.map((d, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-red-200 bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#C5050C]"
                        >
                          <strong className="font-mono">[{d.errorCode}]</strong> {d.fieldLabel}:{" "}
                          {d.comment}
                        </div>
                      ))}
                    </div>
                  )}

                  {isImportLc ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Trị giá L/C (:32B: {selected.currency})
                        </label>
                        <input
                          type="number"
                          value={fixAmount}
                          onChange={(e) => setFixAmount(e.target.value)}
                          className={`font-num w-full rounded-[5px] border px-3 py-1.5 text-right text-xs font-bold ${
                            revertedFields.has("amountDisplay")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          NH Thông báo BIC (:57A:)
                        </label>
                        <input
                          type="text"
                          value={fixAdvisingBic}
                          onChange={(e) => setFixAdvisingBic(e.target.value.toUpperCase())}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("advisingBankBic")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Ngày giao hàng muộn nhất (:44C:)
                        </label>
                        <input
                          type="date"
                          value={fixLatestShipment}
                          onChange={(e) => setFixLatestShipment(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("latestShipmentDate")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Ngày hết hiệu lực (:31D:)
                        </label>
                        <input
                          type="date"
                          value={fixExpiryDate}
                          onChange={(e) => setFixExpiryDate(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("expiryDate")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Tỷ lệ ký quỹ (Prov %)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={fixProvPercent}
                          onChange={(e) => setFixProvPercent(e.target.value)}
                          className={`font-num w-full rounded-[5px] border px-3 py-1.5 text-xs font-bold ${
                            revertedFields.has("provPercent")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Dung sai + (:39A: %)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={fixTolPlus}
                          onChange={(e) => setFixTolPlus(e.target.value)}
                          className={`font-num w-full rounded-[5px] border px-3 py-1.5 text-xs font-bold ${
                            revertedFields.has("tolerancePlusPct")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div className="flex items-center gap-4 sm:col-span-2">
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={fixAmortCharges}
                            onChange={(e) => setFixAmortCharges(e.target.checked)}
                          />
                          Amort Charges (GL 4881)
                        </label>
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={fixWaive}
                            onChange={(e) => setFixWaive(e.target.checked)}
                          />
                          Waive Charges (Miễn phí)
                        </label>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Mô tả hàng hóa (:45A:)
                        </label>
                        <input
                          type="text"
                          value={fixGoodsDesc}
                          onChange={(e) => setFixGoodsDesc(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("goodsDescription")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                    </div>
                  ) : isTtr ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Số tiền chuyển ({selected.currency})
                        </label>
                        <input
                          type="number"
                          value={fixAmount}
                          onChange={(e) => setFixAmount(e.target.value)}
                          className="font-num w-full rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-right text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Bên chịu phí (:71A:)
                        </label>
                        <select
                          value={fix71A}
                          onChange={(e) => setFix71A(e.target.value as "SHA" | "OUR" | "BEN")}
                          className="w-full rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-bold"
                        >
                          <option value="SHA">SHA</option>
                          <option value="OUR">OUR</option>
                          <option value="BEN">BEN</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Số TK Người thụ hưởng (:59A.1: bắt buộc /)
                        </label>
                        <input
                          type="text"
                          value={fixBenAcct}
                          onChange={(e) => setFixBenAcct(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("beneficiaryAccount")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          NH thụ hưởng BIC (:57A:)
                        </label>
                        <input
                          type="text"
                          value={fix57Bic}
                          onChange={(e) => setFix57Bic(e.target.value.toUpperCase())}
                          className="w-full rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Thông tin gửi NH (:72: /REC/ /ACC/ /BNF/)
                        </label>
                        <input
                          type="text"
                          value={fix72Info}
                          onChange={(e) => setFix72Info(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("senderToReceiverInfo")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Nội dung thanh toán (:70:)
                        </label>
                        <input
                          type="text"
                          value={fix70Remit}
                          onChange={(e) => setFix70Remit(e.target.value)}
                          className="w-full rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Số tiền ({selected.currency})
                        </label>
                        <input
                          type="number"
                          value={fixAmount}
                          onChange={(e) => setFixAmount(e.target.value)}
                          className={`font-num w-full rounded-[5px] border px-3 py-1.5 text-right text-sm font-bold ${
                            revertedFields.has("amountDisplay")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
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
                        </label>
                        <input
                          type="text"
                          value={fixNarrative}
                          onChange={(e) => setFixNarrative(e.target.value)}
                          className={`w-full rounded-[5px] border px-3 py-1.5 font-mono text-xs ${
                            revertedFields.has("narrative")
                              ? "border-[#C5050C] bg-white ring-2 ring-red-200"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction("RESUBMIT")}
                    className="flex items-center gap-1.5 rounded-[5px] bg-[#15489F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#113B85] disabled:opacity-50"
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
              {canFlagFields && (
                <div className="space-y-3 rounded-[6px] border border-slate-200 bg-slate-50 p-4">
                  <div className="font-display text-xs font-bold text-[#031634]">
                    {t(
                      "Công cụ Kiểm soát & Tra soát lỗi từng trường (Smart Audit Workbench)",
                      "Supervisor / Director Control & Field Discrepancy Workbench",
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <select
                      value={newFieldPath}
                      onChange={(e) => setNewFieldPath(e.target.value)}
                      className="rounded-[5px] border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-4"
                    >
                      {fieldOptions.map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newErrorCode}
                      onChange={(e) => setNewErrorCode(e.target.value)}
                      className="rounded-[5px] border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-4"
                    >
                      {errorCodeOptions.map((e) => (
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
                      className="rounded-[5px] border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3"
                    />
                    <button
                      type="button"
                      onClick={() => addDiscrepancy()}
                      className="flex items-center justify-center rounded-[5px] bg-[#C5050C] px-2 py-1.5 text-xs font-semibold text-white hover:bg-red-800 sm:col-span-1"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {discrepancies.length > 0 && (
                    <div className="space-y-1">
                      {discrepancies.map((d, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded-[5px] border border-red-200 bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#C5050C]"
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
                            className="text-red-400 hover:text-[#C5050C]"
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
                    className="w-full rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("APPROVE")}
                      className={`flex items-center gap-1.5 rounded-[5px] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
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
                      className="flex items-center gap-1.5 rounded-[5px] border border-[#C5050C]/40 bg-white px-4 py-2 text-xs font-semibold text-[#C5050C] hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      {t("Revert (Trả về Teller sửa)", "Revert to Teller")}
                    </button>
                  </div>
                </div>
              )}

              {/* DIRECTOR REVERSE ACTION */}
              {canDirectorReverse && (
                <div className="space-y-2 rounded-[6px] border border-slate-300 bg-slate-50 p-4">
                  <div className="font-display text-xs font-bold text-[#031634]">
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
                      className="flex-1 rounded-[5px] border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("REVERSE")}
                      className="flex items-center gap-1.5 rounded-[5px] bg-[#031634] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0E326F] disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reverse
                    </button>
                  </div>
                </div>
              )}

              {/* Review History */}
              <div>
                <div className="font-display mb-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                  {t("Lịch sử Kiểm soát & Phiên bản (Audit Trail)", "Review & Version History")}
                </div>
                <div className="space-y-1.5">
                  {selected.reviews.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-[5px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="rounded bg-[#0E326F]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0E326F]">
                            {r.action} • v{r.version}
                          </span>{" "}
                          <strong className="text-[#212529]">{r.reviewerName}</strong>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">
                          {new Date(r.createdAt).toLocaleString("vi-VN")}
                        </span>
                      </div>
                      {r.comment && <div className="mt-1 text-slate-600">{r.comment}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <PrintableVoucherModal data={printModal} onClose={() => setPrintModal(null)} />
    </div>
  );
}
