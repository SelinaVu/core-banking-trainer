---
name: version-scribe
description: >-
  Tổng hợp tự động hoặc theo yêu cầu các điểm cải biến chính từ công việc của các agent khác
  (Git commits, thay đổi module trong working tree, báo cáo qa-reports/ và lịch sử hội thoại)
  vào docs/VERSION_LOG.md và docs/PRODUCT_ROADMAP.md, đồng thời kiểm tra ngưỡng /compact.
  Kích hoạt khi cần cập nhật nhật ký phiên bản, đồng bộ Roadmap sản phẩm, hoặc chạy lịch quét định kỳ.
---

# Version Scribe — Ghi chép Phiên bản & Cập nhật Product Roadmap

## Mục tiêu
Biến các thay đổi kỹ thuật rời rạc do nhiều agent thực hiện (code engine, API, UI, sửa lỗi QA) thành **thông tin cấp độ sản phẩm (Product-grade Release Notes & Living Roadmap)** đối chiếu trực tiếp với 6 Phases trong `docs/PRD.md`.

## Quy trình chuẩn 4 bước

### Bước 1: Kiểm tra tín hiệu thay đổi & sức khỏe ngữ cảnh
Chạy CLI kiểm tra nhanh trạng thái từ thư mục gốc dự án:
```bash
node .agent/plugins/version-scribe/scripts/scribe-cli.mjs status
```
Kết quả JSON trả về gồm:
- `contextHealth`: Dung lượng `transcript.jsonl` / `transcript_full.jsonl`, số bước hiện tại và mức cảnh báo (`OK` | `YELLOW` | `RED`).
- `dirty`: `true` nếu từ lần đồng bộ gần nhất có agent khác vừa thay đổi mã nguồn, commit mới hoặc tạo báo cáo `qa-reports/` mới.
- `pendingEvents`: Danh sách các phiên làm việc của agent khác đã được hook `change-tracker` ghi lại (kèm `conversationId`, tóm tắt yêu cầu, vùng kiến trúc tác động và danh sách file).
- `gitHead`, `uncommittedByArea`, `qaReportsSummary`.

> **Quy tắc tiết kiệm tài nguyên (cho lịch chạy nền):** Nếu `dirty === false` và không có commit hay `qa-reports/` nào chưa được ghi nhận trong `docs/VERSION_LOG.md`, **dừng ngay lập tức**, không viết lại file chỉ để đổi timestamp.

### Bước 2: Phân tích & Lọc nhiễu (Signal vs. Noise)
- **Chỉ đưa vào `VERSION_LOG.md` & `PRODUCT_ROADMAP.md` những cải biến có ý nghĩa sản phẩm/nghiệp vụ:**
  1. **Tính năng / Phân hệ mới (`Added`):** Màn hình Workstation mới, nghiệp vụ ngân hàng mới (TTR, Import L/C, Nhờ thu D/P-D/A, FX, Sao kê, EOD...), chuẩn điện SWIFT mới (`MT103/MT400/MT700...`), công cụ EdTech mới.
  2. **Nâng cấp kiến trúc & Kiểm soát rủi ro (`Improved`):** Cơ chế khóa đồng thời, phân quyền Maker-Checker-Director, số học tiền tệ `BigInt`, bất biến hạch toán kép Nội/Ngoại bảng.
  3. **Mốc Chất lượng & Khắc phục lỗi trọng yếu (`QA Gate & Fixed`):** Kết quả 6 tầng từ `qa-reports/<RUN_ID>/report.md` và các nhóm lỗi `CRITICAL`/`HIGH` đã khóa hồi quy.
- **Bỏ qua (không làm bẩn Roadmap):** Đổi tên biến nội bộ, chỉnh khoảng trắng/lint nhỏ lẻ, sửa tạm thời đang dở chưa thành tính năng (nếu chưa xong, gom gọn vào mục `Đang triển khai (WIP)` của Roadmap).

### Bước 3: Cập nhật bộ đôi tài liệu
1. **`docs/VERSION_LOG.md`**:
   - Ghi theo thứ tự **phiên bản mới nhất ở trên cùng** (Reverse Chronological).
   - Nếu các thay đổi mới vẫn đang chưa commit / chưa qua QA Gate mới → cập nhật mục **`[Unreleased / WIP]`** ở đầu file (hoặc nâng mã bản nháp `v0.x.y-wip`).
   - Nếu vừa có commit chốt Phase hoặc vượt qua một đợt `qa-reports/*_verified` PASS → chốt thành một mốc phiên bản chính thức (`v0.x.0`).
2. **`docs/PRODUCT_ROADMAP.md`**:
   - Cập nhật bảng tiến độ tổng thể 6 Phases đối chiếu `docs/PRD.md`.
   - Di chuyển các hạng mục giữa: **Đã hoàn thành & Đạt QA (`Shipped & Verified`)** → **Đang triển khai (`In Progress / WIP`)** → **Ưu tiên kế tiếp (`Next Up`)** → **Đề xuất mở rộng phát sinh (`Discovered Backlog`)**.

### Bước 4: Đánh dấu đồng bộ hoàn tất
Sau khi đã cập nhật 2 file tài liệu, luôn chạy lệnh chốt mốc để xóa cờ `dirty` và lưu lịch sử sự kiện:
```bash
node .agent/plugins/version-scribe/scripts/scribe-cli.mjs mark-synced --version "<mã-phiên-bản-vừa-cập-nhật>"
```
Nếu `contextHealth.level` là `YELLOW` hoặc `RED`, phát cảnh báo rõ ràng kèm bản tóm tắt trạng thái để người dùng chạy `/compact`.
