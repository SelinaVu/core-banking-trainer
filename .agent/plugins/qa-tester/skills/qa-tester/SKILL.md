---
name: qa-tester
description: >-
  Runs the 6-layer system test suite for the Core Banking Trainer (static checks, unit +
  coverage, build, API smoke, banking invariants, Playwright E2E), lists bugs with severity
  and evidence, and writes a Markdown + JSON bug report to qa-reports/<RUN_ID>/ BEFORE any fix.
  Use when the user asks to test / QA / kiểm thử / chạy kịch bản test / báo cáo lỗi / phase gate.
---

# QA Tester — Kiểm thử hệ thống 6 tầng

> Tuân thủ `../../rules/AGENTS.md`: **chỉ báo cáo, không sửa** cho đến khi người dùng duyệt.

## Các tầng kiểm thử

| # | Tầng | Công cụ | Nơi định nghĩa |
|---|------|---------|----------------|
| 1 | Tĩnh | `tsc --noEmit`, `prisma validate`, lint | `scripts/run-qa.sh` |
| 2 | Unit + coverage | Vitest (`tests/unit` của dự án) | `scripts/run-qa.sh` |
| 3 | Build | `next build` | `scripts/run-qa.sh` |
| 4 | API smoke | Node/tsx gọi HTTP vào dev server (DB sao chép) | `tests/api/api-smoke.ts` |
| 5 | Bất biến nghiệp vụ | Vitest (engine) + kiểm tra GL/phân quyền qua API | `tests/invariants/*.test.ts`, `tests/api/api-smoke.ts` |
| 6 | E2E giao diện | Playwright (Chromium) | `tests/e2e/*.spec.ts` |

Đường dẫn trên tương đối với thư mục plugin `.agent/plugins/qa-tester/`.

## Quy trình

1. **Chạy toàn bộ**: từ gốc repo
   ```bash
   bash .agent/plugins/qa-tester/scripts/run-qa.sh            # cả 6 tầng
   bash .agent/plugins/qa-tester/scripts/run-qa.sh 1 2 5      # chỉ một số tầng
   ```
   Script tạo `qa-reports/<RUN_ID>/logs/` và `summary.json` (exit code + thời gian từng tầng).
   Tầng 4 và 6 tự khởi động `next dev` ở cổng `3100` với `DATABASE_URL=file:./qa-test.db` (seed lại từ đầu).
2. **Đọc log** trong `qa-reports/<RUN_ID>/logs/` — mỗi test fail hoặc check `FAIL` là một ứng viên lỗi.
3. **Rà soát mã tĩnh bổ sung** cho phạm vi phase đang test (engine, API route, auth, cô lập `classroomId`)
   đối chiếu `docs/specs/*.md` và `.agent/rules/core-banking-rules.md`.
4. **Gộp & khử trùng lặp** lỗi, gán mã `BUG-001…`, mức độ, tầng, bằng chứng, file:dòng, cách tái hiện,
   kỳ vọng/thực tế, nguyên nhân nghi ngờ, hướng sửa đề xuất. Giả thuyết chưa chắc → mục "Cần xác nhận".
5. **Ghi báo cáo**: `qa-reports/<RUN_ID>/report.md` theo `resources/report-template.md`
   và `report.json` theo `resources/report-schema.json`. So với báo cáo gần nhất để đánh dấu NEW/STILL_OPEN/FIXED.
6. **Dừng và hỏi người dùng** duyệt những `BUG-xxx` nào được sửa. Không sửa trước khi có xác nhận.
7. Sau khi sửa: chạy lại bước 1 → xuất báo cáo mới.

## Thêm kịch bản test mới

- Engine/bất biến: thêm file `tests/invariants/<tên>.test.ts` (alias `@/` → `src/`).
- API: thêm hàm `check(...)` trong `tests/api/api-smoke.ts`.
- Giao diện: thêm `tests/e2e/<tên>.spec.ts`.
- Mỗi test nên ghi rõ tham chiếu spec (VD: `SPEC06 §2.3`) trong tên test.
