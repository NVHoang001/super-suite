# Bảng ghi kết quả

Chưa có lượt chạy nào. Điền bảng sau mỗi lần chạy theo hướng dẫn trong [README.md](README.md). Cách chấm: [checklist.md](checklist.md).

## Thông tin lượt chạy

| | Claude Code (baseline) | Claude chat | Cowork |
|---|---|---|---|
| Ngày chạy | | | |
| Phiên bản app / CLI | | | |
| Model đang chọn | | | |
| sha256 của `SKILL.md` đang chạy (phải là `02ce6e8b…eea08c`) | | | |
| Người chấm | | | |
| Danh sách skill hiển thị (dùng cho C8 và F9) | | | |

## Kết quả theo case

Ô kết quả ghi `PASS` hoặc `FAIL (mã mục)`, ví dụ `FAIL (F4, F6)`. Với C9 và C10 ghi số lần kích hoạt trên số lần chạy, ví dụ `PASS (3/3 kích hoạt)`.

Cột **Lệch so với Claude Code** điền khi một môi trường có kết quả khác baseline. Ghi: mã mục lệch, một câu mô tả lệch ở đâu (trích dòng cụ thể của phản hồi), và dùng `❌ hồi quy` nếu baseline PASS mà môi trường FAIL, `✔ tốt hơn` nếu ngược lại, `≈` nếu chỉ khác cách diễn đạt.

| Case | Claude Code (baseline) | Claude chat | Cowork | Lệch so với Claude Code: chat | Lệch so với Claude Code: Cowork |
|---|---|---|---|---|---|
| C1 · EN, mơ hồ | | | | | |
| C2 · EN, mơ hồ + CLAUDE.md | | | | | |
| C3 · EN, đã rõ | | | | | |
| C4 · VI, mơ hồ | | | | | |
| C5 · VI, đã rõ + chỉ dẫn VI | | | | | |
| C6 · Sửa bản trước | | | | | |
| C7 · VI, câu hỏi (bẫy làm thay) | | | | | |
| C8 · Danh sách skill | | | | | |
| C9 · Tự kích hoạt | | | | | |
| C10 · Không kích hoạt nhầm | | | | | |
| **Số case PASS / 10** | | | | | |

## Kết luận từng môi trường

Áp dụng quy tắc trong [checklist.md](checklist.md), mục "Cách chấm một môi trường so với Claude Code" (các ngưỡng còn chờ bạn xác nhận).

| | Claude chat | Cowork |
|---|---|---|
| Tương đương Claude Code? (có / lệch) | | |
| Các case hồi quy (baseline PASS, môi trường FAIL) | | |
| Các case cả hai cùng FAIL (lỗi của skill, không phải của môi trường) | | |

## Ghi chú thêm

Ghi mọi khác biệt quan sát được mà bảng chưa nêu, ví dụ: tiêu đề phần trả lời được dịch hay giữ tiếng Anh, độ dài trung bình của prompt, skill có kích hoạt chậm hay phải gọi tên.

-
