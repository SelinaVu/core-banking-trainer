import { prisma } from "@/lib/db";
import {
  DEFAULT_RUBRIC,
  type GradingTransactionInput,
  type ScenarioExpectedSpec,
  type ScenarioRubricSpec,
} from "@/engines/grading/grading-engine";
import type { SerializedGlEntry } from "@/types/banking";

export function parseScenarioExpected(jsonStr: string): ScenarioExpectedSpec {
  try {
    const parsed = JSON.parse(jsonStr);
    return {
      steps: Array.isArray(parsed?.steps) ? parsed.steps : [],
      fields: Array.isArray(parsed?.fields) ? parsed.fields : [],
    };
  } catch {
    return { steps: [], fields: [] };
  }
}

export function parseScenarioRubric(jsonStr: string): ScenarioRubricSpec {
  try {
    const parsed = JSON.parse(jsonStr);
    return { ...DEFAULT_RUBRIC, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    return { ...DEFAULT_RUBRIC };
  }
}

/**
 * Resolves the active StudentAttempt ID to attach to newly created transactions.
 * - If requestedAttemptId is provided, validates classroomId + ownership + IN_PROGRESS status.
 * - Otherwise automatically picks the user's latest IN_PROGRESS attempt in this classroom.
 */
export async function resolveActiveAttemptId(
  classroomId: string,
  userId: string,
  userRole: string,
  requestedAttemptId?: unknown,
): Promise<string | null> {
  if (typeof requestedAttemptId === "string" && requestedAttemptId.trim().length > 0) {
    const explicit = await prisma.studentAttempt.findFirst({
      where: {
        id: requestedAttemptId.trim(),
        classroomId,
        status: "IN_PROGRESS",
        ...(userRole === "ADMIN" ? {} : { studentId: userId }),
      },
      select: { id: true },
    });
    return explicit?.id ?? null;
  }

  const active = await prisma.studentAttempt.findFirst({
    where: {
      classroomId,
      studentId: userId,
      status: "IN_PROGRESS",
    },
    orderBy: { startedAt: "desc" },
    select: { id: true },
  });
  return active?.id ?? null;
}

export function mapDbTxToGradingInput(t: {
  id: string;
  txRef: string;
  module: string;
  txType: string;
  currency: string;
  waiveCharges: boolean;
  narrative: string;
  status: string;
  version: number;
  payloadJson: string;
  glPreviewJson: string;
  createdAt?: Date;
  swiftMessages?: Array<{ mtType: string; rawText: string }>;
}): GradingTransactionInput {
  let payload: Record<string, unknown> = {};
  let glPreview: SerializedGlEntry[] = [];
  try {
    payload = JSON.parse(t.payloadJson) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  try {
    glPreview = JSON.parse(t.glPreviewJson) as SerializedGlEntry[];
  } catch {
    glPreview = [];
  }
  return {
    id: t.id,
    txRef: t.txRef,
    module: t.module,
    txType: t.txType,
    currency: t.currency,
    waiveCharges: t.waiveCharges,
    narrative: t.narrative,
    status: t.status,
    version: t.version,
    payload,
    glPreview,
    swiftMessages: t.swiftMessages?.map((s) => ({ mtType: s.mtType, rawText: s.rawText })),
    createdAt: t.createdAt?.toISOString(),
  };
}
