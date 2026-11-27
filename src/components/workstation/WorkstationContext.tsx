"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { SessionContext } from "@/lib/auth";
import type { UserRole } from "@/types/banking";
import { getScreenDef, type ScreenCode } from "./screen-registry";

export type LocaleMode = "vi-en" | "en";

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

interface WorkstationContextValue {
  loadingSession: boolean;
  session: SessionContext | null;
  demoUsers: DemoUserItem[];
  appMode: "training" | "exam";
  locale: LocaleMode;
  setLocale: (loc: LocaleMode) => void;
  t: (vi: string, en: string) => string;
  tabs: OpenTab[];
  activeTabId: string;
  openTab: (code: ScreenCode) => void;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;
  fastpathOpen: boolean;
  setFastpathOpen: (open: boolean) => void;
  refreshTick: number;
  triggerRefresh: () => void;
  queueCounts: QueueCounts;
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
  const [locale, setLocale] = useState<LocaleMode>("vi-en");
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

  const triggerRefresh = useCallback(() => {
    setRefreshTick((prev) => prev + 1);
  }, []);

  const fetchSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      const data = await res.json();
      setSession(data.session ?? null);
      setDemoUsers(data.demoUsers ?? []);
      setAppMode(data.appMode === "exam" ? "exam" : "training");
    } catch (err) {
      console.error("Failed to fetch session:", err);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  // Keep sidebar queue badges updated whenever session or refreshTick changes
  useEffect(() => {
    if (!session) return;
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
    setRefreshTick((prev) => prev + 1);
    return { ok: true };
  }, []);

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
    setTabs([{ id: "tab-DASH", code: "DASH", pinned: true }]);
    setActiveTabId("tab-DASH");
  }, []);

  const t = useCallback(
    (vi: string, en: string) => (locale === "en" ? en : vi),
    [locale],
  );

  return (
    <WorkstationContext.Provider
      value={{
        loadingSession,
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
        fastpathOpen,
        setFastpathOpen,
        refreshTick,
        triggerRefresh,
        queueCounts,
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
