"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Flame,
  GraduationCap,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Target,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useWorkstation } from "@/components/workstation/WorkstationContext";
import type { ScreenCode } from "@/components/workstation/screen-registry";
import type {
  ErrorHeatmapEntry,
  GradingResult,
  ScenarioStepExpectation,
  StepGradingResult,
} from "@/engines/grading/grading-engine";
import { formatMoney } from "@/lib/money";

interface ScenarioItem {
  id: string;
  code: string;
  module: string;
  difficulty: string;
  title: string;
  businessDate: string;
  promptVi: string;
  steps: ScenarioStepExpectation[];
  fieldCount: number;
  attemptCount: number;
}

interface AttemptRecord {
  id: string;
  scenarioId: string;
  scenarioCode: string;
  scenarioTitle: string;
  scenarioModule: string;
  scenarioDifficulty: string;
  scenarioPromptVi: string;
  student: { id: string; username: string; fullName: string; role: string };
  status: string;
  score: number;
  maxScore: number;
  revertCount: number;
  startedAt: string;
  submittedAt: string | null;
  transactionCount: number;
  transactions: Array<{
    id: string;
    txRef: string;
    module: string;
    txType: string;
    currency: string;
    amountMinor: string;
    status: string;
    version: number;
    createdAt: string;
  }>;
  stepProgress: StepGradingResult[];
  gradingDetail: GradingResult | null;
}

interface GradebookReport {
  classroom: { code: string; name: string; mode: string };
  kpis: {
    totalAttempts: number;
    gradedAttempts: number;
    inProgressAttempts: number;
    averageScore: number;
    passRatePct: number;
  };
  rows: Array<{
    attemptId: string;
    studentUsername: string;
    studentName: string;
    scenarioCode: string;
    scenarioTitle: string;
    scenarioModule: string;
    status: string;
    score: number;
    maxScore: number;
    letterGrade: string;
    passed: boolean;
    processScore: number;
    accuracyScore: number;
    complianceScore: number;
    disciplineScore: number;
    revertCount: number;
    txCount: number;
    startedAt: string;
    submittedAt: string | null;
  }>;
  errorHeatmap: ErrorHeatmapEntry[];
}

type LabTab = "SCENARIOS" | "ATTEMPTS" | "GRADEBOOK";

function DifficultyBadge({ level }: { level: string }) {
  const styles =
    level === "ADVANCED"
      ? "bg-red-50 text-[#C5050C] border-red-200"
      : level === "INTERMEDIATE"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-emerald-50 text-emerald-700 border-emerald-200";
  const label =
    level === "ADVANCED"
      ? "Nâng cao"
      : level === "INTERMEDIATE"
        ? "Trung cấp"
        : "Cơ bản";
  return (
    <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${styles}`}>
      {label}
    </span>
  );
}

export function ScenarioGradingPanel() {
  const { session, t, openTab, refreshTick, triggerRefresh, activeAttempt } = useWorkstation();
  const isStaff = session?.user.role !== "TELLER_L1";
  const isAdmin = session?.user.role === "ADMIN";

  const [tab, setTab] = useState<LabTab>("SCENARIOS");
  const [scenarios, setScenarios] = useState<ScenarioItem[]>([]);
  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [report, setReport] = useState<GradebookReport | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string>("");
  const [reportScenarioFilter, setReportScenarioFilter] = useState<string>("ALL");

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Admin Create Scenario Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newCode, setNewCode] = useState("SC-TT-002");
  const [newModule, setNewModule] = useState<"TELLER" | "CREDIT" | "TTR" | "COLLECTION" | "IMPORT_LC">("TELLER");
  const [newDifficulty, setNewDifficulty] = useState<"BASIC" | "INTERMEDIATE" | "ADVANCED">("BASIC");
  const [newTitle, setNewTitle] = useState("");
  const [newPromptVi, setNewPromptVi] = useState("");
  const [newStepLabelVi, setNewStepLabelVi] = useState("Lập lệnh giao dịch tại quầy");
  const [newScreenCode, setNewScreenCode] = useState("TT-DEP");
  const [newFields, setNewFields] = useState<
    Array<{
      fieldPath: string;
      labelVi: string;
      expectedValue: string;
      comparator: "EXACT" | "CASE_INSENSITIVE" | "CONTAINS" | "STARTS_WITH" | "NUMERIC_TOLERANCE" | "GTE" | "LTE";
      weight: number;
      errorCode: string;
      hintVi: string;
    }>
  >([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [scRes, attRes] = await Promise.all([
        fetch("/api/scenarios", { cache: "no-store" }),
        fetch("/api/attempts", { cache: "no-store" }),
      ]);
      if (scRes.ok) {
        const scData = await scRes.json();
        setScenarios(scData.scenarios ?? []);
      }
      if (attRes.ok) {
        const attData = await attRes.json();
        const list: AttemptRecord[] = attData.attempts ?? [];
        setAttempts(list);
        setSelectedAttemptId((prev) =>
          prev && list.some((a) => a.id === prev) ? prev : list[0]?.id ?? "",
        );
      }
      if (isStaff) {
        const repUrl =
          reportScenarioFilter && reportScenarioFilter !== "ALL"
            ? `/api/grading/report?scenarioId=${encodeURIComponent(reportScenarioFilter)}`
            : "/api/grading/report";
        const repRes = await fetch(repUrl, { cache: "no-store" });
        if (repRes.ok) {
          setReport(await repRes.json());
        }
      }
    } catch (err) {
      console.error("Failed to load LAB-HUB:", err);
    } finally {
      setLoading(false);
    }
  }, [isStaff, reportScenarioFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  const selectedAttempt = useMemo(
    () => attempts.find((a) => a.id === selectedAttemptId) ?? attempts[0] ?? null,
    [attempts, selectedAttemptId],
  );

  async function handleStartScenario(
    sc: ScenarioItem,
    action: "START" | "RESET",
    jumpToFirstScreen = false,
  ) {
    setBusyId(sc.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, scenarioId: sc.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error ?? "Không thể mở phiên thực hành." });
        return;
      }
      setFeedback({
        type: "ok",
        text:
          action === "RESET"
            ? `Đã tạo phiên thực hành mới cho ${sc.code}. Mọi giao dịch bạn lập tiếp theo sẽ tự động gắn vào bài làm này.`
            : data.resumed
              ? `Đang tiếp tục phiên thực hành ${sc.code}.`
              : `Đã kích hoạt kịch bản ${sc.code}! Các giao dịch tạo mới sẽ tự động lưu vào bài làm.`,
      });
      if (data.attempt?.id) {
        setSelectedAttemptId(data.attempt.id);
      }
      triggerRefresh();
      await loadData();
      if (jumpToFirstScreen && sc.steps[0]?.screenCode) {
        openTab(sc.steps[0].screenCode as ScreenCode);
      }
    } finally {
      setBusyId(null);
    }
  }

  const MODULE_DEFAULTS: Record<
    "TELLER" | "CREDIT" | "TTR" | "COLLECTION" | "IMPORT_LC",
    { screenCode: string; labelVi: string }
  > = {
    TELLER: { screenCode: "TT-DEP", labelVi: "Lập lệnh giao dịch tại quầy" },
    CREDIT: { screenCode: "CR-OPS", labelVi: "Khởi tạo & Giải ngân khoản vay" },
    TTR: { screenCode: "TTR-IN", labelVi: "Chuyển tiền quốc tế TTR" },
    COLLECTION: { screenCode: "COL-OPS", labelVi: "Xử lý Nhờ thu xuất/nhập khẩu" },
    IMPORT_LC: { screenCode: "LC-ISS", labelVi: "Phát hành Thư tín dụng (MT700)" },
  };

  function handleNewModuleChange(mod: "TELLER" | "CREDIT" | "TTR" | "COLLECTION" | "IMPORT_LC") {
    setNewModule(mod);
    setNewScreenCode(MODULE_DEFAULTS[mod].screenCode);
    setNewStepLabelVi(MODULE_DEFAULTS[mod].labelVi);
  }

  async function handleCreateScenario(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const payload = {
        code: newCode.trim().toUpperCase(),
        module: newModule,
        difficulty: newDifficulty,
        title: newTitle.trim(),
        promptVi: newPromptVi.trim(),
        expected: {
          steps: [
            {
              stepKey: "STEP_1",
              labelVi: newStepLabelVi.trim() || MODULE_DEFAULTS[newModule].labelVi,
              labelEn: `${newModule} Step 1`,
              screenCode: newScreenCode.trim() || MODULE_DEFAULTS[newModule].screenCode,
              matchModule: newModule,
              matchTxTypes: [],
              requireAuthorized: true,
            },
          ],
          fields: newFields
            .filter((f) => f.fieldPath.trim() && f.expectedValue.trim())
            .map((f, idx) => ({
              fieldPath: f.fieldPath.trim(),
              labelVi: f.labelVi.trim() || f.fieldPath.trim(),
              labelEn: f.labelVi.trim() || f.fieldPath.trim(),
              stepKey: "STEP_1",
              expectedValue:
                f.comparator === "NUMERIC_TOLERANCE" || f.comparator === "GTE" || f.comparator === "LTE"
                  ? Number(f.expectedValue) || 0
                  : f.expectedValue.trim(),
              comparator: f.comparator,
              weight: Number(f.weight) > 0 ? Number(f.weight) : 10,
              errorCode: f.errorCode.trim() || `ERR_FIELD_${idx + 1}`,
              hintVi: f.hintVi.trim() || "Kiểm tra lại giá trị trường này theo đề bài.",
            })),
        },
      };

      const res = await fetch("/api/scenarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error ?? "Không thể tạo kịch bản mới.");
        return;
      }
      setCreateOpen(false);
      setNewTitle("");
      setNewPromptVi("");
      setNewFields([]);
      setFeedback({
        type: "ok",
        text: `Đã tạo kịch bản mới ${data.scenario.code}: ${data.scenario.title}.`,
      });
      setTab("SCENARIOS");
      await loadData();
    } catch {
      setCreateError("Lỗi kết nối máy chủ khi tạo kịch bản.");
    } finally {
      setCreating(false);
    }
  }

  async function handleGradeAttempt(attemptId: string) {
    setBusyId(attemptId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/attempts/${attemptId}/grade`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error ?? "Chấm điểm tự động thất bại." });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Đã chấm điểm tự động thành công: ${data.gradingResult.totalScore}/${data.gradingResult.maxScore} điểm (Xếp loại ${data.gradingResult.letterGrade}).`,
      });
      setSelectedAttemptId(attemptId);
      setTab("ATTEMPTS");
      triggerRefresh();
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-[#0E326F] text-white">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-[#15489F]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#15489F]">
                LAB-HUB
              </span>
              <h1 className="font-display text-base font-bold text-[#031634]">
                {t("Kho Kịch bản Thực hành & Chấm điểm Tự động", "Lab Scenarios & Auto-Grading Hub")}
              </h1>
            </div>
            <p className="text-xs text-slate-500">
              {t(
                "Nạp đề bài chuẩn HDSD, tự động gắn giao dịch vào phiên làm bài, chấm điểm 4 tiêu chí (SPEC 06) & Error Heatmap lớp học.",
                "Load lab scenarios, auto-link transactions, run 4-criterion grading (SPEC 06), and view class error heatmaps.",
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-[4px] bg-[#0E326F] px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-[#15489F]"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("Tạo kịch bản mới", "Create Scenario")}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("Làm mới", "Refresh")}
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setTab("SCENARIOS")}
          className={`flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-bold transition ${
            tab === "SCENARIOS"
              ? "bg-[#0E326F] text-white shadow-xs"
              : "bg-white text-slate-600 hover:bg-slate-100"
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          {t("Kho Kịch bản", "Scenario Loader")}
          <span className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]">
            {scenarios.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab("ATTEMPTS")}
          className={`flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-bold transition ${
            tab === "ATTEMPTS"
              ? "bg-[#0E326F] text-white shadow-xs"
              : "bg-white text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Award className="h-3.5 w-3.5" />
          {t("Bài làm & Phiếu điểm", "Attempts & Scores")}
          <span className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]">
            {attempts.length}
          </span>
        </button>

        {isStaff && (
          <button
            type="button"
            onClick={() => setTab("GRADEBOOK")}
            className={`flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-bold transition ${
              tab === "GRADEBOOK"
                ? "bg-[#0E326F] text-white shadow-xs"
                : "bg-white text-slate-600 hover:bg-slate-100"
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            {t("Bảng điểm & Error Heatmap", "Class Gradebook & Heatmap")}
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-[6px] border px-3.5 py-2.5 text-xs font-medium ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-[#C5050C]"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: SCENARIO LOADER */}
      {tab === "SCENARIOS" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {scenarios.map((sc) => {
            const isActive = activeAttempt?.scenarioId === sc.id;
            const myBest = attempts
              .filter(
                (a) =>
                  a.scenarioId === sc.id &&
                  a.student.id === session?.user.id &&
                  a.status === "GRADED",
              )
              .sort((a, b) => b.score - a.score)[0];

            return (
              <div
                key={sc.id}
                className={`flex flex-col justify-between rounded-[6px] border bg-white p-4 shadow-xs transition ${
                  isActive ? "border-[#15489F] ring-2 ring-[#15489F]/15" : "border-slate-200"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#031634] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {sc.code}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                        {sc.module}
                      </span>
                      <DifficultyBadge level={sc.difficulty} />
                    </div>
                    {isActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-[#15489F]">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#15489F]" />
                        {t("Đang thực hành", "Active")}
                      </span>
                    ) : myBest ? (
                      <span className="font-mono text-[11px] font-bold text-emerald-700">
                        {t("Điểm cao nhất:", "Best:")} {myBest.score}/{myBest.maxScore}
                      </span>
                    ) : null}
                  </div>

                  <h2 className="mt-2 font-display text-sm font-bold text-[#031634]">{sc.title}</h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{sc.promptVi}</p>

                  {/* Required Steps Preview */}
                  <div className="mt-3 space-y-1.5 rounded-[5px] border border-slate-100 bg-slate-50/80 p-2.5">
                    <div className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                      {t("Chuỗi bước nghiệp vụ cần hoàn thành", "Required Workflow Steps")} ({sc.steps.length})
                    </div>
                    {sc.steps.map((st, idx) => (
                      <div key={st.stepKey} className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 text-slate-700">
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#15489F]/10 font-mono text-[10px] font-bold text-[#15489F]">
                            {idx + 1}
                          </span>
                          {t(st.labelVi, st.labelEn)}
                        </span>
                        <button
                          type="button"
                          onClick={() => openTab(st.screenCode as ScreenCode)}
                          className="shrink-0 font-mono text-[10px] font-bold text-[#15489F] hover:underline"
                        >
                          [{st.screenCode}]
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-500">
                    {sc.fieldCount} {t("tiêu chí trường trọng yếu", "graded fields")} • {sc.attemptCount}{" "}
                    {t("lượt làm", "attempts")}
                  </span>

                  <div className="flex items-center gap-2">
                    {isActive && (
                      <button
                        type="button"
                        disabled={busyId === sc.id}
                        onClick={() => void handleStartScenario(sc, "RESET", false)}
                        className="flex items-center gap-1 rounded-[4px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {t("Làm lại", "Reset")}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyId === sc.id}
                      onClick={() => void handleStartScenario(sc, "START", true)}
                      className="flex items-center gap-1.5 rounded-[4px] bg-[#15489F] px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0E326F] disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {isActive
                        ? t("Mở màn hình làm bài", "Go to Screen")
                        : t("Bắt đầu thực hành", "Start Scenario")}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: ATTEMPTS & AUTO-GRADING DETAIL */}
      {tab === "ATTEMPTS" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left list */}
          <div className="space-y-2 lg:col-span-4">
            {attempts.length === 0 ? (
              <div className="rounded-[6px] border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                {t(
                  "Chưa có phiên bài làm nào. Hãy chọn một kịch bản ở tab Kho Kịch bản để bắt đầu.",
                  "No attempts yet. Start a scenario from the Scenario Loader tab.",
                )}
              </div>
            ) : (
              attempts.map((a) => {
                const selected = selectedAttempt?.id === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedAttemptId(a.id)}
                    className={`w-full rounded-[6px] border p-3 text-left transition ${
                      selected
                        ? "border-[#15489F] bg-blue-50/40 ring-1 ring-[#15489F]"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#0E326F]">
                        {a.scenarioCode}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          a.status === "GRADED"
                            ? a.score >= 50
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-[#C5050C]"
                            : a.status === "IN_PROGRESS"
                              ? "bg-blue-100 text-[#15489F]"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {a.status === "GRADED" ? `${a.score}/${a.maxScore}` : a.status}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-xs font-semibold text-[#212529]">
                      {a.scenarioTitle}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>{a.student.username}</span>
                      <span>
                        {a.transactionCount} GD • {a.revertCount} REVERT
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right detail */}
          <div className="lg:col-span-8">
            {!selectedAttempt ? (
              <div className="rounded-[6px] border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                {t("Chọn một phiên bài làm bên trái để xem chi tiết.", "Select an attempt to inspect.")}
              </div>
            ) : (
              <div className="space-y-4 rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#031634] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {selectedAttempt.scenarioCode}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        {selectedAttempt.student.fullName}
                      </span>
                    </div>
                    <h3 className="mt-1 font-display text-sm font-bold text-[#031634]">
                      {selectedAttempt.scenarioTitle}
                    </h3>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === selectedAttempt.id}
                    onClick={() => void handleGradeAttempt(selectedAttempt.id)}
                    className="flex items-center gap-1.5 rounded-[4px] bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {selectedAttempt.status === "GRADED"
                      ? t("Chấm điểm lại", "Re-Grade Attempt")
                      : t("Nộp bài & Chấm điểm Tự động", "Submit & Auto-Grade")}
                  </button>
                </div>

                {/* Live Step Checklist */}
                <div>
                  <div className="mb-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                    {t("Tiến độ bước nghiệp vụ", "Workflow Step Progress")}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {selectedAttempt.stepProgress.map((st) => (
                      <div
                        key={st.stepKey}
                        className={`flex items-center justify-between gap-2 rounded-[5px] border px-3 py-2 text-xs ${
                          st.status === "COMPLETED"
                            ? "border-emerald-200 bg-emerald-50/70"
                            : st.status === "PENDING"
                              ? "border-amber-200 bg-amber-50/70"
                              : "border-slate-200 bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-[#212529]">
                            {st.status === "COMPLETED" ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            ) : st.status === "PENDING" ? (
                              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            ) : (
                              <Target className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate">{t(st.labelVi, st.labelEn)}</span>
                          </div>
                          {st.matchedTxRef && (
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                              Ref: {st.matchedTxRef}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openTab(st.screenCode as ScreenCode)}
                          className="flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] font-bold text-[#15489F] hover:bg-blue-50"
                        >
                          {st.screenCode}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Linked Transactions */}
                <div>
                  <div className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                    {t("Giao dịch đã ghi nhận trong phiên bài làm", "Linked Attempt Transactions")} (
                    {selectedAttempt.transactions.length})
                  </div>
                  {selectedAttempt.transactions.length === 0 ? (
                    <div className="rounded border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-500">
                      {t(
                        "Chưa có giao dịch nào gắn vào phiên này. Hãy mở màn hình nghiệp vụ tương ứng và khởi tạo giao dịch.",
                        "No transactions recorded yet for this attempt.",
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded border border-slate-200">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">Ref</th>
                            <th className="px-2.5 py-1.5 text-left">Module / Type</th>
                            <th className="px-2.5 py-1.5 text-right">Số tiền</th>
                            <th className="px-2.5 py-1.5 text-center">Ver</th>
                            <th className="px-2.5 py-1.5 text-right">Trạng thái</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedAttempt.transactions.map((tx) => (
                            <tr key={tx.id}>
                              <td className="px-2.5 py-1.5 font-mono text-[11px] font-bold text-[#0E326F]">
                                {tx.txRef}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[11px]">
                                {tx.module} / {tx.txType}
                              </td>
                              <td className="font-num px-2.5 py-1.5 text-right font-semibold">
                                {formatMoney(tx.amountMinor, tx.currency)}
                              </td>
                              <td className="px-2.5 py-1.5 text-center font-mono text-[10px]">
                                v{tx.version}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-[10px] font-bold">
                                {tx.status}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Auto-Grading Scorecard (SPEC 06 §4.2) */}
                {selectedAttempt.gradingDetail && (
                  <div className="space-y-3 rounded-[6px] border border-indigo-200 bg-indigo-50/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="h-5 w-5 text-[#0E326F]" />
                        <span className="font-display text-sm font-bold text-[#031634]">
                          {t("Phiếu Chấm điểm Tự động (Rubric 100 điểm)", "Auto-Grading Scorecard (100 pts)")}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-3 py-1 font-mono text-sm font-black ${
                            selectedAttempt.gradingDetail.passed
                              ? "bg-emerald-600 text-white"
                              : "bg-[#C5050C] text-white"
                          }`}
                        >
                          {selectedAttempt.gradingDetail.totalScore} /{" "}
                          {selectedAttempt.gradingDetail.maxScore} (
                          {selectedAttempt.gradingDetail.letterGrade})
                        </span>
                      </div>
                    </div>

                    {/* 4 Criterion Cards */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        {
                          title: t("1. Quy trình & Đủ bước", "1. Workflow Steps"),
                          data: selectedAttempt.gradingDetail.breakdown.process,
                        },
                        {
                          title: t("2. Chính xác dữ liệu & SWIFT", "2. Field & SWIFT Accuracy"),
                          data: selectedAttempt.gradingDetail.breakdown.accuracy,
                        },
                        {
                          title: t("3. Tuân thủ GL / Phí / UCP 600", "3. GL / Fee / UCP 600 Compliance"),
                          data: selectedAttempt.gradingDetail.breakdown.compliance,
                        },
                        {
                          title: t("4. Kỷ luật thao tác (REVERT)", "4. Operational Discipline"),
                          data: selectedAttempt.gradingDetail.breakdown.discipline,
                        },
                      ].map((item) => (
                        <div
                          key={item.title}
                          className="rounded border border-slate-200 bg-white p-2.5"
                        >
                          <div className="flex items-center justify-between text-xs font-bold text-[#031634]">
                            <span>{item.title}</span>
                            <span className="font-mono text-[#15489F]">
                              {item.data.score}/{item.data.maxScore}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-600">{item.data.detailVi}</p>
                        </div>
                      ))}
                    </div>

                    {/* Field-by-field Diff Results */}
                    {selectedAttempt.gradingDetail.fieldDiffs.length > 0 && (
                      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left">{t("Tiêu chí trường", "Field")}</th>
                              <th className="px-2.5 py-1.5 text-left">{t("Giá trị thực tế", "Actual")}</th>
                              <th className="px-2.5 py-1.5 text-left">{t("Đáp án chuẩn", "Expected")}</th>
                              <th className="px-2.5 py-1.5 text-right">{t("Kết quả", "Result")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selectedAttempt.gradingDetail.fieldDiffs.map((d, idx) => (
                              <tr
                                key={`${d.fieldPath}-${idx}`}
                                className={
                                  d.status === "MATCH"
                                    ? "bg-white"
                                    : d.status === "MISMATCH"
                                      ? "bg-red-50/70"
                                      : "bg-amber-50/70"
                                }
                              >
                                <td className="px-2.5 py-1.5 font-medium text-slate-700">
                                  <div>{t(d.labelVi, d.labelEn)}</div>
                                  {d.status !== "MATCH" && (
                                    <div className="text-[10px] text-slate-500">{d.hintVi}</div>
                                  )}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px]">
                                  {d.actualValue === null ? "—" : String(d.actualValue)}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px] font-semibold text-emerald-700">
                                  {d.expectedValue === null ? "—" : String(d.expectedValue)}
                                </td>
                                <td className="px-2.5 py-1.5 text-right">
                                  {d.status === "MATCH" ? (
                                    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                                      <CheckCircle2 className="h-3 w-3" /> MATCH
                                    </span>
                                  ) : d.status === "MISMATCH" ? (
                                    <span className="inline-flex items-center gap-1 rounded bg-[#C5050C] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                      <XCircle className="h-3 w-3" /> MISMATCH
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800">
                                      <AlertTriangle className="h-3 w-3" /> MISSING
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CLASS GRADEBOOK & ERROR HEATMAP (STAFF ONLY) */}
      {tab === "GRADEBOOK" && isStaff && report && (
        <div className="space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                {t("Tổng lượt thực hành", "Total Attempts")}
              </div>
              <div className="font-num mt-1 text-2xl font-bold text-[#031634]">
                {report.kpis.totalAttempts}
              </div>
            </div>
            <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                {t("Đã chấm điểm", "Graded Attempts")}
              </div>
              <div className="font-num mt-1 text-2xl font-bold text-[#15489F]">
                {report.kpis.gradedAttempts}
              </div>
            </div>
            <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                {t("Điểm trung bình lớp", "Class Average")}
              </div>
              <div className="font-num mt-1 text-2xl font-bold text-emerald-700">
                {report.kpis.averageScore} / 100
              </div>
            </div>
            <div className="rounded-[6px] border border-slate-200 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                {t("Tỷ lệ Đạt (≥ 50đ)", "Pass Rate (≥ 50)")}
              </div>
              <div className="font-num mt-1 text-2xl font-bold text-indigo-700">
                {report.kpis.passRatePct}%
              </div>
            </div>
          </div>

          {/* Error Heatmap Card */}
          <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-[#C5050C]" />
                <h3 className="font-display text-sm font-bold text-[#031634]">
                  {t(
                    "Bản đồ nhiệt Lỗi phổ biến toàn lớp (Error Heatmap)",
                    "Classroom Error Heatmap",
                  )}
                </h3>
              </div>
              <span className="text-[11px] text-slate-500">
                {t("Thống kê từ các bài đã chấm", "Aggregated from graded attempts")}
              </span>
            </div>

            {report.errorHeatmap.length === 0 ? (
              <p className="text-xs text-slate-500">
                {t(
                  "Chưa ghi nhận lỗi sai nào từ các bài làm đã chấm điểm.",
                  "No field errors recorded across graded attempts yet.",
                )}
              </p>
            ) : (
              <div className="space-y-2.5">
                {report.errorHeatmap.map((item) => (
                  <div key={`${item.errorCode}-${item.fieldPath}`} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#C5050C]">
                          {item.errorCode}
                        </span>
                        <span className="font-medium text-slate-700">{item.labelVi}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          ({item.fieldPath})
                        </span>
                      </div>
                      <span className="font-mono text-xs font-bold text-[#C5050C]">
                        {item.errorRatePct}% ({item.errorCount}/{item.totalEvaluated})
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[#C5050C] transition-all"
                        style={{ width: `${Math.max(4, item.errorRatePct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Class Gradebook Table & CSV Export */}
          <div className="rounded-[6px] border border-slate-200 bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-sm font-bold text-[#031634]">
                  {t("Bảng điểm tổng hợp lớp", "Class Gradebook")} ({report.classroom.code})
                </h3>
                <select
                  value={reportScenarioFilter}
                  onChange={(e) => setReportScenarioFilter(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                >
                  <option value="ALL">{t("Tất cả kịch bản", "All Scenarios")}</option>
                  {scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.title}
                    </option>
                  ))}
                </select>
              </div>

              <a
                href={`/api/grading/report?format=csv${
                  reportScenarioFilter !== "ALL"
                    ? `&scenarioId=${encodeURIComponent(reportScenarioFilter)}`
                    : ""
                }`}
                className="flex items-center gap-1.5 rounded-[4px] bg-[#0E326F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#031634]"
              >
                <Download className="h-3.5 w-3.5" />
                {t("Xuất CSV (Excel)", "Export CSV")}
              </a>
            </div>

            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-2.5 py-2 text-left">Sinh viên</th>
                    <th className="px-2.5 py-2 text-left">Kịch bản</th>
                    <th className="px-2.5 py-2 text-center">Trạng thái</th>
                    <th className="px-2.5 py-2 text-right">QT (25)</th>
                    <th className="px-2.5 py-2 text-right">CX (40)</th>
                    <th className="px-2.5 py-2 text-right">TT (25)</th>
                    <th className="px-2.5 py-2 text-right">KL (10)</th>
                    <th className="px-2.5 py-2 text-right">Tổng điểm</th>
                    <th className="px-2.5 py-2 text-center">Loại</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.rows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-6 text-center text-slate-500">
                        {t("Chưa có dữ liệu bảng điểm.", "No gradebook records yet.")}
                      </td>
                    </tr>
                  ) : (
                    report.rows.map((r) => (
                      <tr key={r.attemptId} className="hover:bg-slate-50">
                        <td className="px-2.5 py-2">
                          <div className="font-semibold text-[#212529]">{r.studentName}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {r.studentUsername}
                          </div>
                        </td>
                        <td className="px-2.5 py-2">
                          <span className="font-mono text-[11px] font-bold text-[#0E326F]">
                            {r.scenarioCode}
                          </span>
                          <div className="max-w-52 truncate text-[11px] text-slate-500">
                            {r.scenarioTitle}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-center font-mono text-[10px] font-bold">
                          {r.status}
                        </td>
                        <td className="font-num px-2.5 py-2 text-right">{r.processScore}</td>
                        <td className="font-num px-2.5 py-2 text-right">{r.accuracyScore}</td>
                        <td className="font-num px-2.5 py-2 text-right">{r.complianceScore}</td>
                        <td className="font-num px-2.5 py-2 text-right">{r.disciplineScore}</td>
                        <td className="font-num px-2.5 py-2 text-right font-bold text-[#031634]">
                          {r.score}/{r.maxScore}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              r.status !== "GRADED"
                                ? "bg-slate-100 text-slate-500"
                                : r.passed
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-red-100 text-[#C5050C]"
                            }`}
                          >
                            {r.letterGrade}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Admin Create Scenario Modal */}
      {createOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[8px] border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="font-display text-sm font-bold text-[#031634]">
                  {t("Tạo kịch bản thực hành mới (Admin)", "Create New Lab Scenario (Admin)")}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {t(
                    "Kịch bản sẽ được lưu vào Kho Kịch bản của lớp học và sẵn sàng cho sinh viên thực hành.",
                    "The scenario will be saved to the classroom Scenario Loader.",
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateScenario(e)} className="space-y-3.5 p-5">
              {createError && (
                <div className="flex items-center gap-2 rounded-[5px] border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#C5050C]">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    {t("Mã kịch bản *", "Scenario Code *")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                    placeholder="SC-TT-002"
                    className="w-full rounded-[4px] border border-slate-300 px-2.5 py-1.5 font-mono text-xs focus:border-[#15489F] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    {t("Phân hệ (Module) *", "Module *")}
                  </label>
                  <select
                    value={newModule}
                    onChange={(e) =>
                      handleNewModuleChange(
                        e.target.value as "TELLER" | "CREDIT" | "TTR" | "COLLECTION" | "IMPORT_LC",
                      )
                    }
                    className="w-full rounded-[4px] border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#15489F] focus:outline-none"
                  >
                    <option value="TELLER">TELLER (Quầy & Tiền gửi)</option>
                    <option value="CREDIT">CREDIT (Tín dụng)</option>
                    <option value="TTR">TTR (Chuyển tiền quốc tế)</option>
                    <option value="COLLECTION">COLLECTION (Nhờ thu)</option>
                    <option value="IMPORT_LC">IMPORT_LC (L/C Nhập khẩu)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    {t("Độ khó", "Difficulty")}
                  </label>
                  <select
                    value={newDifficulty}
                    onChange={(e) =>
                      setNewDifficulty(e.target.value as "BASIC" | "INTERMEDIATE" | "ADVANCED")
                    }
                    className="w-full rounded-[4px] border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#15489F] focus:outline-none"
                  >
                    <option value="BASIC">Cơ bản (BASIC)</option>
                    <option value="INTERMEDIATE">Trung cấp (INTERMEDIATE)</option>
                    <option value="ADVANCED">Nâng cao (ADVANCED)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold text-slate-700">
                  {t("Tiêu đề kịch bản * (tối thiểu 5 ký tự)", "Scenario Title *")}
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="VD: Nộp tiền mặt VND tại quầy & Duyệt KSV"
                  className="w-full rounded-[4px] border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#15489F] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold text-slate-700">
                  {t("Đề bài / Yêu cầu nghiệp vụ * (tối thiểu 10 ký tự)", "Prompt / Business Case *")}
                </label>
                <textarea
                  required
                  minLength={10}
                  rows={3}
                  value={newPromptVi}
                  onChange={(e) => setNewPromptVi(e.target.value)}
                  placeholder="Mô tả chi tiết thông tin khách hàng, số tiền, loại tiền, chứng từ và yêu cầu hạch toán..."
                  className="w-full rounded-[4px] border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#15489F] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-[5px] border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    {t("Bước 1 — Màn hình thực hiện", "Step 1 — Screen Code")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newScreenCode}
                    onChange={(e) => setNewScreenCode(e.target.value)}
                    className="w-full rounded-[4px] border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#15489F] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    {t("Bước 1 — Mô tả bước", "Step 1 — Label")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newStepLabelVi}
                    onChange={(e) => setNewStepLabelVi(e.target.value)}
                    className="w-full rounded-[4px] border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#15489F] focus:outline-none"
                  />
                </div>
              </div>

              {/* Optional Expected Fields for Auto-Grading */}
              <div className="space-y-2 rounded-[5px] border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-700">
                    {t("Tiêu chí chấm điểm trường dữ liệu (tùy chọn)", "Expected Fields (Optional)")}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setNewFields((prev) => [
                        ...prev,
                        {
                          fieldPath: "amountMinor",
                          labelVi: "Số tiền giao dịch",
                          expectedValue: "50000000",
                          comparator: "NUMERIC_TOLERANCE",
                          weight: 20,
                          errorCode: "ERR_AMOUNT",
                          hintVi: "Kiểm tra lại số tiền giao dịch theo đề bài.",
                        },
                      ])
                    }
                    className="flex items-center gap-1 rounded border border-[#15489F]/30 bg-[#15489F]/5 px-2 py-1 text-[11px] font-semibold text-[#15489F] hover:bg-[#15489F]/10"
                  >
                    <Plus className="h-3 w-3" />
                    {t("Thêm tiêu chí", "Add Field")}
                  </button>
                </div>

                {newFields.map((field, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs"
                  >
                    <input
                      type="text"
                      value={field.fieldPath}
                      onChange={(e) =>
                        setNewFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, fieldPath: e.target.value } : item)),
                        )
                      }
                      placeholder="fieldPath"
                      className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      value={field.labelVi}
                      onChange={(e) =>
                        setNewFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, labelVi: e.target.value } : item)),
                        )
                      }
                      placeholder="Nhãn hiển thị"
                      className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    />
                    <input
                      type="text"
                      value={field.expectedValue}
                      onChange={(e) =>
                        setNewFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, expectedValue: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Giá trị chuẩn"
                      className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                    />
                    <input
                      type="number"
                      min={1}
                      value={field.weight}
                      onChange={(e) =>
                        setNewFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, weight: Number(e.target.value) || 10 } : item,
                          ),
                        )
                      }
                      title="Trọng số"
                      className="col-span-2 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => setNewFields((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-slate-400 hover:text-[#C5050C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-[4px] border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t("Hủy", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="flex items-center gap-1.5 rounded-[4px] bg-[#0E326F] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#15489F] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? t("Đang lưu...", "Saving...") : t("Lưu kịch bản", "Save Scenario")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
