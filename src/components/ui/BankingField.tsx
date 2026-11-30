"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Link2 } from "lucide-react";

export type BankingFieldState = "default" | "synced" | "error" | "reverted";

interface BankingFieldProps {
  label: string;
  swiftTag?: string;
  required?: boolean;
  state?: BankingFieldState;
  helperText?: string;
  revertedNote?: string;
  syncBadge?: string;
  children: React.ReactNode;
  className?: string;
}

export function BankingField({
  label,
  swiftTag,
  required,
  state = "default",
  helperText,
  revertedNote,
  syncBadge,
  children,
  className = "",
}: BankingFieldProps) {
  const containerRing =
    state === "reverted"
      ? "rounded-md border border-[#C5050C]/40 bg-[#FEF2F2]/60 p-2.5"
      : state === "error"
        ? "rounded-md border border-red-300 bg-red-50/40 p-2.5"
        : state === "synced"
          ? "rounded-md border border-[#15489F]/25 bg-[#15489F]/[0.03] p-2.5"
          : "";

  return (
    <div className={`space-y-1 ${containerRing} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <label className="flex items-center gap-1.5 text-xs font-medium text-[#212529]">
          {swiftTag && (
            <span className="font-swift inline-flex items-center rounded bg-[#0E326F]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#0E326F]">
              {swiftTag}
            </span>
          )}
          <span>{label}</span>
          {required && <span className="font-bold text-[#C5050C]">*</span>}
        </label>

        {state === "synced" && (
          <span className="inline-flex items-center gap-1 rounded bg-[#15489F]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#15489F]">
            <Link2 className="h-3 w-3" />
            {syncBadge ?? "Auto-Synced"}
          </span>
        )}
        {state === "reverted" && (
          <span className="inline-flex items-center gap-1 rounded bg-[#C5050C] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
            <AlertCircle className="h-3 w-3" />
            KSV TRA SOÁT
          </span>
        )}
      </div>

      {children}

      {revertedNote && state === "reverted" && (
        <div className="flex items-start gap-1.5 rounded border border-red-200 bg-white px-2 py-1 text-[11px] text-[#C5050C]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{revertedNote}</span>
        </div>
      )}

      {helperText && (
        <div
          className={`flex items-start gap-1 text-[11px] leading-snug ${
            state === "error"
              ? "font-medium text-[#C5050C]"
              : state === "synced"
                ? "text-[#15489F]"
                : "text-slate-500"
          }`}
        >
          {state === "synced" && <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />}
          <span>{helperText}</span>
        </div>
      )}
    </div>
  );
}
