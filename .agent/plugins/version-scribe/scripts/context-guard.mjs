#!/usr/bin/env node
import path from "node:path";
import {
  STATE_DIR,
  ensureStateDir,
  measureContextHealth,
  readJsonSafe,
  readStdinJson,
  writeJsonAtomic,
} from "./lib.mjs";

function main() {
  const input = readStdinJson();
  const stateDir = process.env.SCRIBE_STATE_DIR || STATE_DIR;
  ensureStateDir(stateDir);

  const conversationId = input.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || "";
  const invocationNum = Number(input.invocationNum || 0);

  const health = measureContextHealth({
    conversationId,
    transcriptPath: input.transcriptPath || "",
    artifactDirectoryPath: input.artifactDirectoryPath || "",
    initialNumSteps: input.initialNumSteps || 0,
  });

  if (health.level === "OK") {
    // Reset stored alert level if conversation was compacted down
    if (conversationId) {
      const alertsFile = path.join(stateDir, "context-alerts.json");
      const alerts = readJsonSafe(alertsFile, {});
      if (alerts[conversationId]) {
        delete alerts[conversationId];
        writeJsonAtomic(alertsFile, alerts);
      }
    }
    process.stdout.write("{}\n");
    return;
  }

  const alertsFile = path.join(stateDir, "context-alerts.json");
  const alerts = readJsonSafe(alertsFile, {});
  const prev = conversationId ? alerts[conversationId] : null;
  const nowMs = Date.now();

  // Detect post-/compact drop (>25% smaller compact transcript)
  const wasCompacted =
    prev && prev.lastCompactBytes && health.compactBytes < prev.lastCompactBytes * 0.75;

  let shouldEmit = false;
  if (!prev || wasCompacted) {
    shouldEmit = true;
  } else if (health.level === "RED" && prev.level !== "RED") {
    shouldEmit = true;
  } else if (health.level === "RED") {
    const invDelta = invocationNum > 0 ? invocationNum - (prev.lastInvocationNum || 0) : 999;
    const timeDeltaMin = (nowMs - (prev.lastAlertMs || 0)) / 60_000;
    shouldEmit = invDelta >= 3 || timeDeltaMin >= 5;
  } else if (health.level === "YELLOW") {
    const invDelta = invocationNum > 0 ? invocationNum - (prev.lastInvocationNum || 0) : 999;
    const timeDeltaMin = (nowMs - (prev.lastAlertMs || 0)) / 60_000;
    shouldEmit = invDelta >= 8 || timeDeltaMin >= 15;
  }

  if (!shouldEmit) {
    process.stdout.write("{}\n");
    return;
  }

  if (conversationId) {
    alerts[conversationId] = {
      level: health.level,
      lastInvocationNum: invocationNum,
      lastAlertMs: nowMs,
      lastCompactBytes: health.compactBytes,
      effectiveSteps: health.effectiveSteps,
    };
    writeJsonAtomic(alertsFile, alerts);
  }

  const isRed = health.level === "RED";
  const userMarkdown = isRed
    ? `> 🚨 **Cảnh báo Ngữ cảnh (Mức ĐỎ — ~${health.estimatedPercent}% ngưỡng an toàn):** Hội thoại đã đạt **${health.compactKB} KB** bản nén (**${health.fullKB} KB** đầy đủ, ~**${health.effectiveSteps} bước**). Hãy chạy \`/compact\` ngay sau lượt này để tránh đầy ngữ cảnh.`
    : `> ⚠️ **Lưu ý Ngữ cảnh (Mức VÀNG — ~${health.estimatedPercent}% ngưỡng an toàn):** Hội thoại hiện ở mức **${health.compactKB} KB** (~**${health.effectiveSteps} bước**). Nên chốt gọn đầu việc hiện tại và chạy \`/compact\` trước khi mở tác vụ lớn mới.`;

  const systemPrompt = isRed
    ? `[CONTEXT_GUARD RED] Cuộc hội thoại này đã đạt ${health.compactKB} KB (${health.effectiveSteps} bước, ~${health.estimatedPercent}% ngưỡng an toàn). BẮT BUỘC: Ở câu trả lời này, hãy đính kèm mục "Tóm tắt trạng thái để /compact" (1. Đã hoàn thành, 2. Đang làm dở & file liên quan, 3. Bước tiếp theo) và nhắc người dùng gõ /compact trước khi bắt đầu tác vụ mới.`
    : `[CONTEXT_GUARD YELLOW] Cuộc hội thoại đã đạt ${health.compactKB} KB (${health.effectiveSteps} bước, ~${health.estimatedPercent}% ngưỡng an toàn). Ở cuối câu trả lời, hãy nhắc ngắn gọn người dùng chuẩn bị chạy /compact sau khi hoàn tất đầu việc hiện tại.`;

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: systemPrompt,
          metadata: {
            user_markdown: userMarkdown,
          },
        },
      },
    ],
  };

  process.stdout.write(JSON.stringify(output) + "\n");
}

try {
  main();
} catch {
  process.stdout.write("{}\n");
}
