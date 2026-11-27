export type ScreenCode = "DASH" | "QUEUE" | "TT-DEP" | "CIF-ENQ" | "ACC-ENQ" | "GL-VIEW";

export interface ScreenDefinition {
  code: ScreenCode;
  groupVi: string;
  groupEn: string;
  titleVi: string;
  titleEn: string;
  descriptionVi: string;
  descriptionEn: string;
  keywords: string[];
  pinned?: boolean;
}

export const SCREEN_REGISTRY: ScreenDefinition[] = [
  {
    code: "DASH",
    groupVi: "Tổng quan",
    groupEn: "Workspace",
    titleVi: "Tổng quan Chi nhánh",
    titleEn: "Branch Overview",
    descriptionVi: "Thống kê vận hành 3 cấp, tỷ giá ngoại tệ và nhật ký hệ thống",
    descriptionEn: "3-tier operational KPIs, FX rates, and audit trail",
    keywords: ["home", "dashboard", "tong quan", "kpi", "branch"],
    pinned: true,
  },
  {
    code: "QUEUE",
    groupVi: "Kiểm soát & Phê duyệt",
    groupEn: "3-Tier Control",
    titleVi: "Hàng đợi Duyệt & Tra soát",
    titleEn: "Approval & Discrepancy Queue",
    descriptionVi: "Duyệt L2/L3, gắn lỗi tra soát từng trường, Revert trả về sửa và Reverse đảo bút toán",
    descriptionEn: "L2/L3 approval queue, field-level discrepancy revert, and L3 reversal",
    keywords: ["queue", "approve", "duyet", "ksv", "giam doc", "revert", "tra soat", "authorize"],
  },
  {
    code: "TT-DEP",
    groupVi: "Nghiệp vụ Quầy (Teller)",
    groupEn: "Teller Operation",
    titleVi: "Nộp tiền & Chuyển khoản",
    titleEn: "Cash Deposit & Internal Transfer",
    descriptionVi: "Khởi tạo giao dịch quầy kèm Live GL Preview và kiểm tra hạn mức tự động",
    descriptionEn: "Teller cash deposit & transfer with live GL preview and auto-escalation",
    keywords: ["teller", "nop tien", "deposit", "transfer", "chuyen khoan", "tt", "ft"],
  },
  {
    code: "CIF-ENQ",
    groupVi: "Khách hàng & Tài khoản",
    groupEn: "CIF & Accounts",
    titleVi: "Tra cứu Khách hàng (CIF)",
    titleEn: "Enquiry Customer (CIF)",
    descriptionVi: "Danh mục CIF Cá nhân & Doanh nghiệp cùng tài khoản liên kết",
    descriptionEn: "Retail & Corporate CIF directory with linked accounts",
    keywords: ["cif", "customer", "khach hang", "retail", "corporate", "enquiry"],
  },
  {
    code: "ACC-ENQ",
    groupVi: "Khách hàng & Tài khoản",
    groupEn: "CIF & Accounts",
    titleVi: "Tài khoản & Số dư (CASA/TF/Nostro)",
    titleEn: "Accounts & Balances",
    descriptionVi: "Tra cứu số dư ghi sổ, phong tỏa, khả dụng cho CASA, Ký quỹ TF và Nostro",
    descriptionEn: "Ledger, blocked, and available balances for CASA, TF Deposit, and Nostro",
    keywords: ["account", "tai khoan", "so du", "casa", "nostro", "ky quy", "tf"],
  },
  {
    code: "GL-VIEW",
    groupVi: "Kế toán Sổ cái (GL)",
    groupEn: "General Ledger",
    titleVi: "Sổ cái Kế toán kép (GL)",
    titleEn: "Double-Entry General Ledger",
    descriptionVi: "Tra cứu bút toán Nội bảng/Ngoại bảng, hệ thống 22 mã GL và kiểm chứng Σ Nợ = Σ Có",
    descriptionEn: "On/Off-balance entries, 22 GL chart of accounts, and real-time balance proof",
    keywords: ["gl", "so cai", "ke toan", "ledger", "debit", "credit", "no", "co", "coa"],
  },
];

export function getScreenDef(code: ScreenCode): ScreenDefinition {
  return SCREEN_REGISTRY.find((s) => s.code === code) ?? SCREEN_REGISTRY[0];
}
