import { describe, expect, it } from "vitest";
import { evaluateEscalation, transitionTransaction } from "@/engines/approval/approval-engine";

const KSV_LIMIT = 500_000_000n;

describe("3-Tier Approval State Machine", () => {
  it("allows KSV L2 to directly authorize transactions within limit", () => {
    const res = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 150_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-ksv", role: "KSV_L2" },
      action: "APPROVE",
      classroomMode: "training",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nextStatus).toBe("AUTHORIZED");
      expect(res.reviewAction).toBe("AUTHORIZE");
      expect(res.shouldPostGl).toBe(true);
    }
  });

  it("escalates to Director L3 when amount exceeds KSV limit (APR-001)", () => {
    const res = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 600_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-ksv", role: "KSV_L2" },
      action: "APPROVE",
      classroomMode: "training",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nextStatus).toBe("PENDING_L3");
      expect(res.reviewAction).toBe("VERIFY_ESCALATE");
      expect(res.shouldPostGl).toBe(false);
      expect(res.escalationReasons.length).toBeGreaterThan(0);
    }

    const dirRes = transitionTransaction({
      currentStatus: "PENDING_L3",
      currentVersion: 1,
      creatorId: "u-teller",
      checkerId: "u-ksv",
      amountVndEquivMinor: 600_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-director", role: "DIRECTOR_L3" },
      action: "APPROVE",
      classroomMode: "training",
    });

    expect(dirRes.ok).toBe(true);
    if (dirRes.ok) {
      expect(dirRes.nextStatus).toBe("AUTHORIZED");
      expect(dirRes.shouldPostGl).toBe(true);
    }
  });

  it("escalates to Director L3 when waiveCharges is true even below limit", () => {
    const check = evaluateEscalation({
      amountVndEquivMinor: 10_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: true,
    });
    expect(check.requiresDirector).toBe(true);
    expect(check.reasons[0]).toContain("WAIVE_CHARGES");
  });

  it("requires reason or field discrepancies when KSV reverts, then increments version on Teller resubmit (APR-002)", () => {
    const emptyRevert = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 100_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-ksv", role: "KSV_L2" },
      action: "REVERT",
      classroomMode: "training",
      comment: "",
      discrepancies: [],
    });
    expect(emptyRevert.ok).toBe(false);
    if (!emptyRevert.ok) {
      expect(emptyRevert.code).toBe("REVERT_REASON_REQUIRED");
    }

    const validRevert = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 100_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-ksv", role: "KSV_L2" },
      action: "REVERT",
      classroomMode: "training",
      discrepancies: [
        {
          fieldPath: "narrative",
          fieldLabel: "Diễn giải",
          errorCode: "INVALID_NARRATIVE",
          severity: "CRITICAL",
          comment: "Thiếu số hợp đồng theo quy định",
        },
      ],
    });
    expect(validRevert.ok).toBe(true);
    if (validRevert.ok) {
      expect(validRevert.nextStatus).toBe("REVERTED");
    }

    const resubmit = transitionTransaction({
      currentStatus: "REVERTED",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 100_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-teller", role: "TELLER_L1" },
      action: "RESUBMIT",
      classroomMode: "training",
    });
    expect(resubmit.ok).toBe(true);
    if (resubmit.ok) {
      expect(resubmit.nextStatus).toBe("PENDING_L2");
      expect(resubmit.nextVersion).toBe(2);
      expect(resubmit.reviewAction).toBe("RESUBMIT");
    }
  });

  it("enforces Segregation of Duties in exam mode", () => {
    const res = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-same",
      amountVndEquivMinor: 50_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-same", role: "KSV_L2" },
      action: "APPROVE",
      classroomMode: "exam",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("SEGREGATION_OF_DUTIES_VIOLATION");
    }
  });

  it("restricts REVERSE action strictly to Director L3 / Admin on AUTHORIZED transactions", () => {
    const ksvReverse = transitionTransaction({
      currentStatus: "AUTHORIZED",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 50_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-ksv", role: "KSV_L2" },
      action: "REVERSE",
      classroomMode: "training",
      comment: "Sai tài khoản",
    });
    expect(ksvReverse.ok).toBe(false);
    if (!ksvReverse.ok) {
      expect(ksvReverse.code).toBe("UNAUTHORIZED_ROLE");
    }

    const dirReverse = transitionTransaction({
      currentStatus: "AUTHORIZED",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 50_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-dir", role: "DIRECTOR_L3" },
      action: "REVERSE",
      classroomMode: "training",
      comment: "Khách hàng hủy yêu cầu trong ngày",
    });
    expect(dirReverse.ok).toBe(true);
    if (dirReverse.ok) {
      expect(dirReverse.nextStatus).toBe("REVERSED");
      expect(dirReverse.shouldReverseGl).toBe(true);
    }
  });

  it("blocks Director L3 from bypassing KSV L2 on PENDING_L2 while allowing Lecturer ADMIN full training control", () => {
    const dirSkip = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-teller",
      amountVndEquivMinor: 100_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: false,
      actor: { id: "u-dir", role: "DIRECTOR_L3" },
      action: "APPROVE",
      classroomMode: "training",
    });
    expect(dirSkip.ok).toBe(false);

    const adminApprove = transitionTransaction({
      currentStatus: "PENDING_L2",
      currentVersion: 1,
      creatorId: "u-admin",
      amountVndEquivMinor: 800_000_000n,
      ksvLimitVndMinor: KSV_LIMIT,
      waiveCharges: true,
      actor: { id: "u-admin", role: "ADMIN" },
      action: "APPROVE",
      classroomMode: "training",
    });
    expect(adminApprove.ok).toBe(true);
  });
});
