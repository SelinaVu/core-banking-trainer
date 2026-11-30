# Next-Gen Core Banking Trainer (`v1.0.0`)

Hệ thống mô phỏng Core Banking thế hệ mới phục vụ đào tạo nghiệp vụ và kỹ năng tác nghiệp ngân hàng thương mại: **13 phân hệ máy trạm chuẩn T24**, phân quyền phê duyệt 3 cấp (`Teller L1 → KSV L2 → Giám đốc CN L3`), hạch toán kế toán kép Nội/Ngoại bảng theo chuẩn NHNN, Tài trợ Thương mại (`TTR`, `Nhờ thu D/P & D/A`, `Import L/C UCP 600`), **Instant EOD Time-Travel**, in phiếu hạch toán A4 / điện SWIFT, xuất sao kê Excel CSV và trung tâm thực hành chấm điểm tự động (`LAB-HUB`).

---

## 1. Danh sách Tài khoản Test Mặc định

Tất cả tài khoản được khởi tạo sẵn trong lớp thực hành **`TDT-2026-K26`** (Chi nhánh **`CHI NHANH TAN BINH`**), dùng chung mật khẩu **`123456`**:

| Tài khoản | Mật khẩu | Vai trò | Quyền hạn & Hạn mức |
|---|---|---|---|
| `teller1` | `123456` | `TELLER_L1` — Giao dịch viên (Lớp 1) | Lập lệnh giao dịch (Quầy, CITAD, FX, Tiết kiệm, Tín dụng, TTR, Nhờ thu, L/C), làm bài tập `LAB-HUB`, sửa giao dịch bị trả về (`REVERT`). Hạn mức duyệt: `0`. |
| `ksv1` | `123456` | `KSV_L2` — Kiểm soát viên (Lớp 2) | Duyệt giao dịch **≤ 500.000.000 VND**, xem Smart Diff đáp án (chế độ `training`), gắn lỗi `REVERT`, đẩy vượt cấp `PENDING_L3`, xem Bảng điểm & Heatmap lớp. |
| `giamdoc1` | `123456` | `DIRECTOR_L3` — Giám đốc Chi nhánh (Lớp 3) | Duyệt giao dịch vượt hạn mức (`PENDING_L3`), duyệt miễn phí (`waiveCharges`), đảo bút toán (`REVERSE`), chạy **Instant EOD Time-Travel**. |
| `admin1` | `123456` | `ADMIN` — Giảng viên / Quản trị | Toàn quyền: tạo kịch bản mới trong `LAB-HUB`, chấm điểm tự động, xem Bảng điểm & Error Heatmap, xuất CSV, chạy EOD. |

> **Lưu ý khi nhiều người test cùng lúc:** Ở chế độ `training`, thanh Header góc phải có menu chuyển nhanh vai trò 3 cấp. Nếu muốn kiểm thử chặt phân quyền giữa các thành viên trong nhóm, mỗi người nên đăng nhập đúng 1 tài khoản tương ứng trên trình duyệt/tab riêng và **tránh chạy Instant EOD** khi thành viên khác đang thao tác dở trên cùng lớp học.

---

## 2. Triển khai Cloud 24/7 với PostgreSQL Bền vững (Render 1-Click)

Dự án đi kèm sẵn [`render.yaml`](./render.yaml) và [`Dockerfile`](./Dockerfile) cấu hình **Chế độ A (PostgreSQL bền vững)** — tự động giữ lại toàn bộ lịch sử giao dịch, sổ cái GL, `AuditLog` và bài làm khi đồng đội kiểm thử:

1. Truy cập [Render Dashboard](https://dashboard.render.com/) → chọn **New +** → **Blueprint**.
2. Kết nối tới repository GitHub này.
3. Render sẽ tự đọc [`render.yaml`](./render.yaml) để khởi tạo đồng thời:
   - **PostgreSQL Database** (`core-banking-trainer-db`) lưu trữ dữ liệu bền vững.
   - **Web Service** (`core-banking-trainer`) build từ `Dockerfile`, tự sinh khóa `SESSION_SECRET` an toàn, tự đồng bộ schema PostgreSQL (`prisma/schema.postgres.prisma`), tự nạp dữ liệu ngân hàng mẫu (`prisma/seed.ts`) và bật health check `/api/health`.
4. Sau ~3 phút build, chia sẻ đường dẫn `https://<ten-app>.onrender.com` cho đồng đội sử dụng ngay.

---

## 3. Tự triển khai bằng Docker Compose (PostgreSQL)

```bash
# Tạo khóa phiên bí mật ngẫu nhiên (bắt buộc trên Production)
export SESSION_SECRET="$(openssl rand -hex 32)"

# Khởi chạy đồng thời PostgreSQL + Next.js Standalone Server
docker compose up -d --build
```

Ứng dụng chạy tại `http://localhost:3000`. Dữ liệu PostgreSQL được lưu bền vững trong Docker volume `pgdata`.

---

## 4. Chạy Local Development (SQLite — Không cần cài PostgreSQL)

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

Truy cập `http://localhost:3000`.

---

## 5. 13 Phân hệ Máy trạm (Fastpath `Ctrl+K`)

| Mã lệnh | Phân hệ | Nghiệp vụ chính |
|---|---|---|
| `DASH` | Tổng quan Chi nhánh | KPI vận hành, thanh khoản, danh sách việc cần xử lý |
| `LAB-HUB` | Trung tâm Thực hành & Chấm điểm | 4 kịch bản chuẩn HDSD, Active Scenario Bar, chấm điểm 4 tiêu chí, Error Heatmap & CSV |
| `QUEUE` | Hàng đợi Phê duyệt 3 Cấp | Smart Diff 2 tầng, gắn lỗi `REVERT`, đẩy vượt cấp `L3`, `REVERSE`, in Phiếu Hạch toán A4 & Điện SWIFT |
| `CIF-ENQ` | Quản trị Khách hàng (CIF) | Mở CIF Cá nhân/Doanh nghiệp kèm bảng vẽ Chữ ký mẫu điện tử |
| `ACC-ENQ` | Tài khoản & Số dư | Mở tài khoản CASA / Ký quỹ TF, Khóa / Mở khóa / Đóng tài khoản |
| `TT-DEP` | Giao dịch Quầy & Tiết kiệm | Nộp/Rút tiền mặt (đối chiếu chữ ký), Chuyển khoản nội bộ/CITAD, Mở & Tất toán Sổ tiết kiệm |
| `CR-OPS` | Tín dụng & Lịch trả nợ | Lập HĐ vay, 3 phương thức trả nợ, nhóm nợ Thông tư 31, Thu nợ ưu tiên 5 bậc |
| `TTR-IN` | Chuyển tiền Quốc tế TTR | `OTC1/OTC2/OTS1/OTS2/OTP1`, phí `SHA/OUR/BEN` + VAT 10%, `MT103` & `MT199` |
| `COL-OPS` | Nhờ thu Nhập khẩu & Spot FX | Nhờ thu `D/P & D/A` (`MT410/412/400/499`), Mua bán ngoại tệ giao ngay (`GL 4711`) |
| `LC-ISS` | Phát hành Import L/C | Kiểm tra UCP 600, ký quỹ & ngoại bảng `9211/9999`, phát điện `MT700` / `MT740` |
| `LC-OPS` | Vòng đời Import L/C | Ký quỹ bổ sung, Tu chỉnh (`MT707`), Kiểm tra BCT (`MT734`), Quyết toán (`MT202/756`), Hủy L/C |
| `STMT` | Sao kê Tài khoản & EOD | Sao kê Nội/Ngoại bảng theo khoảng ngày, in A4, xuất Excel CSV & chạy Instant EOD |
| `GL-VIEW` | Sổ cái Kế toán Tổng hợp | Kiểm tra cân đối `Σ Nợ = Σ Có` theo từng loại tiền tệ, in A4 & xuất CSV |

---

## 6. Tài liệu Dự án

- Đặc tả sản phẩm gốc: [docs/PRD.md](./docs/PRD.md)
- Nhật ký phiên bản: [docs/VERSION_LOG.md](./docs/VERSION_LOG.md)
- Lộ trình sản phẩm: [docs/PRODUCT_ROADMAP.md](./docs/PRODUCT_ROADMAP.md)
- Chỉ mục đặc tả nghiệp vụ: [docs/specs/README.md](./docs/specs/README.md)
- Chiến lược kiểm thử: [tests/README.md](./tests/README.md)
