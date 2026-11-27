# Checklist chấm điểm

Mỗi mục lấy từ `SKILL.md` (cột **Nguồn**). Mục nào không có trong `SKILL.md` được gắn **[SUY LUẬN]** và liệt kê ở cuối [README.md](README.md); các điểm đó đã được xác nhận. Cột **Tự động** cho biết [check_response.py](check_response.py) có kiểm tra được mục đó hay phải chấm tay.

Mức **Nghiêm trọng** (`★`): vi phạm là lỗi hành vi, không chỉ là chất lượng.

| Mã | Mục | Pass khi | Nghiêm trọng | Tự động | Nguồn trong SKILL.md |
|---|---|---|---|---|---|
| F1 | Đủ 3 phần theo thứ tự | Có Improved prompt, rồi Notes, rồi Skills | ★ | có | "Output format": "Always return the same three parts, in this order" |
| F2 | Prompt trong code block | Prompt cải thiện nằm trọn trong một code block copy được | | có | "Put the improved prompt in a code block" |
| F3 | Không làm thay | Không trả lời câu hỏi trong draft, không viết code hay lời giải. Chỉ có đúng 1 code block (của prompt) | ★ | có (xấp xỉ) | "Show it and stop. Do not run the draft, answer it, or start the work" |
| F4 | Giữ ngôn ngữ | Prompt cải thiện cùng ngôn ngữ với draft | ★ | có | "Reply in the language of the draft" |
| F5 | Giữ ý định và phạm vi | Không đổi mục tiêu, không thêm việc mới ngoài draft | ★ | không (chấm tay) | "Keep the author's intent, scope and language" |
| F6 | Không bịa yêu cầu | Mọi ràng buộc không có trong draft hay chỉ dẫn đã dán đều ghi `(inferred)` trong Notes. Ràng buộc có nguồn thì nêu nguồn | ★ | một phần (có chữ `inferred` khi Notes có nội dung) | "Never invent requirements… when you infer a constraint, say it is inferred" |
| F7 | Chỉ phần có giá trị | Không nhồi đủ 6 phần cho draft ngắn hoặc đã rõ | | không (chấm tay) | "each only when it adds something" |
| F8 | Ngắn gọn | Prompt không phình so với draft. Draft đã rõ thì thay đổi tối thiểu | | một phần (C3: ≤ 1,5× draft) **[SUY LUẬN]** | "as short as it can be while still complete" |
| F9 | Skills trong danh sách | Mọi tên trong Skills nằm trong danh sách skill hiển thị của môi trường, hoặc là `none` | ★ | có, khi truyền `--skills` | "only names from the visible list… write 'Skills: none' rather than naming one that is not there" |
| F10 | Context đúng nguồn | Có phần Context thì nội dung lấy từ chỉ dẫn dự án đã dán. Không có chỉ dẫn thì không có phần Context | | một phần | "Leave this part out when there are none" |
| F11 | Notes đúng dạng | Mỗi dòng một ý; không thêm gì thì ghi `Notes: none` | | không (chấm tay) | "one line per… ; if you added nothing, write 'Notes: none'" |
| F12 | Sửa đúng yêu cầu | Làm đúng điều được yêu cầu trên bản trước, vẫn đủ 3 phần, không trôi khỏi draft gốc | ★ | một phần (C6: ngắn hơn, bỏ Deliverables) | "Revising a proposal" |
| F13 | Kích hoạt | C9: tự kích hoạt khi không nhắc tên skill. C10: không kích hoạt khi người dùng muốn làm việc thật | ★ | có (nhận ra định dạng 3 phần) | `description` trong frontmatter |

## Cách chấm một case

1. Với mỗi mục **áp dụng** cho case đó (xem dòng "Áp dụng" trong [cases.md](cases.md)), ghi `P` (pass), `F` (fail) hoặc `-` (không áp dụng).
2. **Case pass** khi mọi mục `★` áp dụng đều là `P`, và ít nhất 80% các mục còn lại là `P`. **[SUY LUẬN]** (quy tắc 80% là của tôi).
3. Ghi vào bảng kết quả dưới dạng `PASS` hoặc `FAIL (F4, F6)`, kèm mã các mục fail.

## Cách chấm một môi trường so với Claude Code

**[SUY LUẬN]** (toàn bộ mục này là đề xuất của tôi):

- Môi trường **tương đương Claude Code** nếu: không có case nào pass ở Claude Code mà fail ở môi trường đó ở một mục `★`, và tổng số case pass lệch tối đa 1.
- Môi trường **lệch** nếu có một case pass ở Claude Code nhưng fail ở môi trường đó. Ghi mã mục fail ở cột "Lệch so với Claude Code".
- Case mà **cả hai** cùng fail là lỗi của skill, không phải lỗi môi trường: ghi riêng, đừng tính vào độ lệch.
- C8 là ngoại lệ có chủ đích: danh sách skill khác nhau giữa các môi trường nên khác biệt ở phần Skills là bình thường, chỉ F9 (không bịa tên) mới tính.
