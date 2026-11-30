# QA Tester — Luật bắt buộc

Các luật này áp dụng mỗi khi agent thực hiện kiểm thử hệ thống (skill `qa-tester`).

1. **Báo cáo trước, sửa sau.** Trong lượt chạy QA, agent chỉ được: đọc mã nguồn, chạy lệnh kiểm thử, ghi file vào `qa-reports/` và `.agent/plugins/qa-tester/`. **Tuyệt đối không sửa** `src/`, `prisma/`, `tests/`, cấu hình dự án cho đến khi người dùng duyệt danh sách lỗi cần sửa (theo mã `BUG-xxx`).
2. **Không đụng dữ liệu thật.** Kiểm thử API / E2E luôn chạy trên bản sao DB `prisma/qa-test.db` (do `run-qa.sh` tạo lại mỗi lượt), không bao giờ dùng `prisma/dev.db`.
3. **Mỗi lỗi phải có bằng chứng.** Bằng chứng = log lệnh, test thất bại, phản hồi HTTP, hoặc file:dòng cụ thể. Không có bằng chứng → ghi vào mục "Cần xác nhận", không xếp là lỗi.
4. **Phân loại mức độ** theo thang: `CRITICAL` (sai sổ cái / vượt quyền / mất toàn vẹn dữ liệu), `HIGH` (sai nghiệp vụ, lỗ hổng bảo mật rõ), `MEDIUM` (sai lệch so với spec, edge case), `LOW` (chất lượng mã, cảnh báo).
5. **Báo cáo luôn có 2 bản**: `report.md` (người đọc) và `report.json` (máy đọc, theo `resources/report-schema.json`), cùng thư mục `qa-reports/<RUN_ID>/`.
6. **So sánh hồi quy:** Nếu có báo cáo trước đó trong `qa-reports/`, đánh dấu lỗi `NEW` / `STILL_OPEN` / `FIXED`.
7. Sau khi sửa (khi đã được duyệt), phải chạy lại QA và xuất báo cáo mới để xác nhận.
