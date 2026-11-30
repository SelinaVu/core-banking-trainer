import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  mapDbTxToGradingInput,
  parseScenarioExpected,
  parseScenarioRubric,
} from "@/lib/attempts";
import { gradeStudentAttempt, type GradingResult } from "@/engines/grading/grading-engine";

const AttemptActionSchema = z.object({
  action: z.enum(["START", "RESET", "EXIT"]).default("START"),
  scenarioId: z.string().trim().min(1).optional(),
  attemptId: z.string().trim().min(1).optional(),
});

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const isStaff = session.user.role !== "TELLER_L1";
  const attempts = await prisma.studentAttempt.findMany({
    where: {
      classroomId: session.classroom.id,
      ...(isStaff ? {} : { studentId: session.user.id }),
    },
    include: {
      scenario: true,
      student: { select: { id: true, username: true, fullName: true, role: true } },
      transactions: {
        orderBy: { createdAt: "desc" },
        include: { swiftMessages: { select: { mtType: true, rawText: true } } },
      },
    },
    orderBy: { startedAt: "desc" },
    take: 100,
  });

  const serialized = attempts.map((a) => {
    const expected = parseScenarioExpected(a.scenario.expectedJson);
    const rubric = parseScenarioRubric(a.scenario.rubricJson);
    const gradingInputs = a.transactions.map(mapDbTxToGradingInput);

    // Live progress preview (without revealing expected answers for IN_PROGRESS attempts)
    const liveEval = gradeStudentAttempt({
      expected,
      rubric,
      transactions: gradingInputs,
      revertCount: a.revertCount,
    });

    let persistedGrading: GradingResult | null = null;
    if (a.status === "GRADED" && a.gradingDetailJson && a.gradingDetailJson !== "{}") {
      try {
        persistedGrading = JSON.parse(a.gradingDetailJson) as GradingResult;
      } catch {
        persistedGrading = null;
      }
    }

    return {
      id: a.id,
      scenarioId: a.scenarioId,
      scenarioCode: a.scenario.code,
      scenarioTitle: a.scenario.title,
      scenarioModule: a.scenario.module,
      scenarioDifficulty: a.scenario.difficulty,
      scenarioPromptVi: a.scenario.promptVi,
      student: a.student,
      status: a.status,
      score: a.score,
      maxScore: a.maxScore,
      revertCount: a.revertCount,
      startedAt: a.startedAt.toISOString(),
      submittedAt: a.submittedAt?.toISOString() ?? null,
      transactionCount: a.transactions.length,
      transactions: a.transactions.map((t) => ({
        id: t.id,
        txRef: t.txRef,
        module: t.module,
        txType: t.txType,
        currency: t.currency,
        amountMinor: t.amountMinor.toString(),
        status: t.status,
        version: t.version,
        createdAt: t.createdAt.toISOString(),
      })),
      stepProgress: liveEval.stepResults,
      gradingDetail: persistedGrading,
    };
  });

  const activeAttempt =
    serialized.find(
      (a) => a.student.id === session.user.id && a.status === "IN_PROGRESS",
    ) ?? null;

  return NextResponse.json({
    activeAttempt,
    attempts: serialized,
  });
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = AttemptActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Yêu cầu phiên bài làm không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { action, scenarioId, attemptId } = parsed.data;
    const classroomId = session.classroom.id;

    return await withClassroomWriteLock(classroomId, async () => {
      if (action === "EXIT") {
        // Detach/abandon active IN_PROGRESS attempt by marking it SUBMITTED if requested
        const target = await prisma.studentAttempt.findFirst({
          where: {
            classroomId,
            studentId: session.user.id,
            status: "IN_PROGRESS",
            ...(attemptId ? { id: attemptId } : {}),
          },
          orderBy: { startedAt: "desc" },
        });
        if (!target) {
          return NextResponse.json({ ok: true, message: "Không có phiên thực hành nào đang mở." });
        }
        await prisma.studentAttempt.update({
          where: { id: target.id },
          data: { status: "SUBMITTED", submittedAt: new Date() },
        });
        return NextResponse.json({ ok: true, exitedAttemptId: target.id });
      }

      if (!scenarioId) {
        return NextResponse.json(
          { error: "Thiếu scenarioId để bắt đầu bài thực hành." },
          { status: 400 },
        );
      }

      const scenario = await prisma.scenario.findFirst({
        where: { id: scenarioId, classroomId },
      });
      if (!scenario) {
        return NextResponse.json(
          { error: "Không tìm thấy kịch bản thực hành trong lớp học hiện tại." },
          { status: 404 },
        );
      }

      // Close any other IN_PROGRESS attempts of this user for OTHER scenarios so only 1 attempt is active
      await prisma.studentAttempt.updateMany({
        where: {
          classroomId,
          studentId: session.user.id,
          status: "IN_PROGRESS",
          ...(action === "RESET" ? {} : { scenarioId: { not: scenario.id } }),
        },
        data: { status: "SUBMITTED", submittedAt: new Date() },
      });

      if (action === "START") {
        // Resume existing IN_PROGRESS attempt for the same scenario if any
        const existing = await prisma.studentAttempt.findFirst({
          where: {
            classroomId,
            studentId: session.user.id,
            scenarioId: scenario.id,
            status: "IN_PROGRESS",
          },
          orderBy: { startedAt: "desc" },
        });
        if (existing) {
          return NextResponse.json({
            attempt: existing,
            resumed: true,
            scenarioCode: scenario.code,
          });
        }
      }

      // Create fresh StudentAttempt
      const created = await prisma.studentAttempt.create({
        data: {
          classroomId,
          scenarioId: scenario.id,
          studentId: session.user.id,
          status: "IN_PROGRESS",
          score: 0,
          maxScore: 100,
          revertCount: 0,
          gradingDetailJson: "{}",
        },
      });

      await prisma.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: action === "RESET" ? "ATTEMPT_RESET" : "ATTEMPT_START",
          entityType: "StudentAttempt",
          entityId: created.id,
          summary: `${session.user.fullName} bắt đầu phiên thực hành mới cho kịch bản ${scenario.code}.`,
        },
      });

      return NextResponse.json(
        {
          attempt: created,
          resumed: false,
          scenarioCode: scenario.code,
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/attempts error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi khởi tạo phiên bài làm." }, { status: 500 });
  }
}
