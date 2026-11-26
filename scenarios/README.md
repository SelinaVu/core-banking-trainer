# Kịch bản Đào tạo & Dữ liệu Thực hành (`scenarios/`)

Thư mục này chứa các tình huống thực hành chuẩn hóa theo định dạng JSON, phục vụ cho **Scenario Loader**, **Smart Diff (Tra soát lỗi của KSV)** và **Auto-Grading Engine (Chấm điểm tự động)**.

## Phân loại thư mục
- `teller/`: Mở CIF, mở sổ tiết kiệm, giao dịch quầy, tra cứu sao kê, tình trạng trả nợ và chạy Instant EOD.
- `trade-finance/ttr/`: Chuyển tiền quốc tế doanh nghiệp (`OTC1/OTC2`) và cá nhân (`OTP1`).
- `trade-finance/import-collection/`: Nhờ thu trả ngay (`D/P`) và nhờ thu chấp nhận trả chậm (`D/A`).
- `trade-finance/import-lc/`: Phát hành L/C ký quỹ, tu chỉnh L/C, xử lý bộ chứng từ hợp lệ/bất hợp lệ theo UCP 600 và quyết toán.

## Quy ước cấu trúc file JSON kịch bản (`<module>-<code-id>.json`)

```json
{
  "id": "TF-TTR-001",
  "module": "TTR",
  "difficulty": "BASIC",
  "title": "Chuyển tiền quốc tế thanh toán hợp đồng nhập khẩu (OTC1 - SHA)",
  "businessDate": "2026-11-26",
  "promptVi": "Đề bài chi tiết hiển thị cho sinh viên...",
  "seed": {
    "customers": [],
    "accounts": [],
    "fxRates": []
  },
  "expected": {
    "transactionType": "OTC1",
    "requiresDirectorApproval": false,
    "fields": {},
    "glEntries": [],
    "swiftMessages": []
  },
  "rubric": {
    "maxScore": 100,
    "fieldWeights": {},
    "revertPenaltyPerRound": 5
  }
}
```
