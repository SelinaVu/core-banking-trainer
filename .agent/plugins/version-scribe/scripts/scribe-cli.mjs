#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_WORKSPACE_ROOT,
  PLUGIN_ROOT,
  STATE_DIR,
  computeRepoSnapshot,
  ensureStateDir,
  measureContextHealth,
  readJsonSafe,
  writeJsonAtomic,
} from "./lib.mjs";

function parseArgs(argv) {
  const [cmd = "status", ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const val = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : "true";
      opts[key] = val;
    }
  }
  return { cmd, opts };
}

function readJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function cmdStatus(opts) {
  ensureStateDir();
  const convId = opts.conv || process.env.ANTIGRAVITY_CONVERSATION_ID || "";
  const contextHealth = measureContextHealth({ conversationId: convId });
  const snapshot = computeRepoSnapshot(DEFAULT_WORKSPACE_ROOT);
  const dirtyState = readJsonSafe(path.join(STATE_DIR, "dirty.json"), {
    dirty: false,
    pendingCount: 0,
  });
  const lastSync = readJsonSafe(path.join(STATE_DIR, "last-sync.json"), null);
  const pendingEvents = readJsonLines(path.join(STATE_DIR, "pending-changes.jsonl"));

  const digestChangedSinceSync = !lastSync || lastSync.digest !== snapshot.digest;

  const result = {
    checkedAt: new Date().toISOString(),
    conversationId: convId,
    contextHealth,
    needsUpdate: Boolean(dirtyState.dirty || digestChangedSinceSync),
    dirtyState,
    lastSync,
    currentRepo: {
      digest: snapshot.digest,
      headShort: snapshot.headShort,
      headSubject: snapshot.headSubject,
      headDate: snapshot.headDate,
      changedCount: snapshot.changedCount,
      fileCountsByArea: Object.fromEntries(
        Object.entries(snapshot.byArea).map(([k, v]) => [k, v.length]),
      ),
      byArea: snapshot.byArea,
      qaReports: snapshot.qaReports,
    },
    pendingEventsCount: pendingEvents.length,
    pendingEvents: pendingEvents.slice(-15),
  };

  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

function cmdMarkSynced(opts) {
  ensureStateDir();
  const nowIso = new Date().toISOString();
  const snapshot = computeRepoSnapshot(DEFAULT_WORKSPACE_ROOT);
  const version = opts.version || "WIP";
  const note = opts.note || "";

  const pendingFile = path.join(STATE_DIR, "pending-changes.jsonl");
  const archiveFile = path.join(STATE_DIR, "archived-changes.jsonl");
  if (fs.existsSync(pendingFile)) {
    const content = fs.readFileSync(pendingFile, "utf8");
    if (content.trim()) {
      fs.appendFileSync(archiveFile, content, "utf8");
    }
    fs.unlinkSync(pendingFile);
  }

  writeJsonAtomic(path.join(STATE_DIR, "last-tracker-snapshot.json"), {
    ...snapshot,
    recordedAt: nowIso,
  });

  writeJsonAtomic(path.join(STATE_DIR, "last-sync.json"), {
    syncedAt: nowIso,
    version,
    note,
    digest: snapshot.digest,
    headHash: snapshot.headHash,
    headShort: snapshot.headShort,
    headSubject: snapshot.headSubject,
    qaReportIds: snapshot.qaReports.map((r) => r.runId),
  });

  writeJsonAtomic(path.join(STATE_DIR, "dirty.json"), {
    dirty: false,
    updatedAt: nowIso,
    pendingCount: 0,
    latestDigest: snapshot.digest,
    latestHead: `${snapshot.headShort} ${snapshot.headSubject}`.trim(),
  });

  process.stdout.write(
    JSON.stringify({ ok: true, syncedAt: nowIso, version, digest: snapshot.digest }, null, 2) + "\n",
  );
}

function cmdSelfTest() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "scribe-selftest-"));
  const fakeCompact = path.join(tmpRoot, "transcript.jsonl");
  const stateDir = path.join(tmpRoot, "state");
  fs.mkdirSync(stateDir, { recursive: true });

  const guardScript = path.join(PLUGIN_ROOT, "scripts/context-guard.mjs");
  const trackerScript = path.join(PLUGIN_ROOT, "scripts/change-tracker.mjs");

  // 1. Test OK level (small transcript)
  fs.writeFileSync(fakeCompact, '{"step":1}\n'.repeat(10), "utf8");
  const okRun = spawnSync("node", [guardScript], {
    input: JSON.stringify({
      conversationId: "test-conv-1",
      transcriptPath: fakeCompact,
      invocationNum: 1,
      initialNumSteps: 10,
    }),
    env: { ...process.env, SCRIBE_STATE_DIR: stateDir },
    encoding: "utf8",
  });

  // 2. Test YELLOW level
  fs.writeFileSync(fakeCompact, "x".repeat(460_000) + "\n", "utf8");
  const yellowRun = spawnSync("node", [guardScript], {
    input: JSON.stringify({
      conversationId: "test-conv-1",
      transcriptPath: fakeCompact,
      invocationNum: 2,
      initialNumSteps: 120,
    }),
    env: { ...process.env, SCRIBE_STATE_DIR: stateDir },
    encoding: "utf8",
  });

  // 3. Test RED level upgrade
  fs.writeFileSync(fakeCompact, "x".repeat(720_000) + "\n", "utf8");
  const redRun = spawnSync("node", [guardScript], {
    input: JSON.stringify({
      conversationId: "test-conv-1",
      transcriptPath: fakeCompact,
      invocationNum: 3,
      initialNumSteps: 330,
    }),
    env: { ...process.env, SCRIBE_STATE_DIR: stateDir },
    encoding: "utf8",
  });

  // 4. Test Stop change-tracker baseline & allow output
  const stopRun = spawnSync("node", [trackerScript], {
    input: JSON.stringify({
      conversationId: "test-conv-2",
      workspacePaths: [DEFAULT_WORKSPACE_ROOT],
      terminationReason: "NO_TOOL_CALL",
      lastUserInput: "Implement Import Collection UI",
    }),
    env: { ...process.env, SCRIBE_STATE_DIR: stateDir },
    encoding: "utf8",
  });

  fs.rmSync(tmpRoot, { recursive: true, force: true });

  const okJson = JSON.parse(okRun.stdout || "{}");
  const yellowJson = JSON.parse(yellowRun.stdout || "{}");
  const redJson = JSON.parse(redRun.stdout || "{}");
  const stopJson = JSON.parse(stopRun.stdout || "{}");

  const assertions = {
    okIsSilent: Object.keys(okJson).length === 0,
    yellowInjectedWarning:
      yellowJson?.injectSteps?.[0]?.systemMessage?.systemMessage?.includes("CONTEXT_GUARD YELLOW") ===
      true,
    redInjectedCritical:
      redJson?.injectSteps?.[0]?.systemMessage?.systemMessage?.includes("CONTEXT_GUARD RED") ===
      true,
    stopAllowsTermination: stopJson?.decision === "allow",
  };

  const allPassed = Object.values(assertions).every(Boolean);
  process.stdout.write(JSON.stringify({ allPassed, assertions }, null, 2) + "\n");
  if (!allPassed) process.exit(1);
}

const { cmd, opts } = parseArgs(process.argv.slice(2));
if (cmd === "status") cmdStatus(opts);
else if (cmd === "mark-synced") cmdMarkSynced(opts);
else if (cmd === "self-test") cmdSelfTest();
else {
  console.error(`Unknown command: ${cmd}. Supported: status | mark-synced | self-test`);
  process.exit(1);
}
