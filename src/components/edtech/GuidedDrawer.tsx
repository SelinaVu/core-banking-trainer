"use client";

import React, { useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Circle,
  GraduationCap,
  Lightbulb,
  Scale,
  Sparkles,
  X,
} from "lucide-react";
import type { ScreenCode } from "@/components/workstation/screen-registry";
import { useWorkstation } from "@/components/workstation/WorkstationContext";

interface ScreenGuideContent {
  titleVi: string;
  titleEn: string;
  objectiveVi: string;
  objectiveEn: string;
  checklist: Array<{ id: string; vi: string; en: string }>;
  ruleTitle: string;
  rules: Array<{ code: string; desc: string }>;
  glHint: string[];
}

const GUIDE_CONTENT: Record<ScreenCode, ScreenGuideContent> = {
  DASH: {
    titleVi: "Hướng dẫn Trạm Core Banking",
    titleEn: "Workstation Quick Guide",
    objectiveVi:
      "Làm quen kiến trúc đa tab MDI, lệnh tắt Fastpath (Ctrl+K) và luồng phân quyền 3 cấp Teller → KSV → Giám đốc CN.",
    objectiveEn:
      "Master MDI tabs, Fastpath (Ctrl+K), and 3-tier Teller → KSV → Director approval authority.",
    checklist: [
      {
        id: "dash-1",
        vi: "Nhấn Ctrl+K để mở Fastpath và gõ mã LC-ISS hoặc QUEUE",
        en: "Press Ctrl+K and type LC-ISS or QUEUE",
      },
      {
        id: "dash-2",
        vi: "Thử chuyển vai trò ở góc phải (L1 Teller → L2 KSV → L3 Director)",
        en: "Switch roles top-right (L1 Teller → L2 KSV → L3 Director)",
      },
      {
        id: "dash-3",
        vi: "Quan sát dải Role Accent Strip 3px đổi màu ngay dưới Header",
        en: "Observe the 3px Role Accent Strip color below the header",
      },
    ],
    ruleTitle: "Ma trận Thẩm quyền 3 Cấp",
    rules: [
      { code: "L1 TELLER", desc: "Khởi tạo giao dịch, chỉ lưu ở trạng thái PENDING_L2 (chưa ghi GL)." },
      { code: "L2 KSV", desc: "Duyệt giao dịch ≤ 500,000,000 VND; gắn lỗi tra soát & Revert nếu sai." },
      { code: "L3 DIRECTOR", desc: "Bắt buộc duyệt nếu > 500M VND, Miễn phí (Waive) hoặc Đảo bút toán." },
    ],
    glHint: [
      "Mọi bút toán chỉ ghi Sổ cái GL bất biến khi trạng thái đạt AUTHORIZED.",
      "Chuyển sang Exam Mode để ẩn toàn bộ Trợ lý học tập và mô phỏng ca thi thật.",
    ],
  },
  "LAB-HUB": {
    titleVi: "Hướng dẫn Kịch bản & Chấm điểm Tự động",
    titleEn: "Lab Scenarios & Auto-Grading Guide",
    objectiveVi:
      "Nạp kịch bản thực hành chuẩn HDSD, tự động liên kết mọi giao dịch phát sinh vào phiên bài làm, chấm điểm 4 tiêu chí (SPEC 06) và phân tích Error Heatmap toàn lớp.",
    objectiveEn:
      "Load structured banking scenarios, auto-link transactions into student attempts, run 4-criterion grading (SPEC 06), and review classroom error heatmaps.",
    checklist: [
      {
        id: "lab-1",
        vi: "Chọn kịch bản thực hành và nhấn 'Bắt đầu thực hành' để kích hoạt thanh ngữ cảnh bài làm",
        en: "Select a scenario and click 'Start Practice' to activate the attempt bar",
      },
      {
        id: "lab-2",
        vi: "Thực hiện đầy đủ các bước nghiệp vụ và phê duyệt 2/3 cấp tại QUEUE (nếu chế độ Tự học)",
        en: "Complete all workflow steps and L2/L3 approvals in QUEUE",
      },
      {
        id: "lab-3",
        vi: "Bấm 'Nộp bài & Chấm điểm' để xem phiếu điểm chi tiết 4 tiêu chí & lỗi từng trường",
        en: "Click 'Submit & Auto-Grade' to inspect the 4-criterion score breakdown",
      },
    ],
    ruleTitle: "Thang điểm Tự động 100 điểm (SPEC 06 §4.2)",
    rules: [
      { code: "25% Quy trình", desc: "Hoàn tất đủ chuỗi bước nghiệp vụ và đạt trạng thái AUTHORIZED." },
      { code: "40% Chính xác", desc: "Khớp chính xác số tiền, loại hình, mã BIC, phí và các trường SWIFT." },
      { code: "25% Tuân thủ", desc: "Không vi phạm GL kép, biểu phí hay chuẩn UCP 600 / SPEC 04." },
      { code: "10% Kỷ luật", desc: "Khởi điểm 10 điểm, trừ 4 điểm mỗi lần bị KSV trả về (REVERT)." },
    ],
    glHint: [
      "Đáp án chuẩn bị ẩn tuyệt đối với vai trò Teller L1 và chế độ Exam Lock.",
      "Giảng viên/KSV có thể xuất Bảng điểm lớp dạng CSV mở trực tiếp trên Excel.",
    ],
  },
  "LC-ISS": {
    titleVi: "Trợ lý UCP 600 & MT700",
    titleEn: "UCP 600 & MT700 Coach",
    objectiveVi:
      "Thực hành phát hành L/C Nhập khẩu chuẩn SWIFT MT700, kiểm tra logic ngày tháng theo UCP 600 và hiểu cách tách bút toán Nội bảng vs Ngoại bảng.",
    objectiveEn:
      "Practice Import L/C issuance under UCP 600 and verify On-Balance vs Off-Balance GL entries.",
    checklist: [
      {
        id: "lc-1",
        vi: "Kiểm tra :31D: Ngày hết hạn phải ≥ :44C: Ngày giao hàng muộn nhất (+21 ngày trình chứng từ)",
        en: "Ensure :31D: Expiry Date ≥ :44C: Latest Shipment Date (+21d presentation)",
      },
      {
        id: "lc-2",
        vi: "Nhập tỷ lệ ký quỹ (VD: 20%) và quan sát bút toán Nội bảng trích CASA → TK Ký quỹ 4271",
        en: "Set margin ratio (e.g. 20%) and verify On-Balance CASA → 4271 Margin GL",
      },
      {
        id: "lc-3",
        vi: "Kiểm tra bút toán Ngoại bảng 9211 (Cam kết bảo lãnh L/C = 100% trị giá L/C)",
        en: "Verify Off-Balance GL 9211 equals 100% of L/C face value",
      },
    ],
    ruleTitle: "Quy tắc UCP 600 cốt lõi",
    rules: [
      { code: "Điều 14(c)", desc: "Thời hạn xuất trình chứng từ mặc định là 21 ngày lịch sau ngày giao hàng." },
      { code: "Tag :39A:", desc: "Dung sai số tiền (VD: 05/05) làm tăng mức rủi ro tối đa lên 105%." },
      { code: "Tag :40A:", desc: "Theo UCP 600, mọi L/C mặc định là IRREVOCABLE (Không hủy ngang)." },
    ],
    glHint: [
      "NỘI BẢNG (Ký quỹ): Nợ 4211 (CASA USD) / Có 4271 (Ký quỹ L/C USD).",
      "NỘI BẢNG (Phí phát hành > 30 ngày): Nợ 4211 / Có 4881 (Phí chờ phân bổ) + Có 7119 (Điện phí) + Có 4531 (VAT 10%).",
      "NGOẠI BẢNG (Cam kết): Nợ 9211 (OB_LC_COMMIT_DR) / Có 9999 (OB_CONTRA_CR).",
    ],
  },
  "LC-OPS": {
    titleVi: "Vòng đời L/C sau Phát hành",
    titleEn: "L/C Lifecycle Operations Coach",
    objectiveVi:
      "Thực hành trọn vòng đời L/C chuẩn SPEC 05: Ký quỹ bổ sung (TF-PRV), kiểm tra BCT UCP 600 (MT734), Quyết toán Sight/Acceptance (MT202 + MT756) và Tu chỉnh/Hủy (MT707).",
    objectiveEn:
      "Practice supplemental provision, UCP 600 document checking (MT734), settlement (MT202/MT756), and amendments (MT707).",
    checklist: [
      {
        id: "lco-1",
        vi: "Tính ký quỹ bổ sung theo công thức: BCT − (BCT × Prov%)",
        en: "Calculate supplemental provision = Drawing − (Drawing × Prov%)",
      },
      {
        id: "lco-2",
        vi: "Kiểm tra tự động UCP 600 (44C, 31D, 39A, 48 & 5 ngày làm việc Trace Date)",
        en: "Run UCP 600 doc check (44C, 31D, 39A, 48 & 5 banking days Trace Date)",
      },
      {
        id: "lco-3",
        vi: "Đối chiếu MT202 :32A: === MT756 :33A: = Drawing − Phí bên B × 1.1",
        en: "Verify MT202 :32A: === MT756 :33A: = Drawing − Party B Fee × 1.1",
      },
    ],
    ruleTitle: "Chuẩn UCP 600 Điều 14 & Quyết toán",
    rules: [
      { code: "Điều 14(b)", desc: "Ngân hàng phát hành có tối đa 5 ngày làm việc (Trace Date) để kiểm tra BCT." },
      { code: "Fully Utilised", desc: "Chọn NO: xuất ngoại bảng bằng Drawing; Chọn YES: xuất hết toàn bộ dư 9211 còn lại." },
      { code: "MT707 Tăng tiền", desc: "Tu chỉnh tăng trị giá L/C bắt buộc Amort Charges = YES (TK 4881)." },
    ],
    glHint: [
      "Ký quỹ bổ sung: Nợ 4211 (CASA) / Có 4271 (TK Ký quỹ TF).",
      "Quyết toán Nội bảng: Nợ 4271 / Có 1111 (Nostro) + Có 7113 (Phí B) + Có 4531 (VAT 10%).",
      "Quyết toán Ngoại bảng: Nợ 9999 (Đối ứng) / Có 9211 (Xuất cam kết L/C).",
    ],
  },
  "COL-OPS": {
    titleVi: "Nhờ thu Nhập khẩu (D/P & D/A) & Spot FX",
    titleEn: "Import Collection (SPEC 04) & FX Coach",
    objectiveVi:
      "Thực hành trọn vòng đời BCT Nhờ thu nhập khẩu: Khai báo (MT410, ngoại bảng 9221/9999), Chấp nhận D/A (MT412), Mua FX (4711) và Thanh toán (MT202 + MT400 + MT103).",
    objectiveEn:
      "Master Inward Documentary Collection (DP/DA), Spot FX (4711), and MT410/MT412/MT400/MT202.",
    checklist: [
      {
        id: "col-1",
        vi: "Bỏ trống trường 4.1 Drawer Cus No và luôn chọn Amort Charges = NO",
        en: "Leave 4.1 Drawer Cus No blank and keep Amort Charges = NO",
      },
      {
        id: "col-2",
        vi: "Không đổi DP ↔ DA khi Tu chỉnh (COL-AMD) — phải Hủy và Khai báo mới",
        en: "Never switch DP ↔ DA in Amend — Cancel and Register new instead",
      },
      {
        id: "col-3",
        vi: "Đối chiếu MT400 :33A: = MT202 :32A: = Drawing − Phí bên B × 1.10 (gồm VAT)",
        en: "Verify MT400 :33A: = MT202 :32A: = Drawing − Party B Fee × 1.10",
      },
    ],
    ruleTitle: "Chuẩn nghiệp vụ SPEC 04",
    rules: [
      { code: "GL 9221/9999", desc: "Khai báo BCT nhập ngoại bảng DR 9221 / CR 9999; thanh toán hoặc hủy xuất DR 9999 / CR 9221." },
      { code: "TF-FX 4711", desc: "Bán ngoại tệ giao ngay hạch toán cân đối 2 đồng tiền qua vị thế 4711." },
      { code: "EOD D/A", desc: "Tua nhanh EOD đến Maturity Date / Tracer Date sẽ tự sinh cảnh báo trên hệ thống." },
    ],
    glHint: [
      "Ngoại bảng Nhờ thu: Nợ 9221 (OB_COLL_INWARD_DR) / Có 9999 (OB_CONTRA_CR).",
      "Spot FX: Nợ 4211 VND / Có 4711 VND và Nợ 4711 FCY / Có 4211/4271 FCY.",
      "Thanh toán: Nợ 4271/4211 / Có 1111 Nostro + Có 7112 (Phí) + Có 7119 (Điện phí) + Có 4531 (VAT 10%).",
    ],
  },
  "TTR-IN": {
    titleVi: "Chuyển tiền Quốc tế (TTR — MT103)",
    titleEn: "Overseas Transfer (TTR / MT103) Coach",
    objectiveVi:
      "Lập lệnh TTR (OTC1/OTC2/OTS1/OTS2/OTP1), kiểm soát 6 lỗi SWIFT MT103 hay gặp nhất và phân biệt hạch toán SHA/OUR với BEN.",
    objectiveEn:
      "Execute overseas wires (MT103 / MT199) and master SHA/OUR vs BEN charge accounting.",
    checklist: [
      {
        id: "ttr-1",
        vi: "Đảm bảo dấu '/' đứng đầu số tài khoản / IBAN ở trường :59A.1:",
        en: "Prefix beneficiary account / IBAN with '/' in :59A.1:",
      },
      {
        id: "ttr-2",
        vi: "Dùng đúng tiền tố /REC/, /ACC/ hoặc /BNF/ khi nhập trường :72:",
        en: "Use /REC/, /ACC/, or /BNF/ prefix in field :72:",
      },
      {
        id: "ttr-3",
        vi: "Thử chọn 71A = BEN để thấy hệ thống tự khấu trừ phí + VAT vào :32A: và điền :71F:",
        en: "Try 71A = BEN to observe automatic deduction into :32A: and :71F:",
      },
    ],
    ruleTitle: "6 Quy tắc Vàng SPEC 03 (TTR)",
    rules: [
      { code: "OTC vs OTP", desc: "OTC*/OTS* chỉ dùng cho Doanh nghiệp (Corporate); OTP1 chỉ dùng cho Cá nhân (Retail)." },
      { code: "SAME CCY", desc: "Tiền trích nợ bắt buộc trùng tiền Nostro (không bán ngoại tệ trong TTR-IN)." },
      { code: "71A BEN", desc: "Khi BEN: Nợ 4211 (33B) / Có 1111 Nostro (32A = 33B − 71F) + Có 7111/7119/4531." },
    ],
    glHint: [
      "SHA/OUR: Nợ 4211 / Có 1111 Nostro (Gốc) + Bút toán thu phí riêng (7111 + 7119 + 4531).",
      "BEN: Trừ trực tiếp phí + VAT 10% vào số tiền ghi Có Nostro (1111).",
    ],
  },
  QUEUE: {
    titleVi: "Kỹ năng Kiểm soát & Tra soát (L2/L3)",
    titleEn: "Supervisor Smart Diff Guide",
    objectiveVi:
      "So sánh dữ liệu Maker gửi lên với chứng từ gốc, đánh dấu lỗi chính xác từng trường (Field Discrepancy) thay vì từ chối chung chung.",
    objectiveEn:
      "Audit maker inputs field-by-field, attach structured discrepancy codes, and enforce escalation.",
    checklist: [
      {
        id: "q-1",
        vi: "Đọc cảnh báo Escalation nếu giao dịch > 500M VND hoặc có tích Miễn phí",
        en: "Check Escalation Banner if amount > 500M VND or Waive Fee is enabled",
      },
      {
        id: "q-2",
        vi: "Kiểm tra cân đối Σ Nợ = Σ Có trong bảng Live GL Preview trước khi duyệt",
        en: "Confirm Σ Debit = Σ Credit in Live GL Preview before authorizing",
      },
      {
        id: "q-3",
        vi: "Khi phát hiện sai sót: gắn Mã lỗi cụ thể từng trường rồi bấm Revert",
        en: "Attach specific field error codes before clicking Revert",
      },
    ],
    ruleTitle: "Chuẩn kiểm soát 4 mắt",
    rules: [
      { code: "4-EYES", desc: "Người lập lệnh (Maker) không bao giờ được tự phê duyệt lệnh của chính mình." },
      { code: "VERSIONING", desc: "Mỗi lần Revert → Teller sửa nộp lại sẽ tăng Version (v1 → v2) để chấm điểm." },
      { code: "REVERSAL", desc: "Lệnh đã AUTHORIZED không được xóa — chỉ Giám đốc L3 được phép Reverse đảo bút toán." },
    ],
    glHint: [
      "Bút toán đảo (Reverse) sinh thêm cặp định khoản ngược chiều, giữ nguyên dấu vết kiểm toán.",
    ],
  },
  STMT: {
    titleVi: "Sao kê Nội/Ngoại bảng & Instant EOD",
    titleEn: "Statement & Instant EOD Guide",
    objectiveVi:
      "Phân biệt số dư ghi sổ (Ledger), phong tỏa (Blocked) và khả dụng (Available), đồng thời mô phỏng chạy cuối ngày (EOD) để tính lãi dự thu/dự chi.",
    objectiveEn:
      "Distinguish Ledger, Blocked, Available balances and run Instant EOD Time Travel.",
    checklist: [
      {
        id: "st-1",
        vi: "Chuyển qua lại 2 tab Nội bảng (On-Balance) và Ngoại bảng (Off-Balance)",
        en: "Compare On-Balance vs Off-Balance statement tabs",
      },
      {
        id: "st-2",
        vi: "Chuyển sang vai trò Giám đốc L3 để mở hộp thoại Instant EOD Time Travel",
        en: "Switch to L3 Director to open Instant EOD Time Travel modal",
      },
      {
        id: "st-3",
        vi: "Chạy EOD sang ngày T+1 và quan sát Ngày nghiệp vụ trên Header tự động tăng",
        en: "Run EOD to T+1 and watch the Header Business Date advance",
      },
    ],
    ruleTitle: "Nguyên tắc Chạy Cuối Ngày (COB/EOD)",
    rules: [
      { code: "CUT-OFF", desc: "Kiểm tra toàn bộ lệnh PENDING_L2 / PENDING_L3 tồn đọng trước khi khóa sổ." },
      { code: "ACCRUAL", desc: "Hệ thống dự chi lãi CASA theo công thức: Số dư × Lãi suất năm / 365." },
      { code: "GL PROOF", desc: "Bắt buộc thỏa mãn Σ Nợ === Σ Có cho từng loại tiền tệ (VND, USD, EUR)." },
    ],
    glHint: [
      "Dự chi lãi tiền gửi cuối ngày: Nợ 8010 (Chi phí lãi) / Có 4911 (Lãi phải trả).",
    ],
  },
  "TT-DEP": {
    titleVi: "Quầy Tiền mặt, CITAD & Tiết kiệm",
    titleEn: "Teller Cash, CITAD & Saving Guide",
    objectiveVi: "Thực hành nộp/rút tiền mặt kèm đối chiếu Chữ ký mẫu, chuyển khoản CITAD (1211), và mở/tất toán sổ tiết kiệm (Arrear/Periodic/Discounted).",
    objectiveEn: "Practice cash deposit/withdrawal with signature verification, CITAD transfer, and term saving open/pre-closure.",
    checklist: [
      { id: "tt-1", vi: "Đối chiếu Chữ ký mẫu (CIF-SIG) khi rút tiền mặt hoặc chuyển khoản", en: "Verify customer specimen signature on withdrawals" },
      { id: "tt-2", vi: "Mở sổ tiết kiệm ARREAR 3M rồi chạy Instant EOD +30d / +90d kiểm tra dự chi & đáo hạn", en: "Open 3M ARREAR saving and run EOD +30d/+90d" },
      { id: "tt-3", vi: "Thử tất toán trước hạn để xem hoàn nhập lãi dự chi 4911 → 8010", en: "Test pre-closure accrual reversal (4911 → 8010)" },
    ],
    ruleTitle: "Lưu ý giao dịch quầy & Tiết kiệm",
    rules: [
      { code: "1011 / 1211", desc: "Nộp mặt DR 1011 / CR 4211; Rút mặt DR 4211 / CR 1011; CITAD DR 4211 / CR 1211." },
      { code: "4231 / 4911", desc: "Tiết kiệm ghi Có 4231; EOD dự chi DR 8010 / CR 4911; Đáo hạn trả gốc+lãi về CASA." },
    ],
    glHint: [
      "Tất toán trước hạn tính lại theo lãi KKH (0.20%/năm) và tự động hoàn nhập lãi dự chi thừa.",
    ],
  },
  "CR-OPS": {
    titleVi: "Tín dụng, Nhóm nợ 1–5 & Thu nợ",
    titleEn: "Credit, Overdue Groups 1–5 & Repayment",
    objectiveVi: "Lập hợp đồng vay tự sinh lịch trả nợ (Gốc đều/Annuity/Bullet), theo dõi chuyển nhóm nợ Thông tư 31 qua Instant EOD và thu nợ theo 5 bậc ưu tiên.",
    objectiveEn: "Originate loans, monitor Circular 31 loan groups via Instant EOD, and collect repayments in 5-tier priority.",
    checklist: [
      { id: "cr-1", vi: "Xem màn hình CR-STAT trước & sau khi tua Instant EOD quá hạn kỳ #1 > 10 ngày", en: "Inspect CR-STAT before & after EOD overdue > 10 days" },
      { id: "cr-2", vi: "Quan sát Nhóm nợ tự động chuyển từ Nhóm 1 → Nhóm 2 và phát sinh lãi phạt 150% (9410)", en: "Verify Loan Group 1 → 2 downgrade and 150% penalty on GL 9410" },
      { id: "cr-3", vi: "Thực hiện CR-PAY và kiểm tra thứ tự thu: Gốc QH → Lãi phạt → Lãi trong hạn → Gốc trong hạn", en: "Run CR-PAY and verify 5-tier priority waterfall" },
    ],
    ruleTitle: "Chuẩn Thông tư 31/NHNN & Kế toán vay",
    rules: [
      { code: "NHÓM 1–5", desc: "<10d: Nhóm 1 | 10–90d: Nhóm 2 | 91–180d: Nhóm 3 | 181–360d: Nhóm 4 | >360d: Nhóm 5." },
      { code: "GL 2111/2911", desc: "Giải ngân DR 2111 / CR 4211; EOD dự thu DR 2911 / CR 7020 (chỉ Nhóm 1)." },
      { code: "LÃI PHẠT 9410", desc: "Lãi phạt 150% theo dõi ngoại bảng 9410; chỉ ghi nhận thu nhập 7020 khi thực thu bằng tiền." },
    ],
    glHint: [
      "Thu nợ: DR 4211/1011 / CR 2111 (Gốc) + CR 2911 (Lãi dự thu) + CR 7020 (Lãi phạt) + Xuất 9999/9410.",
    ],
  },
  "CIF-ENQ": {
    titleVi: "Tra cứu Hồ sơ Khách hàng (CIF)",
    titleEn: "CIF Enquiry Guide",
    objectiveVi: "Kiểm tra thông tin pháp lý, người đại diện (Legal Rep) và chủ sở hữu hưởng lợi (UBO).",
    objectiveEn: "Review KYC profile, legal representative, and UBO details.",
    checklist: [
      { id: "cif-1", vi: "Đối chiếu CIF Doanh nghiệp trước khi phát hành L/C Nhập khẩu", en: "Verify corporate CIF before L/C issuance" },
    ],
    ruleTitle: "Chuẩn KYC/AML",
    rules: [
      { code: "UBO", desc: "Doanh nghiệp bắt buộc kê khai Chủ sở hữu hưởng lợi theo quy định AML." },
    ],
    glHint: ["CIF là khóa gốc liên kết mọi tài khoản CASA, Ký quỹ TF và hạn mức tín dụng."],
  },
  "ACC-ENQ": {
    titleVi: "Quản lý Tài khoản & Số dư",
    titleEn: "Account Balances Guide",
    objectiveVi: "Hiểu rõ công thức: Số dư khả dụng = Số dư ghi sổ − Số tiền phong tỏa.",
    objectiveEn: "Understand Available = Ledger − Blocked balances across CASA/TF/Nostro.",
    checklist: [
      { id: "acc-1", vi: "Lọc theo loại TF Deposit và Nostro để thấy tài khoản ngân hàng đại lý", en: "Filter TF Deposit and Nostro accounts" },
    ],
    ruleTitle: "Phân loại Tài khoản",
    rules: [
      { code: "CASA", desc: "Tài khoản thanh toán thường xuyên của khách hàng." },
      { code: "NOSTRO", desc: "Tài khoản của TDTU Bank mở tại ngân hàng đại lý nước ngoài (VD: Citibank NY)." },
    ],
    glHint: ["Nostro có số dư bên Nợ (Tài sản) trên sổ sách ngân hàng mình."],
  },
  "GL-VIEW": {
    titleVi: "Sổ cái Kế toán kép (GL)",
    titleEn: "General Ledger Guide",
    objectiveVi: "Kiểm chứng cân đối kế toán kép Σ Nợ === Σ Có cho từng tiền tệ.",
    objectiveEn: "Audit immutable GL entries and multi-currency trial balance.",
    checklist: [
      { id: "gl-1", vi: "Mở bảng Hệ thống 22 mã GL để đối chiếu chuẩn Thông tư 49/NHNN", en: "Open Chart of Accounts (22 GL codes)" },
    ],
    ruleTitle: "Nguyên lý Bất biến",
    rules: [
      { code: "IMMUTABLE", desc: "Bút toán đã vào Sổ cái không thể UPDATE/DELETE — chỉ ghi bổ sung bút toán đảo." },
    ],
    glHint: ["Đầu 1-2: Tài sản • Đầu 4: Nguồn vốn • Đầu 7-8: Thu/Chi • Đầu 9: Ngoại bảng."],
  },
};

export function GuidedDrawer() {
  const {
    learningMode,
    guidedDrawerOpen,
    setGuidedDrawerOpen,
    activeScreenCode,
    t,
  } = useWorkstation();

  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});

  if (learningMode === "exam" || !guidedDrawerOpen) {
    return null;
  }

  const guide = GUIDE_CONTENT[activeScreenCode] ?? GUIDE_CONTENT.DASH;
  const completedCount = guide.checklist.filter((c) => checkedIds[c.id]).length;

  function toggleCheck(id: string) {
    setCheckedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <aside className="no-print flex w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white shadow-sm">
      {/* Drawer Header */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-[#0E326F]/[0.04] px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-[5px] bg-[#15489F] text-white">
            <GraduationCap className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="font-display text-xs font-bold text-[#031634]">
              {t(guide.titleVi, guide.titleEn)}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
              <span className="font-mono font-semibold text-[#15489F]">{activeScreenCode}</span>
              <span>•</span>
              <span>Guided Learning Mode</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setGuidedDrawerOpen(false)}
          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          title={t("Đóng Trợ lý học tập", "Close Guided Assistant")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Drawer Content */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {/* Learning Objective */}
        <div className="rounded-[6px] border border-[#15489F]/20 bg-[#15489F]/[0.04] p-3">
          <div className="mb-1 flex items-center gap-1.5 font-display text-[11px] font-bold text-[#0E326F] uppercase">
            <Sparkles className="h-3.5 w-3.5 text-[#15489F]" />
            {t("Mục tiêu bài thực hành", "Lab Objective")}
          </div>
          <p className="leading-relaxed text-slate-700">
            {t(guide.objectiveVi, guide.objectiveEn)}
          </p>
        </div>

        {/* Interactive Checklist */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-display text-[11px] font-bold tracking-wide text-slate-500 uppercase">
              {t("Checklist thao tác", "Action Checklist")}
            </span>
            <span className="font-mono text-[11px] font-bold text-[#15489F]">
              {completedCount}/{guide.checklist.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {guide.checklist.map((item) => {
              const checked = Boolean(checkedIds[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleCheck(item.id)}
                  className={`flex w-full items-start gap-2 rounded-[5px] border p-2 text-left transition ${
                    checked
                      ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                      : "border-slate-200 bg-white text-slate-700 hover:border-[#15489F]/40"
                  }`}
                >
                  {checked ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" />
                  )}
                  <span className={`leading-snug ${checked ? "line-through opacity-80" : ""}`}>
                    {t(item.vi, item.en)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Rules / UCP 600 Reference */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-display text-[11px] font-bold tracking-wide text-slate-500 uppercase">
            <Scale className="h-3.5 w-3.5 text-[#0E326F]" />
            {guide.ruleTitle}
          </div>
          <div className="space-y-1.5">
            {guide.rules.map((r) => (
              <div
                key={r.code}
                className="rounded-[5px] border border-slate-200 bg-slate-50 p-2.5"
              >
                <span className="font-mono text-[10px] font-bold text-[#0E326F]">{r.code}</span>
                <p className="mt-0.5 leading-snug text-slate-600">{r.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* GL Accounting Hints */}
        <div className="rounded-[6px] border border-amber-200 bg-amber-50/70 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-display text-[11px] font-bold text-amber-900 uppercase">
            <Lightbulb className="h-3.5 w-3.5 text-amber-600" />
            {t("Gợi ý Định khoản & Kế toán", "GL Accounting Hints")}
          </div>
          <ul className="space-y-1.5 text-[11px] leading-snug text-amber-950">
            {guide.glHint.map((line, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <BookOpen className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Footer Notice */}
      <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-[10px] text-slate-500">
        {t(
          "Bật Exam Mode trên thanh Header để ẩn Trợ lý & thi thử chuẩn T24.",
          "Switch to Exam Mode in Header to lock hints for testing.",
        )}
      </div>
    </aside>
  );
}
