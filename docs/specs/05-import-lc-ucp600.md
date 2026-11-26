# SPEC 05: Nghiệp vụ Tín dụng Chứng từ Nhập khẩu (Import L/C — UCP 600)

> **Nguồn trích xuất:** [HDSD_CoreBanking_ImportLC.pdf](../references/HDSD_CoreBanking_ImportLC.pdf) (32 trang) + nâng cấp kiến trúc theo [docs/PRD.md](../PRD.md).  
> **Phạm vi:** Mở TK ký quỹ TF, Phát hành Import L/C (`MT700`, `MT740`), Ký quỹ phát hành, Tu chỉnh (`MT707`, `MT747`), Hủy L/C, Khai báo BCT hợp lệ/bất hợp lệ (`MT734`), Tu chỉnh/Hủy/Chấp nhận BCT (`MT799/999`), Mua FX & Ký quỹ bổ sung, Quyết toán thanh toán Sight / Mature Acceptance (`MT202`, `MT756`), Thu phí ký hậu/dịch vụ (`ILC.OTHER`).

---

## 1. Danh mục màn hình & Vòng đời Import L/C

```mermaid
flowchart TD
    Dep["0. Mở TK Ký quỹ TF (TF-DEP)"] --> Issue["1. Issue LC (MT700 / MT740 + Nhập Ngoại bảng)"]
    Issue --> Prov1["1b. Ký quỹ phát hành L/C (TF-PRV)"]
    Issue --> Amend["2. Amend LC (MT707 / MT747)"]
    Issue --> Cancel["3. Cancel LC (Xuất Ngoại bảng)"]
    Prov1 --> DocOk["4a. Register BCT Hợp lệ (No Discrepancies)"]
    Prov1 --> DocErr["4b. Register BCT Bất hợp lệ (MT734)"]
    DocErr --> DocRej["5a. Reject / Hủy BCT"]
    DocErr --> DocAcc["5b. Accept BCT (MT799/999 cho trả chậm)"]
    DocOk --> DocAcc
    DocOk --> TopUp["6. Spot FX (TF-FX) & Ký quỹ bổ sung (TF-PRV)"]
    DocAcc --> TopUp
    TopUp --> Settle["7. Settlement: Sight Payment / Mature Acceptance (MT202 + MT756 + Xuất Ngoại bảng)"]
```

| Fastpath | Tên màn hình (Việt – Anh) | Đường dẫn chuẩn T24 | Quy ước mã |
|---|---|---|---|
| `TF-DEP` | Mở & Tra cứu TK Ký quỹ TF *(Deposit Account For TF)* | `Trade Finance / Deposit Account For TF / Open & Enquiry` | Tự sinh số TK ký quỹ |
| `LC-ISS` | Phát hành L/C *(Issue LC)* | `Trade Finance / Import / Documentary Credit / Issue LC` | `TF-YYDDD-XXXXX` |
| `LC-ENQ` | Tra cứu L/C *(Enquiry LC)* | `Trade Finance / Import / Documentary Credit / Enquiry LC` | Tìm theo `REF No.`, `Applicant` |
| `LC-AMD` | Tu chỉnh L/C *(Amend LC)* | `Trade Finance / Import / Documentary Credit / Amend LC` | `TF-YYDDD-XXXXX.1` |
| `LC-CAN` | Hủy L/C *(Cancel LC)* | `Trade Finance / Import / Documentary Credit / Cancel LC` | Cùng số L/C |
| `LC-DOC-OK` | Khai báo BCT hợp lệ *(No Discrepancies)* | `.../Document Processing/Register/No Discrepancies` | `TF-YYDDD-XXXXX-01` |
| `LC-DOC-ERR` | Khai báo BCT bất hợp lệ *(Discrepancies — MT734)* | `.../Document Processing/Register/Discrepancies` | `TF-YYDDD-XXXXX-01` |
| `LC-DOC-AMD` | Tu chỉnh BCT *(Amend)* | `.../Document Processing/Amend` | `TF-YYDDD-XXXXX-01.1` |
| `LC-DOC-REJ` | Hủy / Từ chối BCT *(Reject)* | `.../Document Processing/Reject` | Khóa form, xác nhận hủy |
| `LC-DOC-ACC` | Chấp nhận BCT trả chậm *(Accept)* | `.../Document Processing/Accept` | Cập nhật `Maturity Date` |
| `LC-SET-SP` | Thanh toán L/C trả ngay *(Sight Payment)* | `.../Document Processing/Settlement/Sight Payment` | `MT202` + `MT756` |
| `LC-SET-MA` | Thanh toán L/C trả chậm *(Mature Acceptance)* | `.../Document Processing/Settlement/Mature Acceptance` | `MT202` + `MT756` |
| `TF-PRV` | Ký quỹ phát hành & bổ sung *(Provision Transfers)* | `Trade Finance / Import / Provision Transfers` | `FT-YYDDD-XXXXX` |
| `TF-FX` | Mua bán ngoại tệ thanh toán L/C *(Foreign Exchange)* | `Trade Finance / Foreign Exchange / Input` | `FX-YYDDD-XXXXX` |
| `TF-FEE` | Thu phí ký hậu / dịch vụ BCT (`LC`) | `Trade Finance / Collect Charges / Input` | `CH-YYDDD-XXXXX` |

---

## 2. Chi tiết các màn hình nghiệp vụ chính

### 2.0. `TF-DEP` — Mở Tài khoản Ký quỹ TF (`Deposit Account For TF`)
- `Customer ID` (Corporate CIF), `Category Code` (mặc định), `Currency` (USD/EUR...), `Account Name`, `Short Name`, `Account Mnemonic`, `Product Line` (mục đích ký quỹ L/C hoặc Nhờ thu), `Notes`.

---

### 2.1. `LC-ISS` — Phát hành L/C Nhập khẩu (4 Tabs)

#### Tab 1: `Main`
| # | Trường | Kiểu / Giá trị | Quy tắc nghiệp vụ |
|---|---|---|---|
| `TF No.` | Số L/C | Auto (`TF-YYDDD-XXXXX`) | Hệ thống tự sinh |
| `1` | `L/C Type` | Enum | • `ILCP`: L/C thanh toán ngay (Sight Payment)<br>• `ILCD`: L/C trả chậm (Deferred Payment)<br>• `ILCA`: L/C chấp nhận (Acceptance)<br>• `ILCM`: L/C hỗn hợp (Mixed Payment)<br>• `ILCS`: L/C thương lượng trả ngay<br>• `ILCU`: L/C thương lượng trả chậm |
| `2.1–2.3` | `Applicant ID / Name / Address` | FK (`Customer.id`) | Tự lấy từ Corporate CIF, cho phép sửa sang tiếng Anh khớp Đơn đề nghị mở L/C |
| `3` | `Currency Code / Amount` | Currency, Decimal | Trị giá L/C |
| `4.1–4.2` | `Tolerance Plus / Minus` (%) | Number | Dung sai tăng/giảm số tiền L/C (ánh xạ sang `39A`, VD: `+5/-5`) |
| `5`, `6`, `7` | `Issuing Date`, `Expiry Date`, `Expiry Place` | Date, Date, String | `Issuing Date` = ngày hiện tại; `Expiry Date > Issuing Date` |
| `8` | `Contingent Expiry` | Date (Auto) | **Tự động = `Expiry Date + 15 ngày`** (ngày Instant EOD tự xuất ngoại bảng nếu L/C hết hạn chưa thanh toán hết) |
| `9`, `10` | `Account Officer`, `Contract No.` | String | Mã CB bán hàng & Số hợp đồng ngoại thương |
| `11.2–11.3` | `Beneficiary Name / Address` | String | Người thụ hưởng (Nhà xuất khẩu) |
| `12.1–12.3` | `Advising Bank Code / Name / Address` | SWIFT BIC | NH thông báo thứ nhất (nhận trực tiếp `MT700`) |
| `13.1–13.4` | `Reimbursing Bank` (`Option A/B/D`, `Code`, `Name`, `Address`) | Optional | NH bồi hoàn (nếu có → dùng cho Tab `MT740`). Option `A` nhập BIC; `B/D` khóa BIC, nhập tên/địa chỉ |
| `14.1–14.4` | `Advise Through Bank` (`Option A/B/D`) | Optional | NH thông báo thứ hai (nếu có) |
| `15` | `Commodity` | Select | Tên hàng hóa |
| `16` | `Prov %` | Decimal (0–100) | Tỷ lệ ký quỹ phát hành L/C (VD: `10%`, `20%`, `100%`) |
| `17` | `Loan Principal` | Decimal | Số tiền tài trợ/hạn mức tín dụng (= `Amount × (1 - Prov%)` nếu không ký quỹ 100%) |

#### Tab 2: `MT700` (Điện phát hành L/C)
- **Tự động đồng bộ từ Tab `Main` (khóa chỉnh sửa):** `Receiving Bank` (`12.1`), `:20:` (Số L/C), `:31C:` (`Issuing Date`), `:31D:` (`Expiry Date & Place`), `:50:` (`Applicant`), `:59:` (`Beneficiary`), `:32B:` (`Currency & Amount`), `:39A:` (`Tolerance +/-`), `:53:` (`Reimbursing Bank`).
- **Các trường nhập tại Tab `MT700`:**
  - `:40A:` Form of Documentary Credit (mặc định `IRREVOCABLE`)
  - `:40E:` Applicable Rules (mặc định `UCP LATEST VERSION`)
  - `:39B:` Maximum Credit Amount (`NOT EXCEEDING`), `:39C:` Additional Amounts Covered
  - `:41D:` Available With (`Option A/B/D`, Bank) & `By` (`PAYMENT`, `ACCEPTANCE`, `DEF PAYMENT`, `MIXED PYMT`, `NEGOTIATION`) — **phải khớp với `L/C Type` ở Tab Main!**
  - `:42C:` Drafts At, `:42A:` Drawee, `:42M:` Mixed Payment Detail, `:42P:` Deferred Payment Detail
  - `:43P:` Partial Shipments (`ALLOWED`/`NOT ALLOWED`), `:43T:` Transhipment (`ALLOWED`/`NOT ALLOWED`)
  - `:44A:` Place of Taking in Charge, `:44E:` Port of Loading, `:44F:` Port of Discharge, `:44B:` Final Destination
  - `:44C:` Latest Date of Shipment (**bắt buộc `≤ Expiry Date`**), `:44D:` Shipment Period *(chỉ dùng 1 trong 2: `44C` hoặc `44D`)*
  - `:45A:` Description of Goods/Services, `:46A:` Documents Required, `:47A:` Additional Conditions
  - `:71B:` Charges, `:48:` Period for Presentation (mặc định UCP 600: `21` ngày sau ngày giao hàng), `:49:` Confirmation Instructions (`WITHOUT`/`CONFIRM`/`MAY ADD`), `:78:` Instructions to Paying/Accepting/Negotiating Bank.

#### Tab 3: `MT740` (Điện ủy quyền bồi hoàn — tùy chọn)
- `Generate MT740`: mặc định `NO`; chỉ chọn `YES` khi Tab `Main` đã khai báo `13.x Reimbursing Bank`.
- Tự động lấy: `Receiving Bank`, `:20:`, `:31D:`, `:59:`, `:32B:`, `:39A:`, `:40F:`, `:41A:`, `:42C:`, `:42A:`.
- Nhập: `:71A: Reimbursing Bank's Charge` (`CLM` — NH đòi bồi hoàn chịu [mặc định] | `OUR` — NH phát hành chịu) và `:72: Sender to Receiver Info`.

#### Tab 4: `Charges` (Thu phí phát hành L/C)
- `Waive Charges` (`NO`/`YES`), `Charge Remarks`, `VAT No` (auto).
- Gồm 2 dòng phí cố định: **`Cable charge`** (điện phí) và **`Open charge`** (phí dịch vụ phát hành L/C).
- `Charge Ccy` (có thể khác tiền tệ L/C), `Charge Acct` (auto theo CIF & `Charge Ccy`), `Charge Amt`, `Party Charged` (`A`/`B`/`AC`/`BC`, mặc định `A`).
- **Quy tắc phân bổ phí (`Amort Charges`):**
  - **Bắt buộc `YES`** đối với phí dịch vụ phát hành L/C nếu **thời hạn hiệu lực L/C > 1 tháng** (phân bổ thu nhập theo tháng khi chạy EOD).
  - Chọn **`NO`** nếu hiệu lực L/C `≤ 1 tháng` (ghi nhận thu nhập 1 lần).

---

### 2.2. `TF-PRV` — Ký quỹ đảm bảo phát hành & Ký quỹ bổ sung thanh toán L/C
- `Type`: `Letter of Credit`; nhập `LC/Coll No.` → tự động điền `Ordered by`, `Debit Currency`, `Debit Account` (TK ngoại tệ KH), `Credit Account` (TK ký quỹ TF của KH), ngày giao dịch.
- **Công thức ký quỹ phát hành:** `Provision Amount = LC Amount × Prov %`.
- **Công thức ký quỹ bổ sung khi thanh toán BCT (Mục 10.1 PDF):**
  $$\text{Ký quỹ bổ sung} = \text{Trị giá đòi tiền BCT} - (\text{Trị giá đòi tiền BCT} \times \text{Prov \%})$$
  - *Ví dụ trong PDF:* L/C `USD 120,000`, `Prov % = 10%`, BCT xuất trình `USD 20,000` → Phần ký quỹ sẵn có phân bổ cho BCT là `USD 2,000` → **Số tiền ký quỹ bổ sung = `USD 18,000`**.

---

### 2.3. `LC-AMD` (Tu chỉnh) & `LC-CAN` (Hủy L/C)
- **Tu chỉnh (`LC-AMD`):** Tự đánh số lần tu chỉnh `TF-xxxxx-xxxxx.1`, `.2`...
  - Tab `MT707`: sửa trường cho phép; nếu sửa trường khóa hoặc dài quá giới hạn → nhập vào `:79: Narrative, if amended`.
  - Tab `MT747`: bắt buộc soạn nếu lúc phát hành có `MT740` và nội dung tu chỉnh ảnh hưởng đến bồi hoàn (tăng/giảm tiền, gia hạn `31D`...); dùng `:77A: Narrative` nếu cần.
  - Tab `Charges`: **Tu chỉnh tăng tiền bắt buộc `Amort Charges = YES`**. Ngoại bảng tăng/giảm tương ứng chênh lệch trị giá L/C.
- **Hủy L/C (`LC-CAN`):** `Cancel/Close Date` = ngày hiện tại, `Contingent Expiry Date` = ngày hiện tại, `Cancel/Close Remark` → Tự động **xuất ngoại bảng toàn bộ số dư cam kết L/C còn lại** + thu phí hủy (nếu có).

---

### 2.4. Xử lý Bộ chứng từ (Document Processing — Tuân thủ UCP 600)

#### A. Khai báo BCT Hợp lệ (`LC-DOC-OK`)
- Tự gán mã thứ tự BCT sau số L/C (VD: `TF-xxxxx-xxxxx-01`).
- `1. Draw Type`: `CO` (auto, khóa).
- `27/28.1` Presentor Bank (NH xuất trình), `29` Presentor Ref. No., `2` Currency (auto), `3` Document Amount, `11` Booking Date (auto), `69.4` Docs Received Date, `38.1/39.1/40.1` danh mục chứng từ & số bản gốc/phụ, `69.3.1` Full docs amount.
- **`29. Trace Date` (Quy tắc UCP 600 Điều 14b):** Tự động tính **5 ngày làm việc của ngân hàng** kể từ ngày nhận BCT (`Docs Received Date`).

#### B. Khai báo BCT Bất hợp lệ (`LC-DOC-ERR` — `MT734`)
- Nhập tương tự `LC-DOC-OK`, bổ sung:
  - `33. Discrepancies`: Danh sách lỗi bất hợp lệ (hệ thống Next-Gen hỗ trợ Rule Engine tự kiểm tra tự động: vượt trị giá + dung sai `39A`, giao hàng sau `44C`, xuất trình sau `31D` hoặc quá `48` ngày sau ngày giao hàng, giao hàng từng phần khi `43P = NOT ALLOWED`...).
  - `69.5.1 Disposal of Docs`: Quyền định đoạt chứng từ (HOLD / RETURN / PREVINST / NOTIFY).
- **Tab `MT734` (Điện từ chối thanh toán):** Tự đồng bộ `:20:`, `:21:`, `:32A:` (Date & Amt of Utilization), `:73:` Charges Claimed, `:33A:` Total Amount Claimed, `:57A:`, `:72:`, `:77J:` Discrepancies, `:77B:` Disposal of Docs.

#### C. Tu chỉnh (`LC-DOC-AMD`), Hủy (`LC-DOC-REJ`) & Chấp nhận trả chậm (`LC-DOC-ACC`)
- **Accept trả chậm (`LC-DOC-ACC`):** Nhập `Maturity Date` & `Accept Remarks` → Soạn điện chấp nhận qua `TF-MSG` (`Documentary Credit`, `MT799` hoặc `MT999`, `:20:` Số L/C, `:21:` Ref NH xuất trình, `:79:` Nội dung chấp nhận).

---

### 2.5. Quyết toán Thanh toán L/C (`LC-SET-SP` / `LC-SET-MA`)
> **Thứ tự thao tác bắt buộc (Trang 28 PDF):** `Tab Main` → `Tab Charges` *(để tự tính số tiền thực chuyển)* → `Tab MT202` → `Tab MT756`.

1. **Tab `Main`:**
   - `1. Draw Type`: `Sight Payment` (`SP`) hoặc `Maturity Acceptance` (`MA`).
   - `3. Drawing Amount` (auto, khóa), `4. Value Date`, `20. Deposit Account` (TK ký quỹ ngoại tệ KH), `24. Amt DR from Acct` (= `Drawing Amount`).
   - `26. Nostro Account`: TK Nostro chi trả.
   - `27. Amount Credited`: tự động = `Drawing Amount - Tổng phí bên B (gồm VAT)` ở Tab `Charges`.
   - `30. Fully Utilised` (`NO` \| `YES`, mặc định `NO`):
     - `NO`: chỉ **xuất ngoại bảng bằng đúng `Drawing Amount`** (cho phép giao hàng/đòi tiền tiếp phần còn lại).
     - `YES`: **xuất hết toàn bộ số dư ngoại bảng còn lại của L/C** (kể cả phần dung sai/chưa dùng hết).
2. **Tab `Charges`:** Nhập phí thanh toán/điện phí/bất hợp lệ (`Party Charged` = `B` để trừ vào tiền thanh toán, hoặc `A` thu riêng từ KH).
3. **Tab `MT202`:** `:20:` (L/C + thứ tự BCT), `:21:`, `:32A:` (tự tính = `Amount Credited`), `:56A:`, `:57A:`, `:58A:`, `:72:`.
4. **Tab `MT756` (Thông báo bồi hoàn/thanh toán):** `Create MT756 = YES`, `:20:` (Ref NH nước ngoài), `:21:` (L/C + thứ tự BCT), `:32B:` (`Drawing Amount`), `:33A:` (`Value Date` + `Amount Credited`), `:53A:` (auto từ `Nostro Account`), `:54A:` (auto từ `57A` của `MT202`), `:72:`.
5. **Thu phí ký hậu / phí dịch vụ khác (`TF-FEE`):** `Transaction Type = LC`, chọn mã phí trong danh sách hoặc `ILC.OTHER`, `Charge For = A`, VAT 10%.

---

## 3. Định khoản Kế toán (GL Engine — Nội bảng & Ngoại bảng)

| Sự kiện (khi `AUT`) | Loại sổ | Bút toán Nợ (Dr) | Bút toán Có (Cr) | Số tiền |
|---|---|---|---|---|
| **Phát hành L/C (`LC-ISS`)** | `OFF_BALANCE` | `OB_LC_COMMIT_DR` (Cam kết bảo lãnh/L/C nhập khẩu) | `OB_CONTRA_CR` | `LC Amount × (1 + TolerancePlus%)` *(hoặc `LC Amount` theo cấu hình)* |
| **Phí phát hành (`Amort = YES`)** | `ON_BALANCE` | TK thu phí KH | TK Doanh thu chờ phân bổ (`GL_UNEARNED_FEE`) + `GL_VAT_PAYABLE` | Phân bổ hàng tháng sang `GL_INC_LC_OPEN` qua **Instant EOD** |
| **Ký quỹ phát hành / bổ sung (`TF-PRV`)** | `ON_BALANCE` | TK ngoại tệ KH | TK Ký quỹ TF KH (`Deposit Account`) | `Provision Amount` |
| **Tu chỉnh tăng / giảm L/C (`LC-AMD`)** | `OFF_BALANCE` | Tăng: `Dr OB_LC_COMMIT_DR / Cr OB_CONTRA_CR`<br>Giảm: `Dr OB_CONTRA_CR / Cr OB_LC_COMMIT_DR` | — | `|NewAmt - OldAmt|` |
| **Hủy L/C (`LC-CAN`) hoặc EOD qua `Contingent Expiry`** | `OFF_BALANCE` | `OB_CONTRA_CR` | `OB_LC_COMMIT_DR` | Toàn bộ số dư cam kết còn lại |
| **Quyết toán L/C (`LC-SET-SP` / `MA`)** | `ON_BALANCE` | TK Ký quỹ TF KH (`20. Deposit Account`) | TK Nostro (`26`) + TK Thu phí (`Party B`) + `GL_VAT_PAYABLE` | `Dr = Drawing Amt`; `Cr Nostro = Amount Credited` |
| **Quyết toán L/C (`LC-SET-SP` / `MA`)** | `OFF_BALANCE` | `OB_CONTRA_CR` | `OB_LC_COMMIT_DR` | `Drawing Amt` (`Fully Utilised = NO`) hoặc toàn bộ số dư còn lại (`YES`) |

---

## 4. Quy tắc UCP 600, Phân quyền 3 cấp & Tra soát (Next-Gen)

- **UCP 600 Rule Engine (tự động kiểm tra trên `LC-ISS` & `LC-DOC-*`):**
  1. `Latest Date of Shipment (44C) ≤ Expiry Date (31D)`.
  2. `Contingent Expiry === Expiry Date + 15 ngày`.
  3. `L/C Type` (`ILCP/ILCD/ILCA...`) phải nhất quán với `MT700 :41D By` và `42C/42P/42M`.
  4. Kiểm tra BCT xuất trình: `Document Amount ≤ LC Remaining × (1 + TolerancePlus%)`, `Shipment Date ≤ 44C`, `Docs Received Date ≤ min(31D, Shipment Date + Period 48)`, cảnh báo thời hạn `5 ngày làm việc` (`Trace Date`).
  5. Nếu `Expiry Date - Issuing Date > 30 ngày` → bắt buộc `Amort Charges = YES` cho `Open charge` (và khi tu chỉnh tăng tiền).
- **Phân quyền 3 cấp (3-Tier Approval):**
  - **Lớp 1 (`TELLER_L1`):** Soạn L/C, ký quỹ, nhập BCT, soạn điện & chứng từ.
  - **Lớp 2 (`KSV_L2`):** Tra soát từng tag `MT700/740/707/734/202/756` qua **Smart Diff**, duyệt các giao dịch trong hạn mức hoặc `Revert` kèm lỗi UCP 600 cụ thể.
  - **Lớp 3 (`DIRECTOR_L3` — Giám đốc Chi nhánh):** Bắt buộc phê duyệt (`PENDING_L3`) khi:
    - Phát hành L/C có `Prov % < 100%` (phát sinh rủi ro tín dụng / `Loan Principal > 0`) vượt hạn mức KSV;
    - Giá trị L/C hoặc số tiền thanh toán quy đổi vượt `KSV_L2_APPROVAL_LIMIT_VND`;
    - Chấp nhận BCT bất hợp lệ ngoại lệ hoặc miễn phí (`Waive Charges = YES`).

---

## 5. Golden Test Cases (cho `tests/fixtures/` & `scenarios/trade-finance/import-lc/`)

| Case ID | Mô tả kịch bản | Kiểm chứng kỳ vọng |
|---|---|---|
| `LC-001` | Phát hành `ILCP` `USD 120,000`, `Tolerance +5/-5%`, hiệu lực 90 ngày, `Prov % = 10%`, `MT740 = YES` → Ký quỹ phát hành `USD 12,000` | Escalation lên Giám đốc L3 (`Loan Principal = USD 108,000`); `Contingent Expiry = Expiry + 15d`; `Amort Charges = YES`; Ngoại bảng ghi có cam kết; TK Ký quỹ có `USD 12,000` |
| `LC-002` | Xuất trình BCT #1 hợp lệ trị giá `USD 20,000` trên `LC-001` → Ký quỹ bổ sung `USD 18,000` → Thanh toán `Sight Payment` (`Fully Utilised = NO`, phí bất hợp lệ = 0, phí bên B = `USD 50` + VAT `USD 5`) | Công thức ký quỹ bổ sung = `20,000 - (20,000 × 10%) = USD 18,000`; `Amount Credited = MT202 :32A: = MT756 :33A: = USD 19,945`; Ngoại bảng giảm đúng `USD 20,000` (còn `USD 100,000`) |
| `LC-003` | Xuất trình BCT #2 giao hàng trễ sau `44C` & vượt dung sai `39A` → Khai báo `Discrepancies` (`MT734`) | Rule Engine tự phát hiện 2 lỗi UCP 600; sinh điện `MT734` điền đầy đủ `:77J:` và `:77B:` |
| `LC-004` | Chạy **Instant EOD** tua ngày nghiệp vụ vượt quá `Contingent Expiry` (`Expiry + 15d`) trên L/C còn dư ngoại bảng | EOD tự động xuất toàn bộ cam kết ngoại bảng còn lại về `0` và phân bổ nốt doanh thu phí `GL_UNEARNED_FEE` |
