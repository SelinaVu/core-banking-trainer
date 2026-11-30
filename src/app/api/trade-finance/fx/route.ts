import { NextResponse } from "next/server";
import { allocateNextTxRef, prisma, withClassroomWriteLock } from "@/lib/db";
import { getSessionContext } from "@/lib/auth";
import { CreateSpotFxSchema, serializeGlEntries } from "@/types/banking";
import { toMinorUnits } from "@/lib/money";
import { computeSpotFx } from "@/engines/rules/collection-engine";
import { buildSpotFxEntries, validateGlEntries } from "@/engines/gl/gl-engine";
import { evaluateEscalation } from "@/engines/approval/approval-engine";
import { resolveActiveAttemptId } from "@/lib/attempts";

/**
 * POST /api/trade-finance/fx — Trade Finance Spot FX Sale (TF-FX, SPEC 04 §2.5.1 & COL-002).
 * Bank buys VND from customer's VND CASA and sells FCY into customer's FCY CASA or TF_DEPOSIT.
 */
export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "TELLER_L1" && session.user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Chỉ Giao dịch viên / Chuyên viên TTQT (L1) mới được lập giao dịch Mua bán ngoại tệ TF-FX." },
      { status: 403 },
    );
  }

  try {
    const body = await req.json();
    const parsed = CreateSpotFxSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu giao dịch ngoại tệ TF-FX không hợp lệ.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const classroomId = session.classroom.id;
    const valueDate = session.classroom.businessDate;

    const [customer, debitVnd, creditFcy] = await Promise.all([
      prisma.customer.findFirst({ where: { id: input.customerId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.debitVndAccountId, classroomId } }),
      prisma.account.findFirst({ where: { id: input.creditFcyAccountId, classroomId } }),
    ]);

    if (!customer || customer.status !== "ACTIVE") {
      return NextResponse.json({ error: "Không tìm thấy khách hàng hợp lệ." }, { status: 400 });
    }
    if (
      !debitVnd ||
      debitVnd.status !== "ACTIVE" ||
      debitVnd.accountType !== "CASA" ||
      debitVnd.customerId !== customer.id ||
      debitVnd.currency !== "VND"
    ) {
      return NextResponse.json(
        { error: "Tài khoản trích nợ VND phải là CASA VND đang ACTIVE thuộc đúng khách hàng." },
        { status: 400 },
      );
    }
    if (
      !creditFcy ||
      creditFcy.status !== "ACTIVE" ||
      (creditFcy.accountType !== "CASA" && creditFcy.accountType !== "TF_DEPOSIT") ||
      creditFcy.customerId !== customer.id ||
      creditFcy.currency !== input.sellCurrency
    ) {
      return NextResponse.json(
        {
          error: `Tài khoản ghi có ngoại tệ phải là CASA hoặc TF_DEPOSIT ${input.sellCurrency} đang ACTIVE thuộc đúng khách hàng.`,
        },
        { status: 400 },
      );
    }

    const sellAmountMinor = toMinorUnits(input.sellAmountDisplay, input.sellCurrency);
    const rateVndPerUnit = BigInt(Math.round(input.rateVndPerUnit));

    const fxCalc = computeSpotFx({
      buyCurrency: "VND",
      sellCurrency: input.sellCurrency,
      sellAmountMinor,
      rateVndPerUnit,
    });
    if (!fxCalc.valid) {
      return NextResponse.json({ error: fxCalc.error ?? "Thông số tỷ giá không hợp lệ." }, { status: 400 });
    }

    if (debitVnd.ledgerBalanceMinor - debitVnd.blockedMinor < fxCalc.buyAmountVndMinor) {
      return NextResponse.json(
        {
          error: `Số dư khả dụng TK VND (${debitVnd.accountNo}) không đủ để mua ${input.sellAmountDisplay} ${input.sellCurrency} (cần ${fxCalc.buyAmountVndMinor.toString()} VND).`,
        },
        { status: 400 },
      );
    }

    return await withClassroomWriteLock(classroomId, async () => {
      const fxRef = await allocateNextTxRef(prisma, classroomId, "FX", valueDate);

      const narrative =
        input.narrative.trim() ||
        `NH BAN ${input.sellCurrency}${input.sellAmountDisplay}*${rateVndPerUnit.toString()}${input.tfRef ? ` THANH TOAN ${input.tfRef}` : ""}`;

      const glEntries = buildSpotFxEntries({
        fxRef,
        buyCurrency: "VND",
        sellCurrency: input.sellCurrency,
        buyAmountVndMinor: fxCalc.buyAmountVndMinor,
        sellAmountMinor,
        debitVndAccountId: debitVnd.id,
        debitVndAccountLabel: `${debitVnd.accountNo} - ${debitVnd.accountTitle}`,
        creditFcyAccountId: creditFcy.id,
        creditFcyAccountLabel: `${creditFcy.accountNo} - ${creditFcy.accountTitle}`,
        creditFcyGlCode: creditFcy.accountType === "TF_DEPOSIT" ? "4271" : "4211",
        valueDate,
        narrative,
      });

      const glCheck = validateGlEntries(glEntries);
      if (!glCheck.valid) {
        return NextResponse.json(
          { error: "Bút toán GL Spot FX không cân đối.", glErrors: glCheck.errors },
          { status: 400 },
        );
      }

      const escalation = evaluateEscalation({
        amountVndEquivMinor: fxCalc.buyAmountVndMinor,
        ksvLimitVndMinor: BigInt(session.classroom.ksvApprovalLimitMinor),
        waiveCharges: false,
      });

      const payload = {
        ...input,
        fxRef,
        customerCifNo: customer.cifNo,
        customerName: customer.fullName,
        debitVndAccountNo: debitVnd.accountNo,
        creditFcyAccountNo: creditFcy.accountNo,
        buyAmountVndMinor: fxCalc.buyAmountVndMinor.toString(),
        sellAmountMinor: sellAmountMinor.toString(),
        rateVndPerUnit: rateVndPerUnit.toString(),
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
            txRef: fxRef,
            module: "COLLECTION",
            txType: "TF_FX",
            currency: input.sellCurrency,
            amountMinor: sellAmountMinor,
            amountVndEquivMinor: fxCalc.buyAmountVndMinor,
            waiveCharges: false,
            narrative,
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
            comment: `Trình KSV (L2) duyệt lệnh mua bán ngoại tệ ${fxRef} (${input.sellAmountDisplay} ${input.sellCurrency} @ ${rateVndPerUnit.toString()}).`,
          },
        });

        await tx.auditLog.create({
          data: {
            classroomId,
            userId: session.user.id,
            actorRole: session.user.role,
            action: "TF_FX_CREATE",
            entityType: "Transaction",
            entityId: fxRef,
            summary: `Tạo giao dịch Spot FX ${fxRef}: bán ${input.sellAmountDisplay} ${input.sellCurrency} thu ${fxCalc.buyAmountVndMinor.toString()} VND.`,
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
            buyAmountVndMinor: fxCalc.buyAmountVndMinor.toString(),
            escalationReasons: escalation.reasons,
          },
        },
        { status: 201 },
      );
    });
  } catch (err) {
    console.error("POST /api/trade-finance/fx error:", err);
    return NextResponse.json({ error: "Lỗi máy chủ khi lập lệnh TF-FX." }, { status: 500 });
  }
}
