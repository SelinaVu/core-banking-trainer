"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Command, CornerDownLeft, Search, X } from "lucide-react";
import { SCREEN_REGISTRY, type ScreenCode } from "./screen-registry";
import { useWorkstation } from "./WorkstationContext";

export function FastpathModal() {
  const { fastpathOpen, setFastpathOpen, openTab, locale, learningMode } = useWorkstation();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SCREEN_REGISTRY;
    return SCREEN_REGISTRY.filter(
      (s) =>
        s.code.toLowerCase().includes(q) ||
        s.titleVi.toLowerCase().includes(q) ||
        s.titleEn.toLowerCase().includes(q) ||
        s.keywords.some((k) => k.includes(q)),
    );
  }, [query]);

  useEffect(() => {
    if (fastpathOpen) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [fastpathOpen]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!fastpathOpen) return null;

  function handleSelect(code: ScreenCode) {
    openTab(code);
    setFastpathOpen(false);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setFastpathOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((prev) => (prev + 1) % Math.max(filtered.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx(
        (prev) => (prev - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1),
      );
    } else if (e.key === "Enter" && filtered[selectedIdx]) {
      e.preventDefault();
      handleSelect(filtered[selectedIdx].code);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#031634]/60 pt-16 backdrop-blur-[2px]"
      onClick={() => setFastpathOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-[6px] border border-slate-300 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Top Accent Line */}
        <div
          className={`h-[3px] w-full ${
            learningMode === "exam" ? "bg-[#C5050C]" : "bg-[#15489F]"
          }`}
        />

        <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <Search className="h-4 w-4 text-[#15489F]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              locale === "en"
                ? "Fastpath command (LC-ISS, QUEUE, STMT, TT-DEP, CIF-ENQ, GL-VIEW)..."
                : "Nhập mã lệnh Fastpath (LC-ISS, QUEUE, STMT, TT-DEP, CIF-ENQ, GL-VIEW)..."
            }
            className="w-full bg-transparent text-sm text-[#212529] outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={() => setFastpathOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-slate-500">
              {locale === "en"
                ? `No screen found matching "${query}".`
                : `Không tìm thấy màn hình phù hợp với mã lệnh "${query}".`}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.code}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => handleSelect(item.code)}
                  className={`flex w-full items-center justify-between px-4 py-2.5 text-left transition ${
                    active ? "bg-[#15489F]/8 text-[#031634]" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`inline-flex w-20 shrink-0 justify-center rounded-[5px] border px-1.5 py-0.5 font-mono text-xs font-bold ${
                        active
                          ? "border-[#15489F] bg-[#15489F] text-white"
                          : "border-slate-200 bg-slate-100 text-[#0E326F]"
                      }`}
                    >
                      {item.code}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate text-sm font-semibold">
                        <span>{locale === "en" ? item.titleEn : item.titleVi}</span>
                        {locale === "vi-en" && (
                          <span className="truncate text-xs font-normal text-slate-400">
                            ({item.titleEn})
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-slate-500">
                        {locale === "en" ? item.descriptionEn : item.descriptionVi}
                      </div>
                    </div>
                  </div>
                  {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[#15489F]" />}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
          <span className="flex items-center gap-1 font-mono">
            <Command className="h-3 w-3 text-[#0E326F]" /> TDTU Fastpath Command Center
          </span>
          <span>↑↓ Chọn • Enter Mở tab • Esc Đóng</span>
        </div>
      </div>
    </div>
  );
}
