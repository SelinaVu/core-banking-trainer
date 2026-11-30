#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_WORKSPACE_ROOT,
  STATE_DIR,
  computeRepoSnapshot,
  ensureStateDir,
  readJsonSafe,
  readStdinJson,
  writeJsonAtomic,
} from "./lib.mjs";

function main() {
  const input = readStdinJson();
  const stateDir = process.env.SCRIBE_STATE_DIR || STATE_DIR;
  ensureStateDir(stateDir);

  const workspaceRoot =
    (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) ||
    input.cwd ||
    DEFAULT_WORKSPACE_ROOT;

  const snapshot = computeRepoSnapshot(workspaceRoot);
  const lastSnapFile = path.join(stateDir, "last-tracker-snapshot.json");
  const prev = readJsonSafe(lastSnapFile, null);

  if (!prev) {
    // Initialize baseline snapshot silently on first hook run if not initialized yet
    writeJsonAtomic(lastSnapFile, {
      ...snapshot,
      recordedAt: new Date().toISOString(),
    });
    process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
    return;
  }

  if (prev.digest !== snapshot.digest) {
    const pendingFile = path.join(stateDir, "pending-changes.jsonl");
    const dirtyFile = path.join(stateDir, "dirty.json");
    const nowIso = new Date().toISOString();

    const prevQaIds = new Set((prev.qaReports || []).map((r) => `${r.runId}:${r.gateVerdict}`));
    const newQaReports = (snapshot.qaReports || []).filter(
      (r) => !prevQaIds.has(`${r.runId}:${r.gateVerdict}`),
    );

    const event = {
      timestamp: nowIso,
      conversationId: input.conversationId || "",
      terminationReason: input.terminationReason || "NO_TOOL_CALL",
      promptExcerpt: String(input.lastUserInput || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 220),
      headCommitChanged: prev.headHash !== snapshot.headHash,
      headShort: snapshot.headShort,
      headSubject: snapshot.headSubject,
      digest: snapshot.digest,
      areasTouched: Object.keys(snapshot.byArea),
      fileCountsByArea: Object.fromEntries(
        Object.entries(snapshot.byArea).map(([k, v]) => [k, v.length]),
      ),
      sampleFiles: snapshot.changedFiles.slice(0, 25).map((f) => `${f.status} ${f.path}`),
      newQaReports,
    };

    fs.appendFileSync(pendingFile, JSON.stringify(event) + "\n", "utf8");

    const prevDirty = readJsonSafe(dirtyFile, { pendingCount: 0 });
    writeJsonAtomic(dirtyFile, {
      dirty: true,
      updatedAt: nowIso,
      pendingCount: Number(prevDirty?.pendingCount || 0) + 1,
      latestDigest: snapshot.digest,
      latestHead: `${snapshot.headShort} ${snapshot.headSubject}`.trim(),
      latestAreas: Object.keys(snapshot.byArea),
    });

    writeJsonAtomic(lastSnapFile, {
      ...snapshot,
      recordedAt: nowIso,
    });
  }

  process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
}

try {
  main();
} catch {
  process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
}
