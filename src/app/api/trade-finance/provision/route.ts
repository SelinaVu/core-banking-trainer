import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateTfProvisionSchema, serializeGlEntries } from "@/types/banking";
import { convertToVndMinor, toMinorUnits } from "@/lib/money";
import { buildTfProvisionEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên (L1) mới được lập lệnh Ký quỹ bổ sung (TF-PRV)." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateTfProvisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu ký quỹ không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    const [lcDoc, debitCasa, tfDeposit] = await Promise.all([
      prisma.tradeFinanceDoc.findFirst({ where: { id: input.lcDocId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.debitCasaAccountId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.tfDepositAccountId, classroomId } }),
    ]);

    if (!lcDoc || lcDoc.status !== "ACTIVE") {
      return NextResponse.json({ error: "Không tìm thấy hồ sơ L/C đang ACTIVE." }, { status: 400 });
    }
    if (
      !debitCasa ||
      debitCasa.status !== "ACTIVE" ||
      debitCasa.accountType !== "CASA" ||
      debitCasa.customerId !== lcDoc.customerId ||
      debitCasa.currency !== lcDoc.currency
    ) {
      return NextResponse.json(
        {
          error: `Tài khoản CASA trích nợ phải thuộc đúng khách hàng hồ sơ TF, cùng loại tiền ${lcDoc.currency} và đang ACTIVE.`,
        },
        { status: 400 },
      );
    }
    if (
      !tfDeposit ||
      tfDeposit.status !== "ACTIVE" ||
      tfDeposit.accountType !== "TF_DEPOSIT" ||
      tfDeposit.customerId !== lcDoc.customerId ||
      tfDeposit.currency !== lcDoc.currency
    ) {
      return NextResponse.json(
        {
          error: `Tài khoản Ký quỹ TF (4271) phải thuộc đúng khách hàng hồ sơ TF, cùng loại tiền ${lcDoc.currency} và đang ACTIVE.`,
        },
        { status: 400 },
      );
    }

    const amountMinor = toMinorUnits(input.amountDisplay, lcDoc.currency);
    if (debitCasa.ledgerBalanceMinor - debitCasa.blockedMinor < amountMinor) {
      return NextResponse.json(
        { error: `Số dư khả dụng tài khoản ${debitCasa.accountNo} không đủ để trích ký quỹ bổ sung.` },
        { status: 400 },
      );
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const ftRef = await allocateNextTxRef(prisma, classroomId, "FT", valueDate);

      const glEntries = buildTfProvisionEntries({
        txRef: ftRef,
        lcRef: lcDoc.docRef,
        currency: lcDoc.currency,
        amountMinor,
        debitCasaAccountId: debitCasa.id,
        debitCasaAccountLabel: `${debitCasa.accountNo} - ${debitCasa.accountTitle}`,
        tfDepositAccountId: tfDeposit.id,
        tfDepositAccountLabel: `${tfDeposit.accountNo} - ${tfDeposit.accountTitle}`,
        valueDate,
        narrative: input.narrative,
      });
      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json({ error: "Bút toán ký quỹ không cân đối." }, { status: 400 });
      }

      let fxMidRate = 1n;
      if (lcDoc.currency !== "VND") {
        const fx = await prisma.fxRate.findUnique({
          where: { classroomId_currency: { classroomId, currency: lcDoc.currency } },
        });
        fxMidRate = fx?.midRateMinor ?? 25400n;
      }
      const amountVndEquivMinor = convertToVndMinor(amountMinor, lcDoc.currency, fxMidRate);
      const escalation = evaluateEscalation({
        amountVndEquivMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const payload = {
        lcDocId: lcDoc.id,
        lcRef: lcDoc.docRef,
        amountDisplay: input.amountDisplay,
        debitAccountId: debitCasa.id,
        debitAccountNo: debitCasa.accountNo,
        creditAccountId: tfDeposit.id,
        creditAccountNo: tfDeposit.accountNo,
        narrative: input.narrative,
      };

      const attemptId = await resolveActiveAttemptId(
        classroomId,
        session.user.id,
        session.user.role,
        body?.attemptId,
      );

      const created = await prisma.$transaction(async (tx) => {
        const rec = await tx.transaction.create({
          data: {
            classroomId,
            txRef: ftRef,
            module: "IMPORT_LC",
            txType: "TF_PRV",
            currency: lcDoc.currency,
            amountMinor,
            amountVndEquivMinor,
            waiveCharges: false,
            narrative: `TF-PRV KY QUY ${lcDoc.docRef}: ${input.narrative}`,
            valueDate,
            status: "PENDING_L2",
            version: 1,
            payloadJson: JSON.stringify(payload),
            payloadHistoryJson: JSON.stringify([{ version: 1, payload }]),
            glPreviewJson: JSON.stringify(serializeGlEntries(glEntries)),
            escalationReasonsJson: JSON.stringify(escalation.reasons),
            creatorId: session.user.id,
            attemptId,
          },
        });

        await tx.transactionReview.create({
          data: {
            transactionId: rec.id,
            version: 1,
            action: "SUBMIT",
            reviewerId: session.user.id,
            reviewerRole: session.user.role,
            comment: `Trình KSV (L2) duyệt lệnh ký quỹ bổ sung ${ftRef} cho L/C ${lcDoc.docRef}.`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "TF_PRV_CREATE",
            entityType: "Transaction",
            entityId: ftRef,
            summary: `Tạo lệnh ký quỹ TF ${ftRef} (${input.amountDisplay} ${lcDoc.currency}) cho L/C ${lcDoc.docRef}.`,
          },
        });

        return rec;
      });

      return NextResponse.json(
        {
          transaction: {
            id: created.id,
            txRef: created.txRef,
            status: created.status,
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/provision error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi tạo lệnh ký quỹ TF." }, { status: 500 });
  }
}
