# BẢN ĐỒ LỘ TRÌNH SẢN PHẨM (LIVING PRODUCT ROADMAP) — NEXT-GEN CORE BANKING TRAINER

> **Vai trò tài liệu:** Bản đồ tổng hợp tiến độ thực tế của sản phẩm đối chiếu với lộ trình 6 Phases trong [PRD.md](./PRD.md), được chắt lọc liên tục từ lịch sử cải biến tại [VERSION_LOG.md](./VERSION_LOG.md) để phục vụ hoạch định tính năng, ưu tiên nguồn lực và bàn giao triển khai.

---

## 1. Bức tranh Tổng quan theo 6 Phases

```mermaid
flowchart LR
  P0["Phase 0: Khởi tạo & Đặc tả\n(100% Hoàn thành)"] --> P1["Phase 1: Workstation & 3-Tier\n(100% Hoàn thành)"]
  P1 --> P2["Phase 2: Core Engines\n(100% Hoàn thành - QA Verified)"]
  P2 --> P3["Phase 3: CIF, TK, Quầy, Tiết kiệm & Tín dụng\n(100% Hoàn thành - QA Verified)"]
  P2 --> P4["Phase 4: Tài trợ Thương mại (TF)\n(100% Hoàn thành - QA Verified)"]
  P3 --> P5["Phase 5: EdTech, Kịch bản & Chấm điểm\n(100% Hoàn thành - LAB-HUB, Rubric & CSV)"]
  P4 --> P5
  P5 --> P6["Phase 6: Bảo mật Prod & Đóng gói Cloud/Docker\n(100% Hoàn thành - Release v1.0.0)"]
```

| Phase | Hạng mục mục tiêu (theo PRD) | Trạng thái thực tế | Phiên bản ghi nhận | Ghi chú trọng tâm |
| :--- | :--- | :---: | :---: | :--- |
| **Phase 0** | Khởi tạo dự án & Trích xuất 6 bộ Spec chuẩn từ HDSD ngân hàng | ✅ **Hoàn thành (100%)** | `v0.0.1` | Đủ 6 file đặc tả `docs/specs/01..06` & sơ đồ kiến trúc 5 tầng. |
| **Phase 1** | Máy trạm Workstation SPA, Fastpath `Ctrl+K`, Multi-tab, Phân quyền 3 cấp & Hàng đợi duyệt | ✅ **Hoàn thành (100%)** | `v0.1.0` → `v0.2.0` | Đã qua QA Gate 6 tầng, khóa chặt chế độ `training` vs `exam`. |
| **Phase 2** | Động cơ lõi: `GL Double-Entry`, `3-Tier Escalation`, `Instant EOD`, `Fee/FX`, `SWIFT Generator` | ✅ **Hoàn thành (100%)** | `v0.2.0` → `v0.5.0` | Số học `BigInt` chính xác tuyệt đối, khóa đồng thời theo lớp học, đủ bộ sinh điện `MT103/199/202/400/410/412/499/700/707/734/740/756` & tính lãi ACT/365. |
| **Phase 3** | Mở CIF/TK, Giao dịch Quầy/CITAD, Tiết kiệm, Sao kê Nội/Ngoại bảng, Tín dụng & In/Xuất chứng từ | ✅ **Hoàn thành (100%)** | `v0.1.0` → `v0.6.1` | Đủ 100%: Mở CIF (Chữ ký mẫu), Mở/Khóa/Đóng TK, Quầy/CITAD, Tiết kiệm, Vay & Thu nợ 5 bậc, Sao kê `STMT`, Xuất CSV Sao kê/GL & In Phiếu hạch toán A4 / Điện SWIFT. |
| **Phase 4** | Tài trợ Thương mại: **4.1 TTR**, **4.2 Nhờ thu NK (D/P & D/A) + FX**, **4.3 Import L/C** | ✅ **Hoàn thành (100%)** | `v0.3.0` → `v0.4.0` | Hoàn chỉnh cả 3 trụ cột **TTR (`TTR-IN`)**, **Nhờ thu NK & FX (`COL-OPS`)**, **Import L/C (`LC-ISS` & `LC-OPS`)**. |
| **Phase 5** | Lớp EdTech: Kho Kịch bản, `Active Scenario Bar`, `Smart Diff` Đáp án, Chấm điểm & Xuất CSV | ✅ **Hoàn thành (100%)** | `v0.2.0` → `v0.6.1` | Đã nghiệm thu `LAB-HUB`, 4 bộ đề HDSD, `grading-engine` 4 tiêu chí, Error Heatmap & xuất CSV *(đã chốt bỏ in phiếu điểm cá nhân)*. |
| **Phase 6** | Bảo mật Production, Đóng gói PostgreSQL + Docker / Render Cloud & Release `v1.0.0` | ✅ **Hoàn thành (100%)** | `v1.0.0` | Đã khắc phục `BUG-023` & `BUG-024`, hoàn thiện `Dockerfile` + `docker-compose.yml` + `render.yaml` + `schema.postgres.prisma` + `/api/health`, đạt `58/58` unit, `58/58` API, `25/25` invariants, `10/10` E2E. |

---

## 2. Chi tiết Lộ trình Sản phẩm theo Trạng thái

### A. Đã bàn giao & Đạt chuẩn QA (`Shipped & Verified`)
1. **Không gian làm việc Core Banking chuyên nghiệp (`DASH`, `Fastpath Ctrl+K`, Multi-tab MDI, Song ngữ Việt–Anh):** Xóa bỏ hoàn toàn trải nghiệm load lại trang rời rạc của hệ thống cũ.
2. **Kiểm soát rủi ro & Phê duyệt 3 tầng (`QUEUE` — Teller L1 → KSV L2 → Giám đốc CN L3):** KSV tra soát lỗi từng trường (`REVERT`), sinh viên sửa & trình lại (`RESUBMIT`), Giám đốc phê duyệt vượt hạn mức (`PENDING_L3`) hoặc đảo bút toán (`REVERSE`).
3. **Hạch toán kép Minh bạch (`GL-VIEW` & Live GL Preview):** Tách bạch Nội bảng & Ngoại bảng, chứng minh cân đối `Σ Nợ = Σ Có` theo từng loại tiền tệ ngay trên màn hình giao dịch.
4. **Instant EOD & Time-Travel (`STMT` / EOD Modal):** Rút ngắn thời gian chạy cuối ngày từ hàng giờ xuống vài giây; tự động tính lãi dự thu, chuyển nhóm nợ NHNN `1–5` và hạch toán ngoại bảng lãi quá hạn (`9410/9999`).
5. **Chuyển tiền Quốc tế TTR (`TTR-IN`):** Hoàn chỉnh chuỗi `OTC1/OTC2/OTS1/OTS2/OTP1` → `MT103/MT199` → phí `SHA/OUR/BEN` + `VAT 10%` → ghi sổ `NOSTRO`.
6. **Tín dụng thư Nhập khẩu (`LC-ISS` & `LC-OPS`):** Trọn vòng đời từ Phát hành (`MT700/740`) → Ký quỹ bổ sung (`TF-PRV`) → Tu chỉnh (`MT707`) → Kiểm tra BCT theo **UCP 600** (`MT734`) → Quyết toán (`MT202/756`) → Đóng/Hủy L/C.

7. **Nhờ thu Nhập khẩu `D/P & D/A` + Mua bán Ngoại tệ (`COL-OPS` & `TF-FX`):** Hoàn thiện `ImportCollectionPanel` (`MT410/412/400/499`, tài khoản ngoại hối `4711`) cùng quản trị Khóa/Mở/Đóng tài khoản (`BLOCK/UNBLOCK/CLOSE`).
8. **Ngân hàng Bán lẻ & Tín dụng Doanh nghiệp (`CIF-ENQ`, `TT-DEP`, `CR-OPS` — `v0.5.0`):** Mở CIF kèm vẽ Chữ ký mẫu điện tử, Rút mặt đối chiếu chữ ký, Chuyển khoản liên ngân hàng `CITAD`, Mở & Tất toán Sổ tiết kiệm 3 hình thức lãi (`ARREAR/PERIODIC/DISCOUNTED`), Lập HĐ vay & Thu nợ ưu tiên 5 bậc theo nhóm nợ `1–5` Thông tư 31 (`2026-11-30_phase5_verified` — `54/54` API checks, `48/48` unit tests, `12` module Workstation).

9. **Lớp Đào tạo Thông minh & Chấm điểm Tự động (`LAB-HUB` — `v0.6.0`):** Kho kịch bản chuẩn HDSD (`SC-TTR-001`, `SC-COL-001`, `SC-LC-001`, `SC-CR-001`), `Active Scenario Bar`, tự động gắn phiên làm bài sinh viên, ẩn đáp án chuẩn với `L1`, hiển thị Smart Diff đáp án cho `KSV`, chấm điểm tự động 4 tiêu chí (`grading-engine.ts`), Error Heatmap toàn lớp và xuất bảng điểm CSV.
10. **In Chứng từ Ngân hàng A4 & Xuất CSV Sao kê / Sổ cái (`v0.6.1`):** Modal in Phiếu Hạch Toán A4 chuẩn 3 chữ ký (`L1/L2/L3`) kèm watermark trạng thái, bản in/tải Điện SWIFT FIN và xuất CSV chuẩn số học `BigInt` cho `STMT` & `GL-VIEW` (`55/55` unit tests, `10/10` E2E PASS tại `2026-11-30_1214`; đã chốt *không làm chức năng in phiếu điểm cá nhân*).
11. **Bảo mật Production & Đóng gói PostgreSQL + Docker / Render Cloud (`v1.0.0`):** Bắt buộc `SESSION_SECRET` trên production (`BUG-023`), vô hiệu hóa CSV Formula Injection (`BUG-024`), đóng gói `output: "standalone"` + `Dockerfile` + `docker-compose.yml` + `render.yaml` + `prisma/schema.postgres.prisma` + `/api/health`, đạt `58/58` unit tests, `58/58` API smoke, `25/25` invariants và `10/10` Playwright E2E (`0` lỗi mở).

---

### B. Trạng thái Phát hành `v1.0.0` (`GA Release — Completed`)
> *Toàn bộ 6 Phases theo đặc tả `docs/PRD.md` đã hoàn thiện 100% và vượt qua 6/6 tầng kiểm thử tự động (`24/24` lỗi đã khắc phục, `0` lỗi mở). Hệ thống sẵn sàng triển khai Cloud 24/7 trên Render (PostgreSQL bền vững) hoặc tự vận hành bằng Docker Compose.*

---

### C. Kế hoạch Mở rộng Hậu `v1.0.0` (`Post-MVP / v1.1+`)

#### Mũi nhọn 1: Công cụ Soạn thảo Đề bài cho Giảng viên (`Scenario Authoring & Classroom Reset`)
- Giao diện trực quan cho phép Giảng viên tự tạo thêm kịch bản thực hành mới (ngoài 4 kịch bản HDSD mặc định) và nút **Reset nhanh số dư lớp học** về trạng thái đầu ca học.

#### Mũi nhọn 2: Chuyển đổi PostgreSQL Đa Phòng Máy (`Multi-Lab Cloud Scale`)
- Cung cấp profile `docker-compose.postgres.yml` chuyển Prisma provider sang PostgreSQL khi nhà trường triển khai tập trung cho nhiều lớp thực hành đồng thời quy mô lớn.
- **Chuyển đổi/Hỗ trợ song song PostgreSQL + Docker Compose:** Đóng gói `Dockerfile` + `docker-compose.yml` (Next.js App + PostgreSQL + auto-migrate/seed) để triển khai 1 lệnh trên máy chủ nội bộ của trường.
- **Bộ Kiểm thử Nghiệm thu Chuẩn HDSD:** Chuẩn hóa bộ test E2E tái hiện chính xác 100% số liệu bài tập mẫu của Khoa.

---

## 3. Ý tưởng Mở rộng & Hạng mục Kỹ thuật Phát sinh (`Discovered Backlog & Tech Debt`)

Các điểm được phát hiện thực tế qua quá trình làm việc của các agent code & QA:

1. **Quản lý phiên bản Git theo từng Slice (Vận hành phát triển):** Hiện tại toàn bộ cải biến từ Phase 2 → Phase 4 đang nằm chung trên working tree sau commit `c05f3c9`. Nên chốt commit theo từng mốc QA Gate (`v0.3.0`, `v0.4.0`) để dễ rollback khi cần.
2. **Nâng cấp phụ thuộc Major có kiểm soát (Tech Debt từ tầng 1 QA):** Các cảnh báo `npm audit` còn lại nằm ở nhóm nâng cấp major có breaking changes (`next@16.4`, `prisma@7`, `zod@4.6`) — giữ ổn định trong giai đoạn xây tính năng Phase 3–5, lên lịch kiểm thử nâng cấp riêng ở Phase 6.
3. **Mở rộng Bảo lãnh Ngân hàng (`MT760` — Post-MVP / Phase 7 tiềm năng):** Kiến trúc `TradeFinanceDoc` + bộ sinh điện tuple-ordered hiện tại đã sẵn sàng để mở rộng sang Bảo lãnh thực hiện hợp đồng / Bảo lãnh dự thầu nếu Khoa bổ sung học phần.
