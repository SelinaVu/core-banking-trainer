import crypto from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "./db";
import type { UserRole } from "@/types/banking";

export const SESSION_COOKIE_NAME = "cbt_session";
const DEV_FALLBACK_SESSION_SECRET = "core-banking-trainer-dev-secret-2026";

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET environment variable must be set (minimum 16 characters) in production.",
    );
  }
  return configured || DEV_FALLBACK_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(`cbt_salt_v1:${password}`).digest("hex");
}

export function verifyPassword(password: string, hash: string): boolean {
  return hashPassword(password) === hash;
}

export function signSessionToken(userId: string): string {
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(userId)
    .digest("hex")
    .slice(0, 32);
  return `${userId}.${sig}`;
}

export function verifySessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [userId, sig] = parts;
  const expected = signSessionToken(userId).split(".")[1];
  if (!sig || !expected) return null;
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return userId;
}

export interface SessionContext {
  user: {
    id: string;
    username: string;
    fullName: string;
    role: UserRole;
  };
  classroom: {
    id: string;
    code: string;
    name: string;
    branchCode: string;
    branchName: string;
    businessDate: string;
    ksvApprovalLimitMinor: string;
    mode: "training" | "exam";
  };
}

export async function getSessionContext(): Promise<SessionContext | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const userId = verifySessionToken(token);
  if (!userId) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { classroom: true },
  });
  if (!user || !user.isActive) return null;

  return {
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role as UserRole,
    },
    classroom: {
      id: user.classroom.id,
      code: user.classroom.code,
      name: user.classroom.name,
      branchCode: user.classroom.branchCode,
      branchName: user.classroom.branchName,
      businessDate: user.classroom.businessDate,
      ksvApprovalLimitMinor: user.classroom.ksvApprovalLimitMinor.toString(),
      mode: user.classroom.mode === "exam" ? "exam" : "training",
    },
  };
}
