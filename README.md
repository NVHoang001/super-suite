# Claude Super Suite (`super-suite`) v1.0.4

Một plugin Claude Code gồm chín mod về năng suất và an toàn, chạy trên bốn engine dùng chung một bộ định tuyến sự kiện, một lớp lưu trạng thái, một bộ cấu hình và một giao diện.

| Engine | Các mod |
| --- | --- |
| A · An toàn không gian làm việc | Blast Radius, Collision Guard |
| B · Giữ token và ngữ cảnh | Cache Keeper, Context Health, Auto Handoff |
| C · Thực thi và tiến độ | Plan Progress (kèm thanh tiến độ gọn), Next Steps |
| D · Trí tuệ nhận thức | Prompt Enhancer, Assumption Tracker, Self-Critique |

Id của plugin là `super-suite`. Claude Code giữ riêng mọi tên plugin bắt đầu bằng `claude-` cho plugin của Anthropic và từ chối tên `claude-super-suite`, nên "Claude Super Suite" chỉ là tên hiển thị.

Yêu cầu: engine Claude Code phiên bản 2.1.299 trở lên. Bản đó có trong tab Code của ứng dụng Desktop và tiện ích VS Code (2.1.300). Nếu CLI npm của bạn cũ hơn, chạy `claude update`.

## Bạn sẽ thấy gì

**Thanh phía trên ô nhập prompt** (tab Code của Desktop và trong terminal):

```
[Cache 54m] [Ctx 22%] [Safety OK] [Assumptions: 0]
[Enhance] [Handoff] [Critique] [Assumptions] [Panel]
[Audit ✓] [Research ✓] [Plan ●] [Build ○] — 50%  Implementing the router
```

Mọi giá trị đều là số đo thật, không có giá trị giả. Mục Cache chỉ đếm ngược khi biết TTL (từ engine, từ cấu hình của bạn, hoặc từ một lần cache trúng đã quan sát được). Nếu không, nó hiện tuổi của cache (`Cache 3m00s old`). Hàng tiến độ chỉ hiện khi đang có tác vụ chạy. Dưới 64 cột, nhãn được rút gọn (`C 54m`, `Enh`, `Asm`). Từ 110 cột trở lên ở chế độ compact, số đo và nút bấm nằm chung một hàng. Thanh tự nhường chỗ khi có khảo sát cần không gian. Thu gọn bằng nút `[-]` của thanh, hoặc ẩn bằng `/suite band off`.

Khi thanh đang giữ focus (bấm vào nó, hoặc nhấn ctrl+x rồi tab), các phím tắt sau dùng được: `e` Enhance, `h` Handoff, `c` Critique, `0` Assumptions, `p` Panel. Plugin không gán phím tắt toàn cục nào, nên Ctrl+X, Tab và phím tắt của trình soạn thảo vẫn hoạt động như cũ.

**Bảng Super Suite** (mở bằng `/suite panel` hoặc nút Panel) có các màn hình: Overview, Assumptions, Enhance, Critique, Handoff, Safety, Next steps và Settings.

**Hộp thoại xác nhận.** Blast Radius và Collision Guard hỏi qua hộp thoại câu hỏi của chính engine. Sau khi bạn trả lời, bước kiểm tra quyền thông thường của engine vẫn chạy. Plugin không bao giờ thay thế bước đó và không bao giờ trả lời hộ bạn.

## Lệnh slash

Các lệnh này cũng dùng được trên những giao diện không vẽ UI của plugin.

| Lệnh | Tác dụng |
| --- | --- |
| `/suite` | Bảng điều khiển dạng chữ: số đo, tiến độ, các giả định đang chờ, các bước tiếp theo mới nhất |
| `/suite panel` | Mở bảng Super Suite |
| `/suite config` | Liệt kê mọi tính năng theo nhóm (bật/tắt, tên ngắn, tác dụng, dự án này có đặt riêng không) và mọi tuỳ chọn. `/suite config set <tuỳ chọn> <giá trị>` đổi một tuỳ chọn |
| `/suite on\|off <tính năng…\|all>` | Bật hoặc tắt tính năng cho mọi dự án. Tên ngắn: blast, collision, cache, context, handoff, progress, next, sound, enhance, assumptions, critique |
| `/suite on\|off <tính năng…\|all> here` | Như trên nhưng chỉ cho dự án này: áp dụng ngay, giữ cho các phiên sau trong dự án, và ưu tiên hơn giá trị chung |
| `/suite cleanup` | Chuyển các file của chính suite cũ hơn `dataRetentionDays` (mặc định 30) vào thùng rác ngay: ảnh chụp phiên, bản ghi Collision Guard, handoff cũ. Lệnh này cũng tự chạy mỗi ngày một lần; handoff mới nhất, handoff đang armed và cài đặt dự án được giữ lại |
| `/suite reset <tính năng…\|all>` | Bỏ cài đặt riêng của dự án này, để tính năng theo giá trị chung trở lại |
| `/suite band on\|off` | Hiện hoặc ẩn thanh |
| `/enhance [bản nháp]` | Cải thiện bản nháp trong ô nhập, hoặc đoạn chữ bạn truyền vào, và chỉ hiện bản xem trước |
| `/enhance apply` · `submit` · `revise <thay đổi>` · `discard` | Đưa đề xuất vào ô nhập để sửa · gửi đi · chỉnh lại · bỏ |
| `/autohandoff go` | Viết handoff mới, rồi hỏi có xoá hội thoại và tiếp tục bằng handoff đó không (nút **Handoff & continue** của thanh, hiện khi ngữ cảnh vượt ngưỡng handoff) |
| `/autohandoff` | Viết file handoff tóm tắt và "armed" nó: phiên mới tiếp theo trong dự án này sẽ bắt đầu cùng với nó. Prompt đầu tiên ở đó mang toàn bộ handoff, đường dẫn file và thư mục gốc dự án; system prompt giữ một dòng trỏ tới file để thông tin còn lại sau khi hội thoại bị nén |
| `/autohandoff clear` | Hỏi xác nhận, rồi xoá hội thoại và tiếp tục với handoff đính kèm |
| `/autohandoff arm` | Armed lại handoff mới nhất cho phiên mới tiếp theo (một lần, trong 24 giờ); prompt đầu tiên bạn gõ sẽ mang nó, kể cả sau `/clear` hay một lệnh slash |
| `/autohandoff load [đường dẫn]` | Nạp một handoff (mặc định là bản mới nhất của dự án này) vào phiên hiện tại |
| `/critique` · `/critique fix` · `/critique dismiss` | Phê bình câu trả lời đáng kể gần nhất · áp dụng Quick Fix đã duyệt · bỏ phê bình |
| `/assumptions` | Liệt kê các giả định đang theo dõi |
| `/assumptions approve N` · `reject N [lý do]` · `revise N <nội dung>` · `correct N` · `add <nội dung>` | Duyệt một giả định · gửi lời đính chính có chủ đích · thêm giả định của riêng bạn |
| `/progress` | Hiện tiến độ |
| `/progress <giai đoạn> done\|skip\|active\|blocked\|pending\|auto` · `/progress reset` | Đặt tay trạng thái một giai đoạn · đặt lại tiến độ |

## Cài đặt

Repo này chỉ chứa thư mục plugin. Claude Code cài plugin qua một marketplace, nên bạn cần một thư mục marketplace bao quanh plugin. Cách làm:

1. Tạo một thư mục bất kỳ, ví dụ `super-suite-marketplace`, rồi clone repo này vào bên trong để có thư mục con `super-suite`.

   ```bash
   git clone https://github.com/NVHoang001/super-suite.git super-suite-marketplace/super-suite
   ```

2. Trong `super-suite-marketplace`, tạo file `.claude-plugin/marketplace.json` với nội dung:

   ```json
   {
     "name": "super-suite-local",
     "owner": { "name": "Hoagn" },
     "plugins": [
       {
         "name": "super-suite",
         "source": "./super-suite",
         "description": "Chín mod về năng suất và an toàn cho Claude Code."
       }
     ]
   }
   ```

3. Thêm marketplace và cài plugin:

   ```bash
   claude plugin marketplace add "<đường dẫn tới super-suite-marketplace>"
   ```

   ```bash
   claude plugin install super-suite@super-suite-local --scope user
   ```

Plugin được đọc thẳng từ thư mục `super-suite` bên trong marketplace, nên không có bản sao nào cần đồng bộ. `claude plugin list` hiện điều này ở dòng `Read from:`. Desktop, VS Code và CLI đều nạp chung một bản cài ở phạm vi người dùng.

## Nạp lại, cấu hình, cập nhật, tắt, gỡ

- **Nạp lại sau khi sửa mã nguồn:** chạy `/reload-plugins` trong phiên terminal, hoặc mở phiên mới trong Desktop hay VS Code. Mỗi lần nạp chạy `register` từ đầu nên các bộ xử lý không bị chồng. Trạng thái phiên nằm ở host và còn nguyên sau khi nạp lại.
- **Bật tắt tính năng:** màn hình Settings chia tính năng thành các nhóm (Safety, Context & cache, Progress, Assistants), mỗi tính năng có một dòng mô tả, có nút bật/tắt cả nhóm, và cho chọn giữa All projects và This project. Cài đặt dự án nằm ở `~/.claude/super-suite/projects/<dự án>.json`.
- **Cấu hình:** dùng màn hình Settings trong bảng, `/suite on|off`, hoặc `/suite config set <tuỳ chọn> <giá trị>`. Suite tự giữ các giá trị này ở `~/.claude/super-suite/settings.json` (mọi dự án) và `~/.claude/super-suite/projects/` (một dự án), áp dụng ngay; Claude Code không có dòng `/config` cho plugin cài từ marketplace, nên suite không ghi vào `settings.json` của Claude. Giá trị chọn lúc cài (`pluginConfigs`) là điểm xuất phát; tuỳ chọn chưa đặt ở đâu thì dùng mặc định.
- **Cập nhật:** sửa mã nguồn, nếu muốn thì tăng `version` trong `.claude-plugin/plugin.json`, rồi nạp lại. `claude plugin update super-suite@super-suite-local` sẽ báo rằng plugin được đọc từ thư mục của nó.
- **Tắt / bật:**

  ```bash
  claude plugin disable super-suite@super-suite-local
  ```

  ```bash
  claude plugin enable super-suite@super-suite-local
  ```

- **Gỡ cài đặt:**

  ```bash
  claude plugin uninstall super-suite@super-suite-local
  ```

  ```bash
  claude plugin marketplace remove super-suite-local
  ```

  Dữ liệu của plugin vẫn nằm ở `~/.claude/super-suite/` cho đến khi bạn xoá thư mục đó.

## Tuỳ chọn (giá trị mặc định)

`blastRadius` true · `collisionGuard` true · `collisionWindowMinutes` 30 · `bulkWriteThreshold` 5 · `cacheKeeper` true · `cacheTtl` auto (`auto`/`5m`/`1h`) · `cacheWarnMinutes1h` 5 · `cacheWarnSeconds5m` 60 · `contextHealth` true · `contextWarnPercent` 45 · `contextHandoffPercent` 50 · `planProgress` true · `nextSteps` auto (`auto`/`always`/`off`) · `promptEnhancer` true · `assumptionTracker` true · `selfCritique` true · `assistModel` sonnet · `modelCalls` balanced (`balanced`/`minimal`) · `uiMode` compact · `completionSound` false

## Dữ liệu nằm ở đâu

Toàn bộ dữ liệu của plugin nằm trong `~/.claude/super-suite/`, không bao giờ nằm trong dự án của bạn:

- `registry/<sessionId>.json`: bản ghi của Collision Guard về các file mỗi phiên đã ghi. Mỗi phiên chỉ ghi file của riêng mình nên không có khoá và không tranh chấp. Bên đọc bỏ qua các file có thời gian sửa nằm ngoài cửa sổ thời gian.
- `sessions/<sessionId>.json`: ảnh chụp dùng để khôi phục phiên đã tiếp tục sau khi ứng dụng khởi động lại. Phiên chưa làm gì thì không ghi file.
- `handoffs/<dự án>-<mã băm>/handoff-<thời gian>.md`, `latest.md` và `armed.json`.

## Các lần gọi model

Plugin chỉ gọi model khi bạn yêu cầu hoặc khi thật sự đáng:

- **Enhance:** một lần gọi mỗi yêu cầu, trên `assistModel`.
- **Critique và Handoff:** một nhánh (fork) từ bản ghi của chính phiên cho mỗi yêu cầu, phục vụ từ prompt cache.
- **Next Steps:** ở chế độ `balanced`, một fork sau mỗi lượt đáng kể, và chỉ khi cache còn ấm. Ở chế độ `minimal`, và bất cứ khi nào host đã hiện hộp bước tiếp theo của riêng nó, các bước được suy ra từ dữ kiện đã ghi, không gọi model.
- **Cập nhật metadata:** không bao giờ gọi model.

Assumption Tracker thêm một đoạn ngắn vào system prompt và một schema công cụ, khoảng 250 token, đều được cache.

## Cấu trúc thư mục

```
.claude-plugin/plugin.json   manifest + userConfig (cấu hình duy nhất)
hooks/hooks.json             khai báo module hooks duy nhất
hooks/register.tsx           bộ định tuyến lõi: mỗi sự kiện đăng ký một lần rồi chuyển cho các engine
hooks/core/                  cấu hình, khoá và giá trị đầu của state, đường dẫn, lưu trữ, tiện ích
hooks/safety/                Engine A: classify (luật thuần), blast (xác nhận), collision (sổ ghi)
hooks/resource/              Engine B: cache, context, handoff
hooks/execution/             Engine C: progress, facts, next steps
hooks/intelligence/          Engine D: enhance, assumptions, critique
hooks/actions.ts             mọi thao tác, dùng chung cho lệnh và nút bấm
hooks/commands.ts            lệnh slash (cũng là phương án chữ thay UI)
hooks/ui/                    thanh, bảng, bộ vẽ chữ
types/index.d.ts             hợp đồng của $.state
tests/                       98 bài kiểm tra chạy bằng `claude plugin test`
docs/COMPATIBILITY.md        báo cáo tương thích Desktop / VS Code / CLI
docs/VERIFICATION.md         ma trận tính năng và kết quả kịch bản
```

## Phát triển

```bash
claude plugin validate "<đường dẫn tới super-suite>"
```

```bash
claude plugin test "<đường dẫn tới super-suite>"
```

Chạy cả hai với engine 2.1.299 trở lên.

Dạng ngắn cho bài kiểm tra: `claude plugin test super-suite`.

Kiểm tra kiểu (type-check): từ thư mục bên trên plugin, chạy `npm install` một lần rồi `npm run typecheck`. Nó kiểm tra plugin theo API plugin của bản Claude Code trên máy bạn (file kiểu được ghi khi skill plugin-authoring nạp).

## Giấy phép

MIT.
