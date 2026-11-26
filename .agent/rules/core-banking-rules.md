# Core Banking Trainer — Workspace Rules for AI Agents

Bạn đang phát triển dự án **Next-Gen Core Banking Trainer** tại workspace `Core_banking`. Mọi đoạn mã, thiết kế dữ liệu và kiểm thử sinh ra trong dự án này **BẮT BUỘC** tuân thủ các nguyên tắc sau:

## 1. Nguồn chân lý (Single Source of Truth)
- Luôn tham chiếu tài liệu đặc tả gốc tại `docs/PRD.md`, sơ đồ kiến trúc tại `docs/architecture/CoreBanking_Architecture.drawio`, và các đặc tả nghiệp vụ trích xuất tại `docs/specs/` trước khi thiết kế schema hoặc viết logic nghiệp vụ.
- Tài liệu HDSD gốc nằm tại `docs/references/` (`HDSD_CoreBanking_TTR.pdf`, `HDSD_CoreBanking_NhoThuNhapKhau.pdf`, `HDSD_CoreBanking_ImportLC.pdf`).

## 2. Kiến trúc tách lớp nghiêm ngặt (Engine vs. UI)
- **Cấm viết logic nghiệp vụ ngân hàng trong React component hoặc API route handler.**
- Toàn bộ logic nghiệp vụ lõi phải đặt trong `src/engines/` dưới dạng các hàm TypeScript thuần (pure/deterministic, không phụ thuộc UI):
  - `src/engines/approval/`: Máy trạng thái phân quyền 3 tầng (`TELLER_L1 -> KSV_L2 -> DIRECTOR_L3`) và quy tắc vượt hạn mức (Escalation).
  - `src/engines/gl/`: Động cơ hạch toán kế toán kép (Nội bảng `ON_BALANCE` & Ngoại bảng `OFF_BALANCE`).
  - `src/engines/eod/`: Động cơ Instant EOD & Time-Travel (tính lãi tiết kiệm/vay, chuyển nhóm nợ, kiểm tra đáo hạn L/C & D/A).
  - `src/engines/rules/`: Quy tắc UCP 600 / ISBP, kiểm tra dung sai, biểu phí (`SHA/OUR/BEN`, `TTCABLE`, VAT 10%) và quy đổi tỷ giá FX.
  - `src/engines/swift/`: Bộ sinh và kiểm tra cấu trúc điện SWIFT (`MT103`, `MT199`, `MT410`, `MT412`, `MT400`, `MT700`, `MT707`, `MT734`, `MT740`, `MT756`, `MT202`).
  - `src/engines/grading/`: Smart Diff đối chiếu đáp án chuẩn cho KSV tra soát và chấm điểm tự động.

## 3. Các bất biến kế toán & kiểm soát rủi ro (Banking Invariants)
- **Kế toán kép (Double-Entry):** Mọi giao dịch ở trạng thái `AUTHORIZED` phải đảm bảo `Σ Nợ (Debit) === Σ Có (Credit)` theo từng loại tiền tệ (`currency`). Không chấp nhận sai số dấu phẩy động — sử dụng số nguyên theo đơn vị nhỏ nhất (minor units) hoặc thư viện decimal chuẩn xác.
- **Sổ cái bất biến (Immutable Ledger):** Tuyệt đối **không `UPDATE` hoặc `DELETE`** các bút toán GL (`GLEntries`) hoặc giao dịch đã `AUTHORIZED`. Mọi điều chỉnh phải thực hiện qua giao dịch đảo (`REVERSED`) hoặc tu chỉnh (`AMEND`) có lưu vết.
- **Phân quyền 3 cấp (3-Tier Approval):**
  - Giao dịch của `TELLER_L1` luôn đi qua `PENDING_L2` (`UNA`), không tự hạch toán trực tiếp.
  - Giao dịch vượt hạn mức KSV hoặc có ngoại lệ bắt buộc chuyển lên `PENDING_L3` (`ESC`) cho Giám đốc Chi nhánh.
  - Khi `REVERTED` (`REV`), bắt buộc lưu danh sách lỗi theo từng trường (`field_discrepancies`) trong `TransactionReviews` để phục vụ tra soát.
- **Cô lập dữ liệu đào tạo (Sandbox Isolation):** Mọi truy vấn dữ liệu nghiệp vụ và lệnh chạy Instant EOD phải gắn với `classroomId` / `sessionId` để dữ liệu và ngày nghiệp vụ (`business_date`) của các lớp không ảnh hưởng lẫn nhau.

## 4. Quy ước UX & EdTech
- Duy trì trải nghiệm **Core Banking Workstation**: hỗ trợ `Fastpath (Ctrl+K)`, làm việc đa tab (Multi-tab Workspace), mã giao dịch chuẩn T24 (`TT/LD/TF.YYDDD.xxxxx`), hiển thị **Live GL Preview** và chế độ **song ngữ Việt – Anh**.
- **Không menu chết:** Không thêm link hoặc màn hình rỗng chưa triển khai lên sidebar. Mọi nút bấm phải có hành động và phản hồi trạng thái rõ ràng.

## 5. Quy ước Kiểm thử bắt buộc (Testing Policy)
- Mọi thay đổi hoặc tính năng mới trong `src/engines/` **bắt buộc** đi kèm unit test tương ứng trong `tests/unit/` (bao gồm cả happy path, biên giới hạn mức/dung sai và case vi phạm).
- Luôn chạy test suite và kiểm tra typecheck trước khi hoàn tất một lát cắt nghiệp vụ (Vertical Slice).
