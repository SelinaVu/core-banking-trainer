"use client";

import React, { useEffect, useState } from "react";
import { Building2, RefreshCw, Search, User } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface CustomerRow {
  id: string;
  cifNo: string;
  customerType: string;
  shortName: string;
  fullName: string;
  englishName: string | null;
  docType: string;
  docId: string;
  address: string;
  phone: string | null;
  legalRep: string | null;
  ubo: string | null;
  status: string;
  accounts: Array<{
    id: string;
    accountNo: string;
    accountType: string;
    currency: string;
    ledgerBalanceMinor: string;
    availableBalanceMinor: string;
  }>;
}

interface AccountRow {
  id: string;
  accountNo: string;
  accountType: string;
  productLine: string;
  currency: string;
  accountTitle: string;
  bicCode: string | null;
  ledgerBalanceMinor: string;
  blockedMinor: string;
  availableBalanceMinor: string;
  status: string;
  customer: { cifNo: string; fullName: string; customerType: string } | null;
}

export function CustomerAccountPanel({ initialMode }: { initialMode: "CIF" | "ACCOUNT" }) {
  const { t, refreshTick } = useWorkstation();
  const [query, setQuery] = useState("");
  const [accountTypeFilter, setAccountTypeFilter] = useState("ALL");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    if (initialMode === "CIF") {
      fetch(`/api/customers?q=${encodeURIComponent(query)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d?.customers) setCustomers(d.customers);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (accountTypeFilter !== "ALL") params.set("type", accountTypeFilter);
      fetch(`/api/accounts?${params.toString()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d?.accounts) setAccounts(d.accounts);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [initialMode, query, accountTypeFilter, refreshTick]);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            {initialMode === "CIF"
              ? t("Tra cứu Hồ sơ Khách hàng (CIF Enquiry)", "Customer CIF Enquiry")
              : t("Danh mục Tài khoản & Số dư (CASA / TF / Nostro)", "Account & Nostro Balances")}
          </h1>
          <p className="text-xs text-slate-500">
            Fastpath:{" "}
            <span className="font-mono font-semibold text-sky-700">
              {initialMode === "CIF" ? "CIF-ENQ" : "ACC-ENQ"}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {initialMode === "ACCOUNT" && (
            <select
              value={accountTypeFilter}
              onChange={(e) => setAccountTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">{t("Tất cả loại TK", "All Types")}</option>
              <option value="CASA">CASA</option>
              <option value="TF_DEPOSIT">TF Deposit (Ký quỹ)</option>
              <option value="NOSTRO">Nostro (NH Đại lý)</option>
            </select>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Tìm CIF, tên, số TK, BIC...", "Search CIF, name, account, BIC...")}
              className="rounded-lg border border-slate-300 py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>
          {loading && <RefreshCw className="h-4 w-4 animate-spin text-slate-400" />}
        </div>
      </div>

      {initialMode === "CIF" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {customers.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    {c.customerType === "CORPORATE" ? (
                      <Building2 className="h-4 w-4 text-sky-700" />
                    ) : (
                      <User className="h-4 w-4 text-emerald-700" />
                    )}
                  </div>
                  <div>
                    <div className="font-mono text-xs font-bold text-sky-700">CIF {c.cifNo}</div>
                    <div className="text-sm font-bold text-slate-900">{c.fullName}</div>
                  </div>
                </div>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                  {c.customerType}
                </span>
              </div>

              <div className="mt-3 space-y-1 text-xs text-slate-600">
                <div>
                  <strong>SWIFT Name:</strong> <span className="font-mono">{c.englishName ?? c.shortName}</span>
                </div>
                <div>
                  <strong>{c.docType}:</strong> <span className="font-mono">{c.docId}</span> •{" "}
                  <strong>Phone:</strong> {c.phone ?? "—"}
                </div>
                <div>
                  <strong>Địa chỉ:</strong> {c.address}
                </div>
                {c.legalRep && (
                  <div>
                    <strong>ĐDPL:</strong> {c.legalRep} • <strong>UBO:</strong> {c.ubo}
                  </div>
                )}
              </div>

              <div className="mt-3 border-t border-slate-100 pt-2.5">
                <div className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  {t(`Tài khoản liên kết (${c.accounts.length})`, `Linked Accounts (${c.accounts.length})`)}
                </div>
                <div className="space-y-1">
                  {c.accounts.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5 text-xs"
                    >
                      <div>
                        <span className="font-mono font-semibold text-slate-800">{a.accountNo}</span>
                        <span className="ml-1.5 rounded bg-slate-200 px-1 font-mono text-[10px] text-slate-600">
                          {a.accountType}
                        </span>
                      </div>
                      <span className="font-num font-bold text-slate-900">
                        {formatMoney(a.ledgerBalanceMinor, a.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Số Tài khoản</th>
                <th className="px-4 py-2.5">Loại / Sản phẩm</th>
                <th className="px-4 py-2.5">Tên Tài khoản / Chủ TK</th>
                <th className="px-4 py-2.5">CCY</th>
                <th className="px-4 py-2.5 text-right">Số dư Ghi sổ (Ledger)</th>
                <th className="px-4 py-2.5 text-right">Phong tỏa</th>
                <th className="px-4 py-2.5 text-right">Khả dụng (Available)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accounts.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono font-bold text-[#0B1F3A]">{a.accountNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                      {a.accountType}
                    </span>
                    {a.bicCode && (
                      <div className="mt-0.5 font-mono text-[10px] text-sky-700">{a.bicCode}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{a.accountTitle}</div>
                    {a.customer && (
                      <div className="text-[11px] text-slate-400">
                        CIF {a.customer.cifNo} — {a.customer.fullName}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-700">
                    {a.currency}
                  </td>
                  <td className="font-num px-4 py-2.5 text-right font-bold text-slate-900">
                    {formatMoney(a.ledgerBalanceMinor, a.currency, false)}
                  </td>
                  <td className="font-num px-4 py-2.5 text-right text-slate-500">
                    {formatMoney(a.blockedMinor, a.currency, false)}
                  </td>
                  <td className="font-num px-4 py-2.5 text-right font-semibold text-emerald-700">
                    {formatMoney(a.availableBalanceMinor, a.currency, false)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
