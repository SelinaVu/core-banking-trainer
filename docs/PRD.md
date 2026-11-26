# NEXT-GEN CORE BANKING TRAINER — TÀI LIỆU TỔNG KẾT & ĐẶC TẢ SẢN PHẨM (PRD)

> **Mục tiêu tài liệu:** Tổng hợp toàn bộ phân tích hiện trạng hệ thống đào tạo hiện có (`corebankingtdt.vietvictory.vn`), phản hồi thực tế từ quá trình giảng dạy tại khoa/trường, kiến trúc mục tiêu ([CoreBanking_Architecture.drawio](./architecture/CoreBanking_Architecture.drawio)) và 3 bộ tài liệu nghiệp vụ chuẩn trong [docs/references/](./references/) (`HDSD_CoreBanking_TTR.pdf`, `HDSD_CoreBanking_NhoThuNhapKhau.pdf`, `HDSD_CoreBanking_ImportLC.pdf`) thành **nguồn chân lý duy nhất (Single Source of Truth)** để bắt đầu vibe code phần mềm **Next-Gen Core Banking Trainer**.

---

## 1. Bối cảnh & Mục tiêu sản phẩm

Xây dựng phần mềm **Ngân hàng mô phỏng thế hệ mới (Next-Gen Core Banking Trainer)** phục vụ đào tạo nghiệp vụ và kỹ năng tác nghiệp ngân hàng thương mại cho sinh viên đại học.

Hệ thống cần đạt 3 mục tiêu song song:
1. **Chuẩn nghiệp vụ ngân hàng thực tế:** Mô phỏng sát tư duy và luồng xử lý của Core Banking thương mại (phong cách Temenos T24: mã giao dịch, chuẩn điện SWIFT `MT103/MT400/MT410/MT700/MT707/MT202`, hạch toán kép nội bảng & ngoại bảng, phân quyền phê duyệt đa cấp).
2. **Đóng vai đủ 3 cấp vận hành ngân hàng:** Nâng cấp từ mô phỏng đơn lẻ ở cấp Giao dịch viên (Teller) lên đầy đủ chuỗi **Lớp 1 (Teller/Maker) → Lớp 2 (Kiểm soát viên/Checker) → Lớp 3 (Giám đốc chi nhánh / Executive)**.
3. **Tối ưu cho giảng dạy & thực hành (EdTech-native):** Giải quyết triệt để các điểm nghẽn hiện tại của khoa — rút ngắn chạy cuối ngày (EOD) từ hàng giờ xuống vài giây, tự động lưu trữ & tra soát lỗi sinh viên cho KSV, có sẵn Sao kê & kịch bản thực hành.

---

## 2. Tổng kết điểm yếu hệ thống hiện tại & Hướng giải quyết

Dựa trên khảo sát trực tiếp `http://corebankingtdt.vietvictory.vn` (tài khoản `sinhvien1`) kết hợp với đánh giá thực tế từ quá trình đào tạo:

| # | Điểm yếu của hệ thống hiện tại | Tác động đến đào tạo | Giải pháp thiết kế ở hệ thống mới |
|---|---|---|---|
| **1** | **Mới chủ yếu mô phỏng Lớp 1 (Teller)**; màn hình duyệt (`Transfer Authorize`) bị trống/lỗi, thiếu vai trò cấp cao | Sinh viên không hiểu quy trình kiểm soát rủi ro và phê duyệt nhiều cấp trong ngân hàng thật | Xây dựng **chuỗi phân quyền 3 tầng đầy đủ**: **Teller (Lớp 1) → KSV (Lớp 2) → Giám đốc Chi nhánh (Lớp 3)** kèm hạn mức phê duyệt & cơ chế đẩy vượt cấp (Escalation) |
| **2** | **Chạy trên nền web portal cũ (DotNetNuke/WebForms)** — load lại cả trang, vỡ CSS, không giống Core Banking máy chủ/máy trạm | Trải nghiệm rời rạc; vừa tra CIF vừa mở L/C phải chuyển trang làm mất dữ liệu đang nhập | Thiết kế giao diện **Workstation-grade SPA** (có thể đóng gói PWA/Desktop): **Fastpath Command Bar (`Ctrl+K`)**, **Multi-tab MDI Workspace** mở nhiều màn hình song song, phím tắt bàn phím, thanh trạng thái chi nhánh & ngày hệ thống cố định |
| **3** | **Chạy cuối ngày (EOD) trên Oracle quá nặng & chậm**, phải chạy lại để tính lãi khách hàng | Ngốn quá nhiều thời gian của khoa và phòng thực hành, gián đoạn ca học | Xây dựng **Instant Simulated EOD & Time-Travel Engine**: chạy cuối ngày/tính lãi/chuyển nhóm nợ/đáo hạn L/C hoàn tất trong **1–3 giây**, cô lập theo từng **Lớp học / Ca thực hành (Sandbox Isolation)** để không ảnh hưởng lẫn nhau |
| **4** | **Chưa làm được Sao kê (Account Statement) & Báo cáo** (toàn bộ mục `Report` bị khóa/chưa gắn link) | Sinh viên & giảng viên không đối chiếu được dòng tiền, số dư lũy kế và kết quả hạch toán | Tích hợp **Sao kê tài khoản đầy đủ** (số dư đầu kỳ, từng bút toán Nợ/Có, số dư lũy kế, cuối kỳ; tách Nội bảng & Ngoại bảng) + Xuất PDF/Excel + In chứng từ / Phiếu hạch toán / Điện SWIFT |
| **5** | **Sinh viên thao tác sai nhiều → KSV phải dò tay tìm lỗi & tra soát** | Tốn thời gian kiểm duyệt, sinh viên không biết mình sai ở đâu theo chuẩn nghiệp vụ | Xây dựng **Smart Diff & Error Inspector cho KSV**: tự động đối chiếu dữ liệu nhập với đáp án kịch bản & bộ luật (UCP 600, ISBP, số dư, hạn mức), tô đỏ chính xác trường sai, cho phép KSV gắn bình luận từng trường và **Revert** trả về sửa |
| **6** | **Thiếu hệ thống lưu trữ bài làm & lịch sử thao tác theo sinh viên** | Khó theo dõi tiến độ, dễ mất/lẫn dữ liệu khi nhiều sinh viên thực hành chung, không chấm điểm được | **Data Persistence & Full Audit Trail**: lưu trữ có cấu trúc mọi hồ sơ, giao dịch, phiên bản sửa đổi (`v1, v2...`), log duyệt/trả về theo từng `Sinh viên × Lớp × Kịch bản`, tự động chấm điểm & xuất bảng điểm |
| **7** | **Hạch toán dạng "hộp đen" (Black-box)** | Sinh viên nhập form xong không hiểu tác động lên tài khoản CASA, ký quỹ, Nostro và ngoại bảng | Hiển thị **Live GL Preview** (bút toán Nợ/Có nội bảng & ngoại bảng trước và sau khi duyệt) ngay trên màn hình giao dịch |
| **8** | **Dàn trải nhưng dở dang & thiếu lớp EdTech** (`Treasury`, `Overdraft`, `Report` chết; trang chủ trống; hồ sơ sinh viên trỏ sang mạng xã hội DNN) | Giao diện gây nhiễu, thiếu hướng dẫn, sinh viên phải tự mở PDF song song | Tập trung làm **sâu, hoàn chỉnh, không tính năng chết** theo 2 trụ cột nghiệp vụ chính (Teller/Tín dụng cơ bản + Trade Finance) kết hợp **Scenario Loader**, **Workflow Pipeline trực quan**, song ngữ **Việt – Anh (nhãn T24)** |

---

## 3. Mô hình phân quyền & Luồng vận hành 3 cấp (3-Tier Banking Hierarchy)

```
┌────────────────────────────────────────────────────────────────────────────┐
│ LỚP 3: GIÁM ĐỐC CHI NHÁNH (Branch Director) & GIẢNG VIÊN (System Admin)    │
│ • Phê duyệt giao dịch vượt hạn mức KSV (L/C lớn, khoản vay lớn, miễn phí)  │
│ • Giám sát Dashboard chi nhánh (Thanh khoản, Danh mục L/C, Nợ quá hạn)     │
│ • Quản trị Ngày nghiệp vụ & chạy Instant EOD / Tua nhanh thời gian         │
│ • Quản trị Lớp học, Kịch bản bài tập, Đáp án chuẩn & Bảng điểm tự động     │
└────────────────────────────────────▲───────────────────────────────────────┘
                                     │ Vượt hạn mức / Ngoại lệ (PENDING_L3)
┌────────────────────────────────────┴───────────────────────────────────────┐
│ LỚP 2: KIỂM SOÁT VIÊN (KSV / Checker / Trưởng phòng tác nghiệp)            │
│ • Tiếp nhận hàng đợi chờ duyệt (Maker-Checker Queue)                       │
│ • Dùng Smart Diff & Rule Checker để phát hiện nhanh trường sinh viên sai   │
│ • Thực hiện Tra soát: Đính kèm ghi chú từng trường → REVERT trả về sửa     │
│ • Phê duyệt (AUTHORIZE) giao dịch trong hạn mức → Ghi sổ GL & Phát SWIFT   │
└────────────────────────────────────▲───────────────────────────────────────┘
                                     │ Trình duyệt (PENDING_L2 / UNA)
┌────────────────────────────────────┴───────────────────────────────────────┐
│ LỚP 1: GIAO DỊCH VIÊN / CHUYÊN VIÊN TÁC NGHIỆP (Teller / Maker)            │
│ • Nạp kịch bản thực hành (Scenario Loader) hoặc tạo mới từ đầu             │
│ • Mở CIF, mở TK, giao dịch tại quầy, tra cứu tình trạng trả nợ             │
│ • Khởi tạo TTR, Nhờ thu NK, Phát hành/Tu chỉnh/Xử lý BCT & Thanh toán L/C  │
│ • Nhận giao dịch bị KSV trả về (REV), xem chi tiết lỗi tra soát & sửa lại  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Quy tắc trạng thái giao dịch (Transaction State Machine)
- `DRAFT` → Đang nhập / Lưu nháp (`Hold Data`)
- `PENDING_L2` (`UNA`) → Chờ Kiểm soát viên duyệt
- `PENDING_L3` (`ESC`) → KSV đã kiểm tra, chuyển Giám đốc chi nhánh phê duyệt (khi vượt hạn mức hoặc có ngoại lệ)
- `REVERTED` (`REV`) → KSV/Giám đốc trả về kèm danh sách lỗi tra soát theo từng trường (`field_discrepancies`)
- `AUTHORIZED` (`AUT`) → Đã phê duyệt chính thức → Tự động hạch toán sổ cái (GL) + Cập nhật số dư + Phát sinh điện SWIFT & Chứng từ
- `REVERSED` (`RVS`) → Hủy/Đảo bút toán (tạo bút toán ngược có kiểm soát, không xóa cứng dữ liệu)

---

## 4. Kiến trúc hệ thống 5 tầng (Đồng bộ với [CoreBanking_Architecture.drawio](./architecture/CoreBanking_Architecture.drawio))

1. **Tầng 1 — Vai trò & Không gian đào tạo (Personas & Training Sandbox):**
   - Hỗ trợ chuyển nhanh vai trò (chế độ Demo/Tự học) hoặc đăng nhập đúng vai trò (chế độ Lớp học/Thi thực hành): `Teller (L1)`, `KSV (L2)`, `Giám đốc Chi nhánh (L3)`, `Giảng viên / Admin`.
   - Cô lập dữ liệu theo **Ca học / Lớp học (`Classroom / Session`)** và lưu trữ đầy đủ theo từng **Sinh viên**.
2. **Tầng 2 — Giao diện Workstation & Lớp EdTech (Smart UI/UX):**
   - **Fastpath Command Center (`Ctrl+K`):** Nhập mã màn hình nhanh (`CIF`, `CASA`, `DEP`, `LOAN`, `STMT`, `TTR`, `COL`, `LC`, `EOD`, `QUEUE`...).
   - **Multi-tab Workspace:** Mở đồng thời nhiều màn hình nghiệp vụ (ví dụ: vừa mở `Sao kê`, vừa mở `Hồ sơ CIF`, vừa nhập `Issue LC`).
   - **Interactive Workflow Pipeline:** Thanh tiến trình trực quan vòng đời giao dịch (đặc biệt cho L/C và Nhờ thu).
   - **Scenario & Mock Data Loader:** Nạp sẵn đề bài, thông tin khách hàng, số dư mẫu; có nút Reset về trạng thái ban đầu của bài tập.
   - **Chế độ Song ngữ Việt – Anh:** Hiển thị nhãn tiếng Việt đi kèm thuật ngữ chuẩn T24/SWIFT (bật/tắt chế độ "Thi thực hành — chỉ tiếng Anh").
3. **Tầng 3 — Phân hệ Nghiệp vụ Cốt lõi (Core Banking Modules):** Chi tiết tại Mục 5.
4. **Tầng 4 — Các Động cơ Xử lý Lõi (Core Engines):**
   - **3-Tier Approval & Escalation Engine**
   - **GL Double-Entry Accounting Engine** (Nội bảng & Ngoại bảng, bất biến `Σ Nợ = Σ Có`)
   - **Instant EOD & Interest Accrual Engine** (tính lãi tiết kiệm/vay, đáo hạn, quá hạn trong vài giây)
   - **Business Rule & Fee Engine** (chuẩn UCP 600, ISBP, dung sai L/C, hạn giao hàng/hết hạn, phí `SHA/OUR/BEN`, `TTCABLE`, VAT 10%, phân bổ phí)
   - **Smart Diff & Auto-Grading Engine** (tìm lỗi sai cho KSV, lưu vết Audit Trail, chấm điểm tự động)
5. **Tầng 5 — Chứng từ, Điện SWIFT & Báo cáo (Outputs & Gateways):**
   - **SWIFT Message Generator:** Sinh điện chuẩn trường (`MT103`, `MT199`, `MT410`, `MT412`, `MT400`, `MT700`, `MT707`, `MT734`, `MT740`, `MT756`, `MT202`, `MT799/999`) và cấu trúc chuẩn bị cho ISO 20022.
   - **Voucher & Statement Exporter:** Sao kê tài khoản (PDF/CSV/In), Phiếu thu/chi, Phiếu hạch toán nội/ngoại bảng, Hóa đơn phí VAT.

---

## 5. Phạm vi phân hệ nghiệp vụ chi tiết

### Phân hệ A: Quản lý Khách hàng (CIF) & Tài khoản + Sao kê
- **Khách hàng Cá nhân (Retail CIF):** CCCD/Hộ chiếu, thông tin định danh, chữ ký mẫu, quản lý hồ sơ khách hàng mới.
- **Khách hàng Doanh nghiệp (Corporate CIF):** ĐKKD, MST, Đại diện pháp luật, Kế toán trưởng, UBO, hạn mức tín dụng/L/C.
- **Quản lý Tài khoản:**
  - Tài khoản thanh toán đa tệ (CASA: VND, USD, EUR...).
  - Tài khoản tiền gửi tiết kiệm (Lãi cuối kỳ `Arrear`, Định kỳ `Periodic`, Trả trước `Discounted`).
  - **Tài khoản Ký quỹ chuyên dụng Tài trợ Thương mại (`Deposit Account for TF`)**.
  - Tài khoản Nostro ngân hàng đại lý (để hạch toán đối ứng thanh toán quốc tế).
  - Nghiệp vụ khóa/mở khóa (Block/Unblock), đóng tài khoản.
- **Sao kê tài khoản (Account Statement) *(Tính năng nâng cấp trọng điểm)*:**
  - Tra cứu theo số tài khoản, khoảng ngày nghiệp vụ, loại bút toán (Nội bảng / Ngoại bảng).
  - Hiển thị đầy đủ: Số dư đầu kỳ, Ngày giá trị (`Value Date`), Mã giao dịch (`TT/LD/TF.YYDDD.xxxxx`), Diễn giải, Phát sinh Nợ, Phát sinh Có, Số dư lũy kế, Số dư cuối kỳ.
  - Xem chi tiết chứng từ gốc & Xuất in/PDF/Excel.

### Phân hệ B: Nghiệp vụ Giao dịch viên (Teller) & Theo dõi Trả nợ (Credit)
- **Giao dịch tại quầy (Teller):**
  - Nộp tiền mặt (`Cash Deposit`), Rút tiền mặt (`Cash Withdrawal`), Chuyển khoản nội bộ/liên ngân hàng (`Transfer`).
  - Mở/Tất toán sổ tiết kiệm, tính lãi tự động qua Instant EOD.
  - Mua/bán ngoại tệ giao ngay (`Spot FX`).
  - Thu phí dịch vụ (từ tài khoản / tiền mặt).
- **Tín dụng & Tình trạng trả nợ (Loan & Repayment Tracking):**
  - Cấp hạn mức (`Global Limit` / `Product Limit`) & Tài sản bảo đảm (`Collateral`).
  - Tạo hợp đồng vay (`Loan Contract`) tự động sinh **Lịch trả nợ (`Repayment Schedule`)**.
  - Màn hình **Tình trạng trả nợ khách hàng:** theo dõi gốc còn lại, lãi dự thu, kỳ hạn sắp đến, trạng thái **Trong hạn / Quá hạn (Nhóm nợ 1–5)**, lịch sử thanh toán.
  - Nghiệp vụ Thu nợ (`Cash / Account Repayment`, `Past Due Repayment`).

### Phân hệ C: Thanh toán Quốc tế & Tài trợ Thương mại (Trade Finance — Trọng tâm đề tài)
*(Bám sát 3 tài liệu HDSD thực tế trong workspace: TTR, Nhờ thu nhập khẩu, Import L/C)*

1. **Chuyển tiền quốc tế (TTR — Overseas Funds Transfer):**
   - Loại giao dịch: Doanh nghiệp (`OTC1`, `OTC2`), Cá nhân (`OTP1`).
   - Soạn điện `MT103` (trường `:20:`, `:23B:`, `:32A:`, `:50K/50A:`, `:57A:`, `:59:`, `:70:`, `:71A:` SHA/OUR/BEN).
   - Tính phí chuyển tiền, điện phí `TTCABLE`, VAT 10%; soạn điện tra soát/tu chỉnh `MT199`.
2. **Nhờ thu nhập khẩu (Inward Documentary Collection — D/P & D/A):**
   - Đăng ký bộ chứng từ (BCT) nhờ thu → Nhập ngoại bảng + Sinh điện `MT410`.
   - Chấp nhận hối phiếu trả chậm (Accept D/A) → Ghi nhận ngày đáo hạn + Sinh điện `MT412`.
   - Tu chỉnh trị giá (nhập/xuất ngoại bảng bổ sung), Hủy BCT.
   - Thanh toán BCT: Trích nợ TK thanh toán / TK ký quỹ / Mua FX giao ngay → Xuất ngoại bảng + Sinh điện `MT400` & `MT202`.
3. **Tín dụng chứng từ nhập khẩu (Import L/C — Case Finance):**
   - **Phát hành L/C (`Issue LC` — `ILCP`, `ILCD`...):** Form tách tab chuẩn (`Main`, `MT700`, `MT740`, `Charges`); kiểm tra hạn mức/tỷ lệ ký quỹ; hạch toán ký quỹ (`Provision Transfers`) & nhập cam kết ngoại bảng; phát sinh điện `MT700`/`MT740`.
   - **Tu chỉnh & Hủy L/C (`Amend / Cancel LC`):** Sinh điện `MT707`/`MT747`, điều chỉnh cam kết ngoại bảng & phí tu chỉnh.
   - **Xử lý Bộ chứng từ (`Document Processing`):**
     - Kiểm tra tuân thủ **UCP 600 / ISBP** (ngày hết hạn L/C, ngày giao hàng muộn nhất, dung sai số tiền `39A`, thời hạn 5 ngày làm việc ngân hàng).
     - Nhánh **Hợp lệ (`No Discrepancies`)** vs **Bất hợp lệ (`Discrepancies`)** → Từ chối (`Reject` → điện `MT734`) hoặc Khách hàng chấp nhận sai biệt (`Accept`).
   - **Quyết toán & Đóng L/C (`Settlement` & `Close LC`):** Thanh toán trả ngay (`Sight Payment`) / Đáo hạn chấp nhận (`Mature Acceptance`) → Hạch toán trích nợ ký quỹ/vay tài trợ nhập khẩu, ghi có Nostro, xuất ngoại bảng → Điện `MT756` & `MT202`.

### Phân hệ D: Vận hành Đào tạo, EOD Nhanh & Tra soát Lỗi (EdTech & Operations)
- **Instant EOD / Time-Travel Control (Giám đốc CN / Giảng viên):**
  - Chạy cuối ngày hiện tại (`Run EOD`) hoặc nhảy nhanh đến một ngày mục tiêu (`Advance Date to YYYY-MM-DD`).
  - Tự động xử lý trong vài giây: dự thu/dự chi lãi tiết kiệm & tiền vay, kiểm tra kỳ trả nợ quá hạn, cảnh báo L/C sắp hết hạn & hối phiếu D/A đến hạn thanh toán, ghi nhận nhật ký EOD Summary.
- **Trung tâm Tra soát & Kiểm soát lỗi cho KSV (Smart Audit & Discrepancy Workbench):**
  - Khi KSV mở một giao dịch chờ duyệt của sinh viên:
    - Hiển thị song song **Giá trị sinh viên nhập** ↔ **Kết quả kiểm tra Rule Engine (UCP 600 / Kế toán)** ↔ **Đáp án chuẩn kịch bản** (nếu giảng viên bật chế độ trợ giúp KSV).
    - Tự động đánh dấu đỏ các trường sai lệch, cho phép KSV bấm chọn nhanh lỗi (ví dụ: *Sai trường 71A phí*, *Vượt dung sai 39A*, *Thiếu ký quỹ*) và trả về (`Revert`).
- **Kho lưu trữ bài làm & Chấm điểm (Student Storage & Grading):**
  - Lưu bền vững toàn bộ dữ liệu sinh viên thao tác theo `Lớp → Kịch bản → Sinh viên → Lịch sử lần nộp`.
  - Chấm điểm tự động theo rubric: Đúng quy trình, Chính xác trường dữ liệu, Đúng hạch toán/phí, Số lần bị KSV trả về, Thời gian hoàn thành. Xuất báo cáo điểm lớp (CSV/Excel).

---

## 6. Đề xuất Tech Stack & Kiến trúc dữ liệu (Tối ưu cho Vibe Coding)

### Tech Stack đề xuất
- **Framework Full-stack:** **Next.js (App Router, TypeScript)** — type-safe xuyên suốt từ DB đến UI, dễ vibe code, ít lỗi vặt.
- **UI & Trải nghiệm Workstation:** **Tailwind CSS + shadcn/ui + Lucide Icons + TanStack Table** (hỗ trợ tốt phím tắt `Ctrl+K` Command Palette, Multi-tab layout, bảng Sao kê & hàng đợi KSV mật độ cao).
- **Database & ORM:** **Prisma ORM + PostgreSQL** (dùng **SQLite** khi dev/demo local 1 lệnh, chuyển sang PostgreSQL cho server phòng lab của trường mà không đổi code nghiệp vụ — loại bỏ hoàn toàn gánh nặng vận hành Oracle).
- **Validation & Testing:** **Zod** (validate form + rule nghiệp vụ) + **Vitest** (bắt buộc viết unit test cho `GL Engine`, `Fee/FX Engine`, `UCP 600 Rule Engine`, `Instant EOD Engine`).
- **Xuất tài liệu:** `@react-pdf/renderer` hoặc HTML-to-Print CSS chuẩn khổ A4 cho Sao kê, Phiếu hạch toán, Điện SWIFT.

### Mô hình dữ liệu cốt lõi (Core Schema Overview)
```text
Classrooms / Sessions  (cô lập môi trường & ngày hệ thống business_date theo lớp/ca)
  ├── Users            (role: TELLER_L1 | KSV_L2 | DIRECTOR_L3 | ADMIN, approval_limit)
  ├── Scenarios        (đề bài, dữ liệu khởi tạo seed_json, đáp án chuẩn expected_json, rubric)
  ├── Customers (CIF)  (RETAIL | CORPORATE, thông tin định danh, chữ ký, hạn mức)
  ├── Accounts         (CASA | SAVING | TF_DEPOSIT | LOAN | NOSTRO, currency, balance, status)
  ├── Loans            (hợp đồng vay, lãi suất, loan_group 1-5, RepaymentSchedules)
  ├── TradeFinanceDocs (TTR | COLLECTION_DP_DA | IMPORT_LC, swift_fields_json, lc_status)
  ├── Transactions     (code TT/LD/TF.YYDDD.xxx, status DRAFT|PENDING_L2|PENDING_L3|REVERTED|AUTHORIZED|REVERSED,
  │                     payload_json, creator_id, checker_id, director_id, scenario_attempt_id)
  ├── TransactionReviews (log tra soát của KSV/GĐ: field_name, error_code, comment, action)
  ├── GLEntries        (ledger_type: ON_BALANCE | OFF_BALANCE, debit_account, credit_account, amount, value_date)
  ├── SwiftMessages    (mt_type, raw_mt_text, parsed_tags_json, transaction_id)
  ├── EodRuns          (from_date, to_date, interest_accrued_summary, overdue_updated_count, duration_ms)
  └── AuditLogs        (ai làm gì, khi nào, diff trước/sau, phục vụ tra soát & chấm điểm)
```

---

## 7. Lộ trình Vibe Code từng bước (6 Phases — Vertical Slices)

Mỗi Phase bàn giao một phiên bản **chạy được end-to-end**, có test tự động và commit Git riêng trước khi sang Phase tiếp theo:

- **Phase 0 — Khởi tạo & Trích xuất Spec chuẩn (Setup & Specs):**
  - Đọc 3 file PDF HDSD (`TTR`, `Nhờ thu NK`, `Import L/C`) để trích xuất bảng trường dữ liệu, mã giao dịch, công thức phí & định khoản chuẩn vào thư mục `docs/specs/`.
  - Khởi tạo dự án Next.js + TypeScript + Prisma + shadcn/ui + Vitest + Seed dữ liệu ngân hàng mẫu (Tài khoản Nostro, Biểu phí, Tỷ giá, Tài khoản L1/L2/L3 mẫu).
- **Phase 1 — Bộ khung Core Banking Workstation & Phân quyền 3 cấp:**
  - Shell chuyên nghiệp: Thanh trạng thái (Chi nhánh, Ngày nghiệp vụ, Vai trò hiện tại), **Fastpath `Ctrl+K`**, **Multi-tab Workspace**, chuyển đổi song ngữ Việt–Anh.
  - Đăng nhập & phân quyền 3 tầng (`Teller L1`, `KSV L2`, `Giám đốc CN L3`) + Màn hình **Hàng đợi phê duyệt & Smart Diff Tra soát** hoạt động hoàn chỉnh.
- **Phase 2 — Core Engines (Động cơ lõi + Unit Test):**
  - Code & viết test đầy đủ cho: `GL Double-Entry Engine` (Nội/Ngoại bảng), `3-Tier State Machine & Limit Escalation`, `Instant EOD & Interest Engine`, `Fee/FX Engine`, `SWIFT Generator`.
- **Phase 3 — Phân hệ CIF, Tài khoản, Teller, Sao kê & Tình trạng trả nợ:**
  - Mở CIF (Cá nhân/DN), Mở TK (CASA, Tiết kiệm, Ký quỹ TF), Nộp/Rút/Chuyển khoản.
  - **Sao kê tài khoản đầy đủ** (lọc ngày, số dư lũy kế, in/xuất PDF/CSV).
  - Hợp đồng vay, Lịch trả nợ, Theo dõi tình trạng trả nợ & Thu nợ + Chạy thử **Instant EOD** tính lãi & chuyển quá hạn trong vài giây.
- **Phase 4 — Phân hệ Tài trợ Thương mại (Trade Finance Hub):**
  - **Slice 4.1 — TTR:** `OTC1/OTC2/OTP1` → `MT103` → Phí `SHA/OUR/BEN` → Duyệt L2/L3 → Hạch toán & Sao kê.
  - **Slice 4.2 — Nhờ thu NK (D/P & D/A):** Đăng ký (`MT410`, ngoại bảng) → Chấp nhận (`MT412`) → Tu chỉnh/Hủy → Thanh toán (`MT400/MT202`).
  - **Slice 4.3 — Import L/C:** Phát hành (`MT700/MT740` + Ký quỹ + Ngoại bảng + Escalation L3 nếu giá trị lớn) → Tu chỉnh (`MT707`) → Xử lý BCT theo **UCP 600** (Hợp lệ / Bất hợp lệ `MT734`) → Quyết toán (`MT756/MT202`) → Đóng L/C.
- **Phase 5 — Lớp EdTech, Lưu trữ bài làm & Chấm điểm tự động:**
  - Interactive Workflow Pipeline cho từng hồ sơ L/C & Nhờ thu.
  - Quản lý Lớp học, Nạp kịch bản bài tập thực hành (`Scenario Loader`), Kho lưu trữ lịch sử bài làm sinh viên, Chấm điểm tự động & Xuất bảng điểm cho Giảng viên/Giám đốc chi nhánh.
- **Phase 6 — Kiểm thử kịch bản thật & Đóng gói triển khai:**
  - Chạy kiểm thử toàn trình (E2E) theo đúng các case mẫu trong 3 file PDF HDSD.
  - Đóng gói Docker Compose (Web + PostgreSQL) để trường triển khai nhanh trên server nội bộ hoặc phòng máy.

---

## 8. Quy ước chất lượng khi bắt đầu Vibe Code
1. **Không trộn logic kế toán vào UI:** Mọi hạch toán Nợ/Có, tính lãi EOD, tính phí, kiểm tra UCP 600 đều nằm trong thư mục `src/engines/` có unit test đi kèm.
2. **Mọi hành động tài chính đều bất biến (Immutable Ledger):** Tuyệt đối không `UPDATE` hoặc `DELETE` trực tiếp bút toán đã duyệt; mọi điều chỉnh phải qua giao dịch đảo (`REVERSED`) hoặc tu chỉnh (`AMEND`) có lưu vết.
3. **Không có menu chết:** Chỉ đưa lên sidebar những phân hệ/màn hình đã hoạt động hoàn chỉnh; mọi nút bấm phải cho phản hồi rõ ràng.
