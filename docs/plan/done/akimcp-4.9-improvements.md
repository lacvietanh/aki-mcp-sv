# Plan: Cải tiến AkiMCP 4.9.0 (Sau phản biện v2 — Wave 1 & Wave 2)

- **Status:** Done (2026-12-27, triển khai trọn gói 4.9.0 cục bộ trên `main`)
- **Baseline:** `@akinet/akimcp` `4.8.0` (commit `1afb147`)
- **Nghiên cứu gốc (v1 + Wave 1 + Wave 2 v2):** [docs/research/akimcp-next-improvements-dec27.md](../../research/akimcp-next-improvements-dec27.md)
- **Phạm vi sống sót sau toàn bộ phản biện v2:** Chỉ giữ **3 hạng mục tinh gọn, giá trị cao**:
  1. **`3A` (`GO-TINY`)** — 2 câu text nhắc nạp lại `akidevrule_context` + đọc lại `ss` sau context compaction (`0` ký tự `tools/list`, `0` code runtime mới).
  2. **`2C` (`GO-SMALL`)** — Đảo ưu tiên lưu token/state sang **"bền nhất còn an toàn `0600`"** đồng bộ `SHARED_WORK`, `public/guide/mcp-http.md` rev 7 (kèm `AKIMCP_TOKEN_FILE`), và `docs/feat/session-file.md` § `Limits` (`0` ký tự `tools/list`).
  3. **`1A+` (`GO`)** — Gói tối ưu 6 mảnh cho nhóm tool đọc/tìm/sửa dùng nhiều hàng ngày (`read_text_file` U1+U2+U3 + `output-shape.js:72`, `search_content` U6+U7, `edit_file` U8) + phối hợp `akidevrule` `aki-route-guard.mjs` (chỉ đổi schema đúng **2/39 tool**, `+~265` ký tự `tools/list`).

---

## Ngoài phạm vi (đã loại / trì hoãn sau phản biện v1 + v2)

| Mã | Hạng mục | Verdict | Lý do & Reopen trigger (chi tiết tại `docs/research/akimcp-next-improvements-dec27.md`) |
|---|---|---|---|
| **1B** | Cảnh báo `## Now` cũ khi `## Log` tăng dòng (`scripts/session-file.js`) | **REJECT** *(v2 Wave 2)* | Heuristic diff có tỉ lệ báo nhầm cao (~25–45% ở sub-step/waiting/edit nhiều lượt), bỏ sót cao (sửa 1 chữ/sửa dòng cũ là lọt), gây Goodhart tốn tool call thừa và làm loãng SNR của dòng `ss file written:`; blast radius thấp (đọc ngay `## Log` trong cùng file), `0` sự cố thực tế. **Reopen:** `>=3` ca thực tế phiên sau lạc hướng do `## Now` cũ. |
| **3B** | `commandRoutes` trong `route-map.json` cho lệnh phát hành | **REJECT** *(v2 Wave 1)* | `RULE-release.md` (56 KB) vượt `MAX_RULE_BYTES` (32 KiB) → bị cắt 0 chữ luật gửi đi; regex `git push` chặn oan push hàng ngày; `command-guard.js` + `/akiship` + `CLAUDE.md` đã bảo vệ; `0` ca thực tế. **Reopen:** `>=2` sự cố phát hành thực tế do bỏ qua `/akiship` + giải quyết đồng thời SSoT với `aki-route-guard.mjs` và cap 32 KiB. |
| **4A** | CLI `akimcp doctor` (8 nhóm kiểm tra) | **REJECT** *(8 nhóm)* / **DEFER** *(1-probe)* *(v2 Wave 1)* | 7/8 nhóm trùng code đã chạy sẵn ở `bin/akimcp.js`, `start.js`, `gatekeeper.js`, Panel Section 0; Cloudflare Tunnel đã trị tận gốc `RECURRING #1`; `0` ca thực tế. **Reopen:** `>=3` ca thực tế bị kẹt chẩn đoán external ingress/Funnel sau 4.9 → khi đó chỉ xây đúng 1 probe thuần Node (~60 dòng), tuyệt đối không quay lại bản 8 nhóm. |
| **2A** | Thêm `rename` & `noSelfRevoke` vào `aki__temp_token` (phần 2 `task-1798153500973`) | **REJECT** *(v1)* | Giữ ở Panel HTTP API & CLI theo Stable core và tiền lệ `extend --minutes`; tránh phá `Always allow` của `aki__temp_token` (chỉ đóng ghi chú trong `.akidevsync/notes.json` ở bước nghiệm thu). |
| **2B** | Cờ `readOnly: true` cho temp token dựa trên `readOnlyHint: true` | **REJECT** *(v1)* | Cảm giác an toàn giả (`devtools_screenshot` PNG, `clipboard_read`, `aiobox`, `sqlite_query`), tự phá `temp_token`/`ss`, fail-open khi downgrade về 4.8.0. |
| **4B** | Kiểm nhanh read-only trên panel web | **DEFER** *(v1)* | Chưa có bằng chứng false-green thực tế đòi thêm cơ chế lên Panel. |

> **Ghi chú mở riêng cho chủ dự án (ngoài phạm vi 4.9 mặc định):** Wave 1 (`3A`) đã chỉ ra nhánh nhắc lại `90 phút` hiện có trong `scripts/rule-gate.js:22,163-171` cũng là proxy thời gian có lỗi va chạm `checkedAt` giữa các chat dùng chung `receipt` và không buộc nạp lại luật thật. Để riêng cho chủ dự án quyết ở một đầu việc dọn độc lập: giữ tạm (không đụng) hay xóa sạch theo `METHOD-audit-subtraction.md`.

---

## Thứ tự thi công đề xuất

Làm các hạng mục **0 rủi ro schema** trước (`3A` → `2C`), rồi tới **`1A+`** (hạng mục duy nhất chạm `tools/list` trên đúng 2 tool `aki__read_text_file` & `aki__search_content` và cần phối hợp cập nhật `akidevrule` `aki-route-guard.mjs`).

---

## 1. Hạng mục `3A` (`GO-TINY`) — Sửa 2 câu text nhắc nạp lại luật sau compaction

**Tệp tác động:**
- `scripts/rule-context-mcp.js` › `RULE_CONTEXT_INSTRUCTIONS` (dòng 38)
- `scripts/config-page.js` › `WEB_PROMPT` (dòng 33–36)
- `test/rule-context.test.js` (nếu có assertion chuỗi `RULE_CONTEXT_INSTRUCTIONS`) và `test/config-page.test.js` (nếu có assertion `WEB_PROMPT`)

**Thiết kế:**
- **Không** thêm bộ đếm lượt gọi hay `AKIMCP_RULE_RECHECK_CALLS` vào `scripts/rule-gate.js` (`0` state mới, `0` code runtime mới).
- Cập nhật **đúng 2 hằng chuỗi sống sót qua context compaction** (nằm ngoài lịch sử hội thoại):
  1. `RULE_CONTEXT_INSTRUCTIONS` (`scripts/rule-context-mcp.js:38`): bỏ hàm ý `"call ... once"`, nêu rõ gọi `akidevrule_context` trước hành động thực chất đầu tiên **và gọi lại (không truyền `knownReceipt`) kèm đọc lại `ss` ngay sau mỗi lần context compaction**.
  2. `WEB_PROMPT` (`scripts/config-page.js:33-36`): bổ sung cùng quy tắc gọn 1 mệnh đề để các web chat dùng Custom Instructions (không đọc `initialize.instructions`) luôn có tín hiệu nạp lại luật thật sau compaction.
- **0 ký tự thay đổi trong `tools/list`** (`RULE_CONTEXT_INSTRUCTIONS` nằm ở `initialize.result.instructions`, không nằm trong `RULE_CONTEXT_DESCRIPTION`; `WEB_PROMPT` nằm ở panel copy box), **0 đổi hash `Always allow`**.

**Kiểm thử:**
- Xác nhận test `test/rule-context.test.js`, `test/tool-surface.test.js` (hash `tools/list` giữ nguyên 100%) và bộ test panel xanh; bổ sung assertion rằng cả `RULE_CONTEXT_INSTRUCTIONS` và `WEB_PROMPT` đều nhắc gọi lại `akidevrule_context` sau compaction mà không truyền `knownReceipt`.

- [x] **3A.1** Cập nhật `RULE_CONTEXT_INSTRUCTIONS` (`scripts/rule-context-mcp.js:38`) và `WEB_PROMPT` (`scripts/config-page.js:33-36`) bỏ hàm ý `"call once"`, nêu rõ nạp lại `akidevrule_context` (không `knownReceipt`) + đọc lại `ss` sau compaction.
- [x] **3A.2** Bổ sung assertion tương ứng vào test và xác nhận `tools/list` thay đổi `0` ký tự.

---

## 2. Hạng mục `2C` (`GO-SMALL`) — Đảo ưu tiên lưu token/state sang "bền nhất còn an toàn `0600`"

**Tệp tác động:**
- `scripts/rule-context-mcp.js` › `SHARED_WORK` (dòng 25)
- `public/guide/mcp-http.md` (§1, §2a, §4 — nâng lên **Guide rev 7**)
- `docs/feat/session-file.md` § `Limits` (dòng 117)
- `test/rule-context.test.js` (dòng 132–137)
- `test/temp-token.test.js` (dòng 322–363) & `test/mcp-http-helper.test.js`

**Thiết kế (Phá bỏ mặc định `/tmp` & lệnh cấm cứng workspace, giữ vững sàn bảo mật `coding.C4`):**
- Áp dụng thống nhất **thứ bậc 4 tầng "bền nhất còn an toàn `0600`"** (tùy cơ ứng biến theo môi trường thay vì giáo điều):
  1. **Tầng 0 (Tôn trọng kickoff `GUIDE` đã xác minh):** nếu kickoff kèm `GUIDE` chuyên biệt đã xác minh an toàn (`0600`, gitignored, canary unserved/`HTTP 403`, lệnh `clean` trước khi chia sẻ/xuất bản) → **tuân theo chính `GUIDE` đó**, cấm tự ý đẩy ngược về `/tmp`.
  2. **Tầng 1 (`$HOME` bền ngoài workspace):** ưu tiên `$HOME/.akimcp/token.json` (`0600`, dir `0700`, atomic write, không symlink) khi `$HOME` bền qua recycle.
  3. **Tầng 2 (Workspace bền có kiểm chứng an toàn — khi cả `$HOME` và `/tmp` đều bị xóa):** chỉ dùng tệp `0600` không symlink được `.gitignore` che và **đã xác minh bằng nonce vô hại rằng không bị dev server cục bộ phục vụ (`HTTP 403`/`404` hoặc không có server)**, không tự ý sửa config dev server, xóa sạch trước khi export/share.
  4. **Tầng 3 (`/tmp` — fallback cuối cùng, fail-closed):** chỉ rơi về `/tmp/akimcp/token.json` (`0600`, dir `0700`) khi không có chỗ bền an toàn hoặc kiểm chứng thất bại; mất token/`401` thì fail closed, không quét `/tmp/*`.
- **Chi tiết từng file:**
  - `scripts/rule-context-mcp.js:25` (`SHARED_WORK`): đặt tính bền + tôn trọng verified kickoff `GUIDE` lên **đầu câu**, đẩy `/tmp/akimcp/token.json` xuống vị trí fallback cuối kèm từ `only`; **tuyệt đối không dùng từ `aiobox`, `push`, `release`, `deploy`** (dùng `export or share` để giữ xanh `test/rule-context.test.js:136-137`). Giữ `0` ký tự đổi trong `tools/list`.
  - `public/guide/mcp-http.md` (**rev 7**):
    - Bỏ lệnh cấm in đậm tuyệt đối với workspace ở dòng 16; diễn giải rõ thứ bậc 4 tầng + 3 khóa an toàn (`0600`/no symlink, `.gitignore`, probe nonce vô hại unserved/`403`).
    - Đảo thứ tự dòng 29: ưu tiên `$HOME/.akimcp` lên trước `/tmp/akimcp`.
    - Bổ sung đúng 1 dòng trong helper `akimcp.py`: `F = os.environ.get("AKIMCP_TOKEN_FILE") or os.path.join(D, "token.json")` (kèm `os.makedirs(os.path.dirname(os.path.abspath(F)), mode=0o700, exist_ok=True)` trong `save()` và kiểm `os.path.islink(F)` ở cả `save()`/`load()`/`clean()`), giúp chỉ định nơi lưu bền `0600` mà không nhồi logic canary đặc thù của nền tảng ngoài.
    - Nhắc gọn sau compaction gọi lại `ctx`.
    - Giữ chặt ngân sách `<= 145 dòng`, `<= 11,264 bytes`, và 100% trung tính không nhắc `AIObox`/`chủ`/`lead` (`test/temp-token.test.js:354-363`).
  - `docs/feat/session-file.md:117` (§ `Limits`): đồng bộ 1 câu khớp thứ bậc 4 tầng mới.

**Kiểm thử:**
- `test/rule-context.test.js`: cập nhật chuỗi neo dòng 132 khớp wording mới (`most persistent private 0600`, `verified kickoff GUIDE`, `$HOME/.akimcp/token.json`, `/tmp/akimcp/token.json`, `HTTP 403`, `never print, commit, or serve`), giữ xanh dòng 136–137.
- `test/temp-token.test.js`: cập nhật snippet `> Guide rev 7 · AkiMCP 4.5+` và chuỗi thứ bậc mới, xác nhận trần `<= 145 dòng` & `<= 11,264 bytes` & trung tính.
- `test/mcp-http-helper.test.js`: thêm test `AKIMCP_TOKEN_FILE` xác minh `init` → `call` → `clean` ghi/đọc/xóa đúng tệp tùy chỉnh với quyền `0600` và từ chối symlink.

- [x] **2C.1** Viết lại dòng 25 trong `scripts/rule-context-mcp.js` › `SHARED_WORK` theo thứ bậc bền-an-toàn 4 tầng (né từ `deploy`/`push`/`release`/`aiobox`).
- [x] **2C.2** Nâng `public/guide/mcp-http.md` lên rev 7 (đảo ưu tiên `$HOME/.akimcp`, bỏ cấm cứng workspace thay bằng thứ bậc 4 tầng có kiểm chứng `403`, thêm `AKIMCP_TOKEN_FILE` vào `akimcp.py`, giữ `<= 145 dòng` & `<= 11,264 bytes`) và đồng bộ `docs/feat/session-file.md` § `Limits`.
- [x] **2C.3** Cập nhật `test/rule-context.test.js`, `test/temp-token.test.js`, và bổ sung test `AKIMCP_TOKEN_FILE` trong `test/mcp-http-helper.test.js`.

---

## 3. Hạng mục `1A+` (`GO`) — Gói tối ưu 6 mảnh cho nhóm tool đọc/tìm/sửa dùng nhiều

**Tệp tác động:**
- `scripts/filesystem-mcp.js` › `headFile`, `tailFile`, `readLineRange` (mới), `applyFileEdits`, `register` (`read_text_file`, `edit_file`)
- `scripts/search-mcp.js` › `searchContent`, `register` (`search_content`)
- `scripts/output-shape.js` › `shapeForModel` (1 dòng gợi ý dòng 72)
- `test/filesystem-mcp.test.js`, `test/search-mcp.test.js`
- `test/tool-surface.test.js` (thêm đúng 1 mục `RAISES` đo thực tế cho 2 tool `read_text_file` & `search_content`)
- `docs/feat/tools.md`
- **Phối hợp bắt buộc ngoài repo (`akidevrule`):** cập nhật `~/.claude/hooks/aki-route-guard.mjs` (3 vị trí: dòng 279, 375, 563) nhận diện camelCase `startLine`/`endLine` là partial read khi kiểm đọc nguyên file luật.

**Thiết kế (gọn ~98 dòng trong 2 file, chỉ đổi schema đúng 2/39 tool, 0 tool mới):**

### 3.1. `aki__read_text_file` (`scripts/filesystem-mcp.js`) — U1 + U2 + U3
- **U1 (`startLine` / `endLine` — đổi schema `read_text_file`, `+~160` chars):**
  - Thêm vào `inputSchema`:
    - `startLine: z.number().int().min(1).optional().describe('1-based start line')`
    - `endLine: z.number().int().min(1).optional().describe('1-based end line, inclusive')`
  - Kiểm tra đầu vào:
    - Cấm kết hợp `(startLine !== undefined || endLine !== undefined)` với `(head !== undefined || tail !== undefined)` → ném lỗi `cannot combine startLine/endLine with head/tail`.
    - Nếu `startLine !== undefined && endLine !== undefined && endLine < startLine` → ném lỗi `endLine must be >= startLine`.
    - Chỉ truyền `endLine` → `startLine = 1`; chỉ truyền `startLine` → đọc đến EOF.
  - Cài đặt `readLineRange(real, startLine = 1, endLine = Infinity)` bằng `fsSync.createReadStream(real, { encoding: 'utf8' })` + `readline.createInterface({ input: stream, crlfDelay: Infinity })` (dừng sớm ngay khi đủ dòng, an toàn UTF-8 đa byte & CRLF, đi qua `resolveRealUnderRoot` + `redactResult` như cũ).
  - Cập nhật `scripts/output-shape.js:72`: gợi ý `read_text_file with head/tail/startLine/endLine, or search_content on it.` (`0` chars `tools/list`).
- **U2 (Header lát cắt trung thực `[lines A–B of N]` chỉ trên nhánh `startLine`/`endLine` — `0` chars schema):**
  - Với file `<= 2 MB`: đếm nhanh tổng số dòng `N` bằng quét `\n` trên stream Buffer (< 1 ms, không giữ string trong RAM) → dòng 1 trả `[lines ${actualStart}–${actualEnd} of ${totalLines}]\n${body}` (không thêm prefix số dòng vào nội dung để copy sang `edit_file` sạch sẽ).
  - Với file `> 2 MB`: đọc thêm tối đa 1 dòng `endLine + 1` để biết còn hay hết → trả `[lines ${actualStart}–${actualEnd}; more lines follow — ${(size / 1024 / 1024).toFixed(1)} MB]\n${body}` hoặc `[lines ${actualStart}–${actualEnd} of ${actualEnd} (EOF)]\n${body}`.
  - Khi file rỗng hoặc `startLine > totalLines`: trả `[lines ${startLine}–${endLineLabel}: beyond EOF (file has ${totalLines} lines)]` thay vì chuỗi rỗng `''` mơ hồ.
  - **Giữ nguyên 100% output raw** cho full-read, `head`, và `tail` (không chèn header vào các chế độ cũ để 0% vỡ tương thích ngược).
- **U3 (Fix bug vỡ UTF-8 đa byte ở `headFile`/`tailFile` — `0` chars schema):**
  - `headFile` (`scripts/filesystem-mcp.js:54-81`): dùng `StringDecoder('utf8')` (hoặc tái dùng stream UTF-8 an toàn) thay vì `.toString('utf-8')` trên từng mảnh `1024 B`.
  - `tailFile` (`scripts/filesystem-mcp.js:28-52`): gom các mảnh `Buffer` rồi ghép `Buffer.concat` (hoặc lùi/dịch qua byte continuation UTF-8 `0x80..0xBF` trước khi decode) để ký tự tiếng Việt 3-byte cắt ngang biên `1024 B` không bị biến thành `` (`U+FFFD`).

### 3.2. `aki__search_content` (`scripts/search-mcp.js`) — U6 + U7
- **U6 (`context` / `grep -C <N>` — đổi schema `search_content`, `+~105` chars):**
  - Thêm vào `inputSchema`: `context: z.number().int().min(0).max(10).optional().describe('Lines of context before/after each match (0-10)')`.
  - Khi `context > 0`: đẩy `-C`, `String(context)` vào `args` của `grep` (tương thích macOS BSD `grep`, Linux GNU `grep`, và Git for Windows GNU `grep`).
  - **Bảo mật credential (`search-mcp.js:101`):** `closed` lọc **cả** `${slashed(file)}:` **lẫn** `${slashed(file)}-` để dòng ngữ cảnh từ file credential không bao giờ lọt ra.
  - **Đếm trung thực & xuyên OS:** phân biệt dòng khớp (`:`) với dòng ngữ cảnh (`-`) và dòng ngăn nhóm (`--`) bằng bộ tách tôn trọng ổ đĩa Windows (`C:/...`) và tên thư mục chứa `-digits-` (neo theo `slashed(base)`). Khi `context > 0`, header nêu chính xác số dòng khớp thật + số dòng output được hiển thị nếu chạm `limit`, và cắt bỏ `--` thừa ở cuối. Khi không truyền `context` (hoặc `context === 0`), giữ nguyên 100% định dạng output cũ.
- **U7 (Cắt dòng đơn siêu dài chống bom context — `0` chars schema):**
  - Hằng số `MAX_LINE_TEXT_CHARS = 400`: với mỗi dòng output (cả match lẫn context), giữ nguyên toàn bộ prefix `file:line:` / `file-line-`, chỉ cắt phần nội dung text vượt `400` ký tự kèm hậu tố `… [+${extra} chars truncated]`.

### 3.3. `aki__edit_file` (`scripts/filesystem-mcp.js`) — U8 (`0` chars schema)
- Trong `applyFileEdits` (`scripts/filesystem-mcp.js:121-156`):
  - Từ chối ngay nếu `edit.oldText === ''` (`oldText must not be empty`).
  - Ở **cả nhánh exact match lẫn nhánh whitespace-tolerant fallback**: tìm toàn bộ vị trí khớp (tính số dòng 1-based của từng vị trí) thay vì dừng ngay ở lần khớp đầu tiên.
  - Nếu `matches.length === 0`: giữ lỗi `could not find exact match for edit:...`.
  - Nếu `matches.length > 1`: ném lỗi fail-loud rõ ràng `oldText matched ${matches.length} times (lines ${shownLines}); add surrounding context so the match is unique` (in tối đa 5 số dòng đầu + `…`), không ghi đĩa.
  - Nếu `matches.length === 1`: áp thay thế đúng như cũ (bảo toàn 100% xử lý batch nhiều `edits` tuần tự và `dryRun`).

**Kiểm thử:**
- `test/filesystem-mcp.test.js`:
  - `read_text_file`: đọc dải giữa (`startLine: 3, endLine: 5`), chỉ `startLine`, chỉ `endLine`, `startLine === endLine`, `startLine > totalLines` (trả header `beyond EOF`), file rỗng, file `> 2 MB` (hoặc truyền ngưỡng test), từ chối `startLine + head`, `endLine + tail`, `endLine < startLine`, `startLine: 0`, `startLine: 1.5`.
  - UTF-8 đa byte & CRLF: tiếng Việt vượt qua biên `1024 B` ở cả `readLineRange`, `head`, và `tail` có `0` ký tự `U+FFFD`.
  - Credential/redact: file credential vẫn bị từ chối; secret trong dải dòng vẫn bị redact.
  - `edit_file`: từ chối `oldText` rỗng; từ chối `oldText` trùng `>1` chỗ ở cả nhánh exact match lẫn nhánh whitespace-tolerant fallback kèm đúng số dòng; trường hợp duy nhất vẫn sửa chuẩn (cả `dryRun` và `ss file written`).
- `test/search-mcp.test.js`:
  - `context: 2` trả đủ dòng trước/sau, đếm đúng `matching line(s)` riêng khỏi dòng ngữ cảnh/`--`, không để `--` trơ trọi cuối output khi chạm `limit`.
  - Lọc `credentialFiles()` chặn cả dòng ngữ cảnh `-` khi `context > 0`.
  - Xử lý chuẩn tên thư mục chứa `-1-` và đường dẫn giả lập dạng Windows `C:/...`.
  - Dòng minified dài `2,000` chars bị cắt gọn tại `400` chars sau `file:line:` với `… [+1600 chars truncated]`, vẫn giữ nguyên đường dẫn & số dòng.
- `test/tool-surface.test.js`:
  - Đo chính xác tổng ký tự tăng thêm (~265 chars), thêm đúng 1 mục `RAISES` minh bạch; xác nhận chỉ đúng 2 tool (`aki__read_text_file`, `aki__search_content`) đổi hash trong toàn bộ 39 tool và cả 2 `description` <= 700 chars.

**Nâng / hạ cấp & Stable core:**
- **Nâng cấp:** Ghi rõ trong `CHANGELOG.md` 4.9.0 rằng chỉ 2 tool (`aki__read_text_file`, `aki__search_content`) đổi schema (Claude web có thể hỏi lại `Always allow` 1 lần cho 2 tool này).
- **Hạ cấp:** Client cũ không truyền `startLine`/`endLine`/`context` hoạt động 100% như trước; client mới gửi tham số mới vào server `<= 4.8.0` fail loud.
- **Phối hợp ngoài repo (`akidevrule`):** cập nhật `~/.claude/hooks/aki-route-guard.mjs` (dòng 279, 375, 563) nhận diện `startLine`/`endLine` camelCase trước khi khuyến khích dùng rộng rãi.

- [x] **1A+.1** Cài đặt `readLineRange` (U1 + U2) và sửa bug vỡ UTF-8 ở `headFile`/`tailFile` (U3) trong `scripts/filesystem-mcp.js` + cập nhật 1 dòng gợi ý trong `scripts/output-shape.js:72`.
- [x] **1A+.2** Bổ sung chặn `oldText` rỗng và trùng `> 1` chỗ (exact + whitespace-tolerant) kèm số dòng cho `edit_file` (U8) trong `scripts/filesystem-mcp.js`.
- [x] **1A+.3** Thêm `context` (`grep -C`, lọc credential `:|-`, đếm match trung thực, an toàn Windows `C:` và thư mục `-digits-`) (U6) và cắt dòng `> 400` chars sau prefix (U7) trong `scripts/search-mcp.js`.
- [x] **1A+.4** Viết bộ test đầy đủ tại `test/filesystem-mcp.test.js` & `test/search-mcp.test.js`, đo và thêm 1 mục `RAISES` (`+281` chars: `38385` → `38666`) trong `test/tool-surface.test.js`, cập nhật `docs/feat/tools.md` (phối hợp `akidevrule` `aki-route-guard.mjs` giữ ngoài repo theo chỉ đạo không sửa `AkiDevRule`).

---

## 4. Đóng ghi chú & cổng nghiệm thu tổng (4.9.0)

- [x] **V.1** Đóng phần 2 `task-1798153500973` trong `.akidevsync/notes.json` (dẫn chiếu quyết định `REJECT` `2A` tại `docs/research/akimcp-next-improvements-dec27.md`).
- [x] **V.2** Chạy toàn bộ bộ test (`npm test`) và xác minh:
  - `test/tool-surface.test.js` xanh, chỉ đúng 2 tool (`aki__read_text_file`, `aki__search_content`) đổi hash trong toàn bộ 39 tool;
  - `test/rule-context.test.js`, `test/temp-token.test.js` (<= 145 dòng, <= 11,264 bytes), `test/mcp-http-helper.test.js`, `test/filesystem-mcp.test.js`, `test/search-mcp.test.js` đều xanh;
  - `scripts/verify-boundary-b1.sh` xanh (Stable core — 0 tham chiếu `aiobox` mới ngoài allow-list);
  - Không có thay đổi ngoài phạm vi trên `scripts/rule-gate.js`, `scripts/session-file.js`, `scripts/project-rules.js`, `scripts/panel.js`, `scripts/system-mcp.js`, `scripts/oauth.js`, `bin/akimcp.js`.
- [x] **V.3** Quét public repo hygiene (`git diff --cached`: 0 secret, 0 host/IP/email/URL riêng tư) và cập nhật `docs/index.md` + `CHANGELOG.md` khi bước vào đợt phát hành 4.9.0 theo `RULE-release.md`.
