# Next-Gen Core Banking Trainer

Hệ thống mô phỏng Core Banking thế hệ mới phục vụ đào tạo nghiệp vụ và kỹ năng tác nghiệp ngân hàng thương mại (Phân hệ Giao dịch tại quầy / Tín dụng, Sao kê, Thanh toán Quốc tế & Tài trợ Thương mại, Phân quyền 3 cấp Teller → KSV → Giám đốc Chi nhánh, Instant EOD và Tra soát lỗi thông minh).

---

## Cấu trúc dự án

| Thư mục / File | Mục đích |
|---|---|
| `docs/PRD.md` | Tài liệu tổng kết điểm yếu hệ thống cũ & Đặc tả sản phẩm gốc (Single Source of Truth) |
| `docs/architecture/` | Sơ đồ kiến trúc đa tầng (`CoreBanking_Architecture.drawio`) |
| `docs/references/` | 3 bộ tài liệu HDSD nghiệp vụ chuẩn (`TTR`, `Nhờ thu nhập khẩu`, `Import L/C`) |
| `docs/specs/` | Đặc tả kỹ thuật Markdown trích xuất từ PDF (màn hình, trường dữ liệu, SWIFT, hạch toán) |
| `.agent/rules/` | Bộ quy tắc bắt buộc cho AI coding assistant khi vibe code dự án |
| `src/app/` | Next.js App Router (Pages & API Routes) |
| `src/components/` | Giao diện phân tầng (`ui`, `workstation`, `modules`, `edtech`) |
| `src/engines/` | Các động cơ nghiệp vụ lõi thuần TypeScript (`approval`, `gl`, `eod`, `rules`, `swift`, `grading`) |
| `src/lib/` & `src/types/` | Tiện ích dùng chung (DB, Auth/RBAC, Julian ID, Export PDF/CSV) & Zod schemas |
| `prisma/` | Database schema, migrations và seed dữ liệu ngân hàng mẫu |
| `scenarios/` | Bộ kịch bản bài tập thực hành (JSON), dữ liệu khởi tạo, đáp án chuẩn & rubric chấm điểm |
| `tests/` | Kiểm thử tự động 3 tầng (`unit`, `integration`, `e2e`) và `fixtures` đối chiếu từ PDF |
| `scripts/` | Script tiện ích (trích xuất spec từ PDF, reset/seed sandbox lớp học) |

---

## Lộ trình Vibe Code (6 Phases)

1. **Phase 0 — Setup & Specs:** Trích xuất đặc tả từ 3 file PDF vào `docs/specs/` và khởi tạo khung Next.js + Prisma + Vitest.
2. **Phase 1 — Workstation Shell & 3-Tier Auth:** Dựng giao diện Fastpath (`Ctrl+K`), Multi-tab, phân quyền `Teller L1 → KSV L2 → Giám đốc CN L3` và Hàng đợi duyệt + Smart Diff Tra soát.
3. **Phase 2 — Core Engines + Unit Tests:** Xây dựng và kiểm thử 100% các engine lõi trong `src/engines/`.
4. **Phase 3 — CIF, Teller, Sao kê & Tình trạng trả nợ:** Nghiệp vụ quầy, Sao kê tài khoản (Nội/Ngoại bảng), Hợp đồng vay/Lịch trả nợ và Instant EOD.
5. **Phase 4 — Trade Finance Hub:** Triển khai lần lượt 3 lát cắt dọc: `TTR (MT103)` → `Nhờ thu nhập khẩu (DP/DA)` → `Import L/C (UCP 600)`.
6. **Phase 5 & 6 — EdTech, Chấm điểm & Đóng gói:** Workflow Pipeline, quản lý lớp/kịch bản, lưu trữ bài làm sinh viên, chấm điểm tự động và Docker Compose triển khai phòng lab.

---

## Tài liệu liên quan
- Đặc tả sản phẩm: [docs/PRD.md](./docs/PRD.md)
- Sơ đồ kiến trúc: [docs/architecture/CoreBanking_Architecture.drawio](./docs/architecture/CoreBanking_Architecture.drawio)
- Chỉ mục đặc tả nghiệp vụ: [docs/specs/README.md](./docs/specs/README.md)
- Quy ước kịch bản đào tạo: [scenarios/README.md](./scenarios/README.md)
- Chiến lược kiểm thử: [tests/README.md](./tests/README.md)
