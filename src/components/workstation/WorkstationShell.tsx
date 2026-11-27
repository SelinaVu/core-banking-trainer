"use client";

import React, { useState } from "react";
import {
  ArrowLeftRight,
  BookOpenCheck,
  Building2,
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Command,
  Globe,
  Landmark,
  LayoutDashboard,
  LogOut,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { ROLE_LABELS } from "@/types/banking";
import { formatMoney } from "@/lib/money";
import { getScreenDef, SCREEN_REGISTRY, type ScreenCode } from "./screen-registry";
import { useWorkstation } from "./WorkstationContext";
import { FastpathModal } from "./FastpathModal";
import { DashboardPanel } from "@/components/modules/DashboardPanel";
import { ApprovalQueuePanel } from "@/components/modules/ApprovalQueuePanel";
import { QuickTellerTxPanel } from "@/components/modules/QuickTellerTxPanel";
import { CustomerAccountPanel } from "@/components/modules/CustomerAccountPanel";
import { GlLedgerPanel } from "@/components/modules/GlLedgerPanel";

function ScreenIcon({ code, className }: { code: ScreenCode; className?: string }) {
  switch (code) {
    case "DASH":
      return <LayoutDashboard className={className} />;
    case "QUEUE":
      return <CheckSquare className={className} />;
    case "TT-DEP":
      return <ArrowLeftRight className={className} />;
    case "CIF-ENQ":
      return <Users className={className} />;
    case "ACC-ENQ":
      return <Wallet className={className} />;
    case "GL-VIEW":
      return <BookOpenCheck className={className} />;
  }
}

function renderScreenContent(code: ScreenCode) {
  switch (code) {
    case "DASH":
      return <DashboardPanel />;
    case "QUEUE":
      return <ApprovalQueuePanel />;
    case "TT-DEP":
      return <QuickTellerTxPanel />;
    case "CIF-ENQ":
      return <CustomerAccountPanel initialMode="CIF" />;
    case "ACC-ENQ":
      return <CustomerAccountPanel initialMode="ACCOUNT" />;
    case "GL-VIEW":
      return <GlLedgerPanel />;
  }
}

export function WorkstationShell() {
  const {
    session,
    demoUsers,
    appMode,
    locale,
    setLocale,
    t,
    tabs,
    activeTabId,
    openTab,
    closeTab,
    setActiveTabId,
    setFastpathOpen,
    queueCounts,
    switchRole,
    logout,
  } = useWorkstation();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  if (!session) return null;

  const roleMeta = ROLE_LABELS[session.user.role];
  const pendingTotal =
    session.user.role === "TELLER_L1"
      ? queueCounts.reverted
      : session.user.role === "KSV_L2"
        ? queueCounts.pendingL2
        : queueCounts.pendingL2 + queueCounts.pendingL3;

  // Group sidebar items cleanly
  const groups = Array.from(
    new Map(
      SCREEN_REGISTRY.map((s) => [s.groupEn, { vi: s.groupVi, en: s.groupEn }]),
    ).values(),
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100">
      {/* 1. FIXED BANKING WORKSTATION HEADER */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#0B1F3A] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-500/20 ring-1 ring-sky-400/40">
              <Landmark className="h-4 w-4 text-sky-300" />
            </div>
            <div className="whitespace-nowrap leading-tight">
              <div className="text-xs font-bold tracking-wide text-white">
                CORE BANKING TRAINER
              </div>
              <div className="font-mono text-[10px] text-sky-300/90">
                {session.classroom.branchName} ({session.classroom.branchCode})
              </div>
            </div>
          </div>

          <div className="hidden h-5 w-px shrink-0 bg-slate-700 lg:block" />

          {/* Banking Business Date */}
          <div className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-sky-500/30 bg-sky-950/60 px-2 py-1 font-mono text-xs text-sky-200 lg:flex">
            <Calendar className="h-3.5 w-3.5 text-sky-400" />
            <span>{t("Ngày GD:", "Date:")}</span>
            <strong className="text-white">{session.classroom.businessDate}</strong>
          </div>

          {/* Fastpath Trigger */}
          <button
            type="button"
            onClick={() => setFastpathOpen(true)}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-slate-600 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-300 transition hover:border-sky-400 hover:text-white"
          >
            <Command className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden xl:inline">{t("Lệnh nhanh Fastpath...", "Fastpath...")}</span>
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Right Controls: Locale, Quick Role Switcher (Training), Logout */}
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            onClick={() => setLocale(locale === "vi-en" ? "en" : "vi-en")}
            title="Chuyển đổi song ngữ Việt-Anh / Tiếng Anh chuẩn T24"
            className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] font-medium text-slate-200 transition hover:border-sky-400"
          >
            <Globe className="h-3.5 w-3.5 text-sky-400" />
            {locale === "vi-en" ? "VI–EN" : "EN (T24)"}
          </button>

          {appMode === "training" ? (
            <div className="flex items-center gap-1.5 rounded border border-amber-400/30 bg-amber-950/40 px-2 py-1">
              <span className="hidden text-[10px] font-semibold tracking-wider text-amber-300 uppercase xl:inline">
                {t("Vai trò:", "Role:")}
              </span>
              <select
                aria-label="Chuyển vai trò thực hành 3 cấp"
                value={session.user.username}
                onChange={(e) => void switchRole(e.target.value)}
                className="bg-transparent font-mono text-xs font-semibold text-white outline-none"
              >
                {demoUsers.map((u) => (
                  <option key={u.id} value={u.username} className="bg-slate-900 text-white">
                    {ROLE_LABELS[u.role]?.short ?? u.role} — {u.username}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs">
              <span className="font-semibold text-sky-300">{roleMeta.short}</span>
              <span className="ml-1.5 text-slate-300">{session.user.username}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void logout()}
            title={t("Đăng xuất", "Logout")}
            className="flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:border-red-400 hover:bg-red-950/50 hover:text-red-200"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* 2. BODY: LEFT NAVIGATION RAIL + MULTI-TAB MDI WORKSPACE */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Collapsible Left Navigation Rail */}
        <aside
          className={`flex shrink-0 flex-col border-r border-slate-200 bg-white transition-all ${
            sidebarCollapsed ? "w-14" : "w-60"
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
            {!sidebarCollapsed && (
              <div className="truncate text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                {t("Danh mục Nghiệp vụ", "Core Modules")}
              </div>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title={sidebarCollapsed ? "Mở rộng menu" : "Thu gọn menu"}
            >
              {sidebarCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto p-2">
            {groups.map((grp) => {
              const items = SCREEN_REGISTRY.filter((s) => s.groupEn === grp.en);
              return (
                <div key={grp.en} className="mb-3">
                  {!sidebarCollapsed && (
                    <div className="mb-1 px-2 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                      {t(grp.vi, grp.en)}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const isActive = activeTabId === `tab-${item.code}`;
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => openTab(item.code)}
                          title={`${item.code} — ${t(item.titleVi, item.titleEn)}`}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs transition ${
                            isActive
                              ? "bg-[#0B1F3A] font-semibold text-white shadow-sm"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <ScreenIcon
                              code={item.code}
                              className={`h-4 w-4 shrink-0 ${
                                isActive ? "text-sky-300" : "text-slate-500"
                              }`}
                            />
                            {!sidebarCollapsed && (
                              <div className="min-w-0 truncate">
                                <div className="truncate">{t(item.titleVi, item.titleEn)}</div>
                                <div
                                  className={`font-mono text-[10px] ${
                                    isActive ? "text-sky-300" : "text-slate-400"
                                  }`}
                                >
                                  {item.code}
                                </div>
                              </div>
                            )}
                          </div>

                          {!sidebarCollapsed && item.code === "QUEUE" && pendingTotal > 0 && (
                            <span
                              className={`ml-1 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isActive
                                  ? "bg-amber-400 text-slate-950"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {pendingTotal}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          {/* Role & Approval Limit Card at Bottom of Sidebar */}
          {!sidebarCollapsed && (
            <div className="border-t border-slate-200 bg-slate-50 p-3 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Building2 className="h-3.5 w-3.5 text-sky-700" />
                {roleMeta.vi}
              </div>
              <div className="mt-1 text-slate-500">
                {t("Hạn mức KSV L2:", "KSV L2 Limit:")}{" "}
                <span className="font-num font-semibold text-slate-800">
                  {formatMoney(session.classroom.ksvApprovalLimitMinor, "VND")}
                </span>
              </div>
            </div>
          )}
        </aside>

        {/* Main MDI Multi-Tab Workspace */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Multi-tab Bar */}
          <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-200/70 px-2 pt-1">
            {tabs.map((tab) => {
              const def = getScreenDef(tab.code);
              const active = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-t-md border-x border-t px-3 text-xs transition ${
                    active
                      ? "border-slate-200 bg-white font-semibold text-[#0B1F3A]"
                      : "border-transparent bg-slate-200/60 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <ScreenIcon
                    code={tab.code}
                    className={`h-3.5 w-3.5 shrink-0 ${active ? "text-sky-600" : "text-slate-400"}`}
                  />
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">{def.code}</span>
                  <span className="max-w-36 truncate">{t(def.titleVi, def.titleEn)}</span>
                  {!tab.pinned && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Persistent Mounted Tab Panels (hidden via CSS so form state is NEVER lost!) */}
          <div className="relative min-h-0 flex-1 overflow-hidden bg-slate-50">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={
                  tab.id === activeTabId
                    ? "h-full w-full overflow-y-auto p-4"
                    : "hidden"
                }
              >
                {renderScreenContent(tab.code)}
              </div>
            ))}
          </div>
        </main>
      </div>

      {/* 3. BOTTOM WORKSTATION STATUS BAR */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-4 overflow-hidden whitespace-nowrap border-t border-slate-300 bg-slate-200/80 px-3 font-mono text-[11px] text-slate-600">
        <div className="flex shrink-0 items-center gap-2.5">
          <span>
            SANDBOX: <strong className="text-slate-800">{session.classroom.code}</strong>
          </span>
          <span>•</span>
          <span>
            MODE:{" "}
            <strong className="uppercase text-sky-800">{session.classroom.mode}</strong>
          </span>
          <span className="hidden md:inline">•</span>
          <span className="hidden items-center gap-1 text-emerald-700 md:inline-flex">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            GL Engine Active
          </span>
        </div>
        <div className="hidden truncate text-slate-500 lg:block">
          Ctrl+K Fastpath • Alt+W Đóng tab • Multi-tab State Preserved
        </div>
      </footer>

      <FastpathModal />
    </div>
  );
}
