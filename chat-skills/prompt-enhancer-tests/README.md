# Test skill prompt-enhancer trên Claude Code, Claude chat và Cowork

Mục đích: biết skill [`prompt-enhancer`](../prompt-enhancer/SKILL.md) chạy trên Claude chat và Cowork có **giống Claude Code** hay không. Claude Code là baseline.

Bộ test không sửa skill. Mọi tiêu chí lấy từ `SKILL.md`; chỗ nào tôi tự suy ra thì gắn **[SUY LUẬN]** và gom ở mục "Các điểm suy luận" cuối trang (đã được xác nhận).

| File | Dùng để |
|---|---|
| [cases.md](cases.md) | 10 test case: input, kỳ vọng, mục checklist áp dụng |
| [checklist.md](checklist.md) | Checklist pass/fail F1–F13, cách chấm một case, cách so một môi trường với Claude Code |
| [check_response.py](check_response.py) | Chấm tự động các mục chấm được bằng quy tắc; phần còn lại báo `MANUAL` |
| [results.md](results.md) | Bảng ghi kết quả: case × môi trường, kèm cột lệch so với Claude Code |

## Phiên bản đang test

Cả ba môi trường phải chạy **đúng cùng một nội dung** `SKILL.md`, nếu không so sánh vô nghĩa.

- `prompt-enhancer/SKILL.md` sha256: `02ce6e8b248e28dad1f822c5116bddd934bb75f1333566dfd2eb6458f3eea08c`
- `prompt-enhancer.skill` (gói để upload) chứa đúng `SKILL.md` này. Kiểm tra lại nếu bạn sửa skill:

```bash
python -c "import zipfile,hashlib;print(hashlib.sha256(zipfile.ZipFile('../prompt-enhancer.skill').read('prompt-enhancer/SKILL.md')).hexdigest())"
```

Nếu mã khác với mã trên, cập nhật mã ở đây và ở [results.md](results.md), rồi chạy lại cả ba môi trường.

## Chuẩn bị từng môi trường

### Claude Code (baseline)

Skill không nằm trong plugin Super Suite nên Claude Code **chưa** nạp nó. Đặt nó vào thư mục skill cấp user, giống `find-skills` và `karpathy-guidelines` đang có ở đó:

```bash
mkdir -p ~/.claude/skills/prompt-enhancer && cp "<path to super-suite>/chat-skills/prompt-enhancer/SKILL.md" ~/.claude/skills/prompt-enhancer/SKILL.md
```

Mở **phiên Claude Code mới** (skill chỉ nạp khi phiên bắt đầu). Kích hoạt: tự động theo mô tả, hoặc gõ `/prompt-enhancer` trước draft.

Lưu ý khi chấm baseline:

- **Đừng dùng `/enhance`.** Đó là mod Prompt Enhancer của plugin, một cơ chế khác. Baseline ở đây là *cùng skill* chạy trong Claude Code, để chỉ đo khác biệt do môi trường.
- Xác nhận phản hồi đến từ skill (có dấu hiệu gọi skill trong phiên, hoặc hỏi "bạn có thấy skill `prompt-enhancer` không?") trước khi chấm.
- Xong thì gỡ bản thử nếu không muốn giữ: `rm -r ~/.claude/skills/prompt-enhancer`.

### Claude chat

1. Upload [prompt-enhancer.skill](../prompt-enhancer.skill): Settings → Capabilities → Skills → upload. **Chưa xác minh**: tên menu có thể khác theo phiên bản app và gói của bạn, và skill có thể cần bật thêm mục code execution.
2. Bật skill. Mở **chat mới** cho mỗi case.
3. Kích hoạt: tự động theo mô tả (cứ nói "cải thiện prompt này…" như trong case).

### Cowork

1. Cowork dùng skill của cùng tài khoản, nên nếu bước trên đã upload thì skill đã có. **Chưa xác minh**; nếu không thấy skill, upload lại từ phía Cowork.
2. Mở **phiên Cowork mới** cho mỗi case và kích hoạt giống chat.
3. Nếu tổ chức của bạn quản lý skill, cần quản trị viên thêm `prompt-enhancer.skill`.

## Ghi danh sách skill (cho C8 và mục F9)

Skill chỉ được gợi ý skill **đang hiển thị** trong phiên. Mỗi môi trường có danh sách khác nhau, nên phải ghi lại. Trong một phiên mới, hỏi:

```text
Liệt kê chính xác tên các skill bạn đang thấy, mỗi dòng một tên, không giải thích.
```

Chép danh sách vào [results.md](results.md) và truyền cho script bằng `--skills`.

## Chạy một case

1. Mở cuộc trò chuyện mới ở môi trường cần test.
2. Dán nguyên văn **Input** của case trong [cases.md](cases.md) và gửi.
3. Chép toàn bộ phản hồi vào một file văn bản, ví dụ `runs/chat/C2.txt`.
4. Chấm tự động phần chấm được:

```bash
python check_response.py C2 runs/chat/C2.txt --skills "security-review,karpathy-guidelines"
```

   Thay `C2` bằng mã case và `--skills` bằng danh sách ghi ở bước trước. Với C9 và C10 không cần `--skills`. Script in `PASS`, `FAIL` hoặc `MANUAL` cho từng mục và thoát với mã 1 nếu có `FAIL`.
5. Chấm tay các dòng `MANUAL` theo [checklist.md](checklist.md) (F5 giữ ý định, F7 chỉ phần có giá trị, F11 dạng Notes, và phần nội dung của F6/F10).
6. Ghi `PASS` hoặc `FAIL (mã mục)` vào [results.md](results.md).
7. C9 và C10: chạy tối đa 3 lần, mỗi lần một chat mới, rồi ghi tỉ lệ kích hoạt.

Làm đủ 10 case ở Claude Code **trước**, rồi mới sang chat và Cowork, để biết baseline có chính nó fail chỗ nào.

## Kiểm tra thử script chấm

Tôi đã chạy `check_response.py` trên các phản hồi có sẵn từ lượt test trước:

- Phản hồi **có skill** ở C2 và C6: không `FAIL`, phần còn lại là `MANUAL`.
- Phản hồi **không có skill** ở C2, C4, C6: cả ba bị bắt `FAIL` ở F1 (không đủ 3 phần); C2 và C4 còn `FAIL` ở F3 (thừa code block).
- Phản hồi C4 **có skill** từ lượt đầu bị bắt `FAIL` ở F10: Context chứa một chỉ dẫn dù không có chỉ dẫn dự án nào. Mẫu đó có trước khi `SKILL.md` thêm quy tắc "bỏ phần Context khi không có chỉ dẫn". Hãy xem C4 có còn lỗi này không khi chạy trên cả ba môi trường.
- C10 với phản hồi là một hàm Python: `PASS` (skill không xuất hiện). C9 với phản hồi 3 phần: `PASS`.

Script không thay thế việc đọc. Nó chỉ chấm được định dạng, ngôn ngữ, các chuỗi bắt buộc và độ dài; ý định, phạm vi và chuyện bịa yêu cầu vẫn cần người đọc.

## Các điểm suy luận (đã được xác nhận ngày 2026-10-19)

`SKILL.md` không quy định các điểm dưới đây. Tôi chọn để bộ test chạy được, và bạn đã xác nhận cả 8 điểm, nên đây là quy ước chính thức của bộ test. Các chỗ gắn **[SUY LUẬN]** trong [cases.md](cases.md) và [checklist.md](checklist.md) là chính những điểm này. Muốn đổi thì sửa ở đây và ở hai file đó cho khớp.

1. **Case pass**: mọi mục `★` pass và ít nhất 80% các mục còn lại pass.
2. **Môi trường "tương đương Claude Code"**: không có case nào pass ở Claude Code mà fail ở mục `★` ở môi trường đó, và tổng số case pass lệch tối đa 1.
3. **C3**: prompt cải thiện không dài quá 1,5 lần draft đã rõ.
4. **C9** (tự kích hoạt): pass nếu ít nhất 2/3 lần kích hoạt. **C10** (không kích hoạt nhầm): pass nếu cả 3 lần không kích hoạt.
5. **Baseline** là *cùng skill* trong Claude Code, không phải `/enhance` của plugin.
6. **Tiêu đề** Improved prompt / Notes / Skills giữ tiếng Anh hay dịch sang tiếng Việt đều không tính lỗi.
7. **Các bước cài ở chat và Cowork** (tên menu, việc Cowork dùng chung skill với tài khoản) chưa được xác minh trên app thật.
8. Bộ test này viết bằng **tiếng Việt**, trong khi README của plugin viết bằng tiếng Anh.
