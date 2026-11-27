"use client";

import { WorkstationProvider, useWorkstation } from "@/components/workstation/WorkstationContext";
import { LoginView } from "@/components/workstation/LoginView";
import { WorkstationShell } from "@/components/workstation/WorkstationShell";

function AppContent() {
  const { loadingSession, session } = useWorkstation();

  if (loadingSession) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0B1F3A] text-slate-200">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
          <p className="font-mono text-xs tracking-wider uppercase text-sky-200">
            Initializing Core Banking Workstation...
          </p>
        </div>
      </div>
    );
  }

  if (!session) {
    return <LoginView />;
  }

  return <WorkstationShell />;
}

export default function HomePage() {
  return (
    <WorkstationProvider>
      <AppContent />
    </WorkstationProvider>
  );
}
