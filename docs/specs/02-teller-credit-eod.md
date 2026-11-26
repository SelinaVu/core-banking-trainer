# SPEC 02: Nghiệp vụ Quầy (Teller), Tín dụng & Tình trạng Trả nợ, và Instant EOD Engine

> **Nguồn tổng hợp:** [docs/PRD.md](../PRD.md) + Khảo sát thực tế `corebankingtdt.vietvictory.vn` (`Teller Operation`, `Transfer Operation`, `Credit Operation`, `Loan Manual Calculated Batch`) + phản hồi thực tế của khoa về bài toán **tình trạng trả nợ** và **chạy cuối ngày (EOD)**.

---

## 1. Danh mục màn hình & Mã lệnh nhanh (Fastpath)

| Fastpath | Tên màn hình (Việt – Anh) | Phân hệ | Quy ước mã giao dịch |
|---|---|---|---|
| `TT-DEP` | Nộp tiền mặt *(Cash Deposit)* | Teller | `TT-YYDDD-XXXXX` |
| `TT-WDR` | Rút tiền mặt *(Cash Withdrawal)* | Teller | `TT-YYDDD-XXXXX` |
| `TT-TRF` | Chuyển khoản nội bộ / liên NH *(Account Transfer)* | Teller / Transfer | `FT-YYDDD-XXXXX` |
| `SAV-OPEN` | Mở Sổ tiết kiệm *(Open Saving: Arrear/Periodic/Discounted)* | Teller / Saving | `SV-YYDDD-XXXXX` |
| `SAV-CLS` | Tất toán / Tất toán trước hạn *(Close / Pre-Closure Saving)* | Teller / Saving | `SV-YYDDD-XXXXX` |
| `TT-FX` | Mua/Bán ngoại tệ tại quầy *(Teller Spot FX)* | Teller / FX | `FX-YYDDD-XXXXX` |
| `CR-LIM` | Cấp Hạn mức & Tài sản bảo đảm *(Limit & Collateral)* | Credit | `LM-YYDDD-XXXXX` / `CL-...` |
| `CR-LOAN` | Lập Hợp đồng vay & Lịch trả nợ *(Loan Contract)* | Credit | `LD-YYDDD-XXXXX` |
| `CR-STAT` | **Theo dõi Tình trạng Trả nợ *(Repayment Status & Overdue)*** | Credit / Teller | Tra cứu theo CIF / Số HĐ |
| `CR-PAY` | Thu nợ trong hạn / Quá hạn *(Loan & Past Due Repayment)* | Credit | `LP-YYDDD-XXXXX` |
| `EOD-CTL` | **Trung tâm Chạy Cuối ngày Nhanh *(Instant EOD & Time-Travel)*** | Operations (L3) | `EOD-YYYYMMDD` |

---

## 2. Phân hệ Nghiệp vụ Quầy (Teller Operations)

### 2.1. Giao dịch Tiền mặt & Chuyển khoản (`TT-DEP`, `TT-WDR`, `TT-TRF`)
- **Trường dữ liệu chuẩn T24:**
  - `Teller ID` (auto = user hiện tại), `Account No.` (chọn TK → hiển thị `Customer Name`, `Currency`, `Current Balance`, `Available Balance` và pop-up **Chữ ký mẫu** để đối chiếu khi rút/chuyển).
  - `Currency`, `Amount`, `New Balance Preview` (tự động tính số dư mới trước khi `Commit`).
  - `Cash Account / Till` (tự động gắn quỹ tiền mặt theo `Teller ID` & `Currency` đối với nộp/rút mặt).
  - `Waive Charges?` (`NO` \| `YES` — chọn `YES` sẽ Escalation lên Lớp 3), `Fee Amount`, `VAT 10%`, `Narrative`.
- **Định khoản GL (khi `AUTHORIZED`):**
  - **Nộp tiền mặt (`TT-DEP`):** `Dr GL_CASH_TILL (Quỹ tiền mặt GDV)` / `Cr Account (CASA KH)`.
  - **Rút tiền mặt (`TT-WDR`):** `Dr Account (CASA KH)` / `Cr GL_CASH_TILL`.
  - **Chuyển khoản nội bộ (`TT-TRF`):** `Dr Debit Account` / `Cr Credit Account` (+ bút toán phí & VAT nếu có).
  - **Chuyển khoản liên ngân hàng (`Outward`):** `Dr Debit Account` / `Cr GL_CLEARING_CITAD` (+ phí & VAT).

### 2.2. Tiền gửi Tiết kiệm (`SAV-OPEN`, `SAV-CLS`)
Hỗ trợ đủ 3 phương thức trả lãi chuẩn ngân hàng (như đã khảo sát trên Viet Victory):
1. **`ARREAR` (Lãi cuối kỳ):** Trả gốc + toàn bộ lãi vào ngày đáo hạn (`Maturity Date`).
2. **`PERIODIC` (Lãi định kỳ):** Trả lãi định kỳ hàng tháng/quý vào TK CASA chỉ định; trả gốc khi đáo hạn.
3. **`DISCOUNTED` (Lãi trả trước):** Khấu trừ/chi trả trước toàn bộ tiền lãi ngay tại ngày mở sổ (`Value Date`).

- **Thông số sản phẩm:** `Customer ID`, `Currency`, `Principal Amount`, `Term` (1M, 3M, 6M, 12M, 24M), `Annual Interest Rate (%)`, `Interest Basis` (`ACT/365` chuẩn NHNN VN hoặc `ACT/360`), `Rollover Option` (Không tái tục / Tái tục gốc / Tái tục gốc & lãi), `Linked CASA Account`.
- **Công thức dự chi lãi mỗi ngày (cho Instant EOD):**
  $$\text{Lãi dự chi 1 ngày} = \text{Principal} \times \frac{\text{Annual Rate}}{365}$$
- **Tất toán trước hạn (`Pre-Closure`):**
  - Tính lại toàn bộ lãi thực hưởng theo **lãi suất không kỳ hạn (KKH)** trên số ngày thực gửi.
  - Tự động **hoàn nhập (reverse)** phần lãi dự chi chênh lệch đã hạch toán trước đó (hoặc thu hồi phần lãi trả trước nếu là `DISCOUNTED`).
  - **Bắt buộc duyệt Lớp 2 (KSV)**; vượt hạn mức sẽ chuyển Lớp 3 (Giám đốc CN).

---

## 3. Phân hệ Tín dụng & Theo dõi Tình trạng Trả nợ (`Credit Operations`)

### 3.1. Hạn mức (`Limit`) & Tài sản bảo đảm (`Collateral`) — `CR-LIM`
- `Global Limit`: Hạn mức tổng cấp cho 1 CIF (chia thành các `Product Limit`: Hạn mức vay ngắn hạn, Hạn mức phát hành L/C nhập khẩu...).
- `Collateral`: Mô tả TSBĐ (BĐS, Sổ tiết kiệm, Hàng hóa), Giá trị định giá (`Appraised Value`), Tỷ lệ cho vay tối đa `LTV %`, Giá trị đảm bảo khả dụng (`Collateral Value = Appraised × LTV%`).
- Khi giải ngân vay hoặc phát hành L/C ký quỹ `< 100%`, hệ thống tự động trừ vào `Available Limit` và ghi nhận ngoại bảng TSBĐ (`OB_COLLATERAL_DR / OB_CONTRA_CR`).

### 3.2. Hợp đồng vay (`CR-LOAN` — 3 Tabs: `Main Info`, `Interest & Fees`, `Repayment Schedule`)
- `Customer ID`, `Loan Working Account`, `Limit Reference`, `Main/Sub Category`, `Purpose Code`, `Currency`, `Loan Amount`, `Approved Amount`.
- `Open Date`, `Value/Drawdown Date`, `Maturity Date`, `Term (Months)`.
- `Rate Type` (`FIXED` \| `FLOATING`), `Interest Rate (%)`, `Penalty Overdue Rate` (mặc định `150% × lãi suất trong hạn` theo quy định NHNN VN), `Interest Basis` (`ACT/365` hoặc `366/360`), `Repayment Method`:
  - `EQUAL_PRINCIPAL` (Gốc đều, lãi tính trên dư nợ giảm dần — phổ biến nhất tại VN).
  - `ANNUITY` (Gốc + lãi cố định hàng kỳ).
  - `BULLET` (Trả lãi định kỳ, gốc trả cuối kỳ — hay dùng cho vay tài trợ nhập khẩu).
- **Tự động sinh bảng `RepaymentSchedule`** ngay khi nhập thông số (Kỳ #1..#N, Ngày đến hạn, Gốc phải trả, Lãi phải trả, Tổng phải trả, Dư nợ còn lại sau kỳ).

### 3.3. Màn hình Theo dõi Tình trạng Trả nợ (`CR-STAT`) *(Trọng tâm đào tạo Teller & KSV)*
Giúp Giao dịch viên / KSV / Giám đốc Chi nhánh nhìn rõ toàn bộ sức khỏe khoản vay của khách hàng trên 1 màn hình:
- **Thẻ tổng quan khoản vay:** Tổng dư nợ gốc còn lại (`Outstanding Principal`), Lãi dự thu trong hạn (`Accrued Interest`), Nợ gốc quá hạn (`Overdue Principal`), Lãi phạt quá hạn (`Penalty Interest`), Tổng số tiền cần thanh toán hôm nay (`Total Due Today`).
- **Phân loại Nhóm nợ tự động theo Thông tư 31/NHNN (`Loan Group 1–5`):**
  - **Nhóm 1 (Đủ tiêu chuẩn):** Quá hạn `< 10 ngày`
  - **Nhóm 2 (Cần chú ý):** Quá hạn `10 – 90 ngày`
  - **Nhóm 3 (Dưới tiêu chuẩn):** Quá hạn `91 – 180 ngày`
  - **Nhóm 4 (Nghi ngờ):** Quá hạn `181 – 360 ngày`
  - **Nhóm 5 (Có khả năng mất vốn):** Quá hạn `> 360 ngày`
- **Timeline các kỳ trả nợ:** Hiển thị trạng thái màu trực quan cho từng kỳ (`PAID` xanh lá, `UPCOMING` xanh dương, `DUE_TODAY` vàng, `OVERDUE` đỏ kèm số ngày quá hạn).

### 3.4. Nghiệp vụ Thu nợ (`CR-PAY`)
- Chọn Hợp đồng vay → hệ thống tự nạp số tiền đến hạn/quá hạn theo **thứ tự ưu tiên thu nợ chuẩn ngân hàng**:
  1. Nợ gốc quá hạn → 2. Lãi quá hạn / lãi phạt → 3. Lãi trong hạn đến kỳ → 4. Gốc trong hạn đến kỳ → 5. Trả nợ trước hạn (nếu khách hàng yêu cầu).
- Nguồn tiền thu nợ: Trích từ tài khoản CASA hoặc Nộp tiền mặt.
- Định khoản GL (khi `AUT`):
  - Thu gốc: `Dr CASA KH (hoặc Quỹ tiền mặt)` / `Cr GL_LOAN_PRINCIPAL` (đồng thời hoàn trả hạn mức nếu là hạn mức quay vòng).
  - Thu lãi: `Dr CASA KH` / `Cr GL_ACCRUED_INT_RECEIVABLE` (phần đã dự thu qua EOD) + `Cr GL_INC_LOAN_INT` (phần lãi phạt/phát sinh trong ngày).

---

## 4. Động cơ Chạy Cuối ngày Tức thời (`Instant EOD & Time-Travel Engine`)

> **Giải quyết dứt điểm nỗi đau lớn nhất của khoa:** Hệ thống cũ chạy batch Oracle nặng nề, ngốn thời gian của cả buổi thực hành mỗi khi cần tính lãi khách hàng.

### 4.1. Nguyên tắc kiến trúc
1. **Cô lập tuyệt đối theo Lớp học / Ca thực hành (`Classroom Isolation`):**
   - Mỗi `Classroom` sở hữu riêng 1 biến `businessDate` (VD: Lớp Sáng Thứ 2 đang ở `2026-11-26`, Lớp Chiều Thứ 2 có thể đang ở `2026-12-15`).
   - Chạy EOD của lớp này **không bao giờ khóa hay ảnh hưởng** dữ liệu lớp khác.
2. **Hiệu năng tính toán tức thời (`< 3 giây`):**
   - Không chạy vòng lặp từng dòng query rời rạc trên DB; gom nhóm toàn bộ tài khoản/khoản vay/L/C đang `ACTIVE` của `classroomId` trong bộ nhớ (pure TypeScript engine `src/engines/eod/`), tính toán hàng loạt rồi ghi 1 **Database Transaction duy nhất (Atomic Batch Write)**.
3. **2 chế độ điều khiển dành cho Giám đốc Chi nhánh / Giảng viên (`EOD-CTL`):**
   - **`Run EOD (+1 ngày)`:** Chạy chốt sổ ngày `businessDate` hiện tại và chuyển sang `businessDate + 1`.
   - **`Time-Travel (Tua nhanh đến ngày YYYY-MM-DD)`:** Cho phép nhảy thẳng `+15 ngày`, `+30 ngày`, `+90 ngày` (hoặc đến đúng ngày đáo hạn sổ tiết kiệm / kỳ trả nợ / đáo hạn D/A / hết hạn L/C) trong **1 lần bấm**, tự động tính cộng dồn chuẩn xác từng ngày lịch mà không phải bấm EOD 30 lần!
4. **Cơ chế an toàn trước khi chạy EOD (Pre-EOD Guard):**
   - Cảnh báo nếu trong lớp vẫn còn giao dịch ở trạng thái `PENDING_L2` / `PENDING_L3` (cho phép chọn: *"Tạm hoãn để KSV/GĐ duyệt nốt"* hoặc *"Giữ nguyên hàng đợi và chạy EOD"*).

### 4.2. Pipeline 6 tác vụ tự động trong mỗi lần chạy Instant EOD

```mermaid
flowchart LR
    S1["1. Dự chi lãi CASA & Tiết kiệm"] --> S2["2. Đáo hạn & Tái tục Tiết kiệm"]
    S2 --> S3["3. Dự thu lãi Vay & Quá hạn"]
    S3 --> S4["4. Cập nhật Nhóm nợ (1-5)"]
    S4 --> S5["5. Phân bổ phí L/C & Đáo hạn DA/LC"]
    S5 --> S6["6. Ghi Log EOD & Tăng businessDate"]
```

1. **Tác vụ 1 — Tính & hạch toán lãi dự chi tiền gửi (CASA & Saving):**
   - Với mỗi sổ tiết kiệm `ACTIVE`: tính `accrued = principal × rate / 365 × daysElapsed`.
   - Ghi 1 bút toán GL tổng hợp (và chi tiết theo sổ): `Dr GL_EXP_DEPOSIT_INT` / `Cr GL_ACCRUED_INT_PAYABLE`.
2. **Tác vụ 2 — Xử lý đáo hạn sổ tiết kiệm:**
   - Nếu `targetDate ≥ saving.maturityDate`: tự động trả lãi vào CASA (hoặc nhập gốc theo `Rollover Option`), kết chuyển `Dr GL_ACCRUED_INT_PAYABLE` / `Cr CASA KH`.
3. **Tác vụ 3 — Tính lãi dự thu khoản vay & Lãi phạt quá hạn:**
   - Với khoản vay nhóm 1: `Dr GL_ACCRUED_INT_RECEIVABLE` / `Cr GL_INC_LOAN_INT`.
   - Với kỳ trả nợ có `dueDate < targetDate` và chưa trả đủ (`PAID`): đánh dấu kỳ là `OVERDUE`, tính số ngày quá hạn `daysPastDue` và tính lãi phạt trên nợ gốc quá hạn (`150% × lãi trong hạn`).
4. **Tác vụ 4 — Chuyển Nhóm nợ tự động (Thông tư 31):**
   - Tự động cập nhật `Loan.loanGroup` (`1 → 2 → 3 → 4 → 5`) dựa trên `max(daysPastDue)`.
   - Nếu chuyển sang nhóm nợ xấu (`≥ 2`), ngừng hạch toán dự thu lãi nội bảng và chuyển theo dõi lãi dự thu sang ngoại bảng (chuẩn kế toán ngân hàng thực tế!).
5. **Tác vụ 5 — Xử lý Trade Finance (L/C & Nhờ thu D/A):**
   - **Phân bổ phí L/C (`Amort Charges = YES`):** Khi qua ngày cuối tháng, kết chuyển phần phí phân bổ tháng từ `Dr GL_UNEARNED_FEE` / `Cr GL_INC_LC_OPEN`.
   - **Hết hạn ngoại bảng L/C:** Nếu `targetDate > lc.contingentExpiryDate` (`Expiry + 15d`) và L/C còn dư ngoại bảng → tự động xuất toàn bộ ngoại bảng còn lại về `0` và chuyển trạng thái `EXPIRED_CLOSED`.
   - **Cảnh báo đáo hạn:** Sinh thông báo trên Dashboard cho BCT D/A đến `Maturity Date`, BCT đến `Tracer Date` và L/C sắp hết hạn trong 7 ngày.
6. **Tác vụ 6 — Ghi biên bản `EodRun` & Tăng `businessDate`:**
   - Lưu bản ghi `EodRun` (`fromDate`, `toDate`, `durationMs`, tổng lãi tiền gửi, tổng lãi vay, số khoản vay chuyển quá hạn, số L/C hết hạn, tổng số bút toán GL tạo ra) để giảng viên trình chiếu trực tiếp trên lớp!

---

## 5. Golden Test Cases (`tests/unit/eod.test.ts` & `scenarios/teller/`)

| Case ID | Mô tả kịch bản | Kiểm chứng kỳ vọng |
|---|---|---|
| `EOD-001` | Mở sổ tiết kiệm `ARREAR` `VND 100,000,000`, kỳ hạn 3 tháng (90 ngày), lãi suất `6%/năm` → Tua **Instant EOD** `+30 ngày` rồi `+60 ngày` (đến ngày đáo hạn) | Sau 30 ngày dự chi đúng `100M × 6% × 30 / 365 = 493,151 VND`; ngày đáo hạn tự động ghi có đúng tổng lãi 90 ngày vào CASA; `Σ Dr === Σ Cr`; thời gian chạy `< 1s` |
| `EOD-002` | Giải ngân hợp đồng vay `VND 120,000,000`, 12 tháng, `EQUAL_PRINCIPAL`, lãi suất `10%/năm` → Tua **Instant EOD** quá hạn kỳ #1 đúng `15 ngày` | Kỳ #1 chuyển trạng thái `OVERDUE`, `Loan.loanGroup` tự động tăng từ `1 → 2` (Cần chú ý), phát sinh lãi phạt quá hạn đúng công thức `150%`, hiển thị đỏ trên màn hình `CR-STAT` |
| `EOD-003` | Chạy `EOD` cho Lớp A (+30 ngày) trong khi Lớp B vẫn đang ở ngày hiện tại | `Classroom B` giữ nguyên `businessDate`, số dư và bảng lãi không bị thay đổi |
| `TT-001` | Nộp tiền mặt `VND 500,000,000` (trong hạn mức KSV) vs Rút tiền mặt `VND 800,000,000` (vượt hạn mức KSV) | Nộp 500M do KSV L2 duyệt xong; Rút 800M tự động chuyển `PENDING_L3` yêu cầu Giám đốc CN duyệt |
