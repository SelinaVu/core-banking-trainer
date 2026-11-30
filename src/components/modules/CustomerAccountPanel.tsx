"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Building2,
  CheckCircle2,
  Eraser,
  Lock,
  PenTool,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  User,
  X,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import {
  createDemoCccdSample,
  extractCccdFromImageFile,
  renderDemoCccdPreviewUrl,
} from "@/lib/cccd-ocr";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface CustomerRow {
  id: string;
  cifNo: string;
  customerType: string;
  shortName: string;
  fullName: string;
  englishName: string | null;
  docType: string;
  docId: string;
  dateOfBirth: string | null;
  address: string;
  englishAddress: string | null;
  phone: string | null;
  email: string | null;
  legalRep: string | null;
  chiefAccountant: string | null;
  ubo: string | null;
  signatureDataUrl: string | null;
  status: string;
  accounts: Array<{
    id: string;
    accountNo: string;
    accountType: string;
    currency: string;
    ledgerBalanceMinor: string;
    availableBalanceMinor: string;
    status: string;
  }>;
}

interface AccountRow {
  id: string;
  accountNo: string;
  accountType: string;
  productLine: string;
  currency: string;
  accountTitle: string;
  bicCode: string | null;
  ledgerBalanceMinor: string;
  blockedMinor: string;
  availableBalanceMinor: string;
  status: string;
  customer: { cifNo: string; fullName: string; customerType: string } | null;
}

export function CustomerAccountPanel({ initialMode }: { initialMode: "CIF" | "ACCOUNT" }) {
  const { session, t, refreshTick, triggerRefresh } = useWorkstation();
  const canCreate =
    session?.user.role === "TELLER_L1" ||
    session?.user.role === "KSV_L2" ||
    session?.user.role === "ADMIN";
  const canApproveAccountAction =
    session?.user.role === "KSV_L2" ||
    session?.user.role === "DIRECTOR_L3" ||
    session?.user.role === "ADMIN";

  const [query, setQuery] = useState("");
  const [accountTypeFilter, setAccountTypeFilter] = useState("ALL");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // ---------------- CREATE CIF MODAL (CIF-IND / CIF-CORP + CIF-SIG + eKYC CCCD) ----------------
  const [cifModalOpen, setCifModalOpen] = useState(false);
  const [cifType, setCifType] = useState<"CORPORATE" | "RETAIL">("RETAIL");
  const [cifFullName, setCifFullName] = useState("");
  const [cifShortName, setCifShortName] = useState("");
  const [cifEnglishName, setCifEnglishName] = useState("");
  const [cifDocType, setCifDocType] = useState<"TAX_ID" | "CCCD" | "PASSPORT">("CCCD");
  const [cifDocId, setCifDocId] = useState("");
  const [cifDateOfBirth, setCifDateOfBirth] = useState("");
  const [cifAddress, setCifAddress] = useState("");
  const [cifEnglishAddress, setCifEnglishAddress] = useState("");
  const [cifPhone, setCifPhone] = useState("");
  const [cifEmail, setCifEmail] = useState("");
  const [cifLegalRep, setCifLegalRep] = useState("");
  const [cifChiefAcct, setCifChiefAcct] = useState("");
  const [cifUbo, setCifUbo] = useState("");
  const [savingCif, setSavingCif] = useState(false);

  // eKYC CCCD Upload + QR/OCR state (Retail only)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cccdPreviewUrl, setCccdPreviewUrl] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<{
    type: "info" | "ok" | "warn" | "err";
    source?: "QR" | "OCR" | "DEMO";
    text: string;
  } | null>(null);
  const [ekycFields, setEkycFields] = useState<Record<string, boolean>>({});
  const [demoVariant, setDemoVariant] = useState<0 | 1>(0);

  // Signature pad canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSignature, setHasSignature] = useState(false);

  // ---------------- CREATE ACCOUNT MODAL (ACC-OPEN / TF-DEP) ----------------
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [accCustomerId, setAccCustomerId] = useState("");
  const [accType, setAccType] = useState<"CASA" | "TF_DEPOSIT" | "SAVING">("TF_DEPOSIT");
  const [accCurrency, setAccCurrency] = useState<"VND" | "USD" | "EUR" | "JPY">("USD");
  const [accTitle, setAccTitle] = useState("");
  const [savingAcc, setSavingAcc] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const custRes = await fetch(`/api/customers?q=${encodeURIComponent(initialMode === "CIF" ? query : "")}`, {
        cache: "no-store",
      });
      if (custRes.ok) {
        const d = await custRes.json();
        const list = (d.customers ?? []) as CustomerRow[];
        setCustomers(list);
        if (list.length > 0) {
          setAccCustomerId((prev) => prev || list[0].id);
        }
      }
      if (initialMode === "ACCOUNT") {
        const params = new URLSearchParams();
        if (query) params.set("q", query);
        if (accountTypeFilter !== "ALL") params.set("type", accountTypeFilter);
        const accRes = await fetch(`/api/accounts?${params.toString()}`, { cache: "no-store" });
        if (accRes.ok) {
          const d = await accRes.json();
          setAccounts((d.accounts ?? []) as AccountRow[]);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [initialMode, query, accountTypeFilter]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  // Signature canvas handlers
  function startDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    drawingRef.current = true;
    ctx.strokeStyle = "#0B1F3A";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
    setHasSignature(true);
  }

  function moveDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
  }

  function endDraw() {
    drawingRef.current = false;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  }

  function clearCccdPreview() {
    if (cccdPreviewUrl && cccdPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(cccdPreviewUrl);
    }
    setCccdPreviewUrl(null);
    setOcrStatus(null);
    setEkycFields({});
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleApplyDemoCccd() {
    const sample = createDemoCccdSample(demoVariant);
    setDemoVariant(demoVariant === 0 ? 1 : 0);
    if (cccdPreviewUrl && cccdPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(cccdPreviewUrl);
    }
    setCccdPreviewUrl(renderDemoCccdPreviewUrl(sample));
    setCifDocType("CCCD");
    setCifDocId(sample.docId);
    setCifFullName(sample.fullName);
    setCifDateOfBirth(sample.dateOfBirth);
    setCifAddress(sample.address);
    setCifPhone(sample.phone);
    setCifEmail(sample.email);
    setEkycFields({
      docId: true,
      fullName: true,
      dateOfBirth: true,
      address: true,
      phone: true,
      email: true,
    });
    setOcrStatus({
      type: "ok",
      source: "DEMO",
      text: `Đã nạp dữ liệu ${sample.label} — vui lòng kiểm tra lại và bấm Lưu & Kích hoạt CIF.`,
    });
  }

  async function handleCccdFileUpload(file: File | null | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setOcrStatus({ type: "err", text: "Vui lòng chọn tệp hình ảnh (JPG, PNG, WEBP) mặt trước CCCD." });
      return;
    }
    if (cccdPreviewUrl && cccdPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(cccdPreviewUrl);
    }
    const preview = URL.createObjectURL(file);
    setCccdPreviewUrl(preview);
    setOcrBusy(true);
    setEkycFields({});
    setOcrStatus({ type: "info", text: "Đang đọc ảnh & quét mã QR trên CCCD..." });

    try {
      const res = await extractCccdFromImageFile(file, (msg) => {
        setOcrStatus({ type: "info", text: msg });
      });

      const filled: Record<string, boolean> = {};
      if (res.data.docId) {
        setCifDocType("CCCD");
        setCifDocId(res.data.docId);
        filled.docId = true;
      }
      if (res.data.fullName) {
        setCifFullName(res.data.fullName);
        filled.fullName = true;
      }
      if (res.data.dateOfBirth) {
        setCifDateOfBirth(res.data.dateOfBirth);
        filled.dateOfBirth = true;
      }
      if (res.data.address) {
        setCifAddress(res.data.address);
        filled.address = true;
      }
      setEkycFields(filled);

      const count = Object.keys(filled).length;
      if (count === 0) {
        setOcrStatus({
          type: "warn",
          source: res.source,
          text: "Không nhận dạng được rõ các trường trên ảnh CCCD (ảnh mờ hoặc bị chói). Vui lòng thử ảnh rõ nét hơn hoặc nhập trực tiếp bên dưới.",
        });
      } else if (res.source === "QR") {
        setOcrStatus({
          type: "ok",
          source: "QR",
          text: `Đã tự động điền ${count}/4 trường từ mã QR CCCD gắn chip (độ chính xác cao). Vui lòng bổ sung SĐT/Email nếu cần.`,
        });
      } else {
        setOcrStatus({
          type: count >= 3 ? "ok" : "warn",
          source: "OCR",
          text: `Đã trích xuất ${count}/4 trường bằng OCR trình duyệt (${res.confidence}%). Vui lòng kiểm tra và chỉnh sửa lại dấu tiếng Việt trước khi lưu.`,
        });
      }
    } catch (err) {
      setOcrStatus({
        type: "err",
        text: err instanceof Error ? err.message : "Không thể xử lý ảnh CCCD. Vui lòng nhập thủ công.",
      });
    } finally {
      setOcrBusy(false);
    }
  }

  async function handleCreateCif(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    setSavingCif(true);
    try {
      const signatureDataUrl =
        hasSignature && canvasRef.current ? canvasRef.current.toDataURL("image/png") : "";
      const isRetail = cifType === "RETAIL";
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerType: cifType,
          fullName: cifFullName,
          shortName: isRetail ? "" : cifShortName,
          englishName: isRetail ? "" : cifEnglishName,
          docType: cifDocType,
          docId: cifDocId,
          dateOfBirth: isRetail ? cifDateOfBirth : "",
          address: cifAddress,
          englishAddress: isRetail ? "" : cifEnglishAddress,
          phone: cifPhone,
          email: cifEmail,
          legalRep: !isRetail ? cifLegalRep : "",
          chiefAccountant: !isRetail ? cifChiefAcct : "",
          ubo: !isRetail ? cifUbo : "",
          signatureDataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error ?? "Mở hồ sơ CIF thất bại." });
        return;
      }
      setBanner({
        type: "ok",
        text: `Đã mở hồ sơ CIF ${data.customer.cifNo} (${data.customer.customerType}) — ${data.customer.fullName}!`,
      });
      setCifModalOpen(false);
      setCifFullName("");
      setCifShortName("");
      setCifEnglishName("");
      setCifDocId("");
      setCifDateOfBirth("");
      setCifAddress("");
      setCifEnglishAddress("");
      setCifPhone("");
      setCifEmail("");
      setCifLegalRep("");
      setCifChiefAcct("");
      setCifUbo("");
      clearCccdPreview();
      setHasSignature(false);
      triggerRefresh();
    } finally {
      setSavingCif(false);
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    setSavingAcc(true);
    try {
      const selectedCust = customers.find((c) => c.id === accCustomerId);
      const fallbackTitle = selectedCust
        ? `${accType === "TF_DEPOSIT" ? "KY QUY TF" : accType} ${accCurrency} - ${selectedCust.shortName}`
        : `${accType} ${accCurrency}`;
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: accCustomerId,
          accountType: accType,
          currency: accCurrency,
          accountTitle: accTitle.trim() || fallbackTitle,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error ?? "Mở tài khoản thất bại." });
        return;
      }
      setBanner({
        type: "ok",
        text: `Đã mở tài khoản ${data.account.accountType} ${data.account.accountNo} (${data.account.currency}) thành công!`,
      });
      setAccModalOpen(false);
      setAccTitle("");
      triggerRefresh();
    } finally {
      setSavingAcc(false);
    }
  }

  async function handleAccountStatus(
    accountId: string,
    accountNo: string,
    action: "BLOCK_DEBIT" | "BLOCK_ALL" | "UNBLOCK" | "CLOSE",
  ) {
    setBanner(null);
    const res = await fetch(`/api/accounts/${accountId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reason: `Thao tác ${action} trên ACC-ENQ` }),
    });
    const data = await res.json();
    if (!res.ok) {
      setBanner({ type: "err", text: `${data.code ? `[${data.code}] ` : ""}${data.error ?? "Cập nhật thất bại."}` });
      return;
    }
    setBanner({
      type: "ok",
      text: `Tài khoản ${accountNo} đã chuyển sang trạng thái ${data.account.status}.`,
    });
    triggerRefresh();
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            {initialMode === "CIF"
              ? t("Quản lý & Tra cứu Hồ sơ Khách hàng (CIF-IND / CIF-CORP / CIF-SIG)", "Customer CIF & Signature Management")
              : t("Quản lý Tài khoản & Số dư (CASA / TF-DEP / Nostro)", "Account & TF Margin Management")}
          </h1>
          <p className="text-xs text-slate-500">
            Fastpath:{" "}
            <span className="font-mono font-semibold text-sky-700">
              {initialMode === "CIF" ? "CIF-ENQ / CIF-IND / CIF-CORP" : "ACC-ENQ / ACC-OPEN / TF-DEP"}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {initialMode === "ACCOUNT" && (
            <select
              value={accountTypeFilter}
              onChange={(e) => setAccountTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">{t("Tất cả loại TK", "All Types")}</option>
              <option value="CASA">CASA (101)</option>
              <option value="TF_DEPOSIT">TF Deposit Ký quỹ (205)</option>
              <option value="SAVING">Saving Tiết kiệm (201)</option>
              <option value="NOSTRO">Nostro NH Đại lý (901)</option>
            </select>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Tìm CIF, tên, số TK, BIC...", "Search CIF, name, account, BIC...")}
              className="rounded-lg border border-slate-300 py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>
          {initialMode === "CIF" && canCreate && (
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setCifModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg bg-[#0E326F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#15489F]"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("Mở CIF mới", "New CIF")}
            </button>
          )}
          {initialMode === "ACCOUNT" && canCreate && (
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setAccModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg bg-[#0E326F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#15489F]"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("Mở Tài khoản / TF-DEP", "Open Account / TF-DEP")}
            </button>
          )}
          {loading && <RefreshCw className="h-4 w-4 animate-spin text-slate-400" />}
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="opacity-60 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {initialMode === "CIF" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {customers.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    {c.customerType === "CORPORATE" ? (
                      <Building2 className="h-4 w-4 text-sky-700" />
                    ) : (
                      <User className="h-4 w-4 text-emerald-700" />
                    )}
                  </div>
                  <div>
                    <div className="font-mono text-xs font-bold text-sky-700">CIF {c.cifNo}</div>
                    <div className="text-sm font-bold text-slate-900">{c.fullName}</div>
                  </div>
                </div>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                  {c.customerType}
                </span>
              </div>

              <div className="mt-3 space-y-1 text-xs text-slate-600">
                {c.customerType === "CORPORATE" && (
                  <div>
                    <strong>SWIFT Name:</strong> <span className="font-mono">{c.englishName ?? c.shortName}</span>
                  </div>
                )}
                <div>
                  <strong>{c.docType}:</strong> <span className="font-mono">{c.docId}</span>
                  {c.customerType === "RETAIL" && c.dateOfBirth && (
                    <>
                      {" "}• <strong>Ngày sinh:</strong>{" "}
                      <span className="font-mono">{c.dateOfBirth.split("-").reverse().join("/")}</span>
                    </>
                  )}
                </div>
                <div>
                  <strong>SĐT:</strong> {c.phone ?? "—"}
                  {c.email ? (
                    <>
                      {" "}• <strong>Email:</strong> {c.email}
                    </>
                  ) : null}
                </div>
                <div>
                  <strong>Địa chỉ:</strong> {c.address}
                </div>
                {c.legalRep && (
                  <div>
                    <strong>ĐDPL:</strong> {c.legalRep}
                    {c.chiefAccountant ? ` • KTT: ${c.chiefAccountant}` : ""}
                    {c.ubo ? ` • UBO: ${c.ubo}` : ""}
                  </div>
                )}
              </div>

              {c.signatureDataUrl && (
                <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <PenTool className="h-3.5 w-3.5 text-slate-500" />
                  <span className="text-[10px] font-semibold text-slate-500">Chữ ký mẫu (CIF-SIG):</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={c.signatureDataUrl} alt="Signature" className="h-8 max-w-[140px] object-contain" />
                </div>
              )}

              <div className="mt-3 border-t border-slate-100 pt-2.5">
                <div className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  {t(`Tài khoản liên kết (${c.accounts.length})`, `Linked Accounts (${c.accounts.length})`)}
                </div>
                <div className="space-y-1">
                  {c.accounts.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5 text-xs"
                    >
                      <div>
                        <span className="font-mono font-semibold text-slate-800">{a.accountNo}</span>
                        <span className="ml-1.5 rounded bg-slate-200 px-1 font-mono text-[10px] text-slate-600">
                          {a.accountType}
                        </span>
                        {a.status !== "ACTIVE" && (
                          <span className="ml-1 rounded bg-red-100 px-1 font-mono text-[9px] font-bold text-red-700">
                            {a.status}
                          </span>
                        )}
                      </div>
                      <span className="font-num font-bold text-slate-900">
                        {formatMoney(a.ledgerBalanceMinor, a.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Số Tài khoản</th>
                <th className="px-4 py-2.5">Loại / Sản phẩm</th>
                <th className="px-4 py-2.5">Tên Tài khoản / Chủ TK</th>
                <th className="px-4 py-2.5">CCY</th>
                <th className="px-4 py-2.5 text-right">Ghi sổ (Ledger)</th>
                <th className="px-4 py-2.5 text-right">Khả dụng (Available)</th>
                <th className="px-4 py-2.5">Trạng thái</th>
                <th className="px-4 py-2.5 text-right">Kiểm soát (Block/Close)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accounts.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono font-bold text-[#0B1F3A]">{a.accountNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                      {a.accountType}
                    </span>
                    {a.bicCode && (
                      <div className="mt-0.5 font-mono text-[10px] text-sky-700">{a.bicCode}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{a.accountTitle}</div>
                    {a.customer && (
                      <div className="text-[11px] text-slate-400">
                        CIF {a.customer.cifNo} — {a.customer.fullName}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-700">{a.currency}</td>
                  <td className="font-num px-4 py-2.5 text-right font-bold text-slate-900">
                    {formatMoney(a.ledgerBalanceMinor, a.currency, false)}
                  </td>
                  <td className="font-num px-4 py-2.5 text-right font-semibold text-emerald-700">
                    {formatMoney(a.availableBalanceMinor, a.currency, false)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        a.status === "ACTIVE"
                          ? "bg-emerald-100 text-emerald-800"
                          : a.status === "CLOSED"
                            ? "bg-slate-200 text-slate-600"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {a.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {a.accountType !== "NOSTRO" && a.status !== "CLOSED" && (
                      <div className="flex justify-end gap-1">
                        {a.status === "ACTIVE" ? (
                          <button
                            type="button"
                            onClick={() => handleAccountStatus(a.id, a.accountNo, "BLOCK_DEBIT")}
                            title="Khóa ghi nợ (BLOCKED_DEBIT)"
                            className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 hover:bg-amber-200"
                          >
                            <Lock className="h-3 w-3" /> Khóa Nợ
                          </button>
                        ) : (
                          canApproveAccountAction && (
                            <button
                              type="button"
                              onClick={() => handleAccountStatus(a.id, a.accountNo, "UNBLOCK")}
                              title="Mở khóa tài khoản (KSV/L3)"
                              className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 hover:bg-emerald-200"
                            >
                              <Unlock className="h-3 w-3" /> Mở khóa
                            </button>
                          )
                        )}
                        {canApproveAccountAction && (
                          <button
                            type="button"
                            onClick={() => handleAccountStatus(a.id, a.accountNo, "CLOSE")}
                            title="Đóng tài khoản (chỉ cho phép khi số dư = 0)"
                            className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800 hover:bg-red-200"
                          >
                            <Ban className="h-3 w-3" /> Đóng TK
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ==================== MODAL: MỞ CIF MỚI + CHỮ KÝ MẪU ==================== */}
      {cifModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreateCif}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div>
                <h2 className="text-sm font-bold text-[#0B1F3A]">Mở mới Hồ sơ Khách hàng (CIF-IND / CIF-CORP)</h2>
                <p className="text-[11px] text-slate-500">
                  Cá nhân tự sinh mã 1XXXXXX • Doanh nghiệp tự sinh mã 2XXXXXX • Chặn trùng CCCD/MST (CIF-002)
                </p>
              </div>
              <button type="button" onClick={() => setCifModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Loại khách hàng *</label>
                <select
                  value={cifType}
                  onChange={(e) => {
                    const v = e.target.value as "CORPORATE" | "RETAIL";
                    setCifType(v);
                    setCifDocType(v === "CORPORATE" ? "TAX_ID" : "CCCD");
                    if (v === "CORPORATE") clearCccdPreview();
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="RETAIL">RETAIL — Cá nhân (1XXXXXX)</option>
                  <option value="CORPORATE">CORPORATE — Doanh nghiệp (2XXXXXX)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>{cifType === "RETAIL" ? "CCCD / Hộ chiếu *" : "Loại & Số giấy tờ *"}</span>
                  {ekycFields.docId && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700">
                      eKYC
                    </span>
                  )}
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={cifDocType}
                    onChange={(e) => setCifDocType(e.target.value as "TAX_ID" | "CCCD" | "PASSPORT")}
                    className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs"
                  >
                    {cifType === "RETAIL" ? (
                      <>
                        <option value="CCCD">CCCD</option>
                        <option value="PASSPORT">PASSPORT</option>
                      </>
                    ) : (
                      <>
                        <option value="TAX_ID">TAX_ID</option>
                        <option value="CCCD">CCCD</option>
                        <option value="PASSPORT">PASSPORT</option>
                      </>
                    )}
                  </select>
                  <input
                    required
                    type="text"
                    value={cifDocId}
                    onChange={(e) => {
                      setCifDocId(e.target.value);
                      setEkycFields((prev) => ({ ...prev, docId: false }));
                    }}
                    placeholder={cifDocType === "CCCD" ? "12 chữ số (VD: 079098001234)" : "0312345678"}
                    className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
                      ekycFields.docId ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                    }`}
                  />
                </div>
              </div>
            </div>

            {cifType === "RETAIL" ? (
              <>
                {/* eKYC CCCD Upload + QR/OCR Zone */}
                <div className="rounded-lg border border-dashed border-sky-300 bg-sky-50/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0E326F] text-white">
                        <ScanLine className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-[#0B1F3A]">
                          Tải ảnh mặt trước CCCD để tự động trích xuất (QR + OCR)
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Xử lý 100% cục bộ trên trình duyệt — không gửi ảnh CCCD ra máy chủ bên ngoài.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={ocrBusy}
                        onClick={handleApplyDemoCccd}
                        className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50"
                      >
                        <Sparkles className="h-3 w-3" /> Thử CCCD mẫu
                      </button>
                      <button
                        type="button"
                        disabled={ocrBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-md bg-[#15489F] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0E326F] disabled:opacity-50"
                      >
                        <Upload className="h-3 w-3" /> {ocrBusy ? "Đang quét..." : "Chọn ảnh CCCD"}
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleCccdFileUpload(e.target.files?.[0])}
                      />
                    </div>
                  </div>

                  {(cccdPreviewUrl || ocrStatus) && (
                    <div className="mt-2.5 flex flex-col gap-2.5 border-t border-sky-200/70 pt-2.5 sm:flex-row sm:items-center">
                      {cccdPreviewUrl && (
                        <div className="relative shrink-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={cccdPreviewUrl}
                            alt="CCCD Preview"
                            className="h-20 w-32 rounded border border-slate-200 bg-white object-cover shadow-xs"
                          />
                          <button
                            type="button"
                            onClick={clearCccdPreview}
                            title="Xóa ảnh CCCD"
                            className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-white hover:bg-red-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      {ocrStatus && (
                        <div
                          className={`flex-1 rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
                            ocrStatus.type === "ok"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : ocrStatus.type === "warn"
                                ? "border-amber-200 bg-amber-50 text-amber-900"
                                : ocrStatus.type === "err"
                                  ? "border-red-200 bg-red-50 text-red-800"
                                  : "border-sky-200 bg-white text-sky-900"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold">
                            {ocrBusy && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                            {ocrStatus.source && (
                              <span className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase">
                                {ocrStatus.source}
                              </span>
                            )}
                            <span>{ocrStatus.text}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Clean 6-Field Retail Form */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                      <span>Họ và tên đầy đủ *</span>
                      {ekycFields.fullName && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700">
                          eKYC
                        </span>
                      )}
                    </label>
                    <input
                      required
                      type="text"
                      value={cifFullName}
                      onChange={(e) => {
                        setCifFullName(e.target.value);
                        setEkycFields((prev) => ({ ...prev, fullName: false }));
                      }}
                      placeholder="Nguyễn Văn An"
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                        ekycFields.fullName ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                      }`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                      <span>Ngày tháng năm sinh *</span>
                      {ekycFields.dateOfBirth && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700">
                          eKYC
                        </span>
                      )}
                    </label>
                    <input
                      required
                      type="date"
                      value={cifDateOfBirth}
                      onChange={(e) => {
                        setCifDateOfBirth(e.target.value);
                        setEkycFields((prev) => ({ ...prev, dateOfBirth: false }));
                      }}
                      className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
                        ekycFields.dateOfBirth ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                      }`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Điện thoại</label>
                    <input
                      type="tel"
                      value={cifPhone}
                      onChange={(e) => {
                        setCifPhone(e.target.value);
                        setEkycFields((prev) => ({ ...prev, phone: false }));
                      }}
                      placeholder="0901234567"
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                        ekycFields.phone ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                      }`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Email</label>
                    <input
                      type="email"
                      value={cifEmail}
                      onChange={(e) => {
                        setCifEmail(e.target.value);
                        setEkycFields((prev) => ({ ...prev, email: false }));
                      }}
                      placeholder="khachhang@email.com"
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                        ekycFields.email ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                    <span>Địa chỉ liên hệ / Thường trú *</span>
                    {ekycFields.address && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700">
                        eKYC
                      </span>
                    )}
                  </label>
                  <input
                    required
                    type="text"
                    value={cifAddress}
                    onChange={(e) => {
                      setCifAddress(e.target.value);
                      setEkycFields((prev) => ({ ...prev, address: false }));
                    }}
                    placeholder="23 Nguyễn Lương Bằng, Phường Tân Phú, Quận 7, TP. Hồ Chí Minh"
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                      ekycFields.address ? "border-emerald-400 bg-emerald-50/40" : "border-slate-300"
                    }`}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Tên pháp lý đầy đủ *</label>
                    <input
                      required
                      type="text"
                      value={cifFullName}
                      onChange={(e) => setCifFullName(e.target.value)}
                      placeholder="CÔNG TY TNHH XNK ABC"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Tên viết tắt (không dấu, max 35) *
                    </label>
                    <input
                      required
                      type="text"
                      maxLength={35}
                      value={cifShortName}
                      onChange={(e) => setCifShortName(e.target.value.toUpperCase())}
                      placeholder="ABC IMEX CO LTD"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Tên tiếng Anh (SWIFT :50:)
                    </label>
                    <input
                      type="text"
                      value={cifEnglishName}
                      onChange={(e) => setCifEnglishName(e.target.value.toUpperCase())}
                      placeholder="ABC IMPORT EXPORT CO., LTD"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Điện thoại &amp; Email</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={cifPhone}
                        onChange={(e) => setCifPhone(e.target.value)}
                        placeholder="02838123456"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="email"
                        value={cifEmail}
                        onChange={(e) => setCifEmail(e.target.value)}
                        placeholder="finance@abc.vn"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Địa chỉ liên hệ *</label>
                    <input
                      required
                      type="text"
                      value={cifAddress}
                      onChange={(e) => setCifAddress(e.target.value)}
                      placeholder="19 Nguyễn Hữu Thọ, Q.7, TP.HCM"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Địa chỉ tiếng Anh (SWIFT)
                    </label>
                    <input
                      type="text"
                      value={cifEnglishAddress}
                      onChange={(e) => setCifEnglishAddress(e.target.value.toUpperCase())}
                      placeholder="19 NGUYEN HUU THO, DIST 7, HCMC, VIETNAM"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Đại diện pháp luật</label>
                    <input
                      type="text"
                      value={cifLegalRep}
                      onChange={(e) => setCifLegalRep(e.target.value)}
                      placeholder="Nguyễn Văn A - Giám đốc"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Kế toán trưởng</label>
                    <input
                      type="text"
                      value={cifChiefAcct}
                      onChange={(e) => setCifChiefAcct(e.target.value)}
                      placeholder="Trần Thị B"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Chủ hưởng lợi (UBO)</label>
                    <input
                      type="text"
                      value={cifUbo}
                      onChange={(e) => setCifUbo(e.target.value)}
                      placeholder="Nguyễn Văn A (60%)"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </>
            )}

            {/* CIF-SIG Signature Pad */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                  <PenTool className="h-3.5 w-3.5" /> Chữ ký mẫu (CIF-SIG — Ký bằng chuột/cảm ứng)
                </span>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200 hover:bg-slate-100"
                >
                  <Eraser className="h-3 w-3" /> Xóa nét
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={520}
                height={90}
                onPointerDown={startDraw}
                onPointerMove={moveDraw}
                onPointerUp={endDraw}
                onPointerLeave={endDraw}
                className="w-full cursor-crosshair rounded border border-dashed border-slate-300 bg-white touch-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCifModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingCif}
                className="rounded-lg bg-[#0E326F] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
              >
                {savingCif ? "Đang lưu..." : "Lưu & Kích hoạt CIF"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: MỞ TÀI KHOẢN (CASA / TF-DEP / SAVING) ==================== */}
      {accModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreateAccount}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div>
                <h2 className="text-sm font-bold text-[#0B1F3A]">Mở Tài khoản Khách hàng (ACC-OPEN / TF-DEP)</h2>
                <p className="text-[11px] text-slate-500">
                  CASA: 101-CCY-... • Ký quỹ TF (TF-DEP): 205-CCY-... • Tiết kiệm: 201-CCY-...
                </p>
              </div>
              <button type="button" onClick={() => setAccModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">Khách hàng (CIF) *</label>
              <select
                required
                value={accCustomerId}
                onChange={(e) => setAccCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.cifNo} — {c.fullName} ({c.customerType})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Loại tài khoản *</label>
                <select
                  value={accType}
                  onChange={(e) => setAccType(e.target.value as "CASA" | "TF_DEPOSIT" | "SAVING")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="CASA">CASA — Thanh toán (101 / GL 4211)</option>
                  <option value="TF_DEPOSIT">TF-DEP — Ký quỹ TF (205 / GL 4271)</option>
                  <option value="SAVING">SAVING — Tiết kiệm (201 / GL 4231)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Loại tiền tệ *</label>
                <select
                  value={accCurrency}
                  onChange={(e) => setAccCurrency(e.target.value as "VND" | "USD" | "EUR" | "JPY")}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="VND">VND</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="JPY">JPY</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">Tên tài khoản (để trống sẽ tự sinh)</label>
              <input
                type="text"
                value={accTitle}
                onChange={(e) => setAccTitle(e.target.value)}
                placeholder="VD: KY QUY TF USD - CONG TY ABC"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAccModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingAcc || !accCustomerId}
                className="rounded-lg bg-[#0E326F] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-50"
              >
                {savingAcc ? "Đang mở..." : "Mở Tài khoản"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
