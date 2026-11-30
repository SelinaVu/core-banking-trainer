import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  buildClassroomErrorHeatmap,
  type GradingResult,
} from "@/engines/grading/grading-engine";
import { escapeCsvCell } from "@/lib/export-utils";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role === "TELLER_L1") {
    return NextResponse.json(
      { error: "Chỉ KSV (L2), Giám đốc CN (L3) hoặc Giảng viên/Admin mới được xem Bảng điểm toàn lớp." },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(req.url);
  const scenarioId = searchParams.get("scenarioId")?.trim();
  const format = searchParams.get("format")?.trim().toLowerCase();

  const attempts = await prisma.studentAttempt.findMany({
    where: {
      classroomId: session.classroom.id,
      ...(scenarioId && scenarioId !== "ALL" ? { scenarioId } : {}),
    },
    include: {
      scenario: { select: { id: true, code: true, title: true, module: true, difficulty: true } },
      student: { select: { id: true, username: true, fullName: true, role: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ submittedAt: "desc" }, { startedAt: "desc" }],
    take: 500,
  });

  const gradedResults: GradingResult[] = [];
  const rows = attempts.map((a) => {
    let detail: GradingResult | null = null;
    if (a.status === "GRADED" && a.gradingDetailJson && a.gradingDetailJson !== "{}") {
      try {
        detail = JSON.parse(a.gradingDetailJson) as GradingResult;
        gradedResults.push(detail);
      } catch {
        detail = null;
      }
    }
    return {
      attemptId: a.id,
      studentUsername: a.student.username,
      studentName: a.student.fullName,
      scenarioCode: a.scenario.code,
      scenarioTitle: a.scenario.title,
      scenarioModule: a.scenario.module,
      status: a.status,
      score: a.score,
      maxScore: a.maxScore,
      letterGrade: detail?.letterGrade ?? "-",
      passed: detail?.passed ?? false,
      processScore: detail?.breakdown.process.score ?? 0,
      accuracyScore: detail?.breakdown.accuracy.score ?? 0,
      complianceScore: detail?.breakdown.compliance.score ?? 0,
      disciplineScore: detail?.breakdown.discipline.score ?? 0,
      revertCount: a.revertCount,
      txCount: a._count.transactions,
      startedAt: a.startedAt.toISOString(),
      submittedAt: a.submittedAt?.toISOString() ?? null,
    };
  });

  const errorHeatmap = buildClassroomErrorHeatmap(gradedResults);

  const gradedRows = rows.filter((r) => r.status === "GRADED");
  const avgScore =
    gradedRows.length > 0
      ? Math.round(
          (gradedRows.reduce((s, r) => s + r.score, 0) / gradedRows.length) * 10,
        ) / 10
      : 0;
  const passRatePct =
    gradedRows.length > 0
      ? Math.round(
          (gradedRows.filter((r) => r.passed).length / gradedRows.length) * 100,
        )
      : 0;

  if (format === "csv") {
    const header = [
      "MaLop",
      "Username",
      "HoTenSinhVien",
      "MaKichBan",
      "TenKichBan",
      "TrangThai",
      "TongDiem",
      "DiemToiDa",
      "XepLoai",
      "QuyTrinh_25",
      "ChinhXac_40",
      "TuanThu_25",
      "KyLuat_10",
      "SoLanRevert",
      "SoGiaoDich",
      "ThoiDiemNop",
    ];
    const lines = [
      header.join(","),
      ...rows.map((r) =>
        [
          session.classroom.code,
          r.studentUsername,
          r.studentName,
          r.scenarioCode,
          r.scenarioTitle,
          r.status,
          r.score,
          r.maxScore,
          r.letterGrade,
          r.processScore,
          r.accuracyScore,
          r.complianceScore,
          r.disciplineScore,
          r.revertCount,
          r.txCount,
          r.submittedAt ?? "",
        ]
          .map(escapeCsvCell)
          .join(","),
      ),
    ];
    // UTF-8 BOM so Microsoft Excel opens Vietnamese cleanly
    const csvContent = `\uFEFF${lines.join("\r\n")}`;
    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="gradebook-${session.classroom.code}.csv"`,
      },
    });
  }

  return NextResponse.json({
    classroom: {
      code: session.classroom.code,
      name: session.classroom.name,
      mode: session.classroom.mode,
    },
    kpis: {
      totalAttempts: rows.length,
      gradedAttempts: gradedRows.length,
      inProgressAttempts: rows.filter((r) => r.status === "IN_PROGRESS").length,
      averageScore: avgScore,
      passRatePct,
    },
    rows,
    errorHeatmap,
  });
}
