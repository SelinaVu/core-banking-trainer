# Đặc tả Nghiệp vụ Chi tiết (`docs/specs/`)

Thư mục này lưu các bản đặc tả Markdown gọn, có cấu trúc được trích xuất từ 3 bộ tài liệu PDF gốc trong `docs/references/` và `docs/PRD.md`. Mục đích là cung cấp ngữ cảnh chuẩn xác, dễ đọc cho quá trình Vibe Coding và sinh test case tự động.

## Danh mục đặc tả dự kiến

| File | Phạm vi | Nguồn tham chiếu | Trạng thái |
|---|---|---|---|
| [01-cif-accounts-statement.md](./01-cif-accounts-statement.md) | CIF Cá nhân/DN, Chữ ký mẫu, Tài khoản CASA/Tiết kiệm/Ký quỹ TF/Nostro, Sao kê | `docs/PRD.md` + Khảo sát Viet Victory | Hoàn thành |
| [02-teller-credit-eod.md](./02-teller-credit-eod.md) | Giao dịch quầy, Hợp đồng vay, Tình trạng trả nợ (Nhóm nợ 1–5), Instant EOD | `docs/PRD.md` + Khảo sát Viet Victory | Hoàn thành |
| [03-ttr-mt103.md](./03-ttr-mt103.md) | Chuyển tiền quốc tế (`OTC1/OTC2/OTS1/OTS2/OTP1`), điện `MT103`/`MT199`, phí `SHA/OUR/BEN` | `docs/references/HDSD_CoreBanking_TTR.pdf` | Hoàn thành |
| [04-import-collection.md](./04-import-collection.md) | Nhờ thu nhập khẩu (`D/P`, `D/A`), điện `MT410`/`MT412`/`MT400`/`MT202`/`MT103`, ngoại bảng | `docs/references/HDSD_CoreBanking_NhoThuNhapKhau.pdf` | Hoàn thành |
| [05-import-lc-ucp600.md](./05-import-lc-ucp600.md) | Phát hành/Tu chỉnh/Hủy/BCT/Quyết toán L/C (`MT700/707/734/740/747/756/202`), UCP 600 | `docs/references/HDSD_CoreBanking_ImportLC.pdf` | Hoàn thành |
| [06-gl-and-3tier-rules.md](./06-gl-and-3tier-rules.md) | Hệ thống tài khoản GL (Nội/Ngoại bảng), phân quyền 3 cấp L1/L2/L3, Smart Diff & Chấm điểm | `docs/PRD.md` + `docs/architecture/` | Hoàn thành |

## Cấu trúc chuẩn cho mỗi file Spec
1. **Mã giao dịch & Màn hình** (tên Việt + tên chuẩn T24, Fastpath code).
2. **Bảng trường dữ liệu** (Tên trường, Kiểu dữ liệu, Bắt buộc, Quy tắc validate, Ánh xạ tag SWIFT nếu có).
3. **Luồng trạng thái & Phân quyền** (Điều kiện trình L2 / Escalation L3 / Revert).
4. **Định khoản kế toán (GL Rules)** (Bút toán Nợ/Có Nội bảng & Ngoại bảng).
5. **Biểu phí, Thuế & Mẫu điện SWIFT**.
6. **Golden Test Cases** (Tình huống mẫu dùng để tạo fixture trong `tests/fixtures/`).
