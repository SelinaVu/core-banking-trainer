import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import {
  deserializeGlEntries,
  serializeGlEntries,
  TxActionRequestSchema,
  type GlEntryInput,
  type SerializedGlEntry,
  type TxStatus,
} from "@/types/banking";
import {
  buildCashDepositEntries,
  buildInternalTransferEntries,
  buildReversalEntries,
  computeAccountBalanceDelta,
  validateGlEntries,
} from "@/engines/gl/gl-engine";
import { transitionTransaction } from "@/engines/approval/approval-engine";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";

export async function POST(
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
    const parsed = TxActionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu thao tác không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const reqData = parsed.data;
    const classroomId = session.classroom.id;

    const txRecord = await prisma.transaction.findFirst({
      where: { id, classroomId },
    });
    if (!txRecord) {
      return NextResponse.json({ error: "Không tìm thấy giao dịch." }, { status: 404 });
    }

    // Prepare updated values if this is a RESUBMIT with modified payload
    let nextPayload = JSON.parse(txRecord.payloadJson) as Record<string, unknown>;
    let nextAmountMinor = txRecord.amountMinor;
    let nextAmountVndEquivMinor = txRecord.amountVndEquivMinor;
    let nextWaiveCharges = txRecord.waiveCharges;
    let nextNarrative = txRecord.narrative;
    let nextGlEntries: GlEntryInput[] = deserializeGlEntries(
      JSON.parse(txRecord.glPreviewJson) as SerializedGlEntry[],
    );

    if (reqData.action === "RESUBMIT" && reqData.updatedPayload) {
      const upd = reqData.updatedPayload;
      nextPayload = { ...nextPayload, ...upd };
      const currency = txRecord.currency;
      const amountDisplay = Number(nextPayload.amountDisplay ?? 0);
      const feeDisplay = Number(nextPayload.feeDisplay ?? 0);
      nextWaiveCharges = Boolean(nextPayload.waiveCharges);
      nextNarrative = String(nextPayload.narrative ?? txRecord.narrative);
      nextAmountMinor = toMinorUnits(amountDisplay, currency);

      let fxMidRate = 1n;
      if (currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      nextAmountVndEquivMinor = convertToVndMinor(nextAmountMinor, currency, fxMidRate);

      const creditAccount = await prisma.account.findFirst({
        where: { id: String(nextPayload.creditAccountId), classroomId },
      });
      if (!creditAccount) {
        return NextResponse.json({ error: "Tài khoản ghi có không hợp lệ." }, { status: 400 });
      }

      if (txRecord.txType === "TT_DEP") {
        nextGlEntries = buildCashDepositEntries({
          creditAccountId: creditAccount.id,
          creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
          currency,
          amountMinor: nextAmountMinor,
          valueDate: session.classroom.businessDate,
          narrative: nextNarrative,
        });
      } else {
        const debitAccount = await prisma.account.findFirst({
          where: { id: String(nextPayload.debitAccountId), classroomId },
        });
        if (!debitAccount) {
          return NextResponse.json({ error: "Tài khoản ghi nợ không hợp lệ." }, { status: 400 });
        }
        nextGlEntries = buildInternalTransferEntries({
          debitAccountId: debitAccount.id,
          debitAccountLabel: `${debitAccount.accountNo} - ${debitAccount.accountTitle}`,
          creditAccountId: creditAccount.id,
          creditAccountLabel: `${creditAccount.accountNo} - ${creditAccount.accountTitle}`,
          currency,
          amountMinor: nextAmountMinor,
          feeMinor: toMinorUnits(feeDisplay, currency),
          waiveCharges: nextWaiveCharges,
          valueDate: session.classroom.businessDate,
          narrative: nextNarrative,
        });
      }
    }

    const decision = transitionTransaction({
      currentStatus: txRecord.status as TxStatus,
      currentVersion: txRecord.version,
      creatorId: txRecord.creatorId,
      checkerId: txRecord.checkerId,
      amountVndEquivMinor: nextAmountVndEquivMinor,
      ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
      waiveCharges: nextWaiveCharges,
      actor: { id: session.user.id, role: session.user.role },
      action: reqData.action,
      classroomMode: session.classroom.mode,
      comment: reqData.comment,
      discrepancies: reqData.discrepancies,
    });

    if (!decision.ok) {
      return NextResponse.json(
        { error: decision.message, code: decision.code },
        { status: 400 },
      );
    }

    // Validate GL entries before committing authorization/reversal
    let entriesToPost: GlEntryInput[] = [];
    if (decision.shouldPostGl) {
      entriesToPost = nextGlEntries;
      const glCheck = validateGlEntries(entriesToPost);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán sổ cái không cân đối — từ chối hạch toán.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }
    } else if (decision.shouldReverseGl) {
      const postedEntries = await prisma.gLEntry.findMany({
        where: { transactionId: txRecord.id },
      });
      entriesToPost = buildReversalEntries(
        postedEntries.map((e) => ({
          ledgerType: e.ledgerType as "ON_BALANCE" | "OFF_BALANCE",
          side: e.side as "DEBIT" | "CREDIT",
          glCode: e.glCode,
          accountId: e.accountId,
          currency: e.currency,
          amountMinor: e.amountMinor,
          valueDate: session.classroom.businessDate,
          narrative: e.narrative,
        })),
        session.classroom.businessDate,
        reqData.comment || "DIRECTOR_REVERSAL",
      );
      const revCheck = validateGlEntries(entriesToPost);
      if (!revCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán đảo không cân đối.", glErrors: revCheck.errors },
          { status: 400 },
        );
      }
    }

    const payloadHistory = JSON.parse(txRecord.payloadHistoryJson) as Array<{
      version: number;
      payload: unknown;
    }>;
    if (decision.reviewAction === "RESUBMIT") {
      payloadHistory.push({ version: decision.nextVersion, payload: nextPayload });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const updatedTx = await tx.transaction.update({
        where: { id: txRecord.id },
        data: {
          status: decision.nextStatus,
          version: decision.nextVersion,
          amountMinor: nextAmountMinor,
          amountVndEquivMinor: nextAmountVndEquivMinor,
          waiveCharges: nextWaiveCharges,
          narrative: nextNarrative,
          payloadJson: JSON.stringify(nextPayload),
          payloadHistoryJson: JSON.stringify(payloadHistory),
          glPreviewJson: JSON.stringify(serializeGlEntries(nextGlEntries)),
          escalationReasonsJson: JSON.stringify(decision.escalationReasons),
          checkerId: decision.setCheckerId ?? txRecord.checkerId,
          directorId: decision.setDirectorId ?? txRecord.directorId,
          authorizedAt: decision.shouldPostGl ? new Date() : txRecord.authorizedAt,
        },
      });

      await tx.transactionReview.create({
        data: {
          transactionId: txRecord.id,
          version: decision.nextVersion,
          action: decision.reviewAction,
          reviewerId: session.user.id,
          reviewerRole: session.user.role,
          comment: reqData.comment,
          discrepanciesJson: JSON.stringify(reqData.discrepancies),
        },
      });

      // Immutable GL posting + atomic Account ledger balance updates
      if (entriesToPost.length > 0) {
        const postingDate = session.classroom.businessDate;
        const txRefForGl = decision.shouldReverseGl ? `${txRecord.txRef}-REV` : txRecord.txRef;

        for (const entry of entriesToPost) {
          await tx.gLEntry.create({
            data: {
              classroomId,
              transactionId: txRecord.id,
              txRef: txRefForGl,
              ledgerType: entry.ledgerType,
              side: entry.side,
              glCode: entry.glCode,
              accountId: entry.accountId,
              currency: entry.currency,
              amountMinor: entry.amountMinor,
              valueDate: entry.valueDate,
              postingDate,
              narrative: entry.narrative,
            },
          });

          if (entry.accountId && entry.ledgerType === "ON_BALANCE") {
            const acc = await tx.account.findUnique({ where: { id: entry.accountId } });
            if (acc) {
              const delta = computeAccountBalanceDelta(entry, acc.accountType);
              await tx.account.update({
                where: { id: acc.id },
                data: { ledgerBalanceMinor: acc.ledgerBalanceMinor + delta },
              });
            }
          }
        }
      }

      await tx.auditLog.create({
        data: {
          classroomId,
          userId: session.user.id,
          actorRole: session.user.role,
          action: `TX_${decision.reviewAction}`,
          entityType: "Transaction",
          entityId: txRecord.txRef,
          summary: `${decision.reviewAction} giao dịch ${txRecord.txRef} (v${decision.nextVersion}) -> ${decision.nextStatus}${reqData.comment ? `: ${reqData.comment}` : ""}`,
        },
      });

      return updatedTx;
    });

    return NextResponse.json({
      transaction: {
        id: updated.id,
        txRef: updated.txRef,
        status: updated.status,
        version: updated.version,
        reviewAction: decision.reviewAction,
        postedGlCount: entriesToPost.length,
      },
    });
  } catch (err) {
    console.error("POST /api/transactions/[id]/action error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi xử lý phê duyệt." }, { status: 500 });
  }
}
