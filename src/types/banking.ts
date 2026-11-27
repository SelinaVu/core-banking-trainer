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
  txType: z.enum(["TT_DEP", "TT_TRF"]),
  debitAccountId: z.string().optional(),
  creditAccountId: z.string().min(1),
  currency: z.enum(["VND", "USD", "EUR", "JPY"]),
  amountDisplay: z.number().positive(),
  waiveCharges: z.boolean().default(false),
  feeDisplay: z.number().min(0).default(0),
  narrative: z.string().min(3).max(240),
});
export type CreateTellerTxInput = z.infer<typeof CreateTellerTxSchema>;

export const TxActionRequestSchema = z.object({
  action: ApprovalActionEnum,
  comment: z.string().max(500).optional().default(""),
  discrepancies: z.array(FieldDiscrepancySchema).optional().default([]),
  updatedPayload: z
    .object({
      amountDisplay: z.number().positive().optional(),
      waiveCharges: z.boolean().optional(),
      feeDisplay: z.number().min(0).optional(),
      narrative: z.string().min(3).max(240).optional(),
      debitAccountId: z.string().optional(),
      creditAccountId: z.string().optional(),
    })
    .optional(),
});
export type TxActionRequest = z.infer<typeof TxActionRequestSchema>;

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
