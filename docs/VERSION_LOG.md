# NHẬT KÝ PHIÊN BẢN SẢN PHẨM (VERSION LOG) — NEXT-GEN CORE BANKING TRAINER

> **Mục đích tài liệu:** Ghi chép có chọn lọc **những điểm cải biến chính ở góc nhìn sản phẩm, nghiệp vụ ngân hàng và kiến trúc lõi** qua công việc của toàn bộ các agent trong dự án. Tài liệu này đóng vai trò dữ liệu đầu vào trực tiếp cho [PRODUCT_ROADMAP.md](./PRODUCT_ROADMAP.md) và đối chiếu với đặc tả gốc tại [PRD.md](./PRD.md).
>
> **Cơ chế cập nhật:** Tự động thu thập dấu vết thay đổi qua plugin `version-scribe` (`.agent/plugins/version-scribe/`) kết hợp tổng hợp định kỳ.

---

## `v1.0.0` — Hoàn tất Phase 6: Bảo mật Production, Đóng gói PostgreSQL + Docker / Render Cloud

- **Thời điểm phát hành:** `2026-11-30T13:55Z` *(Xác nhận xanh 6/6 tầng tại `qa-reports/2026-11-30_v1_0_0_rc`)*
- **Phạm vi PRD tương ứng:** **Hoàn thành 100% toàn bộ 6 Phases (`PRD §1–§6`) — Bản phát hành chính thức đầu tiên (`GA Release`)**
- **Khắc phục Bảo mật Pre-Release (`Security Fixed`):**
  - **`BUG-023` (`HIGH` — `FIXED`):** Buộc khai báo `SESSION_SECRET` tối thiểu 16 ký tự ở môi trường `NODE_ENV=production` tại `src/lib/auth.ts` (không dùng khóa fallback dev), bổ sung hướng dẫn vào `.env.example` và unit test bảo vệ `tests/unit/auth.test.ts`.
  - **`BUG-024` (`MEDIUM` — `FIXED`):** Vô hiệu hóa CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r` trừ số âm hợp lệ) trong `escapeCsvCell` dùng chung tại `src/lib/export-utils.ts` và `src/app/api/grading/report/route.ts`, kèm unit test xác nhận.
- **Đóng gói Triển khai Cloud & Phòng Lab (`Added`):**
  - **Cơ sở dữ liệu PostgreSQL bền vững (Chế độ A):** Bổ sung `prisma/schema.postgres.prisma` song song với `prisma/schema.prisma` (SQLite cho local dev), đảm bảo giữ trọn lịch sử giao dịch, sổ cái GL, `AuditLog` và bài làm UAT trên Cloud.
  - **Đóng gói Production (`next.config.ts`, `Dockerfile`, `docker-entrypoint.sh`, `docker-compose.yml`, `render.yaml`, `/api/health`):** Bật `output: "standalone"`, multi-stage Alpine Docker build tự động `prisma db push` + idempotent `seed.ts` khi khởi động, sẵn sàng deploy 1-click trên Render Blueprint (kèm PostgreSQL + tự sinh `SESSION_SECRET`) hoặc tự host bằng `docker compose up -d --build`.
  - **Chuẩn hóa tài khoản demo & Tài liệu bàn giao (`prisma/seed.ts`, `README.md`, `.gitignore`):** Bỏ họ tên cá nhân khỏi 4 tài khoản mẫu (chỉ hiển thị chức danh vai trò 3 cấp), loại `qa-reports/` khỏi Git tracking và cập nhật hướng dẫn triển khai + bảng tài khoản test trong `README.md`.
- **Kết quả QA Gate `v1.0.0` (`qa-reports/2026-11-30_v1_0_0_rc`):**
  - ✅ **PASS 6/6 tầng (`0` lỗi mở tích lũy `24/24` FIXED):** `tsc` + `prisma validate` (cả SQLite & PostgreSQL) + `eslint` `0` lỗi • Vitest **`58/58` tests (`13/13` files)** • `next build` (`standalone`) PASS • API Smoke **`58/58` PASS** • Engine Invariants **`25/25` PASS** • Playwright E2E **`10/10` PASS**.

---

## `v0.6.1` — In Phiếu Hạch Toán A4 (3 Cấp Ký), Bản in Điện SWIFT & Xuất CSV Sao kê / Sổ cái

- **Thời điểm ghi nhận tự động:** `2026-11-30T12:39Z` *(Từ phiên làm việc tại hội thoại `d5d11cb1`, chạy xanh 6 tầng tại `qa-reports/2026-11-30_1214`)*
- **Phạm vi PRD tương ứng:** **Hoàn thiện trọn vẹn mục tiêu Báo cáo & In Chứng từ của Phase 3 & Phase 5 (`PRD §2.4`)**
- **Điểm cải biến sản phẩm & UX chính (`Added`):**
  - **In Phiếu Hạch Toán A4 & Bản in Điện SWIFT (`PrintableVoucherModal.tsx`, `ApprovalQueuePanel.tsx`, `globals.css`):**
    - Hỗ trợ xem trước và in chuẩn trang A4 (`@media print`) cho **Phiếu Hạch Toán Kế toán** (tách rõ bút toán Nội bảng & Ngoại bảng, tự động hiển thị watermark trạng thái `REVERSED / DRAFT / PENDING`, kèm khung chữ ký chuẩn 3 cấp: *Giao dịch viên L1 • Kiểm soát viên L2 • Giám đốc Chi nhánh L3*).
    - Hỗ trợ xem bản in chuẩn **Điện SWIFT FIN** và tải trực tiếp nội dung bức điện (`.txt` / `.fin`).
  - **Xuất CSV Chuẩn Số Học Ngân Hàng cho Sao kê & Sổ cái (`export-utils.ts`, `AccountStatementPanel.tsx`, `GlLedgerPanel.tsx`):**
    - Kết xuất file CSV tương thích thẳng Microsoft Excel bằng số học `BigInt` (`minorToPlainDecimal`), bao gồm đầy đủ dòng Số dư đầu kỳ (`OPENING`), từng bút toán Nợ/Có, Số dư lũy kế (`RunningBalance`) và Số dư cuối kỳ.
  - **Thanh Trạng thái Bài tập Thực hành (`Active Scenario Bar` trên `WorkstationShell.tsx` & `GuidedDrawer.tsx`):** Giúp sinh viên luôn thấy đề bài đang kích hoạt khi chuyển qua lại giữa các tab màn hình nghiệp vụ.
- **Quyết định phạm vi sản phẩm đã chốt (`Product Scope Decision`):**
  - **Không xây dựng chức năng in phiếu điểm cá nhân:** Giữ gọn trải nghiệm EdTech — giảng viên quản lý và xuất bảng điểm tổng hợp qua file CSV tại `LAB-HUB`, còn tính năng in ấn chỉ tập trung 100% cho chứng từ ngân hàng thực tế (Phiếu hạch toán & Điện SWIFT).
- **Kết quả Kiểm thử 6 Tầng (`qa-reports/2026-11-30_1214`):**
  - ✅ Toàn bộ 6 tầng đạt `exit: 0`: Unit tests tăng lên **`55/55` (`12/12` files)**, API Smoke **`58/58` PASS**, Playwright E2E tăng lên **`10/10` kịch bản PASS** (bổ sung `E2E-09` Active Scenario Bar và `E2E-10` A4 Accounting Voucher 3-tier signature modal).

---

## `v0.6.0` — Hoàn tất Lớp Đào tạo Thông minh (Phase 5) & Rà soát Tổng thể Trước Release (`2026-11-30_pre_release`)

- **Thời điểm nghiệm thu QA:** `2026-11-30T11:45Z` *(Từ các phiên làm việc tại hội thoại `d5d11cb1` & `87f4dc9e`, xác nhận tại `qa-reports/2026-11-30_pre_release`)*
- **Phạm vi PRD tương ứng:** **Hoàn tất Phase 5 (`EdTech Layer`)** + **Rà soát sẵn sàng Phase 6 (`Pre-Release Audit`)**
- **Điểm cải biến sản phẩm & EdTech chính (`Added`):**
  - **Trung tâm Thực hành & Bảng điểm (`LAB-HUB` — `ScenarioGradingPanel.tsx`, `screen-registry.ts`):** Nâng tổng số phân hệ hoạt động của Workstation lên **13 màn hình hoàn chỉnh**.
  - **Kho Kịch bản Chuẩn HDSD & Bảo mật Đáp án (`default-scenarios.ts`, `/api/scenarios`):**
    - Tích hợp sẵn 4 bộ đề thực chiến xuyên suốt các phân hệ: `SC-TTR-001` (TTR `OTC1` `MT103` phí `OUR`), `SC-COL-001` (Nhờ thu `D/A` `MT410 → MT412 → MT400`), `SC-LC-001` (Phát hành Import L/C `MT700` ký quỹ 20%), và `SC-CR-001` (Mở Sổ tiết kiệm & Thu nợ vay).
    - Tự động che giấu `expectedValue` ở tầng API đối với vai sinh viên `TELLER_L1`, đảm bảo tính minh bạch trong kiểm tra/thi thực hành (`BIZ-29`).
  - **Theo dõi Phiên làm bài & Smart Diff cho KSV (`attempts.ts`, `/api/attempts`, nâng cấp `ApprovalQueuePanel.tsx`):**
    - Tự động liên kết các giao dịch sinh viên khởi tạo vào `StudentAttempt` đang mở, ghi nhận số lần bị `REVERT` trả về sửa.
    - Nâng cấp `ApprovalQueuePanel` hiển thị **Smart Diff đối chiếu trực tiếp dữ liệu sinh viên nhập với Đáp án chuẩn của kịch bản** cho KSV/Giám đốc/Giảng viên mà không làm lộ đáp án sang màn hình L1 (`BIZ-30`).
  - **Động cơ Chấm điểm Tự động 4 Tiêu chí & Error Heatmap (`grading-engine.ts`, `/api/attempts/[id]/grade`, `/api/grading/report`):**
    - Chấm điểm tự động thang `100` theo Rubric 4 trụ cột: **Quy trình (`25%`)** + **Độ chính xác trường nghiệp vụ (`40%`)** + **Tuân thủ quy tắc/hạch toán (`25%`)** + **Kỷ luật thao tác (`10%`**, trừ điểm theo số lần bị KSV `REVERT` và vi phạm `CRITICAL`), kèm xếp hạng điểm chữ (`A+`, `A`, `B`...) (`BIZ-31`).
    - Tổng hợp **Bản đồ nhiệt lỗi sai toàn lớp (`Classroom Error Heatmap`)**, phân quyền chặt cho `L2/L3/ADMIN` và hỗ trợ **xuất Bảng điểm ra file CSV** (`BIZ-32`).
- **Kết quả Kiểm thử & Rà soát Pre-Release (`qa-reports/2026-11-30_pre_release`):**
  - ✅ **Nghiệp vụ & Chức năng (Phase 1–5) đạt PASS 6/6 tầng:** `52/52` Unit tests (`11/11` files, Functions `92%`) • `58/58` API Smoke checks • `25/25` Engine Invariants • `9/9` Playwright E2E trên toàn bộ **13 module**.
  - ⚠️ **Phát hiện cần xử lý ở Phase 6 trước khi Release Production:**
    - `BUG-023` (`HIGH`): Bắt buộc cấu hình `SESSION_SECRET` riêng khi `NODE_ENV === "production"` trong `src/lib/auth.ts` (không dùng fallback dev secret) và khai báo vào `.env.example`.
    - `BUG-024` (`MEDIUM`): Chống CSV Formula Injection (`=`, `+`, `-`, `@`) trong `escapeCsvCell` khi xuất file bảng điểm CSV.
    - Chưa có cấu hình đóng gói `output: "standalone"` (`next.config.ts`), `Dockerfile` và `docker-compose.yml`.

---

## `v0.5.0` — Hoàn tất Ngân hàng Lõi (CIF/Chữ ký mẫu, Rút mặt/CITAD, Tiết kiệm, Tín dụng & Thu nợ 5 Bậc)

- **Thời điểm ghi nhận tự động:** `2026-11-30T11:10Z` *(Từ 6 sự kiện làm việc của agent phát triển & QA tại hội thoại `87f4dc9e`, nghiệm thu tại `qa-reports/2026-11-30_phase5_verified`)*
- **Phạm vi PRD tương ứng:** **Hoàn tất trọn vẹn Phase 3 (`SPEC 01 & SPEC 02 — CIF, CASA, Saving, Loan & Repayment`)** + Củng cố `Instant EOD`
- **Điểm cải biến nghiệp vụ & tính năng chính (`Added`):**
  - **Mở mới Hồ sơ CIF (kèm Chữ ký mẫu điện tử) & Mở Tài khoản (`CIF-ENQ` / `ACC-ENQ` — `CustomerAccountPanel.tsx`):**
    - Mở mới CIF Cá nhân & Doanh nghiệp (lưu thông tin định danh, người đại diện pháp luật, kế toán trưởng, chủ sở hữu hưởng lợi `UBO` và bảng vẽ **Chữ ký mẫu `signatureDataUrl`**).
    - Mở mới tài khoản `CASA` / `TF_DEPOSIT` và quản trị trạng thái `BLOCK / UNBLOCK / CLOSE` ngay trên giao diện.
  - **Nghiệp vụ Quầy mở rộng & Tiền gửi Tiết kiệm có kỳ hạn (`TT-DEP` — `QuickTellerTxPanel.tsx`, `/api/savings/*`, `credit-saving-engine.ts`):**
    - Bổ sung **Rút tiền mặt tại quầy (`TT-WDR`)** có đối chiếu trực quan Chữ ký mẫu khách hàng và **Chuyển khoản liên ngân hàng (`CITAD`)**.
    - **Mở & Tất toán Sổ tiết kiệm (`SAV-OPEN` / `SAV-CLS`):** Hỗ trợ cả 3 phương thức lĩnh lãi (`ARREAR` cuối kỳ, `PERIODIC` định kỳ, `DISCOUNTED` trả lãi trước), tùy chọn tái tục gốc/lãi, tính toán tất toán trước hạn theo lãi không kỳ hạn (`0.20%/năm`) và kết chuyển chính xác giữa lãi dự thu (`GL 4911`) và chi phí lãi (`GL 8010`).
  - **Phân hệ Tín dụng, Nhóm nợ Thông tư 31 & Thu nợ Ưu tiên 5 Bậc (`CR-OPS` — `CreditOperationsPanel.tsx`, `/api/loans/*`):**
    - Nâng tổng số màn hình hoạt động trên Workstation lên **12 phân hệ hoàn chỉnh**.
    - Khởi tạo Hợp đồng vay & Giải ngân (`CR-LOAN`) với 3 phương thức trả nợ (`EQUAL_PRINCIPAL` gốc đều, `ANNUITY` niên kim, `BULLET` gốc cuối kỳ) và tự động sinh Lịch trả nợ (`RepaymentSchedule`).
    - Theo dõi tình trạng trả nợ & phân nhóm nợ `1–5` (`CR-STAT`), đồng thời thực hiện **Thu nợ theo thứ tự ưu tiên 5 bậc (`CR-PAY`)** có kết hợp tất toán ngoại bảng lãi quá hạn/lãi phạt (`9410/9999`).
- **Cải tiến an toàn nghiệp vụ & Khắc phục lỗi QA (`Fixed`):**
  - Chặn đảo bút toán (`REVERSE`) giao dịch mở sổ `SAV_OPEN` sau khi sổ đã tất toán hoặc đã phát sinh lãi dự thu EOD; khôi phục đầy đủ `accruedIntMinor` trong `metaJson` khi đảo giao dịch tất toán `SAV_CLS` (`BUG-021`).
  - Bổ sung cơ chế chống lệch thời điểm (`Stale Accrual Guard`): đối chiếu `expectedAccruedIntMinor` / `expectedPenaltyIntMinor` ngay trong `$transaction` lúc `AUTHORIZE` cho `SAV_CLS` và `CR_PAY`, từ chối phê duyệt nếu Giám đốc vừa chạy `Instant EOD` làm thay đổi số lãi dự thu/lãi phạt kể từ lúc Teller lập lệnh (`BUG-022`).
- **Kết quả QA Gate (`2026-11-30_phase5_verified`):**
  - ✅ **PASS 6/6 tầng:** `48/48` Unit tests (`10/10` files) • `54/54` API Smoke & Auth/Concurrency checks • `25/25` Engine Invariants • `8/8` Playwright E2E trên đủ **12 module** • Tổng lỗi đã khắc phục tích lũy đạt **`22/22` (`0` lỗi mở)**.

---

## `v0.4.0` — Hoàn tất Mảnh ghép Nhờ thu Nhập khẩu (`COL-OPS`), Spot FX (`TF-FX`) & Quản trị Tài khoản

- **Thời điểm ghi nhận tự động:** `2026-11-30T10:36Z` *(Vừa được agent phát triển hoàn thành UI & chạy xanh 6 tầng tại `qa-reports/2026-11-30_1033`)*
- **Phạm vi PRD tương ứng:** **Hoàn tất 100% Phase 4 — Slice 4.2 (`SPEC 04 — Import Collection D/P & D/A + Spot FX`)** + Một phần **Phase 3 (`SPEC 01 §3.2`)**
- **Điểm cải biến nghiệp vụ & tính năng chính (`Added`):**
  - **Màn hình Nhờ thu Nhập khẩu & Mua bán Ngoại tệ (`COL-OPS` — `ImportCollectionPanel.tsx`, `screen-registry.ts`):**
    - Tích hợp trọn vẹn lên Fastpath `Ctrl+K` và Sidebar (nâng tổng số phân hệ hoạt động của Workstation lên **11 màn hình chuyên biệt**).
    - Hỗ trợ đầy đủ chuỗi tác nghiệp: Đăng ký BCT nhờ thu đến `D/P` & `D/A` (`COL-REG` → `MT410`), Chấp nhận hối phiếu `D/A` (`COL-ACC` → `MT412`), Mua bán ngoại tệ giao ngay `TF-FX` (tài khoản trung gian ngoại hối `4711`), Thanh toán nhờ thu (`COL-PAY` → `MT400` / `MT202` / `MT103`), Tu chỉnh/Hủy (`COL-AMD` / `COL-CAN`) và Điện tra soát tự do (`MT499`).
  - **Động cơ & API Nhờ thu Nhập khẩu (`collection-engine.ts`, `mt400-generator.ts`, `/api/trade-finance/collection/*`, `/api/trade-finance/fx`):**
    - Kiểm tra quy tắc đăng ký, ngày đáo hạn/tracer date, phân bổ phí `A / AC / B / BC` + `VAT 10%`, hạch toán ngoại bảng chứng từ nhờ thu và hạch toán mua bán ngoại tệ đa tiền tệ (`computeSpotFx`, `buildSpotFxEntries`).
  - **Quản trị vòng đời tài khoản khách hàng (`PATCH /api/accounts/[id]`, `CustomerAccountPanel.tsx`):** Hỗ trợ Khóa (`BLOCK`), Mở khóa (`UNBLOCK`) và Đóng tài khoản (`CLOSE`) với kiểm tra số dư = `0`, không còn giao dịch treo (`ACCOUNT_NON_ZERO_BALANCE`), bảo vệ tài khoản `NOSTRO` và phân quyền `KSV_L2` / `DIRECTOR_L3`.
  - **Hệ thống Ghi chép Phiên bản & Bảo vệ Ngữ cảnh (`version-scribe` plugin):** Tự động bắt sự kiện thay đổi từ các agent khác (`Stop` hook), quét định kỳ mỗi 30 phút và cảnh báo `/compact` định lượng theo 2 ngưỡng Vàng/Đỏ (`PreInvocation` hook) cho mọi cuộc hội thoại của dự án.
- **Kết quả Kiểm thử 6 Tầng (`qa-reports/2026-11-30_1033`):**
  - ✅ Toàn bộ các bước thực thi kỹ thuật (`typecheck`, `prisma-validate`, `lint`, `unit+coverage`, `next-build`, `engine-invariants`, `api-smoke+business-invariants`, `playwright-e2e`) đều đạt **`exit: 0`**. *(Đang chờ chốt báo cáo QA Verification & tạo Git commit cho mốc `v0.4.0`).*

---

## `v0.3.0` — Phân hệ Tài trợ Thương mại: Chuyển tiền Quốc tế (TTR) & Vòng đời L/C Nhập khẩu

- **Thời điểm nghiệm thu QA:** `2026-11-27T21:39Z` *(Working tree trên nền commit `c05f3c9`, đã vượt 2 vòng QA Gate)*
- **Phạm vi PRD tương ứng:** **Phase 4 — Slice 4.1 (`TTR`) & Slice 4.3 (`Import L/C Full Lifecycle`)**
- **Điểm cải biến nghiệp vụ & UX chính (`Added`):**
  - **Chuyển tiền Quốc tế TTR (`TTR-IN` — `TtrPanel.tsx`, `ttr-engine.ts`, `mt103-generator.ts`):**
    - Hỗ trợ đầy đủ 5 mã nghiệp vụ `OTC1 / OTC2 / OTS1 / OTS2 / OTP1`, tự động sinh điện `MT103` và điện tra soát `MT199` đi kèm hồ sơ gốc.
    - Tính phí tự động theo điều kiện `SHA / OUR / BEN`, điện phí `TTCABLE`, thuế `VAT 10%` và hạch toán thanh toán qua tài khoản đại lý `NOSTRO`.
  - **Quản trị trọn vòng đời L/C Nhập khẩu (`LC-OPS` — `ImportLcLifecyclePanel.tsx`, `/api/trade-finance/lc/lifecycle` & `/provision`):**
    - Ký quỹ bổ sung (`TF-PRV`), Tu chỉnh L/C (`LC_AMD` — phát `MT707`, tự động điều chỉnh cam kết ngoại bảng tăng/giảm), Hủy L/C (`LC_CAN`).
    - Tiếp nhận & Kiểm tra Bộ chứng từ theo chuẩn **UCP 600** (cảnh báo quá hạn xuất trình 21 ngày, giao hàng trễ, vượt trị giá/dung sai) và phát điện thông báo bất hợp lệ `MT734`.
    - Quyết toán L/C trả ngay / trả chậm (`LC_SET_SP` / `LC_SET_MA`), tất toán ký quỹ + trích CASA + ghi có `NOSTRO`, phát điện `MT202` / `MT756` và tự động trừ lùi số dư cam kết ngoại bảng.
- **Cải tiến an toàn nghiệp vụ & kiểm soát rủi ro (`Improved & Fixed`):**
  - Chặn tuyệt đối quyết toán đúp làm âm cam kết ngoại bảng L/C (`outstandingMinor >= drawingAmountMinor`) và kiểm tra số dư khả dụng `NOSTRO` ngay trong transaction phê duyệt (`BUG-013`).
  - Chặn đảo bút toán (`REVERSE`) giao dịch phát hành `LC-ISS` khi L/C đã phát sinh chứng từ/tu chỉnh/quyết toán con; khôi phục nguyên vẹn trạng thái ngày hết hạn & số lần tu chỉnh khi đảo `LC_AMD` (`BUG-017`).
  - Ràng buộc chặt quyền sở hữu `customerId` và đúng loại tài khoản (`CASA` vs `TF_DEPOSIT`, chặn `NOSTRO` ở giao dịch quầy Teller) trên mọi API tạo mới lẫn `RESUBMIT` (`BUG-018`, `BUG-019`).
  - Cho phép phê duyệt tu chỉnh/hủy L/C phi tài chính (`0` biến động tiền, `0` phí) mà không bị chặn giả bởi bộ kiểm tra GL rỗng (`BUG-020`).
- **Kết quả QA Gate (`2026-11-27_phase4_verified` & `2026-11-27_2139`):**
  - ✅ **PASS 6/6 tầng:** `40/40` Unit tests • `40/40` API Smoke & Concurrency checks • `25/25` Engine Invariants • `8/8` Playwright E2E trên toàn bộ 10 màn hình Workstation • Tích lũy **`20/20` lỗi đạt `FIXED` (`0` lỗi mở)**.

---

## `v0.2.0` — Động cơ Lõi (Instant EOD, UCP 600, MT700), Sao kê Nội/Ngoại bảng & Hệ thống QA 6 Tầng

- **Thời điểm nghiệm thu QA:** `2026-11-27T20:34Z` *(QA Gate `2026-11-27_phase12_verified`)*
- **Phạm vi PRD tương ứng:** **Phase 2 (Core Engines)** + Một phần **Phase 3 (`STMT` Sao kê & EOD)** + Khởi tạo **Slice 4.3 (`LC-ISS`)**
- **Điểm cải biến nghiệp vụ & UX chính (`Added`):**
  - **Instant Simulated EOD & Time-Travel Engine (`eod-engine.ts`, `/api/eod/run`, `/api/eod/history`):** Chạy cuối ngày và tua thời gian nhiều ngày trong vài giây cho Giám đốc Chi nhánh (`L3`); tự động tính lãi dự thu tiền gửi/tiền vay, phân loại nhóm nợ `1–5` theo chuẩn NHNN (giữ nguyên tắc không tự nâng ngược nhóm nợ xấu) và hạch toán ngoại bảng `DR 9410 / CR 9999` cho lãi quá hạn/lãi phạt 150%.
  - **Sao kê Tài khoản Nội bảng & Ngoại bảng (`STMT` — `AccountStatementPanel.tsx`):** Đối chiếu chi tiết dòng tiền Nợ/Có, số dư lũy kế, tách bạch sổ Nội bảng và Ngoại bảng, cô lập dữ liệu nghiêm ngặt theo từng tài khoản.
  - **Phát hành L/C Nhập khẩu (`LC-ISS` — `ImportLcPanel.tsx`, `ucp600-engine.ts`, `mt700-generator.ts`):** Soạn thảo và kiểm tra quy tắc UCP 600 trực tiếp, kết xuất điện chuẩn `MT700` / `MT740` kèm Live GL Preview (ký quỹ + cam kết ngoại bảng `9210/9999`).
  - **Trợ lý Hướng dẫn Thực hành (`GuidedDrawer.tsx`) & Bộ UI Banking Kit:** Bổ sung ngăn kéo hướng dẫn EdTech theo ngữ cảnh màn hình cùng bộ component chuẩn hóa (`BankingField`, `KpiCard`, `StatusBadge`, `WorkflowStep`).
  - **Plugin Kiểm thử Tự động 6 Tầng (`qa-tester`):** Đóng gói quy trình kiểm thử độc lập trên DB bản sao `prisma/qa-test.db` (Tĩnh, Unit+Coverage, Build, API Smoke, Banking Invariants, Playwright E2E).
- **Quyết định kiến trúc trọng yếu (`Architecture Decisions`):**
  - Áp dụng **Khóa tuần tự theo lớp học (`withClassroomWriteLock`)** + **Khóa lạc quan (`version`)** + **Cập nhật số dư nguyên tử (`increment`)** để triệt tiêu hoàn toàn lỗi ghi đúp sổ cái khi nhiều KSV duyệt đồng thời (`BUG-002`, `BUG-007`).
  - Chuẩn hóa toàn bộ tính toán tiền tệ sang **`BigInt` minor units** (`toMinorUnits` xử lý chuỗi thập phân half-up), loại bỏ hoàn toàn sai số dấu phẩy động IEEE-754 (`BUG-009`).
  - Kết xuất Block 4 của mọi bức điện SWIFT bằng mảng tuple có thứ tự `Array<[string, string]>` để không bị JavaScript tự đảo thứ tự các tag số như `:20:`, `:50:`, `:59:` (`BUG-010`, `BUG-016`).
  - Khóa cứng chế độ thi (`exam` mode): chặn chuyển vai trái phép qua API và ẩn nút đổi chế độ trên giao diện (`BUG-001`, `BUG-011`).
- **Kết quả QA Gate (`2026-11-27_phase12_verified`):**
  - ✅ **PASS 6/6 tầng:** Khắc phục trọn vẹn `12/12` lỗi (`BUG-001` → `BUG-012`), độ phủ câu lệnh Engine đạt `81.54%` (Functions `91.11%`).

---

## `v0.1.0` — Bộ khung Core Banking Workstation & Phân quyền Phê duyệt 3 Cấp

- **Commit:** `c05f3c9` (`2026-11-27`) — *feat(phase1): Core Banking Workstation, 17-model Prisma schema, GL & 3-Tier Approval engines*
- **Phạm vi PRD tương ứng:** **Phase 1 (Workstation Shell & 3-Tier Hierarchy)** + Nền tảng `GL` & `Approval`
- **Điểm cải biến chính (`Added`):**
  - **Trải nghiệm Máy trạm Ngân hàng (`WorkstationShell`, `FastpathModal`, `WorkstationContext`):** Giao diện SPA đa tab (Multi-tab MDI Workspace), thanh lệnh nhanh **Fastpath `Ctrl+K`**, chuyển đổi ngôn ngữ **Việt – Anh (nhãn T24/SWIFT)** tức thời, hiển thị cố định Chi nhánh, Ngày nghiệp vụ và Vai trò hiện tại.
  - **Mô hình Cơ sở dữ liệu 17 bảng (`prisma/schema.prisma` & `seed.ts`):** Thiết kế đầy đủ từ `Classroom`, `User`, `Customer (CIF)`, `Account (CASA/SAVING/TF_DEPOSIT/LOAN/NOSTRO)`, `Loan`, `TradeFinanceDoc`, `Transaction`, `TransactionReview`, `GLEntry`, `SwiftMessage`, `EodRun` đến `AuditLog` — cô lập hoàn toàn theo từng Lớp học/Ca thực hành.
  - **Chuỗi Phê duyệt 3 Cấp & Tra soát Thông minh (`approval-engine.ts`, `ApprovalQueuePanel.tsx`):**
    - Luồng `Maker (Teller L1)` → `Checker (KSV L2)` → `Branch Director (Giám đốc CN L3)` tự động đẩy vượt cấp (`PENDING_L3`) khi giao dịch vượt hạn mức KSV.
    - Cho phép KSV/Giám đốc gắn ghi chú lỗi theo từng trường dữ liệu (`REVERT` trả về cho sinh viên sửa và `RESUBMIT`) hoặc đảo bút toán (`REVERSE`) có kiểm soát ở cấp L3.
  - **Các phân hệ nền tảng đầu tiên:** Tổng quan chi nhánh (`DASH`), Giao dịch quầy & Live GL Preview (`TT-DEP`), Tra cứu CIF (`CIF-ENQ`), Tra cứu số dư Tài khoản (`ACC-ENQ`), và Sổ cái Tổng hợp cân đối Nợ = Có (`GL-VIEW`).

---

## `v0.0.1` — Khởi tạo Kiến trúc & Bộ Đặc tả Nghiệp vụ Chuẩn (Single Source of Truth)

- **Commits:** `57b04e4`, `041089b`, `e76e707` (`2026-11-26`)
- **Phạm vi PRD tương ứng:** **Phase 0 (Setup & Specs Extraction)**
- **Điểm cải biến chính (`Added`):**
  - Thiết lập tài liệu tổng thể [PRD.md](./PRD.md), sơ đồ kiến trúc 5 tầng ([CoreBanking_Architecture.drawio](./architecture/CoreBanking_Architecture.drawio)) và quy tắc bất biến kế toán ngân hàng (`.agent/rules/core-banking-rules.md`).
  - Giảióc và chuẩn hóa 3 bộ tài liệu HDSD thực tế (`TTR`, `Nhờ thu Nhập khẩu`, `Import L/C`) thành **6 tài liệu đặc tả kỹ thuật – nghiệp vụ chi tiết** trong `docs/specs/` (`01` đến `06`), định nghĩa rõ từng mã màn hình, công thức tính phí/thuế, sơ đồ hạch toán Nội/Ngoại bảng và cấu trúc điện SWIFT.
