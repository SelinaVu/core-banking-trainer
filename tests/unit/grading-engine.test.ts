import { describe, expect, it } from "vitest";
import {
  buildClassroomErrorHeatmap,
  gradeStudentAttempt,
  inspectTransactionSmartDiff,
  type GradingTransactionInput,
  type ScenarioExpectedSpec,
} from "@/engines/grading/grading-engine";

const LC_SCENARIO_EXPECTED: ScenarioExpectedSpec = {
  steps: [
    {
      stepKey: "LC_ISS",
      labelVi: "Phát hành L/C Nhập khẩu (MT700)",
      labelEn: "Issue Import L/C (MT700)",
      screenCode: "LC-ISS",
      matchModule: "IMPORT_LC",
      matchTxTypes: ["ILCP"],
      requireAuthorized: true,
    },
  ],
  fields: [
    {
      fieldPath: "lcType",
      labelVi: "Loại L/C (ILCP)",
      labelEn: "L/C Type",
      stepKey: "LC_ISS",
      expectedValue: "ILCP",
      weight: 20,
      errorCode: "LC_WRONG_TYPE",
      hintVi: "Chọn loại hình ILCP (L/C trả ngay).",
    },
    {
      fieldPath: "amountDisplay",
      labelVi: "Trị giá L/C (:32B:)",
      labelEn: "L/C Amount",
      stepKey: "LC_ISS",
      expectedValue: 50000,
      comparator: "NUMERIC_TOLERANCE",
      tolerance: 0,
      weight: 30,
      errorCode: "UCP600_AMOUNT_39A",
      hintVi: "Trị giá L/C phải đúng USD 50,000.",
    },
    {
      fieldPath: "tolerancePlusPct",
      labelVi: "Dung sai cộng (:39A:)",
      labelEn: "Tolerance +%",
      stepKey: "LC_ISS",
      expectedValue: 5,
      weight: 25,
      errorCode: "UCP600_AMOUNT_39A",
      hintVi: "Dung sai hợp đồng ngoại thương là +/- 5%.",
    },
    {
      fieldPath: "provPercent",
      labelVi: "Tỷ lệ ký quỹ (%)",
      labelEn: "Margin Provision %",
      stepKey: "LC_ISS",
      expectedValue: 20,
      weight: 25,
      errorCode: "SPEC05_AMORT_FEE",
      hintVi: "Ký quỹ 20% giá trị L/C.",
    },
  ],
};

describe("Grading & Smart Diff Engine (SPEC 06 §3-4)", () => {
  it("GRD-001: Grades LC-001 with 1 wrong tolerance 39A field and 1 KSV REVERT accurately", () => {
    const tx: GradingTransactionInput = {
      id: "tx-lc-1",
      txRef: "TF.26330.00001",
      module: "IMPORT_LC",
      txType: "ILCP",
      currency: "USD",
      waiveCharges: false,
      narrative: "ISSUE IMPORT LC MINH PHAT",
      status: "AUTHORIZED",
      version: 2,
      payload: {
        lcType: "ILCP",
        amountDisplay: 50000,
        tolerancePlusPct: 10, // WRONG (expected 5)
        provPercent: 20,
        issuingDate: "2026-11-26",
        latestShipmentDate: "2027-01-15",
        expiryDate: "2027-02-05",
        amortCharges: true,
        advisingBankBic: "CHASUS33XXX",
      },
      glPreview: [
        {
          ledgerType: "OFF_BALANCE",
          side: "DEBIT",
          glCode: "9211",
          accountId: null,
          currency: "USD",
          amountMinor: "5000000",
          valueDate: "2026-11-26",
          narrative: "LC Commit",
        },
        {
          ledgerType: "OFF_BALANCE",
          side: "CREDIT",
          glCode: "9999",
          accountId: null,
          currency: "USD",
          amountMinor: "5000000",
          valueDate: "2026-11-26",
          narrative: "LC Contra",
        },
      ],
    };

    const result = gradeStudentAttempt({
      expected: LC_SCENARIO_EXPECTED,
      transactions: [tx],
      revertCount: 1,
    });

    // Process: 25/25 (1/1 AUTHORIZED)
    expect(result.breakdown.process.score).toBe(25);
    // Accuracy: 75/100 weight matched -> round(0.75 * 40) = 30
    expect(result.breakdown.accuracy.score).toBe(30);
    // Compliance: 25/25 (no critical/warning violations)
    expect(result.breakdown.compliance.score).toBe(25);
    // Discipline: 10 - (1 * 4) = 6
    expect(result.breakdown.discipline.score).toBe(6);
    expect(result.revertPenaltyApplied).toBe(4);
    // Total = 86 (A)
    expect(result.totalScore).toBe(86);
    expect(result.letterGrade).toBe("A");
    expect(result.passed).toBe(true);

    const tolDiff = result.fieldDiffs.find((d) => d.fieldPath === "tolerancePlusPct");
    expect(tolDiff?.status).toBe("MISMATCH");
    expect(tolDiff?.actualValue).toBe(10);
    expect(tolDiff?.expectedValue).toBe(5);
  });

  it("GRD-002: Masks expectedValue when revealExpected=false (protects exam/L1 answers) and flags Layer 1 TTR rules", () => {
    const ttrTx: GradingTransactionInput = {
      id: "tx-ttr-1",
      txRef: "FT.26330.00001",
      module: "TTR",
      txType: "OTC1",
      currency: "USD",
      waiveCharges: false,
      narrative: "TTR PAYMENT INV 01",
      status: "PENDING_L2",
      version: 1,
      payload: {
        txType: "OTC1",
        amountDisplay: 15000,
        chargeBearer: "BEN",
        beneficiaryAccount: "DE89370400440532013000", // Missing leading '/'
        accountWithBankBic: "DEUTDEFFXXX",
        senderToReceiverInfo: "URGENT", // Missing /REC/ or /ACC/ prefix
      },
    };

    const ttrExpected: ScenarioExpectedSpec = {
      steps: [
        {
          stepKey: "TTR_SEND",
          labelVi: "Khởi tạo lệnh TTR OTC1",
          labelEn: "Initiate TTR OTC1",
          screenCode: "TTR-IN",
          matchModule: "TTR",
          matchTxTypes: ["OTC1"],
        },
      ],
      fields: [
        {
          fieldPath: "chargeBearer",
          labelVi: "Bên chịu phí (:71A:)",
          labelEn: "Charge Bearer",
          stepKey: "TTR_SEND",
          expectedValue: "OUR",
          weight: 50,
          errorCode: "TTR_WRONG_71A",
          hintVi: "Đề bài yêu cầu phí OUR.",
        },
        {
          fieldPath: "beneficiaryAccount",
          labelVi: "TK thụ hưởng (:59A.1:)",
          labelEn: "Beneficiary Account",
          stepKey: "TTR_SEND",
          expectedValue: "/",
          comparator: "STARTS_WITH",
          weight: 50,
          errorCode: "TTR_59A_MISSING_SLASH",
          hintVi: "Phải có dấu '/' ở đầu.",
        },
      ],
    };

    // For Teller L1 (revealExpected = false)
    const maskedDiff = inspectTransactionSmartDiff({
      tx: ttrTx,
      scenario: { code: "SC-TTR-001", title: "TTR Case", expected: ttrExpected },
      revealExpected: false,
    });

    expect(maskedDiff.expectedRevealed).toBe(false);
    expect(maskedDiff.layer1Violations.some((v) => v.code === "TTR_59A_MISSING_SLASH")).toBe(true);
    expect(maskedDiff.layer1Violations.some((v) => v.code === "TTR_72_PREFIX")).toBe(true);
    expect(maskedDiff.summary.mismatchCount).toBe(2);
    // Expected values MUST be null when masked
    for (const item of maskedDiff.layer2FieldDiffs) {
      expect(item.expectedValue).toBeNull();
    }

    // For KSV L2 in training mode (revealExpected = true)
    const ksvDiff = inspectTransactionSmartDiff({
      tx: ttrTx,
      scenario: { code: "SC-TTR-001", title: "TTR Case", expected: ttrExpected },
      revealExpected: true,
    });
    expect(ksvDiff.layer2FieldDiffs[0].expectedValue).toBe("OUR");
  });

  it("GRD-003: Builds accurate classroom Error Heatmap sorted by error frequency", () => {
    const perfectTx: GradingTransactionInput = {
      id: "tx-p",
      txRef: "TF.26330.00002",
      module: "IMPORT_LC",
      txType: "ILCP",
      currency: "USD",
      waiveCharges: false,
      narrative: "PERFECT LC",
      status: "AUTHORIZED",
      version: 1,
      payload: {
        lcType: "ILCP",
        amountDisplay: 50000,
        tolerancePlusPct: 5,
        provPercent: 20,
        issuingDate: "2026-11-26",
        latestShipmentDate: "2027-01-15",
        expiryDate: "2027-02-05",
        amortCharges: true,
        advisingBankBic: "CHASUS33XXX",
      },
    };

    const wrongTx: GradingTransactionInput = {
      ...perfectTx,
      id: "tx-w",
      payload: { ...perfectTx.payload, tolerancePlusPct: 8, provPercent: 10 },
    };

    const r1 = gradeStudentAttempt({ expected: LC_SCENARIO_EXPECTED, transactions: [perfectTx], revertCount: 0 });
    const r2 = gradeStudentAttempt({ expected: LC_SCENARIO_EXPECTED, transactions: [wrongTx], revertCount: 0 });
    const r3 = gradeStudentAttempt({
      expected: LC_SCENARIO_EXPECTED,
      transactions: [{ ...perfectTx, payload: { ...perfectTx.payload, tolerancePlusPct: 9 } }],
      revertCount: 0,
    });

    expect(r1.totalScore).toBe(100);
    expect(r1.letterGrade).toBe("A+");

    const heatmap = buildClassroomErrorHeatmap([r1, r2, r3]);
    expect(heatmap.length).toBe(2);
    // tolerancePlusPct failed in 2/3 attempts -> 67%
    expect(heatmap[0].fieldPath).toBe("tolerancePlusPct");
    expect(heatmap[0].errorCount).toBe(2);
    expect(heatmap[0].errorRatePct).toBe(67);
    // provPercent failed in 1/3 attempts -> 33%
    expect(heatmap[1].fieldPath).toBe("provPercent");
    expect(heatmap[1].errorRatePct).toBe(33);
  });

  it("GRD-004: Returns 0 score cleanly for empty attempt with no transactions", () => {
    const empty = gradeStudentAttempt({
      expected: LC_SCENARIO_EXPECTED,
      transactions: [],
      revertCount: 0,
    });
    expect(empty.totalScore).toBe(0);
    expect(empty.letterGrade).toBe("F");
    expect(empty.passed).toBe(false);
    expect(empty.stepResults[0].status).toBe("MISSING");
  });
});
