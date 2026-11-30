"use client";

import React from "react";
import type { TxStatus } from "@/types/banking";
import type { LocaleMode } from "@/components/workstation/WorkstationContext";

export const TX_STATUS_META: Record<
  TxStatus,
  { labelVi: string; labelEn: string; dot: string; cls: string }
> = {
  DRAFT: {
    labelVi: "Nháp (DRF)",
    labelEn: "DRAFT",
    dot: "bg-slate-400",
    cls: "border-slate-300 bg-slate-100 text-slate-700",
  },
  PENDING_L2: {
    labelVi: "Chờ KSV (L2)",
    labelEn: "PENDING_L2",
    dot: "bg-amber-500",
    cls: "border-amber-300 bg-amber-50 text-amber-800",
  },
  PENDING_L3: {
    labelVi: "Chờ GĐ CN (L3)",
    labelEn: "PENDING_L3",
    dot: "bg-indigo-600",
    cls: "border-indigo-300 bg-indigo-50 text-indigo-800",
  },
  REVERTED: {
    labelVi: "Trả về sửa (REV)",
    labelEn: "REVERTED",
    dot: "bg-[#C5050C]",
    cls: "border-red-300 bg-[#FEF2F2] text-[#C5050C]",
  },
  AUTHORIZED: {
    labelVi: "Đã duyệt (AUT)",
    labelEn: "AUTHORIZED",
    dot: "bg-emerald-600",
    cls: "border-emerald-300 bg-emerald-50 text-emerald-800",
  },
  REVERSED: {
    labelVi: "Đã đảo (RVS)",
    labelEn: "REVERSED",
    dot: "bg-slate-500",
    cls: "border-slate-300 bg-slate-200 text-slate-600 line-through",
  },
};

interface StatusBadgeProps {
  status: TxStatus;
  locale?: LocaleMode;
  size?: "sm" | "md";
}

export function StatusBadge({ status, locale = "vi-en", size = "sm" }: StatusBadgeProps) {
  const meta = TX_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[5px] border font-mono font-semibold whitespace-nowrap ${
        size === "md" ? "px-2 py-0.5 text-[11px]" : "px-1.5 py-0.5 text-[10px]"
      } ${meta.cls}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
      {locale === "en" ? meta.labelEn : meta.labelVi}
    </span>
  );
}
