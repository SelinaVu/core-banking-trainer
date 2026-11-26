# SPEC 04: Nghiệp vụ Nhờ thu Nhập khẩu (Inward Documentary Collection — D/P & D/A)

> **Nguồn trích xuất:** [HDSD_CoreBanking_NhoThuNhapKhau.pdf](../references/HDSD_CoreBanking_NhoThuNhapKhau.pdf) (24 trang) + nâng cấp kiến trúc theo [docs/PRD.md](../PRD.md).  
> **Phạm vi:** Trọn bộ vòng đời BCT Nhờ thu nhập khẩu (`D/P` trả ngay & `D/A` trả chậm): Khai báo (`MT410`), Tu chỉnh, Hủy, Chấp nhận hối phiếu (`MT412`), Mua bán ngoại tệ (`FX`), Ký quỹ (`Provision Transfer`), Thanh toán (`MT202` + `MT400` / `MT103`), Tra soát (`MT499/MT999`) và Thu phí tách rời.

---

## 1. Danh mục màn hình & Vòng đời Nhờ thu Nhập khẩu

```mermaid
flowchart LR
    Reg["1. Register BCT (MT410 + Nhập Ngoại bảng)"] --> Amd["2. Amend BCT (.1, .2 + ĐC Ngoại bảng)"]
    Reg --> Can["3. Cancel BCT (Xuất Ngoại bảng)"]
    Reg --> Acc["4. Accept D/A (MT412 + Maturity Date)"]
    Reg --> PayPrep["5a. Spot FX & 5b. Provision Transfer"]
    Acc --> PayPrep
    PayPrep --> Pay["5c. Payment (MT202 + MT400 / MT103 + Xuất Ngoại bảng)"]
    Reg -.-> Trace["6. Tra soát (MT499 / MT999) & Collect Charges"]
```

| Fastpath | Tên màn hình (Việt – Anh) | Đường dẫn chuẩn T24 | Quy ước mã giao dịch |
|---|---|---|---|
| `COL-REG` | Khai báo BCT Nhờ thu NK *(Register)* | `Trade Finance / Import / Documentary Collections / Register` | `TF-YYDDD-XXXXX` |
| `COL-ENQ` | Tra cứu BCT Nhờ thu NK *(Enquiry)* | `Trade Finance / Import / Documentary Collections / Enquiry` | Tìm theo `REF No.` |
| `COL-AMD` | Tu chỉnh BCT Nhờ thu NK *(Amend)* | `Trade Finance / Import / Documentary Collections / Amend` | `TF-YYDDD-XXXXX.1`, `.2`... |
| `COL-CAN` | Hủy BCT Nhờ thu NK *(Cancel)* | `Trade Finance / Import / Documentary Collections / Cancel` | Cùng `REF No.` |
| `COL-ACC` | Chấp nhận BCT D/A *(Accept)* | `Trade Finance / Import / Documentary Collections / Accept` | Cùng `REF No.` |
| `TF-FX` | Mua bán ngoại tệ TF *(Foreign Exchange / Input)* | `Trade Finance / Foreign Exchange / Input` | `FX-YYDDD-XXXXX` |
| `TF-PRV` | Ký quỹ thanh toán *(Provision Transfers)* | `Trade Finance / Import / Provision Transfers` | `FT-YYDDD-XXXXX` |
| `COL-PAY` | Thanh toán BCT *(Payments)* | `Trade Finance / Import / Documentary Collections / Payments` | `TF-YYDDD-XXXXX.1` (đợt TT) |
| `TF-MSG` | Soạn điện tra soát (`MT499` / `MT999`) | `Trade Finance / Free Format Message` | `FM-YYDDD-XXXXX` |
| `TF-FEE` | Thu phí liên quan BCT (`DP/DA`) | `Trade Finance / Collect Charges / Input` | `CH-YYDDD-XXXXX` |

---

## 2. Chi tiết các màn hình nghiệp vụ

### 2.1. `COL-REG` — Khai báo Bộ chứng từ Nhờ thu NK (3 Tabs)

#### Tab 1: `Main`
| # | Trường (T24 Label) | Kiểu / Giá trị | Bắt buộc | Quy tắc nghiệp vụ |
|---|---|---|---|---|
| `1` | `Collection Type` | `DP` \| `DA` | Có | `DP`: Nhờ thu trả ngay; `DA`: Nhờ thu trả chậm |
| `2.1` | `Remitting Type` | `A` \| `B` \| `C` | Có | • `A`: Nhập `2.2` SWIFT BIC → tự điền `2.3` tên & địa chỉ NH nhờ thu<br>• `B`: `2.2` bị khóa, nhập tên + chi nhánh ở `2.3`<br>• `C`: `2.2` bị khóa, nhập tên + địa chỉ đầy đủ ở `2.3` |
| `2.2–2.4` | `Remitting Bank No / Address / Ref` | String | Có (`2.3`, `2.4`) | Thông tin & số tham chiếu của Ngân hàng nhờ thu nước ngoài |
| `3.1–3.3` | `Drawee Cus No / Name / Addr.` | FK (`Customer.id`) | Có | Bên trả tiền (Nhà nhập khẩu — khách hàng của ngân hàng) |
| `4.1–4.3` | `Drawer Cus No / Name / Addr.` | String | Có (`4.2`, `4.3`) | Bên đòi tiền (Nhà xuất khẩu). **Bỏ qua `4.1 Drawer Cus No`** vì XK không có CIF tại NH thu hộ |
| `5`, `6` | `Currency`, `Amount` | Currency, Decimal | Có | Loại ngoại tệ & Trị giá đòi tiền của BCT |
| `7` | `Docs Received Date` | Date | Auto | Mặc định ngày nghiệp vụ hiện tại |
| `8` | `Maturity Date` | Date | Có | • `DP`: bằng `Docs Received Date`<br>• `DA`: `Docs Received Date + 30 ngày lịch` hoặc ngày đáo hạn trên hối phiếu |
| `9` | `Tenor` | String | Có | Kỳ hạn hối phiếu, mặc định `AT SIGHT` (với `DP`) hoặc `XX DAYS SIGHT / B/L DATE` (với `DA`) |
| `10` | `Tracer Date` | Date | Auto | Mặc định `Docs Received Date + 30 ngày lịch` |
| `11`, `12` | `Account Officer`, `Commodity` | Select | Có (`12`) | Chuyên viên bán hàng & Hàng hóa nhập khẩu |
| `13–16` | `Docs Code`, `No. of Originals`, `No. of Copies`, `Other Docs` | Array | Có | Danh sách chứng từ (Invoice, B/L, Packing List, C/O, Draft...), hỗ trợ `Add more` |
| `17–20` | `Instruction to Cus`, `Express No`, `Invoice No`, `Draft No` | String | Có (`19`) | Lưu ý cho KH, số chuyển phát nhanh, số Hóa đơn thương mại, số Hối phiếu |

#### Tab 2: `MT410` (Điện thông báo đã nhận BCT)
- Nhập tay 2 trường: `Create MT410` (`YES` \| `NO`) và `:72: Sender to Receiver Information`.
- Tự động lấy từ Tab `Main`: `:20: Sending Bank's TRN` (`TF-xxxxx-xxxxx`), `:21: Related Reference` (`2.4`), `:32: Currency Code, Amount`.

#### Tab 3: `Charges` (Thu phí thông báo)
- `Waive Charges`: `YES` \| `NO`
- `Charge Code`: `IC.ADVISE` (phí thông báo BCT), `IC.CABLE` (điện phí)
- `Charge Currency`, `Charge Acct`, `Charge Amt`, `Party Charged` (`A` / `AC` / `B` / `BC`)
- `Amort Charges`: **luôn chọn `NO`** (nhờ thu không phân bổ phí)
- `Charge Status`: mặc định `CHARGE COLLECTED`; `Tax Code`: `81 10% VAT on Charge`; `VAT No` tự sinh.
- *Lưu ý:* Phí có thể thu ngay tại màn hình này hoặc gom thu sau tại `TF-FEE` (`Collect Charges`).

---

### 2.2. `COL-AMD` — Tu chỉnh BCT Nhờ thu NK
- Gọi giao dịch theo `REF No.` → hệ thống tự đánh số lần tu chỉnh `TF-xxxxx-xxxxx.1`, `.2`...
- **Quy tắc ràng buộc quan trọng:**
  - Nếu tu chỉnh thay đổi kỳ hạn giữa `DP ↔ DA`: **cấm sửa trực tiếp**, bắt buộc `Cancel` BCT cũ và `Register` BCT mới.
  - Nếu tu chỉnh tăng/giảm `Amount`: hệ thống tự động sinh bút toán & phiếu **nhập ngoại bảng bổ sung** (`Tu chinh tang tien TF-xxxxx-xxxxx`) hoặc **xuất ngoại bảng phần giảm** (`Tu chinh giam tien TF-xxxxx-xxxxx`).
- Tab `Charges`: Mã phí `IC.AMEND` (phí tu chỉnh), `IC.CABLE` (điện phí).

---

### 2.3. `COL-CAN` — Hủy BCT Nhờ thu NK
- Tab `Main`: `Cancel Date` (mặc định ngày hiện tại), `Contingent Expiry Date` (mặc định ngày hiện tại), `Cancel Remark` (VD: `HUY DP TF-xxxxx-xxxxx`).
- **Tác động kế toán:** Tự động **xuất ngoại bảng toàn bộ giá trị còn lại** của BCT.
- Tab `Charges`: `IC.CANCEL`, `IC.CABLE`, `IC.OTHER`.

---

### 2.4. `COL-ACC` — Chấp nhận Thanh toán BCT Trả chậm (`DA`)
- Chỉ áp dụng cho BCT có `Collection Type = DA`.
- Tab `Main`: Cập nhật chính xác `Maturity Date` (ngày đến hạn thanh toán) và `Remarks` (`CHAP NHAN THANH TOAN DA TF-xxxxx-xxxxx`). *(Instant EOD sẽ theo dõi `Maturity Date` này để cảnh báo đến hạn thanh toán!)*
- Tab `MT412`: `Create MT412` (`YES` \| `NO`), `:32: Maturity Date` + Currency/Amount (auto), `:20:`, `:21:` (auto), `:72:`.
- Tab `Charges`: `IC.ACCEPT` (phí chấp nhận BCT D/A), `IC.CABLE`.

---

### 2.5. Quy trình 3 bước Thanh toán BCT Nhờ thu NK

#### Bước 5.1 — `TF-FX`: Hạch toán Bán ngoại tệ (nếu KH mua ngoại tệ từ VND)
- `Transaction Type`: `DP/DA`; `TF No.`: nhập `REF No.` → tự điền `Counterparty`.
- `Deal Date`, `Value Date` (mặc định ngày hiện tại), `Exchange Type` (mặc định `1`).
- **Thứ tự tính toán chuẩn:** `Buy Currency` (VND) → `Sell Currency` (USD) → `Sell Amount` → `Rate` → hệ thống tự tính `Buy Amount = Sell Amount × Rate` và tự điền `Debit Account` (TK thanh toán VND của KH), `Credit Account` (TK ngoại tệ/ký quỹ của KH).
- Diễn giải mẫu: `NH BAN USD20000*22800 THANH TOAN DP TF-xxxxx-xxxxx`.

#### Bước 5.2 — `TF-PRV`: Hạch toán Ký quỹ (`Provision Transfers`)
- `Transaction Type`: mặc định `ACPV Prov Transfer (FT)`.
- Nhập `LC/Coll No.` → tự điền `Ordered by`, `Debit Currency`, `Debit Account` (TK ngoại tệ KH), `Credit Account` (TK ký quỹ TF của KH), `Debit/Credit Date`.
- Nhập `Debit Amount` (= trị giá thanh toán BCT) → tự điền `Amount Debited`, `Amount Credited`.

#### Bước 5.3 — `COL-PAY`: Thanh toán BCT (4–5 Tabs, **tuân thủ đúng thứ tự nhập liệu**)
> **Thứ tự thao tác bắt buộc:** `Tab Main` → `Tab MT202` → `Tab Charges` → `Tab MT400` *(→ `Tab MT103` nếu có chỉ thị trả thẳng tài khoản người thụ hưởng)*.

1. **Tab `Main`:**
   - `1. Draw Type`: mặc định `SP` (áp dụng cả DP và DA).
   - `3. Drawing Amount`: mặc định toàn bộ trị giá BCT (cho phép sửa nhỏ hơn nếu thanh toán một phần).
   - `4. Value Date`, `5. Country Code` (quốc gia Bên đòi tiền).
   - `6. DR from Account`: mặc định Tài khoản ký quỹ của KH; `7. Amt DR from Acct` (= `Drawing Amount`).
   - `8. Nostro Acct`: chọn tài khoản Nostro thanh toán.
   - `11. Payment Remarks`: `THANH TOAN DP TF-xxxxx-xxxxx`.
   - `12. Create MT103`: `YES` chỉ khi BCT có chỉ thị thanh toán trực tiếp vào TK người thụ hưởng.
2. **Tab `MT202` (Điện thanh toán liên ngân hàng):**
   - `:20:` (`TF-xxxxx-xxxxx.1`), `:21:` (`Remitting Bank Ref`), `:32A:` (`Value Date`, `Ccy`, `Net Amount` tự tính sau khi nhập Tab Charges).
   - `:56A:` Intermediary Bank (`Option A/B/D`), `:57A:` Account With Institution, `:58A:` Beneficiary Bank, `:72:`.
3. **Tab `Charges` (Thu phí thanh toán):**
   - Mã phí: `IC.PAYMENT`, `IC.HANDLING`, `IC.CABLE`, `IC.OTHER`.
   - `Party Charged` thường là `B` (trừ vào tiền trả phía nước ngoài → thu nhập NH) hoặc `AC` (thu KH chuyển trả NH nước ngoài); `Amort Charges = NO`; `Tax Code = 81 10% VAT`.
4. **Tab `MT400` (Điện thông báo thanh toán):**
   - `Create MT400` (`YES`/`NO`), `:20:`, `:21:` (auto).
   - `:32A: Amount Collected`: trị giá gốc BCT (`Drawing Amount`).
   - `:33A: Proceeds Remitted`: `Value Date` + `Drawing Amount - Tổng phí bên B (gồm VAT 10%)`.
   - `:53A:` (auto từ `Nostro Acct`), `:54A:` (auto từ `57A` của `MT202`), `:71B:` (chi tiết phí bên B), `:72:`.
5. **Tab `MT103` (nếu `Create MT103 = YES`):**
   - `:20:`, `:32A.3:` (số tiền thực chuyển sau khi trừ phí + VAT), `:33B:` (`Drawing Amount`), `:50A:` (auto từ Drawee), `:56A:`, `:57A:`, `:59:` (auto từ Drawer — nếu thiếu địa chỉ phải quay lại `COL-AMD` tu chỉnh & duyệt trước!), `:70:`, `:71A:` (`OUR/BEN/SHA`), `:71F:` (hiện khi `BEN`), `:72:`.

---

## 3. Định khoản Kế toán (GL Engine — Nội bảng & Ngoại bảng)

| Sự kiện (khi `AUT`) | Loại sổ | Bút toán Nợ (Dr) | Bút toán Có (Cr) | Số tiền |
|---|---|---|---|---|
| **Đăng ký BCT (`COL-REG`)** | `OFF_BALANCE` | `OB_COLL_INWARD_DR` (Theo dõi BCT nhờ thu NK) | `OB_CONTRA_CR` (Đối ứng ngoại bảng) | `Amount` |
| **Tu chỉnh tăng tiền (`COL-AMD`)** | `OFF_BALANCE` | `OB_COLL_INWARD_DR` | `OB_CONTRA_CR` | `NewAmt - OldAmt` |
| **Tu chỉnh giảm tiền / Hủy (`COL-AMD` / `COL-CAN`)** | `OFF_BALANCE` | `OB_CONTRA_CR` | `OB_COLL_INWARD_DR` | `Phần giảm / Số dư còn lại` |
| **Bán ngoại tệ (`TF-FX`)** | `ON_BALANCE` | TK thanh toán VND KH (`Debit Acct`) / Vị thế ngoại tệ NH | Vị thế VND NH / TK ngoại tệ KH (`Credit Acct`) | `Buy Amt (VND)` / `Sell Amt (FCY)` |
| **Ký quỹ (`TF-PRV`)** | `ON_BALANCE` | TK ngoại tệ KH (`Debit Acct`) | TK ký quỹ TF KH (`Credit Acct`) | `Debit Amount` |
| **Thanh toán BCT (`COL-PAY`)** | `ON_BALANCE` | TK ký quỹ TF KH (`DR from Account`) | TK Nostro (`Nostro Acct`) + TK Thu phí (`Party B`) + TK VAT 10% | `Dr = Drawing Amt`; `Cr Nostro = Net Remitted` |
| **Thanh toán BCT (`COL-PAY`)** | `OFF_BALANCE` | `OB_CONTRA_CR` | `OB_COLL_INWARD_DR` | `Drawing Amount` |

---

## 4. Quy tắc Tra soát & Duyệt 3 cấp (Next-Gen)

- **Smart Diff cho KSV (`KSV_L2`):** Tự động cảnh báo nếu:
  - Nhập nhầm `4.1 Drawer Cus No` (lẽ ra để trống).
  - Cố gắng đổi `DP ↔ DA` trong màn hình `Amend`.
  - Chọn `Amort Charges = YES` (sai quy định nhờ thu).
  - Chênh lệch công thức `MT400 :33A:` hoặc `MT202 :32A:` so với `Drawing Amount - Phí bên B × 1.1`.
  - Chọn `Create MT103 = YES` nhưng thông tin Bên đòi tiền (`59`) chưa đủ tên/địa chỉ.
- **Escalation lên Giám đốc Chi nhánh (`DIRECTOR_L3`):** Kích hoạt khi `Waive Charges = YES` hoặc giá trị thanh toán BCT quy đổi vượt hạn mức KSV (`> KSV_L2_APPROVAL_LIMIT_VND`).
- **Tích hợp Instant EOD:** Khi tua nhanh ngày nghiệp vụ đến `Tracer Date` hoặc `Maturity Date` (BCT D/A đã Accept), hệ thống tự động đưa vào danh sách cảnh báo tra soát / đến hạn thanh toán trên Dashboard.

---

## 5. Golden Test Cases (cho `tests/fixtures/` & `scenarios/trade-finance/import-collection/`)

| Case ID | Mô tả kịch bản | Kiểm chứng kỳ vọng |
|---|---|---|
| `COL-001` | Đăng ký DP `USD 20,000` (`MT410 = YES`) → Tu chỉnh tăng lên `USD 30,000` (`.1`) → Tu chỉnh giảm xuống `USD 15,000` (`.2`) | Ngoại bảng tăng `+20,000` → `+10,000` → `-15,000`, số dư ngoại bảng còn đúng `USD 15,000` |
| `COL-002` | Thanh toán toàn phần DP `USD 20,000`: Mua FX tỷ giá `22,800` → Ký quỹ `USD 20,000` → Thanh toán (`IC.PAYMENT USD 30`, `IC.CABLE USD 10`, `Party B`, VAT 10%) | `FX Buy Amt = VND 456,000,000`; `MT400 :32A: = USD 20,000`, `:33A: = MT202 :32A: = USD 19,956` (`20,000 - 44`); Ngoại bảng xuất hết về `0` |
| `COL-003` | Đăng ký DA `USD 25,000` kỳ hạn 60 ngày → Chấp nhận (`MT412`, `Maturity Date = +60d`) → Chạy **Instant EOD** tua đến ngày đáo hạn → Thanh toán | EOD phát sinh cảnh báo đáo hạn đúng ngày; `MT412` ghi đúng `Maturity Date`; thanh toán xuất ngoại bảng & cập nhật Sao kê |
| `COL-004` | Hủy BCT DP `USD 12,000` chưa thanh toán (`COL-CAN`), thu phí `IC.CANCEL` (`Party A`) | Ngoại bảng xuất `USD 12,000` về `0`, TK KH bị trừ phí hủy + 10% VAT |
