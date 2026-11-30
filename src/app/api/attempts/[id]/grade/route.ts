import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  mapDbTxToGradingInput,
  parseScenarioExpected,
  parseScenarioRubric,
} from "@/lib/attempts";
import { gradeStudentAttempt } from "@/engines/grading/grading-engine";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const classroomId = session.classroom.id;

  try {
    return await withClassroomWriteLock(classroomId, async () => {
      const attempt = await prisma.studentAttempt.findFirst({
        where: { id, classroomId },
        include: {
          scenario: true,
          student: { select: { id: true, username: true, fullName: true } },
          transactions: {
            include: {
              reviews: { where: { action: "REVERT" }, select: { id: true } },
              swiftMessages: { select: { mtType: true, rawText: true } },
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      if (!attempt) {
        return NextResponse.json({ error: "Không tìm thấy phiên bài làm." }, { status: 404 });
      }

      // Only attempt owner or KSV/Director/Admin can grade
      if (
        session.user.role === "TELLER_L1" &&
        attempt.studentId !== session.user.id
      ) {
        return NextResponse.json(
          { error: "Bạn không có quyền chấm điểm bài làm của sinh viên khác." },
          { status: 403 },
        );
      }

      const expected = parseScenarioExpected(attempt.scenario.expectedJson);
      const rubric = parseScenarioRubric(attempt.scenario.rubricJson);

      // Recompute authoritative revert count from persisted REVERT reviews (or stored counter)
      const reviewRevertCount = attempt.transactions.reduce(
        (sum, tx) => sum + tx.reviews.length,
        0,
      );
      const authoritativeReverts = Math.max(attempt.revertCount, reviewRevertCount);

      const gradingInputs = attempt.transactions.map(mapDbTxToGradingInput);
      const gradingResult = gradeStudentAttempt({
        expected,
        rubric,
        transactions: gradingInputs,
        revertCount: authoritativeReverts,
      });

      const updated = await prisma.studentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "GRADED",
          score: gradingResult.totalScore,
          maxScore: gradingResult.maxScore,
          revertCount: authoritativeReverts,
          gradingDetailJson: JSON.stringify(gradingResult),
          submittedAt: attempt.submittedAt ?? new Date(),
        },
      });

      await prisma.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: "ATTEMPT_GRADED",
          entityType: "StudentAttempt",
          entityId: attempt.id,
          summary: `Chấm điểm tự động kịch bản ${attempt.scenario.code} (${attempt.student.username}): ${gradingResult.totalScore}/${gradingResult.maxScore} (${gradingResult.letterGrade}).`,
        },
      });

      return NextResponse.json({
        attempt: {
          id: updated.id,
          status: updated.status,
          score: updated.score,
          maxScore: updated.maxScore,
          revertCount: updated.revertCount,
          submittedAt: updated.submittedAt?.toISOString() ?? null,
        },
        gradingResult,
      });
    });
  } catch (err) {
    console.error("POST /api/attempts/[id]/grade error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi chấm điểm tự động." },
      { status: 500 },
    );
  }
}
