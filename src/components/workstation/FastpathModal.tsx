"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Command, CornerDownLeft, Search, X } from "lucide-react";
import { SCREEN_REGISTRY, type ScreenCode } from "./screen-registry";
import { useWorkstation } from "./WorkstationContext";

export function FastpathModal() {
  const { fastpathOpen, setFastpathOpen, openTab, locale } = useWorkstation();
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
      setSelectedIdx((prev) => (prev - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1));
    } else if (e.key === "Enter" && filtered[selectedIdx]) {
      e.preventDefault();
      handleSelect(filtered[selectedIdx].code);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 pt-20 backdrop-blur-[1px]"
      onClick={() => setFastpathOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              locale === "en"
                ? "Fastpath command (e.g. QUEUE, TT-DEP, CIF-ENQ, ACC-ENQ, GL-VIEW)..."
                : "Nhập mã lệnh Fastpath (VD: QUEUE, TT-DEP, CIF-ENQ, ACC-ENQ, GL-VIEW)..."
            }
            className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
          <button
            onClick={() => setFastpathOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-slate-500">
              Không tìm thấy màn hình phù hợp với mã lệnh &ldquo;{query}&rdquo;.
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
                    active ? "bg-sky-50 text-slate-900" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`inline-flex w-20 justify-center rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${
                        active
                          ? "border-sky-300 bg-sky-600 text-white"
                          : "border-slate-200 bg-slate-100 text-slate-700"
                      }`}
                    >
                      {item.code}
                    </span>
                    <div>
                      <div className="text-sm font-medium">
                        {locale === "en" ? item.titleEn : item.titleVi}
                        {locale === "vi-en" && (
                          <span className="ml-1.5 text-xs font-normal text-slate-400">
                            ({item.titleEn})
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {locale === "en" ? item.descriptionEn : item.descriptionVi}
                      </div>
                    </div>
                  </div>
                  {active && <CornerDownLeft className="h-3.5 w-3.5 text-sky-600" />}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
          <span className="flex items-center gap-1">
            <Command className="h-3 w-3" /> Fastpath Command Center
          </span>
          <span>↑↓ Chọn • Enter Mở tab • Esc Đóng</span>
        </div>
      </div>
    </div>
  );
}
