# SPEC 01: Quản lý Khách hàng (CIF), Tài khoản & Sao kê (Account Statement)

> **Nguồn tổng hợp:** [docs/PRD.md](../PRD.md) + Khảo sát thực tế `corebankingtdt.vietvictory.vn` (`Teller Operation`) + [CoreBanking_Architecture.drawio](../architecture/CoreBanking_Architecture.drawio).  
> **Phạm vi:** Quản lý hồ sơ CIF Cá nhân & Doanh nghiệp, Chữ ký mẫu, mở/quản lý 5 nhóm tài khoản (CASA, Tiết kiệm, Ký quỹ TF, TK Vay, Nostro) và **phân hệ Sao kê tài khoản chuyên sâu (Account Statement)** — khắc phục triệt để điểm yếu chưa có sao kê ở hệ thống cũ.

---

## 1. Danh mục màn hình & Mã lệnh nhanh (Fastpath)

| Fastpath | Tên màn hình (Việt – Anh) | Đường dẫn chuẩn T24 | Quy ước mã |
|---|---|---|---|
| `CIF-IND` | Mở CIF Cá nhân *(Open Individual Customer)* | `Teller / Customer Management / Open Individual` | `1XXXXXX` (7 chữ số) |
| `CIF-CORP` | Mở CIF Doanh nghiệp *(Open Corporate Customer)* | `Teller / Customer Management / Open Corporate` | `2XXXXXX` (7 chữ số) |
| `CIF-ENQ` | Tra cứu & Hồ sơ 360° Khách hàng *(Enquiry Customer)* | `Teller / Customer Management / Enquiry` | Tìm theo CIF, CCCD/MST, Tên |
| `CIF-SIG` | Quản lý Chữ ký mẫu *(Signature Capture/Amend)* | `Teller / Signature Management` | Gắn với `Customer.id` |
| `ACC-OPEN` | Mở Tài khoản Thanh toán *(Open CASA Account)* | `Teller / Account Management / Open Account` | `101-CCY-XXXXXXXX` |
| `ACC-ENQ` | Tra cứu & Quản lý Tài khoản *(Enquiry / Block / Close)* | `Teller / Account Management / Enquiry` | Tìm theo Số TK, CIF, Loại |
| `TF-DEP` | Mở Tài khoản Ký quỹ TF *(Deposit Account For TF)* | `Trade Finance / Deposit Account For TF / Open` | `205-CCY-XXXXXXXX` |
| `STMT` | **Sao kê Tài khoản *(Account Statement)*** | `Report & Statement / Account Statement` | Xuất PDF / CSV / In A4 |

---

## 2. Phân hệ Quản lý Khách hàng (CIF & Signature)

### 2.1. `CIF-IND`: Khách hàng Cá nhân (`CustomerType = RETAIL`)
*(Ánh xạ chuẩn trường Temenos T24 kết hợp song ngữ Việt – Anh)*

| Trường (T24 Label) | Tên tiếng Việt | Kiểu / Giá trị | Bắt buộc | Quy tắc kiểm tra |
|---|---|---|---|---|
| `Customer ID` | Mã CIF | String (`1XXXXXX`) | Auto | Tự sinh duy nhất trong `classroomId` |
| `GB Short Name` | Tên viết tắt (không dấu) | String (max 35) | Có | Dùng hiển thị trên chứng từ & điện SWIFT `50K` |
| `GB Full Name` | Họ và tên đầy đủ | String | Có | Khớp CCCD/Hộ chiếu |
| `Doc Type` & `Doc ID` | Loại & Số giấy tờ định danh | `CCCD` \| `PASSPORT` | Có | Duy nhất trong cùng `classroomId`; CCCD đúng 12 chữ số |
| `Issue Date` / `Issue Place` | Ngày cấp / Nơi cấp | Date, String | Có | `Issue Date ≤ businessDate` |
| `Date of Birth` / `Gender` | Ngày sinh / Giới tính | Date, Enum | Có | Đủ 18 tuổi cho giao dịch tín dụng/chuyển tiền quốc tế |
| `Nationality` / `Residence` | Quốc tịch / Nơi cư trú | ISO-2 (mặc định `VN`) | Có | Phục vụ kiểm soát ngoại hối (TTR `OTP1`) |
| `GB Street` / `Town/Dist.` / `Country` | Địa chỉ liên hệ | String | Có | Bắt buộc chuẩn hóa cho điện `MT103 :50K:` |
| `Cell Phone` / `Email` | SĐT / Email | String | Có (`Phone`) | Validate định dạng số điện thoại |
| `Main Sector` / `SubSector` | Thành phần kinh tế | Enum | Có | VD: `200 - Individuals / Cá nhân` |
| `Account Officer` | Cán bộ QHKH | Select | Không | Mã cán bộ phụ trách |
| `Company Book` | Chi nhánh quản lý | Auto | Auto | Mặc định chi nhánh của `Classroom` (VD: `CHI NHANH TAN BINH`) |

### 2.2. `CIF-CORP`: Khách hàng Doanh nghiệp (`CustomerType = CORPORATE`)
Bổ sung các trường pháp lý bắt buộc cho doanh nghiệp (phục vụ mở L/C, Nhờ thu, TTR `OTC1/OTC2` và cấp hạn mức tín dụng):
- `Tax ID / Business Reg. No.`: Mã số thuế / Số ĐKKD (duy nhất trong `classroomId`, 10 hoặc 13 ký tự).
- `English Legal Name` & `English Address`: Tên và địa chỉ tiếng Anh chuẩn (tự động đồng bộ sang `MT700 :50:`, `MT103 :50K:`, `COL-REG 3.2/3.3`).
- `Legal Representative`: Người đại diện theo pháp luật (Họ tên, CCCD, Chức vụ).
- `Chief Accountant`: Kế toán trưởng (Họ tên, CCCD).
- `UBO (Ultimate Beneficial Owner)`: Chủ sở hữu hưởng lợi (phục vụ nhận thức AML/KYC cho sinh viên).
- `Main Industry` / `Industry`: Mã ngành kinh doanh (Xuất nhập khẩu, Sản xuất, Thương mại...).
- `Credit Rating` / `Risk Level`: Xếp hạng tín dụng nội bộ (`AAA` → `C`, `LOW / MEDIUM / HIGH`).

### 2.3. `CIF-SIG`: Quản lý Chữ ký mẫu (`Signature`)
- Cho phép tải ảnh chữ ký (hoặc vẽ nhanh trên canvas trong phòng lab), ghi rõ `Signing Authority` (`Chủ tài khoản`, `Kế toán trưởng`, `Ủy quyền`), `Effective Date`, `Status` (`ACTIVE` / `REVOKED`).
- Hiển thị pop-up đối chiếu chữ ký ngay tại các màn hình rút tiền mặt/chuyển khoản tại quầy.

---

## 3. Phân hệ Quản lý Tài khoản (`Accounts`)

### 3.1. Phân loại 5 nhóm tài khoản trong hệ thống

| `accountType` | Mã đầu TK | Tiền tệ hỗ trợ | Sinh lãi EOD? | Mục đích & Liên kết nghiệp vụ |
|---|---|---|---|---|
| `CASA` | `101` | `VND`, `USD`, `EUR`, `JPY` | Có (lãi KKH ~0.1–0.5%/năm) | Tài khoản thanh toán của KH Cá nhân/DN; nguồn thu phí, mua FX, nộp/rút/chuyển khoản |
| `SAVING` | `201` | `VND`, `USD` | Có (lãi có kỳ hạn) | Sổ tiết kiệm (`Arrear`, `Periodic`, `Discounted`) — chi tiết ở SPEC 02 |
| `TF_DEPOSIT` | `205` | `USD`, `EUR`, `JPY`, `VND` | Tùy cấu hình | **Tài khoản Ký quỹ chuyên dụng TF** (mở qua `TF-DEP`, nhận tiền từ `TF-PRV`, trích thanh toán L/C & Nhờ thu) |
| `LOAN_WORKING` | `301` | `VND`, `USD` | Không | Tài khoản giải ngân & thu nợ cho hợp đồng vay (SPEC 02) |
| `NOSTRO` | `901` | `USD`, `EUR`, `JPY` | Không | Tài khoản tiền gửi của ngân hàng tại NH đại lý nước ngoài (Seed sẵn: JP Morgan `CHASUS33`, Citibank `CITIUS33`, Deutsche Bank `DEUTDEFF`, MUFG `BOTKJPJT`) |

### 3.2. Các trường thông tin & Trạng thái Tài khoản
- **Trường chính:** `accountNo` (duy nhất), `customerId` (nullable cho `NOSTRO`), `accountType`, `categoryCode`, `productLine`, `currency`, `accountTitle`, `shortTitle`, `mnemonic`, `accountOfficer`, `branchCode`, `openDate`, `closeDate`.
- **Quản lý số dư (tính toán từ sổ cái bất biến, cache có khóa giao dịch):**
  - `ledgerBalance`: Số dư thực tế đã hạch toán (`AUTHORIZED`).
  - `blockedAmount`: Số tiền đang bị phong tỏa (tạm giữ khi giao dịch chờ duyệt hoặc lệnh `Block Account`).
  - `availableBalance = ledgerBalance - blockedAmount` *(mọi lệnh trích nợ kiểm tra trên `availableBalance`)*.
- **Trạng thái tài khoản (`AccountStatus`):**
  - `PENDING_APPROVAL` → `ACTIVE` → `BLOCKED_DEBIT` (khóa ghi nợ) / `BLOCKED_ALL` (khóa 2 chiều) → `CLOSED` (chỉ đóng khi `ledgerBalance === 0`, `blockedAmount === 0` và không còn giao dịch `PENDING`).

---

## 4. Phân hệ Sao kê Tài khoản (`STMT` — Nâng cấp trọng điểm)

> Khắc phục hoàn toàn điểm yếu *"Sao kê cũng chưa làm được"* của hệ thống Viet Victory.

### 4.1. Bộ lọc tra cứu
- `Account No.` hoặc `Customer ID` (cho phép chọn nhanh 1 hoặc tất cả tài khoản của khách hàng).
- `From Date` – `To Date` (mặc định từ đầu tháng đến `businessDate`).
- `Ledger Scope`:
  - `ON_BALANCE`: Sao kê tài khoản nội bảng (CASA, Ký quỹ TF, Tiết kiệm, Nostro).
  - `OFF_BALANCE`: **Sao kê cam kết ngoại bảng theo CIF / Hồ sơ TF** (hiển thị lịch sử nhập/xuất ngoại bảng của L/C và Nhờ thu NK — cực kỳ hữu ích cho đào tạo Trade Finance!).
- `Transaction Type Filter`: Tất cả / Teller / TTR / Collection / Import L/C / Loan / EOD Interest.

### 4.2. Cấu trúc Bảng Sao kê chuẩn Ngân hàng
1. **Phần đầu Sao kê (Statement Header):**
   - Thông tin Ngân hàng & Chi nhánh, Ngày in (`businessDate`), Thông tin Khách hàng (CIF, Tên, Địa chỉ), Số tài khoản, Loại tiền, Khoảng thời gian sao kê.
   - **4 chỉ số tổng hợp bắt buộc:**
     - `Số dư đầu kỳ (Opening Balance)` = tổng phát sinh trước `From Date`.
     - `Tổng phát sinh Nợ (Total Debit)` trong kỳ.
     - `Tổng phát sinh Có (Total Credit)` trong kỳ.
     - `Số dư cuối kỳ (Closing Balance)` = `Opening Balance + Total Credit - Total Debit` *(với TK Nguồn vốn/Tiền gửi khách hàng; đảo dấu công thức kiểm tra với TK Tài sản như Nostro/Vay)*.
2. **Phần chi tiết từng dòng bút toán (Statement Lines):**

| Cột | Ý nghĩa |
|---|---|
| `Value Date` | Ngày giá trị hạch toán |
| `Posting Date` | Ngày ghi sổ thực tế |
| `Transaction Ref` | Mã giao dịch (`TT/FT/TF/LD/EOD.YYDDD.XXXXX`) — **bấm vào mở ngay chi tiết chứng từ, điện SWIFT & lịch sử duyệt 3 cấp!** |
| `Description / Narrative` | Diễn giải đầy đủ (bao gồm số L/C, số hợp đồng, phí/VAT) |
| `Debit (Nợ)` | Số tiền ghi Nợ |
| `Credit (Có)` | Số tiền ghi Có |
| `Running Balance` | **Số dư lũy kế sau từng giao dịch** |

3. **Xuất tài liệu & Đối chiếu:**
   - Nút **In Sao kê (Print A4)** định dạng chuẩn ngân hàng (có chữ ký Giao dịch viên & Kiểm soát viên).
   - Nút **Xuất PDF** và **Xuất CSV/Excel** để sinh viên nộp bài báo cáo thực hành.

---

## 5. Phân quyền 3 cấp & Golden Test Cases

### Phân quyền 3 cấp
- **Lớp 1 (`TELLER_L1`):** Nhập mới CIF, Chữ ký, Mở/Đóng/Phong tỏa tài khoản, Xem & In Sao kê.
- **Lớp 2 (`KSV_L2`):** Duyệt mở CIF mới, duyệt mở/đóng/phong tỏa tài khoản, tra soát lỗi nhập liệu CIF (trùng CCCD/MST, thiếu tên tiếng Anh cho DN xuất nhập khẩu).
- **Lớp 3 (`DIRECTOR_L3`):** Duyệt mở khóa tài khoản đang bị phong tỏa đặc biệt (`UNBLOCK_OVERRIDE`) hoặc mở hạn mức tín dụng/ký quỹ ngoại lệ.

### Golden Test Cases (`tests/fixtures/` & `scenarios/teller/`)
| Case ID | Kịch bản | Kiểm chứng kỳ vọng |
|---|---|---|
| `CIF-001` | Mở Corporate CIF (`CÔNG TY TNHH XNK ABC`) + Mở TK CASA VND, CASA USD và TK Ký quỹ TF USD (`TF-DEP`) → KSV L2 duyệt | CIF có trạng thái `ACTIVE`, 3 tài khoản liên kết đúng CIF, `availableBalance = 0` |
| `CIF-002` | Mở CIF Cá nhân nhập trùng số CCCD đã tồn tại trong cùng lớp học | Rule Engine chặn ngay với mã lỗi `DUPLICATE_DOC_ID` |
| `STMT-001` | Thực hiện chuỗi 4 giao dịch trên TK USD: Nộp tiền `+50,000` → Ký quỹ L/C `-12,000` → Thu phí `-110` → Hủy/Đảo bút toán phí `+110` → Xuất Sao kê | `Opening = 0`, `Total Credit = 50,110`, `Total Debit = 12,110`, `Closing = 38,000`; `Running Balance` khớp từng dòng và khớp `Account.ledgerBalance` |
| `STMT-002` | Đóng tài khoản CASA còn số dư `100,000 VND` | Hệ thống chặn (`ACCOUNT_NON_ZERO_BALANCE`), chỉ cho đóng sau khi rút hết về `0` và được KSV duyệt |
