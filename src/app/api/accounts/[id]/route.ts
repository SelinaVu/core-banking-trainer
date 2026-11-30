import { NextResponse } from "next/server";
import { prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { UpdateAccountStatusSchema } from "@/types/banking";

/**
 * PATCH /api/accounts/[id] — Block / Unblock / Close customer accounts (SPEC 01 §3.2 & STMT-002).
 * - CLOSE requires ledgerBalanceMinor === 0n, blockedMinor === 0n, and no pending transactions (ACCOUNT_NON_ZERO_BALANCE).
 * - UNBLOCK requires KSV_L2 / DIRECTOR_L3 / ADMIN authority.
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const body = await req.json();
    const parsed = UpdateAccountStatusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Yêu cầu thay đổi trạng thái tài khoản không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;

    if (
      (input.action === "UNBLOCK" || input.action === "CLOSE") &&
      session.user.role === "TELLER_L1"
    ) {
      return NextResponse.json(
        {
          error:
            "Mở khóa (UNBLOCK) hoặc Đóng tài khoản (CLOSE) cần thẩm quyền KSV (L2) hoặc Giám đốc Chi nhánh (L3).",
        },
        { status: 403 },
      );
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const account = await prisma.account.findFirst({
        where: { id, classroomId },
      });
      if (!account) {
        return NextResponse.json({ error: "Không tìm thấy tài khoản." }, { status: 404 });
      }
      if (account.accountType === "NOSTRO") {
        return NextResponse.json(
          { error: "Không được khóa hoặc đóng tài khoản Nostro ngân hàng đại lý." },
          { status: 400 },
        );
      }
      if (account.status === "CLOSED") {
        return NextResponse.json(
          { error: `Tài khoản ${account.accountNo} đã đóng vĩnh viễn.` },
          { status: 400 },
        );
      }

      let nextStatus = account.status;
      let closeDate: string | null = account.closeDate;

      if (input.action === "BLOCK_DEBIT") {
        nextStatus = "BLOCKED_DEBIT";
      } else if (input.action === "BLOCK_ALL") {
        nextStatus = "BLOCKED_ALL";
      } else if (input.action === "UNBLOCK") {
        nextStatus = "ACTIVE";
      } else if (input.action === "CLOSE") {
        // Golden Case STMT-002: Reject closing account with non-zero balance or blocked funds
        if (account.ledgerBalanceMinor !== 0n || account.blockedMinor !== 0n) {
          return NextResponse.json(
            {
              error: `Không thể đóng tài khoản ${account.accountNo} khi còn số dư hoặc số tiền phong tỏa (yêu cầu số dư = 0).`,
              code: "ACCOUNT_NON_ZERO_BALANCE",
            },
            { status: 400 },
          );
        }

        const pendingTxs = await prisma.transaction.findMany({
          where: {
            classroomId,
            status: { in: ["PENDING_L2", "PENDING_L3"] },
            payloadJson: { contains: account.id },
          },
          select: { txRef: true },
          take: 1,
        });
        if (pendingTxs.length > 0) {
          return NextResponse.json(
            {
              error: `Không thể đóng tài khoản ${account.accountNo} vì đang có giao dịch chờ duyệt (${pendingTxs[0].txRef}).`,
              code: "ACCOUNT_HAS_PENDING_TX",
            },
            { status: 400 },
          );
        }

        nextStatus = "CLOSED";
        closeDate = session.classroom.businessDate;
      }

      const updated = await prisma.$transaction(async (tx) => {
        const rec = await tx.account.update({
          where: { id: account.id },
          data: { status: nextStatus, closeDate },
        });
        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: `ACCOUNT_${input.action}`,
            entityType: "Account",
            entityId: account.accountNo,
            summary: `${input.action} tài khoản ${account.accountNo} (${account.status} → ${nextStatus})${input.reason ? `: ${input.reason}` : ""}.`,
          },
        });
        return rec;
      });

      return NextResponse.json({
        account: {
          id: updated.id,
          accountNo: updated.accountNo,
          status: updated.status,
          closeDate: updated.closeDate,
        },
      });
    });
  } catch (err) {
    console.error("PATCH /api/accounts/[id] error:", err);
    return NextResponse.json(
      { error: "Lỗi máy chủ khi cập nhật trạng thái tài khoản." },
      { status: 500 },
    );
  }
}
