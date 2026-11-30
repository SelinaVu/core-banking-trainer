import { afterEach, describe, expect, it } from "vitest";
import { getSessionSecret, signSessionToken, verifySessionToken } from "@/lib/auth";

describe("Auth Session Secret Security (BUG-023)", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("rejects missing or weak SESSION_SECRET in production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.SESSION_SECRET;
    expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/i);

    process.env.SESSION_SECRET = "too-short";
    expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/i);
  });

  it("signs and verifies tokens cleanly with a valid production SESSION_SECRET", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SESSION_SECRET = "prod-super-secret-key-2026-tdtu-core-banking";
    const token = signSessionToken("usr_demo_01");
    expect(verifySessionToken(token)).toBe("usr_demo_01");
    expect(verifySessionToken(`${token}tampered`)).toBeNull();
  });
});
