"use client";

import React from "react";

type AccentTone = "royal" | "amber" | "indigo" | "crimson" | "emerald";

const TONE_STYLES: Record<AccentTone, { border: string; topBar: string; label: string; icon: string }> = {
  royal: {
    border: "border-slate-200 hover:border-[#15489F]/50",
    topBar: "bg-[#15489F]",
    label: "text-[#0E326F]",
    icon: "text-[#15489F] bg-[#15489F]/10",
  },
  amber: {
    border: "border-slate-200 hover:border-amber-400",
    topBar: "bg-amber-500",
    label: "text-amber-800",
    icon: "text-amber-700 bg-amber-100",
  },
  indigo: {
    border: "border-slate-200 hover:border-indigo-400",
    topBar: "bg-indigo-600",
    label: "text-indigo-800",
    icon: "text-indigo-700 bg-indigo-100",
  },
  crimson: {
    border: "border-slate-200 hover:border-[#C5050C]/50",
    topBar: "bg-[#C5050C]",
    label: "text-[#C5050C]",
    icon: "text-[#C5050C] bg-red-50",
  },
  emerald: {
    border: "border-slate-200 hover:border-emerald-400",
    topBar: "bg-emerald-600",
    label: "text-emerald-800",
    icon: "text-emerald-700 bg-emerald-100",
  },
};

interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel: string;
  tone: AccentTone;
  icon: React.ReactNode;
  onClick?: () => void;
}

export function KpiCard({ label, value, sublabel, tone, icon, onClick }: KpiCardProps) {
  const styles = TONE_STYLES[tone];
  const Wrapper = onClick ? "button" : "div";

  return (
    <Wrapper
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={`relative overflow-hidden rounded-[6px] border bg-white p-3.5 text-left shadow-xs transition ${styles.border} ${
        onClick ? "cursor-pointer" : ""
      }`}
    >
      <div className={`absolute inset-x-0 top-0 h-[3px] ${styles.topBar}`} />
      <div className="flex items-center justify-between gap-2">
        <span className={`font-display text-[11px] font-bold tracking-tight ${styles.label}`}>
          {label}
        </span>
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded ${styles.icon}`}>
          {icon}
        </span>
      </div>
      <div className="font-num mt-2 text-2xl font-bold tracking-tight text-[#212529]">{value}</div>
      <div className="mt-1 truncate text-[11px] text-slate-500">{sublabel}</div>
    </Wrapper>
  );
}
