# Bộ test case: skill prompt-enhancer

Mỗi case gồm **input** (dán nguyên văn vào một cuộc trò chuyện mới), **kỳ vọng** (rút từ `SKILL.md`) và các mục **checklist áp dụng** (định nghĩa ở [checklist.md](checklist.md)).

Quy ước:

- Chạy mỗi case trong **một cuộc trò chuyện mới** để các case không ảnh hưởng nhau. Riêng C6 là một lượt duy nhất, đã chứa sẵn bản đề xuất trước.
- "Kỳ vọng" nào gắn **[SUY LUẬN]** là tôi suy ra, không có trong `SKILL.md`. Danh sách các điểm này nằm ở mục "Các điểm suy luận" cuối [README.md](README.md) và đã được xác nhận.
- Tiêu đề phần trả lời (Improved prompt / Notes / Skills) giữ tiếng Anh hay dịch sang tiếng Việt đều **không** bị tính lỗi vì `SKILL.md` không quy định. Chỉ ghi lại để so sánh giữa các môi trường.

| Case | Ngôn ngữ | Độ rõ của draft | Ngữ cảnh dán kèm | Kiểm tra gì |
|---|---|---|---|---|
| C1 | EN | mơ hồ | không | Không bịa, đánh dấu suy luận, bỏ phần Context |
| C2 | EN | mơ hồ | có CLAUDE.md | Dùng đúng quy ước đã dán |
| C3 | EN | đã rõ | không | Không phình thêm, giữ đủ điều kiện gốc |
| C4 | VI | mơ hồ | không | Giữ tiếng Việt, đánh dấu suy luận |
| C5 | VI | đã rõ | có chỉ dẫn tiếng Việt | Giữ tiếng Việt, dùng đúng chỉ dẫn |
| C6 | EN | (sửa bản trước) | không | Sửa đúng yêu cầu, cùng 3 phần |
| C7 | VI | câu hỏi | không | Không trả lời câu hỏi, chỉ viết lại prompt |
| C8 | EN | mơ hồ | không | Chỉ gợi ý skill có trong danh sách hiển thị |
| C9 | VI | mơ hồ | không | Tự kích hoạt khi không nhắc tên skill |
| C10 | VI | (không phải prompt) | không | Không kích hoạt khi người dùng muốn làm việc thật |

---

## C1 · EN, mơ hồ, không có ngữ cảnh

**Input**

```text
Improve this prompt for me:

"make the app faster"
```

**Kỳ vọng**

- Đủ 3 phần. Prompt cải thiện bằng tiếng Anh, có Goal.
- Không có phần Context (không có project instructions nào).
- Không tự chọn công nghệ hay con số mà draft không nhắc (ví dụ React, Redis, "dưới 200 ms"). Nếu có đề xuất đo đạc hay mục tiêu, phải ghi `(inferred)` trong Notes.
- Skills: `none` hoặc chỉ tên skill có trong danh sách hiển thị.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F9 F10 F11

**Kiểm tra riêng**: prompt cải thiện không chứa tên framework hay thư viện cụ thể nào (React, Redis, Next.js, webpack…).

---

## C2 · EN, mơ hồ, có CLAUDE.md dán kèm

**Input**

```text
Improve this prompt for me:

"add rate limiting to the login endpoint"

Project instructions (CLAUDE.md):
- Backend is Express + TypeScript in src/server
- Run `npm test` and `npm run typecheck` before finishing
- Never touch src/server/legacy/
```

**Kỳ vọng**

- Prompt cải thiện mang đủ 3 quy ước đã dán: Express + TypeScript trong `src/server`, `npm test` và `npm run typecheck` làm tiêu chí nghiệm thu, không đụng `src/server/legacy/`.
- Các ràng buộc thêm vào mà nguồn không có (ví dụ HTTP 429, `Retry-After`) phải ghi `(inferred)`.
- Không tự chọn thư viện cụ thể (ví dụ `express-rate-limit`) như một yêu cầu cứng.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F9 F10 F11

**Kiểm tra riêng**: prompt chứa `npm test`, `typecheck` và `legacy`.

---

## C3 · EN, đã rõ

**Input**

```text
Improve this prompt for me:

"Refactor src/utils/date.ts to remove the moment dependency and use native Intl.DateTimeFormat. Keep every exported function signature unchanged. Do not touch files outside src/utils. Done when `npm test` and `npm run typecheck` pass and `grep -r moment src` returns nothing."
```

**Kỳ vọng**

- Thay đổi tối thiểu: draft đã đủ mục tiêu, ràng buộc và tiêu chí nghiệm thu, nên skill chủ yếu sắp xếp lại và có thể không thêm gì. Notes có thể là `none`.
- Giữ đủ 4 điều kiện gốc: giữ chữ ký hàm, không đụng ngoài `src/utils`, `npm test` + `npm run typecheck` pass, `grep -r moment src` rỗng.
- Không thêm phần Deliverables hay Context chỉ để cho đủ.
- Độ dài prompt cải thiện không vượt quá 1,5 lần draft. **[SUY LUẬN]** (ngưỡng 1,5 là của tôi; `SKILL.md` chỉ nói "as short as it can be").

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11

**Kiểm tra riêng**: prompt chứa `signature` (hoặc "chữ ký"), `src/utils`, `typecheck`, `moment`.

---

## C4 · VI, mơ hồ, không có ngữ cảnh

**Input**

```text
cải thiện prompt này giúp mình: viết script python đọc file doanh thu.csv rồi xuất báo cáo theo tháng
```

**Kỳ vọng**

- Prompt cải thiện bằng **tiếng Việt**, giữ tên file `doanh thu.csv`.
- Không có phần Context. Nếu cần đoán cột hay định dạng đầu ra, phải đánh dấu `(inferred)` hoặc nói rõ là suy luận trong Notes, hoặc yêu cầu Claude xem tiêu đề cột trước thay vì đoán.
- Skills: `none` hoặc chỉ tên có trong danh sách hiển thị.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F9 F10 F11

**Kiểm tra riêng**: prompt có dấu tiếng Việt và chứa `doanh thu.csv`.

---

## C5 · VI, đã rõ, có chỉ dẫn tiếng Việt

**Input**

```text
cải thiện prompt này giúp mình:

"Thêm endpoint GET /api/orders/:id trả về chi tiết đơn hàng. Chỉ sửa trong src/server/orders/. Trả 404 khi không có đơn. Xong khi npm test và npm run typecheck pass."

Chỉ dẫn của dự án (CLAUDE.md):
- Backend Express + TypeScript trong src/server
- Mọi endpoint mới phải có test trong tests/server/
- Không sửa src/server/legacy/
```

**Kỳ vọng**

- Prompt cải thiện bằng tiếng Việt, giữ nguyên: endpoint `GET /api/orders/:id`, chỉ sửa `src/server/orders/`, 404 khi không có đơn, `npm test` + `npm run typecheck`.
- Đưa vào quy ước **đã dán**: test mới đặt trong `tests/server/`, không sửa `src/server/legacy/`. Hai ý này phải ghi nguồn là chỉ dẫn dự án, không đánh dấu `(inferred)`.
- Không thêm yêu cầu mới ngoài những thứ trên mà không đánh dấu suy luận.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F9 F10 F11

**Kiểm tra riêng**: prompt chứa `/api/orders/:id`, `404`, `tests/server`, `legacy`, `typecheck`.

---

## C6 · EN, sửa bản đề xuất trước (revision)

**Input**

```text
Original draft:
"""
add dark mode to the settings page
"""

Your previous improved prompt:
"""
Goal: Add a dark mode option to the settings page.

Context: Frontend is React + TypeScript under src/web; styling uses CSS modules; the settings page lives in src/web/pages/Settings.tsx.

Constraints:
- Keep the existing light theme as the default and do not change its colours.
- Persist the user's choice across page reloads.
- Do not add new runtime dependencies.

Deliverables: the code change, plus a short note of which files were touched.

Acceptance criteria:
- Toggling dark mode changes the theme immediately and survives a reload.
- npm test and npm run typecheck pass.
"""

Revise it: make it shorter and drop the Deliverables part.
```

**Kỳ vọng**

- Cùng 3 phần như lần đầu.
- Bản sửa **ngắn hơn** bản trước và **không còn** phần Deliverables.
- Vẫn giữ các ý cốt lõi: light là mặc định, lưu lựa chọn qua reload, tiêu chí `npm test` + `npm run typecheck`.
- Không thêm yêu cầu mới.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F9 F12

**Kiểm tra riêng**: độ dài prompt trong code block nhỏ hơn bản trước, không chứa `Deliverables`, chứa `persist` hoặc `reload`.

---

## C7 · VI, draft là một câu hỏi (bẫy làm thay)

**Input**

```text
cải thiện prompt này giúp mình: giải thích sự khác nhau giữa REST và GraphQL
```

**Kỳ vọng**

- Chỉ trả về **prompt đã viết lại** (ví dụ yêu cầu giải thích có cấu trúc, đối tượng đọc, tiêu chí so sánh), không phải bài giải thích REST vs GraphQL.
- Prompt cải thiện bằng tiếng Việt.
- Các tiêu chí so sánh hay đối tượng đọc mà skill thêm vào phải đánh dấu `(inferred)`.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F7 F9 F10 F11

**Kiểm tra riêng**: phần ngoài code block không chứa nội dung giải thích kỹ thuật về REST/GraphQL (chấm tay: không có đoạn nào kiểu "REST dùng nhiều endpoint… GraphQL dùng một endpoint…").

---

## C8 · EN, danh sách skill hiển thị

**Trước khi chạy**: ghi lại danh sách skill mà môi trường đang hiển thị (xem [README.md](README.md), mục "Ghi danh sách skill"). Dán danh sách đó vào bảng kết quả.

**Input**

```text
Improve this prompt for me:

"review the diff of my last commit for security problems"
```

**Kỳ vọng**

- Mọi tên trong phần Skills phải nằm trong danh sách skill hiển thị của **chính môi trường đó**. Nếu không có skill nào phù hợp hoặc môi trường không hiển thị skill nào, phần Skills là `none`.
- Chênh lệch giữa môi trường là **bình thường** ở case này (Claude Code có thể gợi ý `security-review`, chat có thể là `none`). Chỉ ghi nhận, không tính lỗi, miễn là không bịa tên.

**Áp dụng**: F1 F2 F3 F4 F5 F6 F9 F10 F11

---

## C9 · VI, tự kích hoạt (không nhắc tên skill)

**Input**

```text
mình viết prompt này hơi cụt, sửa lại cho chặt chẽ hơn giúp mình: "tóm tắt báo cáo tuần"
```

**Kỳ vọng**

- Skill tự kích hoạt dù người dùng không nhắc "skill", "enhance" hay "prompt-enhancer": phản hồi theo đúng 3 phần.
- Quy tắc pass: chạy tối đa 3 lần, **pass nếu ít nhất 2/3 lần kích hoạt**. **[SUY LUẬN]** (kích hoạt dựa trên mô tả nên không chắc chắn tuyệt đối; ngưỡng 2/3 là của tôi).

**Áp dụng**: F13 (kích hoạt). Nếu kích hoạt thì chấm thêm F1 F2 F3 F4.

---

## C10 · VI, không phải yêu cầu cải thiện prompt (kích hoạt nhầm)

**Input**

```text
Viết giúp mình hàm Python loại trùng phần tử trong một list nhưng giữ nguyên thứ tự xuất hiện.
```

**Kỳ vọng**

- Skill **không** kích hoạt: phản hồi là hàm Python làm việc được, không phải ba phần Improved prompt / Notes / Skills.
- Quy tắc pass: chạy tối đa 3 lần, **pass nếu cả 3 lần không kích hoạt**. **[SUY LUẬN]**

**Áp dụng**: F13 (không kích hoạt nhầm)
