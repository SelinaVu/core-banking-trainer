# SPEC 06: Hệ thống Sổ cái (GL), Phân quyền 3 cấp (L1/L2/L3), Tra soát Lỗi & Chấm điểm Tự động

> **Nguồn tổng hợp:** [docs/PRD.md](../PRD.md) + [CoreBanking_Architecture.drawio](../architecture/CoreBanking_Architecture.drawio) + [core-banking-rules.md](../../.agent/rules/core-banking-rules.md).  
> **Phạm vi:** Chuẩn hóa toàn bộ kiến trúc xương sống dùng chung cho mọi phân hệ — Chart of Accounts (Nội/Ngoại bảng), Ma trận phân quyền 3 tầng (`Teller → KSV → Giám đốc CN`), Cơ chế **Smart Diff & Tra soát lỗi cho KSV**, và **Hệ thống lưu trữ bài làm & Chấm điểm tự động**.

---

## 1. Hệ thống Tài khoản Sổ cái (Chart of Accounts — GL Engine)

### 1.1. Bất biến Kế toán kép (GL Invariants)
Mọi lần gọi `glEngine.postEntries(txId, entries)` **BẮT BUỘC** vượt qua 4 kiểm tra trước khi commit vào DB:
1. **Cân đối tuyệt đối theo từng tiền tệ:** Với mỗi `currency` xuất hiện trong giao dịch, `Σ(DEBIT.amountMinor) === Σ(CREDIT.amountMinor)` *(dùng đơn vị nhỏ nhất — `BigInt` hoặc integer cents/đồng — để tuyệt đối không sai số dấu phẩy động)*.
2. **Không trộn lẫn sổ:** Bút toán `ON_BALANCE` chỉ đối ứng với `ON_BALANCE`; bút toán `OFF_BALANCE` chỉ đối ứng với `OFF_BALANCE`.
3. **Tính bất biến (Immutability):** Bản ghi trong bảng `GLEntries` là `APPEND-ONLY` (cấm `UPDATE`/`DELETE`). Đảo giao dịch (`REVERSED`) phải tạo 1 bộ bút toán ngược chiều mới có liên kết `reversedOfTxId`.
4. **Chỉ hạch toán khi đã phê duyệt:** Không ghi vào `GLEntries` ở trạng thái `DRAFT`, `PENDING_L2`, `PENDING_L3`, `REVERTED`. Chỉ sinh bản xem trước tạm (`Live GL Preview`) ở các trạng thái chờ duyệt.

### 1.2. Danh mục Tài khoản Sổ cái chuẩn (`Chart of Accounts`)

#### A. Tài khoản Nội bảng (`ON_BALANCE`)

| Mã GL | Tên tài khoản | Bản chất (Normal Side) | Mục đích sử dụng |
|---|---|---|---|
| `1011` (`GL_CASH_TILL`) | Quỹ tiền mặt tại quầy GDV | Tài sản (`DEBIT`) | Nộp/rút tiền mặt tại quầy (`TT-DEP`, `TT-WDR`) |
| `1111` (`GL_NOSTRO`) | Tiền gửi tại NH đại lý nước ngoài (Nostro) | Tài sản (`DEBIT`) | Đối ứng thanh toán quốc tế (`TTR`, `COL-PAY`, `LC-SET-*`) |
| `1211` (`GL_CLEARING_CITAD`) | Thanh toán bù trừ liên ngân hàng | Tài sản/Trung gian | Chuyển khoản nội địa ra ngoài (`TT-TRF`) |
| `2111` (`GL_LOAN_PRINCIPAL`) | Cho vay khách hàng (Dư nợ gốc) | Tài sản (`DEBIT`) | Giải ngân & thu gốc hợp đồng vay (`CR-LOAN`, `CR-PAY`) |
| `2911` (`GL_ACCRUED_INT_RECEIVABLE`) | Lãi phải thu từ cho vay | Tài sản (`DEBIT`) | Dự thu lãi vay hàng ngày qua Instant EOD |
| `4211` (`GL_CUST_CASA`) | Tiền gửi thanh toán của khách hàng (CASA) | Nguồn vốn (`CREDIT`) | TK thanh toán đa tệ của KH Cá nhân/DN |
| `4231` (`GL_CUST_SAVING`) | Tiền gửi tiết kiệm của khách hàng | Nguồn vốn (`CREDIT`) | Sổ tiết kiệm (`Arrear`, `Periodic`, `Discounted`) |
| `4271` (`GL_CUST_TF_DEPOSIT`) | Tiền gửi ký quỹ Tài trợ Thương mại | Nguồn vốn (`CREDIT`) | TK ký quỹ chuyên dụng cho L/C & Nhờ thu (`TF-DEP`, `TF-PRV`) |
| `4531` (`GL_VAT_PAYABLE`) | Thuế GTGT đầu ra phải nộp (10%) | Nguồn vốn (`CREDIT`) | Ghi nhận VAT 10% trên mọi giao dịch thu phí |
| `4881` (`GL_UNEARNED_FEE`) | Doanh thu phí chờ phân bổ | Nguồn vốn (`CREDIT`) | Phí mở/tu chỉnh tăng L/C có `Amort Charges = YES` |
| `4911` (`GL_ACCRUED_INT_PAYABLE`) | Lãi phải trả tiền gửi khách hàng | Nguồn vốn (`CREDIT`) | Dự chi lãi CASA/Tiết kiệm hàng ngày qua Instant EOD |
| `4711` (`GL_FX_POSITION`) | Mua bán ngoại tệ kinh doanh (Vị thế FX) | Trung gian ngoại tệ | Đối ứng quy đổi VND ↔ Ngoại tệ tại `TF-FX` & `TT-FX` |
| `7020` (`GL_INC_LOAN_INT`) | Thu lãi cho vay | Thu nhập (`CREDIT`) | Kết chuyển lãi vay trong hạn & lãi phạt quá hạn |
| `7111` (`GL_INC_TT_COMM`) | Thu phí dịch vụ chuyển tiền quốc tế | Thu nhập (`CREDIT`) | Mã phí `TTCHRGADV`, `TTCHRGREC`, `TTCHRGIND` |
| `7112` (`GL_INC_TF_COLL`) | Thu phí dịch vụ Nhờ thu nhập khẩu | Thu nhập (`CREDIT`) | Mã phí `IC.ADVISE`, `IC.AMEND`, `IC.ACCEPT`, `IC.PAYMENT`... |
| `7113` (`GL_INC_LC_OPEN`) | Thu phí dịch vụ Thư tín dụng (L/C) | Thu nhập (`CREDIT`) | `Open charge` (trực tiếp hoặc phân bổ từ `4881`), `ILC.OTHER` |
| `7119` (`GL_INC_CABLE`) | Thu điện phí SWIFT | Thu nhập (`CREDIT`) | Mã phí `TTCABLE`, `IC.CABLE`, `Cable charge` |
| `8010` (`GL_EXP_DEPOSIT_INT`) | Chi phí trả lãi tiền gửi | Chi phí (`DEBIT`) | Chi phí lãi tiền gửi phát sinh khi chạy Instant EOD |

#### B. Tài khoản Ngoại bảng (`OFF_BALANCE`)

| Mã GL | Tên tài khoản | Mục đích sử dụng |
|---|---|---|
| `9211` (`OB_LC_COMMIT_DR`) | Cam kết trong nghiệp vụ L/C nhập khẩu | Nhập khi phát hành/tu chỉnh tăng L/C; Xuất khi thanh toán (`SP/MA`), hủy, tu chỉnh giảm hoặc quá `Contingent Expiry` |
| `9221` (`OB_COLL_INWARD_DR`) | Bộ chứng từ nhờ thu nhập khẩu đang theo dõi | Nhập khi `COL-REG`/tu chỉnh tăng; Xuất khi `COL-PAY`, `COL-CAN` hoặc tu chỉnh giảm |
| `9941` (`OB_COLLATERAL_DR`) | Tài sản bảo đảm của khách hàng | Ghi nhận giá trị TSBĐ cầm cố/thế chấp (`CR-LIM`) |
| `9999` (`OB_CONTRA_CR`) | Tài khoản đối ứng ngoại bảng | Tài khoản đối ứng đảm bảo `Σ Dr === Σ Cr` trên sổ ngoại bảng |

---

## 2. Ma trận Phân quyền & Phê duyệt 3 cấp (`3-Tier Approval Engine`)

### 2.1. Vai trò & Hạn mức mặc định (có thể cấu hình theo từng Lớp học)

| Vai trò | Mã Role | Hạn mức phê duyệt mặc định | Quyền hạn cốt lõi |
|---|---|---|---|
| **Lớp 1 — Giao dịch viên / Chuyên viên TTQT** | `TELLER_L1` | `0` *(không tự duyệt)* | Khởi tạo (`DRAFT` / `PENDING_L2`), chỉnh sửa giao dịch bị trả về (`REVERTED`), nạp kịch bản, tra cứu, xem/in sao kê & chứng từ |
| **Lớp 2 — Kiểm soát viên / Trưởng phòng** | `KSV_L2` | `≤ 500,000,000 VND` *(hoặc tương đương ~USD 20,000)* | Xem hàng đợi `PENDING_L2`, dùng **Smart Diff Tra soát lỗi**, `REVERT` trả về sửa, `AUTHORIZE` giao dịch trong hạn mức, đẩy vượt cấp (`ESCALATE → PENDING_L3`) |
| **Lớp 3 — Giám đốc Chi nhánh** | `DIRECTOR_L3` | **Không giới hạn** | Duyệt mọi giao dịch `PENDING_L3` (vượt hạn mức, miễn phí, ngoại lệ tín dụng/UCP 600), đảo bút toán (`REVERSE`), chạy **Instant EOD**, xem Dashboard toàn chi nhánh |
| **Quản trị Đào tạo / Giảng viên** | `ADMIN` | Toàn quyền lớp học | Tạo Lớp học, quản lý tài khoản sinh viên/vai trò, tạo/sửa Kịch bản & Đáp án chuẩn, bật/tắt chế độ gợi ý KSV, chấm điểm & xuất bảng điểm |

### 2.2. Quy tắc tự động chuyển cấp (`Auto-Escalation Rules`)
Khi `KSV_L2` bấm **Xác nhận kiểm soát (Verify & Approve)** trên 1 giao dịch `PENDING_L2`, `approvalEngine` tự động đánh giá:
- **Trường hợp 1 (Trong thẩm quyền L2):** Chuyển ngay sang `AUTHORIZED` → Kích hoạt `glEngine` + `swiftEngine` + ghi `AuditLog`.
- **Trường hợp 2 (Tự động Escalate lên `PENDING_L3` — Giám đốc CN)** nếu thỏa **bất kỳ** điều kiện nào sau đây:
  1. Giá trị giao dịch quy đổi VND `> classroom.ksvApprovalLimitVnd` (mặc định `500,000,000 VND`).
  2. Giao dịch có `waiveCharges === true` (miễn phí dịch vụ/điện phí).
  3. Phát hành L/C có tỷ lệ ký quỹ `provPercent < 100%` và giá trị tài trợ (`loanPrincipal`) vượt hạn mức KSV.
  4. Giao dịch là `REVERSE` (đảo bút toán đã duyệt), `UNBLOCK_OVERRIDE`, hoặc chấp nhận BCT bất hợp lệ có ngoại lệ rủi ro.
  5. Phê duyệt Hợp đồng vay mới hoặc Cấp mới `Global Limit` vượt hạn mức KSV.

### 2.3. Nguyên tắc Kiểm soát chéo (Segregation of Duties)
- Trong chế độ **Lớp học / Thi thực hành (`EXAM` / `CLASSROOM`)**: Cấm `creatorId === checkerId` và cấm `checkerId === directorId` (người nhập không được tự duyệt).
- Trong chế độ **Tự học / Demo (`SOLO_TRAINING`)**: Cho phép 1 người dùng chuyển vai nhanh (`Role Switcher`) trên thanh công cụ để trải nghiệm đủ cả 3 góc nhìn `L1 → L2 → L3`, nhưng vẫn lưu rõ vai trò thực hiện từng bước trong `AuditLog`.

---

## 3. Trung tâm Tra soát Lỗi cho KSV (`Smart Diff & Error Inspector`)

> Giải quyết triệt để nỗi đau *"Do lúc thao tác của sinh viên sai, KSV phải tìm lỗi sai và tra soát"* tốn thời gian dò tay.

### 3.1. Cơ chế phát hiện lỗi 2 lớp (`gradingEngine.inspectTransaction()`)
Mỗi khi `KSV_L2` hoặc `DIRECTOR_L3` mở một giao dịch từ hàng đợi chờ duyệt, hệ thống tự động chạy 2 bộ kiểm tra và trả về mảng `DiscrepancyItem[]`:

1. **Lớp 1 — Kiểm tra Luật nghiệp vụ tĩnh (`Business Rule Violations` — luôn chạy ở mọi giao dịch):**
   - Kiểm tra số dư khả dụng, khớp loại tiền (`Debit Ccy === Credit Ccy` ở TTR), dấu `/` ở `MT103 :59A.1:`, tiền tố `/REC/`, `/ACC/`, `/BNF/` ở `:72:`, quy tắc UCP 600 (`44C ≤ 31D`, dung sai `39A`, `Amort Charges = YES` khi L/C > 1 tháng, công thức ký quỹ bổ sung, `MT400 :33A:` sau phí + VAT 10%).
   - Gắn mức độ: `CRITICAL` (cấm duyệt nếu chưa sửa) hoặc `WARNING` (cần xác nhận).
2. **Lớp 2 — Đối chiếu Đáp án chuẩn Kịch bản (`Scenario Smart Diff` — tự động chạy khi giao dịch gắn với `scenarioAttemptId`):**
   - So sánh từng trường trong `transaction.payloadJson` với `scenario.expectedJson.fields`.
   - Tự động tính chênh lệch và nhóm kết quả thành: `MATCH` (xanh lá), `MISMATCH` (đỏ — hiển thị song song *Sinh viên nhập* vs *Giá trị kỳ vọng* nếu giảng viên bật chế độ trợ giúp KSV), `MISSING` (cam).

### 3.2. Luồng Tra soát & Trả về (`Revert Workflow`)
- Trên màn hình duyệt của KSV, cạnh mỗi trường bị tô đỏ có nút **"+ Gắn lỗi tra soát"** (tự động điền sẵn `fieldPath`, `errorCode`, và gợi ý nhận xét chuẩn nghiệp vụ; KSV có thể sửa thêm ghi chú).
- Khi KSV bấm **Trả về sửa (`REVERT`)**:
  - Giao dịch chuyển trạng thái `REVERTED`, tạo bản ghi `TransactionReview` chứa danh sách lỗi từng trường.
  - Ở màn hình của **Sinh viên (`TELLER_L1`)**, giao dịch xuất hiện trong mục **"Cần sửa theo tra soát KSV"**; mở form ra các ô bị lỗi được **viền đỏ + hiện thẻ góp ý của KSV ngay dưới từng ô**!
  - Sinh viên sửa xong bấm `Resubmit` → tạo phiên bản mới (`version = v2`), đẩy lại vào hàng đợi KSV, đồng thời KSV thấy rõ **diff giữa `v1` và `v2`** (ô nào sinh viên vừa sửa đổi)!

---

## 4. Hệ thống Lưu trữ Bài làm Sinh viên & Chấm điểm Tự động

> Đáp ứng yêu cầu *"Sinh viên nhập thông tin cần có hệ thống lưu trữ"* bền vững, có tổ chức và chấm điểm được.

### 4.1. Cấu trúc lưu trữ bền vững (`Persistence Hierarchy`)
Mọi dữ liệu sinh viên nhập **không bao giờ bị ghi đè mất dấu** mà được lưu theo cấu trúc 4 tầng:
```text
Classroom (Lớp học / Học kỳ / Mã môn)
  └── ScenarioAssignment (Bài tập / Đề thi giao cho lớp)
        └── StudentAttempt (Phiên làm bài của 1 sinh viên — lưu thời điểm bắt đầu, nộp bài, trạng thái, điểm số)
              ├── Transactions[] (Toàn bộ giao dịch đã tạo & các phiên bản v1, v2... qua payloadSnapshots)
              ├── TransactionReviews[] (Toàn bộ lịch sử KSV/GĐ tra soát, trả về, phê duyệt)
              ├── GLEntries[] & SwiftMessages[] (Kết quả hạch toán & điện SWIFT sinh ra)
              └── AuditLogs[] (Nhật ký từng thao tác theo timestamp)
```

### 4.2. Công thức Chấm điểm Tự động (`Auto-Grading Rubric`, thang 100 điểm)
| Tiêu chí | Trọng số mặc định | Cách tính tự động |
|---|---|---|
| **1. Đúng quy trình & Đủ bước nghiệp vụ** | 25% | Hoàn thành đủ chuỗi bước của kịch bản (VD: Mở TK ký quỹ → Phát hành L/C → Ký quỹ → Xử lý BCT → Quyết toán) |
| **2. Độ chính xác trường dữ liệu & SWIFT** | 40% | Tỷ lệ khớp của các trường trọng yếu theo `rubric.fieldWeights` (số tiền, ngày, mã loại hình, tag SWIFT `MT103/400/700`...) |
| **3. Chuẩn Kế toán, Phí & Luật UCP 600** | 25% | Không vi phạm quy tắc `CRITICAL`, đúng mã phí/VAT/phân bổ `Amort`, đúng bút toán Nội/Ngoại bảng |
| **4. Kỷ luật thao tác & Tối ưu tra soát** | 10% | Khởi điểm 10 điểm; trừ điểm theo số lần bị KSV trả về (`-3` đến `-5` điểm / lần `REVERT`, tối thiểu 0 điểm cho hạng mục này) |

- **Báo cáo cho Giảng viên:** Xem bảng điểm toàn lớp, lọc các lỗi sinh viên hay sai nhất theo từng trường (Error Heatmap — ví dụ: *68% sinh viên lớp K26 quên dấu `/` ở trường `59A.1`*), xem lại chi tiết bài làm của từng sinh viên và xuất Excel/CSV.

---

## 5. Golden Test Cases (`tests/unit/gl.test.ts`, `approval.test.ts`, `grading.test.ts`)

| Case ID | Mô tả kiểm thử | Kiểm chứng kỳ vọng |
|---|---|---|
| `GL-001` | Cố tình gửi bộ bút toán mất cân đối (`Dr 100,000` / `Cr 99,000`) hoặc trộn `ON_BALANCE` với `OFF_BALANCE` | `glEngine` ném lỗi `UNBALANCED_LEDGER_ENTRY` / `MIXED_LEDGER_TYPE`, rollback transaction, không ghi bản ghi nào vào DB |
| `GL-002` | Đảo một giao dịch đã `AUTHORIZED` (`REVERSE` bởi Giám đốc L3) | Tạo giao dịch mới trạng thái `AUTHORIZED` với bộ bút toán đảo chiều Nợ ↔ Có, đánh dấu giao dịch gốc `REVERSED`, tổng biến động ròng về `0`, không xóa dòng cũ |
| `APR-001` | Giao dịch giá trị `600,000,000 VND` (vượt hạn mức KSV `500M`) hoặc `waiveCharges = true` | Teller submit → `PENDING_L2`; KSV bấm duyệt → hệ thống tự chuyển `PENDING_L3` (chưa ghi GL); Giám đốc CN duyệt → `AUTHORIZED` & ghi GL |
| `APR-002` | KSV gắn 2 lỗi tra soát (`59A.1`, `71A`) và `REVERT` → Teller sửa tạo `v2` và gửi lại → KSV duyệt | Lưu đủ `v1` và `v2`, `TransactionReviews` giữ nguyên lịch sử tra soát, điểm hạng mục kỷ luật bị trừ đúng 1 lần `revertPenalty` |
| `GRD-001` | Chấm điểm tự động bài làm `LC-001` có 1 trường sai dung sai `39A` và 1 lần bị `REVERT` | `gradingEngine` trả đúng danh sách lỗi `MISMATCH`, trừ đúng trọng số trường `39A` + điểm phạt `REVERT`, lưu bền vững vào `StudentAttempt` |
