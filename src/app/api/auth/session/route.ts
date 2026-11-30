import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  getSessionContext,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyPassword,
} from "@/lib/auth";

const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const SwitchRoleSchema = z.object({
  username: z.string().min(1),
});

export async function GET() {
  const session = await getSessionContext();
  const appMode = process.env.NEXT_PUBLIC_APP_MODE ?? "training";
  const effectiveMode =
    appMode === "exam" || session?.classroom.mode === "exam" ? "exam" : "training";

  // Security (BUG-001): never enumerate users to unauthenticated callers or in exam mode;
  // scope quick-switch user list strictly to the authenticated user's classroom.
  const demoUsers =
    session && effectiveMode !== "exam"
      ? await prisma.user.findMany({
          where: { isActive: true, classroomId: session.classroom.id },
          select: { id: true, username: true, fullName: true, role: true },
          orderBy: { username: "asc" },
        })
      : [];

  return NextResponse.json({
    session,
    demoUsers,
    appMode: effectiveMode,
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu." },
        { status: 400 },
      );
    }

    const user = await prisma.user.findUnique({
      where: { username: parsed.data.username.trim() },
      include: { classroom: true },
    });

    if (!user || !user.isActive || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return NextResponse.json(
        { error: "Tên đăng nhập hoặc mật khẩu không chính xác." },
        { status: 401 },
      );
    }

    const token = signSessionToken(user.id);
    const res = NextResponse.json({
      session: {
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          role: user.role,
        },
        classroom: {
          id: user.classroom.id,
          code: user.classroom.code,
          name: user.classroom.name,
          branchCode: user.classroom.branchCode,
          branchName: user.classroom.branchName,
          businessDate: user.classroom.businessDate,
          ksvApprovalLimitMinor: user.classroom.ksvApprovalLimitMinor.toString(),
          mode: user.classroom.mode,
        },
      },
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch (err) {
    console.error("POST /api/auth/session error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi đăng nhập." }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    // Security (BUG-001): require an active authenticated session before role switching
    const currentSession = await getSessionContext();
    if (!currentSession) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập trước khi chuyển đổi vai trò." },
        { status: 401 },
      );
    }

    const appMode = process.env.NEXT_PUBLIC_APP_MODE ?? "training";
    if (appMode === "exam" || currentSession.classroom.mode === "exam") {
      return NextResponse.json(
        { error: "Không thể chuyển vai nhanh trong chế độ thi (exam)." },
        { status: 403 },
      );
    }

    const body = await req.json();
    const parsed = SwitchRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Thiếu tài khoản cần chuyển." }, { status: 400 });
    }

    const user = await prisma.user.findFirst({
      where: {
        username: parsed.data.username,
        classroomId: currentSession.classroom.id,
        isActive: true,
      },
      include: { classroom: true },
    });
    if (!user) {
      return NextResponse.json({ error: "Không tìm thấy tài khoản trong lớp học hiện tại." }, { status: 404 });
    }

    const token = signSessionToken(user.id);
    const res = NextResponse.json({
      session: {
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          role: user.role,
        },
        classroom: {
          id: user.classroom.id,
          code: user.classroom.code,
          name: user.classroom.name,
          branchCode: user.classroom.branchCode,
          branchName: user.classroom.branchName,
          businessDate: user.classroom.businessDate,
          ksvApprovalLimitMinor: user.classroom.ksvApprovalLimitMinor.toString(),
          mode: user.classroom.mode,
        },
      },
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch (err) {
    console.error("PATCH /api/auth/session error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi chuyển vai." }, { status: 500 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
