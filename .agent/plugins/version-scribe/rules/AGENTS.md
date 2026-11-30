# Version Scribe & Context Guard — Quy tắc toàn dự án

1. **Phản hồi cảnh báo đầy ngữ cảnh (`[CONTEXT_GUARD]`):**
   - Mọi cuộc hội thoại trong dự án `Core_banking` đều được hook `context-guard` đo dung lượng `transcript.jsonl` và số bước thực thi tự động trước mỗi lượt.
   - Khi nhận thông điệp hệ thống `[CONTEXT_GUARD YELLOW]`: Nhắc ngắn gọn người dùng ở cuối câu trả lời rằng cuộc hội thoại đã dùng ~70% ngân sách ngữ cảnh an toàn và nên chạy `/compact` sau khi chốt xong đầu việc hiện tại.
   - Khi nhận thông điệp hệ thống `[CONTEXT_GUARD RED]`: **Ưu tiên cảnh báo ngay đầu câu trả lời**, xuất kèm khung **Tóm tắt bàn giao ngữ cảnh** (Quyết định đã chốt • Hạng mục đã hoàn thành • Việc đang làm dở & file liên quan • Bước tiếp theo) và đề nghị người dùng gõ `/compact` trước khi bắt đầu tác vụ lớn mới.

2. **Hỗ trợ ghi chép Phiên bản & Product Roadmap:**
   - Hai tài liệu `docs/VERSION_LOG.md` và `docs/PRODUCT_ROADMAP.md` là nguồn tổng hợp tiến độ phiên bản phục vụ xây dựng lộ trình sản phẩm.
   - Không tự ý xóa lịch sử các phiên bản cũ trong `docs/VERSION_LOG.md`; chỉ bổ sung mốc mới hoặc cập nhật trạng thái thực tế đối chiếu với `docs/PRD.md`.
