import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { parseScenarioExpected, parseScenarioRubric } from "@/lib/attempts";
import { DEFAULT_RUBRIC } from "@/engines/grading/grading-engine";

const CreateScenarioSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[A-Z0-9-]+$/, "Mã kịch bản chỉ gồm chữ in hoa, số và dấu gạch ngang."),
  module: z.enum(["TELLER", "CREDIT", "TTR", "COLLECTION", "IMPORT_LC"]),
  difficulty: z.enum(["BASIC", "INTERMEDIATE", "ADVANCED"]).default("BASIC"),
  title: z.string().trim().min(5).max(160),
  promptVi: z.string().trim().min(10).max(2000),
  expected: z.object({
    steps: z
      .array(
        z.object({
          stepKey: z.string().trim().min(2),
          labelVi: z.string().trim().min(2),
          labelEn: z.string().trim().min(2),
          screenCode: z.string().trim().min(2),
          matchModule: z.string().trim().min(2),
          matchTxTypes: z.array(z.string()).default([]),
          requireAuthorized: z.boolean().default(true),
        }),
      )
      .min(1),
    fields: z
      .array(
        z.object({
          fieldPath: z.string().trim().min(1),
          labelVi: z.string().trim().min(1),
          labelEn: z.string().trim().min(1),
          stepKey: z.string().optional(),
          expectedValue: z.union([z.string(), z.number(), z.boolean()]),
          comparator: z
            .enum([
              "EXACT",
              "CASE_INSENSITIVE",
              "CONTAINS",
              "STARTS_WITH",
              "NUMERIC_TOLERANCE",
              "GTE",
              "LTE",
            ])
            .default("EXACT"),
          tolerance: z.number().min(0).optional(),
          weight: z.number().positive(),
          errorCode: z.string().trim().min(2),
          hintVi: z.string().trim().min(2),
          hintEn: z.string().optional(),
        }),
      )
      .default([]),
  }),
  rubric: z
    .object({
      processWeight: z.number().min(0).max(100).default(25),
      accuracyWeight: z.number().min(0).max(100).default(40),
      complianceWeight: z.number().min(0).max(100).default(25),
      disciplineWeight: z.number().min(0).max(100).default(10),
      revertPenaltyPerRevert: z.number().min(0).max(20).default(4),
      criticalViolationPenalty: z.number().min(0).max(50).default(10),
    })
    .optional(),
});

export async function GET() {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const scenarios = await prisma.scenario.findMany({
    where: { classroomId: session.classroom.id },
    include: {
      _count: { select: { attempts: true } },
    },
    orderBy: { code: "asc" },
  });

  // Never expose raw expected values to TELLER_L1 via list API
  const canSeeExpectedAnswers =
    session.user.role === "ADMIN" ||
    ((session.user.role === "KSV_L2" || session.user.role === "DIRECTOR_L3") &&
      session.classroom.mode !== "exam");

  return NextResponse.json({
    scenarios: scenarios.map((sc) => {
      const expected = parseScenarioExpected(sc.expectedJson);
      const rubric = parseScenarioRubric(sc.rubricJson);
      return {
        id: sc.id,
        code: sc.code,
        module: sc.module,
        difficulty: sc.difficulty,
        title: sc.title,
        businessDate: sc.businessDate,
        promptVi: sc.promptVi,
        steps: expected.steps,
        fieldCount: expected.fields.length,
        expectedFields: canSeeExpectedAnswers
          ? expected.fields
          : expected.fields.map((f) => ({
              fieldPath: f.fieldPath,
              labelVi: f.labelVi,
              labelEn: f.labelEn,
              stepKey: f.stepKey,
              weight: f.weight,
            })),
        rubric,
        attemptCount: sc._count.attempts,
        createdAt: sc.createdAt.toISOString(),
      };
    }),
  });
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giảng viên / Admin mới được tạo mới kịch bản thực hành." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateScenarioSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu kịch bản không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const existing = await prisma.scenario.findUnique({ where: { code: input.code } });
    if (existing) {
      return NextResponse.json(
        { error: `Mã kịch bản ${input.code} đã tồn tại.` },
        { status: 409 },
      );
    }

    const created = await prisma.scenario.create({
      data: {
        classroomId: session.classroom.id,
        code: input.code,
        module: input.module,
        difficulty: input.difficulty,
        title: input.title,
        businessDate: session.classroom.businessDate,
        promptVi: input.promptVi,
        seedJson: "{}",
        expectedJson: JSON.stringify(input.expected),
        rubricJson: JSON.stringify({ ...DEFAULT_RUBRIC, ...(input.rubric ?? {}) }),
      },
    });

    await prisma.auditLog.create({
      data: {
        classroomId: session.classroom.id,
        userId: session.user.id,
        actorRole: session.user.role,
        action: "SCENARIO_CREATE",
        entityType: "Scenario",
        entityId: created.id,
        summary: `Giảng viên tạo kịch bản mới ${created.code}: ${created.title}.`,
      },
    });

    return NextResponse.json({ scenario: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/scenarios error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi tạo kịch bản." }, { status: 500 });
  }
}
