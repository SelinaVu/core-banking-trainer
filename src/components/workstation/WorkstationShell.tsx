"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  BookOpenCheck,
  Building2,
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Command,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Globe,
  Globe2,
  GraduationCap,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  Sparkles,
  Users,
  Wallet,
  Workflow,
  X,
} from "lucide-react";
import { ROLE_LABELS, type UserRole } from "@/types/banking";
import { formatMoney } from "@/lib/money";
import { getScreenDef, SCREEN_REGISTRY, type ScreenCode } from "./screen-registry";
import { useWorkstation } from "./WorkstationContext";
import { FastpathModal } from "./FastpathModal";
import { GuidedDrawer } from "@/components/edtech/GuidedDrawer";
import { DashboardPanel } from "@/components/modules/DashboardPanel";
import { ApprovalQueuePanel } from "@/components/modules/ApprovalQueuePanel";
import { QuickTellerTxPanel } from "@/components/modules/QuickTellerTxPanel";
import { CreditOperationsPanel } from "@/components/modules/CreditOperationsPanel";
import { CustomerAccountPanel } from "@/components/modules/CustomerAccountPanel";
import { GlLedgerPanel } from "@/components/modules/GlLedgerPanel";
import { ImportLcPanel } from "@/components/modules/ImportLcPanel";
import { ImportLcLifecyclePanel } from "@/components/modules/ImportLcLifecyclePanel";
import { ImportCollectionPanel } from "@/components/modules/ImportCollectionPanel";
import { TtrPanel } from "@/components/modules/TtrPanel";
import { AccountStatementPanel } from "@/components/modules/AccountStatementPanel";
import { ScenarioGradingPanel } from "@/components/modules/ScenarioGradingPanel";

function ScreenIcon({ code, className }: { code: ScreenCode; className?: string }) {
  switch (code) {
    case "DASH":
      return <LayoutDashboard className={className} />;
    case "LAB-HUB":
      return <GraduationCap className={className} />;
    case "QUEUE":
      return <CheckSquare className={className} />;
    case "LC-ISS":
      return <FileText className={className} />;
    case "LC-OPS":
      return <Workflow className={className} />;
    case "COL-OPS":
      return <FileCheck2 className={className} />;
    case "TTR-IN":
      return <Globe2 className={className} />;
    case "TT-DEP":
      return <ArrowLeftRight className={className} />;
    case "CR-OPS":
      return <Landmark className={className} />;
    case "CIF-ENQ":
      return <Users className={className} />;
    case "ACC-ENQ":
      return <Wallet className={className} />;
    case "STMT":
      return <FileSpreadsheet className={className} />;
    case "GL-VIEW":
      return <BookOpenCheck className={className} />;
  }
}

function renderScreenContent(code: ScreenCode) {
  switch (code) {
    case "DASH":
      return <DashboardPanel />;
    case "LAB-HUB":
      return <ScenarioGradingPanel />;
    case "QUEUE":
      return <ApprovalQueuePanel />;
    case "LC-ISS":
      return <ImportLcPanel />;
    case "LC-OPS":
      return <ImportLcLifecyclePanel />;
    case "COL-OPS":
      return <ImportCollectionPanel />;
    case "TTR-IN":
      return <TtrPanel />;
    case "TT-DEP":
      return <QuickTellerTxPanel />;
    case "CR-OPS":
      return <CreditOperationsPanel />;
    case "CIF-ENQ":
      return <CustomerAccountPanel initialMode="CIF" />;
    case "ACC-ENQ":
      return <CustomerAccountPanel initialMode="ACCOUNT" />;
    case "STMT":
      return <AccountStatementPanel />;
    case "GL-VIEW":
      return <GlLedgerPanel />;
  }
}

function getRoleAccent(role: UserRole, isExam: boolean): {
  stripClass: string;
  pillClass: string;
  label: string;
} {
  if (isExam) {
    return {
      stripClass: "bg-[#C5050C]",
      pillClass: "border-red-400/50 bg-[#C5050C]/25 text-red-100",
      label: "EXAM LOCK",
    };
  }
  switch (role) {
    case "KSV_L2":
      return {
        stripClass: "bg-amber-500",
        pillClass: "border-amber-400/50 bg-amber-500/20 text-amber-100",
        label: "L2 KSV",
      };
    case "DIRECTOR_L3":
    case "ADMIN":
      return {
        stripClass: "bg-indigo-600",
        pillClass: "border-indigo-400/50 bg-indigo-500/25 text-indigo-100",
        label: "L3 DIRECTOR",
      };
    default:
      return {
        stripClass: "bg-[#15489F]",
        pillClass: "border-blue-400/40 bg-[#15489F]/40 text-blue-100",
        label: "L1 TELLER",
      };
  }
}

export function WorkstationShell() {
  const {
    session,
    demoUsers,
    appMode,
    learningMode,
    setLearningMode,
    guidedDrawerOpen,
    setGuidedDrawerOpen,
    locale,
    setLocale,
    t,
    businessDate,
    setEodModalOpen,
    tabs,
    activeTabId,
    activeScreenCode,
    openTab,
    closeTab,
    setActiveTabId,
    setFastpathOpen,
    queueCounts,
    activeAttempt,
    triggerRefresh,
    switchRole,
    logout,
  } = useWorkstation();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Auto-collapse left sidebar to 56px Icon Rail whenever Right Guided Drawer opens
  // or user switches to dense split-view KSV Approval Queue (protects 1366x768 lab screens)
  useEffect(() => {
    if (guidedDrawerOpen || activeScreenCode === "QUEUE") {
      setSidebarCollapsed(true);
    }
  }, [guidedDrawerOpen, activeScreenCode]);

  if (!session) return null;

  const isExam = learningMode === "exam";
  const roleMeta = ROLE_LABELS[session.user.role];
  const accent = getRoleAccent(session.user.role, isExam);
  const canOpenEod = session.user.role === "DIRECTOR_L3" || session.user.role === "ADMIN";

  const pendingTotal =
    session.user.role === "TELLER_L1"
      ? queueCounts.reverted
      : session.user.role === "KSV_L2"
        ? queueCounts.pendingL2
        : queueCounts.pendingL2 + queueCounts.pendingL3;

  const groups = Array.from(
    new Map(SCREEN_REGISTRY.map((s) => [s.groupEn, { vi: s.groupVi, en: s.groupEn }])).values(),
  );

  return (
    <div className="workstation-shell-root print-unlock flex h-screen flex-col overflow-hidden bg-[#F7F7F7]">
      {/* Subtle 2px TDTU Crimson brand hairline */}
      <div className="no-print h-[2px] w-full shrink-0 bg-[#C5050C]" />

      {/* 1. FIXED TDTU CORPORATE BANKING HEADER */}
      <header className="no-print flex h-13 shrink-0 items-center justify-between gap-2 overflow-hidden bg-gradient-to-r from-[#031634] via-[#0E326F] to-[#031634] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2">
          {/* TDTU Emblem & Brand */}
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] border border-white/20 bg-white/10">
              <GraduationCap className="h-4 w-4 text-white" />
              <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-[#031634] bg-[#C5050C]" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="font-display truncate text-xs font-extrabold tracking-wide text-white">
                TDTU CORE BANKING
              </div>
              <div className="max-w-[140px] truncate font-mono text-[10px] text-blue-200/85 xl:max-w-none">
                {session.classroom.branchName} ({session.classroom.branchCode})
              </div>
            </div>
          </div>

          <div className="hidden h-5 w-px shrink-0 bg-white/15 lg:block" />

          {/* Banking Business Date (Clickable for L3 Director EOD) */}
          <button
            type="button"
            onClick={() => {
              openTab("STMT");
              if (canOpenEod) setEodModalOpen(true);
            }}
            title={
              canOpenEod
                ? t("Bấm để mở Instant EOD Time Travel (GĐ L3)", "Click to open Instant EOD (L3)")
                : t("Ngày nghiệp vụ hiện tại của hệ thống", "Current Core Banking Business Date")
            }
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-xs text-blue-100 transition hover:border-blue-300/60 hover:bg-white/15 lg:flex"
          >
            <Calendar className="h-3.5 w-3.5 text-blue-300" />
            <span>{t("Ngày GD:", "COB:")}</span>
            <strong className="text-white">{businessDate}</strong>
          </button>

          {/* Fastpath Trigger */}
          <button
            type="button"
            onClick={() => setFastpathOpen(true)}
            title={t("Mở lệnh nhanh Fastpath (Ctrl+K)", "Open Fastpath Command Center (Ctrl+K)")}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border border-white/20 bg-[#031634]/70 px-2 py-1 text-xs text-blue-100 transition hover:border-blue-300 hover:text-white lg:px-2.5"
          >
            <Command className="h-3.5 w-3.5 text-blue-300" />
            <span className="hidden xl:inline">{t("Lệnh nhanh...", "Fastpath...")}</span>
            <kbd className="hidden rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white lg:inline">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Right Controls: Guided/Exam Toggle, Assistant Button, Locale, Role Switcher, Logout */}
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          {/* Guided Mode vs Exam Lock Segmented Switch (locked in official Exam Mode) */}
          {appMode !== "exam" && session.classroom.mode !== "exam" && (
            <div className="flex items-center rounded-[5px] border border-white/20 bg-[#031634]/80 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setLearningMode("guided")}
              className={`flex items-center gap-1 rounded-[4px] px-2 py-0.5 transition ${
                !isExam
                  ? "bg-[#15489F] text-white shadow-xs"
                  : "text-blue-200/75 hover:text-white"
              }`}
              title={t("Chế độ Hướng dẫn học tập", "Guided Learning Mode")}
            >
              <Sparkles className="h-3 w-3" />
              <span className="hidden md:inline">{t("Học tập", "Guided")}</span>
            </button>
            <button
              type="button"
              onClick={() => setLearningMode("exam")}
              className={`flex items-center gap-1 rounded-[4px] px-2 py-0.5 transition ${
                isExam
                  ? "bg-[#C5050C] text-white shadow-xs"
                  : "text-blue-200/75 hover:text-white"
              }`}
              title={t("Chế độ Thi (Khóa trợ lý & chuyển EN T24)", "Exam Lock Mode (Hints Locked)")}
            >
              <Lock className="h-3 w-3" />
              <span className="hidden xl:inline">{t("Chế độ Thi", "Exam")}</span>
              <span className="hidden md:inline xl:hidden">{t("Thi", "Exam")}</span>
            </button>
          </div>
          )}

          {/* Toggle Guided Drawer (only available in Guided Mode) */}
          {!isExam && (
            <button
              type="button"
              onClick={() => setGuidedDrawerOpen(!guidedDrawerOpen)}
              className={`flex items-center gap-1 rounded-[5px] border px-2 py-1 text-[11px] font-semibold transition ${
                guidedDrawerOpen
                  ? "border-emerald-400/60 bg-emerald-600 text-white"
                  : "border-white/20 bg-white/10 text-blue-100 hover:border-blue-300 hover:bg-white/15"
              }`}
              title={t("Bật/tắt bảng Trợ lý học tập bên phải", "Toggle Right Guided Assistant")}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">{t("Trợ lý", "Coach")}</span>
            </button>
          )}

          {/* Locale Switcher */}
          <button
            type="button"
            onClick={() => setLocale(locale === "vi-en" ? "en" : "vi-en")}
            title="Chuyển đổi song ngữ Việt-Anh / Tiếng Anh chuẩn T24"
            className="flex items-center gap-1 rounded-[5px] border border-white/15 bg-white/10 px-2 py-1 font-mono text-[11px] font-medium text-blue-100 transition hover:border-blue-300"
          >
            <Globe className="h-3.5 w-3.5 text-blue-300" />
            {locale === "vi-en" ? "VI–EN" : "EN (T24)"}
          </button>

          {/* 3-Tier Quick Role Switcher */}
          {appMode === "training" ? (
            <div className={`flex items-center gap-1.5 rounded-[5px] border px-2 py-1 ${accent.pillClass}`}>
              <span className="hidden font-mono text-[10px] font-bold uppercase xl:inline">
                {t("Vai trò:", "Role:")}
              </span>
              <select
                aria-label="Chuyển vai trò thực hành 3 cấp"
                value={session.user.username}
                onChange={(e) => void switchRole(e.target.value)}
                className="bg-transparent font-mono text-xs font-bold text-white outline-none"
              >
                {demoUsers.map((u) => (
                  <option key={u.id} value={u.username} className="bg-[#031634] text-white">
                    {ROLE_LABELS[u.role]?.short ?? u.role} — {u.username}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className={`rounded-[5px] border px-2.5 py-1 text-xs ${accent.pillClass}`}>
              <span className="font-bold">{roleMeta.short}</span>
              <span className="ml-1.5 opacity-90">{session.user.username}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void logout()}
            title={t("Đăng xuất", "Logout")}
            className="flex items-center rounded-[5px] border border-white/15 px-2 py-1 text-xs text-blue-100 transition hover:border-[#C5050C] hover:bg-[#C5050C]/30 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* 3px ROLE ACCENT STRIP (Teller Royal Blue / KSV Amber / Director Indigo / Exam Crimson) */}
      <div className={`h-[3px] w-full shrink-0 transition-colors ${accent.stripClass}`} />

      {/* Exam Mode Compact Lock Banner */}
      {isExam && (
        <div className="flex shrink-0 items-center justify-between border-b border-red-200 bg-[#FEF2F2] px-4 py-1 text-[11px] font-medium text-[#C5050C]">
          <div className="flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>EXAM MODE ACTIVE</strong> — Guided Assistant &amp; GL accounting hints are
              locked • T24 English terminology enforced.
            </span>
          </div>
          {appMode !== "exam" && session.classroom.mode !== "exam" && (
            <button
              type="button"
              onClick={() => setLearningMode("guided")}
              className="rounded border border-[#C5050C]/30 bg-white px-2 py-0.5 text-[10px] font-bold text-[#C5050C] hover:bg-red-50"
            >
              Exit Exam Mode
            </button>
          )}
        </div>
      )}

      {/* 2. BODY: LEFT NAVIGATION RAIL + MULTI-TAB MDI WORKSPACE + RIGHT GUIDED DRAWER */}
      <div className="print-unlock flex min-h-0 flex-1 overflow-hidden">
        {/* Collapsible Left Navigation Rail (56px Icon Rail or 244px Full Rail) */}
        <aside
          className={`no-print flex shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 ${
            sidebarCollapsed ? "w-14" : "w-[244px]"
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
            {!sidebarCollapsed && (
              <div className="font-display truncate text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                {t("Danh mục Nghiệp vụ", "Core Modules")}
              </div>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-[#0E326F]"
              title={sidebarCollapsed ? "Mở rộng menu" : "Thu gọn thành Icon Rail (56px)"}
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
                    <div className="mb-1 px-2 font-display text-[10px] font-bold tracking-wider text-slate-400 uppercase">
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
                          className={`relative flex w-full items-center justify-between rounded-[5px] px-2 py-2 text-left text-xs transition ${
                            isActive
                              ? "bg-[#0E326F] font-semibold text-white shadow-xs"
                              : "text-[#212529] hover:bg-slate-100"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <ScreenIcon
                              code={item.code}
                              className={`h-4 w-4 shrink-0 ${
                                isActive ? "text-blue-200" : "text-slate-500"
                              }`}
                            />
                            {!sidebarCollapsed && (
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{t(item.titleVi, item.titleEn)}</div>
                                <div className="mt-0.5 flex items-center gap-1.5">
                                  <span
                                    className={`font-mono text-[10px] ${
                                      isActive ? "text-blue-200" : "text-slate-400"
                                    }`}
                                  >
                                    {item.code}
                                  </span>
                                  {item.badgeTag && (
                                    <span
                                      className={`rounded px-1 py-px font-mono text-[9px] font-bold ${
                                        isActive
                                          ? "bg-white/20 text-white"
                                          : "bg-[#15489F]/10 text-[#15489F]"
                                      }`}
                                    >
                                      {item.badgeTag}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {!sidebarCollapsed && item.code === "QUEUE" && pendingTotal > 0 && (
                            <span
                              className={`ml-1 shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isActive
                                  ? "bg-amber-400 text-[#031634]"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {pendingTotal}
                            </span>
                          )}

                          {sidebarCollapsed && item.code === "QUEUE" && pendingTotal > 0 && (
                            <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-amber-500" />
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
              <div className="flex items-center gap-1.5 font-display font-bold text-[#031634]">
                <Building2 className="h-3.5 w-3.5 text-[#15489F]" />
                {t(roleMeta.vi, roleMeta.en)}
              </div>
              <div className="mt-1 text-slate-500">
                {t("Hạn mức KSV L2:", "KSV L2 Limit:")}{" "}
                <span className="font-num font-bold text-[#212529]">
                  {formatMoney(session.classroom.ksvApprovalLimitMinor, "VND")}
                </span>
              </div>
            </div>
          )}
        </aside>

        {/* Main MDI Multi-Tab Workspace */}
        <main className="print-unlock flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Multi-tab Bar */}
          <div className="no-print flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-200/75 px-2 pt-1">
            {tabs.map((tab) => {
              const def = getScreenDef(tab.code);
              const active = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-t-[5px] border-x border-t px-3 text-xs transition ${
                    active
                      ? "border-slate-200 border-t-2 border-t-[#15489F] bg-white font-semibold text-[#031634]"
                      : "border-transparent bg-slate-200/60 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <ScreenIcon
                    code={tab.code}
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-[#15489F]" : "text-slate-400"
                    }`}
                  />
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-slate-400">
                    {def.code}
                  </span>
                  <span className="max-w-40 truncate">{t(def.titleVi, def.titleEn)}</span>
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

          {/* Active Scenario Context Bar (when practicing a LAB-HUB scenario) */}
          {activeAttempt && (
            <div className="no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50/90 px-3 py-1.5 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[#0E326F] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  <GraduationCap className="h-3 w-3" />
                  {activeAttempt.scenarioCode}
                </span>
                <span className="max-w-xs truncate font-semibold text-[#031634]">
                  {activeAttempt.scenarioTitle}
                </span>
                <div className="hidden items-center gap-1 md:flex">
                  {activeAttempt.stepProgress.map((st) => (
                    <button
                      key={st.stepKey}
                      type="button"
                      onClick={() => openTab(st.screenCode as ScreenCode)}
                      title={t(st.labelVi, st.labelEn)}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold transition ${
                        st.status === "COMPLETED"
                          ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                          : st.status === "PENDING"
                            ? "border-amber-300 bg-amber-100 text-amber-800"
                            : "border-slate-300 bg-white text-slate-600 hover:border-[#15489F] hover:text-[#15489F]"
                      }`}
                    >
                      {st.status === "COMPLETED" ? "✓ " : st.status === "PENDING" ? "⏳ " : "• "}
                      {st.screenCode}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openTab("LAB-HUB")}
                  className="rounded bg-[#15489F] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0E326F]"
                >
                  {t("Về LAB-HUB nộp bài", "Go to LAB-HUB to Submit")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/attempts", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "EXIT", attemptId: activeAttempt.id }),
                    });
                    triggerRefresh();
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                >
                  {t("Thoát bài", "Exit")}
                </button>
              </div>
            </div>
          )}

          {/* Persistent Mounted Tab Panels (hidden via CSS so form state is NEVER lost) */}
          <div className="print-unlock relative min-h-0 flex-1 overflow-hidden bg-[#F7F7F7]">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={tab.id === activeTabId ? "print-unlock h-full w-full overflow-y-auto p-4" : "hidden"}
              >
                {renderScreenContent(tab.code)}
              </div>
            ))}
          </div>
        </main>

        {/* Contextual Right Guided Assistant Drawer (auto-hidden in Exam Mode) */}
        <GuidedDrawer />
      </div>

      {/* 3. BOTTOM WORKSTATION STATUS BAR */}
      <footer className="no-print flex h-7 shrink-0 items-center justify-between gap-4 overflow-hidden whitespace-nowrap border-t border-slate-300 bg-white px-3 font-mono text-[11px] text-slate-600">
        <div className="flex shrink-0 items-center gap-2.5">
          <span>
            TDTU LAB: <strong className="text-[#031634]">{session.classroom.code}</strong>
          </span>
          <span>•</span>
          <span>
            MODE:{" "}
            <strong className={isExam ? "text-[#C5050C]" : "text-[#15489F]"}>
              {isExam ? "EXAM LOCK" : "GUIDED TRAINING"}
            </strong>
          </span>
          <span className="hidden md:inline">•</span>
          <span className="hidden items-center gap-1 text-emerald-700 md:inline-flex">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            GL Double-Entry Engine Active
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
