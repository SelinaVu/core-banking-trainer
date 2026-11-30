import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PLUGIN_ROOT = path.resolve(__dirname, "..");
export const STATE_DIR = path.join(PLUGIN_ROOT, ".state");
export const DEFAULT_WORKSPACE_ROOT = path.resolve(PLUGIN_ROOT, "../../..");

export const THRESHOLDS = {
  yellowCompactBytes: Number(process.env.SCRIBE_YELLOW_BYTES || 450_000),
  redCompactBytes: Number(process.env.SCRIBE_RED_BYTES || 700_000),
  yellowFullBytes: Number(process.env.SCRIBE_YELLOW_FULL_BYTES || 1_400_000),
  redFullBytes: Number(process.env.SCRIBE_RED_FULL_BYTES || 2_200_000),
  yellowSteps: Number(process.env.SCRIBE_YELLOW_STEPS || 220),
  redSteps: Number(process.env.SCRIBE_RED_STEPS || 320),
};

export function ensureStateDir(customStateDir = STATE_DIR) {
  fs.mkdirSync(customStateDir, { recursive: true });
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

export function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function measureContextHealth({
  conversationId = "",
  transcriptPath = "",
  artifactDirectoryPath = "",
  initialNumSteps = 0,
  thresholds = THRESHOLDS,
} = {}) {
  const home = process.env.HOME || "/Users/tungnguyen";
  const candidateCompactPaths = [
    transcriptPath,
    artifactDirectoryPath
      ? path.join(artifactDirectoryPath, ".system_generated/logs/transcript.jsonl")
      : "",
    conversationId
      ? path.join(home, ".gemini/antigravity/brain", conversationId, ".system_generated/logs/transcript.jsonl")
      : "",
  ].filter(Boolean);

  let resolvedCompactPath = "";
  let compactBytes = 0;
  let fullBytes = 0;
  let lineCount = 0;

  for (const p of candidateCompactPaths) {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) {
        resolvedCompactPath = p;
        compactBytes = st.size;
        const fullPath = path.join(path.dirname(p), "transcript_full.jsonl");
        if (fs.existsSync(fullPath)) {
          fullBytes = fs.statSync(fullPath).size;
        }
        const buf = fs.readFileSync(p);
        let nl = 0;
        for (let i = 0; i < buf.length; i += 1) {
          if (buf[i] === 10) nl += 1;
        }
        lineCount = nl;
        break;
      }
    } catch {
      // ignore missing path
    }
  }

  const effectiveSteps = Math.max(Number(initialNumSteps || 0), lineCount);

  const compactRatio = compactBytes / thresholds.redCompactBytes;
  const fullRatio = fullBytes / thresholds.redFullBytes;
  const stepRatio = effectiveSteps / thresholds.redSteps;
  const maxRatio = Math.max(compactRatio, fullRatio, stepRatio);
  const estimatedPercent = Math.min(100, Math.round(maxRatio * 85));

  let level = "OK";
  if (
    compactBytes >= thresholds.redCompactBytes ||
    fullBytes >= thresholds.redFullBytes ||
    effectiveSteps >= thresholds.redSteps
  ) {
    level = "RED";
  } else if (
    compactBytes >= thresholds.yellowCompactBytes ||
    fullBytes >= thresholds.yellowFullBytes ||
    effectiveSteps >= thresholds.yellowSteps
  ) {
    level = "YELLOW";
  }

  return {
    level,
    estimatedPercent,
    compactBytes,
    compactKB: Math.round(compactBytes / 1024),
    fullBytes,
    fullKB: Math.round(fullBytes / 1024),
    effectiveSteps,
    resolvedCompactPath,
  };
}

const IGNORED_PATH_PREFIXES = [
  ".agent/plugins/version-scribe/",
  "docs/VERSION_LOG.md",
  "docs/PRODUCT_ROADMAP.md",
  ".next/",
  "node_modules/",
  "prisma/dev.db",
  "prisma/qa-test.db",
  "tsconfig.tsbuildinfo",
  "next-env.d.ts",
];

export function classifyPathArea(relPath) {
  if (relPath.startsWith("src/engines/")) return "engines";
  if (relPath.startsWith("src/app/api/")) return "api";
  if (relPath.startsWith("src/components/modules/")) return "ui-modules";
  if (relPath.startsWith("src/components/workstation/")) return "workstation";
  if (relPath.startsWith("src/components/edtech/")) return "edtech";
  if (relPath.startsWith("src/components/ui/")) return "ui-kit";
  if (relPath.startsWith("prisma/")) return "prisma-db";
  if (relPath.startsWith("docs/specs/") || relPath === "docs/PRD.md") return "specs";
  if (relPath.startsWith("qa-reports/")) return "qa-reports";
  if (relPath.startsWith("tests/")) return "tests";
  if (relPath.startsWith("scenarios/")) return "scenarios";
  if (relPath.startsWith(".agent/")) return "agent-plugins";
  return "config-other";
}

function runGit(workspaceRoot, args) {
  try {
    return execFileSync("git", args, {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function collectQaReports(workspaceRoot) {
  const qaDir = path.join(workspaceRoot, "qa-reports");
  if (!fs.existsSync(qaDir)) return [];
  const entries = fs
    .readdirSync(qaDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  return entries.map((runId) => {
    const reportJsonPath = path.join(qaDir, runId, "report.json");
    const summaryJsonPath = path.join(qaDir, runId, "summary.json");
    const reportMdPath = path.join(qaDir, runId, "report.md");
    const reportJson = readJsonSafe(reportJsonPath, null);
    const summaryJson = readJsonSafe(summaryJsonPath, null);
    let gateVerdict = reportJson?.gateVerdict || reportJson?.verdict || null;
    if (!gateVerdict && fs.existsSync(reportMdPath)) {
      const head = fs.readFileSync(reportMdPath, "utf8").slice(0, 800);
      if (head.includes("PASS")) gateVerdict = "PASS";
      else if (head.includes("FAIL")) gateVerdict = "FAIL";
    }
    return {
      runId,
      hasReportMd: fs.existsSync(reportMdPath),
      gateVerdict: gateVerdict || (summaryJson ? "RAN_NO_REPORT" : "UNKNOWN"),
      openCounts: reportJson?.summary || null,
    };
  });
}

export function computeRepoSnapshot(workspaceRoot = DEFAULT_WORKSPACE_ROOT) {
  const headLine = runGit(workspaceRoot, ["log", "-1", "--format=%H|%h|%s|%cI"]);
  const [headHash = "", headShort = "", headSubject = "", headDate = ""] = headLine.split("|");

  const porcelain = runGit(workspaceRoot, ["status", "--porcelain", "-uall"]);
  const changedFiles = [];
  const byArea = {};
  const sigParts = [`HEAD:${headHash}`];

  for (const rawLine of porcelain.split("\n")) {
    if (!rawLine.trim()) continue;
    const status = rawLine.slice(0, 2).trim();
    let relPath = rawLine.slice(3).trim();
    if (relPath.includes(" -> ")) {
      relPath = relPath.split(" -> ").pop().trim();
    }
    relPath = relPath.replace(/^"|"$/g, "");

    if (IGNORED_PATH_PREFIXES.some((prefix) => relPath.startsWith(prefix))) {
      continue;
    }

    const area = classifyPathArea(relPath);
    changedFiles.push({ status, path: relPath, area });
    if (!byArea[area]) byArea[area] = [];
    byArea[area].push(relPath);

    // Track mtime + size for non-qa-log product files so follow-up edits to uncommitted files are caught
    if (!relPath.includes("/logs/")) {
      try {
        const st = fs.statSync(path.join(workspaceRoot, relPath));
        if (st.isFile()) {
          sigParts.push(`${status}:${relPath}:${st.size}:${Math.trunc(st.mtimeMs)}`);
        }
      } catch {
        sigParts.push(`${status}:${relPath}:deleted`);
      }
    } else {
      sigParts.push(`${status}:${relPath}`);
    }
  }

  sigParts.sort();
  const digest = crypto.createHash("sha256").update(sigParts.join("\n")).digest("hex").slice(0, 16);
  const qaReports = collectQaReports(workspaceRoot);

  return {
    digest,
    headHash,
    headShort,
    headSubject,
    headDate,
    changedCount: changedFiles.length,
    byArea,
    changedFiles,
    qaReports,
  };
}
