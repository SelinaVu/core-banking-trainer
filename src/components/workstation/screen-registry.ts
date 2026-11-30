export type ScreenCode =
  | "DASH"
  | "LAB-HUB"
  | "QUEUE"
  | "LC-ISS"
  | "LC-OPS"
  | "COL-OPS"
  | "TTR-IN"
  | "TT-DEP"
  | "CR-OPS"
  | "CIF-ENQ"
  | "ACC-ENQ"
  | "STMT"
  | "GL-VIEW";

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
  badgeTag?: string;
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
    code: "LAB-HUB",
    groupVi: "Đào tạo & Chấm điểm",
    groupEn: "EdTech & Grading",
    titleVi: "Kịch bản Thực hành & Bảng điểm",
    titleEn: "Lab Scenarios & Auto-Grading",
    descriptionVi: "Nạp kịch bản HDSD, theo dõi tiến độ bài làm, chấm điểm tự động 4 tiêu chí & Error Heatmap lớp học",
    descriptionEn: "Scenario loader, student attempt tracker, 4-criterion auto-grading & classroom error heatmap",
    keywords: ["lab", "scenario", "kich ban", "bai tap", "cham diem", "grading", "gradebook", "bang diem", "heatmap", "edtech"],
    badgeTag: "LAB",
  },
  {
    code: "QUEUE",
    groupVi: "Kiểm soát & Phê duyệt",
    groupEn: "3-Tier Control",
    titleVi: "Hàng đợi Duyệt & Tra soát",
    titleEn: "Approval & Smart Diff Queue",
    descriptionVi: "Duyệt L2/L3, gắn lỗi tra soát từng trường, Revert trả về sửa và Reverse đảo bút toán",
    descriptionEn: "L2/L3 approval queue, field-level discrepancy revert, and L3 reversal",
    keywords: ["queue", "approve", "duyet", "ksv", "giam doc", "revert", "tra soat", "authorize"],
  },
  {
    code: "LC-ISS",
    groupVi: "Tài trợ Thương mại (TF)",
    groupEn: "Trade Finance",
    titleVi: "Phát hành L/C Nhập khẩu",
    titleEn: "Import L/C Issuance (MT700)",
    descriptionVi: "Soạn điện SWIFT MT700 chuẩn UCP 600, ký quỹ & hạch toán Live GL Nội/Ngoại bảng",
    descriptionEn: "Issue Import L/C MT700 under UCP 600 with margin deposit & live on/off-balance GL",
    keywords: ["lc", "import", "mt700", "ucp600", "swift", "trade finance", "ky quy", "tin dung thu"],
    badgeTag: "MT700",
  },
  {
    code: "LC-OPS",
    groupVi: "Tài trợ Thương mại (TF)",
    groupEn: "Trade Finance",
    titleVi: "Vòng đời L/C (BCT & Quyết toán)",
    titleEn: "L/C Lifecycle (Docs / Settle / Amend)",
    descriptionVi: "Ký quỹ bổ sung TF-PRV, Khai báo BCT (MT734), Quyết toán Sight/Acceptance (MT202/756), Tu chỉnh (MT707) & Hủy L/C",
    descriptionEn: "Supplemental provision, UCP 600 doc check (MT734), settlement (MT202/756), amend (MT707) & cancel",
    keywords: ["lc-ops", "lc-amd", "lc-can", "lc-doc", "lc-set", "tf-prv", "mt707", "mt734", "mt202", "mt756", "quyet toan", "bct", "tu chinh"],
    badgeTag: "OPS",
  },
  {
    code: "COL-OPS",
    groupVi: "Tài trợ Thương mại (TF)",
    groupEn: "Trade Finance",
    titleVi: "Nhờ thu Nhập khẩu & FX",
    titleEn: "Import Collection (D/P, D/A) & FX",
    descriptionVi: "Khai báo BCT (MT410), Chấp nhận D/A (MT412), Bán ngoại tệ TF-FX (4711), Thanh toán (MT400/202/103), Tu chỉnh/Hủy & MT499",
    descriptionEn: "Register D/P & D/A (MT410), accept D/A (MT412), Spot FX (4711), pay (MT400/202/103), amend/cancel & MT499",
    keywords: ["col", "col-ops", "col-reg", "col-acc", "col-pay", "col-amd", "col-can", "tf-fx", "nho thu", "collection", "dp", "da", "mt410", "mt412", "mt400", "mt499", "fx"],
    badgeTag: "COL",
  },
  {
    code: "TTR-IN",
    groupVi: "Tài trợ Thương mại (TF)",
    groupEn: "Trade Finance",
    titleVi: "Chuyển tiền Quốc tế (TTR)",
    titleEn: "Overseas Transfer (MT103 / MT199)",
    descriptionVi: "Khởi tạo TTR (OTC1/OTC2/OTS1/OTS2/OTP1), điện MT103 & MT199, phí SHA/OUR/BEN + VAT 10%",
    descriptionEn: "Initiate TTR overseas wire (MT103 / MT199) with SHA/OUR/BEN charges & Nostro posting",
    keywords: ["ttr", "mt103", "mt199", "chuyen tien quoc te", "overseas", "wire", "otc1", "otc2", "otp1", "sha", "our", "ben"],
    badgeTag: "MT103",
  },
  {
    code: "TT-DEP",
    groupVi: "Nghiệp vụ Quầy & Tín dụng",
    groupEn: "Teller & Credit",
    titleVi: "Quầy Tiền mặt & Tiết kiệm",
    titleEn: "Cash, Transfer & Term Saving",
    descriptionVi: "Nộp/Rút mặt (đối chiếu Chữ ký mẫu), Chuyển khoản nội bộ/CITAD, Mở & Tất toán Sổ tiết kiệm (Arrear/Periodic/Discounted)",
    descriptionEn: "Cash deposit/withdrawal with signature check, internal/CITAD transfer, and term saving open/close",
    keywords: ["teller", "nop tien", "rut tien", "deposit", "withdrawal", "transfer", "citad", "saving", "tiet kiem", "sav-open", "sav-cls", "tt", "ft", "sv"],
    badgeTag: "SAV",
  },
  {
    code: "CR-OPS",
    groupVi: "Nghiệp vụ Quầy & Tín dụng",
    groupEn: "Teller & Credit",
    titleVi: "Tín dụng & Tình trạng Trả nợ",
    titleEn: "Loans, Overdue Groups 1-5 & Repay",
    descriptionVi: "Theo dõi tình trạng trả nợ (Nhóm nợ 1–5 Thông tư 31), Lập HĐ vay & lịch trả nợ (CR-LOAN), Thu nợ ưu tiên 5 bậc (CR-PAY)",
    descriptionEn: "Repayment status & Circular 31 loan groups 1-5 (CR-STAT), loan origination (CR-LOAN), and priority repayment (CR-PAY)",
    keywords: ["credit", "loan", "tin dung", "vay", "tra no", "qua han", "nhom no", "cr-stat", "cr-loan", "cr-pay", "ld", "lp"],
    badgeTag: "CR",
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
    titleVi: "Tài khoản & Số dư (CASA/TF)",
    titleEn: "Accounts & Balances",
    descriptionVi: "Tra cứu số dư ghi sổ, phong tỏa, khả dụng cho CASA, Ký quỹ TF và Nostro",
    descriptionEn: "Ledger, blocked, and available balances for CASA, TF Deposit, and Nostro",
    keywords: ["account", "tai khoan", "so du", "casa", "nostro", "ky quy", "tf"],
  },
  {
    code: "STMT",
    groupVi: "Khách hàng & Tài khoản",
    groupEn: "CIF & Accounts",
    titleVi: "Sao kê Nội/Ngoại bảng",
    titleEn: "Account Statement & EOD",
    descriptionVi: "Tra cứu sao kê tách biệt Nội/Ngoại bảng & chạy Instant EOD Time Travel (L3)",
    descriptionEn: "On/Off-balance account statement & Instant EOD Time Travel modal (L3)",
    keywords: ["statement", "sao ke", "eod", "time travel", "noi bang", "ngoai bang", "cob"],
    badgeTag: "EOD",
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
