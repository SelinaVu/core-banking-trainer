import type { ApprovalAction, FieldDiscrepancy, TxStatus, UserRole } from "@/types/banking";

export interface EscalationCheckInput {
  amountVndEquivMinor: bigint;
  ksvLimitVndMinor: bigint;
  waiveCharges: boolean;
  isReversal?: boolean;
  isCreditException?: boolean;
  provPercent?: number;
  lcLoanPrincipalVndMinor?: bigint;
}

export interface EscalationResult {
  requiresDirector: boolean;
  reasons: string[];
}

export function evaluateEscalation(input: EscalationCheckInput): EscalationResult {
  const reasons: string[] = [];

  if (input.amountVndEquivMinor > input.ksvLimitVndMinor) {
    reasons.push(
      `OVER_KSV_LIMIT: Giá trị quy đổi (${input.amountVndEquivMinor.toString()} VND) vượt hạn mức KSV L2 (${input.ksvLimitVndMinor.toString()} VND)`,
    );
  }
  if (
    input.provPercent !== undefined &&
    input.provPercent < 100 &&
    input.lcLoanPrincipalVndMinor !== undefined &&
    input.lcLoanPrincipalVndMinor > input.ksvLimitVndMinor
  ) {
    reasons.push(
      `LC_CREDIT_RISK: L/C ký quỹ ${input.provPercent}% (< 100%) phát sinh phần tài trợ tín dụng (${input.lcLoanPrincipalVndMinor.toString()} VND) vượt hạn mức KSV L2`,
    );
  }
  if (input.waiveCharges) {
    reasons.push("WAIVE_CHARGES: Giao dịch có yêu cầu miễn phí dịch vụ — cần Giám đốc CN phê duyệt");
  }
  if (input.isReversal) {
    reasons.push("REVERSAL_AUTHORITY: Đảo bút toán đã hạch toán chỉ thuộc thẩm quyền Giám đốc CN (L3)");
  }
  if (input.isCreditException) {
    reasons.push("CREDIT_EXCEPTION: Giao dịch có ngoại lệ tín dụng / UCP 600 cần Giám đốc CN phê duyệt");
  }

  return {
    requiresDirector: reasons.length > 0,
    reasons,
  };
}

export interface TransitionInput {
  currentStatus: TxStatus;
  currentVersion: number;
  creatorId: string;
  checkerId?: string | null;
  amountVndEquivMinor: bigint;
  ksvLimitVndMinor: bigint;
  waiveCharges: boolean;
  isCreditException?: boolean;
  provPercent?: number;
  lcLoanPrincipalVndMinor?: bigint;
  actor: {
    id: string;
    role: UserRole;
  };
  action: ApprovalAction;
  classroomMode: "training" | "exam";
  comment?: string;
  discrepancies?: FieldDiscrepancy[];
}

export interface TransitionSuccess {
  ok: true;
  nextStatus: TxStatus;
  nextVersion: number;
  reviewAction: "SUBMIT" | "RESUBMIT" | "VERIFY_ESCALATE" | "AUTHORIZE" | "REVERT" | "REVERSE";
  shouldPostGl: boolean;
  shouldReverseGl: boolean;
  escalationReasons: string[];
  setCheckerId?: string;
  setDirectorId?: string;
}

export interface TransitionFailure {
  ok: false;
  code:
    | "UNAUTHORIZED_ROLE"
    | "SEGREGATION_OF_DUTIES_VIOLATION"
    | "INVALID_STATE_TRANSITION"
    | "REVERT_REASON_REQUIRED";
  message: string;
}

export type TransitionResult = TransitionSuccess | TransitionFailure;

/**
 * Pure 3-tier approval state machine (SPEC 06 Section 2).
 */
export function transitionTransaction(input: TransitionInput): TransitionResult {
  const {
    currentStatus,
    currentVersion,
    creatorId,
    checkerId,
    actor,
    action,
    classroomMode,
    comment = "",
    discrepancies = [],
  } = input;

  const escalation = evaluateEscalation({
    amountVndEquivMinor: input.amountVndEquivMinor,
    ksvLimitVndMinor: input.ksvLimitVndMinor,
    waiveCharges: input.waiveCharges,
    isReversal: action === "REVERSE",
    isCreditException: input.isCreditException,
    provPercent: input.provPercent,
    lcLoanPrincipalVndMinor: input.lcLoanPrincipalVndMinor,
  });

  // 1. SUBMIT / RESUBMIT (Teller L1 or Admin)
  if (action === "SUBMIT" || action === "RESUBMIT") {
    if (actor.role !== "TELLER_L1" && actor.role !== "ADMIN") {
      return {
        ok: false,
        code: "UNAUTHORIZED_ROLE",
        message: "Chỉ Giao dịch viên (L1) mới được khởi tạo hoặc gửi lại giao dịch.",
      };
    }
    if (currentStatus !== "DRAFT" && currentStatus !== "REVERTED") {
      return {
        ok: false,
        code: "INVALID_STATE_TRANSITION",
        message: `Không thể gửi duyệt giao dịch ở trạng thái ${currentStatus}.`,
      };
    }
    const isResubmit = currentStatus === "REVERTED";
    return {
      ok: true,
      nextStatus: "PENDING_L2",
      nextVersion: isResubmit ? currentVersion + 1 : currentVersion,
      reviewAction: isResubmit ? "RESUBMIT" : "SUBMIT",
      shouldPostGl: false,
      shouldReverseGl: false,
      escalationReasons: escalation.reasons,
    };
  }

  // 2. APPROVE (KSV L2, Director L3, or Lecturer ADMIN)
  if (action === "APPROVE") {
    if (actor.role === "KSV_L2") {
      if (currentStatus !== "PENDING_L2") {
        return {
          ok: false,
          code: "INVALID_STATE_TRANSITION",
          message: `KSV (L2) chỉ duyệt được giao dịch ở trạng thái PENDING_L2 (hiện tại: ${currentStatus}).`,
        };
      }
      if (actor.id === creatorId) {
        return {
          ok: false,
          code: "SEGREGATION_OF_DUTIES_VIOLATION",
          message: "Vi phạm kiểm soát chéo (Maker ≠ Checker): Người khởi tạo không được tự phê duyệt giao dịch của chính mình.",
        };
      }
      if (escalation.requiresDirector) {
        return {
          ok: true,
          nextStatus: "PENDING_L3",
          nextVersion: currentVersion,
          reviewAction: "VERIFY_ESCALATE",
          shouldPostGl: false,
          shouldReverseGl: false,
          escalationReasons: escalation.reasons,
          setCheckerId: actor.id,
        };
      }
      return {
        ok: true,
        nextStatus: "AUTHORIZED",
        nextVersion: currentVersion,
        reviewAction: "AUTHORIZE",
        shouldPostGl: true,
        shouldReverseGl: false,
        escalationReasons: [],
        setCheckerId: actor.id,
      };
    }

    if (actor.role === "DIRECTOR_L3") {
      if (currentStatus !== "PENDING_L3") {
        return {
          ok: false,
          code: "INVALID_STATE_TRANSITION",
          message: `Giám đốc CN (L3) chỉ phê duyệt giao dịch đã qua kiểm soát KSV L2 ở trạng thái PENDING_L3 (hiện tại: ${currentStatus}).`,
        };
      }
      if (actor.id === creatorId || (checkerId && actor.id === checkerId)) {
        return {
          ok: false,
          code: "SEGREGATION_OF_DUTIES_VIOLATION",
          message: "Vi phạm kiểm soát chéo: Giám đốc phê duyệt (L3) không được trùng Maker (L1) hoặc Checker (L2).",
        };
      }
      return {
        ok: true,
        nextStatus: "AUTHORIZED",
        nextVersion: currentVersion,
        reviewAction: "AUTHORIZE",
        shouldPostGl: true,
        shouldReverseGl: false,
        escalationReasons: escalation.reasons,
        setDirectorId: actor.id,
      };
    }

    // Lecturer / ADMIN super-role: allowed to perform full classroom operations in training mode
    if (actor.role === "ADMIN") {
      if (currentStatus !== "PENDING_L3" && currentStatus !== "PENDING_L2") {
        return {
          ok: false,
          code: "INVALID_STATE_TRANSITION",
          message: `Chỉ phê duyệt được giao dịch đang chờ duyệt (hiện tại: ${currentStatus}).`,
        };
      }
      if (classroomMode === "exam" && (actor.id === creatorId || actor.id === checkerId)) {
        return {
          ok: false,
          code: "SEGREGATION_OF_DUTIES_VIOLATION",
          message: "Vi phạm kiểm soát chéo trong chế độ thi (exam).",
        };
      }
      return {
        ok: true,
        nextStatus: "AUTHORIZED",
        nextVersion: currentVersion,
        reviewAction: "AUTHORIZE",
        shouldPostGl: true,
        shouldReverseGl: false,
        escalationReasons: escalation.reasons,
        setCheckerId: currentStatus === "PENDING_L2" ? actor.id : undefined,
        setDirectorId: actor.id,
      };
    }

    return {
      ok: false,
      code: "UNAUTHORIZED_ROLE",
      message: "Giao dịch viên (L1) không có quyền phê duyệt giao dịch.",
    };
  }

  // 3. REVERT (KSV L2 or Director L3)
  if (action === "REVERT") {
    if (actor.role === "TELLER_L1") {
      return {
        ok: false,
        code: "UNAUTHORIZED_ROLE",
        message: "Chỉ Kiểm soát viên (L2) hoặc Giám đốc CN (L3) mới có quyền trả về sửa (Revert).",
      };
    }
    if (currentStatus !== "PENDING_L2" && currentStatus !== "PENDING_L3") {
      return {
        ok: false,
        code: "INVALID_STATE_TRANSITION",
        message: `Chỉ có thể trả về sửa giao dịch đang chờ duyệt (hiện tại: ${currentStatus}).`,
      };
    }
    if (actor.role === "KSV_L2" && currentStatus === "PENDING_L3") {
      return {
        ok: false,
        code: "UNAUTHORIZED_ROLE",
        message: "Giao dịch đang chờ Giám đốc CN (L3), KSV không thể tự trả về.",
      };
    }
    if (!comment.trim() && discrepancies.length === 0) {
      return {
        ok: false,
        code: "REVERT_REASON_REQUIRED",
        message: "Bắt buộc nhập lý do tra soát hoặc gắn ít nhất 1 trường lỗi khi trả về sửa.",
      };
    }
    return {
      ok: true,
      nextStatus: "REVERTED",
      nextVersion: currentVersion,
      reviewAction: "REVERT",
      shouldPostGl: false,
      shouldReverseGl: false,
      escalationReasons: escalation.reasons,
      setCheckerId: actor.role === "KSV_L2" ? actor.id : undefined,
      setDirectorId: actor.role === "DIRECTOR_L3" ? actor.id : undefined,
    };
  }

  // 4. REVERSE (Director L3 / Admin only)
  if (action === "REVERSE") {
    if (actor.role !== "DIRECTOR_L3" && actor.role !== "ADMIN") {
      return {
        ok: false,
        code: "UNAUTHORIZED_ROLE",
        message: "Chỉ Giám đốc Chi nhánh (L3) mới có thẩm quyền đảo bút toán đã hạch toán.",
      };
    }
    if (currentStatus !== "AUTHORIZED") {
      return {
        ok: false,
        code: "INVALID_STATE_TRANSITION",
        message: `Chỉ có thể đảo bút toán giao dịch ở trạng thái AUTHORIZED (hiện tại: ${currentStatus}).`,
      };
    }
    if (!comment.trim()) {
      return {
        ok: false,
        code: "REVERT_REASON_REQUIRED",
        message: "Bắt buộc nhập lý do đảo bút toán (Reversal Reason).",
      };
    }
    return {
      ok: true,
      nextStatus: "REVERSED",
      nextVersion: currentVersion,
      reviewAction: "REVERSE",
      shouldPostGl: false,
      shouldReverseGl: true,
      escalationReasons: escalation.reasons,
      setDirectorId: actor.id,
    };
  }

  return {
    ok: false,
    code: "INVALID_STATE_TRANSITION",
    message: `Hành động không hợp lệ: ${action}`,
  };
}
