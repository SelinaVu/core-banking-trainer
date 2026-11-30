"use client";

import React, { useState } from "react";
import { GraduationCap, KeyRound, ShieldCheck, UserCheck } from "lucide-react";
import { ROLE_LABELS } from "@/types/banking";
import { useWorkstation } from "./WorkstationContext";

const TRAINING_QUICK_ROLES = [
  { username: "teller1", label: "Giao dịch viên (Lớp 1)", role: "TELLER_L1" as const },
  { username: "ksv1", label: "Kiểm soát viên (Lớp 2)", role: "KSV_L2" as const },
  { username: "giamdoc1", label: "Giám đốc Chi nhánh (Lớp 3)", role: "DIRECTOR_L3" as const },
  { username: "admin1", label: "Giảng viên / Quản trị", role: "ADMIN" as const },
];

export function LoginView() {
  const { login, appMode } = useWorkstation();
  const [username, setUsername] = useState("teller1");
  const [password, setPassword] = useState("123456");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await login(username, password);
    if (!res.ok) {
      setError(res.error ?? "Đăng nhập thất bại.");
    }
    setSubmitting(false);
  }

  async function quickLogin(u: string) {
    setUsername(u);
    setPassword("123456");
    setSubmitting(true);
    setError(null);
    const res = await login(u, "123456");
    if (!res.ok) setError(res.error ?? "Đăng nhập thất bại.");
    setSubmitting(false);
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#031634] lg:flex-row">
      {/* Left TDTU Corporate Banking Identity Panel */}
      <div className="relative hidden w-1/2 flex-col justify-between bg-gradient-to-br from-[#031634] via-[#0E326F] to-[#031634] p-12 text-white lg:flex">
        <div className="absolute inset-x-0 top-0 h-1 bg-[#C5050C]" />
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-[6px] border border-white/20 bg-white/10">
            <GraduationCap className="h-6 w-6 text-white" />
          </div>
          <div>
            <div className="font-display text-sm font-extrabold tracking-wide text-white uppercase">
              TDTU CORE BANKING TRAINER
            </div>
            <div className="text-xs text-blue-200/90">
              Ton Duc Thang University • Faculty of Finance &amp; Banking
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="inline-flex items-center gap-2 rounded-[5px] border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-blue-100">
            <span className="h-2 w-2 rounded-full bg-[#C5050C]" />
            T24 WORKSTATION • GUIDED &amp; EXAM LOCK MODE
          </div>
          <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight">
            Hệ thống mô phỏng Core Banking
            <span className="mt-1 block text-blue-200">
              Phân quyền 3 cấp &amp; Tài trợ Thương mại
            </span>
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-blue-100/80">
            Trạm thực hành nghiệp vụ ngân hàng thương mại chuẩn hóa: Giao dịch viên (L1) → Kiểm
            soát viên Tra soát (L2) → Giám đốc Chi nhánh (L3), Sổ cái Kế toán kép Nội/Ngoại bảng,
            Import L/C (UCP 600) &amp; Instant EOD.
          </p>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="rounded-[6px] border border-white/15 bg-white/5 p-3">
              <div className="font-mono text-xs font-bold text-blue-200">L1 • L2 • L3</div>
              <div className="mt-1 text-xs text-blue-100/80">Phê duyệt 3 cấp &amp; Smart Diff</div>
            </div>
            <div className="rounded-[6px] border border-white/15 bg-white/5 p-3">
              <div className="font-mono text-xs font-bold text-emerald-300">MT700 • GL</div>
              <div className="mt-1 text-xs text-blue-100/80">Live GL Nội/Ngoại bảng tức thì</div>
            </div>
            <div className="rounded-[6px] border border-white/15 bg-white/5 p-3">
              <div className="font-mono text-xs font-bold text-amber-300">GUIDED / EXAM</div>
              <div className="mt-1 text-xs text-blue-100/80">Trợ lý học tập &amp; Khóa ca thi</div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/10 pt-4 text-xs text-blue-200/80">
          <span>
            Chi nhánh: <strong className="font-mono text-white">CHI NHÁNH TÂN BÌNH (VN0010002)</strong>
          </span>
          <span className="font-mono text-blue-200">TDT-2026-K26</span>
        </div>
      </div>

      {/* Right Login Card */}
      <div className="flex flex-1 items-center justify-center bg-[#F7F7F7] p-6">
        <div className="w-full max-w-md rounded-[6px] border border-slate-200 bg-white p-8 shadow-lg">
          <div className="mb-6 flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-[#0E326F] text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#031634]">
                Đăng nhập Trạm Core Banking
              </h2>
              <p className="text-xs text-slate-500">TDTU Workstation Sign-On • Pass demo: 123456</p>
            </div>
          </div>

          {error && (
            <div className="mb-4 rounded-[5px] border border-red-200 bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#C5050C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Tên đăng nhập (User ID)
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full rounded-[5px] border border-slate-300 px-3 py-2 font-mono text-sm text-[#212529] focus:border-[#15489F] focus:outline-none focus:ring-2 focus:ring-[#15489F]/20"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Mật khẩu (Password)
              </label>
              <div className="relative">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-[5px] border border-slate-300 px-3 py-2 font-mono text-sm text-[#212529] focus:border-[#15489F] focus:outline-none focus:ring-2 focus:ring-[#15489F]/20"
                />
                <KeyRound className="pointer-events-none absolute top-2.5 right-3 h-4 w-4 text-slate-400" />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-[5px] bg-[#15489F] py-2.5 text-sm font-semibold text-white transition hover:bg-[#113B85] disabled:opacity-60"
            >
              {submitting ? "Đang xác thực..." : "Đăng nhập Workstation"}
            </button>
          </form>

          {appMode === "training" && (
            <div className="mt-6 border-t border-slate-200 pt-5">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <UserCheck className="h-3.5 w-3.5 text-[#15489F]" />
                Chọn nhanh vai trò thực hành (Chế độ Training):
              </div>
              <div className="grid grid-cols-1 gap-2">
                {TRAINING_QUICK_ROLES.map((u) => {
                  const meta = ROLE_LABELS[u.role];
                  return (
                    <button
                      key={u.username}
                      type="button"
                      disabled={submitting}
                      onClick={() => void quickLogin(u.username)}
                      className="flex items-center justify-between rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-[#15489F] hover:bg-[#15489F]/5"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#212529]">{u.label}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          user: {u.username}
                        </div>
                      </div>
                      <span className="rounded bg-[#0E326F]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0E326F]">
                        {meta?.short ?? u.role}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
