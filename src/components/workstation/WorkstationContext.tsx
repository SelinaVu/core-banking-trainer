"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { SessionContext } from "@/lib/auth";
import type { UserRole } from "@/types/banking";
import { getScreenDef, type ScreenCode } from "./screen-registry";

export type LocaleMode = "vi-en" | "en";
export type LearningMode = "guided" | "exam";

export interface DemoUserItem {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
}

export interface OpenTab {
  id: string;
  code: ScreenCode;
  pinned?: boolean;
}

export interface QueueCounts {
  pendingL2: number;
  pendingL3: number;
  reverted: number;
  authorized: number;
}

export interface ActiveAttemptStep {
  stepKey: string;
  labelVi: string;
  labelEn: string;
  screenCode: string;
  status: "COMPLETED" | "PENDING" | "MISSING";
  matchedTxRef: string | null;
}

export interface ActiveAttemptSummary {
  id: string;
  scenarioId: string;
  scenarioCode: string;
  scenarioTitle: string;
  scenarioModule: string;
  scenarioPromptVi: string;
  status: string;
  revertCount: number;
  transactionCount: number;
  stepProgress: ActiveAttemptStep[];
}

interface WorkstationContextValue {
  loadingSession: boolean;
  session: SessionContext | null;
  demoUsers: DemoUserItem[];
  appMode: "training" | "exam";
  learningMode: LearningMode;
  setLearningMode: (mode: LearningMode) => void;
  guidedDrawerOpen: boolean;
  setGuidedDrawerOpen: (open: boolean) => void;
  locale: LocaleMode;
  setLocale: (loc: LocaleMode) => void;
  t: (vi: string, en: string) => string;
  businessDate: string;
  refreshSession: () => Promise<void>;
  eodModalOpen: boolean;
  setEodModalOpen: (open: boolean) => void;
  tabs: OpenTab[];
  activeTabId: string;
  activeScreenCode: ScreenCode;
  openTab: (code: ScreenCode) => void;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  fastpathOpen: boolean;
  setFastpathOpen: (open: boolean) => void;
  refreshTick: number;
  triggerRefresh: () => void;
  queueCounts: QueueCounts;
  activeAttempt: ActiveAttemptSummary | null;
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  switchRole: (username: string) => Promise<void>;
  logout: () => Promise<void>;
}

const WorkstationContext = createContext<WorkstationContextValue | null>(null);

export function WorkstationProvider({ children }: { children: React.ReactNode }) {
  const [loadingSession, setLoadingSession] = useState(true);
  const [session, setSession] = useState<SessionContext | null>(null);
  const [demoUsers, setDemoUsers] = useState<DemoUserItem[]>([]);
  const [appMode, setAppMode] = useState<"training" | "exam">("training");
  const [learningMode, setLearningModeState] = useState<LearningMode>("guided");
  const [guidedDrawerOpen, setGuidedDrawerOpen] = useState(false);
  const [locale, setLocaleState] = useState<LocaleMode>("vi-en");
  const [eodModalOpen, setEodModalOpen] = useState(false);
  const [tabs, setTabs] = useState<OpenTab[]>([{ id: "tab-DASH", code: "DASH", pinned: true }]);
  const [activeTabId, setActiveTabId] = useState<string>("tab-DASH");
  const [fastpathOpen, setFastpathOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [queueCounts, setQueueCounts] = useState<QueueCounts>({
    pendingL2: 0,
    pendingL3: 0,
    reverted: 0,
    authorized: 0,
  });
  const [activeAttempt, setActiveAttempt] = useState<ActiveAttemptSummary | null>(null);

  const isExamLocked = appMode === "exam" || session?.classroom.mode === "exam";

  const setLearningMode = useCallback(
    (mode: LearningMode) => {
      if (isExamLocked && mode !== "exam") {
        return;
      }
      setLearningModeState(mode);
      if (mode === "exam") {
        setGuidedDrawerOpen(false);
        setLocaleState("en");
      } else {
        setLocaleState("vi-en");
      }
    },
    [isExamLocked],
  );

  const setLocale = useCallback(
    (loc: LocaleMode) => {
      if (isExamLocked && loc !== "en") {
        return;
      }
      setLocaleState(loc);
    },
    [isExamLocked],
  );

  const triggerRefresh = useCallback(() => {
    setRefreshTick((prev) => prev + 1);
  }, []);

  const fetchSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      const data = await res.json();
      setSession(data.session ?? null);
      setDemoUsers(data.demoUsers ?? []);
      const mode =
        data.appMode === "exam" || data.session?.classroom?.mode === "exam"
          ? "exam"
          : "training";
      setAppMode(mode);
      if (mode === "exam") {
        setLearningModeState("exam");
        setLocaleState("en");
        setGuidedDrawerOpen(false);
      }
    } catch (err) {
      console.error("Failed to fetch session:", err);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  useEffect(() => {
    if (!session) {
      setActiveAttempt(null);
      return;
    }
    let cancelled = false;
    fetch("/api/dashboard", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.counts) {
          setQueueCounts({
            pendingL2: d.counts.pendingL2 ?? 0,
            pendingL3: d.counts.pendingL3 ?? 0,
            reverted: d.counts.reverted ?? 0,
            authorized: d.counts.authorized ?? 0,
          });
        }
      })
      .catch(() => {});

    fetch("/api/attempts", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) {
          setActiveAttempt(d?.activeAttempt ?? null);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [session, refreshTick]);

  const openTab = useCallback((code: ScreenCode) => {
    const def = getScreenDef(code);
    const id = `tab-${code}`;
    setTabs((prev) => {
      if (prev.some((tab) => tab.id === id)) return prev;
      return [...prev, { id, code: def.code, pinned: def.pinned }];
    });
    setActiveTabId(id);
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      const target = prev.find((tab) => tab.id === id);
      if (!target || target.pinned) return prev;
      const next = prev.filter((tab) => tab.id !== id);
      setActiveTabId((curr) => {
        if (curr !== id) return curr;
        return next[next.length - 1]?.id ?? "tab-DASH";
      });
      return next;
    });
  }, []);

  // Global keyboard shortcuts: Ctrl+K / Cmd+K (Fastpath), Alt+W (Close current tab)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFastpathOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        closeTab(activeTabId);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTabId, closeTab]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error ?? "Đăng nhập thất bại." };
    }
    setSession(data.session);
    await fetchSession();
    setRefreshTick((prev) => prev + 1);
    return { ok: true };
  }, [fetchSession]);

  const switchRole = useCallback(async (username: string) => {
    const res = await fetch("/api/auth/session", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });
    if (res.ok) {
      const data = await res.json();
      setSession(data.session);
      setRefreshTick((prev) => prev + 1);
    }
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/session", { method: "DELETE" });
    setSession(null);
    setGuidedDrawerOpen(false);
    setTabs([{ id: "tab-DASH", code: "DASH", pinned: true }]);
    setActiveTabId("tab-DASH");
  }, []);

  const refreshSession = useCallback(async () => {
    await fetchSession();
    setRefreshTick((prev) => prev + 1);
  }, [fetchSession]);

  const t = useCallback((vi: string, en: string) => (locale === "en" ? en : vi), [locale]);

  const activeScreenCode =
    tabs.find((tab) => tab.id === activeTabId)?.code ?? "DASH";

  const businessDate = session?.classroom.businessDate ?? "2026-11-26";

  return (
    <WorkstationContext.Provider
      value={{
        loadingSession,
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
        refreshSession,
        eodModalOpen,
        setEodModalOpen,
        tabs,
        activeTabId,
        activeScreenCode,
        openTab,
        closeTab,
        setActiveTabId,
        fastpathOpen,
        setFastpathOpen,
        refreshTick,
        triggerRefresh,
        queueCounts,
        activeAttempt,
        login,
        switchRole,
        logout,
      }}
    >
      {children}
    </WorkstationContext.Provider>
  );
}

export function useWorkstation() {
  const ctx = useContext(WorkstationContext);
  if (!ctx) throw new Error("useWorkstation must be used within WorkstationProvider");
  return ctx;
}
