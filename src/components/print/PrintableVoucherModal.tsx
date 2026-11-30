"use client";

import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Printer, X } from "lucide-react";
import type { SerializedGlEntry, TxStatus } from "@/types/banking";
import { formatMoney } from "@/lib/money";
import { downloadTextFile } from "@/lib/export-utils";

export interface PrintableSwiftItem {
  mtType: string;
  senderBic: string;
  receiverBic: string;
  senderRef: string;
  rawText: string;
  status: string;
}

export interface PrintableVoucherData {
  mode: "VOUCHER" | "SWIFT";
  branchName: string;
  branchCode: string;
  classroomCode: string;
  businessDate: string;
  txRef: string;
  module: string;
  txType: string;
  status: TxStatus;
  version: number;
  currency: string;
  amountMinor: string;
  amountVndEquivMinor: string;
  valueDate: string;
  narrative: string;
  creatorName: string;
  creatorUsername: string;
  checkerName: string | null;
  checkerUsername: string | null;
  directorName: string | null;
  directorUsername: string | null;
  requiresL3: boolean;
  glEntries: SerializedGlEntry[];
  swiftMessages: PrintableSwiftItem[];
}

interface PrintableVoucherModalProps {
  data: PrintableVoucherData | null;
  onClose: () => void;
}

export function PrintableVoucherModal({ data, onClose }: PrintableVoucherModalProps) {
  useEffect(() => {
    if (!data) return;
    const handleAfterPrint = () => {
      document.body.classList.remove("printing-voucher");
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("afterprint", handleAfterPrint);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.classList.remove("printing-voucher");
      window.removeEventListener("afterprint", handleAfterPrint);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [data, onClose]);

  if (!data || typeof document === "undefined") return null;

  const onBalance = data.glEntries.filter((e) => e.ledgerType === "ON_BALANCE");
  const offBalance = data.glEntries.filter((e) => e.ledgerType === "OFF_BALANCE");

  const watermarkText =
    data.status === "REVERSED"
      ? "ĐÃ ĐẢO BÚT TOÁN / REVERSED"
      : data.status !== "AUTHORIZED"
        ? `BẢN NHÁP / ${data.status}`
        : null;

  function triggerPrint() {
    document.body.classList.add("printing-voucher");
    window.print();
  }

  function handleDownloadSwiftTxt() {
    if (!data) return;
    const combined = data.swiftMessages
      .map(
        (m) =>
          `========================================================================\r\n` +
          `SWIFT FIN ${m.mtType} | STATUS: ${m.status}\r\n` +
          `SENDER BIC  : ${m.senderBic}\r\n` +
          `RECEIVER BIC: ${m.receiverBic}\r\n` +
          `SENDER REF  : ${m.senderRef}\r\n` +
          `========================================================================\r\n` +
          `${m.rawText}\r\n`,
      )
      .join("\r\n");
    downloadTextFile(
      `SWIFT_${data.txRef.replaceAll(".", "_")}.txt`,
      combined,
      "text/plain;charset=utf-8",
    );
  }

  function summarizeByCurrency(entries: SerializedGlEntry[]) {
    const map = new Map<string, { dr: bigint; cr: bigint }>();
    for (const e of entries) {
      const b = map.get(e.currency) ?? { dr: 0n, cr: 0n };
      const amt = BigInt(e.amountMinor || "0");
      if (e.side === "DEBIT") b.dr += amt;
      else b.cr += amt;
      map.set(e.currency, b);
    }
    return Array.from(map.entries());
  }

  const content = (
    <div
      className="printable-voucher-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#031634]/65 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="printable-voucher-sheet relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[8px] border border-slate-300 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (Hidden on A4 print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#031634]">
            <FileText className="h-4 w-4 text-[#15489F]" />
            <span>
              {data.mode === "VOUCHER"
                ? `Xem trước Phiếu Hạch toán A4 — ${data.txRef}`
                : `Xem trước Điện SWIFT FIN A4 — ${data.txRef}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {data.mode === "SWIFT" && data.swiftMessages.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadSwiftTxt}
                className="flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Download className="h-3.5 w-3.5" />
                Tải file .TXT
              </button>
            )}
            <button
              type="button"
              onClick={triggerPrint}
              className="flex items-center gap-1.5 rounded-[4px] bg-[#0E326F] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#031634]"
            >
              <Printer className="h-3.5 w-3.5" />
              In khổ A4 / Lưu PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[4px] border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100"
              title="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet Body */}
        <div className="relative overflow-y-auto bg-white p-7 text-[#111827]">
          {watermarkText && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
              <div className="-rotate-25 select-none rounded-lg border-4 border-red-400/25 px-6 py-2 font-display text-3xl font-black tracking-widest text-red-500/15 uppercase">
                {watermarkText}
              </div>
            </div>
          )}

          {/* Official Bank Header */}
          <div className="flex items-start justify-between border-b-2 border-[#031634] pb-3">
            <div>
              <div className="font-display text-sm font-extrabold tracking-wide text-[#031634]">
                NGÂN HÀNG TMCP MÔ PHỎNG TDTU (TDTU BANK)
              </div>
              <div className="mt-0.5 text-xs font-semibold text-slate-700">
                {data.branchName} • Mã CN: {data.branchCode}
              </div>
              <div className="font-mono text-[11px] text-slate-500">
                Phòng Thực hành Core Banking — Lớp: {data.classroomCode}
              </div>
            </div>
            <div className="text-right">
              <div className="font-mono text-[11px] font-bold text-[#0E326F]">
                {data.mode === "VOUCHER" ? "MẪU TDTU-CB-01" : "SWIFT FIN ADVICE"}
              </div>
              <div className="mt-0.5 font-mono text-xs font-bold text-[#111827]">
                Ref: {data.txRef} (v{data.version})
              </div>
              <div className="font-mono text-[11px] text-slate-600">
                Ngày hiệu lực (Value Date): {data.valueDate}
              </div>
            </div>
          </div>

          {data.mode === "VOUCHER" ? (
            <div className="mt-5 space-y-5">
              {/* Document Title */}
              <div className="text-center">
                <h2 className="font-display text-lg font-extrabold tracking-wide text-[#031634] uppercase">
                  PHIẾU HẠCH TOÁN KẾ TOÁN
                </h2>
                <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  ACCOUNTING POSTING VOUCHER ({data.module} — {data.txType})
                </div>
              </div>

              {/* Metadata Summary Box */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded border border-slate-300 bg-slate-50/70 p-3.5 text-xs">
                <div>
                  <span className="text-slate-500">Số chứng từ (TxRef): </span>
                  <strong className="font-mono">{data.txRef}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Trạng thái: </span>
                  <strong className="font-mono">{data.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Số tiền nguyên tệ: </span>
                  <strong className="font-num text-sm text-[#031634]">
                    {formatMoney(data.amountMinor, data.currency)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Quy đổi VND: </span>
                  <strong className="font-num">
                    {formatMoney(data.amountVndEquivMinor, "VND")}
                  </strong>
                </div>
                <div className="col-span-2 border-t border-slate-200 pt-2">
                  <span className="text-slate-500">Diễn giải (Narrative): </span>
                  <span className="font-semibold text-[#111827]">{data.narrative}</span>
                </div>
              </div>

              {/* On-Balance GL Table */}
              {onBalance.length > 0 && (
                <div>
                  <div className="mb-1.5 font-display text-xs font-bold text-[#031634] uppercase">
                    I. Bút toán Nội bảng (On-Balance Ledger Entries)
                  </div>
                  <table className="w-full border border-slate-300 text-xs">
                    <thead className="bg-slate-100 text-[10px] font-bold text-slate-700 uppercase">
                      <tr>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-center">Nợ/Có</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-left">Mã GL</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-left">
                          Tài khoản / Diễn giải
                        </th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                          Phát sinh Nợ (DR)
                        </th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                          Phát sinh Có (CR)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {onBalance.map((e, idx) => (
                        <tr key={idx}>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono font-bold">
                            {e.side === "DEBIT" ? "NỢ (DR)" : "CÓ (CR)"}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold">
                            {e.glCode}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            <div className="font-medium">{e.accountLabel ?? e.glCode}</div>
                            <div className="text-[10px] text-slate-500">{e.narrative}</div>
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right font-semibold">
                            {e.side === "DEBIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right font-semibold">
                            {e.side === "CREDIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                          </td>
                        </tr>
                      ))}
                      {summarizeByCurrency(onBalance).map(([ccy, tot]) => (
                        <tr key={ccy} className="bg-slate-50 font-bold">
                          <td colSpan={3} className="border border-slate-300 px-2.5 py-1.5 text-right">
                            TỔNG CỘNG NỘI BẢNG ({ccy}) — {tot.dr === tot.cr ? "CÂN ĐỐI" : "LỆCH"}
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right">
                            {formatMoney(tot.dr.toString(), ccy)}
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right">
                            {formatMoney(tot.cr.toString(), ccy)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Off-Balance GL Table */}
              {offBalance.length > 0 && (
                <div>
                  <div className="mb-1.5 font-display text-xs font-bold text-[#031634] uppercase">
                    {onBalance.length > 0 ? "II." : "I."} Bút toán Ngoại bảng (Off-Balance Contingent 9xxx)
                  </div>
                  <table className="w-full border border-slate-300 text-xs">
                    <thead className="bg-slate-100 text-[10px] font-bold text-slate-700 uppercase">
                      <tr>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-center">Nhập/Xuất</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-left">Mã GL</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-left">
                          Tài khoản Ngoại bảng / Diễn giải
                        </th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                          Phát sinh Nợ (DR)
                        </th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                          Phát sinh Có (CR)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {offBalance.map((e, idx) => (
                        <tr key={idx}>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono font-bold">
                            {e.side === "DEBIT" ? "DR" : "CR"}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold">
                            {e.glCode}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            <div className="font-medium">{e.accountLabel ?? e.glCode}</div>
                            <div className="text-[10px] text-slate-500">{e.narrative}</div>
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right font-semibold">
                            {e.side === "DEBIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right font-semibold">
                            {e.side === "CREDIT" ? formatMoney(e.amountMinor, e.currency) : ""}
                          </td>
                        </tr>
                      ))}
                      {summarizeByCurrency(offBalance).map(([ccy, tot]) => (
                        <tr key={ccy} className="bg-slate-50 font-bold">
                          <td colSpan={3} className="border border-slate-300 px-2.5 py-1.5 text-right">
                            TỔNG CỘNG NGOẠI BẢNG ({ccy})
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right">
                            {formatMoney(tot.dr.toString(), ccy)}
                          </td>
                          <td className="font-num border border-slate-300 px-2.5 py-1.5 text-right">
                            {formatMoney(tot.cr.toString(), ccy)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 3-Tier Signature Block */}
              <div className="print-break-avoid mt-8 grid grid-cols-3 gap-4 border-t border-slate-300 pt-5 text-center text-xs">
                <div>
                  <div className="font-bold uppercase">Giao dịch viên (L1)</div>
                  <div className="text-[10px] italic text-slate-500">(Lập chứng từ — Maker)</div>
                  <div className="mt-12 font-semibold">{data.creatorName}</div>
                  <div className="font-mono text-[10px] text-slate-500">{data.creatorUsername}</div>
                </div>
                <div>
                  <div className="font-bold uppercase">Kiểm soát viên (L2)</div>
                  <div className="text-[10px] italic text-slate-500">(Kiểm soát — Checker)</div>
                  <div className="mt-12 font-semibold">
                    {data.checkerName ?? "(Chưa ký duyệt)"}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {data.checkerUsername ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="font-bold uppercase">Giám đốc Chi nhánh (L3)</div>
                  <div className="text-[10px] italic text-slate-500">(Phê duyệt vượt cấp)</div>
                  <div className="mt-12 font-semibold">
                    {data.directorName ??
                      (data.requiresL3 ? "(Chờ phê duyệt L3)" : "(Trong hạn mức L2)")}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {data.directorUsername ?? "—"}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="text-center">
                <h2 className="font-display text-lg font-extrabold tracking-wide text-[#031634] uppercase">
                  BẢN IN ĐIỆN TÍN QUỐC TẾ SWIFT FIN
                </h2>
                <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  INTERBANK FINANCIAL TELECOMMUNICATION MESSAGE ADVICE
                </div>
              </div>

              {data.swiftMessages.length === 0 ? (
                <div className="rounded border border-slate-300 p-6 text-center text-xs text-slate-500">
                  Giao dịch này không phát sinh điện SWIFT FIN.
                </div>
              ) : (
                data.swiftMessages.map((msg, idx) => (
                  <div
                    key={`${msg.mtType}-${idx}`}
                    className="print-break-avoid overflow-hidden rounded border border-slate-400"
                  >
                    <div className="grid grid-cols-2 gap-2 border-b border-slate-300 bg-slate-100 px-3.5 py-2 font-mono text-[11px] sm:grid-cols-4">
                      <div>
                        <span className="text-slate-500">MT TYPE: </span>
                        <strong className="text-[#031634]">{msg.mtType}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">SENDER: </span>
                        <strong>{msg.senderBic}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">RECEIVER: </span>
                        <strong>{msg.receiverBic}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">STATUS: </span>
                        <strong>{msg.status}</strong>
                      </div>
                    </div>
                    <pre className="font-swift overflow-x-auto bg-white p-4 text-[11px] leading-relaxed whitespace-pre-wrap text-[#111827]">
                      {msg.rawText}
                    </pre>
                  </div>
                ))
              )}

              <div className="print-break-avoid flex items-center justify-between border-t border-slate-300 pt-3 font-mono text-[10px] text-slate-500">
                <span>
                  Generated by TDTU Core Banking Trainer • COB: {data.businessDate}
                </span>
                <span>
                  Maker: {data.creatorUsername} • Checker: {data.checkerUsername ?? "PENDING"}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
