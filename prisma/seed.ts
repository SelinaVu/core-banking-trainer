import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password";
import { generateTxRef } from "../src/lib/julian-id";
import { buildCashDepositEntries, validateGlEntries } from "../src/engines/gl/gl-engine";
import { evaluateEscalation } from "../src/engines/approval/approval-engine";
import { serializeGlEntries } from "../src/types/banking";
import { DEFAULT_LAB_SCENARIOS } from "../src/lib/default-scenarios";

const prisma = new PrismaClient();

const CHART_OF_ACCOUNTS = [
  // 18 On-Balance GL Accounts (SPEC 06)
  { glCode: "1011", alias: "GL_CASH_TILL", nameVi: "Quỹ tiền mặt tại quầy GDV", nameEn: "Teller Cash Till", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "ASSET" },
  { glCode: "1111", alias: "GL_NOSTRO", nameVi: "Tiền gửi tại NH đại lý nước ngoài (Nostro)", nameEn: "Nostro Correspondent Accounts", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "ASSET" },
  { glCode: "1211", alias: "GL_CLEARING_CITAD", nameVi: "Thanh toán bù trừ liên ngân hàng", nameEn: "Interbank Clearing CITAD", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "ASSET" },
  { glCode: "2111", alias: "GL_LOAN_PRINCIPAL", nameVi: "Cho vay khách hàng (Dư nợ gốc)", nameEn: "Customer Loan Principal", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "ASSET" },
  { glCode: "2911", alias: "GL_ACCRUED_INT_RECEIVABLE", nameVi: "Lãi phải thu từ cho vay", nameEn: "Accrued Loan Interest Receivable", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "ASSET" },
  { glCode: "4211", alias: "GL_CUST_CASA", nameVi: "Tiền gửi thanh toán khách hàng (CASA)", nameEn: "Customer Current Account (CASA)", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "4231", alias: "GL_CUST_SAVING", nameVi: "Tiền gửi tiết kiệm khách hàng", nameEn: "Customer Saving Deposit", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "4271", alias: "GL_CUST_TF_DEPOSIT", nameVi: "Tiền gửi ký quỹ Tài trợ Thương mại", nameEn: "Trade Finance Margin Deposit", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "4531", alias: "GL_VAT_PAYABLE", nameVi: "Thuế GTGT đầu ra phải nộp (10%)", nameEn: "Output VAT Payable (10%)", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "4711", alias: "GL_FX_POSITION", nameVi: "Mua bán ngoại tệ kinh doanh (Vị thế FX)", nameEn: "FX Trading Position", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "FX" },
  { glCode: "4881", alias: "GL_UNEARNED_FEE", nameVi: "Doanh thu phí chờ phân bổ", nameEn: "Unearned Amortized Fee Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "4911", alias: "GL_ACCRUED_INT_PAYABLE", nameVi: "Lãi phải trả tiền gửi khách hàng", nameEn: "Accrued Deposit Interest Payable", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "LIABILITY" },
  { glCode: "7020", alias: "GL_INC_LOAN_INT", nameVi: "Thu lãi cho vay", nameEn: "Loan Interest Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "INCOME" },
  { glCode: "7111", alias: "GL_INC_TT_COMM", nameVi: "Thu phí dịch vụ chuyển tiền", nameEn: "Remittance & Transfer Fee Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "INCOME" },
  { glCode: "7112", alias: "GL_INC_TF_COLL", nameVi: "Thu phí dịch vụ Nhờ thu nhập khẩu", nameEn: "Import Collection Fee Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "INCOME" },
  { glCode: "7113", alias: "GL_INC_LC_OPEN", nameVi: "Thu phí dịch vụ Thư tín dụng (L/C)", nameEn: "Import L/C Commission Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "INCOME" },
  { glCode: "7119", alias: "GL_INC_CABLE", nameVi: "Thu điện phí SWIFT", nameEn: "SWIFT Cable Fee Income", ledgerType: "ON_BALANCE", normalSide: "CREDIT", category: "INCOME" },
  { glCode: "8010", alias: "GL_EXP_DEPOSIT_INT", nameVi: "Chi phí trả lãi tiền gửi", nameEn: "Deposit Interest Expense", ledgerType: "ON_BALANCE", normalSide: "DEBIT", category: "EXPENSE" },
  // 5 Off-Balance GL Accounts (SPEC 06 & NHNN Accounting Chart)
  { glCode: "9211", alias: "OB_LC_COMMIT_DR", nameVi: "Cam kết trong nghiệp vụ L/C nhập khẩu", nameEn: "Import L/C Contingent Commitment", ledgerType: "OFF_BALANCE", normalSide: "DEBIT", category: "CONTINGENT" },
  { glCode: "9221", alias: "OB_COLL_INWARD_DR", nameVi: "BCT nhờ thu nhập khẩu đang theo dõi", nameEn: "Inward Documentary Collection Memo", ledgerType: "OFF_BALANCE", normalSide: "DEBIT", category: "CONTINGENT" },
  { glCode: "9410", alias: "OB_OVERDUE_INT_DR", nameVi: "Lãi cho vay và phí phải thu chưa thu được", nameEn: "Uncollected Overdue & Penalty Loan Interest", ledgerType: "OFF_BALANCE", normalSide: "DEBIT", category: "CONTINGENT" },
  { glCode: "9941", alias: "OB_COLLATERAL_DR", nameVi: "Tài sản bảo đảm của khách hàng", nameEn: "Customer Collateral Memo", ledgerType: "OFF_BALANCE", normalSide: "DEBIT", category: "CONTINGENT" },
  { glCode: "9999", alias: "OB_CONTRA_CR", nameVi: "Tài khoản đối ứng ngoại bảng", nameEn: "Off-Balance Contra Account", ledgerType: "OFF_BALANCE", normalSide: "CREDIT", category: "CONTINGENT" },
];

async function main() {
  console.log("Seeding Next-Gen Core Banking Trainer database...");

  // 1. Chart of Accounts (22 GL codes)
  for (const coa of CHART_OF_ACCOUNTS) {
    await prisma.chartOfAccount.upsert({
      where: { glCode: coa.glCode },
      update: coa,
      create: coa,
    });
  }

  // 2. Default Classroom Sandbox
  const businessDate = process.env.DEFAULT_BUSINESS_DATE ?? "2026-11-26";
  const ksvLimit = BigInt(process.env.KSV_L2_APPROVAL_LIMIT_VND ?? "500000000");

  const classroom = await prisma.classroom.upsert({
    where: { code: "TDT-2026-K26" },
    update: {
      branchName: "CHI NHANH TAN BINH",
      ksvApprovalLimitMinor: ksvLimit,
    },
    create: {
      code: "TDT-2026-K26",
      name: "Thực hành Nghiệp vụ Ngân hàng Thương mại — Lớp K26",
      branchCode: "VN0010001",
      branchName: "CHI NHANH TAN BINH",
      businessDate,
      ksvApprovalLimitMinor: ksvLimit,
      mode: "training",
    },
  });

  // 3. 4 Demo Users across 3 Banking Tiers + Admin
  const demoPasswordHash = hashPassword("123456");
  const usersData = [
    { username: "teller1", fullName: "Giao dịch viên (Lớp 1)", role: "TELLER_L1" },
    { username: "ksv1", fullName: "Kiểm soát viên (Lớp 2)", role: "KSV_L2" },
    { username: "giamdoc1", fullName: "Giám đốc Chi nhánh (Lớp 3)", role: "DIRECTOR_L3" },
    { username: "admin1", fullName: "Giảng viên / Quản trị", role: "ADMIN" },
  ];

  const users: Record<string, { id: string; username: string; role: string }> = {};
  for (const u of usersData) {
    const rec = await prisma.user.upsert({
      where: { username: u.username },
      update: { fullName: u.fullName, role: u.role, classroomId: classroom.id },
      create: {
        username: u.username,
        passwordHash: demoPasswordHash,
        fullName: u.fullName,
        role: u.role,
        classroomId: classroom.id,
      },
    });
    users[u.username] = rec;
  }

  // 4. FX Rates
  const fxRates = [
    { currency: "USD", buyRateMinor: 25200n, sellRateMinor: 25550n, midRateMinor: 25400n },
    { currency: "EUR", buyRateMinor: 26900n, sellRateMinor: 27450n, midRateMinor: 27200n },
    { currency: "JPY", buyRateMinor: 165n, sellRateMinor: 171n, midRateMinor: 168n },
  ];
  for (const fx of fxRates) {
    await prisma.fxRate.upsert({
      where: { classroomId_currency: { classroomId: classroom.id, currency: fx.currency } },
      update: { ...fx, effectiveDate: businessDate },
      create: { classroomId: classroom.id, ...fx, effectiveDate: businessDate },
    });
  }

  // 5. Nostro Accounts (4 Correspondent Banks)
  const nostros = [
    { accountNo: "901-USD-CHASUS33", currency: "USD", bicCode: "CHASUS33XXX", accountTitle: "NOSTRO USD - JPMORGAN CHASE NEW YORK", balance: 50_000_000_00n },
    { accountNo: "901-USD-CITIUS33", currency: "USD", bicCode: "CITIUS33XXX", accountTitle: "NOSTRO USD - CITIBANK N.A. NEW YORK", balance: 35_000_000_00n },
    { accountNo: "901-EUR-DEUTDEFF", currency: "EUR", bicCode: "DEUTDEFFXXX", accountTitle: "NOSTRO EUR - DEUTSCHE BANK FRANKFURT", balance: 12_000_000_00n },
    { accountNo: "901-JPY-BOTKJPJT", currency: "JPY", bicCode: "BOTKJPJTXXX", accountTitle: "NOSTRO JPY - MUFG BANK TOKYO", balance: 800_000_000n },
  ];
  for (const n of nostros) {
    await prisma.account.upsert({
      where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: n.accountNo } },
      update: {},
      create: {
        classroomId: classroom.id,
        accountNo: n.accountNo,
        accountType: "NOSTRO",
        categoryCode: "5001",
        productLine: "NOSTRO.CORR",
        currency: n.currency,
        bicCode: n.bicCode,
        accountTitle: n.accountTitle,
        shortTitle: n.bicCode,
        ledgerBalanceMinor: n.balance,
        openDate: "2026-01-01",
        status: "ACTIVE",
      },
    });
  }

  // 6. Demo Customers (Retail + Corporate)
  const retailCust = await prisma.customer.upsert({
    where: { classroomId_cifNo: { classroomId: classroom.id, cifNo: "1000001" } },
    update: {},
    create: {
      classroomId: classroom.id,
      cifNo: "1000001",
      customerType: "RETAIL",
      shortName: "NGUYEN MINH ANH",
      fullName: "Nguyễn Minh Anh",
      englishName: "NGUYEN MINH ANH",
      docType: "CCCD",
      docId: "079098001234",
      issueDate: "2022-05-10",
      issuePlace: "Cục CSQLHC về TTXH",
      dateOfBirth: "1998-08-15",
      nationality: "VN",
      address: "19 Nguyễn Hữu Thọ, Quận 7, TP. Hồ Chí Minh",
      englishAddress: "19 NGUYEN HUU THO, DIST 7, HO CHI MINH CITY, VIETNAM",
      phone: "0909123456",
      email: "minhanh.nguyen@tdtu.edu.vn",
      sector: "200-Individuals",
      industry: "1000-Personal",
      accountOfficer: "AO001",
      status: "ACTIVE",
    },
  });

  const corpCust = await prisma.customer.upsert({
    where: { classroomId_cifNo: { classroomId: classroom.id, cifNo: "2000001" } },
    update: {},
    create: {
      classroomId: classroom.id,
      cifNo: "2000001",
      customerType: "CORPORATE",
      shortName: "MINH PHAT IMEX CO",
      fullName: "Công ty TNHH Xuất Nhập Khẩu Minh Phát",
      englishName: "MINH PHAT IMPORT EXPORT CO., LTD",
      docType: "TAX_ID",
      docId: "0312456789",
      issueDate: "2018-03-20",
      issuePlace: "Sở KH&ĐT TP.HCM",
      nationality: "VN",
      address: "245 Cộng Hòa, Quận Tân Bình, TP. Hồ Chí Minh",
      englishAddress: "245 CONG HOA ST, TAN BINH DIST, HCMC, VIETNAM",
      phone: "02838123456",
      email: "finance@minhphat-imex.vn",
      sector: "300-Private Corporate",
      industry: "5100-Import Export Trading",
      legalRep: "Trần Văn Hùng (Giám đốc)",
      chiefAccountant: "Phạm Thị Lan",
      ubo: "Trần Văn Hùng (65%)",
      accountOfficer: "AO002",
      status: "ACTIVE",
    },
  });

  // 7. Customer Accounts (CASA VND/USD + TF Deposit USD)
  const retailVndAcct = await prisma.account.upsert({
    where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: "101-VND-10000011" } },
    update: {},
    create: {
      classroomId: classroom.id,
      accountNo: "101-VND-10000011",
      customerId: retailCust.id,
      accountType: "CASA",
      categoryCode: "1001",
      productLine: "CURRENT.RETAIL",
      currency: "VND",
      accountTitle: "NGUYEN MINH ANH - CASA VND",
      shortTitle: "NGUYEN MINH ANH",
      ledgerBalanceMinor: 50_000_000n,
      interestRateBps: 20,
      openDate: "2026-01-15",
      status: "ACTIVE",
    },
  });

  await prisma.account.upsert({
    where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: "101-USD-10000012" } },
    update: {},
    create: {
      classroomId: classroom.id,
      accountNo: "101-USD-10000012",
      customerId: retailCust.id,
      accountType: "CASA",
      categoryCode: "1002",
      productLine: "CURRENT.FCY",
      currency: "USD",
      accountTitle: "NGUYEN MINH ANH - CASA USD",
      shortTitle: "NGUYEN MINH ANH USD",
      ledgerBalanceMinor: 10_000_00n, // USD 10,000.00
      openDate: "2026-01-15",
      status: "ACTIVE",
    },
  });

  const corpVndAcct = await prisma.account.upsert({
    where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: "101-VND-20000011" } },
    update: {},
    create: {
      classroomId: classroom.id,
      accountNo: "101-VND-20000011",
      customerId: corpCust.id,
      accountType: "CASA",
      categoryCode: "1001",
      productLine: "CURRENT.CORP",
      currency: "VND",
      accountTitle: "MINH PHAT IMEX CO., LTD - CASA VND",
      shortTitle: "MINH PHAT VND",
      ledgerBalanceMinor: 2_500_000_000n,
      interestRateBps: 20,
      openDate: "2026-01-10",
      status: "ACTIVE",
    },
  });

  await prisma.account.upsert({
    where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: "101-USD-20000012" } },
    update: {},
    create: {
      classroomId: classroom.id,
      accountNo: "101-USD-20000012",
      customerId: corpCust.id,
      accountType: "CASA",
      categoryCode: "1002",
      productLine: "CURRENT.CORP.FCY",
      currency: "USD",
      accountTitle: "MINH PHAT IMEX CO., LTD - CASA USD",
      shortTitle: "MINH PHAT USD",
      ledgerBalanceMinor: 150_000_00n, // USD 150,000.00
      openDate: "2026-01-10",
      status: "ACTIVE",
    },
  });

  await prisma.account.upsert({
    where: { classroomId_accountNo: { classroomId: classroom.id, accountNo: "205-USD-20000013" } },
    update: {},
    create: {
      classroomId: classroom.id,
      accountNo: "205-USD-20000013",
      customerId: corpCust.id,
      accountType: "TF_DEPOSIT",
      categoryCode: "2050",
      productLine: "DEPOSIT.FOR.TF",
      currency: "USD",
      accountTitle: "MINH PHAT IMEX - TK KY QUY TF USD",
      shortTitle: "MINH PHAT TF MARGIN",
      mnemonic: "MP-LC-USD",
      ledgerBalanceMinor: 20_000_00n, // USD 20,000.00
      openDate: "2026-02-01",
      status: "ACTIVE",
    },
  });

  // 7b. Seed 1 Sample Loan Contract + 12 Repayment Schedules (supports EOD-002 Overdue & Loan Group 1->2)
  const sampleLoanRef = generateTxRef("LD", businessDate, 1);
  const existingLoan = await prisma.loanContract.findUnique({
    where: { classroomId_contractRef: { classroomId: classroom.id, contractRef: sampleLoanRef } },
  });
  if (!existingLoan) {
    const principalMinor = 120_000_000n; // VND 120,000,000
    const loan = await prisma.loanContract.create({
      data: {
        classroomId: classroom.id,
        contractRef: sampleLoanRef,
        customerId: corpCust.id,
        workingAccountId: corpVndAcct.id,
        currency: "VND",
        principalMinor,
        outstandingMinor: principalMinor,
        accruedIntMinor: 0n,
        overduePrincipalMinor: 0n,
        penaltyIntMinor: 0n,
        interestRateBps: 1000, // 10.00% / year
        termMonths: 12,
        repaymentMethod: "EQUAL_PRINCIPAL",
        loanGroup: 1,
        openDate: businessDate,
        maturityDate: "2027-11-26",
        status: "ACTIVE",
      },
    });

    const baseDate = new Date(`${businessDate}T00:00:00Z`);
    const monthlyPrincipal = 10_000_000n;
    for (let i = 1; i <= 12; i++) {
      const due = new Date(baseDate.getTime());
      due.setUTCDate(due.getUTCDate() + i * 30);
      const remainingBefore = principalMinor - monthlyPrincipal * BigInt(i - 1);
      const estInterest = (remainingBefore * 1000n * 30n) / (10000n * 365n);
      await prisma.repaymentSchedule.create({
        data: {
          loanContractId: loan.id,
          installmentNo: i,
          dueDate: due.toISOString().slice(0, 10),
          principalDueMinor: monthlyPrincipal,
          interestDueMinor: estInterest,
          status: "UPCOMING",
        },
      });
    }
  }

  // 8. Seed 2 Pending Demo Transactions to demonstrate 3-Tier Queue (L2 limit vs L3 Escalation)
  const existingTxCount = await prisma.transaction.count({ where: { classroomId: classroom.id } });
  if (existingTxCount === 0) {
    // Tx 1: 150M VND (Within KSV L2 approval limit <= 500M)
    const tx1Ref = generateTxRef("TT", businessDate, 1);
    const tx1Amount = 150_000_000n;
    const tx1Entries = buildCashDepositEntries({
      creditAccountId: retailVndAcct.id,
      creditAccountLabel: `${retailVndAcct.accountNo} - ${retailVndAcct.accountTitle}`,
      currency: "VND",
      amountMinor: tx1Amount,
      valueDate: businessDate,
      narrative: "NOP TIEN MAT VAO TK THANH TOAN / NGUYEN MINH ANH",
    });
    const tx1Check = validateGlEntries(tx1Entries);
    if (!tx1Check.valid) throw new Error("Seed tx1 GL invalid");

    const tx1Payload = {
      txType: "TT_DEP",
      creditAccountId: retailVndAcct.id,
      creditAccountNo: retailVndAcct.accountNo,
      currency: "VND",
      amountDisplay: 150000000,
      waiveCharges: false,
      feeDisplay: 0,
      narrative: "NOP TIEN MAT VAO TK THANH TOAN / NGUYEN MINH ANH",
    };

    const tx1 = await prisma.transaction.create({
      data: {
        classroomId: classroom.id,
        txRef: tx1Ref,
        module: "TELLER",
        txType: "TT_DEP",
        currency: "VND",
        amountMinor: tx1Amount,
        amountVndEquivMinor: tx1Amount,
        waiveCharges: false,
        narrative: tx1Payload.narrative,
        valueDate: businessDate,
        status: "PENDING_L2",
        version: 1,
        payloadJson: JSON.stringify(tx1Payload),
        payloadHistoryJson: JSON.stringify([{ version: 1, payload: tx1Payload }]),
        glPreviewJson: JSON.stringify(serializeGlEntries(tx1Entries)),
        escalationReasonsJson: JSON.stringify([]),
        creatorId: users["teller1"].id,
      },
    });

    await prisma.transactionReview.create({
      data: {
        transactionId: tx1.id,
        version: 1,
        action: "SUBMIT",
        reviewerId: users["teller1"].id,
        reviewerRole: "TELLER_L1",
        comment: "Khách hàng nộp tiền mặt tại quầy Tân Bình.",
      },
    });

    // Tx 2: 750M VND (Exceeds KSV L2 limit 500M -> Escalates to Director L3)
    const tx2Ref = generateTxRef("TT", businessDate, 2);
    const tx2Amount = 750_000_000n;
    const tx2Entries = buildCashDepositEntries({
      creditAccountId: corpVndAcct.id,
      creditAccountLabel: `${corpVndAcct.accountNo} - ${corpVndAcct.accountTitle}`,
      currency: "VND",
      amountMinor: tx2Amount,
      valueDate: businessDate,
      narrative: "NOP TIEN MAT BO SUNG VON LUU DONG / CONG TY MINH PHAT",
    });
    const tx2Esc = evaluateEscalation({
      amountVndEquivMinor: tx2Amount,
      ksvLimitVndMinor: ksvLimit,
      waiveCharges: false,
    });
    const tx2Payload = {
      txType: "TT_DEP",
      creditAccountId: corpVndAcct.id,
      creditAccountNo: corpVndAcct.accountNo,
      currency: "VND",
      amountDisplay: 750000000,
      waiveCharges: false,
      feeDisplay: 0,
      narrative: "NOP TIEN MAT BO SUNG VON LUU DONG / CONG TY MINH PHAT",
    };

    const tx2 = await prisma.transaction.create({
      data: {
        classroomId: classroom.id,
        txRef: tx2Ref,
        module: "TELLER",
        txType: "TT_DEP",
        currency: "VND",
        amountMinor: tx2Amount,
        amountVndEquivMinor: tx2Amount,
        waiveCharges: false,
        narrative: tx2Payload.narrative,
        valueDate: businessDate,
        status: "PENDING_L2",
        version: 1,
        payloadJson: JSON.stringify(tx2Payload),
        payloadHistoryJson: JSON.stringify([{ version: 1, payload: tx2Payload }]),
        glPreviewJson: JSON.stringify(serializeGlEntries(tx2Entries)),
        escalationReasonsJson: JSON.stringify(tx2Esc.reasons),
        creatorId: users["teller1"].id,
      },
    });

    await prisma.transactionReview.create({
      data: {
        transactionId: tx2.id,
        version: 1,
        action: "SUBMIT",
        reviewerId: users["teller1"].id,
        reviewerRole: "TELLER_L1",
        comment: "Doanh nghiệp nộp tiền mặt giá trị lớn (vượt hạn mức KSV L2).",
      },
    });

      await prisma.auditLog.create({
      data: {
        classroomId: classroom.id,
        userId: users["admin1"].id,
        actorRole: "ADMIN",
        action: "SANDBOX_SEED",
        entityType: "Classroom",
        entityId: classroom.id,
        summary: "Khởi tạo sandbox lớp TDT-2026-K26 với 22 mã GL, 4 TK Nostro, 2 CIF và 2 giao dịch mẫu.",
      },
    });
  }

  // 9. Seed 4 Canonical HDSD Lab Scenarios (SPEC 06 §4)
  for (const sc of DEFAULT_LAB_SCENARIOS) {
    await prisma.scenario.upsert({
      where: { code: sc.code },
      update: {
        title: sc.title,
        module: sc.module,
        difficulty: sc.difficulty,
        promptVi: sc.promptVi,
        expectedJson: JSON.stringify(sc.expected),
        rubricJson: JSON.stringify(sc.rubric),
      },
      create: {
        classroomId: classroom.id,
        code: sc.code,
        module: sc.module,
        difficulty: sc.difficulty,
        title: sc.title,
        businessDate,
        promptVi: sc.promptVi,
        seedJson: "{}",
        expectedJson: JSON.stringify(sc.expected),
        rubricJson: JSON.stringify(sc.rubric),
      },
    });
  }

  console.log("Seed completed successfully for classroom:", classroom.code);
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
