"use client";

import React, { useState } from "react";
import { Building2, KeyRound, ShieldCheck, UserCheck } from "lucide-react";
import { ROLE_LABELS } from "@/types/banking";
import { useWorkstation } from "./WorkstationContext";

export function LoginView() {
  const { login, demoUsers, appMode } = useWorkstation();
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
    <div className="flex min-h-screen bg-[#0B1F3A]">
      {/* Left Banking Identity Panel */}
      <div className="hidden w-1/2 flex-col justify-between bg-gradient-to-br from-[#0B1F3A] via-[#102A4C] to-[#081529] p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/20 ring-1 ring-sky-400/40">
            <Building2 className="h-5 w-5 text-sky-300" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-wide text-sky-300 uppercase">
              Next-Gen Core Banking Trainer
            </div>
            <div className="text-xs text-slate-400">
              TDT Commercial Bank Simulator • T24 Workstation Architecture
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <h1 className="text-3xl font-bold leading-tight tracking-tight">
            Hệ thống mô phỏng Core Banking
            <span className="block text-sky-300">Phân quyền 3 cấp &amp; Sổ cái Kế toán kép</span>
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-slate-300">
            Môi trường thực hành nghiệp vụ ngân hàng thương mại chuẩn hóa: Giao dịch viên (Lớp 1)
            → Kiểm soát viên Tra soát lỗi (Lớp 2) → Giám đốc Chi nhánh (Lớp 3), hạch toán kép
            bất biến nội/ngoại bảng và Tài trợ Thương mại (TTR, Nhờ thu, Import L/C).
          </p>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="rounded-lg border border-white/10 bg-white/5 p-3">
              <div className="font-mono text-xs font-semibold text-sky-300">LỚP 1 • L2 • L3</div>
              <div className="mt-1 text-xs text-slate-300">Phê duyệt đa cấp &amp; Escalation</div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 p-3">
              <div className="font-mono text-xs font-semibold text-emerald-300">Σ DR === Σ CR</div>
              <div className="mt-1 text-xs text-slate-300">Sổ cái GL bất biến Nội/Ngoại bảng</div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 p-3">
              <div className="font-mono text-xs font-semibold text-amber-300">CTRL+K • MDI</div>
              <div className="mt-1 text-xs text-slate-300">Fastpath &amp; Đa tab không mất form</div>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-400">
          Chi nhánh mặc định: <span className="font-mono text-slate-200">CHI NHANH TAN BINH</span> •
          Sandbox: <span className="font-mono text-slate-200">TDT-2026-K26</span>
        </div>
      </div>

      {/* Right Login Card */}
      <div className="flex flex-1 items-center justify-center bg-slate-100 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
          <div className="mb-6 flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-[#0B1F3A]" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">Đăng nhập Trạm Core Banking</h2>
              <p className="text-xs text-slate-500">Workstation Sign-On • Mật khẩu demo: 123456</p>
            </div>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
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
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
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
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                />
                <KeyRound className="pointer-events-none absolute top-2.5 right-3 h-4 w-4 text-slate-400" />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white transition hover:bg-[#14345e] disabled:opacity-60"
            >
              {submitting ? "Đang xác thực..." : "Đăng nhập Workstation"}
            </button>
          </form>

          {appMode === "training" && demoUsers.length > 0 && (
            <div className="mt-6 border-t border-slate-200 pt-5">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <UserCheck className="h-3.5 w-3.5 text-sky-600" />
                Chọn nhanh vai trò thực hành (Chế độ Training):
              </div>
              <div className="grid grid-cols-1 gap-2">
                {demoUsers.map((u) => {
                  const meta = ROLE_LABELS[u.role];
                  return (
                    <button
                      key={u.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => void quickLogin(u.username)}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-sky-400 hover:bg-sky-50"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-800">{u.fullName}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          user: {u.username}
                        </div>
                      </div>
                      <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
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
