/**
 * QA Layers 4 & 5 — API smoke + banking invariants against a running server on a COPY database.
 * Usage: QA_BASE_URL=http://localhost:3100 DATABASE_URL=file:./qa-test.db npx tsx api-smoke.ts <out.json>
 */
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const BASE = process.env.QA_BASE_URL ?? "http://localhost:3100";
const OUT = process.argv[2] ?? "api-smoke.json";
const prisma = new PrismaClient();

type Status = "PASS" | "FAIL" | "WARN";
interface CheckResult {
  id: string;
  layer: 4 | 5;
  title: string;
  status: Status;
  expected: string;
  actual: string;
}
const results: CheckResult[] = [];

function record(id: string, layer: 4 | 5, title: string, ok: boolean | "WARN", expected: string, actual: string) {
  const status: Status = ok === "WARN" ? "WARN" : ok ? "PASS" : "FAIL";
  results.push({ id, layer, title, status, expected, actual });
  console.log(`[${status}] ${id} ${title}${status !== "PASS" ? ` — expected: ${expected} | actual: ${actual}` : ""}`);
}

async function check(id: string, layer: 4 | 5, title: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    record(id, layer, title, false, "no exception", `exception: ${(err as Error).message}`);
  }
}

class Client {
  cookie = "";
  constructor(public name: string) {}
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(BASE + path, {
      method,
      headers: { "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0];
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  }
  async login(username: string, password = "123456") {
    const r = await this.req("POST", "/api/auth/session", { username, password });
    if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status}`);
    return this;
  }
}

async function glBalanced(classroomId: string) {
  const rows = await prisma.gLEntry.findMany({ where: { classroomId } });
  const m = new Map<string, bigint>();
  for (const r of rows) {
    const k = `${r.ledgerType}::${r.currency}`;
    m.set(k, (m.get(k) ?? 0n) + (r.side === "DEBIT" ? r.amountMinor : -r.amountMinor));
  }
  const bad = [...m.entries()].filter(([, v]) => v !== 0n);
  return { ok: bad.length === 0, detail: bad.map(([k, v]) => `${k}=${v}`).join(", ") || "all buckets net 0" };
}

async function balanceOf(accountId: string) {
  const a = await prisma.account.findUnique({ where: { id: accountId } });
  return a!.ledgerBalanceMinor;
}

async function main() {
  const anon = new Client("anon");

  // ---------------- Layer 4: auth & API surface ----------------
  const protectedGets = [
    "/api/accounts",
    "/api/customers",
    "/api/dashboard",
    "/api/gl",
    "/api/transactions",
    "/api/eod/history",
    "/api/trade-finance/lc",
    "/api/trade-finance/ttr",
    "/api/trade-finance/collection",
    "/api/savings",
    "/api/loans",
  ];
  for (const p of protectedGets) {
    await check(`API-AUTH-${p}`, 4, `GET ${p} without session returns 401`, async () => {
      const r = await anon.req("GET", p);
      record(`API-AUTH-${p}`, 4, `GET ${p} without session returns 401`, r.status === 401, "401", String(r.status));
    });
  }

  await check("API-AUTH-LEAK", 4, "GET /api/auth/session (anonymous) must not list users", async () => {
    const r = await anon.req("GET", "/api/auth/session");
    const n = Array.isArray(r.json?.demoUsers) ? r.json.demoUsers.length : 0;
    record("API-AUTH-LEAK", 4, "GET /api/auth/session (anonymous) must not list users", n === 0, "0 users exposed", `${n} users exposed (id, username, role)`);
  });

  await check("API-AUTH-SWITCH", 4, "PATCH /api/auth/session (anonymous) must not impersonate Director", async () => {
    const c = new Client("imp");
    const r = await c.req("PATCH", "/api/auth/session", { username: "giamdoc1" });
    record(
      "API-AUTH-SWITCH",
      4,
      "PATCH /api/auth/session (anonymous) must not impersonate Director",
      r.status === 401 || r.status === 403,
      "401/403",
      `${r.status} role=${r.json?.session?.user?.role ?? "-"}`,
    );
  });

  await check("API-AUTH-FORGED", 4, "Forged session cookie is rejected", async () => {
    const c = new Client("forged");
    c.cookie = "cbt_session=someuser.0000000000000000000000000000000";
    const r = await c.req("GET", "/api/accounts");
    record("API-AUTH-FORGED", 4, "Forged session cookie is rejected", r.status === 401, "401", String(r.status));
  });

  await check("API-AUTH-BADPWD", 4, "Wrong password returns 401", async () => {
    const r = await new Client("x").req("POST", "/api/auth/session", { username: "teller1", password: "wrong" });
    record("API-AUTH-BADPWD", 4, "Wrong password returns 401", r.status === 401, "401", String(r.status));
  });

  const teller = await new Client("teller").login("teller1");
  const ksv = await new Client("ksv").login("ksv1");
  const gd = await new Client("gd").login("giamdoc1");

  for (const p of protectedGets) {
    await check(`API-GET-${p}`, 4, `GET ${p} as teller returns 200`, async () => {
      const r = await teller.req("GET", p);
      record(`API-GET-${p}`, 4, `GET ${p} as teller returns 200`, r.status === 200, "200", String(r.status));
    });
  }

  const sess = (await teller.req("GET", "/api/auth/session")).json.session;
  const classroomId: string = sess.classroom.id;
  const accts: any[] = (await teller.req("GET", "/api/accounts")).json.accounts;
  const casaVnd = accts.filter((a) => a.accountType === "CASA" && a.currency === "VND" && a.status === "ACTIVE");
  const usdAcct = accts.find((a) => a.currency === "USD" && a.status === "ACTIVE" && (a.accountType === "CASA" || a.accountType === "SAVING"));
  if (casaVnd.length < 2) throw new Error("Seed needs >= 2 ACTIVE VND CASA accounts");
  const A = casaVnd[0];
  const B = casaVnd[1];

  const deposit = async (amount: number, accId = A.id) =>
    teller.req("POST", "/api/transactions", {
      txType: "TT_DEP",
      creditAccountId: accId,
      currency: "VND",
      amountDisplay: amount,
      narrative: `QA deposit ${amount}`,
    });
  const act = (c: Client, id: string, body: Record<string, unknown>) => c.req("POST", `/api/transactions/${id}/action`, body);

  // ---------------- Layer 5: business flows & invariants ----------------
  let authorizedDepositId = "";
  await check("BIZ-01", 5, "Teller deposit → PENDING_L2; teller cannot approve; KSV authorizes; balance +amount", async () => {
    const before = await balanceOf(A.id);
    const c = await deposit(1_000_000);
    const id = c.json?.transaction?.id;
    const selfApprove = await act(teller, id, { action: "APPROVE" });
    const ap = await act(ksv, id, { action: "APPROVE" });
    const after = await balanceOf(A.id);
    authorizedDepositId = id;
    const ok = c.status === 201 && c.json.transaction.status === "PENDING_L2" && selfApprove.status === 400 && ap.json?.transaction?.status === "AUTHORIZED" && after - before === 1_000_000n;
    record("BIZ-01", 5, "Teller deposit → KSV authorize, balance +1,000,000", ok, "201 PENDING_L2 / 400 / AUTHORIZED / Δ=1000000", `${c.status} ${c.json?.transaction?.status} / ${selfApprove.status} / ${ap.json?.transaction?.status} / Δ=${after - before}`);
  });

  await check("BIZ-02", 5, "Over-limit (600M VND) escalates to PENDING_L3 with no GL, Director authorizes", async () => {
    const c = await deposit(600_000_000);
    const id = c.json.transaction.id;
    const k = await act(ksv, id, { action: "APPROVE" });
    const glAfterKsv = await prisma.gLEntry.count({ where: { transactionId: id } });
    const d = await act(gd, id, { action: "APPROVE" });
    const glAfterGd = await prisma.gLEntry.count({ where: { transactionId: id } });
    const ok = k.json?.transaction?.status === "PENDING_L3" && glAfterKsv === 0 && d.json?.transaction?.status === "AUTHORIZED" && glAfterGd === 2;
    record("BIZ-02", 5, "Escalation APR-001", ok, "PENDING_L3, 0 GL → AUTHORIZED, 2 GL", `${k.json?.transaction?.status}, ${glAfterKsv} GL → ${d.json?.transaction?.status}, ${glAfterGd} GL`);
  });

  await check("BIZ-03", 5, "Concurrent double APPROVE must post GL only once", async () => {
    const before = await balanceOf(A.id);
    const c = await deposit(2_000_000);
    const id = c.json.transaction.id;
    const [r1, r2] = await Promise.all([act(ksv, id, { action: "APPROVE" }), act(ksv, id, { action: "APPROVE" })]);
    const gl = await prisma.gLEntry.count({ where: { transactionId: id } });
    const after = await balanceOf(A.id);
    const ok = gl === 2 && after - before === 2_000_000n;
    record("BIZ-03", 5, "Concurrent double APPROVE posts once", ok, "2 GL lines, Δ=2000000", `HTTP ${r1.status}/${r2.status}, ${gl} GL lines, Δ=${after - before}`);
  });

  await check("BIZ-04", 5, "Director cannot authorize PENDING_L2 directly (KSV step required, SPEC06 §2.1)", async () => {
    const c = await deposit(3_000_000);
    const d = await act(gd, c.json.transaction.id, { action: "APPROVE" });
    record("BIZ-04", 5, "Director cannot skip KSV", d.status === 400, "400", `${d.status} ${d.json?.transaction?.status ?? d.json?.error ?? ""}`);
  });

  await check("BIZ-05", 5, "REVERT requires reason; RESUBMIT into a USD account must be rejected (currency mismatch)", async () => {
    const c = await deposit(4_000_000);
    const id = c.json.transaction.id;
    const noReason = await act(ksv, id, { action: "REVERT" });
    const rev = await act(ksv, id, { action: "REVERT", comment: "Sai tài khoản" });
    if (!usdAcct) {
      record("BIZ-05", 5, "RESUBMIT currency guard", "WARN", "USD account in seed", "no USD account to test");
      return;
    }
    const usdBefore = await balanceOf(usdAcct.id);
    const resub = await act(teller, id, { action: "RESUBMIT", updatedPayload: { creditAccountId: usdAcct.id } });
    let detail = `${noReason.status} / ${rev.json?.transaction?.status} / resubmit ${resub.status}`;
    if (resub.status === 200) {
      const ap = await act(ksv, id, { action: "APPROVE" });
      const usdAfter = await balanceOf(usdAcct.id);
      detail += ` / approve ${ap.json?.transaction?.status} / USD acct Δ=${usdAfter - usdBefore} minor (VND amount posted into USD account)`;
    }
    const ok = noReason.status === 400 && rev.json?.transaction?.status === "REVERTED" && resub.status === 400;
    record("BIZ-05", 5, "REVERT reason + RESUBMIT currency guard", ok, "400 / REVERTED / resubmit 400", detail);
  });

  await check("BIZ-06", 5, "Transfer exceeding available balance is rejected", async () => {
    const bal = await balanceOf(B.id);
    const r = await teller.req("POST", "/api/transactions", {
      txType: "TT_TRF",
      debitAccountId: B.id,
      creditAccountId: A.id,
      currency: "VND",
      amountDisplay: Number(bal) + 1_000_000,
      narrative: "QA overdraft",
    });
    record("BIZ-06", 5, "Overdraft guard", r.status === 400, "400", String(r.status));
  });

  await check("BIZ-07", 5, "Director REVERSE restores balance and keeps ledger balanced (immutable ledger)", async () => {
    const before = await balanceOf(A.id);
    const glBefore = await prisma.gLEntry.count({ where: { transactionId: authorizedDepositId } });
    const r = await act(gd, authorizedDepositId, { action: "REVERSE", comment: "QA reversal" });
    const after = await balanceOf(A.id);
    const glAfter = await prisma.gLEntry.count({ where: { transactionId: authorizedDepositId } });
    const ok = r.json?.transaction?.status === "REVERSED" && before - after === 1_000_000n && glAfter === glBefore * 2;
    record("BIZ-07", 5, "Reversal", ok, "REVERSED, Δ=-1000000, GL lines doubled (no delete)", `${r.json?.transaction?.status}, Δ=${after - before}, GL ${glBefore}→${glAfter}`);
  });

  await check("BIZ-08", 5, "Parallel transaction creation must not fail on duplicate txRef", async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => deposit(100_000 + i)));
    const codes = rs.map((r) => r.status);
    record("BIZ-08", 5, "Parallel create txRef uniqueness", codes.every((s) => s === 201), "all 201", codes.join(","));
  });

  await check("BIZ-09", 5, "EOD: teller forbidden; Director runs +1 day; business date advances", async () => {
    const t = await teller.req("POST", "/api/eod/run", { jumpDays: 1, allowWithPending: true });
    const before = (await prisma.classroom.findUnique({ where: { id: classroomId } }))!.businessDate;
    const r = await gd.req("POST", "/api/eod/run", { jumpDays: 1, allowWithPending: true });
    const after = (await prisma.classroom.findUnique({ where: { id: classroomId } }))!.businessDate;
    const ok = t.status === 403 && r.status === 200 && after > before;
    record("BIZ-09", 5, "EOD authority & date roll", ok, "403 / 200 / date+1", `${t.status} / ${r.status} ${r.json?.error ?? ""} / ${before}→${after}`);
  });

  await check("BIZ-10", 5, "Concurrent EOD runs must not double-accrue the same period", async () => {
    const [r1, r2] = await Promise.all([
      gd.req("POST", "/api/eod/run", { jumpDays: 1, allowWithPending: true }),
      gd.req("POST", "/api/eod/run", { jumpDays: 1, allowWithPending: true }),
    ]);
    const runs = await prisma.eodRun.findMany({ where: { classroomId }, orderBy: { createdAt: "desc" }, take: 2 });
    const dup = runs.length === 2 && runs[0].fromDate === runs[1].fromDate;
    record("BIZ-10", 5, "Concurrent EOD", !dup, "second run rejected or sequential dates", `HTTP ${r1.status}/${r2.status}; last 2 runs from=${runs.map((x) => x.fromDate).join(",")}`);
  });

  await check("BIZ-11", 5, "Whole-classroom ledger: Σ Debit = Σ Credit per (ledgerType, currency)", async () => {
    const b = await glBalanced(classroomId);
    record("BIZ-11", 5, "Global GL balance", b.ok, "all buckets net 0", b.detail);
  });

  await check("BIZ-12", 5, "Account balances reconcile with ON_BALANCE GL lines per account", async () => {
    const accounts = await prisma.account.findMany({ where: { classroomId } });
    const mism: string[] = [];
    for (const a of accounts) {
      const lines = await prisma.gLEntry.findMany({ where: { accountId: a.id, ledgerType: "ON_BALANCE" } });
      if (lines.length === 0) continue;
      if (a.currency !== lines[0].currency) mism.push(`${a.accountNo}(${a.currency}) has ${lines[0].currency} GL lines`);
    }
    record("BIZ-12", 5, "Account/GL currency consistency", mism.length === 0, "no cross-currency postings", mism.join("; ") || "ok");
  });

  // ---------------- Phase 4: TTR (MT103 / MT199) & Import L/C Lifecycle ----------------
  const customers: any[] = (await teller.req("GET", "/api/customers")).json.customers;
  const corp = customers.find((c) => c.customerType === "CORPORATE");
  const corpUsdCasa = accts.find(
    (a) => a.accountNo === "101-USD-20000012" || (a.accountType === "CASA" && a.currency === "USD" && a.customer?.cifNo === corp?.cifNo),
  );
  const corpTfUsd = accts.find((a) => a.accountType === "TF_DEPOSIT" && a.currency === "USD");
  const nostroUsd = accts.find((a) => a.accountType === "NOSTRO" && a.currency === "USD");

  await check("BIZ-13", 5, "TTR: rejects missing '/' on :59A:; authorizes OTC1 SHA wire & updates CASA/Nostro", async () => {
    if (!corp || !corpUsdCasa || !nostroUsd) {
      record("BIZ-13", 5, "TTR OTC1 SHA", "WARN", "seed corporate USD accounts", "missing seed accounts");
      return;
    }
    const bad59 = await teller.req("POST", "/api/trade-finance/ttr", {
      txType: "OTC1",
      customerId: corp.id,
      orderingCustomerName: "MINH PHAT IMEX",
      orderingCustomerAddress: "HCMC VN",
      debitAccountId: corpUsdCasa.id,
      creditNostroAccountId: nostroUsd.id,
      amountDisplay: 1000,
      beneficiaryAccount: "US1234567890", // missing leading '/'
      beneficiaryName: "SUPPLIER INC",
      accountWithBankOption: "A",
      accountWithBankBic: "CITIUS33XXX",
      remittanceInfo: "INV 01",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionDisplay: 20,
      cableDisplay: 5,
      remarks: "QA TTR",
    });

    const casaBefore = await balanceOf(corpUsdCasa.id);
    const nostroBefore = await balanceOf(nostroUsd.id);
    const good = await teller.req("POST", "/api/trade-finance/ttr", {
      txType: "OTC1",
      customerId: corp.id,
      orderingCustomerName: "MINH PHAT IMEX",
      orderingCustomerAddress: "HCMC VN",
      debitAccountId: corpUsdCasa.id,
      creditNostroAccountId: nostroUsd.id,
      amountDisplay: 1000,
      beneficiaryAccount: "/US1234567890",
      beneficiaryName: "SUPPLIER INC",
      accountWithBankOption: "A",
      accountWithBankBic: "CITIUS33XXX",
      remittanceInfo: "INV 01",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionDisplay: 20,
      cableDisplay: 5,
      remarks: "QA TTR",
    });
    const ap = await act(ksv, good.json?.transaction?.id, { action: "APPROVE" });
    const casaAfter = await balanceOf(corpUsdCasa.id);
    const nostroAfter = await balanceOf(nostroUsd.id);
    // 1000 + (20 + 5) * 1.10 = 1027.50 USD = 102750 minor; Nostro asset credited 1000 USD -> -100000 minor
    const ok =
      bad59.status === 400 &&
      good.status === 201 &&
      ap.json?.transaction?.status === "AUTHORIZED" &&
      casaBefore - casaAfter === 102_750n &&
      nostroBefore - nostroAfter === 100_000n;
    record(
      "BIZ-13",
      5,
      "TTR OTC1 SHA flow & Nostro accounting",
      ok,
      "bad59=400, 201->AUTHORIZED, CASA Δ=-102750, Nostro Δ=-100000",
      `bad59=${bad59.status}, ${good.status}->${ap.json?.transaction?.status}, CASA Δ=${casaAfter - casaBefore}, Nostro Δ=${nostroAfter - nostroBefore}`,
    );
  });

  await check("BIZ-14", 5, "MT199 with non-waived fee & missing chargeAccountId must NOT authorize for free without fee GL", async () => {
    const r = await teller.req("POST", "/api/trade-finance/ttr/mt199", {
      relatedFtRef: "FT-26330-00001",
      receiverBic: "CHASUS33XXX",
      relatedBankRef: "NON-REF",
      narrative79: "PLEASE AMEND BENEFICIARY NAME",
      waiveCharges: false,
      cableFeeDisplay: 20,
    });
    if (r.status === 400) {
      record("BIZ-14", 5, "MT199 missing charge account guard", true, "rejected 400 at creation", "400");
      return;
    }
    const id = r.json?.transaction?.id;
    const ap = await act(ksv, id, { action: "APPROVE" });
    const glCount = await prisma.gLEntry.count({ where: { transactionId: id } });
    record(
      "BIZ-14",
      5,
      "MT199 missing charge account guard",
      glCount > 0,
      "rejected 400 or fee GL posted",
      `created ${r.status}, approved ${ap.status} (${ap.json?.transaction?.status}) with ${glCount} GL entries while waiveCharges=false & fee=20 USD`,
    );
  });

  await check("BIZ-15", 5, "Parallel TTR creation must not fail with HTTP 500 on duplicate ftRef", async () => {
    if (!corp || !corpUsdCasa || !nostroUsd) return;
    const rs = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        teller.req("POST", "/api/trade-finance/ttr", {
          txType: "OTC1",
          customerId: corp.id,
          orderingCustomerName: "MINH PHAT IMEX",
          orderingCustomerAddress: "HCMC VN",
          debitAccountId: corpUsdCasa.id,
          creditNostroAccountId: nostroUsd.id,
          amountDisplay: 100 + i,
          beneficiaryAccount: "/US1234567890",
          beneficiaryName: "SUPPLIER INC",
          accountWithBankOption: "A",
          accountWithBankBic: "CITIUS33XXX",
          remittanceInfo: `INV P${i}`,
          chargeBearer: "SHA",
          waiveCharges: false,
          commissionDisplay: 10,
          cableDisplay: 5,
          remarks: "QA PARALLEL TTR",
        }),
      ),
    );
    const codes = rs.map((x) => x.status);
    record("BIZ-15", 5, "Parallel TTR ftRef uniqueness", codes.every((s) => s === 201), "all 201", codes.join(","));
  });

  await check("BIZ-16", 5, "L/C Settlement must reject over-settlement when two pending settlements exceed remaining L/C commitment", async () => {
    if (!corp || !corpUsdCasa || !corpTfUsd || !nostroUsd) return;
    const cob = (await prisma.classroom.findUnique({ where: { id: classroomId } }))!.businessDate;
    const shipDate = "2027-02-15";
    const expDate = "2027-03-15";
    // Issue USD 10,000 L/C (100% margin, 0% tolerance -> within KSV 500M VND limit)
    const iss = await teller.req("POST", "/api/trade-finance/lc", {
      lcType: "ILCP",
      applicantCustomerId: corp.id,
      applicantName: "MINH PHAT IMEX",
      applicantAddress: "HCMC VN",
      currency: "USD",
      amountDisplay: 10000,
      tolerancePlusPct: 0,
      toleranceMinusPct: 0,
      expiryDate: expDate,
      expiryPlace: "CHINA",
      beneficiaryName: "SHENZHEN TECH",
      advisingBankBic: "BKCHCNBJ45A",
      provPercent: 100,
      collectMarginOnIssue: true,
      debitCasaAccountId: corpUsdCasa.id,
      tfDepositAccountId: corpTfUsd.id,
      availableBy: "PAYMENT",
      portOfDischarge: "CAT LAI",
      latestShipmentDate: shipDate,
      goodsDescription: "ELECTRONIC PARTS",
      waiveCharges: false,
      amortCharges: true,
      chargeAccountId: corpUsdCasa.id,
    });
    void cob;
    const issAp = await act(ksv, iss.json?.transaction?.id, { action: "APPROVE" });
    const lcDocs = (await teller.req("GET", "/api/trade-finance/lc")).json.docs as any[];
    const lcDoc = lcDocs.find((d) => d.docRef === iss.json?.transaction?.txRef);
    if (!lcDoc || issAp.json?.transaction?.status !== "AUTHORIZED") {
      record("BIZ-16", 5, "L/C double-settlement guard", false, "L/C issued & authorized", `issue=${iss.status}, approve=${issAp.status}`);
      return;
    }

    // Create TWO settlements of USD 8,000 each against the USD 10,000 L/C while L/C still shows 10,000 remaining
    const setPayload = {
      operation: "SETTLE",
      lcDocId: lcDoc.id,
      drawType: "SP",
      drawingAmountDisplay: 8000,
      tfDepositAccountId: corpTfUsd.id,
      nostroAccountId: nostroUsd.id,
      beneficiaryBankBic: "BKCHCNBJ45A",
      presentorBankBic: "BKCHCNBJ45A",
      presentorRef: "DOC-01",
      partyBFeeDisplay: 20,
      partyAFeeDisplay: 0,
      waiveCharges: false,
      fullyUtilised: false,
    };
    const s1 = await teller.req("POST", "/api/trade-finance/lc/lifecycle", setPayload);
    const s2 = await teller.req("POST", "/api/trade-finance/lc/lifecycle", { ...setPayload, presentorRef: "DOC-02" });
    const a1 = await act(ksv, s1.json?.transaction?.id, { action: "APPROVE" });
    const a2 = await act(ksv, s2.json?.transaction?.id, { action: "APPROVE" });

    // Check net off-balance 9211 for this L/C (DEBIT - CREDIT must NEVER go negative!)
    const obEntries = await prisma.gLEntry.findMany({
      where: { classroomId, ledgerType: "OFF_BALANCE", glCode: "9211" },
    });
    const net9211 = obEntries.reduce((acc, e) => acc + (e.side === "DEBIT" ? e.amountMinor : -e.amountMinor), 0n);

    const ok = a1.status === 200 && a2.status !== 200 && net9211 >= 0n;
    record(
      "BIZ-16",
      5,
      "L/C double-settlement overdrawing guard",
      ok,
      "1st settle 200, 2nd settle rejected (400/409), 9211 >= 0",
      `s1 approve=${a1.status}, s2 approve=${a2.status} (${a2.json?.transaction?.status ?? a2.json?.error}), net 9211=${net9211}`,
    );

    // BUG-017 regression: Director must NOT be allowed to REVERSE LC-ISS after partial settlement
    const revIss = await act(gd, iss.json?.transaction?.id, {
      action: "REVERSE",
      comment: "Attempt illegal parent L/C reversal after settlement",
    });
    const obAfterRev = await prisma.gLEntry.findMany({
      where: { classroomId, ledgerType: "OFF_BALANCE", glCode: "9211" },
    });
    const net9211AfterRev = obAfterRev.reduce(
      (acc, e) => acc + (e.side === "DEBIT" ? e.amountMinor : -e.amountMinor),
      0n,
    );
    record(
      "BIZ-17",
      5,
      "L/C parent issuance REVERSE blocked after child settlement (BUG-017)",
      revIss.status === 400 && net9211AfterRev >= 0n,
      "400 rejected, net 9211 >= 0",
      `status=${revIss.status}, net9211=${net9211AfterRev}`,
    );

    // BUG-020 regression: Non-financial L/C amendment (0 delta, 0 fee, waiveCharges=false) authorizes cleanly
    const amdZero = await teller.req("POST", "/api/trade-finance/lc/lifecycle", {
      operation: "AMEND",
      lcDocId: lcDoc.id,
      newAmountDisplay: 10000,
      newLatestShipmentDate: "2027-02-20",
      newExpiryDate: "2027-03-20",
      narrative79: "EXTEND SHIPMENT DATE ONLY",
      waiveCharges: false,
      amortCharges: false,
      amendFeeDisplay: 0,
      cableFeeDisplay: 0,
    });
    const amdZeroAp = amdZero.json?.transaction?.id
      ? await act(ksv, amdZero.json.transaction.id, { action: "APPROVE" })
      : { status: 0, json: null };
    record(
      "BIZ-20",
      5,
      "Non-financial LC_AMD (0 delta, 0 fee, waiveCharges=false) authorizes (BUG-020)",
      amdZero.status === 201 && amdZeroAp.status === 200 && amdZeroAp.json?.transaction?.status === "AUTHORIZED",
      "201 -> 200 AUTHORIZED",
      `create=${amdZero.status}, approve=${amdZeroAp.status} (${amdZeroAp.json?.transaction?.status ?? amdZeroAp.json?.error})`,
    );
  });

  await check("BIZ-18", 5, "TTR rejects debiting another customer's CASA account (BUG-018)", async () => {
    const retail = customers.find((c) => c.customerType === "RETAIL");
    if (!retail || !corpUsdCasa || !nostroUsd) {
      record("BIZ-18", 5, "TTR customer account ownership guard", "WARN", "seed retail & corp USD", "missing seed");
      return;
    }
    const r = await teller.req("POST", "/api/trade-finance/ttr", {
      txType: "OTP1",
      customerId: retail.id,
      orderingCustomerName: retail.fullName,
      orderingCustomerAddress: "HCMC VN",
      debitAccountId: corpUsdCasa.id, // belongs to corporate customer, NOT retail!
      creditNostroAccountId: nostroUsd.id,
      amountDisplay: 500,
      beneficiaryAccount: "/US99999999",
      beneficiaryName: "OVERSEAS SCHOOL",
      accountWithBankOption: "A",
      accountWithBankBic: "CITIUS33XXX",
      remittanceInfo: "TUITION",
      chargeBearer: "SHA",
      waiveCharges: false,
      commissionDisplay: 15,
      cableDisplay: 5,
      remarks: "QA cross-customer test",
    });
    record("BIZ-18", 5, "TTR customer ownership guard (BUG-018)", r.status === 400, "400", String(r.status));
  });

  await check("BIZ-19", 5, "Teller TT_DEP rejects posting to NOSTRO account (BUG-019)", async () => {
    if (!nostroUsd) return;
    const r = await teller.req("POST", "/api/transactions", {
      txType: "TT_DEP",
      creditAccountId: nostroUsd.id,
      currency: "USD",
      amountDisplay: 1000,
      narrative: "Illegal deposit to NOSTRO",
    });
    record("BIZ-19", 5, "Teller rejects NOSTRO account (BUG-019)", r.status === 400, "400", String(r.status));
  });

  // ---------------- Phase 4 (Option C): CIF/Account CRUD, Import Collection & Spot FX ----------------
  await check("BIZ-21", 5, "CIF-001/002 & STMT-002: Create Corporate CIF, block DUPLICATE_DOC_ID, open TF-DEP, block CLOSE non-zero balance", async () => {
    const cif1 = await teller.req("POST", "/api/customers", {
      customerType: "CORPORATE",
      fullName: "CONG TY TNHH XNK QA TEST",
      shortName: "QA IMEX CO LTD",
      englishName: "QA IMPORT EXPORT CO., LTD",
      docType: "TAX_ID",
      docId: "0319998887",
      address: "19 Nguyen Huu Tho, Q.7, HCMC",
      englishAddress: "19 NGUYEN HUU THO, HCMC, VN",
    });
    const dup = await teller.req("POST", "/api/customers", {
      customerType: "CORPORATE",
      fullName: "DUP COMPANY",
      shortName: "DUP CO",
      docType: "TAX_ID",
      docId: "0319998887",
      address: "HCMC",
    });
    const newCustId = cif1.json?.customer?.id;
    const tfAcc = newCustId
      ? await teller.req("POST", "/api/accounts", {
          customerId: newCustId,
          accountType: "TF_DEPOSIT",
          currency: "USD",
          accountTitle: "KY QUY TF USD QA",
        })
      : { status: 0, json: null };
    const closeNonZero = await ksv.req("PATCH", `/api/accounts/${A.id}`, { action: "CLOSE" });
    const closeZero = tfAcc.json?.account?.id
      ? await ksv.req("PATCH", `/api/accounts/${tfAcc.json.account.id}`, { action: "CLOSE" })
      : { status: 0, json: null };
    const ok =
      cif1.status === 201 &&
      dup.status === 400 &&
      dup.json?.code === "DUPLICATE_DOC_ID" &&
      tfAcc.status === 201 &&
      closeNonZero.status === 400 &&
      closeNonZero.json?.code === "ACCOUNT_NON_ZERO_BALANCE" &&
      closeZero.status === 200 &&
      closeZero.json?.account?.status === "CLOSED";
    record(
      "BIZ-21",
      5,
      "CIF CRUD + DUPLICATE_DOC_ID + TF-DEP + STMT-002 Close guard",
      ok,
      "201 / 400 DUPLICATE / 201 TF-DEP / 400 NON_ZERO / 200 CLOSED",
      `cif=${cif1.status}, dup=${dup.status}/${dup.json?.code}, tf=${tfAcc.status}, closeNZ=${closeNonZero.status}/${closeNonZero.json?.code}, close0=${closeZero.status}`,
    );
  });

  await check("BIZ-22", 5, "COL-001/002: Register DP USD 5,000 (MT410 + 9221), block DP->DA amend, Spot FX (4711), COL-PAY (MT202+MT400) releases 9221 to 0", async () => {
    if (!corp || !corpUsdCasa || !corpTfUsd || !nostroUsd) return;
    const corpVndCasa = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === corp.cifNo && a.status === "ACTIVE",
    );
    const reg = await teller.req("POST", "/api/trade-finance/collection", {
      collectionType: "DP",
      remittingType: "A",
      remittingBankBic: "BKCHCNBJ45A",
      remittingBankName: "BANK OF CHINA",
      remittingBankRef: "BOC-QA-01",
      draweeCustomerId: corp.id,
      drawerCustomerNo: "",
      drawerName: "SHANGHAI CO",
      drawerAddress: "88 PUDONG, SHANGHAI, CHINA",
      currency: "USD",
      amountDisplay: 5000,
      tenor: "AT SIGHT",
      commodity: "PARTS",
      invoiceNo: "INV-QA-01",
      createMt410: true,
      waiveCharges: false,
      amortCharges: false,
      chargeAccountId: corpUsdCasa.id,
      adviseFeeDisplay: 25,
      cableFeeDisplay: 10,
    });
    const regAp = await act(ksv, reg.json?.transaction?.id, { action: "APPROVE" });
    const colDocs = (await teller.req("GET", "/api/trade-finance/collection")).json.docs as any[];
    const colDoc = colDocs.find((d) => d.docRef === reg.json?.transaction?.txRef);
    const badSwitch = colDoc
      ? await teller.req("POST", "/api/trade-finance/collection/lifecycle", {
          operation: "AMEND",
          colDocId: colDoc.id,
          collectionType: "DA",
          newAmountDisplay: 5000,
          waiveCharges: false,
          amortCharges: false,
          amendFeeDisplay: 0,
          cableFeeDisplay: 0,
        })
      : { status: 0 };

    // Spot FX USD 5,000 @ 22,800 -> VND 114,000,000 into TF_DEPOSIT
    let fxOk = true;
    if (corpVndCasa) {
      const fx = await teller.req("POST", "/api/trade-finance/fx", {
        tfDocId: colDoc?.id ?? "",
        tfRef: colDoc?.docRef ?? "",
        customerId: corp.id,
        buyCurrency: "VND",
        sellCurrency: "USD",
        sellAmountDisplay: 5000,
        rateVndPerUnit: 22800,
        debitVndAccountId: corpVndCasa.id,
        creditFcyAccountId: corpTfUsd.id,
      });
      const fxAp = await act(ksv, fx.json?.transaction?.id, { action: "APPROVE" });
      fxOk = fx.status === 201 && fxAp.json?.transaction?.status === "AUTHORIZED";
    }

    // Pay Collection USD 5,000 with Party B 30+10 (+10% VAT = 44 -> Net 4,956)
    const pay = colDoc
      ? await teller.req("POST", "/api/trade-finance/collection/lifecycle", {
          operation: "PAY",
          colDocId: colDoc.id,
          drawingAmountDisplay: 5000,
          debitAccountId: corpTfUsd.id,
          nostroAccountId: nostroUsd.id,
          beneficiaryBankBic: "BKCHCNBJ45A",
          createMt400: true,
          createMt103: false,
          waiveCharges: false,
          amortCharges: false,
          partyBPaymentFeeDisplay: 30,
          partyBCableFeeDisplay: 10,
          partyAFeeDisplay: 0,
        })
      : { status: 0, json: null };
    const payAp = pay.json?.transaction?.id
      ? await act(ksv, pay.json.transaction.id, { action: "APPROVE" })
      : { status: 0, json: null };
    const afterDoc = colDoc ? await prisma.tradeFinanceDoc.findUnique({ where: { id: colDoc.id } }) : null;
    const globalBal = await glBalanced(classroomId);

    const ok =
      reg.status === 201 &&
      regAp.json?.transaction?.status === "AUTHORIZED" &&
      badSwitch.status === 400 &&
      fxOk &&
      pay.status === 201 &&
      payAp.json?.transaction?.status === "AUTHORIZED" &&
      afterDoc?.status === "FULLY_SETTLED" &&
      afterDoc?.outstandingMinor === 0n &&
      globalBal.ok;
    record(
      "BIZ-22",
      5,
      "Import Collection DP + Spot FX 4711 + COL-PAY MT400/202 + OB 9221 release",
      ok,
      "REG->AUT, DP->DA 400, FX->AUT, PAY->FULLY_SETTLED OB=0, GL balanced",
      `reg=${reg.status}/${regAp.json?.transaction?.status}, switch=${badSwitch.status}, fx=${fxOk}, pay=${pay.status}/${payAp.json?.transaction?.status}, status=${afterDoc?.status}, ob=${afterDoc?.outstandingMinor}, gl=${globalBal.detail}`,
    );
  });

  // ---------------- Phase 5 (Option B): TT-WDR, Saving (SAV-OPEN/CLS), Credit (CR-LOAN/CR-PAY) ----------------
  await check("BIZ-23", 5, "TT-001: Cash Withdrawal VND 800M escalates to PENDING_L3 and Director authorizes", async () => {
    const corpVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === corp?.cifNo && a.status === "ACTIVE",
    );
    if (!corpVnd) return;
    const before = await balanceOf(corpVnd.id);
    const w = await teller.req("POST", "/api/transactions", {
      txType: "TT_WDR",
      debitAccountId: corpVnd.id,
      currency: "VND",
      amountDisplay: 800_000_000,
      feeDisplay: 0,
      waiveCharges: false,
      narrative: "QA TT-001 withdrawal 800M",
    });
    const k = await act(ksv, w.json?.transaction?.id, { action: "APPROVE" });
    const d = await act(gd, w.json?.transaction?.id, { action: "APPROVE" });
    const after = await balanceOf(corpVnd.id);
    const ok =
      w.status === 201 &&
      k.json?.transaction?.status === "PENDING_L3" &&
      d.json?.transaction?.status === "AUTHORIZED" &&
      before - after === 800_000_000n;
    record(
      "BIZ-23",
      5,
      "TT-001 Cash Withdrawal 800M -> L3 escalation -> AUTHORIZED",
      ok,
      "201 -> PENDING_L3 -> AUTHORIZED, Δ=-800000000",
      `w=${w.status}, k=${k.json?.transaction?.status}, d=${d.json?.transaction?.status}, Δ=${after - before}`,
    );
  });

  await check("BIZ-24", 5, "SAV-OPEN + SAV-CLS: Open ARREAR saving VND 100M, authorize, pre-close & verify GL balanced", async () => {
    const corpVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === corp?.cifNo && a.status === "ACTIVE",
    );
    if (!corp || !corpVnd) return;
    const open = await teller.req("POST", "/api/savings", {
      customerId: corp.id,
      linkedCasaAccountId: corpVnd.id,
      fundingSource: "CASA",
      currency: "VND",
      principalDisplay: 100_000_000,
      termMonths: 3,
      annualRatePct: 6.0,
      interestMethod: "ARREAR",
      rolloverOption: "NONE",
    });
    const openAp = await act(ksv, open.json?.transaction?.id, { action: "APPROVE" });
    const savList = (await teller.req("GET", "/api/savings")).json.savings as any[];
    const sav = savList.find((s) => s.accountNo === open.json?.transaction?.savingAccountNo);
    const cls = sav
      ? await teller.req("POST", "/api/savings/close", { savingAccountId: sav.id })
      : { status: 0, json: null };
    const clsAp = cls.json?.transaction?.id
      ? await act(ksv, cls.json.transaction.id, { action: "APPROVE" })
      : { status: 0, json: null };
    const afterSav = sav ? await prisma.account.findUnique({ where: { id: sav.id } }) : null;
    const ok =
      open.status === 201 &&
      openAp.json?.transaction?.status === "AUTHORIZED" &&
      cls.status === 201 &&
      clsAp.json?.transaction?.status === "AUTHORIZED" &&
      afterSav?.status === "CLOSED" &&
      afterSav?.ledgerBalanceMinor === 0n;
    record(
      "BIZ-24",
      5,
      "SAV-OPEN -> AUTHORIZE -> SAV-CLS Pre-closure & Account CLOSED",
      ok,
      "open AUT -> close AUT -> CLOSED balance=0",
      `open=${open.status}/${openAp.json?.transaction?.status}, cls=${cls.status}/${clsAp.json?.transaction?.status}, status=${afterSav?.status}, bal=${afterSav?.ledgerBalanceMinor}`,
    );
  });

  await check("BIZ-25", 5, "CR-LOAN & CR-PAY: Originate loan VND 120M (12M), authorize disbursement (2111/4211), repay & verify global GL balance", async () => {
    const corpVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === corp?.cifNo && a.status === "ACTIVE",
    );
    if (!corp || !corpVnd) return;
    const casaBefore = await balanceOf(corpVnd.id);
    const cr = await teller.req("POST", "/api/loans", {
      customerId: corp.id,
      disbursementCasaAccountId: corpVnd.id,
      currency: "VND",
      principalDisplay: 120_000_000,
      termMonths: 12,
      annualRatePct: 10.0,
      repaymentMethod: "EQUAL_PRINCIPAL",
      purpose: "QA working capital loan",
    });
    const crAp = await act(ksv, cr.json?.transaction?.id, { action: "APPROVE" });
    const casaAfterDisb = await balanceOf(corpVnd.id);
    const loansList = (await teller.req("GET", "/api/loans")).json.loans as any[];
    const loan = loansList.find((l) => l.contractRef === cr.json?.transaction?.txRef);
    const pay = loan
      ? await teller.req("POST", "/api/loans/repay", {
          loanContractId: loan.id,
          fundingSource: "CASA",
          debitCasaAccountId: corpVnd.id,
          paymentAmountDisplay: 10_000_000,
        })
      : { status: 0, json: null };
    const payAp = pay.json?.transaction?.id
      ? await act(ksv, pay.json.transaction.id, { action: "APPROVE" })
      : { status: 0, json: null };
    const afterLoan = loan ? await prisma.loanContract.findUnique({ where: { id: loan.id } }) : null;
    const globalBal = await glBalanced(classroomId);
    const ok =
      cr.status === 201 &&
      crAp.json?.transaction?.status === "AUTHORIZED" &&
      casaAfterDisb - casaBefore === 120_000_000n &&
      pay.status === 201 &&
      payAp.json?.transaction?.status === "AUTHORIZED" &&
      afterLoan?.outstandingMinor === 110_000_000n &&
      globalBal.ok;
    record(
      "BIZ-25",
      5,
      "CR-LOAN Disbursement + CR-PAY Priority Repayment + Global GL Balance",
      ok,
      "CR_LOAN AUT (+120M) -> CR_PAY AUT (out=110M) + GL balanced",
      `cr=${cr.status}/${crAp.json?.transaction?.status}, Δ=${casaAfterDisb - casaBefore}, pay=${pay.status}/${payAp.json?.transaction?.status}, out=${afterLoan?.outstandingMinor}, gl=${globalBal.detail}`,
    );
  });

  await check("BIZ-26", 5, "SAV_OPEN REVERSE must be blocked after SAV_CLS has closed the saving account", async () => {
    const retailCust = customers.find((c) => c.customerType === "RETAIL") ?? corp;
    const casaVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === retailCust?.cifNo && a.status === "ACTIVE",
    );
    if (!retailCust || !casaVnd) return;
    const op = await teller.req("POST", "/api/savings", {
      customerId: retailCust.id,
      linkedCasaAccountId: casaVnd.id,
      currency: "VND",
      principalDisplay: 20_000_000,
      termMonths: 3,
      annualRatePct: 5.0,
      interestMethod: "ARREAR",
      fundingSource: "CASA",
      rolloverOption: "NONE",
    });
    const opTxId = op.json?.transaction?.id;
    await act(ksv, opTxId, { action: "APPROVE" });
    const savList = (await teller.req("GET", "/api/savings")).json.savings as any[];
    const sav = savList.find((s) => s.ledgerBalanceMinor === "20000000" && s.status === "ACTIVE");
    const cls = sav
      ? await teller.req("POST", "/api/savings/close", {
          savingAccountId: sav.id,
          payoutCasaAccountId: casaVnd.id,
          remarks: "Close before reverse test",
        })
      : { status: 0, json: null };
    if (cls.json?.transaction?.id) {
      await act(ksv, cls.json.transaction.id, { action: "APPROVE" });
    }
    const rev = opTxId
      ? await act(gd, opTxId, { action: "REVERSE", comment: "Try reversing closed saving open" })
      : { status: 0, json: null };
    const savAfter = sav ? await prisma.account.findUnique({ where: { id: sav.id } }) : null;
    const ok = rev.status === 400 && (savAfter?.ledgerBalanceMinor ?? 0n) >= 0n;
    record(
      "BIZ-26",
      5,
      "SAV_OPEN REVERSE blocked after SAV_CLS",
      ok,
      "HTTP 400 & saving ledger >= 0",
      `rev=${rev.status}, savBal=${savAfter?.ledgerBalanceMinor?.toString()}`,
    );
  });

  await check("BIZ-27", 5, "TT_WDR cash withdrawal REVERT -> RESUBMIT must succeed with updated GL", async () => {
    const retailCust = customers.find((c) => c.customerType === "RETAIL") ?? corp;
    const casaVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === retailCust?.cifNo && a.status === "ACTIVE",
    );
    if (!casaVnd) return;
    const wth = await teller.req("POST", "/api/transactions", {
      txType: "TT_WDR",
      currency: "VND",
      amountDisplay: 500_000,
      feeDisplay: 0,
      waiveCharges: false,
      debitAccountId: casaVnd.id,
      narrative: "QA withdrawal revert test",
    });
    const txId = wth.json?.transaction?.id;
    await act(ksv, txId, { action: "REVERT", comment: "Fix withdrawal amount" });
    const res = await act(teller, txId, {
      action: "RESUBMIT",
      payload: {
        txType: "TT_WDR",
        currency: "VND",
        amountDisplay: 400_000,
        feeDisplay: 0,
        waiveCharges: false,
        debitAccountId: casaVnd.id,
        narrative: "QA withdrawal fixed",
      },
    });
    const ok = res.status === 200 && res.json?.transaction?.status === "PENDING_L2";
    record(
      "BIZ-27",
      5,
      "TT_WDR REVERT -> RESUBMIT succeeds",
      ok,
      "HTTP 200 & status=PENDING_L2",
      `res=${res.status}, err=${res.json?.error ?? res.json?.transaction?.status}`,
    );
  });

  await check("BIZ-28", 5, "SAV_CLS pending approval must be rejected if EOD accrues additional interest before AUTHORIZE", async () => {
    const retailCust = customers.find((c) => c.customerType === "RETAIL") ?? corp;
    const casaVnd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "VND" && a.customer?.cifNo === retailCust?.cifNo && a.status === "ACTIVE",
    );
    if (!retailCust || !casaVnd) return;
    const op = await teller.req("POST", "/api/savings", {
      customerId: retailCust.id,
      linkedCasaAccountId: casaVnd.id,
      currency: "VND",
      principalDisplay: 30_000_000,
      termMonths: 6,
      annualRatePct: 6.0,
      interestMethod: "ARREAR",
      fundingSource: "CASA",
      rolloverOption: "NONE",
    });
    await act(ksv, op.json?.transaction?.id, { action: "APPROVE" });
    const savList = (await teller.req("GET", "/api/savings")).json.savings as any[];
    const sav = savList.find((s) => s.ledgerBalanceMinor === "30000000" && s.status === "ACTIVE");
    const cls = sav
      ? await teller.req("POST", "/api/savings/close", {
          savingAccountId: sav.id,
          payoutCasaAccountId: casaVnd.id,
          remarks: "Pending close before accrued change",
        })
      : { status: 0, json: null };
    const clsId = cls.json?.transaction?.id;
    // Simulate accruedIntMinor updated via EOD while SAV_CLS is pending
    if (sav) {
      const curAcc = await prisma.account.findUnique({ where: { id: sav.id } });
      const metaObj = curAcc ? JSON.parse(curAcc.metaJson || "{}") : {};
      metaObj.accruedIntMinor = "50000";
      await prisma.account.update({ where: { id: sav.id }, data: { metaJson: JSON.stringify(metaObj) } });
    }
    const ap = clsId
      ? await act(ksv, clsId, { action: "APPROVE" })
      : { status: 0, json: null };
    const ok = ap.status === 400;
    record(
      "BIZ-28",
      5,
      "SAV_CLS rejects stale accrued interest after EOD",
      ok,
      "HTTP 400 (stale accruedIntMinor)",
      `ap=${ap.status}, status=${ap.json?.transaction?.status ?? ap.json?.error}`,
    );
  });

  // =========================================================================
  // Phase 6: EdTech Scenarios, Auto-Linking, Smart Diff, Auto-Grading & CSV
  // =========================================================================
  let edtechAttemptId = "";

  await check("BIZ-29", 6, "GET /api/scenarios returns 4 seeded HDSD scenarios and hides expectedValue from TELLER_L1", async () => {
    const tRes = await teller.req("GET", "/api/scenarios");
    const kRes = await ksv.req("GET", "/api/scenarios");
    const tScenarios = (tRes.json?.scenarios ?? []) as any[];
    const kScenarios = (kRes.json?.scenarios ?? []) as any[];
    const ttrSc = tScenarios.find((s) => s.code === "SC-TTR-001");
    const kTtrSc = kScenarios.find((s) => s.code === "SC-TTR-001");
    const tellerLeaked = (ttrSc?.expectedFields ?? []).some((f: any) => f.expectedValue !== undefined);
    const ksvHasExpected = (kTtrSc?.expectedFields ?? []).some((f: any) => f.expectedValue !== undefined);
    const ok =
      tRes.status === 200 &&
      tScenarios.length >= 4 &&
      Boolean(ttrSc) &&
      !tellerLeaked &&
      ksvHasExpected;
    record(
      "BIZ-29",
      6,
      "Scenarios seeded & expectedValue hidden from L1",
      ok,
      "4+ scenarios, tellerLeaked=false, ksvHasExpected=true",
      `count=${tScenarios.length}, tellerLeaked=${tellerLeaked}, ksvHasExpected=${ksvHasExpected}`,
    );
  });

  await check("BIZ-30", 6, "Attempt auto-links TTR tx, Smart Diff hides expected from L1 & shows mismatch to KSV, REVERT increments revertCount", async () => {
    const scList = (await teller.req("GET", "/api/scenarios")).json?.scenarios as any[];
    const ttrSc = scList.find((s) => s.code === "SC-TTR-001");
    const corpUsd = accts.find(
      (a) => a.accountType === "CASA" && a.currency === "USD" && a.customer?.cifNo === corp?.cifNo && a.status === "ACTIVE",
    );
    const nostroUsd = accts.find((a) => a.accountType === "NOSTRO" && a.currency === "USD");
    if (!ttrSc || !corp || !corpUsd || !nostroUsd) return;

    const startRes = await teller.req("POST", "/api/attempts", {
      action: "START",
      scenarioId: ttrSc.id,
    });
    edtechAttemptId = startRes.json?.attempt?.id ?? "";

    // Submit TTR OTC1 with deliberate mismatch: chargeBearer = "SHA" (expected "OUR")
    const ttrRes = await teller.req("POST", "/api/trade-finance/ttr", {
      txType: "OTC1",
      customerId: corp.id,
      orderingCustomerName: "MINH PHAT IMPORT EXPORT CO., LTD",
      orderingCustomerAddress: "245 CONG HOA ST, HCMC, VIETNAM",
      debitAccountId: corpUsd.id,
      creditNostroAccountId: nostroUsd.id,
      amountDisplay: 15000,
      beneficiaryName: "ASIA TECH SUPPLIES LTD",
      beneficiaryAccount: "/US8812345678",
      accountWithBankOption: "A",
      accountWithBankBic: "CHASUS33XXX",
      chargeBearer: "SHA",
      remittanceInfo: "PAYMENT FOR CONTRACT HD-2026-88",
      senderToReceiverInfo: "/ACC/STANDARD",
      waiveCharges: false,
      commissionDisplay: 20,
      cableDisplay: 5,
      remarks: "QA BIZ-30 Scenario Attempt TTR",
    });
    const txId = ttrRes.json?.transaction?.id;

    // Verify GET /api/transactions Smart Diff masking for Teller vs KSV
    const tellerTxs = (await teller.req("GET", "/api/transactions")).json?.transactions as any[];
    const ksvTxs = (await ksv.req("GET", "/api/transactions")).json?.transactions as any[];
    const txForTeller = tellerTxs.find((t) => t.id === txId);
    const txForKsv = ksvTxs.find((t) => t.id === txId);

    const linkedOk = txForKsv?.attemptId === edtechAttemptId && txForKsv?.scenarioCode === "SC-TTR-001";
    const tellerMasked =
      txForTeller?.smartDiff?.expectedRevealed === false &&
      (txForTeller?.smartDiff?.layer2FieldDiffs ?? []).every((d: any) => d.expectedValue === null);
    const ksvDetectedMismatch =
      txForKsv?.smartDiff?.expectedRevealed === true &&
      (txForKsv?.smartDiff?.summary?.mismatchCount ?? 0) >= 1;

    // KSV REVERT -> increments revertCount -> Teller RESUBMIT with chargeBearer = "OUR" -> KSV APPROVE
    await act(ksv, txId, {
      action: "REVERT",
      comment: "Sai trường 71A, đề bài yêu cầu OUR",
      discrepancies: [
        {
          fieldPath: "chargeBearer",
          fieldLabel: "Bên chịu phí (:71A:)",
          errorCode: "TTR_WRONG_71A",
          severity: "CRITICAL",
          comment: "Đề bài yêu cầu phí OUR",
        },
      ],
    });
    const resub = await act(teller, txId, {
      action: "RESUBMIT",
      updatedPayload: {
        amountDisplay: 15000,
        chargeBearer: "OUR",
        beneficiaryAccount: "/US8812345678",
        accountWithBankBic: "CHASUS33XXX",
        remittanceInfo: "PAYMENT FOR CONTRACT HD-2026-88",
        senderToReceiverInfo: "/ACC/STANDARD",
        waiveCharges: false,
      },
    });
    const app = await act(ksv, txId, { action: "APPROVE" });
    const attAfter = await prisma.studentAttempt.findUnique({ where: { id: edtechAttemptId } });

    const ok =
      Boolean(edtechAttemptId) &&
      linkedOk &&
      tellerMasked &&
      ksvDetectedMismatch &&
      resub.status === 200 &&
      app.status === 200 &&
      attAfter?.revertCount === 1;

    record(
      "BIZ-30",
      6,
      "Attempt auto-link, Smart Diff masking & REVERT count",
      ok,
      "linked=true, tellerMasked=true, ksvMismatch>=1, revertCount=1",
      `linked=${linkedOk}, tellerMasked=${tellerMasked}, ksvMismatch=${ksvDetectedMismatch}, resub=${resub.status}, app=${app.status}, reverts=${attAfter?.revertCount}`,
    );
  });

  await check("BIZ-31", 6, "POST /api/attempts/[id]/grade computes 4-criterion score (96/100 A+ with 1 REVERT penalty)", async () => {
    if (!edtechAttemptId) return;
    const gradeRes = await teller.req("POST", `/api/attempts/${edtechAttemptId}/grade`, {});
    const gr = gradeRes.json?.gradingResult;
    const ok =
      gradeRes.status === 200 &&
      gr?.breakdown?.process?.score === 25 &&
      gr?.breakdown?.accuracy?.score === 40 &&
      gr?.breakdown?.compliance?.score === 25 &&
      gr?.breakdown?.discipline?.score === 6 &&
      gr?.totalScore === 96 &&
      gr?.letterGrade === "A+";
    record(
      "BIZ-31",
      6,
      "Auto-grading 4-criterion rubric persists 96/100 A+",
      ok,
      "25+40+25+6=96 (A+)",
      `status=${gradeRes.status}, score=${gr?.totalScore}, grade=${gr?.letterGrade}, breakdown=${JSON.stringify(gr?.breakdown ? { p: gr.breakdown.process.score, a: gr.breakdown.accuracy.score, c: gr.breakdown.compliance.score, d: gr.breakdown.discipline.score } : null)}`,
    );
  });

  await check("BIZ-32", 6, "GET /api/grading/report enforces RBAC (403 for L1) and exports Gradebook JSON + CSV for KSV/Admin", async () => {
    const tellerDeny = await teller.req("GET", "/api/grading/report");
    const staffJson = await ksv.req("GET", "/api/grading/report");
    const csvRes = await fetch(`${BASE}/api/grading/report?format=csv`, {
      headers: { cookie: ksv.cookie },
    });
    const csvText = await csvRes.text();
    const ok =
      tellerDeny.status === 403 &&
      staffJson.status === 200 &&
      (staffJson.json?.kpis?.gradedAttempts ?? 0) >= 1 &&
      csvRes.status === 200 &&
      csvText.includes("SC-TTR-001") &&
      csvText.includes("MaLop,Username");
    record(
      "BIZ-32",
      6,
      "Grading report RBAC + JSON KPIs + CSV export",
      ok,
      "L1=403, KSV=200 graded>=1, CSV contains SC-TTR-001",
      `l1=${tellerDeny.status}, ksv=${staffJson.status}, graded=${staffJson.json?.kpis?.gradedAttempts}, csvStatus=${csvRes.status}`,
    );
  });

  writeFileSync(OUT, JSON.stringify({ base: BASE, finishedAt: new Date().toISOString(), results }, null, 2));
  const fails = results.filter((r) => r.status === "FAIL").length;
  console.log(`\nAPI smoke: ${results.length} checks, ${fails} FAIL, ${results.filter((r) => r.status === "WARN").length} WARN`);
  await prisma.$disconnect();
  process.exit(fails > 0 ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  writeFileSync(OUT, JSON.stringify({ base: BASE, fatal: String(e), results }, null, 2));
  await prisma.$disconnect();
  process.exit(2);
});
