# Chiến lược & Cấu trúc Kiểm thử (`tests/`)

Dự án áp dụng mô hình kiểm thử **3 tầng** để đảm bảo tính chính xác tuyệt đối về kế toán ngân hàng, quy tắc UCP 600, luồng phân quyền 3 cấp và độ ổn định khi vibe code.

## Cấu trúc thư mục

| Thư mục | Công cụ | Phạm vi kiểm thử |
|---|---|---|
| `tests/unit/` | **Vitest** | Kiểm thử toàn bộ hàm thuần trong `src/engines/`: `gl`, `approval`, `eod`, `rules`, `swift`, `grading`. Bắt buộc đạt độ phủ cao cho mọi nhánh nghiệp vụ và ngoại lệ. |
| `tests/integration/` | **Vitest + Prisma (Test DB)** | Kiểm thử luồng xuyên suốt API → DB: Teller tạo giao dịch → KSV tra soát/Revert → Teller sửa → KSV duyệt hoặc Escalation lên Giám đốc CN → Ghi sổ GL & lên Sao kê. |
| `tests/e2e/` | **Playwright** | Kiểm thử giao diện toàn trình (Workstation Fastpath, Multi-tab, thực hành đầy đủ các Golden Scenarios trích từ 3 file PDF HDSD, chạy Instant EOD và xuất Sao kê). |
| `tests/fixtures/` | **JSON / TypeScript** | Bộ dữ liệu mẫu bất biến (CIF, Tài khoản, L/C, Bộ chứng từ hợp lệ/bất hợp lệ, Kết quả GL & SWIFT kỳ vọng) dùng chung cho cả 3 tầng test. |

## Nguyên tắc kiểm thử bất biến
1. **GL Invariant Test:** Mọi kịch bản sau khi `AUTHORIZE` phải kiểm chứng `Σ Debit === Σ Credit` và số dư cuối kỳ trên Sao kê khớp tuyệt đối với số dư tài khoản.
2. **Instant EOD Performance Test:** Chạy EOD cho 1 lớp học mẫu (ví dụ 50 tài khoản tiết kiệm + 50 hợp đồng vay + 20 hồ sơ L/C) phải hoàn tất dưới **3 giây**.
3. **Smart Diff Accuracy Test:** Cố tình nhập sai các trường trọng yếu (số tiền, dung sai `39A`, mã phí `71A`, ngày hết hạn `31D`) và kiểm chứng bộ tra soát phát hiện chính xác 100% trường lỗi.
