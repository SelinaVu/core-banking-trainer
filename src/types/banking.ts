import { z } from "zod";

export const UserRoleEnum = z.enum(["TELLER_L1", "KSV_L2", "DIRECTOR_L3", "ADMIN"]);
export type UserRole = z.infer<typeof UserRoleEnum>;

export const TxStatusEnum = z.enum([
  "DRAFT",
  "PENDING_L2",
  "PENDING_L3",
  "REVERTED",
  "AUTHORIZED",
  "REVERSED",
]);
export type TxStatus = z.infer<typeof TxStatusEnum>;

export const LedgerTypeEnum = z.enum(["ON_BALANCE", "OFF_BALANCE"]);
export type LedgerType = z.infer<typeof LedgerTypeEnum>;

export const LedgerSideEnum = z.enum(["DEBIT", "CREDIT"]);
export type LedgerSide = z.infer<typeof LedgerSideEnum>;

export const ApprovalActionEnum = z.enum([
  "SUBMIT",
  "RESUBMIT",
  "APPROVE",
  "REVERT",
  "REVERSE",
]);
export type ApprovalAction = z.infer<typeof ApprovalActionEnum>;

export const FieldDiscrepancySchema = z.object({
  fieldPath: z.string().min(1),
  fieldLabel: z.string().min(1),
  errorCode: z.string().min(1),
  severity: z.enum(["CRITICAL", "WARNING"]).default("CRITICAL"),
  expectedValue: z.string().optional(),
  actualValue: z.string().optional(),
  comment: z.string().min(1),
});
export type FieldDiscrepancy = z.infer<typeof FieldDiscrepancySchema>;

export interface GlEntryInput {
  ledgerType: LedgerType;
  side: LedgerSide;
  glCode: string;
  accountId: string | null;
  accountLabel?: string;
  currency: string;
  amountMinor: bigint;
  valueDate: string;
  narrative: string;
}

export interface SerializedGlEntry {
  ledgerType: LedgerType;
  side: LedgerSide;
  glCode: string;
  accountId: string | null;
  accountLabel?: string;
  currency: string;
  amountMinor: string;
  valueDate: string;
  narrative: string;
}

export function serializeGlEntries(entries: GlEntryInput[]): SerializedGlEntry[] {
  return entries.map((e) => ({
    ...e,
    amountMinor: e.amountMinor.toString(),
  }));
}

export function deserializeGlEntries(entries: SerializedGlEntry[]): GlEntryInput[] {
  return entries.map((e) => ({
    ...e,
    amountMinor: BigInt(e.amountMinor),
  }));
}

export const CreateTellerTxSchema = z.object({
  txType: z.enum(["TT_DEP", "TT_WDR", "TT_TRF", "TT_TRF_CITAD"]),
  debitAccountId: z.string().optional(),
  creditAccountId: z.string().optional(),
  beneficiaryBankName: z.string().max(120).optional().default(""),
  beneficiaryAccountExternal: z.string().max(40).optional().default(""),
  currency: z.enum(["VND", "USD", "EUR", "JPY"]),
  amountDisplay: z.number().positive(),
  waiveCharges: z.boolean().default(false),
  feeDisplay: z.number().min(0).default(0),
  narrative: z.string().min(3).max(240),
});
export type CreateTellerTxInput = z.infer<typeof CreateTellerTxSchema>;

export const LcTypeEnum = z.enum(["ILCP", "ILCD", "ILCA", "ILCM", "ILCS", "ILCU"]);
export type LcType = z.infer<typeof LcTypeEnum>;

export const AvailableByEnum = z.enum([
  "PAYMENT",
  "DEF PAYMENT",
  "ACCEPTANCE",
  "MIXED PYMT",
  "NEGOTIATION",
]);
export type AvailableBy = z.infer<typeof AvailableByEnum>;

export const CreateImportLcSchema = z.object({
  // Tab 1: Main
  lcType: LcTypeEnum.default("ILCP"),
  applicantCustomerId: z.string().min(1),
  applicantName: z.string().min(2).max(160),
  applicantAddress: z.string().min(2).max(240),
  currency: z.enum(["USD", "EUR", "JPY", "VND"]).default("USD"),
  amountDisplay: z.number().positive(),
  tolerancePlusPct: z.number().int().min(0).max(99).default(5),
  toleranceMinusPct: z.number().int().min(0).max(99).default(5),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiryPlace: z.string().min(2).max(80),
  contractNo: z.string().max(80).optional().default(""),
  commodity: z.string().max(100).optional().default("INDUSTRIAL GOODS"),
  beneficiaryName: z.string().min(2).max(160),
  beneficiaryAddress: z.string().max(240).optional().default(""),
  advisingBankBic: z.string().min(8).max(11),
  advisingBankName: z.string().max(120).optional().default(""),
  reimbursingBankOption: z.enum(["A", "B", "D"]).optional().default("A"),
  reimbursingBankBic: z.string().max(11).optional().default(""),
  reimbursingBankName: z.string().max(120).optional().default(""),
  provPercent: z.number().int().min(0).max(100).default(20),
  collectMarginOnIssue: z.boolean().default(true),
  debitCasaAccountId: z.string().optional(),
  tfDepositAccountId: z.string().optional(),

  // Tab 2: MT700
  availableWith: z.string().max(120).optional().default("ANY BANK"),
  availableBy: AvailableByEnum.default("PAYMENT"),
  draftsAt: z.string().max(80).optional().default(""),
  drawee: z.string().max(80).optional().default(""),
  partialShipments: z.enum(["ALLOWED", "NOT ALLOWED"]).default("ALLOWED"),
  transhipment: z.enum(["ALLOWED", "NOT ALLOWED"]).default("ALLOWED"),
  portOfLoading: z.string().max(100).optional().default("ANY PORT IN EXPORTING COUNTRY"),
  portOfDischarge: z.string().min(2).max(100),
  latestShipmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  goodsDescription: z.string().min(5).max(500),
  documentsRequired: z
    .string()
    .max(500)
    .optional()
    .default("+ SIGNED COMMERCIAL INVOICE IN TRIPLICATE\n+ FULL SET 3/3 CLEAN ON BOARD OCEAN B/L\n+ PACKING LIST IN TRIPLICATE"),
  additionalConditions: z.string().max(500).optional().default("ALL DOCUMENTS MUST INDICATE L/C NUMBER."),
  presentationDays: z.number().int().min(1).max(90).default(21),
  confirmationInstructions: z.enum(["WITHOUT", "CONFIRM", "MAY ADD"]).default("WITHOUT"),

  // Tab 3: MT740 (Optional)
  generateMt740: z.boolean().default(false),
  reimbursingChargeBearer: z.enum(["CLM", "OUR"]).default("CLM"),
  mt740SenderToReceiverInfo: z.string().max(240).optional().default(""),

  // Tab 4: Charges
  waiveCharges: z.boolean().default(false),
  amortCharges: z.boolean().default(true),
  chargeAccountId: z.string().optional(),
  openChargeDisplay: z.number().min(0).default(0),
  cableChargeDisplay: z.number().min(0).default(30),
  chargeRemarks: z.string().max(200).optional().default(""),
});
export type CreateImportLcInput = z.infer<typeof CreateImportLcSchema>;

export const TtrTxTypeEnum = z.enum(["OTC1", "OTC2", "OTS1", "OTS2", "OTP1"]);
export type TtrTxTypeSchemaType = z.infer<typeof TtrTxTypeEnum>;

export const TtrChargeBearerEnum = z.enum(["SHA", "OUR", "BEN"]);

export const CreateTtrSchema = z.object({
  txType: TtrTxTypeEnum.default("OTC1"),
  customerId: z.string().min(1),
  orderingCustomerName: z.string().min(2).max(160),
  orderingCustomerAddress: z.string().min(2).max(240),
  countryCode: z.string().length(2).default("US"),
  commodity: z.string().max(120).optional().default("IMPORTED GOODS"),
  otherInfo: z.string().max(240).optional().default(""),
  debitAccountId: z.string().min(1),
  creditNostroAccountId: z.string().min(1),
  currency: z.enum(["USD", "EUR", "JPY", "VND"]).default("USD"),
  amountDisplay: z.number().positive(),
  accountWithBankOption: z.enum(["A", "B", "D"]).default("A"),
  accountWithBankBic: z.string().max(11).optional().default(""),
  accountWithBankName: z.string().max(160).optional().default(""),
  intermediaryBankBic: z.string().max(11).optional().default(""),
  beneficiaryAccount: z.string().min(2).max(60),
  beneficiaryName: z.string().min(2).max(160),
  beneficiaryAddress: z.string().max(240).optional().default(""),
  remittanceInfo: z.string().min(3).max(240),
  chargeBearer: TtrChargeBearerEnum.default("SHA"),
  senderToReceiverInfo: z.string().max(200).optional().default(""),
  waiveCharges: z.boolean().default(false),
  chargeAccountId: z.string().optional(),
  commissionDisplay: z.number().min(0).default(20),
  cableDisplay: z.number().min(0).default(5),
  remarks: z.string().max(240).optional().default(""),
});
export type CreateTtrInput = z.infer<typeof CreateTtrSchema>;

export const CreateMt199Schema = z.object({
  relatedFtRef: z.string().min(3).max(40),
  receiverBic: z.string().min(8).max(11),
  relatedBankRef: z.string().max(40).optional().default("NON-REF"),
  narrative79: z.string().min(5).max(500),
  chargeAccountId: z.string().optional(),
  cableFeeDisplay: z.number().min(0).default(5),
  waiveCharges: z.boolean().default(false),
});
export type CreateMt199Input = z.infer<typeof CreateMt199Schema>;

export const CreateTfProvisionSchema = z.object({
  lcDocId: z.string().min(1),
  debitCasaAccountId: z.string().min(1),
  tfDepositAccountId: z.string().min(1),
  amountDisplay: z.number().positive(),
  narrative: z.string().min(3).max(240),
});
export type CreateTfProvisionInput = z.infer<typeof CreateTfProvisionSchema>;

export const LcLifecycleRequestSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("AMEND"),
    lcDocId: z.string().min(1),
    newAmountDisplay: z.number().positive(),
    newExpiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    newLatestShipmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    narrative79: z.string().max(400).optional().default(""),
    waiveCharges: z.boolean().default(false),
    amortCharges: z.boolean().default(true),
    chargeAccountId: z.string().optional(),
    amendFeeDisplay: z.number().min(0).default(50),
    cableFeeDisplay: z.number().min(0).default(20),
  }),
  z.object({
    operation: z.literal("CANCEL"),
    lcDocId: z.string().min(1),
    cancelRemark: z.string().min(3).max(240),
    waiveCharges: z.boolean().default(false),
    chargeAccountId: z.string().optional(),
    cancelFeeDisplay: z.number().min(0).default(30),
    cableFeeDisplay: z.number().min(0).default(15),
  }),
  z.object({
    operation: z.literal("REGISTER_DOC"),
    lcDocId: z.string().min(1),
    presentorBankBic: z.string().min(8).max(11),
    presentorRef: z.string().min(2).max(40),
    documentAmountDisplay: z.number().positive(),
    shipmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    docsReceivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    disposalOfDocs: z.enum(["HOLD", "RETURN", "PREVINST", "NOTIFY"]).default("HOLD"),
    manualDiscrepancies: z.array(z.string().min(2)).optional().default([]),
    discrepancyFeeDisplay: z.number().min(0).default(50),
    remarks: z.string().max(240).optional().default(""),
  }),
  z.object({
    operation: z.literal("SETTLE"),
    lcDocId: z.string().min(1),
    drawType: z.enum(["SP", "MA"]).default("SP"),
    drawingAmountDisplay: z.number().positive(),
    tfDepositAccountId: z.string().min(1),
    nostroAccountId: z.string().min(1),
    beneficiaryBankBic: z.string().min(8).max(11),
    presentorBankBic: z.string().min(8).max(11),
    presentorRef: z.string().max(40).optional().default("NONREF"),
    fullyUtilised: z.boolean().default(false),
    waiveCharges: z.boolean().default(false),
    partyBFeeDisplay: z.number().min(0).default(50),
    partyAFeeDisplay: z.number().min(0).default(0),
    partyAChargeAccountId: z.string().optional(),
    remarks: z.string().max(240).optional().default(""),
  }),
]);
export type LcLifecycleRequest = z.infer<typeof LcLifecycleRequestSchema>;

export const RunEodRequestSchema = z
  .object({
    jumpDays: z.number().int().min(1).max(3650).optional(),
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    allowWithPending: z.boolean().default(false),
  })
  .refine((d) => d.jumpDays !== undefined || d.targetDate !== undefined, {
    message: "Cần cung cấp jumpDays hoặc targetDate.",
  });
export type RunEodRequest = z.infer<typeof RunEodRequestSchema>;

export const TxActionRequestSchema = z.object({
  action: ApprovalActionEnum,
  comment: z.string().max(500).optional().default(""),
  discrepancies: z.array(FieldDiscrepancySchema).optional().default([]),
  updatedPayload: z
    .object({
      // Teller fields
      amountDisplay: z.number().positive().optional(),
      waiveCharges: z.boolean().optional(),
      feeDisplay: z.number().min(0).optional(),
      narrative: z.string().min(3).max(240).optional(),
      debitAccountId: z.string().optional(),
      creditAccountId: z.string().optional(),
      // Import L/C fields for Teller fix & Resubmit (v2)
      lcType: LcTypeEnum.optional(),
      availableBy: AvailableByEnum.optional(),
      tolerancePlusPct: z.number().int().min(0).max(99).optional(),
      toleranceMinusPct: z.number().int().min(0).max(99).optional(),
      latestShipmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      expiryPlace: z.string().min(2).max(80).optional(),
      beneficiaryName: z.string().min(2).max(160).optional(),
      advisingBankBic: z.string().min(8).max(11).optional(),
      provPercent: z.number().int().min(0).max(100).optional(),
      amortCharges: z.boolean().optional(),
      openChargeDisplay: z.number().min(0).optional(),
      cableChargeDisplay: z.number().min(0).optional(),
      goodsDescription: z.string().min(5).max(500).optional(),
      generateMt740: z.boolean().optional(),
      reimbursingBankBic: z.string().max(11).optional(),
      // TTR fields for Teller fix & Resubmit (v2)
      txType: TtrTxTypeEnum.optional(),
      beneficiaryAccount: z.string().min(2).max(60).optional(),
      accountWithBankBic: z.string().max(11).optional(),
      chargeBearer: TtrChargeBearerEnum.optional(),
      senderToReceiverInfo: z.string().max(200).optional(),
      remittanceInfo: z.string().min(3).max(240).optional(),
      commissionDisplay: z.number().min(0).optional(),
      cableDisplay: z.number().min(0).optional(),
    })
    .optional(),
});
export type TxActionRequest = z.infer<typeof TxActionRequestSchema>;

export const CreateCustomerSchema = z.object({
  customerType: z.enum(["RETAIL", "CORPORATE"]),
  shortName: z.string().max(35).optional().default(""),
  fullName: z.string().min(2).max(160),
  englishName: z.string().max(160).optional().default(""),
  docType: z.enum(["CCCD", "PASSPORT", "TAX_ID"]),
  docId: z.string().min(6).max(30),
  issueDate: z.string().max(10).optional().default(""),
  issuePlace: z.string().max(120).optional().default(""),
  dateOfBirth: z.string().max(10).optional().default(""),
  nationality: z.string().length(2).optional().default("VN"),
  address: z.string().min(4).max(240),
  englishAddress: z.string().max(240).optional().default(""),
  phone: z.string().max(30).optional().default(""),
  email: z.string().max(120).optional().default(""),
  sector: z.string().max(80).optional().default("200-Individuals"),
  industry: z.string().max(80).optional().default("1000-General"),
  legalRep: z.string().max(120).optional().default(""),
  chiefAccountant: z.string().max(120).optional().default(""),
  ubo: z.string().max(120).optional().default(""),
  signatureDataUrl: z.string().max(250_000).optional().default(""),
});
export type CreateCustomerInput = z.infer<typeof CreateCustomerSchema>;

export const CreateAccountSchema = z.object({
  customerId: z.string().min(1),
  accountType: z.enum(["CASA", "TF_DEPOSIT", "SAVING"]),
  currency: z.enum(["VND", "USD", "EUR", "JPY"]),
  accountTitle: z.string().min(2).max(160),
  shortTitle: z.string().max(60).optional().default(""),
  interestRateBps: z.number().int().min(0).max(2500).optional().default(0),
});
export type CreateAccountInput = z.infer<typeof CreateAccountSchema>;

export const UpdateAccountStatusSchema = z.object({
  action: z.enum(["BLOCK_DEBIT", "BLOCK_ALL", "UNBLOCK", "CLOSE"]),
  reason: z.string().max(240).optional().default(""),
});
export type UpdateAccountStatusInput = z.infer<typeof UpdateAccountStatusSchema>;

export const CreateCollectionSchema = z.object({
  collectionType: z.enum(["DP", "DA"]).default("DP"),
  remittingType: z.enum(["A", "B", "C"]).default("A"),
  remittingBankBic: z.string().max(11).optional().default(""),
  remittingBankName: z.string().min(2).max(160),
  remittingBankRef: z.string().min(2).max(40),
  draweeCustomerId: z.string().min(1),
  drawerCustomerNo: z.string().max(40).optional().default(""),
  drawerName: z.string().min(2).max(160),
  drawerAddress: z.string().max(240).optional().default(""),
  currency: z.enum(["USD", "EUR", "JPY", "VND"]).default("USD"),
  amountDisplay: z.number().positive(),
  maturityDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]).optional().default(""),
  tenor: z.string().max(60).optional().default("AT SIGHT"),
  commodity: z.string().min(2).max(120).default("INDUSTRIAL GOODS"),
  invoiceNo: z.string().min(2).max(60),
  draftNo: z.string().max(60).optional().default(""),
  expressNo: z.string().max(60).optional().default(""),
  instructionToCus: z.string().max(240).optional().default(""),
  docsList: z
    .array(
      z.object({
        code: z.string().min(1),
        originals: z.number().int().min(0).max(20).default(3),
        copies: z.number().int().min(0).max(20).default(3),
      }),
    )
    .optional()
    .default([
      { code: "INVOICE", originals: 3, copies: 3 },
      { code: "B/L", originals: 3, copies: 3 },
      { code: "PACKING LIST", originals: 3, copies: 3 },
    ]),
  createMt410: z.boolean().default(true),
  mt410Info72: z.string().max(240).optional().default(""),
  waiveCharges: z.boolean().default(false),
  amortCharges: z.boolean().default(false),
  chargeAccountId: z.string().optional(),
  adviseFeeDisplay: z.number().min(0).default(25),
  cableFeeDisplay: z.number().min(0).default(10),
});
export type CreateCollectionInput = z.infer<typeof CreateCollectionSchema>;

export const CollectionLifecycleRequestSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("AMEND"),
    colDocId: z.string().min(1),
    collectionType: z.enum(["DP", "DA"]).optional(),
    newAmountDisplay: z.number().positive(),
    newMaturityDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]).optional().default(""),
    drawerAddress: z.string().max(240).optional(),
    amendRemark: z.string().max(240).optional().default(""),
    waiveCharges: z.boolean().default(false),
    amortCharges: z.boolean().default(false),
    chargeAccountId: z.string().optional(),
    amendFeeDisplay: z.number().min(0).default(20),
    cableFeeDisplay: z.number().min(0).default(10),
  }),
  z.object({
    operation: z.literal("CANCEL"),
    colDocId: z.string().min(1),
    cancelRemark: z.string().min(3).max(240),
    waiveCharges: z.boolean().default(false),
    amortCharges: z.boolean().default(false),
    chargeAccountId: z.string().optional(),
    cancelFeeDisplay: z.number().min(0).default(25),
    cableFeeDisplay: z.number().min(0).default(10),
  }),
  z.object({
    operation: z.literal("ACCEPT"),
    colDocId: z.string().min(1),
    maturityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    remarks: z.string().max(240).optional().default(""),
    createMt412: z.boolean().default(true),
    mt412Info72: z.string().max(240).optional().default(""),
    waiveCharges: z.boolean().default(false),
    amortCharges: z.boolean().default(false),
    chargeAccountId: z.string().optional(),
    acceptFeeDisplay: z.number().min(0).default(20),
    cableFeeDisplay: z.number().min(0).default(10),
  }),
  z.object({
    operation: z.literal("PAY"),
    colDocId: z.string().min(1),
    drawingAmountDisplay: z.number().positive(),
    debitAccountId: z.string().min(1),
    nostroAccountId: z.string().min(1),
    beneficiaryBankBic: z.string().min(8).max(11),
    accountWithBankBic: z.string().max(11).optional().default(""),
    countryCode: z.string().length(2).optional().default("CN"),
    paymentRemarks: z.string().max(240).optional().default(""),
    createMt400: z.boolean().default(true),
    createMt103: z.boolean().default(false),
    beneficiaryAccount59: z.string().max(60).optional().default(""),
    mt103ChargeBearer: z.enum(["SHA", "OUR", "BEN"]).optional().default("SHA"),
    waiveCharges: z.boolean().default(false),
    amortCharges: z.boolean().default(false),
    partyBPaymentFeeDisplay: z.number().min(0).default(30),
    partyBCableFeeDisplay: z.number().min(0).default(10),
    partyAFeeDisplay: z.number().min(0).default(0),
    partyAChargeAccountId: z.string().optional(),
    info72: z.string().max(200).optional().default(""),
  }),
  z.object({
    operation: z.literal("MESSAGE"),
    colDocId: z.string().min(1),
    mtType: z.enum(["MT499", "MT999"]).default("MT499"),
    receiverBic: z.string().min(8).max(11),
    narrative79: z.string().min(5).max(500),
    waiveCharges: z.boolean().default(false),
    chargeAccountId: z.string().optional(),
    cableFeeDisplay: z.number().min(0).default(10),
  }),
]);
export type CollectionLifecycleRequest = z.infer<typeof CollectionLifecycleRequestSchema>;

export const CreateSpotFxSchema = z.object({
  tfDocId: z.string().optional().default(""),
  tfRef: z.string().max(40).optional().default(""),
  customerId: z.string().min(1),
  buyCurrency: z.literal("VND").default("VND"),
  sellCurrency: z.enum(["USD", "EUR", "JPY"]).default("USD"),
  sellAmountDisplay: z.number().positive(),
  rateVndPerUnit: z.number().positive(),
  debitVndAccountId: z.string().min(1),
  creditFcyAccountId: z.string().min(1),
  narrative: z.string().max(240).optional().default(""),
});
export type CreateSpotFxInput = z.infer<typeof CreateSpotFxSchema>;

export const CreateSavingSchema = z.object({
  customerId: z.string().min(1),
  linkedCasaAccountId: z.string().min(1),
  fundingSource: z.enum(["CASA", "CASH"]).default("CASA"),
  currency: z.enum(["VND", "USD"]).default("VND"),
  principalDisplay: z.number().positive(),
  termMonths: z.number().int().min(1).max(36).default(3),
  annualRatePct: z.number().min(0.1).max(25).default(6.0),
  interestMethod: z.enum(["ARREAR", "PERIODIC", "DISCOUNTED"]).default("ARREAR"),
  rolloverOption: z.enum(["NONE", "PRINCIPAL", "PRINCIPAL_AND_INTEREST"]).default("NONE"),
  narrative: z.string().max(240).optional().default(""),
});
export type CreateSavingInput = z.infer<typeof CreateSavingSchema>;

export const CloseSavingSchema = z.object({
  savingAccountId: z.string().min(1),
  payoutCasaAccountId: z.string().optional(),
  remarks: z.string().max(240).optional().default(""),
});
export type CloseSavingInput = z.infer<typeof CloseSavingSchema>;

export const CreateLoanSchema = z.object({
  customerId: z.string().min(1),
  disbursementCasaAccountId: z.string().min(1),
  currency: z.enum(["VND", "USD"]).default("VND"),
  principalDisplay: z.number().positive(),
  termMonths: z.number().int().min(1).max(120).default(12),
  annualRatePct: z.number().min(0.5).max(35).default(10.0),
  repaymentMethod: z.enum(["EQUAL_PRINCIPAL", "ANNUITY", "BULLET"]).default("EQUAL_PRINCIPAL"),
  purpose: z.string().min(3).max(200).default("BO SUNG VON LUU DONG"),
});
export type CreateLoanInput = z.infer<typeof CreateLoanSchema>;

export const RepayLoanSchema = z.object({
  loanContractId: z.string().min(1),
  fundingSource: z.enum(["CASA", "CASH"]).default("CASA"),
  debitCasaAccountId: z.string().optional(),
  paymentAmountDisplay: z.number().positive(),
  narrative: z.string().max(240).optional().default(""),
});
export type RepayLoanInput = z.infer<typeof RepayLoanSchema>;

export const ROLE_LABELS: Record<UserRole, { vi: string; en: string; short: string; tier: number }> = {
  TELLER_L1: {
    vi: "Giao dịch viên (Lớp 1)",
    en: "Teller / Maker (L1)",
    short: "L1 Teller",
    tier: 1,
  },
  KSV_L2: {
    vi: "Kiểm soát viên (Lớp 2)",
    en: "Supervisor / Checker (L2)",
    short: "L2 KSV",
    tier: 2,
  },
  DIRECTOR_L3: {
    vi: "Giám đốc Chi nhánh (Lớp 3)",
    en: "Branch Director (L3)",
    short: "L3 Director",
    tier: 3,
  },
  ADMIN: {
    vi: "Giảng viên / Quản trị",
    en: "Lecturer / Admin",
    short: "Admin",
    tier: 4,
  },
};
