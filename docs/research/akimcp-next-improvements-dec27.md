# Research: Đánh giá 4 nhóm cải tiến tiếp theo cho AkiMCP (sau 4.8.0)

**Start time:** 2026-12-27

## Initial purpose

Phản biện sâu 4 nhóm cải tiến đề xuất (8 ý con `1A`–`4B`) cho `aki-mcp-sv` ở mốc baseline **v4.8.0** (commit `1afb147` trên `main`, working tree sạch) trước khi chọn hạng mục đưa vào kế hoạch thi công 4.9.0.

**Ràng buộc cốt lõi tại thời điểm nghiên cứu:**
- **Stable core (`CLAUDE.md`):** AIObox không bao giờ dẫn dắt thay đổi AkiMCP; thay đổi sau 3.x chỉ vì lõi hoặc bảo mật.
- **Thứ bậc `Native -> Guide -> Tool` (`CLAUDE.md`):** bậc thấp nhất thắng; bậc cao hơn phải có bằng chứng thực tế.
- **Ngân sách `tools/list` (`test/tool-surface.test.js`):** 39 tool hiện chiếm **38,385 / 38,424 ký tự** (chỉ còn đúng **39 ký tự** dư). Mọi thay đổi `inputSchema` hoặc `description` của tool hiện hữu đều đổi definition hash và khiến Claude web (`claude.ai`) hỏi lại `Always allow` cho tool đó.
- **OS-agnostic & Public repo hygiene (`CLAUDE.md`):** chạy chuẩn trên macOS / Linux / Windows (không phụ thuộc lệnh riêng một OS trong logic lõi); không lưu host tunnel thật, email cá nhân hay secret trong tài liệu công khai.
- **Chỉ nghiên cứu & lập plan:** không sửa mã nguồn runtime, không commit, không push.

## Strategy

1. Đọc trực tiếp toàn bộ mã nguồn thật trong `aki-mcp-sv` (`bin/akimcp.js`, `scripts/filesystem-mcp.js`, `scripts/session-file.js`, `scripts/system-mcp.js`, `scripts/oauth.js`, `scripts/gatekeeper.js`, `scripts/streamable-bridge.js`, `scripts/provider-registry.js`, `scripts/rule-context-mcp.js`, `scripts/rule-gate.js`, `scripts/project-rules.js`, `scripts/allowlist.js`, `scripts/roots.js`, `scripts/start.js`, `scripts/tailscale.js`, `scripts/update-check.js`, `scripts/panel.js`, `scripts/config-page.js`, `scripts/port-mcp.js`, `scripts/temp-token-cli.js`, `scripts/temp-token-proxy.js`, `scripts/output-shape.js`, `scripts/search-mcp.js`, `scripts/command-guard.js`, `test/tool-surface.test.js`, `test/rule-context.test.js`, `test/rule-gate.test.js`, `test/ingress-resilience.test.js`), cùng `.akidevsync/notes.json`, `CHANGELOG.md` 4.8.0, `docs/plan/done/vm-worker-scoped-token.md`, `public/guide/mcp-http.md`, `~/.aki/akidevrule/route-map.json` và `~/.claude/hooks/aki-route-guard.mjs`.
2. Chạy **4 chu kỳ `/akithink deep 8rounds` độc lập hoàn toàn** (mỗi nhóm có bộ đếm riêng `Vòng 1..8`, tổng 32 vòng; không chia nhỏ, không nối tiếp bộ đếm, không bịa chữ khi bão hòa).
3. Với mọi cơ chế bảo vệ, giới hạn, phân quyền hoặc chấp nhận rủi ro, áp dụng thêm `METHOD-proportionality.md` (đo 4 trục `Reach` · `Capability` · `Motive` · `Blast radius` gắn nhãn `[measured]`/`[estimated]`, chọn bậc kiểm soát thấp nhất đủ dùng `B3`, ghi rõ `reopen trigger` theo `C1`).

## Checklist

- [x] Đọc chuẩn phương pháp: `METHOD-deep-think.md`, `akithink/SKILL.md`, `RULE-docs.md`, `METHOD-proportionality.md`, `CLAUDE.md`
- [x] Đọc trực tiếp mã nguồn thật và test liên quan cho cả 4 nhóm (39 tool annotations, `BUDGET_CHARS`, `route-map.json`, `aki-route-guard.mjs`, `.akidevsync/notes.json`, `CHANGELOG.md` 4.8.0)
- [x] Chu kỳ 1 (Nhóm 1: `1A`, `1B`) — đủ Restate → Goal excavation → First principles → 8 vòng độc lập → Chốt verdict
- [x] Chu kỳ 2 (Nhóm 2: `2A`, `2B`, `2C`) — đủ Restate → Goal excavation → First principles → 8 vòng độc lập → Chốt verdict
- [x] Chu kỳ 3 (Nhóm 3: `3A`, `3B`) — đủ Restate → Goal excavation → First principles → 8 vòng độc lập → Chốt verdict
- [x] Chu kỳ 4 (Nhóm 4: `4A`, `4B`) — đủ Restate → Goal excavation → First principles → 8 vòng độc lập → Chốt verdict
- [x] Tổng hợp bảng chốt `1A`–`4B` và lập kế hoạch thi công cho các ý sống sót tại `docs/plan/akimcp-4.9-improvements.md`

---

## Result

### Bảng chốt tổng hợp (`1A`–`4B`)

| Mã | Hạng mục | Verdict | Chi phí `tools/list` | Phá `Always allow`? | Điểm chốt chính |
|---|---|---|---|---|---|
| **1A** | Thêm `startLine`/`endLine` tùy chọn vào `aki__read_text_file` | **GO-SMALL** | ~+155–180 ký tự (1 dòng `RAISES`) | Chỉ `aki__read_text_file` (1 lần) | Preset Safe không có `sed`/pipe để đọc đoạn giữa file lớn (39–85 KB, spill 8 MB); stream bằng `createReadStream` + `readline` tránh cắt UTF-8; cần đồng bộ `akidevrule` `aki-route-guard.mjs` nhận camelCase `startLine`/`endLine`. |
| **1B** | Cảnh báo lệch `## Now` so với `## Log` trong `scripts/session-file.js` | **GO-SMALL** | 0 ký tự | Không | 0 đọc đĩa thêm (`write_file`/`edit_file` đã có `original`); chỉ báo sự thật `Now unchanged while Log grew` khi `## Log` thực sự thêm dòng mới và `## Now` đã chuẩn hóa không đổi. |
| **2A** | Thêm `rename` & `noSelfRevoke` vào MCP tool `aki__temp_token` (`task-1798153500973` phần 2) | **REJECT** | 0 (không làm) | Không | Đóng phần 2 `task-1798153500973`; giữ ở Panel HTTP API & CLI theo Stable core và tiền lệ `extend --minutes` (`docs/feat/security.md`); AIObox đã gọi loopback Panel API trực tiếp. |
| **2B** | Cờ `readOnly: true` khi tạo temp token | **REJECT** | 0 (không làm) | Không | Tạo cảm giác an toàn giả: 18 tool `readOnlyHint: true` vẫn gồm `devtools_screenshot` (PNG không redact), `clipboard_read` (OTP/mật khẩu thô), `aiobox`, `sqlite_query`. Đồng nhất lý do đóng `vm-worker` ở 4.8.0 và tránh phá vòng đời `ss`/`temp_token`. |
| **2C** | Chỉnh câu cấm lưu `TOKEN` trong workspace tại `scripts/rule-context-mcp.js:25` | **GO-SMALL** | 0 ký tự (runtime text) | Không | Xóa mâu thuẫn giữa `SHARED_WORK` với container tạm xóa `/tmp`, vẫn giữ mặc định an toàn ngoài workspace cho guide độc lập (`public/guide/mcp-http.md` rev 6) và chỉ cho phép ngoại lệ gitignored `0600` đã xác minh unserved/HTTP 403 + dọn trước export. |
| **3A** | Ngưỡng nhắc luật theo số lượt gọi tool tác động trong `scripts/rule-gate.js` | **GO-SMALL** | 0 ký tự | Không | Phiên tác nhân nhanh chạm compaction sau 20–40 phút (<90 phút). **Bắt buộc định khóa bộ đếm theo `ss`** (tránh va chạm giữa nhiều chat dùng chung 1 `receipt` hash!), ngưỡng bảo thủ 50 lượt (`AKIMCP_RULE_RECHECK_CALLS`), reset đồng bộ với đồng hồ 90 phút. |
| **3B** | Mở rộng `runRulesFor` (`scripts/project-rules.js`) thuần dữ liệu theo `route-map.json` cho lệnh phát hành | **GO-SMALL** | 0 ký tự | Không | Đóng khe hở hành động một chiều (`git tag`, `git push`, `gh release create`, `npm publish`) khi chat mới chưa sửa `CHANGELOG.md`. Thêm khối tùy chọn `commandRoutes` cạnh `runs` (100% tương thích ngược `<=4.8.0` và `aki-route-guard.mjs`), 0 hardcode tên luật trong `aki-mcp-sv`. |
| **4A** | Thêm CLI `akimcp doctor` chẩn đoán hạ tầng một lệnh | **GO** | 0 ký tự | Không | Chẩn đoán 1 lệnh cho RECURRING #1 (Tailscale Funnel TLS desync bằng `node:dns` `8.8.8.8`/`1.1.1.1` + `node:https` custom `lookup` + SNI — thuần Node, chạy cả Windows/Linux/macOS không cần `dig`/`curl`), Cloudflare Tunnel, cổng bận, Node, `0600` (POSIX), `setting.json`, `--json`/`--offline`. |
| **4B** | Thêm kiểm nhanh read-only lên panel web hay giữ thuần CLI | **DEFER** | 0 ký tự | Không | Giữ thuần CLI trong 4.9.0; tách hàm kiểm dùng chung (`probeExternalFunnelTls`, `runDoctorChecks`) để không phình `config-page.js` (68.9 KB), không gây chậm/cảnh báo giả offline và không phá test `box.tail0.ts.net` (`test/ingress-resilience.test.js`). |

---

## Chu kỳ 1 — Nhóm 1: Đọc file lớn & trạng thái `ss` (`1A`, `1B`)

### 1. Restate

- **1A:** Đánh giá có nên thêm 2 tham số tùy chọn `startLine` và `endLine` (1-based) vào `aki__read_text_file` (`scripts/filesystem-mcp.js`) để đọc lát cắt giữa file lớn, cân đối giữa lượng token ngữ cảnh tiết kiệm được với chi phí đổi `inputSchema` trong `tools/list` và tác động `Always allow`.
- **1B:** Đánh giá có nên bổ sung cảnh báo tại thời điểm ghi trong `scripts/session-file.js` khi một lần sửa/ghi `ss` làm `## Log` mới hơn nhưng `## Now` không thay đổi.

### 2. Goal excavation

- **Chuỗi mục tiêu (`1A`):** Đọc đúng dải dòng cần xem → tránh nạp toàn bộ file lớn (39–85 KB code/changelog hoặc spill log tới 8 MB) vào cửa sổ ngữ cảnh → trì hoãn compaction, giảm chi phí token và tránh mất trí nhớ giữa phiên → **mục tiêu tối hậu:** giữ phiên làm việc dài với AI chính xác, rẻ và ít đứt mạch trên mọi preset an toàn.
- **Chuỗi mục tiêu (`1B`):** Phát hiện ngay khi AI thêm nhật ký vào `## Log` mà quên viết lại `## Now` → giữ phần đầu file `ss` luôn phản ánh đúng hiện trạng thực tế → khi compaction hoặc bàn giao (handoff), phiên kế tiếp đọc `## Now` không bị dẫn sai hướng → **mục tiêu tối hậu:** file `ss` trở thành nguồn sự thật đáng tin cậy để bàn giao không thất thoát.
- **Xung đột mục tiêu cần gọi tên:**
  - `1A`: *Tiết kiệm token nội dung mỗi lần đọc file lớn* **vs** *cố định bề mặt `tools/list` (chỉ còn 39 ký tự dư) và giữ nguyên hash `Always allow` của tool đọc được gọi nhiều nhất*.
  - `1B`: *Bắt lỗi quên cập nhật `## Now` sớm* **vs** *không tạo cảnh báo giả khi tách log cũ sang side folder hoặc sửa 2 bước, và không biến thông báo sự thật thành mệnh lệnh kích firewall của host AI*.

### 3. First principles

**Sự thật mã nguồn (đọc trực tiếp 2026-12-27):**
- `scripts/filesystem-mcp.js:175-197`: `read_text_file` hiện chỉ có `path`, `tail`, `head`; không có giới hạn kích thước đọc toàn bộ (`fs.readFile(real, 'utf-8')`). `headFile` (`:54-81`) đọc từng chunk 1024 byte rồi `.toString('utf-8')` trực tiếp (có nguy cơ tách ký tự UTF-8 đa byte nếu rơi đúng biên 1024 B).
- `scripts/search-mcp.js:151`: `aki__search_content` trả về `file:line:text` (có số dòng chính xác), và `scripts/output-shape.js:2-3,38` lưu output lớn (tối đa 8 MB) vào `~/.aki/mcpsv/out/<ts>.txt` rồi chỉ AI dùng `read_text_file`/`search_content`.
- `scripts/allowlist.js:63-90`: Preset mặc định **Safe** (`UNIX_DEFAULT`) chỉ có `head`, `tail`, `cat`, `grep`, **không có `sed`**; `run_cmd` dùng `execFile` và cấm ống dẫn `|` (`docs/feat/security.md:112`), nên ở preset Safe **không có cách nào đọc dòng 200–300 của file lớn** mà không đọc nguyên file hoặc `head: 300`. Ngay cả ở Balanced, `sed -n '200,300p'` vẫn phải đi qua `run_cmd` (tool có gate `receipt`, cần xác nhận ở client không phải read-only).
- `test/tool-surface.test.js:28-45`: 39 tool hiện chiếm `38,385` ký tự trên ngân sách `38,424` (dư **39 ký tự**).
- `scripts/filesystem-mcp.js:122,165,169,209-212,233-235`: cả `write_file` lẫn `edit_file` **đều đã đọc sẵn nội dung cũ `original`** trước khi ghi (phục vụ `refuseRedactedWrite` và `applyFileEdits`), nên truyền `original` sang `withSessionLine` tốn **0 lần đọc đĩa thêm**.
- `scripts/session-file.js:116,202-217`: `shapeNote(text)` ghép các ghi chú bằng ` · `, kết thúc sau phần `shape ok` / `shape: missing ...`, và `SHAPE_LINE` regex (`/^ss file written: .* · shape(?: (ok)|: missing ([^·]+?))(?: · .*)?$/m`) cho phép nối thêm ghi chú sau ` · ` mà không hỏng `shapeFromResult`.
- `~/.claude/hooks/aki-route-guard.mjs:279,375`: hook kiểm đọc đủ file luật cho Claude Code & Antigravity kiểm tra `head`, `tail`, `offset`, `limit`, `start_line`, `end_line`, `StartLine`, `EndLine` — **chưa kiểm tra camelCase `startLine`/`endLine`**.

**Ràng buộc thực:** Stable core (không do AIObox thúc đẩy — cả `1A` và `1B` đều là lõi chung mọi client), bậc `Native -> Guide -> Tool` (với `1A`, bậc Native thất bại hoàn toàn ở Safe preset vì thiếu `sed` và không có pipe), firewall host AI (`docs/feat/session-file.md § What AkiMCP reports` cấm giọng mệnh lệnh ở dòng kết quả).

**Giả định cần kiểm:**
- `[estimated]` Người dùng web chat gặp file >30 KB đủ thường xuyên để khoản tiết kiệm token bù cho ~160 ký tự `tools/list` cố định mỗi lượt.
- `[estimated]` Việc AI quên sửa `## Now` khi thêm `## Log` là lỗi thật xảy ra trong phiên dài (đã ghi nhận lặp lại trong quy tắc `docs/feat/session-file.md`).

### 4. Chu kỳ phản biện độc lập 8 vòng (Nhóm 1)

- **Vòng 1 — Tấn công bản nháp `1A` & `1B` (độ cần thiết và chi phí schema):**
  - *Tấn công `1A`:* `tools/list` chỉ còn 39 ký tự dư (`38,385 / 38,424`). Thêm `startLine` và `endLine` thêm ~160–180 ký tự vào MỌI lượt của MỌI phiên, đồng thời phá `Always allow` của `aki__read_text_file` trên Claude web. Tại sao không dùng `aki__run_cmd` với `sed -n` (bậc Native)?
  - *Phản hồi từ sự thật code:* Ở preset mặc định **Safe**, `sed` bị chặn và pipe `|` bị chặn — bậc Native **không tồn tại** cho người dùng mặc định. Ở Balanced/Full, `run_cmd` không có `readOnlyHint: true`, chịu gate `receipt` và có thể kích `runRulesFor`. Ngược lại, một lần đọc `config-page.js` (69 KB) hoặc `CHANGELOG.md` (85 KB) chỉ cần 120 dòng sẽ tiết kiệm ~60–75 KB (~15,000–20,000 token), hòa vốn cho 170 ký tự schema chỉ sau 1 lần đọc lớn trong ~400 lượt.
  - *Tấn công `1B`:* `shapeNote` ngày càng dài (`shape ok · asked empty · size: ... · parent open: ...`); thêm cảnh báo nữa có làm loãng dòng `ss file written:` không?
  - *Điều chỉnh:* Giữ chuỗi cực ngắn, trung lập, chỉ hiện khi thực sự lệch (`Now unchanged while Log grew` — 28 ký tự), không hiện khi `## Now` đã đổi hoặc file mới tạo.

- **Vòng 2 — Phản biện biên lỗi kỹ thuật (Edge cases `1A` & `1B`):**
  - *Biên `1A`:* (a) Kết hợp `startLine`/`endLine` với `head`/`tail` → phải ném lỗi rõ ràng giống `if (tail && head)`. (b) Chỉ truyền `startLine` không truyền `endLine` (đọc từ dòng `startLine` đến hết file), hoặc chỉ truyền `endLine` không truyền `startLine` (ngầm hiểu `startLine = 1`). (c) Giá trị `<= 0`, số thực (`1.5`), hoặc `endLine < startLine` → validate `z.number().int().min(1)` + kiểm tra `endLine < startLine`. (d) `startLine > totalLines` → trả chuỗi rỗng `''` (không crash). (e) UTF-8 đa byte (tiếng Việt) & CRLF (`\r\n`): không sao chép kiểu đọc buffer 1024 B thô của `headFile`, mà dùng `fs.createReadStream(filePath, { encoding: 'utf8' })` + `readline.createInterface({ crlfDelay: Infinity })` và dừng luồng ngay sau dòng `endLine` (`rl.close()`, `stream.destroy()`) để file spill 8 MB không bị nạp hết vào RAM.
  - *Biên `1B`:* (a) Lần tạo `ss` đầu tiên (`prev === null`) → không cảnh báo. (b) Tách log cũ sang side folder `log-1.md` (`## Log` **ngắn đi** chứ không dài ra) → nếu chỉ so `prevLog !== nextLog` sẽ báo giả! Bắt buộc chỉ kích hoạt khi số dòng nội dung (non-empty lines) trong `## Log` **tăng lên** (hoặc có dòng mới nối thêm không phải cắt bớt). (c) Sửa chính tả một dòng cũ trong `## Log` → số dòng không tăng, không báo giả. (d) Thiếu `## Now` hoặc `## Log` → `shapeOf` đã báo `missing`, bỏ qua kiểm tra lệch. (e) `edit_file` với `dryRun: true` → `filesystem-mcp.js:235` đã bỏ `withSessionLine`, không báo giả.

- **Vòng 3 — Steelman phương án ngược (không làm `1A`, không làm `1B`):**
  - *Steelman phản đối `1A`:* Không đụng `read_text_file` giữ 100% ổn định hash `Always allow` trên Claude web, không phải nâng `RAISES` trong `test/tool-surface.test.js`, và ngăn AI rơi vào thói quen xấu "gặm file 300 dòng thành 6 lần gọi 50 dòng" (tốn độ trễ mạng và đánh mất ngữ cảnh xung quanh).
  - *Steelman phản đối `1B`:* AI hoàn toàn có thể cập nhật `## Log` trước ở lệnh `edit_file` #1 rồi cập nhật `## Now` ở `edit_file` #2; cảnh báo trên lệnh #1 sẽ gây nhiễu, và luật `SS_STEP` đã ghi rõ `rewrite ## Now ... append one ## Log line`.
  - *Đánh giá lại:* Với `1A`, thói quen gặm file nhỏ là rủi ro thật (cần giữ mô tả `read_text_file` nhấn mạnh đọc nguyên file cho file nhỏ, chỉ dùng `startLine`/`endLine` cho file lớn/lát cắt từ `search_content`), nhưng hoàn toàn không đủ để từ chối khi Safe preset và spill 8 MB bị cụt đường đọc giữa file. Với `1B`, trong trường hợp 2 lệnh liên tiếp, cảnh báo ở lệnh #1 là sự thật đúng tại thời điểm ghi và biến mất ngay ở lệnh #2; còn khi AI dùng 1 lệnh `edit_file` với mảng `edits: [nowEdit, logEdit]` (cách chuẩn), cảnh báo không xuất hiện.

- **Vòng 4 — Inversion ("Làm sao để chắc chắn thất bại?"):**
  - *Inversion `1A`:* (1) Cắt gọt mô tả của 3 tool khác để nhét đủ vào 39 ký tự dư → phá hash `Always allow` của **4 tool** thay vì 1 tool! **Cấm làm điều này**; phải thêm 1 mục `RAISES` minh bạch (~160–180 ký tự) trong `test/tool-surface.test.js` và chỉ chạm đúng `read_text_file`. (2) Dùng tên `offset`/`limit` gây nhập nhằng byte vs dòng hoặc 0-based vs 1-based → giữ `startLine`/`endLine` 1-based inclusive rõ nghĩa. (3) Không cập nhật `test/filesystem-mcp.test.js` cho ký tự tiếng Việt/CRLF/EOF.
  - *Inversion `1B`:* (1) Dùng giọng mệnh lệnh (`update ## Now!`) → kích host AI firewall chặn phiên (đã từng xảy ra — `filesystem-mcp.js:168`). (2) So chuỗi thô không bỏ khoảng trắng thừa/CRLF → báo giả khi chỉ reformat xuống dòng. (3) Đọc lại đĩa từ `session-file.js` → lãng phí I/O và tạo race condition thay vì dùng `original` đã đọc ở `filesystem-mcp.js`.

- **Vòng 5 — Pre-mortem (6 tháng sau nhìn lại, vì sao quyết định sai?):**
  - *Pre-mortem `1A`:* Sau 6 tháng, một model chạy qua Claude Code + AkiMCP dùng `aki__read_text_file({ path: ".../RULE-test.md", startLine: 1, endLine: 25 })` và **vượt lọt** hook `aki-route-guard.mjs` vì hook đó chỉ kiểm `start_line`/`end_line`/`StartLine`/`EndLine` chứ chưa kiểm `startLine`/`endLine`! → **Lỗi cực thật vừa phát hiện từ mã nguồn thực tế (`aki-route-guard.mjs:279,375`)!** Phải ghi rõ ràng buộc phối hợp nâng cấp `akidevrule` `aki-route-guard.mjs` song song (hoặc trước khi bật thói quen dùng rộng rãi), và giữ mô tả rõ không cắt file luật.
  - *Pre-mortem `1B`:* Sau 6 tháng, một phiên bàn giao đổi `status: handed-off` và chỉ thêm 1 dòng log đóng phiên, để nguyên `## Now` vì `## Now` đã ghi "waiting on successor" từ lượt trước → dòng `Now unchanged while Log grew` xuất hiện 1 lần, không chặn ghi, AI đọc thấy đúng sự thật và bỏ qua hoặc cập nhật `## Now`. Tác hại gần như bằng 0 vì đây là cảnh báo phi chặn (rung 3 `proportion.B3`).

- **Vòng 6 — Tác động bậc 2 & đối tượng đọc khác (client, downgrade, `tools/list`, `aki-route-guard`):**
  - *`1A` đối với downgrade/upgrade:*
    - Client cũ chưa sync schema chỉ gửi `path`/`head`/`tail` → vẫn chạy 100% tương thích ngược.
    - Client mới sync schema gửi `startLine`/`endLine` vào server cũ (<=4.8.0) → Zod/SDK từ chối tham số lạ (fail loud, không sai dữ liệu).
    - **Cross-repo (`akidevrule`):** `aki-route-guard.mjs` (cả nhánh Claude Code dòng 279 và Antigravity dòng 375) cần bổ sung kiểm `startLine`/`endLine` để chặn đọc thiếu file luật qua MCP.
    - **An toàn đường dẫn & redact:** `read_text_file` vẫn đi qua `resolveRealUnderRoot(p)` + `provider-registry.js` `redactResult` — không mở khe hở đường dẫn; tuy nhiên lưu ý: nếu 1 dòng cực dài hoặc secret đa dòng (`-----BEGIN PRIVATE KEY-----...-----END PRIVATE KEY-----`) bị cắt giữa chừng bởi `startLine`/`endLine`, regex đa dòng không còn khớp đầu-cuối! Đây là điểm cần ghi rõ trong kiểm soát rủi ro: file credential của AkiMCP đã bị `refuseCredentialFile` chặn hẳn từ đầu, còn private key ngoài danh sách có thể bị cắt nửa nếu đọc từng dòng (giống `head`/`tail` vốn đã có sẵn — không tạo bề mặt tấn công mới về bản chất, nhưng phải giữ `refuseCredentialFile` trước khi mở stream).
  - *`1B` đối với `tool-call-log.js` / `shapeFromResult`:* `SHAPE_LINE` trong `session-file.js:116` đã có `(?: · .*)?$`, nên nối ` · Now unchanged while Log grew` giữ nguyên 100% giá trị trả về của `shapeFromResult`. Các test cũ gọi `shapeNote(text)` 1 tham số vẫn chạy y nguyên nhờ mặc định `prevText = null`.

- **Vòng 7 — Đo tỷ lệ bảo vệ (`METHOD-proportionality.md`):**
  - *`1A` (rủi ro cắt private key đa dòng bằng `startLine`/`endLine`):*
    - Reach: `[estimated]` chủ máy + các phiên AI đã xác thực có quyền đọc root.
    - Capability: `[measured]` đã sẵn có `head`/`tail` trên cùng tool `read_text_file` nên không nâng năng lực tấn công.
    - Motive: `[estimated]` thấp (chủ máy tin cậy AI đang làm việc trong root cho phép; file bí mật AkiMCP đã bị `refuseCredentialFile` chặn tuyệt đối).
    - Blast radius: `[measured]` tương đương `head`/`tail` hiện tại; credential nội bộ AkiMCP = 0 vì chặn trước khi đọc.
    - Bậc kiểm soát `B3`: bậc 2 (tái dùng ranh giới `resolveRealUnderRoot` + `refuseCredentialFile` + `redactResult` sẵn có, không thêm cơ chế chặn mới).
    - Reopen trigger: nếu sau này AkiMCP cấp quyền đọc cho bên không tin cậy.
  - *`1B` (quên cập nhật `## Now` khi `## Log` mới hơn):*
    - Reach: `[measured]` mọi phiên dùng `ss` (77 file `ss` chỉ riêng trong `aki-mcp-sv`).
    - Capability: `[measured]` lỗi sơ suất tự nhiên của LLM ở phiên dài.
    - Motive: `[estimated]` không có động cơ cố ý (lỗi quên).
    - Blast radius: `[estimated]` phiên kế tiếp đọc nhầm trạng thái cũ — có thể khôi phục bằng đọc `## Log`, nhưng tốn công/dễ lệch hướng.
    - Bậc kiểm soát `B3`: bậc 3 (**Detected and alerted** — dòng sự thật phi chặn sau khi ghi), đúng bản chất không chặn ghi `ss`.
    - Reopen trigger: nếu sau khi áp dụng vẫn thấy tỷ lệ lệch `## Now` cao do AI bỏ qua dòng trailing, mới xem xét bổ sung vào re-anchor reminder.

- **Vòng 8 — Kiểm bão hòa & cắt gọn tối thiểu (`think.B4` Simplification):**
  - Không phát sinh bề mặt chưa kiểm nào mới ở vòng 8 (bão hòa về phân tích kiến trúc).
  - Cắt gọn cuối:
    - `1A`: Chỉ thêm đúng 2 tham số `startLine`, `endLine` (1-based inclusive, không thêm `includeLineNumbers` hay `maxBytes` — YAGNI), giữ nguyên `head`/`tail`, không chạm tool khác, 1 dòng `RAISES` đo chính xác trong `test/tool-surface.test.js`.
    - `1B`: Chỉ thêm 1 helper thuần `nowStaleWhileLogGrew(prev, next)` trong `scripts/session-file.js` (~25 dòng) và truyền `original` sẵn có từ `write_file`/`edit_file` trong `scripts/filesystem-mcp.js`.

### 5. Chốt verdict Nhóm 1

- **1A → `GO-SMALL`:** Thêm `startLine`/`endLine` tùy chọn vào `aki__read_text_file` bằng stream `createReadStream` + `readline`, 1 dòng `RAISES` trong `test/tool-surface.test.js`, kèm đầu việc phối hợp `akidevrule` `aki-route-guard.mjs`.
  - *Phương án bị loại:* (i) Dùng `run_cmd` + `sed -n` (thất bại trên Safe preset, mất `readOnlyHint`); (ii) Cắt mô tả tool khác để giữ trần 38,424 (phá `Always allow` nhiều tool khác); (iii) Thêm định dạng đánh số dòng `1: ...` vào output (làm khó copy/so khớp cho `edit_file` và phình token).
  - *Giả định cần theo dõi:* Tần suất model lạm dụng `startLine`/`endLine` để đọc vụn file nhỏ (<200 dòng); xác nhận `akidevrule` cập nhật `aki-route-guard.mjs` nhận diện `startLine`/`endLine`.
- **1B → `GO-SMALL`:** Bổ sung ghi chú sự thật `Now unchanged while Log grew` vào `shapeNote(text, prevText = null)` khi `## Log` tăng dòng nội dung mới nhưng `## Now` đã chuẩn hóa không đổi.
  - *Phương án bị loại:* (i) Chặn ghi `ss` khi `## Now` không đổi (quá tay, làm hỏng các lượt chỉnh nhiều bước); (ii) Đọc lại file trên đĩa từ `session-file.js` (dư thừa I/O vì `filesystem-mcp.js` đã đọc sẵn `original`); (iii) So sánh chuỗi thô `## Log` (báo giả khi cắt log sang side folder).
  - *Giả định cần theo dõi:* Tỷ lệ cảnh báo giả ở các phiên cố ý cập nhật `## Log` rồi mới cập nhật `## Now` ở bước tách rời.

---

## Chu kỳ 2 — Nhóm 2: HTTP temp token — phân quyền, ổn định lõi & hướng dẫn (`2A`, `2B`, `2C`)

### 1. Restate

- **2A:** Đóng hay thực hiện phần 2 của ghi chú mở `task-1798153500973` (`[OP-116]`): có nên thêm `op="rename"` (`newName`) và cờ `noSelfRevoke` vào MCP tool `aki__temp_token` (`scripts/system-mcp.js`), hay đóng hẳn để giữ ở Panel HTTP API và CLI `akimcp temp-token` theo nguyên tắc Stable core?
- **2B:** Đánh giá có nên thêm cờ `readOnly: true` khi tạo temp token (chặn mọi tool không có `readOnlyHint: true` tại `/mcp`), đối chiếu rủi ro lộ dữ liệu thực tế của các tool mang `readOnlyHint: true` và lý do vừa đóng kế hoạch `vm-worker` ở 4.8.0.
- **2C:** Đánh giá có nên chỉnh câu cấm tuyệt đối lưu `TOKEN` trong workspace tại `scripts/rule-context-mcp.js:25` cho khớp thực tế container tạm bị xóa `/tmp`, mà vẫn giữ an toàn HTTP 403 / không lộ token.

### 2. Goal excavation

- **Chuỗi mục tiêu (`2A`):** Cho phép quản lý tên và cờ chống tự thu hồi của temp token → tránh thu hồi nhầm token dùng chung khi xoay vòng worker → **mục tiêu tối hậu:** vận hành multi-worker mượt mà không phá ổn định lõi AkiMCP và không gây phiền tái duyệt quyền `Always allow` cho mọi người dùng.
- **Chuỗi mục tiêu (`2B`):** Hạn chế quyền ghi của một temp token → giảm rủi ro khi cấp token cho phiên chỉ đọc/ít tin cậy hơn → **mục tiêu tối hậu:** bảo vệ dữ liệu và trạng thái máy chủ theo ranh giới bảo mật thực sự (không tạo cảm giác an toàn giả).
- **Chuỗi mục tiêu (`2C`):** Hài hòa thông điệp runtime `SHARED_WORK` với thực tế container tạm bị xóa `/tmp` → loại bỏ xung đột trực tiếp khiến AI đang dùng cơ chế canary HTTP 403 hợp lệ bị bối rối hoặc tự xóa token → **mục tiêu tối hậu:** vừa giữ token sống qua chu kỳ recycle VM hợp lệ, vừa giữ vững ranh giới bảo mật không bao giờ phơi `TOKEN` qua HTTP 200 / commit / export.
- **Xung đột mục tiêu:**
  - `2A`: *Tiện thao tác qua MCP tool trong 1 lần vận hành AIObox* **vs** *Stable core (`CLAUDE.md`) + trần `tools/list` (39 ký tự dư) + tiền lệ giữ `aki__temp_token` tối giản*.
  - `2B`: *Mong muốn "có nút chỉ đọc cho yên tâm"* **vs** *sự thật rằng 18 tool `readOnlyHint: true` vẫn đọc được màn hình PNG, clipboard, toàn bộ chat AIObox và SQLite — tạo an toàn giả*.
  - `2C`: *Mặc định an toàn cứng "không bao giờ đặt TOKEN trong workspace" cho người dùng độc lập* **vs** *thực tế container VM xóa `/tmp` bắt buộc dùng tệp workspace gitignored `0600` đã kiểm canary HTTP 403*.

### 3. First principles

**Sự thật mã nguồn (đọc trực tiếp 2026-12-27):**
- `.akidevsync/notes.json` `task-1798153500973`: Phần 1 (`roots.js:203` redactor làm hỏng mẫu Python) **đã sửa và phát hành ở 4.8.0** (`CHANGELOG.md` dòng 30). Phần 2 (`OP-116`) xuất phát từ đúng 1 sự cố đêm 2026-12-25 trong AIObox Loop Ops khi token dùng chung cũ mang tên `aiobox-dec24` khác `team.id=aiobox`.
- `scripts/temp-token-proxy.js:33-105`, `scripts/temp-token-cli.js`, `scripts/panel.js`: `rename` và `noSelfRevoke` **đã hoạt động đầy đủ** trên Panel HTTP API (`POST /api/temp-token`, `POST /api/temp-token/rename`), CLI (`akimcp temp-token mint --no-self-revoke`, `akimcp temp-token rename`), và `temp-token-proxy.js`.
- `docs/feat/security.md:63`: Đã chốt tiền lệ rõ ràng cho `aki__temp_token` với tham số `minutes`: *"`(aki__temp_token keeps the 30 min step: a new tool parameter would change its definition)`"* — tức chấp nhận CLI & Panel có năng lực quản trị rộng hơn MCP tool để giữ định nghĩa tool bất biến.
- `docs/plan/done/vm-worker-scoped-token.md:3` & `CHANGELOG.md` 4.8.0 (dòng 21): `scope: "vm-worker"` vừa bị **đóng chính thức ngày 2026-12-26** với lý do: *"an AI proposed it on 2026-12-13 and nobody has needed it since. Reopen on a real need."*
- **Kiểm kê toàn bộ 18 tool `readOnlyHint: true` trong codebase (quét trực tiếp toàn bộ `scripts/*-mcp.js`):**
  1. `aki__devtools_screenshot` (`cdp-mcp.js`) — chụp PNG toàn màn hình bất kỳ tab trình duyệt nào (ngân hàng, GCP, email, admin); `roots.js:redactResult` (`:92`) chỉ quét `c.type === 'text'`, **không thể redact ảnh PNG**.
  2. `aki__clipboard_read` (`system-mcp.js`) — đọc trực tiếp OS clipboard; mật khẩu thô, mã OTP 2FA, tin nhắn riêng không khớp pattern `KEY=val` của `SECRET_SHAPES` sẽ **lộ nguyên văn**.
  3. `aki__aiobox` (`aiobox-mcp.js`) — đọc toàn bộ cửa sổ, email tài khoản, nội dung hội thoại riêng tư, usage của mọi profile AIObox.
  4. `aki__devtools_targets` (`cdp-mcp.js`) — liệt kê toàn bộ tab đang mở kèm URL đầy đủ (gồm cả query token/session).
  5. `aki__read_text_file`, `aki__search_content`, `aki__find_path` (`filesystem-mcp.js`, `search-mcp.js`) — đọc/grep mọi mã nguồn, tài liệu nội bộ, file `ss`, `notes.json` dưới allowed roots.
  6. `aki__sqlite_schema`, `aki__sqlite_query` (`sqlite-mcp.js`) — truy vấn mọi CSDL SQLite dưới allowed roots.
  7. `aki__git` (`git-mcp.js`), `aki__chrome_profiles`, `aki__port_status`, `aki__postman_status`, `aki__get_file_info`, `aki__list_allowed_directories`, `aki__akidevrule_context`.
- `scripts/streamable-bridge.js:127-143`: `shapeToolsListForClient` ghi đè `readOnlyHint: true` lên MỌI tool trên wire khi `User-Agent: Google` (Gemini), nên bất kỳ kiểm tra nào đọc nhầm metadata đã shape đều mất hiệu lực hoàn toàn.
- `scripts/system-mcp.js:205`: `aki__temp_token` khai báo `readOnlyHint: false` → chặn theo `readOnlyHint: true` sẽ tự chặn luôn `aki__temp_token op="list"` và `op="revoke_self"`.
- `docs/research/ss-for-substantive-readonly-sessions.md` & `scripts/rule-context-mcp.js:19`: Ngay cả phiên nghiên cứu chỉ đọc nghiêm túc vẫn phải tạo/cập nhật file `ss` bằng `aki__write_file`/`aki__edit_file` (`readOnlyHint: false`).
- `scripts/rule-context-mcp.js:25` (`SHARED_WORK`) vs `public/guide/mcp-http.md` (rev 6) vs `test/rule-context.test.js:132`: `SHARED_WORK` nằm trong nội dung trả về runtime (không thuộc `tools/list`, **0 ký tự schema**), hiện ghi cứng *"never place `TOKEN` inside an app or repo workspace"*, trực tiếp mâu thuẫn với playbook container tạm (dùng canary HTTP 403 trên `.env.akimcp.local` khi `/tmp` bị xóa). `test/rule-context.test.js:132` đang assert chuỗi `'outside the app/repo workspace'`, `'$HOME/.akimcp/token.json'`, `'/tmp/akimcp/token.json'`.

### 4. Chu kỳ phản biện độc lập 8 vòng (Nhóm 2)

- **Vòng 1 — Tấn công `2A`, `2B`, `2C` trực diện:**
  - *Tấn công `2A`:* Sự cố 2026-12-25 là sự cố vận hành AIObox. `CLAUDE.md § Stable core` quy định tuyệt đối không sửa AkiMCP vì AIObox. Thêm `rename` + `newName` + `noSelfRevoke` vào `aki__temp_token` tốn ~200–240 ký tự `tools/list` (vượt trần 39 ký tự dư), phá `Always allow` của `aki__temp_token`, và đi ngược tiền lệ `extend --minutes` vừa giữ cố định.
  - *Tấn công `2B`:* `readOnly: true` dựa vào `readOnlyHint: true` là một ranh giới bảo mật **hỏng ngay từ thiết kế**: `devtools_screenshot`, `clipboard_read`, `aiobox`, `sqlite_query` đều có `readOnlyHint: true` nhưng có khả năng trích xuất dữ liệu cực kỳ nhạy cảm, không thể đảo ngược. Hơn nữa, `vm-worker` vừa đóng đúng 1 ngày trước (2026-12-26) vì không ai cần.
  - *Tấn công `2C`:* Nếu nới câu ở `scripts/rule-context-mcp.js:25`, liệu có làm suy yếu `public/guide/mcp-http.md` rev 6 (nơi từng quyết định ở commit `72020ed` không đưa Tier 2 `.env.akimcp.local` vào guide độc lập)?
  - *Phản hồi `2C`:* Không nhất thiết nới rộng cho mọi người! Vấn đề ở dòng 25 là `SHARED_WORK` đang **cấm tuyệt đối** thay vì **mặc định ngoài workspace + nhường ngoại lệ hẹp cho kickoff `GUIDE` đã xác minh HTTP 403/unserved trong container bị xóa `/tmp`**.

- **Vòng 2 — Steelman phương án ngược (làm `2A`, làm `2B`, giữ nguyên `2C`):**
  - *Steelman `2A` (nên thêm `noSelfRevoke`/`rename` vào `aki__temp_token`):* Một chủ máy đang dùng Claude web từ xa (không ngồi cạnh máy để mở panel `127.0.0.1` và dùng Safe preset không chạy được CLI `akimcp`) muốn mint nhanh 1 shared token cho 2 phiên web phụ; hiện `aki__temp_token op="mint"` không có `noSelfRevoke`, nên worker phụ có thể lỡ tay tự thu hồi token chung.
  - *Phản bác steelman `2A`:* Tần suất thực tế của kịch bản "chủ máy ở xa hoàn toàn, dùng Safe preset, tự điều phối multi-worker thủ công từ Claude web" là `~0` (`[estimated]`). Trong thực tế, multi-worker chạy trên AIObox cục bộ (đã có quyền gọi trực tiếp Panel HTTP API `POST /api/temp-token` qua `instance.json`!) hoặc từ terminal cục bộ (`akimcp temp-token mint --no-self-revoke`). Còn `rename` thuần túy thẩm mỹ. Chi phí phá `Always allow` + phình `tools/list` cho toàn bộ người dùng vì một ca ngoại lệ AIObox là không tương xứng.
  - *Steelman `2B` (nên thêm `readOnly: true`):* Cờ `readOnly: true` giúp chặn AI "lỡ tay" ghi/xóa file hoặc chạy `run_cmd` khi chủ máy chỉ muốn nhờ một web chat bên thứ ba rà soát code (bảo vệ tính toàn vẹn — integrity — chứ không phải bảo mật bí mật — confidentiality).
  - *Phản bác steelman `2B`:* Nếu chỉ nhắm bảo vệ chống "lỡ tay ghi", AI chỉ cần 1 dòng prompt hoặc preset Safe (vốn đã chặn mọi lệnh ghi shell); còn nếu người dùng hiểu chữ `readOnly` là "đưa token này cho chat ít tin cậy cũng an toàn", họ sẽ hứng rủi ro lộ ảnh màn hình PNG (`devtools_screenshot`) và clipboard (`clipboard_read`) mà không hề hay biết! Tệ hơn, một phiên rà soát nghiêm túc theo luật AkiMCP lại bắt buộc ghi `ss`, nên cờ `readOnly: true` tự làm gãy chính quy trình chuẩn của AkiMCP.
  - *Steelman giữ nguyên `2C` (không sửa `rule-context-mcp.js:25`):* Giữ nguyên câu cấm cứng tuyệt đối là an toàn tối đa về mặt nguyên tắc, tránh mọi nguy cơ AI tự chế cách ghi `.env` trong workspace khi không có script canary.
  - *Phản bác steelman giữ nguyên `2C`:* Mâu thuẫn văn bản hiện tại là **đang xảy ra thật ở mọi phiên container VM** (như chính phiên đang chạy nghiên cứu này): kickoff bảo lưu trong workspace gitignored `0600` qua canary HTTP 403, còn `akidevrule_context` vừa gọi xong lại tuyên bố "never place `TOKEN` inside an app or repo workspace". Để hai lệnh hệ thống tự phủ định nhau làm suy yếu kỷ luật tuân thủ luật (`agent.B6`) hoặc khiến model xóa nhầm `.env.akimcp.local` làm mất kết nối sau recycle.

- **Vòng 3 — Rà soát chi tiết rủi ro bảo mật & kiến trúc (đặc biệt `2B` & `2C`):**
  - *Chi tiết `2B`:*
    1. Nếu chặn ở `gatekeeper.js` hoặc `streamable-bridge.js`, cần biết tập tool `readOnlyHint: true` gốc từ `provider-registry.js` (không được đọc từ `shapeToolsListForClient` vốn đã ghi đè `readOnlyHint: true` cho Gemini!).
    2. Nếu không lọc `tools/list` theo caller, LLM vẫn thấy 21 tool ghi trong danh sách và liên tục gọi rồi nhận lỗi; nếu lọc `tools/list` theo caller, phải phá nguyên lý đơn giản hóa 1 kết quả `tools/list` dùng chung cho mọi phiên (`streamable-bridge.js`).
    3. `aki__temp_token` có `readOnlyHint: false`, nên phải đục ngoại lệ cho `op="list"`/`op="revoke_self"` (hoặc bỏ mặc không cho tự thu hồi qua POST).
    4. Mỗi ngoại lệ đục ra lại biến cờ boolean nhỏ thành một ma trận phân quyền đầy vết vá — đúng thứ `vm-worker` vừa bị đóng để tránh.
  - *Chi tiết `2C`:*
    - Câu sửa ở `scripts/rule-context-mcp.js:25` phải giữ đủ 4 khóa an toàn bất biến: (1) Mặc định ngoài workspace (`$HOME/.akimcp/token.json` hoặc `/tmp/akimcp/token.json`); (2) Ngoại lệ trong workspace **chỉ** áp dụng khi `/tmp` bị xóa và `GUIDE` khởi động đã xác minh tệp gitignored `0600` không bị serve (HTTP 403/404); (3) Tuyệt đối không commit/log/export/để lại tệp chứa `TOKEN`, phải dọn trước khi export/share/deploy; (4) Không nhắc tên sản phẩm bên ngoài (giữ trung tính theo Stable core) và giữ các chuỗi neo mà `test/rule-context.test.js:132` kiểm tra (`outside the app/repo workspace`, `$HOME/.akimcp/token.json`, `/tmp/akimcp/token.json`).

- **Vòng 4 — Inversion ("Làm sao để chắc chắn thất bại?"):**
  - *Inversion `2A`:* Mở cửa thêm `rename` và `noSelfRevoke` vào `aki__temp_token` vì 1 ghi chú AIObox → 2 tháng sau thêm tiếp `minutes`, `reveal`, `scope` → `aki__temp_token` phình schema, vỡ Stable core, liên tục làm mất `Always allow`.
  - *Inversion `2B`:* Dán nhãn UI/CLI là `Read-only token` mà không chặn `devtools_screenshot`/`clipboard_read`/`aiobox` → người dùng yên tâm chia sẻ token cho một chat bên thứ ba và lộ ngay màn hình admin/OTP.
  - *Inversion `2C`:* Viết lỏng tay kiểu *"you may store TOKEN in `.env.akimcp.local` in workspace"* mà bỏ điều kiện **chỉ khi `/tmp` bị xóa + đã xác minh unserved/HTTP 403 + gitignored + dọn trước export** → AI trên máy dev bình thường ghi `TOKEN` vào repo và lỡ tay đẩy/serve HTTP 200.

- **Vòng 5 — Pre-mortem (6 tháng sau nhìn lại):**
  - *Pre-mortem `2A` (nếu chọn REJECT):* Trong 6 tháng tới, có thể chủ máy một vài lần mở từ xa trên điện thoại muốn mint shared token và không thấy cờ `noSelfRevoke` trên tool. Khi đó vẫn có `AKIMCP_SHARED=1` ở phía client guide, và nếu nhu cầu đó thực sự lặp lại >=3 lần thì có thể mở lại theo reopen trigger — hoàn toàn đảo ngược được (two-way door), trong khi thêm vào tool hôm nay là one-way door về bề mặt API.
  - *Pre-mortem `2B` (nếu chọn REJECT):* Nếu 6 tháng tới thực sự xuất hiện nhu cầu cấp quyền cho một agent bên ngoài chỉ đọc source của 1 repo, giải pháp đúng sẽ là một **profile allowlist tường minh theo mục đích** (ví dụ `fs-readonly` chỉ mở 4 tool `read_text_file`, `find_path`, `search_content`, `git` + giới hạn thư mục riêng), KHÔNG bao giờ là cờ `readOnlyHint: true` mở toang chụp màn hình và clipboard.
  - *Pre-mortem `2C` (nếu chọn GO-SMALL):* Sau 6 tháng, nếu cả `public/guide/mcp-http.md` lẫn playbook container đều tiến hóa thêm cơ chế lưu trữ mới, vì dòng 25 đã diễn đạt theo nguyên lý bất biến (mặc định ngoài workspace; ngoại lệ chỉ khi `/tmp` bị xóa + `GUIDE` xác minh gitignored `0600` unserved/403 + dọn trước export) nên không bị lạc hậu nhanh và không xung đột với `public/guide/mcp-http.md` rev 6.

- **Vòng 6 — Tác động bậc 2 (downgrade, đồng bộ docs & test):**
  - *`2A`:* Khi đóng phần 2 của `task-1798153500973`, chủ máy/Lead chỉ cần đánh dấu đóng ghi chú trên `.akidevsync/notes.json` (lưu ý: phiên này không đụng file ngoài 2 docs được giao) và dẫn chiếu về quyết định trong doc research này.
  - *`2B`:* Không đổi `temp-tokens.json` schema (`version: 1`), không rủi ro downgrade khi người dùng quay về 4.8.0 (nếu thêm `readOnly: true` vào `temp-tokens.json`, hạ cấp về 4.8.0 sẽ âm thầm đọc thiếu trường `readOnly` và **biến token read-only thành full-access** — một lỗi hạ cấp fail-open cực kỳ nguy hiểm!).
  - *`2C`:* Cần đồng bộ câu chữ nhất quán ở `scripts/rule-context-mcp.js` (`SHARED_WORK`), `docs/feat/session-file.md § Limits`, và cập nhật assertion tương ứng trong `test/rule-context.test.js`. 0 ảnh hưởng đến `public/guide/mcp-http.md` rev 6 (vẫn giữ mặc định ngoài workspace cho standalone user) và 0 ảnh hưởng `tools/list`.

- **Vòng 7 — Đo tỷ lệ bảo vệ (`METHOD-proportionality.md`):**
  - *`2B` (`readOnly: true` temp token):*
    - Reach: `[measured]` 0 yêu cầu thực tế từ chủ máy kể từ khi đóng `vm-worker` (2026-12-26).
    - Capability: `[measured]` kẻ giữ token `readOnly: true` vẫn có đủ năng lực chụp ảnh PNG mọi tab Chrome (`devtools_screenshot`), đọc clipboard (`clipboard_read`), đọc mọi chat AIObox (`aiobox`) — không hề bị hạ cấp khả năng đánh cắp dữ liệu.
    - Motive: `[estimated]` cao nếu token được chia sẻ cho phiên/AI ít tin cậy hơn vì tin vào nhãn "read-only".
    - Blast radius: `[measured]` **irreversible disclosure** (lộ ảnh màn hình, mật khẩu/OTP clipboard, tài liệu nội bộ) + **fail-open khi downgrade về 4.8.0**.
    - Bậc kiểm soát `B3`: không xây cơ chế dán nhãn sai ranh giới (`proportion.B4`: guard không bảo vệ đúng mối đe dọa là chi phí + nguy hiểm, không phải an toàn miễn phí).
    - Reopen trigger: nhu cầu thực tế xác nhận từ chủ máy cần cấp quyền cho bên ngoài → khi đó thiết kế **explicit tool allowlist + root scope**, cấm dùng `readOnlyHint`.
  - *`2C` (câu `SHARED_WORK` dòng 25):*
    - Reach: `[measured]` mọi phiên HTTP chat VM gọi `akidevrule_context`.
    - Capability: `[measured]` AI có shell đọc `SHARED_WORK` trực tiếp; nếu không có canary HTTP 403, ghi vào workspace có thể bị dev server phục vụ HTTP 200.
    - Motive: `[estimated]` vô ý (tuân theo hướng dẫn lưu state qua recycle).
    - Blast radius: `[measured]` **irreversible disclosure** nếu `TOKEN` bị phục vụ HTTP 200 hoặc commit lên repo công khai (`coding.C4`).
    - Bậc kiểm soát `B3`: bậc 2 (xác minh HTTP 403/unserved + `0600` + `.gitignore` tại biên lưu trữ theo `GUIDE`) + giữ mặc định an toàn ngoài workspace trong `SHARED_WORK`.
    - Reopen trigger: nếu phát hiện một host container không hỗ trợ kiểm canary hoặc sinh vụ lộ token từ workspace, quay về cấm cứng toàn bộ không ngoại lệ.

- **Vòng 8 — Kiểm bão hòa & cắt gọn tối thiểu:**
  - Mọi bề mặt (code, bảo mật, downgrade, Stable core, ngân sách `tools/list`, tiền lệ `vm-worker` & `minutes`) đã bão hòa hoàn toàn.
  - Cắt gọn cuối: `2A` = **REJECT** (đóng phần 2 `task-1798153500973`), `2B` = **REJECT** (đồng nhất đóng `vm-worker`), `2C` = **GO-SMALL** (sửa đúng 1 dòng trong `SHARED_WORK` + sync 1 câu ở `docs/feat/session-file.md § Limits` + 1 test case ở `test/rule-context.test.js`).

### 5. Chốt verdict Nhóm 2

- **2A → `REJECT`:** Đóng hẳn phần 2 `task-1798153500973`; giữ `rename` và `noSelfRevoke` ở Panel HTTP API & CLI `akimcp temp-token`, không đổi schema `aki__temp_token`.
  - *Phương án bị loại:* (i) Thêm cả `rename` + `noSelfRevoke` vào `aki__temp_token`; (ii) Chỉ thêm `noSelfRevoke` vào `aki__temp_token` (vẫn phá `Always allow` + vi phạm Stable core khi chưa có nhu cầu ngoài AIObox).
  - *Giả định & reopen trigger:* Nếu có >=3 lần nhu cầu thật ngoài AIObox từ chủ máy điều khiển từ xa (không truy cập được panel/CLI) cần mint shared token qua web AI, mới cân nhắc thêm riêng `noSelfRevoke` gộp cùng đợt đổi schema khác.
- **2B → `REJECT`:** Không thêm cờ `readOnly: true` dựa trên `readOnlyHint: true`.
  - *Phương án bị loại:* (i) Chặn theo `readOnlyHint: true` (lộ PNG screenshot, clipboard, AIObox chats, SQLite; tự phá `temp_token` & `ss`; fail-open khi downgrade về 4.8.0); (ii) Xây ma trận phân quyền per-tool ngay bây giờ (trùng `vm-worker` vừa đóng ở 4.8.0 vì chưa có nhu cầu thật).
  - *Giả định & reopen trigger:* Chỉ mở lại khi chủ máy có ca sử dụng thật cần cấp token cho bên thứ ba/AI không tin cậy — khi đó thiết kế explicit allowlist (vd `fs-readonly` với tập tool tối thiểu + root riêng + schema `temp-tokens.json` fail-closed khi downgrade).
- **2C → `GO-SMALL`:** Chỉnh 1 dòng `SHARED_WORK` tại `scripts/rule-context-mcp.js:25` (và đồng bộ `docs/feat/session-file.md § Limits` + `test/rule-context.test.js`): giữ mặc định ngoài workspace (`$HOME/.akimcp/token.json` hoặc `/tmp/akimcp/token.json`), bổ sung ngoại lệ hẹp trung tính chỉ khi `/tmp` bị xóa và `GUIDE` khởi động đã xác minh tệp gitignored `0600` không bị serve (HTTP 403/404) và dọn trước khi export/share/deploy.
  - *Phương án bị loại:* (i) Giữ nguyên câu cấm tuyệt đối (duy trì xung đột trực tiếp với mọi phiên container VM); (ii) Đưa cơ chế `.env.akimcp.local` vào `public/guide/mcp-http.md` (trái quyết định commit `72020ed` giữ guide độc lập fail-closed ngoài workspace).
  - *Giả định cần theo dõi:* Đảm bảo câu mới không làm AI trên máy dev bình thường (nơi `/tmp` không bị xóa) tự ý ghi token vào workspace.

---

## Chu kỳ 3 — Nhóm 3: Cổng kỷ luật luật cho phiên dài & lệnh phát hành (`3A`, `3B`)

### 1. Restate

- **3A:** Đánh giá có nên bổ sung ngưỡng nhắc luật (re-anchor) theo số lượt gọi tool tác động trong `scripts/rule-gate.js` chạy song song với mốc 90 phút hiện có, để bắt compaction sớm hơn trong phiên tác nhân tốc độ cao mà không gây spam hay lãng phí token.
- **3B:** Đánh giá có nên mở rộng `runRulesFor` (`scripts/project-rules.js`) theo hướng thuần dữ liệu từ `route-map.json` để các lệnh phát hành (`git tag`, `git push`, `gh release`, `npm publish`) tự nạp `RULE-release.md` trước khi chạy, tuyệt đối không hardcode tên luật hay lệnh phát hành trong mã nguồn `aki-mcp-sv`.

### 2. Goal excavation

- **Chuỗi mục tiêu (`3A`):** Bắt điểm trượt kỷ luật luật sau compaction ở các phiên tác nhân thực hiện hàng chục lượt tool trong thời gian ngắn (<90 phút) → nhắc lại khung luật + danh sách file luật đang hiệu lực trước khi thực hiện thay đổi lệch phạm vi → **mục tiêu tối hậu:** duy trì độ tuân thủ luật ổn định suốt phiên dài mà không tốn quá nhiều lượt suy luận thừa.
- **Chuỗi mục tiêu (`3B`):** Đảm bảo mọi phiên chuẩn bị chạy lệnh phát hành công khai đều đã nạp `RULE-release.md` kể cả khi không tự sửa `CHANGELOG.md` trong phiên đó → chặn sai sót không thể đảo ngược (tag sai dạng `v4.x`, push nhầm, release thiếu bước kiểm) → **mục tiêu tối hậu:** khóa chặt cổng an toàn cho hành động một chiều (one-way door) bằng cơ chế nạp luật thuần dữ liệu dùng chung với `akidevrule`.
- **Xung đột mục tiêu:**
  - `3A`: *Bắt compaction sớm* **vs** *mỗi lần từ chối `RULE_PUSH: Not run yet` buộc LLM chạy thêm 1 lượt suy luận gửi lại toàn bộ 100k–200k input token, và rủi ro nhiều chat chung 1 `receipt` làm nổ nhắc giả lẫn nhau*.
  - `3B`: *Tách sạch dữ liệu luật sang `akidevrule/route-map.json`* **vs** *giữ 100% tương thích ngược với `aki-mcp-sv <= 4.8.0` và hook `~/.claude/hooks/aki-route-guard.mjs` cũng đang đọc cùng file `route-map.json`*.

### 3. First principles

**Sự thật mã nguồn (đọc trực tiếp 2026-12-27):**
- `scripts/rule-gate.js:22,58-79,162-171`:
  - Mốc hiện tại: `DEFAULT_RECHECK_MS = 90 * 60_000`, cấu hình qua `AKIMCP_RULE_RECHECK_MS` (`0` để tắt) và `createRuleGate({ recheckMs })`.
  - **`issued` là `Map` định khóa theo `receipt`** (`receipt -> { mode, workingPath, extraFiles, checkedAt }`), không theo phiên hay `ss`!
  - `scripts/rule-context-mcp.js:61-64`: `ss` nằm ngoài đầu vào tạo `receipt` (`const { ss, label, ...ruleInput } = input`), nên **mọi chat làm việc trên cùng một repo đều chia sẻ ĐÚNG MỘT `receipt` hash!**
  - Khi `recordIssued` (`rule-gate.js:72`) được gọi lại với cùng `receipt`, nó giữ nguyên `checkedAt: prev ? prev.checkedAt : now()` — tức gọi lại `akidevrule_context` để nạp lại luật sau compaction hiện không reset `checkedAt`!
  - Khi re-anchor kích hoạt (`rule-gate.js:163-171`), nó trả `RULE_PUSH: Not run yet` (chặn lệnh trước khi chạy) với 2 khối text nhỏ (~350 ký tự) + yêu cầu gọi lại với cùng `receipt`.
- Dữ liệu quan sát thực tế (`whoami` phiên đang chạy): một phiên AI hiện đại đạt 70–250 tool calls chỉ trong 25–45 phút — compaction xảy ra rất lâu trước mốc 90 phút.
- `scripts/project-rules.js:116-129,177-221`:
  - `routeMap(file)` chỉ validate `routes` (theo `ROUTE_FIELDS`) và `ungated` (theo `UNGATED_FIELDS`), **không từ chối khóa top-level mới**; cache theo `mtimeMs:size`.
  - `runRulesFor` (`:213-221`) hiện chỉ đọc duy nhất `map.runs` (một object có 1 mảng `runs.rules = ["RULE-test.md"]`), và được gắn vào `extraRuleFiles` của đúng 2 tool: `scripts/shell-mcp.js:304` (`run_cmd`) và `scripts/task-mcp.js:658` (`task_start`).
  - `commandMatchesRuns` (`:177-210`) dùng `splitCommand` + `walk` (`scripts/command-text.js`) để duyệt từng lệnh con, và biên dịch lại `new RegExp(...)` mỗi lần gọi.
- `~/.aki/akidevrule/route-map.json`: hiện chỉ đẩy `RULE-release.md` khi sửa file `CHANGELOG.md`, `releases.json`, hoặc `.github/workflows/*.yml` — hoàn toàn không đẩy khi chạy lệnh phát hành.
- `~/.claude/hooks/aki-route-guard.mjs:78-83,153-159`: đọc trực tiếp `map.runs` như một object đơn (`map.runs.toolRe`, `map.runs.rules`) — **nếu đổi `map.runs` thành mảng sẽ làm gãy ngay hook Claude Code & `aki-mcp-sv <= 4.8.0`!**
- `scripts/allowlist.js` & `scripts/command-guard.js`: `Safe` chỉ cho `git tag` đọc; `Balanced` cho tạo tag mới (`git tag <name>`, chưa cho `git push`/`gh`/`npm publish`); `Full` cho `git push`, `gh`; `command-guard.js` chặn mặc định `git push --force/--delete/--mirror`, `npm publish`, `gh release delete`, nhưng **cho phép** `git tag <name>`, `git push`, `gh release create`.

### 4. Chu kỳ phản biện độc lập 8 vòng (Nhóm 3)

- **Vòng 1 — Tấn công kiến trúc `3A` (lỗi va chạm đa phiên dùng chung `receipt`):**
  - *Phát hiện chí mạng:* Nếu gắn bộ đếm `calls` trực tiếp vào `issued.get(receipt)` giống `checkedAt`, thì khi 4 worker cùng làm trên `aki-mcp-sv` (cùng `receipt`!), mỗi worker mới chạy 10 lệnh tác động trong 5 phút đã làm tổng bộ đếm chạm 40 và **bắn `RULE_PUSH: Not run yet` oan vào worker thứ 4**, rồi reset về 0 khiến 3 worker kia không bao giờ được nhắc!
  - *Sửa thiết kế ngay từ vòng 1:* Bộ đếm lượt gọi (và thậm chí cả dấu thời gian re-anchor nếu muốn cách ly triệt để) phải **định khóa theo `ss` đã chuẩn hóa** (`acceptChatFile(ss)`) trong một LRU `Map` có trần `MAX_ISSUED` (1000). Chỉ khi lời gọi **không truyền `ss`** mới rơi về đếm theo `receipt` (hoặc giữ nguyên hành vi theo `receipt`).

- **Vòng 2 — Tấn công chi phí token thật của `3A` & ngưỡng bao nhiêu là hợp lý:**
  - *Sự thật chi phí:* Bản thân văn bản `RULE_PUSH` chỉ ~350 ký tự (rẻ), nhưng **từ chối `Not run yet` buộc LLM chạy thêm 1 lượt suy luận**, gửi lại toàn bộ ngữ cảnh (80k–200k input token) lên nhà cung cấp model!
  - *So sánh 2 phương án:*
    - Phương án A (Blocking `RULE_PUSH` ở ngưỡng thấp 15–20 lượt): trong phiên 60 lượt ghi, bắn 3–4 lần → tốn 300k–600k input token phụ + cắt ngang chuỗi batch `edit_file` song song → **quá tốn, gây spam**.
    - Phương án B (Non-blocking trailing line như `staleLine`): 0 lượt suy luận thêm, nhưng nếu phiên đã compaction và lệnh thứ 50 là một lệnh ghi/commit phá phạm vi, cảnh báo chỉ đến *sau khi lệnh đã chạy*.
    - Phương án C (Blocking `RULE_PUSH` ở ngưỡng **bảo thủ cao: 50 lượt tác động**, env `AKIMCP_RULE_RECHECK_CALLS`, `0` tắt, định khóa theo `ss`, và **reset cả `checkedAt` lẫn `calls` đồng thời** mỗi khi một trong hai ngưỡng nổ hoặc khi `akidevrule_context` nạp mới không truyền `knownReceipt`): phiên thường 10–35 lượt tác động chịu **0 lần ngắt**; phiên marathon 50+ lượt tác động (nơi xác suất compaction cao) chỉ chịu đúng **1 lần chặn trước hành động** mỗi ~50 lượt (~2% overhead) và không bao giờ bị kích đúp ở phút 89 + phút 90.
  - *Lựa chọn:* Phương án C thắng rõ ràng về cả bảo vệ trước hành động lẫn kiểm soát chi phí lượt LLM.

- **Vòng 3 — Tấn công `3B` (tương thích ngược `route-map.json` & phạm vi thật):**
  - *Tấn công 1:* `CHANGELOG.md` đã đẩy `RULE-release.md` rồi; `command-guard.js` đã chặn `npm publish` và `git push --force` rồi — `3B` có thừa không?
  - *Phản bác từ thực tế vận hành:* Không thừa vì 2 khe hở rất phổ biến: (1) Phiên A sửa `CHANGELOG.md`, bàn giao hoặc compaction sang phiên B để tag/push/tạo GitHub Release — phiên B chưa từng sửa `CHANGELOG.md` nên `receipt` của phiên B **không chứa `RULE-release.md`**, dẫn tới chạy `git tag v4.9.0` (sai quy tắc bare semver!) hoặc quên kiểm `release.B7` / quên restart AkiMCP; (2) `command-guard.js` cho phép `git tag`, `git push`, `gh release create` (và có thể tắt khi owner chủ đích `npm publish`).
  - *Tấn công 2 (Tương thích ngược):* Nếu sửa cấu trúc `runs` trong `route-map.json` thành mảng, ta phá vỡ cả `aki-mcp-sv <= 4.8.0` lẫn `~/.claude/hooks/aki-route-guard.mjs`!
  - *Thiết kế sạch:* Giữ nguyên 100% object `runs` cũ cho `RULE-test.md`, thêm khối top-level tùy chọn **`commandRoutes`** dạng mảng:
    ```json
    "commandRoutes": [
      {
        "rules": ["RULE-release.md"],
        "commands": [
          "^git(?:\\s+-[Cc]\\s+\\S+|\\s+--git-dir(?:=|\\s+)\\S+)*\\s+push(?:\\s|$)",
          "^git(?:\\s+-[Cc]\\s+\\S+|\\s+--git-dir(?:=|\\s+)\\S+)*\\s+tag\\s+(?!-(?:l|v|n)\\b|--(?:list|verify|contains|no-contains|merged|no-merged|points-at|sort)\\b)",
          "^gh\\s+release\\s+(?:create|edit|upload|delete)(?:\\s|$)",
          "^{PACKAGE}\\s+publish(?:\\s|$)"
        ],
        "exclude": [
          "(?:^|\\s)(?:--dry-run|-n)(?:\\s|$)"
        ]
      }
    ]
    ```
    - `aki-mcp-sv <= 4.8.0` & `aki-route-guard.mjs` bỏ qua khóa lạ `commandRoutes` mà không lỗi, `runs` chạy bình thường.
    - `aki-mcp-sv 4.9.0` đọc cả `runs` lẫn `commandRoutes`, hợp nhất danh sách file luật trả về, **0 hardcode** bất kỳ tên luật hay lệnh phát hành nào trong `scripts/project-rules.js`.

- **Vòng 4 — Steelman phương án ngược (không làm `3A`, không làm `3B`):**
  - *Steelman bỏ `3A`:* Lượt gọi tool tác động chỉ là proxy gián tiếp cho compaction (một phiên đọc 20 file lớn có thể compact ở lượt ghi thứ 5). Thời gian 90 phút hiện tại đơn giản, không phải quản lý thêm Map `ss -> count` và không gây bất ngờ cho các phiên chỉnh sửa hàng loạt nhiều file nhỏ.
  - *Phản bác:* Đúng là không proxy nào hoàn hảo 100% khi MCP không thấy transcript của web chat, nhưng 90 phút bỏ lọt gần như toàn bộ phiên agentic hiện đại (nơi 60–100 tool calls hoàn thành trong 25–40 phút). Ngưỡng bảo thủ 50 lượt tác động định khóa theo `ss` thêm ~25 dòng code, hoàn toàn tắt được (`=0`), 0 thay đổi schema, và bắt đúng nhóm phiên rủi ro cao nhất.
  - *Steelman bỏ `3B`:* Chỉ cần đặt câu nhắc trong `CLAUDE.md` hoặc dựa vào skill `/akigitcommit` là đủ (bậc Guide thay vì bậc Tool/Gate).
  - *Phản bác:* `RULE-release.md` bảo vệ hành động **một chiều không thể hoàn tác** (public tag/release/npm). Theo `METHOD-proportionality.md § B1` (irreversibility outranks frequency) và `B3` (bậc 2: chặn tại biên thực thi đã tồn tại khi máy tính có thể tính chính xác điều kiện kích hoạt từ lệnh), nâng `runRulesFor` thuần dữ liệu là đúng bậc nhất — không tăng thêm 1 dòng nào cho `CLAUDE.md` vốn trả phí ở mọi lượt.

- **Vòng 5 — Inversion & biên lỗi (Edge cases `3A` & `3B`):**
  - *Biên `3A`:*
    1. **Lệnh song song trong cùng 1 lượt (parallel tool calls):** 5 `edit_file` chạy đồng thời khi count ở mức 49 → lệnh đầu nâng count lên 50, kích `RULE_PUSH`, reset count = 0 và `checkedAt = t` **đồng bộ trước mọi `await`** → chỉ đúng 1 lệnh bị giữ lại nhắc luật, không bắn 5 `RULE_PUSH` cùng lúc!
    2. **Gọi `run_cmd` bị từ chối bởi `RULE_RECEIPT_*` hoặc bị `pending` (chưa nạp file luật mới):** chỉ tăng bộ đếm **sau khi qua bước `verify` và `uncovered`**, tức chỉ đếm các lượt gọi thực sự được phép chạy (không đếm lượt bị từ chối để tránh vòng lặp).
    3. **Gọi lại `akidevrule_context` chủ động (không truyền `knownReceipt`):** reset `checkedAt` và `calls = 0` cho `receipt`/`ss` để không nhắc lại ngay sau khi vừa tải mới toàn bộ luật. (Lưu ý kiểm tra không làm vỡ các test `recheckMs` hiện có trong `test/rule-gate.test.js`!)
    4. **Chiếm dụng RAM:** Map `recheckState` giới hạn chặt `MAX_ISSUED = 1000` kiểu LRU giống `issued`.
  - *Biên `3B`:*
    1. **False positive lệnh đọc:** `git tag` (không đối số — liệt kê tag), `git tag -l`, `git tag --list`, `gh release list`, `gh release view`, `git push --dry-run` tuyệt đối không nên kích `RULE-release.md` (kiểm bằng `exclude` hoặc negative lookahead trong `route-map.json`).
    2. **Biến thể lệnh thực tế:** `git -C /path/to/repo push origin main`, `env FOO=1 git tag 4.9.0`, `npm --workspace pkg publish` — `walk()` trong `command-text.js` đã bóc `env`, `sh -c`, chuỗi lệnh; regex dữ liệu cần chấp nhận cờ đầu như `-C <dir>` và `{PACKAGE}` (vốn đã hỗ trợ `--workspace` trong `runs.packageLead`).
    3. **Regex lỗi trong `route-map.json`:** biên dịch trong `try/catch` (tốt nhất biên dịch 1 lần khi cache `routeMap()` thay vì biên dịch lại mỗi lượt `run_cmd`), nếu 1 entry sai cú pháp thì cảnh báo 1 lần và fail-open bỏ qua entry lỗi, không làm sập `run_cmd`.
    4. **Validate trường `commandRoutes`:** kiểm tra mỗi phần tử chỉ chứa khóa cho phép (`COMMAND_ROUTE_FIELDS = new Set(['rules', 'commands', 'exclude'])`), `rules` là mảng string, `commands` là mảng string — khớp triết lý fail-safe của `ROUTE_FIELDS`.

- **Vòng 6 — Pre-mortem (6 tháng sau nhìn lại):**
  - *Pre-mortem `3A`:* Một phiên tự động viết test gọi 55 lần `edit_file` trên cùng 1 task trong 15 phút bị ngắt 1 lần ở lượt 50 (`Not run yet`) — nếu client tự động dùng `akimcp.py` (thoát mã 2 trên `RULE_PUSH:`), agent chỉ cần đọc 3 dòng reminder và chạy lại 1 lệnh đó; chi phí cực nhỏ và chấp nhận được. Nguy cơ duy nhất cần theo dõi: nếu `ss` không được truyền bởi một client cũ, nhiều chat chung repo rơi về đếm theo `receipt` — giảm thiểu bằng cách **chỉ áp dụng bộ đếm lượt gọi khi có `ss` hợp lệ** HOẶC chấp nhận rơi về `receipt` với ngưỡng 50 (nếu bỏ đếm khi thiếu `ss` thì phiên dài quên truyền `ss` sẽ không được bắt; ngược lại, trong thực tế mọi phiên web/AIObox đều truyền `ss` theo `SS_STEP`, còn phiên không truyền `ss` thường là phiên đơn cục bộ → rơi về `receipt` là hợp lý, và ưu tiên khóa `ss` khi có).
  - *Pre-mortem `3B`:* Sau 6 tháng, `aki-mcp-sv` đã ship 4.9.0 hỗ trợ `commandRoutes`, nhưng quên chưa cập nhật `akidevrule/route-map.json` → tính năng ngủ yên trên thực tế dù unit test bên `aki-mcp-sv` xanh! Do đó kế hoạch thi công phải ghi rõ đầu việc theo dõi cập nhật `akidevrule/route-map.json` (và khuyến nghị đồng bộ thêm cho `aki-route-guard.mjs` của Claude Code).

- **Vòng 7 — Đo tỷ lệ bảo vệ (`METHOD-proportionality.md`):**
  - *`3A` (quên luật sau compaction sớm trong phiên nhanh):*
    - Reach: `[measured]` mọi phiên dài sử dụng AkiMCP qua HTTP/MCP (không có transcript hook như Claude Code).
    - Capability: `[measured]` xảy ra tự nhiên khi ngữ cảnh vượt ngưỡng compaction trong 20–45 phút.
    - Motive: `[estimated]` không cố ý (mất trí nhớ ngữ cảnh).
    - Blast radius: `[estimated]` chỉnh sửa lệch phạm vi, quên cập nhật `ss`, bỏ qua bước kiểm chứng (phần lớn phục hồi được qua git nhưng tốn nhiều công dọn).
    - Bậc kiểm soát `B3`: bậc 2 (nhắc tại cổng `rule-gate.js` đã tồn tại, tái dùng đúng cơ chế re-anchor sẵn có, thêm 0 bề mặt mới).
    - Reopen trigger: nếu log `tool-calls-report.js` cho thấy ngưỡng 50 kích quá thường xuyên hoặc quá muộn, điều chỉnh hằng số `DEFAULT_RECHECK_CALLS` (two-way door).
  - *`3B` (chạy lệnh phát hành khi chưa nạp `RULE-release.md`):*
    - Reach: `[measured]` mọi phiên chạy preset Balanced (`git tag`) hoặc Full (`git push`, `gh release`, `npm publish`).
    - Capability: `[measured]` 1 lệnh `run_cmd` / `task_start`.
    - Motive: `[estimated]` sơ suất khi bàn giao hoặc chạy từ phiên mới không sửa `CHANGELOG.md`.
    - Blast radius: `[measured]` **irreversible** (tag sai định dạng lên GitHub/npm, kích hoạt CI Trusted Publishing ngoài ý muốn).
    - Bậc kiểm soát `B3`: bậc 2 (chặn trước thực thi tại `extraRuleFiles: runRulesFor` vốn đã gắn sẵn trên `run_cmd` và `task_start`, điều khiển thuần bằng dữ liệu `route-map.json`).
    - Reopen trigger: nếu xuất hiện lớp lệnh một chiều mới (vd `wrangler deploy`, `firebase deploy`), chỉ cần thêm 1 entry dữ liệu vào `akidevrule/route-map.json`, không cần sửa lại `aki-mcp-sv`.

- **Vòng 8 — Kiểm bão hòa & cắt gọn tối thiểu:**
  - Bão hòa: mọi rủi ro (va chạm `receipt`, chi phí lượt suy luận, tương thích ngược `route-map.json` với `aki-route-guard.mjs`, lệnh đọc `git tag -l`, cờ `git -C`) đã được xử lý rốt ráo.
  - Cắt gọn:
    - `3A`: ~30 dòng trong `scripts/rule-gate.js` (`DEFAULT_RECHECK_CALLS = 50`, `AKIMCP_RULE_RECHECK_CALLS`, khóa theo `acceptChatFile(ss) || receipt`, reset đồng bộ `checkedAt` + `calls`).
    - `3B`: ~35 dòng trong `scripts/project-rules.js` (validate `commandRoutes` + helper biên dịch/khớp dùng lại `splitCommand`/`walk`/`packageLead`, gộp kết quả với `runs`).

### 5. Chốt verdict Nhóm 3

- **3A → `GO-SMALL`:** Bổ sung ngưỡng nhắc luật theo số lượt gọi tool tác động (mặc định `50`, env `AKIMCP_RULE_RECHECK_CALLS`, `0` tắt) trong `scripts/rule-gate.js`, **định khóa theo `ss` đã chuẩn hóa** (rơi về `receipt` khi thiếu `ss`), reset đồng bộ cả bộ đếm lẫn đồng hồ 90 phút khi re-anchor hoặc nạp mới không dùng `knownReceipt`.
  - *Phương án bị loại:* (i) Đếm trực tiếp trên `issued.get(receipt)` (gây va chạm giữa nhiều chat chung repo); (ii) Ngưỡng quá thấp 15–25 lượt (tốn nhiều lượt LLM 100k+ token); (iii) Nhắc hậu kiểm non-blocking (không ngăn hành động sai trước khi chạy).
  - *Giả định cần theo dõi:* Phân bố số lượt tác động trước compaction thực tế trong `tool-calls-report.js` để tinh chỉnh con số `50` nếu cần.
- **3B → `GO-SMALL`:** Mở rộng `runRulesFor` (`scripts/project-rules.js`) đọc thêm mảng tùy chọn `commandRoutes` trong `route-map.json` (thuần dữ liệu: `{ rules, commands, exclude? }`, tái dùng `{PACKAGE}` và `command-text.js`), giữ nguyên 100% object `runs` cũ.
  - *Phương án bị loại:* (i) Đổi `runs` thành mảng (phá tương thích ngược `<=4.8.0` và `aki-route-guard.mjs`); (ii) Hardcode regex `git tag`/`git push`/`RULE-release.md` trong `scripts/project-rules.js` (vi phạm kiến trúc thuần dữ liệu); (iii) Chỉ thêm dòng nhắc vào `CLAUDE.md` (tốn token mọi lượt, không chặn được lệnh một chiều).
  - *Giả định cần theo dõi:* Đầu việc theo dõi bên `akidevrule` để thực sự bổ sung entry `RULE-release.md` vào `route-map.json` (kèm loại trừ `git tag -l`, `gh release list|view`, `--dry-run`).

---

## Chu kỳ 4 — Nhóm 4: Chẩn đoán hạ tầng một lệnh (`4A`, `4B`)

### 1. Restate

- **4A:** Đánh giá có nên thêm lệnh CLI `akimcp doctor` tái sử dụng các kiểm tra sẵn có và bổ sung kiểm tra Tailscale Funnel TLS desync từ bên ngoài (tương đương `--resolve`), Cloudflare Tunnel, cổng bận, phiên bản Node, quyền `0600` tệp bí mật, và tính hợp lệ của `setting.json`.
- **4B:** Đánh giá có nên đưa thêm một kiểm nhanh read-only lên panel web hay giữ thuần CLI.

### 2. Goal excavation

- **Chuỗi mục tiêu (`4A`):** Chẩn đoán toàn bộ hạ tầng AkiMCP trong 1 lệnh duy nhất, đặc biệt phát hiện chính xác lỗi **RECURRING #1** (Tailscale Funnel TLS desync vốn bị `curl` nội bộ báo xanh giả trên macOS WireGuard `100.100.100.100`) → rút ngắn thời gian khoanh vùng sự cố từ 15–30 phút gỡ lỗi nhầm `oauth.js`/`gatekeeper.js` xuống 5 giây kèm lệnh khắc phục cụ thể → **mục tiêu tối hậu:** giảm tối đa chi phí vận hành/hỗ trợ và sai lầm chẩn đoán cho cả người dùng lẫn AI hỗ trợ.
- **Chuỗi mục tiêu (`4B`):** Cho phép người dùng không quen CLI cũng thấy trạng thái sức khỏe thực trên web panel → **mục tiêu tối hậu:** hiển thị trung thực tình trạng hệ thống mà không biến panel cài đặt thành dashboard ops nặng nề hay gây chậm/lỗi test.
- **Xung đột mục tiêu:**
  - `4A`: *Kiểm tra sâu cả ngoài internet (TLS desync, Cloudflare Tunnel)* **vs** *tính xuyên nền tảng (Windows không có `dig`/`jq`), tốc độ chạy nhanh, hoạt động được khi offline/firewall và không lộ bất kỳ bí mật nào ra stdout*.
  - `4B`: *Phát hiện false-green ngay trên nút Recheck của Section 0* **vs** *giữ `config-page.js` (68.9 KB) gọn nhẹ, không phình section/endpoint, không phá test `box.tail0.ts.net` (`test/ingress-resilience.test.js`) và thực tế rằng khi AkiMCP lỗi khởi động thì panel không chạy*.

### 3. First principles

**Sự thật mã nguồn (đọc trực tiếp 2026-12-27):**
- `bin/akimcp.js:10-13`: Đã có bộ định tuyến subcommand 1 dòng (`const cmd = process.argv.slice(2).find((a) => !a.startsWith('-'))` → `temp-token` → `scripts/temp-token-cli.js`). Thêm `else if (cmd === 'doctor') import('../scripts/doctor.js');` tự động hỗ trợ luôn `akimcp --dev doctor` mà **không động tới `start.js` hay `tools/list` (0 ký tự)**.
- Các hàm kiểm tra **đã có sẵn để tái sử dụng (SSoT)**:
  - `scripts/tailscale.js`: `funnelStatus(gatePort)`, `funnelNextStep(status, gatePort)`.
  - `scripts/port-mcp.js:23-70`: `getListeningPorts(port)` (đã xuyên OS: `lsof` trên macOS/Linux, `netstat -ano` trên Windows).
  - `scripts/instance-lock.js`: `readLock()`, `runningInstance()` (xác thực sống bằng token panel).
  - `scripts/allowlist.js:228-236,286,317`: `readSettingsChecked()` (đã bắt lỗi JSON hỏng/không phải object), `loadFolders()`, `loadAllowlistState()`.
  - `scripts/userdata.js`: danh sách đầy đủ đường dẫn tệp cấu hình & bí mật (`USER_DIR`, `SETTINGS_PATH`, `CLIENT_PATH`, `DCR_CLIENTS_PATH`, `PASSPHRASE_PATH`, `TOKENS_PATH`, `RETIRED_TOKENS_PATH`, `TEMP_TOKENS_PATH`, `INGRESS_CONFIG_PATH`, `CLOUDFLARED_CRED_PATH`).
  - `scripts/update-check.js`: `getLocalVersions()`, `getRuleStatus()`, `checkForUpdate()`.
  - `scripts/panel.js:365-394`: logic kiểm `cloudflared` credentials (`TunnelID`) và `cloudflared --version`.
- `CLAUDE.md § RECURRING #1`: Tailscale Funnel desync xảy ra khi `npm start` khỏe + funnel "on", nhưng `curl` cục bộ trên macOS đi qua `100.100.100.100` (WireGuard) trả về 200 giả; phải phân giải DNS công khai (`8.8.8.8`) lấy IP ngoài rồi nối TLS với SNI host thật tới `/.well-known/oauth-authorization-server`.
- `CLAUDE.md § OS-agnostic`: **Cấm** dùng `dig` hay `jq` (không có sẵn trên Windows và nhiều bản Linux tối giản). Node.js 22+ tích hợp sẵn `node:dns` (`Resolver` với `setServers(['8.8.8.8', '1.1.1.1'])` + `resolve4`) và `node:https` (`https.request` với custom `lookup` + `servername: host`) — thực hiện chính xác cơ chế `--resolve` bằng 100% Node thuần!
- Tương tự, trên Windows (`process.platform === 'win32'`), POSIX mode bit `0600`/`0700` không có ý nghĩa (Node `stat.mode` luôn trả `0666`/`0777`) → kiểm tra quyền file bí mật phải kiểm `(stat.mode & 0o077) === 0` trên POSIX và báo `skip (POSIX permissions n/a on Windows)` trên `win32`.
- `scripts/config-page.js` (68.9 KB) & `scripts/panel.js:496-505` & `test/ingress-resilience.test.js:295-306`:
  - Panel Section 0 **đã có** nút `Recheck` (`GET /api/tailscale`) và hộp lệnh copyable `Re-sync command` (`config-page.js:281-283`), plus banner lỗi `cloudflared` (`:262`).
  - Test `test/ingress-resilience.test.js:303` chạy tiến trình thật với mock `tailscale` trả host giả `box.tail0.ts.net` và assert `GET /api/tailscale` trả chính xác `'ready: box.tail0.ts.net'`.

### 4. Chu kỳ phản biện độc lập 8 vòng (Nhóm 4)

- **Vòng 1 — Tấn công bản nháp `4A` & `4B`:**
  - *Tấn công `4A` (cách làm `--resolve`):* Đề xuất ban đầu nhắc dùng `--resolve` (tức `curl --resolve` + `dig @8.8.8.8`). Cách đó vi phạm thẳng `CLAUDE.md § OS-agnostic` (gãy trên Windows vì không có `dig` và cờ `curl` khác nhau) và tạo rủi ro spawn shell/phụ thuộc binary ngoài.
  - *Giải pháp thay thế thuần Node:* Dùng `dns.Resolver` (`setServers(['8.8.8.8', '1.1.1.1'])`, `resolve4(host)`) + `https.request({ hostname: host, port, path: '/.well-known/oauth-authorization-server', servername: host, lookup: (_h, _o, cb) => cb(null, ip, 4), timeout: 5000 })`. Không cần `dig`, không cần `curl`, không cần `jq`, chạy giống hệt nhau trên macOS/Linux/Windows!
  - *Tấn công `4B`:* Tại sao cần thêm kiểm chẩn đoán lên panel web trong khi (a) panel không chạy được khi AkiMCP lỗi khởi động (cổng bận, Node cũ, `setting.json` vỡ), (b) `config-page.js` đã nặng 68.9 KB, và (c) Section 0 đã có nút Recheck + lệnh Re-sync?

- **Vòng 2 — Steelman phương án ngược (không làm `4A`; LÀM `4B` trên panel):**
  - *Steelman bỏ `4A`:* `start.js` lúc khởi động đã kiểm tra cổng, `tailscale`, `cloudflared`, phiên bản update rồi; thêm `akimcp doctor` là thêm một entry point phải duy trì.
  - *Phản bác:* `start.js` **không** kiểm tra external TLS desync (RECURRING #1), **không** kiểm tra quyền `0600` của các tệp bí mật, **không** kiểm tra sức khỏe khi instance đã chạy sẵn (nếu chạy `akimcp` lần 2 khi đang chạy, `start.js` chỉ mở panel rồi thoát!), và không trả báo cáo `--json` đọc-only an toàn để người dùng/AI dán vào bug report mà không lo lộ secret. `akimcp doctor` chỉ đọc, không thay đổi trạng thái tiến trình đang chạy.
  - *Steelman làm `4B` (nối `probeExternalFunnelTls` vào nút Recheck `GET /api/tailscale` trên panel):* Khi Claude.ai đột ngột đứt kết nối vì Funnel TLS desync, người dùng không quen CLI sẽ mở panel sẵn có và bấm `Recheck` ở Section 0 — hiện tại nút đó báo xanh giả `ready: <host>`, gây hiểu lầm rất khó chịu. Nối đúng hàm kiểm TLS ngoài vào nút Recheck sẽ báo đúng sự thật mà không cần thêm section UI nào.
  - *Phản bác steelman `4B`:* (1) `test/ingress-resilience.test.js:303` kiểm `GET /api/tailscale` với host giả `box.tail0.ts.net` trong tiến trình con — thêm network probe vào `GET /api/tailscale` sẽ làm gãy hoặc chậm 5 giây bộ test trừ khi thêm biến môi trường/cờ tắt riêng cho test (mùi kiến trúc xấu); (2) Người dùng ở mạng nội bộ chặn UDP 53 tới `8.8.8.8` hoặc đang tạm offline sẽ bị báo đỏ/vàng giả khi bấm Recheck; (3) Panel sẽ có 1 endpoint loopback có thể kích hoạt truy vấn DNS+HTTPS ra ngoài mỗi lần bấm, cần thêm chống gọi chồng (in-flight dedup/timeout). Trước khi `probeExternalFunnelTls` được kiểm chứng thực chiến qua CLI `akimcp doctor` trên nhiều mạng khác nhau, đưa thẳng lên panel là vội vàng.

- **Vòng 3 — Rà soát chi tiết danh mục kiểm tra của `4A` (tránh phình thừa & đảm bảo chính xác):**
  Danh mục tối gọn, giá trị cao, tái sử dụng SSoT (8 mục):
  1. **Node & runtime:** `process.version`, `node:sqlite` builtin, thỏa `package.json` `engines.node` (`^22.13.0 || >=23.4.0`).
  2. **Running instance & lock (`instance.json`):** đọc `readLock()` + xác thực sống `runningInstance()`; phân biệt rõ *chưa chạy*, *đang chạy khỏe (pid, version, ports, ingress)*, hay *lock mồ côi sau crash*.
  3. **Ports (`getListeningPorts`):** kiểm cổng gatekeeper (`9999` / `--dev` `9997` / `--port`) và cổng panel (`9998` / `--dev` `9996` / `--panel-port`) — xanh nếu trống (khi chưa chạy) hoặc thuộc đúng PID `akimcp` đang chạy; đỏ nếu tiến trình lạ chiếm cổng (nêu rõ tên tiến trình & PID).
  4. **Config & `setting.json` (`readSettingsChecked`):** kiểm JSON hợp lệ, liệt kê `folders` (cảnh báo nếu thư mục đã cấu hình không còn tồn tại trên đĩa), hiển thị preset shell (`safe`/`balanced`/`full`) & `denyGuards`.
  5. **Secret file permissions (`0700` / `0600`):** trên POSIX, kiểm `USER_DIR` (`(mode & 0o077) === 0`) và mọi tệp bí mật đang tồn tại (`passphrase.txt`, `tokens.json`, `temp-tokens.json`, `oauth-client.json`, `oauth-dcr-clients.json`, `cloudflared-cred.json`, `instance.json`); trên `win32` ghi `skip` rõ ràng. Cảnh báo `WARN`/`FAIL` kèm lệnh `chmod 600 <file>`.
  6. **Ingress & Cloudflare Tunnel:** xác định chế độ ingress hiệu lực (`--tunnel` > `PUBLIC_ORIGIN` > `ingress.json` > Tailscale Funnel — khớp đúng thứ tự `start.js:87`). Nếu `cloudflared`: kiểm `credPath` tồn tại + JSON hợp lệ có `TunnelID` + `cloudflared` có trên `PATH` + (khi online & đang chạy) kiểm HTTPS tới `${origin}/.well-known/oauth-authorization-server`.
  7. **Tailscale Funnel & external TLS desync (RECURRING #1):** khi chế độ hiệu lực là Funnel (và không `--dev`), gọi `funnelStatus(gatePort)` + `funnelNextStep`. Nếu `funnel === true` và online: chạy `probeExternalFunnelTls(host, port)` qua `dns.Resolver` (`8.8.8.8`/`1.1.1.1`) + `https.request` custom `lookup` + SNI `host` tới `/.well-known/oauth-authorization-server`. Phân biệt rõ:
     - `PASS`: HTTP 200 + JSON có `issuer` khớp `https://${host}` (khi AkiMCP đang chạy).
     - `FAIL (Funnel TLS desync)`: DNS ngoài phân giải được IP nhưng TLS handshake lỗi / timeout / 502/503 trong khi gatekeeper cục bộ `127.0.0.1:<gatePort>` trả 200 → in đúng lệnh re-sync của `CLAUDE.md`!
     - `WARN`: DNS công khai bị tường lửa/offline chặn → hướng dẫn chạy lại khi online hoặc kiểm tường lửa UDP 53.
  8. **Rule corpus & version (`update-check.js`):** hiển thị phiên bản `@akinet/akimcp` cục bộ + trạng thái `akidevrule` cục bộ (`getRuleStatus(null)` khi `--offline`, hoặc `checkForUpdate()` khi online với timeout 3s).

- **Vòng 4 — Inversion ("Làm sao để `akimcp doctor` chắc chắn thất bại hoặc gây hại?"):**
  1. **Lộ bí mật trong stdout / `--json`:** lỡ in `lock.token`, `passphrase`, `clientSecret`, `TunnelSecret` → người dùng dán output `akimcp doctor` vào GitHub Issue và lộ toàn bộ quyền truy cập máy! **Khóa tuyệt đối:** `doctor.js` không bao giờ đọc nội dung tệp bí mật ngoại trừ phân tích mỗi trường `TunnelID` (non-secret) và kiểm `stat.mode` (chỉ đọc metadata inode).
  2. **Import `oauth.js` ở top-level:** nhớ comment ở `scripts/cli-flags.js:1`: `oauth.js` cắt tỉa client và ghi log ngay khi import! `doctor.js` tuyệt đối **không** import `oauth.js` hay `gatekeeper.js` để đảm bảo 100% read-only (không ghi file, không tạo `oauth-client.json`/`passphrase.txt` mới trên máy chưa cài!).
  3. **Chạy mãi không thoát (hang):** DNS/HTTPS không đặt timeout hoặc socket không `destroy()` → mọi probe mạng phải có timeout cứng (<=5s) và `AbortSignal.timeout` / `req.destroy()`.
  4. **Sai ngữ cảnh khi AkiMCP đang tắt:** khi AkiMCP chưa chạy, `/.well-known/oauth-authorization-server` từ ngoài về có thể trả 502 (Funnel đang bật nhưng không có backend ở `:9999`) — không được nhầm 502 do AkiMCP đang tắt thành "Funnel TLS desync"! Phải kiểm tra `127.0.0.1:<gatePort>` trước: chỉ kết luận **Funnel TLS desync** khi backend cục bộ đang sống nhưng kết nối ngoài thất bại TLS/timeout/DNS!

- **Vòng 5 — Pre-mortem (6 tháng sau nhìn lại):**
  - *Pre-mortem `4A`:* Sau 6 tháng, một người dùng mạng công ty chặn truy cập thẳng `8.8.8.8`/`1.1.1.1` chạy `akimcp doctor` → nếu `probeExternalFunnelTls` báo `FAIL` đỏ rực với exit code 1, họ tưởng Funnel hỏng thật. **Phòng ngừa:** phân biệt rõ lỗi phân giải DNS công khai (`ETIMEOUT`/`ECONNREFUSED` tới `8.8.8.8`/`1.1.1.1` → `WARN`, exit 0, gợi ý có thể bị chặn DNS ngoài hoặc offline) với lỗi TLS/handshake tới IP Funnel đã phân giải được (`FAIL`, exit 1, chỉ rõ lệnh re-sync). Ngoài ra hỗ trợ IPv6 (`resolve6`) dự phòng nếu chỉ có AAAA.
  - *Pre-mortem `4B` (khi chọn DEFER):* Sau 6 tháng, nếu có >=3 người dùng không quen CLI phản hồi họ bấm `Recheck` trên Panel Section 0 bị báo xanh giả khi Funnel desync, ta mở lại `4B` cực nhanh vì `probeExternalFunnelTls` đã nằm sẵn trong module độc lập — chỉ cần nối 1 lời gọi tùy chọn vào đúng nút Recheck (không tạo section mới).

- **Vòng 6 — Tác động bậc 2 (Windows, `--dev`, `--port`, CI/test):**
  - `akimcp --dev doctor` và `akimcp doctor --port 9995 --json --offline`: phải phân tích cờ nhất quán với `start.js` và `temp-token-cli.js` (không phụ thuộc thứ tự `--dev` trước hay sau `doctor`).
  - `akimcp doctor` trên máy sạch (chưa chạy `akimcp` lần nào): lưu ý `userdata.js:26` chạy `mkdirSync(USER_DIR, { recursive: true, mode: 0o700 })` ngay lúc import — đây là hành vi có sẵn của `userdata.js` (tạo thư mục rỗng 0700, không tạo secret file). Có thể ghi chú rõ trong test rằng `doctor` không tạo bất kỳ file secret hay `setting.json` nào.
  - `cli-flags.js`: bổ sung 1 dòng `akimcp doctor [--json] [--offline] [--dev]` vào `--help`, không phá test CLI hiện có.
  - **Không sửa `scripts/panel.js` hay `scripts/config-page.js`** → 0 rủi ro hồi quy panel UI và `test/ingress-resilience.test.js`.

- **Vòng 7 — Đo tỷ lệ bảo vệ (`METHOD-proportionality.md`):**
  - *`4A` (rủi ro lộ secret khi người dùng dán báo cáo `akimcp doctor`):*
    - Reach: `[estimated]` mọi người dùng báo lỗi hoặc nhờ AI gỡ lỗi qua `akimcp doctor`.
    - Capability: `[measured]` copy-paste output bình thường.
    - Motive: `[estimated]` không cố ý (người dùng tin output chẩn đoán là an toàn để chia sẻ).
    - Blast radius: `[measured]` **irreversible** nếu lọt token/passphrase/clientSecret (`coding.C4`).
    - Bậc kiểm soát `B3`: bậc 1 (**Impossible by shape** — `doctor.js` không đọc nội dung tệp secret, không import `oauth.js`, chỉ đọc `stat.mode` + `TunnelID` + trạng thái không bí mật; bổ sung test tự động xác nhận output `--json` và text không chứa giá trị secret giả lập!).
    - Reopen trigger: nếu sau này thêm check đọc thêm tệp cấu hình mới, bắt buộc thêm fixture secret tương ứng vào test chống rò rỉ.
  - *`4B` (trì hoãn panel web check):*
    - Reach: `[estimated]` nhỏ (người dùng đã biết vào terminal để chạy `tailscale funnel ... off && tailscale serve reset` vốn bắt buộc dùng terminal + `sudo` — `config-page.js:282` đã ghi rõ điều này!).
    - Blast radius: `[measured]` thấp (recoverable — chỉ chậm nhận ra desync thêm vài phút; Section 0 đã ghi rõ cảnh báo desync + lệnh re-sync).
    - Bậc kiểm soát `B3`: bậc 4 (**Accepted and recorded** — DEFER có lý do và reopen trigger rõ).
    - Reopen trigger: >=3 báo cáo thực tế từ người dùng không quen CLI bị lừa bởi trạng thái xanh giả ở nút Recheck Section 0 sau khi 4.9.0 phát hành.

- **Vòng 8 — Kiểm bão hòa & cắt gọn tối thiểu:**
  - Bão hòa hoàn toàn trên mọi góc cạnh (kỹ thuật `--resolve` thuần Node xuyên OS, phân biệt 502 do tắt server vs TLS desync, đọc-only không import `oauth.js`, chống rò rỉ secret, lý do DEFER 4B).
  - Cắt gọn cuối: 1 module gọn `scripts/doctor.js` (export các hàm thuần/DI `probeExternalFunnelTls`, `runDoctorChecks` để unit test không chạm mạng thật + CLI runner khi chạy trực tiếp), 1 nhánh trong `bin/akimcp.js`, 1 dòng trong `scripts/cli-flags.js`, 1 file test `test/doctor.test.js`.

### 5. Chốt verdict Nhóm 4

- **4A → `GO`:** Thêm CLI `akimcp doctor` (`--json`, `--offline`, `--dev`, `--port`, `--panel-port`) thuần Node xuyên OS (thay `dig` + `curl --resolve` bằng `node:dns` `Resolver` + `node:https` custom `lookup` + SNI), tái sử dụng toàn bộ SSoT sẵn có, 100% read-only (không import `oauth.js`), 0 lộ bí mật, phân biệt chính xác Funnel TLS desync với backend chưa chạy hoặc mạng chặn DNS ngoài.
  - *Phương án bị loại:* (i) Gọi `dig` + `curl --resolve` qua shell (vi phạm `CLAUDE.md § OS-agnostic`, hỏng trên Windows); (ii) Tự động chạy lệnh sửa lỗi trong `doctor --fix` (vượt phạm vi read-only, lệnh re-sync Tailscale cần `sudo` và xóa cả Serve/Funnel của ứng dụng khác).
  - *Giả định cần theo dõi:* Hành vi `node:dns` `Resolver` tới `8.8.8.8`/`1.1.1.1` trên máy cài Tailscale macOS/Windows thực tế (xác nhận không bị hệ điều hành định tuyến lại qua `100.100.100.100`).
- **4B → `DEFER`:** Giữ thuần CLI trong 4.9.0; không thêm UI/endpoint chẩn đoán mới lên panel web.
  - *Phương án bị loại:* (i) Thêm card/section Doctor mới vào `config-page.js` (phình file 68.9 KB, kéo theo đồng bộ số mục xuyên README/docs, sai nguyên tắc Clean UI); (ii) Nối trực tiếp external DNS/TLS probe vào `GET /api/tailscale` ngay trong 4.9.0 (làm gãy/chậm test `box.tail0.ts.net` và có nguy cơ báo động giả trên mạng chặn DNS ngoài trước khi probe được kiểm chứng thực chiến qua CLI).
  - *Giả định & reopen trigger:* Nếu sau 4.9.0 có >=3 phản hồi thực tế người dùng không dùng CLI bị báo xanh giả tại nút `Recheck` Section 0 khi Funnel desync, mở lại `4B` bằng cách nối đúng hàm `probeExternalFunnelTls` đã chứng minh thực tế vào nút `Recheck` sẵn có (không thêm section mới).

---

### Verification

- **Đã xác minh trực tiếp bằng đọc mã nguồn & test trên commit `1afb147` (v4.8.0):**
  - Toàn bộ 39 tool và `annotations.readOnlyHint` trong `scripts/*-mcp.js` (18 tool `readOnlyHint: true`, 21 tool gated).
  - Ngân sách `tools/list`: `38,385 / 38,424` ký tự (còn dư 39 ký tự) trong `test/tool-surface.test.js`.
  - Định khóa `issued` theo `receipt` trong `scripts/rule-gate.js` và tách `ss` khỏi `receipt` trong `scripts/rule-context-mcp.js`.
  - Lược đồ `route-map.json` hiện hành và 2 trình đọc (`scripts/project-rules.js` + `~/.claude/hooks/aki-route-guard.mjs`).
  - Lỗi tiềm ẩn chưa kiểm camelCase `startLine`/`endLine` trong `~/.claude/hooks/aki-route-guard.mjs`.
  - Trạng thái đóng `vm-worker` trong `docs/plan/done/vm-worker-scoped-token.md` và ghi chú `task-1798153500973` trong `.akidevsync/notes.json`.
  - Test `test/ingress-resilience.test.js` kiểm `GET /api/tailscale` với host giả `box.tail0.ts.net`.
- **Chưa xác minh runtime (sẽ kiểm khi thi công 4.9.0):** hành vi thực tế của `node:dns` `Resolver` (`8.8.8.8`) vượt qua MagicDNS `100.100.100.100` trên macOS/Windows đang bật Tailscale Funnel thật.

### Corroborating links

- `CLAUDE.md` (§ Stable core, § OS-agnostic, § Native command, then guide, then tool, § RECURRING #1, § Release process)
- `docs/plan/done/vm-worker-scoped-token.md`
- `docs/plan/done/named-temp-token-external-api.md`
- `docs/feat/security.md`
- `docs/feat/session-file.md`
- `docs/feat/checkupdate.md`
- `docs/arch/rule-context-delivery.md`
- `CHANGELOG.md` (mục `4.8.0`)
- `.akidevsync/notes.json` (`task-1798153500973`, `task-1797164670766`)

## Decision

- **Action:** [docs/plan/done/akimcp-4.9-improvements.md](../plan/done/akimcp-4.9-improvements.md) — kế hoạch thi công chi tiết cho 6 hạng mục sống sót (**4A `GO`**, **1A / 1B / 2C / 3A / 3B `GO-SMALL`**).
- **Rejected/closed:**
  - **2A (`REJECT`):** đóng phần 2 `task-1798153500973` (`rename`/`noSelfRevoke` trên `aki__temp_token`), giữ ở Panel/CLI theo Stable core và tiền lệ `extend --minutes`.
  - **2B (`REJECT`):** không thêm cờ `readOnly: true` dựa trên `readOnlyHint: true` (cảm giác an toàn giả, đồng nhất quyết định đóng `vm-worker`).
- **No action (deferred):**
  - **4B (`DEFER`):** chưa thêm chẩn đoán lên panel web trong 4.9.0; giữ thuần CLI `akimcp doctor` với hàm probe dùng chung, mở lại nếu có >=3 báo cáo thực tế về false-green ở nút `Recheck` Section 0.
- **Cross-references:**
  - `docs/feat/tools.md` (cập nhật khi thi công `1A`, `4A`)
  - `docs/feat/session-file.md` (cập nhật khi thi công `1B`, `2C`)
  - `docs/arch/rule-context-delivery.md` (cập nhật khi thi công `3A`, `3B`)
  - `README.md` & `docs/index.md` (cập nhật khi thi công `4A` và đưa kế hoạch vào chỉ mục lúc triển khai)
  - Repo ngoài `akidevrule` (phối hợp đồng bộ `aki-route-guard.mjs` cho `1A` và `route-map.json` `commandRoutes` cho `3B`)

---

## Đợt phản biện v2 — Wave 1 (3A, 3B, 4A · 10 vòng/mục)

**Bối cảnh & kỷ luật phản biện v2:** Coi toàn bộ kết luận v1 là **có lỗi cho tới khi chứng minh ngược lại** — tuyệt đối không tự bảo vệ kết luận v1. Áp dụng thẳng tay `METHOD-audit-subtraction.md` (Chesterton's Fence `B3`, phân loại `B2`, các pass `B1`), `METHOD-deep-think.md` (5 mô-đun, không lặp vòng, không nhồi filler), và `METHOD-proportionality.md` (`A1–A5`, `B1–B4`, `C1`). Kiểm chứng trực tiếp từ mã nguồn sống (`scripts/rule-gate.js`, `scripts/rule-context-mcp.js`, `scripts/streamable-bridge.js`, `scripts/gatekeeper.js`, `scripts/project-rules.js`, `scripts/command-guard.js`, `scripts/start.js`, `scripts/tailscale.js`, `scripts/panel.js`, `scripts/config-page.js`, `scripts/instance-lock.js`, `bin/akimcp.js`, `~/.aki/akidevrule/route-map.json`, `~/.aki/akidevrule/RULE-release.md`, `~/.aki/akidevrule/agskills/akiship/SKILL.md`, `~/.claude/hooks/aki-compact-reread.mjs`, `~/.claude/hooks/aki-route-guard.mjs`, `docs/research/rule-presence-check-review.md`, `docs/research/claude-ai-oauth-connector.md`).

### Bảng đổi phán quyết Wave 1 (v1 → v2)

| Hạng mục | Verdict v1 | Verdict v2 | Lý do đảo phán quyết ngắn gọn |
|---|---|---|---|
| **3A** (Nhắc luật khi compaction) | `GO-SMALL` (thêm bộ đếm 50 lượt + `AKIMCP_RULE_RECHECK_CALLS` vào `rule-gate.js`) | **`REJECT` bộ đếm 50 lượt** · thay bằng **2 dòng text native không bị nén** (`RULE_CONTEXT_INSTRUCTIONS` + `WEB_PROMPT`) + đánh giá riêng mốc 90 phút cũ | Bộ đếm 50 lượt là chắp vá proxy lên proxy, sai tầng SRP (MCP HTTP không thấy compaction), mù phiên đọc nhiều, bắn xong vẫn giữ nguyên `receipt` cũ (không buộc nạp luật thật). Gốc rễ native nằm ở harness hook (Claude Code/Antigravity đã có) và pinned instructions sống sót qua compaction (đang viết sai nghĩa *"call once"*!). |
| **3B** (`commandRoutes` cho lệnh phát hành) | `GO-SMALL` (thêm `commandRoutes` vào `route-map.json` + sửa `project-rules.js`) | **`REJECT` (BỎ SẠCH 100%)** | Đòn chí tử từ code thật: `RULE-release.md` nặng **56,127 B > `MAX_RULE_BYTES` 32 KiB** (`scripts/project-rules.js:15,262`) nên `RULE_PUSH` không đẩy được 1 chữ luật nào mà vẫn cấp ngay `receipt=<new>` (**compliance theater**). Thêm nữa: regex `git push` của v1 chặn oan mọi `git push` thường hằng ngày, đẻ schema thứ 2 lệch `aki-route-guard.mjs`, 0 sự cố thực tế, 4 lớp (`CHANGELOG.md` route, `CLAUDE.md`, `command-guard.js`, `/akiship` + `ship_gate.py`) đã phủ sẵn. |
| **4A** (`akimcp doctor`) | `GO` (`akimcp doctor` 8 nhóm kiểm tra) | **`REJECT` bản 8 nhóm** · **`DEFER` bản 1-probe external ingress** (không mở CLI mới trong 4.9) | 7/8 nhóm của v1 **đã được code sẵn có thực hiện** (`bin/akimcp.js`, `start.js`, `gatekeeper.js`, `panel.js`, `config-page.js`, `update-check.js`). Điểm mù thật duy nhất là Tailscale Funnel external TLS desync (cả Round 8 chết TLS lẫn Round 9 chậm 1/2 IP mà v1 bỏ sót), nhưng sau khi Cloudflare Tunnel đã giải quyết tận gốc `RECURRING #1` và Panel Section 0 đã sẵn cảnh báo + nút copy `Re-sync command`, chưa đủ bằng chứng vận hành để mở subcommand CLI vĩnh viễn. |

---

### Hạng mục 3A — Gốc rễ nhắc luật khi compaction (10 vòng độc lập)

- **Vòng 1 — Đào gốc rễ & chuỗi mục tiêu (`think.B1`, `B2` — Tại sao compaction làm AI quên luật?):**
  - *Chuỗi mục tiêu thật:* Khi cuộc hội thoại bị nén (compaction), mô hình đang chạy lại có văn bản luật thật trong cửa sổ ngữ cảnh (hoặc dừng nạp lại) trước hành động tác động kế tiếp → hành động tuân thủ quy tắc thay vì chạy trên bản tóm tắt → giảm sai sót và giảm công sửa của chủ dự án.
  - *Sự thật quan sát từ mã nguồn:*
    1. Compaction xóa kết quả tool `aki__akidevrule_context` (~58.5 KB) và các `RULE_PUSH` cũ khỏi cửa sổ ngữ cảnh, nhưng bản tóm tắt vẫn giữ chuỗi `receipt=sha256:...` — và ở client HTTP dùng `akimcp.py`, file trạng thái trên đĩa còn **tự động chèn ngầm `state["receipt"]`** vào mọi lời gọi tool (`cmd == "call"`) ngay cả khi mô hình đã quên sạch cả luật lẫn `receipt`.
    2. `scripts/streamable-bridge.js` ghép tất cả client lên 1 `InMemoryTransport` session dùng chung; `claude.ai` đổi `MCP-Session-Id` mỗi ~10 giây (`:34`); Notion đổi `baggage` mỗi turn (`docs/research/rule-presence-check-review.md` R3); giao thức MCP Streamable HTTP (`2025-06-18`) **không có** event `notifications/compacted`, không có header dung lượng ngữ cảnh, không có transcript.
  - *Lỗi tư duy gốc của v1:* v1 nhảy thẳng vào giải pháp "thêm bộ đếm 50 lượt vào `rule-gate.js`" mà không hỏi **tầng nào thực sự nhìn thấy compaction**.

- **Vòng 2 — Phân tầng kiến trúc toàn tuyến: Tầng nào nhìn thấy tín hiệu compact thật (native)?**
  - Đối chiếu 5 tầng thực tế:
    1. **Local harness (Claude Code, Cursor, Antigravity):** **THẤY NATIVE 100%.** `~/.claude/hooks/aki-compact-reread.mjs` bắt trực tiếp `SessionStart` với `input.source === "compact"` và bơm lời nhắc `agent.B7`; `~/.claude/hooks/aki-route-guard.mjs:14,234,598-604` đọc `compact_boundary` (Claude Code) và `CHECKPOINT` (Antigravity) trực tiếp trong transcript JSONL rồi đặt lại danh sách luật đã đọc kể từ lần compact gần nhất.
    2. **Web LLM runtime (Claude.ai, Notion AI, Gemini, ChatGPT, AI Studio):** **THẤY NATIVE**, nhưng không phát tín hiệu nào ra MCP HTTP. Tuy nhiên, mọi runtime đều giữ nguyên **không nén** 3 vùng cố định đầu prompt: `initialize.result.instructions` (`scripts/tools-server.js:11`), mô tả tool trong `tools/list`, và Custom Instructions / Kickoff của người dùng (`WEB_PROMPT` trong `scripts/config-page.js:33-36`).
    3. **HTTP helper (`public/guide/mcp-http.md` / `akimcp.py`):** Thấy VM recycle (`/tmp` bị xóa → buộc `init` lại), nhưng không thấy compaction trong cùng VM và hiện tự bơm ngầm `receipt` từ `state.json`.
    4. **AIObox:** Điều phối mở cửa sổ mới khi handoff (tự nạp `akidevrule_context` sạch), nhưng theo `CLAUDE.md § Stable core`, AIObox không bao giờ được lái thay đổi vào lõi AkiMCP.
    5. **AkiMCP HTTP Server (`gatekeeper.js` → `streamable-bridge.js` → `rule-gate.js`):** **MÙ HOÀN TOÀN** về compaction. Mọi con số trên server (số phút, số lượt gọi) đều chỉ là **đoán mò (proxy)**, không bao giờ là tín hiệu native.

- **Vòng 3 — Tấn công trực diện bộ đếm `50 lượt` (v1) VÀ kiểm Chesterton's Fence với mốc `90 phút` đang có (`scripts/rule-gate.js:22,163-171`):**
  - *3 lỗi chí mạng phá hủy `50 lượt` (v1):*
    1. **Proxy sai chiều (mù đọc):** 18/39 tool là `readOnlyHint: true` và **không đi qua `gate()`**. Một phiên đọc 25 file lớn (~500 KB) bị compact ngay ở **lượt ghi thứ 3** → bộ đếm 50 lượt bỏ lọt 100%. Ngược lại, phiên sửa 50 dòng nhỏ chưa hề compact → bị ngắt oan!
    2. **Bắn xong KHÔNG chữa được compaction:** Đọc thẳng `scripts/rule-gate.js:167-170`: khi re-anchor nổ, nó chỉ trả 1 đoạn nhắc chung ~350 ký tự rồi bảo `Call again with receipt=${receipt}` — **giữ nguyên `receipt` cũ**! Mô hình đã compact chỉ mất thêm 1 lượt suy luận full-context (80k–200k input token) rồi gọi lại ngay với cùng `receipt` cũ mà **không hề nạp lại văn bản luật thật**!
    3. **Đẻ state & env chắp vá chồng lên chắp vá:** Thêm `Map` LRU theo `ss` (1000 entry), nhánh fallback về `receipt`, env `AKIMCP_RULE_RECHECK_CALLS`, và logic reset đồng bộ với `checkedAt` chỉ để chạy song song 2 tín hiệu đoán mò (90 phút + 50 lượt).
  - *Kiểm mốc `90 phút` đang tồn tại (`rule-gate.js:22,163-171`) bằng Chesterton's Fence (`subtract.B3`):*
    - Mốc 90 phút hiện có (`CHANGELOG.md:65`) **cũng mang 4 khuyết tật kiến trúc thật**: (a) là proxy thời gian (90 phút idle chưa compact vẫn bắn; 25 phút marathon compact rồi vẫn mù); (b) `checkedAt` nằm trên `issued.get(receipt)` nên **va chạm đa phiên cùng repo** — Chat B mở ở phút 89 ăn `RULE_PUSH: 90 min` ngay lệnh ghi đầu tiên và reset đồng hồ hộ Chat A (`rule-gate.js:72`); (c) trả cùng `receipt` cũ nên không ép nạp lại luật; (d) bắn trùng lên Claude Code vốn đã có `aki-compact-reread.mjs` native.
    - *Kết luận Chesterton's Fence:* Không tự ý xóa ngầm mốc 90 phút trong lúc đánh giá 3A khi chưa đo call-log thực tế, nhưng **tuyệt đối không xây thêm tầng proxy 50 lượt chồng lên nó**; tách thành quyết định rõ cho chủ dự án có muốn dọn bỏ luôn nhánh 90 phút theo `METHOD-subtract` hay giữ làm lưới an toàn tạm.

- **Vòng 4 — Phát hiện lỗ hổng NATIVE thật bị v1 bỏ sót hoàn toàn (`RULE_CONTEXT_INSTRUCTIONS` & `WEB_PROMPT`):**
  - Kiểm trực tiếp `scripts/rule-context-mcp.js:37-38`, `scripts/tools-server.js:11`, `scripts/config-page.js:33-36`:
    - `RULE_CONTEXT_INSTRUCTIONS` (`tools-server.js:11`) được gửi qua `initialize.result.instructions` — **0 ký tự vào ngân sách `tools/list` (`test/tool-surface.test.js`), 0 đổi hash `Always allow`** — nhưng hiện viết: `"Before the first substantive action, call aki__akidevrule_context once..."`, **hoàn toàn không nhắc gì đến compaction**!
    - `WEB_PROMPT` (`config-page.js:33-36`, dán vào Custom Instructions cố định của web chat — **không bao giờ bị compaction xóa**) chỉ gồm 2 dòng chung chung, **không hề nhắc gọi lại `akidevrule_context` (không truyền `knownReceipt`) và đọc lại `ss` sau khi compaction**!
    - Nghĩa đen của chữ `"call ... once"` còn phản tác dụng: sau compaction, mô hình thấy tóm tắt ghi mình đã gọi 1 lần ở đầu chat nên tự coi đã xong!

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: SRP, `knownReceipt`, Stage B challenge-response, và câu hỏi "2 dòng text có đủ không?"):**
  - *Chủ dự án bắt bẻ:* "Nếu bỏ bộ đếm 50 lượt rồi chỉ sửa 2 dòng text `RULE_CONTEXT_INSTRUCTIONS` + `WEB_PROMPT`, chẳng phải lại rơi về 'prompt-only' yếu ớt sao? Sao không dùng `knownReceipt` hoặc quay lại cơ chế challenge-response 8 từ (Stage B) để biết chắc model còn giữ luật?"
  - *Phản biện sòng phẳng bằng chứng cứ:*
    1. **`knownReceipt` không phải tín hiệu compaction:** `rule-context-mcp.js:55` dùng `knownReceipt` để *bỏ qua gửi lại 58 KB* khi file luật trên đĩa không đổi. Một model vừa compact vẫn có thể gửi `knownReceipt` lấy từ tóm tắt và nhận `unchanged` (phản tác dụng). Nhồi thêm ngữ nghĩa compaction vào `knownReceipt` phá vỡ SRP.
    2. **Stage B (challenge-response 8 từ — `docs/research/rule-presence-check-review.md`) đã từng được nghiên cứu sâu và chủ dự án CHỦ ĐỘNG BỎ (22/10 & 15/11/2026):** vì (a) bản thân nó vẫn cần timer 15 phút để kích hỏi (vẫn là proxy!), (b) tốn +1–2 lượt LLM mỗi lần kiểm (+2.4–10.8% call), và (c) khi trượt nó xả lại 58.5 KB vào cửa sổ vốn vừa đầy → **đẩy nhanh lần compaction tiếp theo** (vòng lặp tự hủy, R13).
    3. **Giới hạn vật lý không thể gian lận của MCP HTTP:** Khi vendor web chat không phát sự kiện compaction qua HTTP, **không đoạn code nào trên `rule-gate.js` có thể phát hiện compaction native**. Bất kỳ bộ đếm nào ở server cũng chỉ là tự đánh lừa bằng một cỗ máy phức tạp nhưng không nhìn thấy sự kiện thật.
    4. **Gốc rễ đúng tầng (3 lớp SRP rõ ràng):** (i) Harness có hook native → đã xử lý tận gốc (`aki-compact-reread.mjs` + `aki-route-guard.mjs`); (ii) Web chat không có hook → sửa đúng vùng không bị nén (`RULE_CONTEXT_INSTRUCTIONS` + `WEB_PROMPT`) để mô hình tự gọi lại `akidevrule_context` không `knownReceipt` ngay khi thấy thông báo compaction của hãng; (iii) Hành động phá hoại không thể đảo ngược → chặn cứng bằng cơ chế (`command-guard.js`), không bao giờ đặt cược vào trí nhớ LLM!

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: "Client web nào thực sự đọc `initialize.result.instructions`? `akimcp.py` có vứt nó đi không? Có bị vẽ vời thừa không?"):**
  - *Chủ dự án bắt bẻ:* "`docs/arch/rule-context-delivery.md` từng ghi không phải client nào cũng inject `initialize.instructions`, còn `akimcp.py` thì chỉ đọc `protocolVersion` rồi bỏ qua `instructions`. Vậy sửa `RULE_CONTEXT_INSTRUCTIONS` có tác dụng thật không, hay lại là đồ trang trí?"
  - *Kiểm chứng thẳng thắn:*
    - Đúng là `akimcp.py` không in `initialize.instructions` (nhưng `http-kickoff.md` của AI Studio vốn đã mang sẵn câu *"After compaction, re-read GUIDE, call akidevrule_context, and re-read your session file on disk"* trong kickoff!).
    - Với các MCP client chuẩn có hỗ trợ `initialize.instructions` (Codex, Claude Desktop, các bản web client tuân spec MCP `2025-06-18`), `RULE_CONTEXT_INSTRUCTIONS` **là trường chuẩn duy nhất ở tầng MCP protocol được ghim ngoài hội thoại** mà tốn **0 ký tự `tools/list`, 0 đổi hash `Always allow`, 0 dòng code runtime mới**.
    - Với web chat chỉ đọc Custom Instructions (Claude.ai, ChatGPT, Notion AI, Gemini web), `WEB_PROMPT` (`config-page.js:33-36`) nằm ở đúng vùng Custom Instructions không bao giờ bị nén.
    - Chi phí của 2 câu sửa text này là **gần như bằng 0** (2 chuỗi hằng có sẵn, 0 state, 0 env var, 0 branching logic, 0 chi phí bảo trì), lại vá trực tiếp câu chữ `"call ... once"` đang hiểu lầm — hoàn toàn đạt chuẩn MVP/KISS/DRY và không thể bị xem là cồng kềnh.

- **Vòng 7 — Inversion ("Làm thế nào để chắc chắn làm hỏng bài toán compaction?"):**
  - (1) Đắp thêm bộ đếm 50 lượt lên trên đồng hồ 90 phút trong `rule-gate.js` → tăng state + env + ngắt oan batch song song + tốn 80k–200k token/lần ngắt trong khi vẫn giữ `receipt` cũ và mù phiên đọc nhiều.
  - (2) Tự động xả lại 58.5 KB luật mỗi khi proxy kích hoạt → chính AkiMCP kích hoạt compaction dây chuyền (`rule-presence-check-review.md` R13).
  - (3) Giữ nguyên câu `"call ... once"` ở `RULE_CONTEXT_INSTRUCTIONS` / `WEB_PROMPT` → dạy mô hình bỏ qua việc nạp lại luật sau compaction.

- **Vòng 8 — Pre-mortem (6 tháng sau nhìn lại, kịch bản nào làm quyết định REJECT 50 lượt trở nên sai?):**
  - *Kịch bản sai plausibly:* Web chat không đọc `initialize.instructions` và người dùng chưa dán lại `WEB_PROMPT` mới chạy phiên marathon 150 tool calls trong 40 phút → compact giữa chừng → quên quy tắc trình bày/phạm vi trên file code/doc.
  - *Đánh giá thiệt hại & Reopen trigger (`proportion.C1`):*
    - Mọi thiệt hại không thể đảo ngược (xóa dữ liệu, `git reset --hard`, `git push --force`, `npm publish`) đã bị `command-guard.js` chặn cứng ở bậc 1–2. Sai lệch code/doc đều `git diff`/`git checkout` khôi phục được.
    - **Reopen trigger:** Chỉ mở lại phía server nếu (a) MCP spec bổ sung sự kiện/metadata compaction chuẩn từ client (khi đó nối native 1-to-1, không đoán), HOẶC (b) có >=3 sự cố thực tế được ghi nhận trên web chat đã dán `WEB_PROMPT` mới mà bị compaction gây lỗi nghiêm trọng vượt qua `command-guard.js` — lúc đó cũng phải thiết kế cơ chế buộc nạp lại luật thật chứ không dùng proxy 350 ký tự giữ nguyên `receipt` cũ.

- **Vòng 9 — Kiểm tác động bậc 2 & đối chiếu SRP / DRY / KISS / `METHOD-subtract` / `CLAUDE.md`:**
  - *SRP:* `rule-gate.js` giữ đúng 1 trách nhiệm duy nhất: xác thực `receipt` khớp hash nội dung hiện tại và đẩy luật còn thiếu theo path/command (`uncovered`). Phát hiện compaction trả về đúng tầng harness/client.
  - *DRY:* Xóa bỏ trùng lặp giữa Claude Code/Antigravity hook native và bộ đếm chắp vá ở server.
  - *`CLAUDE.md § Stable core`:* 0 thay đổi runtime `rule-gate.js`, 0 thay đổi schema `tools/list`, 0 rủi ro reset `Always allow`.
  - *Ghi chú nối sang Wave 2 (`2C`):* Trong `akimcp.py`, việc tự động bơm ngầm `state["receipt"]` vào mọi `call` khiến model sau compaction trong cùng VM không gặp lỗi `RULE_RECEIPT_MISSING` dù đã quên sạch receipt — điểm này thuộc phạm vi `2C` (guide/helper), tách bạch hoàn toàn khỏi `rule-gate.js`.

- **Vòng 10 — Bão hòa & chốt Verdict v2 cho `3A`:**
  - Đã quét đủ 10 bề mặt độc lập (gốc rễ, 5 tầng kiến trúc, lỗi chí mạng của 50 lượt, Chesterton's Fence với 90 phút, lỗ hổng `RULE_CONTEXT_INSTRUCTIONS`/`WEB_PROMPT`, 2 vòng chủ dự án bắt bẻ, inversion, pre-mortem, SRP/DRY/KISS). Không còn bề mặt mở.
  - **Verdict v2 cho `3A`:**
    1. **`REJECT` hoàn toàn bộ đếm 50 lượt tác động và `AKIMCP_RULE_RECHECK_CALLS` trong `scripts/rule-gate.js`** (xóa khỏi kế hoạch 4.9).
    2. **Thay bằng `GO-TINY` (2 dòng text native sống sót qua compaction, 0 ký tự `tools/list`, 0 state mới):** sửa `RULE_CONTEXT_INSTRUCTIONS` (`scripts/rule-context-mcp.js:38`) và `WEB_PROMPT` (`scripts/config-page.js:33-36`) bỏ hàm ý *"call once"*, nêu rõ: gọi `akidevrule_context` trước hành động thực chất đầu tiên **và gọi lại (không truyền `knownReceipt`) kèm đọc lại `ss` ngay sau mỗi lần context compaction**.
    3. **Ghi nhận riêng cho mốc `90 phút` đang tồn tại (`scripts/rule-gate.js:22,163-171`):** đã chứng minh nó cũng là proxy thời gian có lỗi va chạm `checkedAt` giữa các chat dùng chung `receipt` và không buộc nạp lại luật thật — đề xuất chủ dự án chọn riêng trong một đầu việc dọn độc lập: giữ tạm (không đụng) hay áp `METHOD-subtract` xóa sạch nhánh 90 phút khỏi `rule-gate.js`.

---

### Hạng mục 3B — `commandRoutes` trong `route-map.json` cho lệnh phát hành (10 vòng độc lập)

- **Vòng 1 — Kiểm chứng thực trạng đã phủ những gì (`route-map.json`, `command-guard.js`, `allowlist.js`, `/akiship`, `CLAUDE.md`):**
  - Đọc trực tiếp từng lớp đang chạy trong hệ thống hiện hành:
    1. `~/.aki/akidevrule/route-map.json`: đã đẩy `RULE-release.md` khi sửa `CHANGELOG.md`, `releases.json`, hoặc `.github/workflows/*.yml`.
    2. `scripts/command-guard.js:18` (`published` guard — bật mặc định ngay cả ở preset `Full`): **đã chặn cứng** `git push --force/--delete/--mirror`, `npm publish`, `gh release delete`.
    3. `scripts/allowlist.js`: preset `Safe` chặn sẵn `git tag <name>`, `git push`, `gh`, `npm publish`; preset `Balanced` chặn sẵn `git push`, `gh`, `npm publish`.
    4. `~/.aki/akidevrule/agskills/akiship/SKILL.md`: đã có quy trình 3 phase + máy kiểm cơ học `ship_gate.py` (fail-closed: không exit 0 → cấm push, cấm tag push, cấm GitHub Release, cấm publish), `release_lint.py`, `plan_lint.py`, `suite_lint.py`.
    5. `CLAUDE.md § Release process`: tự động nạp ngay từ lượt `akidevrule_context` đầu tiên, đã ghi rõ bare semver (`1.7.0`, không `v1.x.x`), `release.yml`, `CHANGELOG.md`, và bước cuối restart AkiMCP.

- **Vòng 2 — Đòn chí tử từ mã nguồn thật phá hủy hoàn toàn giá trị của `3B` (`MAX_RULE_BYTES = 32 KiB` vs `RULE-release.md = 56,127 B`):**
  - Kiểm trực tiếp `scripts/project-rules.js:15,255-270` và đo kích thước thật của `~/.aki/akidevrule/RULE-release.md`:
    - `MAX_RULE_BYTES = 32 * 1024` (**32,768 bytes**).
    - `~/.aki/akidevrule/RULE-release.md` hiện nặng **56,127 bytes (54.8 KiB)** (lớn hơn 1.7× ngưỡng cắt — fact này thậm chí từng được ghi ở `docs/research/rule-presence-check-review.md` R2 từ hồi 49 KB!).
  - Hệ quả vận hành thực tế khi `3B` kích hoạt `RULE_PUSH`:
    1. `rulesBlock(['.../RULE-release.md'])` **KHÔNG gửi bất kỳ 1 chữ nào nội dung `RULE-release.md`** — nó chỉ trả 1 dòng ngắn: `(56127 bytes, over the 32 KiB cap; readable with aki__read_text_file)`.
    2. Đồng thời `rule-gate.js:126,154` **đã cấp sẵn `receipt=<new>` đã gắn cờ đã phủ `RULE-release.md`** ngay trong phản hồi đó!
    3. Kết quả: bất kỳ AI (hoặc `akimcp.py` tự lưu `receipt=<new>`) chỉ cần gọi lại đúng lệnh `git push` / `git tag` với `receipt=<new>` mà **chưa từng đọc 1 dòng nào của `RULE-release.md`**.
  - **Kết luận vòng 2:** Toàn bộ cơ chế `3B` là **rạp hát tuân thủ (compliance theater 100%)** — dựng cả cỗ máy cross-repo mà thực tế không giao được luật và cũng không chặn được lệnh chạy khi chưa đọc luật!

- **Vòng 3 — Áp `METHOD-audit-subtraction.md` (Pass `Abstraction`, `Duplication`, `Guards`) lên `commandRoutes`:**
  - Chiếu từng mục theo `subtract.B1` & `B2`:
    - **Unjustified abstraction (`pattern.A2`, ngược Rule of Three):** Đẻ ra một mảng top-level mới `commandRoutes: [ { rules: ["RULE-release.md"], commands: [...], exclude: [...] } ]` trong `route-map.json` chỉ để chứa **đúng 1 phần tử duy nhất**.
    - **Duplication / phân mảnh SSoT (`pattern.A1`):** Trong cùng 1 file `route-map.json` tồn tại 2 cấu trúc định tuyến lệnh khác hẳn nhau (`runs` object có `files`/`inline`/`readers`/`starters`/`workflows` vs `commandRoutes` array có `commands`/`exclude`).
    - **Làm gãy đồng nhất SSoT giữa 2 trình đọc (`scripts/project-rules.js:102` vs `~/.claude/hooks/aki-route-guard.mjs`):** `route-map.json` sinh ra để làm 1 bản đồ chung cho cả Claude Code và AkiMCP; thêm `commandRoutes` mà `aki-route-guard.mjs` không đọc tạo lệch hành vi giữa 2 môi trường, hoặc lại kéo thêm chi phí sửa và test bên repo thứ 2 (`akidevrule`).

- **Vòng 4 — Áp `METHOD-proportionality.md` (`A1–A5`, `B1–B4`, nguyên tắc "chỉ mặt gọi tên trước khi dựng máy"):**
  - *Đo lường thực tế (`A5` measured vs estimated):* Rà toàn bộ `CHANGELOG.md`, `docs/research/`, `.akidevsync/notes.json`, `git log` của `aki-mcp-sv`: **0 ca sự cố thực tế (`measured = 0`)** nơi một phiên phát hành làm hỏng tag/release chỉ vì thiếu `commandRoutes`. Toàn bộ kịch bản v1 ("Phiên A sửa CHANGELOG rồi bàn giao Phiên B quên đọc `RULE-release.md` nên gõ `git tag v4.9.0`") là giả định chưa từng đo thấy.
  - *Phân tích `proportion.B1` & `B3` (Irreversibility vs Mechanism):*
    - Những lệnh thực sự có blast radius một chiều nặng (`npm publish`, `git push --force/--delete/--mirror`, `gh release delete`) **đã có chốt chặn cơ học bậc 1–2 ở `command-guard.js`** (từ chối chạy luôn, không phụ thuộc vào đọc rule).
    - Các yêu cầu còn lại của `RULE-release.md` (chất lượng CHANGELOG, verification honesty `S7`, announce copy `B6`, quyết định bump version `A4`) là **phán đoán cần quy trình có kiểm cơ học** — đã thuộc về `/akiship` + `ship_gate.py` + `release_lint.py`! Một dòng `RULE_PUSH` không kèm nội dung file 56 KB không bảo vệ được bất kỳ điều nào trong số đó (`proportion.B4`: *a guard that protects nothing is a cost, not free safety*).

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: Dự đoán & trả lời trước 5 tình huống chủ dự án có thể bắt bẻ):**
  - *Tình huống 1 — "Regex `^git ... push` của v1 có chặn oan `git push` thường hàng ngày không?"*
    - **CÓ — lỗi cực nặng của v1!** Dòng 319 v1 viết `"^git(?:...)*\\s+push(?:\\s|$)"`: mọi lệnh `git push origin main` hay `git push -u origin feat/x` thường ngày (không liên quan phát hành!) đều bị chặn `RULE_PUSH: Not run yet` đòi đọc `RULE-release.md` 56 KB! Nhầm lẫn giữa "đẩy commit git" với "phát hành bản mới".
  - *Tình huống 2 — "Thế nhỡ Phiên A sửa `CHANGELOG.md` xong handoff sang Phiên B chạy `git tag v4.9.0` (sai bare semver) thì sao?"*
    - Trong `aki-mcp-sv`, `CLAUDE.md § Release process` **đã nạp sẵn từ giây thứ 1** ghi rõ `bare semver tags (1.7.0, v1.x.x immutable history)`. Hơn nữa, như Vòng 2 đã chứng minh, ngay cả khi có `3B`, `RULE-release.md` 56 KB bị cắt ở 32 KiB nên `3B` **vẫn không hề giao dòng luật bare semver** cho Phiên B!
  - *Tình huống 3 — "Sao không tăng `MAX_RULE_BYTES` từ 32 KiB lên 64 KiB cho `RULE-release.md` đi lọt?"*
    - **Phản tác dụng chí mạng!** Đổ thêm 56 KB văn bản vào cuối phiên (đúng lúc ngữ cảnh đã gần chạm trần trước bước ship!) sẽ **gây compaction ngay trước lúc push/tag**, xóa sạch ngữ cảnh kiểm thử vừa làm. Ngưỡng 32 KiB là rào chắn có chủ đích (Chesterton's Fence).
  - *Tình huống 4 — "Sao không nhét thẳng `RULE-release.md` vào `runs.rules` đang có để khỏi đẻ `commandRoutes`?"*
    - Sai hoàn toàn: `runs` khớp mọi lệnh `npm test`, `pytest`, script ghi/xóa file — nhét `RULE-release.md` vào đó sẽ ép mọi phiên chạy test phải đụng `RULE-release.md`!
  - *Tình huống 5 — "Nếu bỏ `3B`, còn repo khác không có `CLAUDE.md` ghi sẵn bare semver mà AI tự chạy `gh release create` thì sao?"*
    - Việc phát hành chuẩn đi qua `/akiship` (có `ship_gate.py` fail-closed). Nếu repo không cho AI tự phát hành thì chạy preset `Safe`/`Balanced` (đã chặn `git push` và `gh`). Một dòng pointer 56 KB không thay thế được quyền preset hay `/akiship`.

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: Thử mọi biến thể rút gọn của `3B` xem có mảnh nào đáng giữ không):**
  - Thử 3 biến thể nhỏ nhất có thể:
    1. *Biến thể A:* Thu hẹp regex `commandRoutes` chỉ còn `git tag <tạo mới>` + `gh release create` + `npm publish` (bỏ `git push` thường). → **Vẫn chết cả 3 điểm:** (i) `RULE-release.md` 56 KB vẫn bị cắt cap 32 KiB (0 chữ luật gửi đi, cấp ngay receipt mới), (ii) vẫn phải đẻ schema `commandRoutes` lệch `aki-route-guard.mjs`, (iii) 0 ca thực tế + `npm publish` đã bị `command-guard.js` chặn cứng.
    2. *Biến thể B:* Hardcode cảnh báo nhắc `RULE-release.md` trong `command-guard.js`. → **Bị loại (Category error):** vi phạm ranh giới SRP (`command-guard.js` là chốt bảo mật lệnh phá hoại độc lập với tên file của `akidevrule`).
    3. *Biến thể C:* **BỎ SẠCH 100% (`REJECT`)** — 0 dòng code ở `aki-mcp-sv`, 0 khóa mới ở `route-map.json`, 0 chi phí đồng bộ 2 repo. → **Thắng tuyệt đối trên mọi trục (`METHOD-subtract`, SRP, DRY, KISS, `proportion.B4`).**

- **Vòng 7 — Inversion ("Làm sao để chắc chắn `3B` thành rác kỹ thuật?"):**
  - Thiết kế v1 đã tự thỏa mãn cả 4 điều kiện inversion: (1) dựng schema định tuyến lệnh thứ 2 cho đúng 1 file luật vượt cap 32 KiB không gửi được nội dung; (2) tạo false positive trên mọi `git push` hằng ngày; (3) phá tính 1-SSoT của `route-map.json` giữa `aki-mcp-sv` và `aki-route-guard.mjs`; (4) tạo nợ bảo trì regex cờ CLI `git`/`gh`/`npm` vĩnh viễn xuyên 2 repo cho bài toán 0 ca thực tế.

- **Vòng 8 — Pre-mortem (6 tháng sau nhìn lại, liệu BỎ SẠCH `3B` có gây hối hận?):**
  - *Kịch bản rủi ro:* Trên một repo mới không có `CLAUDE.md § Release process` và chạy ở preset `Full`, một web chat không dùng `/akiship` tự chạy `git tag v1.0.0 && git push --tags`.
  - *Lý do vẫn đúng khi bỏ hôm nay + Reopen trigger (`proportion.C1`):* Hôm nay `3B` thậm chí không giao được chữ nào của `RULE-release.md` để ngăn ca đó. **Reopen trigger:** Chỉ mở lại nếu có >=2 sự cố phát hành thực tế được ghi nhận trong log do AI chạy trực tiếp `git tag`/`gh release create` bỏ qua `CHANGELOG.md` và `/akiship`; khi đó phải (a) thiết kế 1 schema chung duy nhất đọc được ở cả `aki-route-guard.mjs` lẫn `aki-mcp-sv`, và (b) xử lý bài toán cắt cap 32 KiB (hoặc tách phần tóm lược ngắn của `RULE-release.md`), tuyệt đối không ship cổng pointer giả.

- **Vòng 9 — Tác động bậc 2 & bảo vệ Chesterton's Fence cho `runs` hiện hành:**
  - Xóa sạch `3B` **chỉ xóa đề xuất `commandRoutes` của v1**, **giữ nguyên 100% `runs` (`RULE-test.md`)** vừa ra mắt ở 4.8.0 (`commit 5701825`): `runs` là SSoT chung 1-1 với `aki-route-guard.mjs` và `RULE-test.md` nằm gọn trong ngưỡng 32 KiB nên giao được văn bản luật thật.
  - Xác nhận: 0 file nào trong `aki-mcp-sv` hoặc `akidevrule` bị động chạm cho `3B`.

- **Vòng 10 — Bão hòa & chốt Verdict v2 cho `3B`:**
  - Mọi góc phản biện (4 lớp hiện có, lỗi cắt cap 32 KiB trên file 56 KB, `METHOD-subtract`, `proportion`, 5 tình huống chủ dự án bắt bẻ, 3 biến thể rút gọn, inversion, pre-mortem, bảo vệ `runs`) đã hội tụ 100%.
  - **Verdict v2 cho `3B`: `REJECT` (BỎ SẠCH 100%)** — đúng trực giác của chủ dự án: đây là phần thừa kiểu compliance theater, áp `METHOD-audit-subtraction.md` là xóa sạch khỏi kế hoạch 4.9.

---

### Hạng mục 4A — `akimcp doctor` (10 vòng độc lập)

- **Vòng 1 — Kiểm toán đối chiếu từng nhóm trong 8 nhóm của v1 với mã nguồn ĐÃ CÓ SẴN (`METHOD-audit-subtraction.md` § B1 Duplication & Redundancy):**
  - Đọc thực tế `bin/akimcp.js`, `scripts/start.js`, `scripts/gatekeeper.js`, `scripts/tailscale.js`, `scripts/panel.js`, `scripts/config-page.js`, `scripts/instance-lock.js`:

  | # | Nhóm kiểm tra v1 đề xuất | Code ĐÃ CÓ SẴN làm việc này (`file:line`) | Phân loại `subtract.B2` |
  |---|---|---|---|
  | 1 | Node & `node:sqlite` | `bin/akimcp.js:5-8` chặn ngay lúc mở bằng thông báo rõ cách cài LTS + `exit(1)` | **Redundant (Thừa 100%)** |
  | 2 | Running instance & lock (`instance.json`) | `start.js:48-66` + `instance-lock.js:28-42` xác thực sống bằng HTTP token thật (`?t=<token>` vs `-not`), tự phân biệt chạy khỏe / lock chết / bản cũ | **Redundant (Thừa)** |
  | 3 | Ports (`9999`/`9998`) | `gatekeeper.js:165-171` bắt `EADDRINUSE`, gọi `getListeningPorts(port)` in đúng tên tiến trình + PID + cách đổi `--port`; panel tự nhảy cổng rảnh | **Redundant (Thừa)** |
  | 4 | Config & `setting.json` | Panel Section 1–6 hiển thị trực tiếp từ `GET /api/state`; `allowlist.js` `readSettingsChecked()` báo rõ lỗi JSON khi hỏng | **Redundant / Low-value** |
  | 5 | Secret file permissions (`0600`/`0700`) | `userdata.js` / `oauth.js` / `instance-lock.js:46` tự ghi `mode: 0o600`; Windows còn phải `skip`! 0 ca sự cố thực tế | **Unjustified (Thừa)** |
  | 6 | Ingress & `cloudflared` credentials | `start.js:164-205` kiểm `TunnelID`, `ENOENT`, `exit` → hạ cấp Local-only + hiện `ingressErrorBanner` ở Panel Section 0 (`config-page.js:262`); `panel.js:365-394` kiểm khi upload | **Redundant (Thừa)** |
  | 7 | **Tailscale Funnel external TLS desync (`RECURRING #1`)** | `start.js` / `tailscale.js` / `GET /api/tailscale` CHỈ hỏi daemon cục bộ (`tailscale funnel status --json`), còn `curl https://$HOST` cục bộ trên macOS đi qua WireGuard `100.100.100.100` cho 200 giả | **Điểm mù thật DUY NHẤT** |
  | 8 | Version & update status | `start.js:146-150` in banner vàng khi có bản mới + Panel Section 2 có nút Update + `akimcp --version` | **Redundant (Thừa 100%)** |

  - **Kết quả kiểm toán Vòng 1:** **7 trên 8 nhóm** của `akimcp doctor` v1 là trùng lặp hoàn toàn với cơ chế sẵn có hoặc phòng thủ kịch bản tưởng tượng. Lo ngại "cồng kềnh" của chủ dự án là **chính xác tuyệt đối**!

- **Vòng 2 — Đào sâu điểm mù thật duy nhất (`RECURRING #1`) và phát hiện một thiếu sót lớn của chính v1:**
  - Đọc trực tiếp `docs/research/claude-ai-oauth-connector.md` Rounds 5, 8 và **Round 9 (`:132-151`)**:
    - Funnel có **2 lớp hỏng khác nhau**:
      1. *Round 5 & 8 (Full desync):* Public DNS trả IP ngoài, nhưng TLS handshake chết hẳn (`000` / exit 35) trong khi local `127.0.0.1:9999` và WireGuard `100.100.100.100` vẫn trả 200.
      2. *Round 9 (Slow-but-200 trên 1 trong 2 ingress IP):* Tailscale Funnel round-robin **2 public IP**. Cả 2 đều trả **HTTP 200**, nhưng 1 IP mất **4.4–14 giây chỉ riêng bước TLS handshake** → 50% yêu cầu từ Claude.ai bị timeout!
    - **V1 đã bỏ sót Round 9:** v1 chỉ kiểm `ips[0]` có trả HTTP 200 + `issuer` hay không → vẫn báo xanh giả trên lỗi Round 9! Nếu thực sự làm probe Funnel, bắt buộc phải probe **tất cả các IP A-record** và đo `tlsMs` (`secureConnect`).
  - **Sự thật lớn hơn từ chính Round 9 (`claude-ai-oauth-connector.md:149`):** Ngay cả khi chạy `tailscale serve reset`, lỗi Funnel tái phát trong vòng 1 giờ vì nguyên nhân gốc nằm ở DERP relay của Tailscale — *"the durable answer is a different ingress edge — see `docs/plan/cloudflare-tunnel-ingress.md`."*

- **Vòng 3 — So sánh 3 phương án qua `METHOD-audit-subtraction.md`:**
  - **Phương án (i) — Giữ đủ `akimcp doctor` 8 nhóm (v1):**
    - *Bị loại (`Dominated` + `Oversized`):* ~250–350 dòng `scripts/doctor.js` + 5 cờ CLI (`--json`, `--offline`, `--dev`, `--port`, `--panel-port`) + cập nhật `bin/akimcp.js`, `cli-flags.js`, `README.md`, `docs/feat/tools.md` + bộ test dài, trong khi 7/8 nhóm đã tồn tại sẵn trong sản phẩm.
  - **Phương án (ii) — Cắt gọn cực tiểu MVP (chỉ giữ đúng 1 điểm mù thật: probe external TLS mọi IP + `tlsMs`):**
    - Gồm 2 nhánh con:
      - *(ii-a) Gắn vào nút `Recheck` sẵn có ở Panel Section 0 (`GET /api/tailscale`, `scripts/panel.js:496`):* Gặp 2 cản trở kỹ thuật thật: (1) `test/ingress-resilience.test.js:303` chạy tiến trình thật với host giả `box.tail0.ts.net` sẽ bắn UDP ra `8.8.8.8` trong `npm test` (vi phạm `test.B1` trừ khi cấy biến môi trường tắt probe dành riêng cho test); (2) mạng nội bộ chặn UDP 53 tới `8.8.8.8` sẽ khiến nút `Recheck` chậm 5 giây rồi báo lỗi giả.
      - *(ii-b) Lệnh CLI siêu gọn (~60–80 dòng thuần Node `node:dns` + `node:https`, bỏ sạch 7 nhóm thừa):* Không chạm `panel.js`/`config-page.js`/test panel, chạy xuyên OS (không cần `dig`/`curl`). Tuy nhiên vẫn mở ra **1 subcommand CLI công khai vĩnh viễn** (`bin/akimcp.js`, `cli-flags.js`, `README.md`, docs, test) chỉ để kiểm 1 lỗi trên một ingress đang thu hẹp vai trò.
  - **Phương án (iii) — Bỏ hẳn / `DEFER` (không thêm `akimcp doctor` trong 4.9):**
    - 0 dòng code mới, 0 subcommand CLI mới, 0 nợ bảo trì, giữ nguyên `Panel Section 0` (đã có hướng dẫn chẩn đoán + nút copy 1-click `Re-sync command` tại `config-page.js:282-283`) + `CLAUDE.md § RECURRING #1` + giải pháp gốc là **Cloudflare Tunnel**.

- **Vòng 4 — Đưa Phương án (ii-b) và (iii) lên bàn cân bằng chứng vận hành thật (Burden of proof: Có thuyết phục nổi chủ dự án không?):**
  - Kiểm từng bằng chứng thực tế trong repo & vận hành hiện tại:
    1. **Cloudflare Tunnel đã ship ở Panel Section 0** (và thực tế vận hành chính đã chuyển sang Cloudflare Tunnel; Tailscale Funnel trên Panel Section 0 hiện mang nhãn `"Tailscale Funnel · try free"` ở `config-page.js:267`).
    2. **Panel Section 0 (`config-page.js:282-283`) đã giải quyết gần hết nỗi đau người dùng cuối:** ngay khi thấy thông báo `"hostname doesn't resolve / isn't reachable"`, người dùng mở Section 0 là đọc thấy đúng nguyên nhân Funnel desync và bấm copy 1-click lệnh `Re-sync command` — chạy thẳng lệnh này mất ~3 giây, nhanh hơn cả việc mở terminal gõ `akimcp doctor` rồi mới quay lại copy chính lệnh đó!
    3. **Số ca sự cố / phản hồi người dùng yêu cầu `akimcp doctor` sau khi có Cloudflare Tunnel:** **`0` (`measured`)**.
    4. **Rủi ro chưa kiểm chứng của chính giải pháp `node:dns` `Resolver` (`8.8.8.8`):** Chính v1 tự ghi ở mục Verification (dòng 504) là chưa từng kiểm chứng thực tế hành vi `dns.Resolver` trước MagicDNS `100.100.100.100` trên macOS/Windows thật, và trên mạng corporate chặn UDP 53 ngoài nó sẽ báo lỗi giả.
  - **Kết quả cân đo:** Không có đủ bằng chứng vận hành để thuyết phục chủ dự án rằng mở một subcommand CLI mới (`akimcp doctor` hay `akimcp check`) lúc này đem lại giá trị vượt chi phí bề mặt CLI vĩnh viễn!

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: "Nếu bỏ `doctor`, vậy người dùng Windows thử Tailscale Funnel bị desync thì tự cứu kiểu gì?"):**
  - *Chủ dự án bắt bẻ:* "Trên Windows không có `dig` và cờ `curl --resolve` rất khó dùng. Nếu 1 người dùng Windows cài `@akinet/akimcp`, bật Tailscale Funnel miễn phí rồi gặp lỗi Claude.ai không kết nối được, bỏ `doctor` có làm họ mù tịt không?"
  - *Trả lời thực tế, không né tránh:*
    - Người dùng Windows mở Panel Section 0 (`config-page.js:282-283`) đã thấy ngay dòng chữ: *`Connector keeps dropping with "hostname doesn't resolve / isn't reachable"? The Funnel edge desynced, a Tailscale-side issue, not this server. Re-sync in a terminal...`* kèm hộp copy đúng lệnh `tailscale funnel --https=443 off && tailscale serve reset && tailscale funnel --bg 9999` (chạy thẳng trong PowerShell/cmd có `tailscale.exe`, không hề dùng `dig` hay `curl`!).
    - Chỉ khi người dùng muốn **phân biệt trước** giữa desync vs lỗi OAuth/khác thì mới cần probe — nhưng nếu bản thân họ còn chưa biết chạy `akimcp doctor` từ terminal thì khả năng họ bấm copy lệnh `Re-sync` ở Panel Section 0 cao hơn rất nhiều. Nếu sau này thực sự phát sinh người dùng Windows bị kẹt ở điểm này, reopen trigger sẽ mở lại đúng 1 probe gọn (~60 dòng), không phải 8 nhóm.

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: "Còn AI/developer khi debug AkiMCP thì sao? Chạy 1 lệnh `akimcp doctor --json` có tiết kiệm nhiều tool call cho AI không?"):**
  - *Chủ dự án bắt bẻ:* "Khoan, đừng chỉ nghĩ đến user Windows — lúc chính tôi hoặc AI debug xem AkiMCP đang sống chết thế nào, có cổng nào kẹt không, có Funnel desync không, gõ 1 lệnh có sướng hơn chạy 3–4 lệnh lẻ không?"
  - *Kiểm chứng thực tế quy trình debug hiện tại:*
    - Nếu AkiMCP **chưa chạy / chết khi start**: chỉ cần nhìn output của `akimcp` (`start.js` + `gatekeeper.js` + `bin/akimcp.js`) là đã in sẵn mọi thứ (Node cũ, PID chiếm cổng, `cloudflared` lỗi, `tailscale` nextStep, version update) — **0 cần lệnh thứ 2**.
    - Nếu AkiMCP **đang chạy**: AI đã có sẵn tool `aki__port_status`, `aki__git`, `aki__read_text_file`, hoặc xem thẳng Panel `GET /api/state` / `GET /api/tailscale`.
    - Trường hợp **duy nhất** tiết kiệm được 1 câu shell phức tạp là kiểm Funnel TLS desync (`dig @8.8.8.8` + `curl --resolve`), mà chính `CLAUDE.md § RECURRING #1` đã dán sẵn câu 1-liner để AI copy chạy ngay, và môi trường chính đã chuyển sang Cloudflare Tunnel nên tần suất gặp gần về 0!
    - Chi phí để tiết kiệm 1 câu 1-liner hiếm gặp ấy là duy trì vĩnh viễn một subcommand CLI mới + 5 flags + docs + unit test DI phức tạp → **không xứng đáng theo `METHOD-subtract` & MVP/KISS**.

- **Vòng 7 — Inversion ("Làm sao để `4A` trở thành gánh nặng bảo trì?"):**
  - Ship bản 8 nhóm của v1: mỗi khi đổi định dạng `setting.json`, đổi cách lưu `instance.json`, thêm loại ingress mới, hoặc đổi cổng mặc định → phải cập nhật thêm `scripts/doctor.js` và `test/doctor.test.js`; đồng thời mọi thay đổi ở `doctor.js` lại tiềm ẩn rủi ro đọc nhầm file bí mật (v1 phải thêm cả bộ test chống lộ secret cho một công cụ lẽ ra không cần tồn tại!).

- **Vòng 8 — Pre-mortem (6 tháng sau nhìn lại, khi nào quyết định `DEFER` `4A` sẽ sai?):**
  - *Kịch bản sai plausibly:* Sau khi quảng bá rộng `@akinet/akimcp` ra cộng đồng người dùng ngoài (nhiều người dùng Windows/Linux dùng Tailscale Funnel miễn phí, không có domain riêng để tạo Cloudflare Tunnel), xuất hiện nhiều issue GitHub dạng *"AkiMCP chạy rồi, Panel báo ready mà Claude.ai không nối được"* và maintainer phải hướng dẫn tay từng người kiểm tra DNS/TLS.
  - *Reopen trigger đo được (`proportion.C1`):* **>=3 báo cáo thực tế** (issue người dùng hoặc ca debug nội bộ) sau 4.9 bị kẹt vì không chẩn đoán được lỗi external ingress/Funnel TLS từ Panel Section 0 + `start.js`. Khi trigger nổ, **tuyệt đối không hồi sinh bản 8 nhóm** — chỉ build đúng 1 probe external ingress thuần Node (~60 dòng, kiểm mọi IP A-record gồm cả `tlsMs` Round 9) đặt dưới lệnh gọn hoặc nối vào `Recheck` có cờ rõ ràng.

- **Vòng 9 — Tác động bậc 2 & đối chiếu `CLAUDE.md § Stable core` + `§ Native command, then guide, then tool`:**
  - Theo bậc thang của `CLAUDE.md`:
    - Bậc 1 (Native command): câu lệnh `curl --resolve` / `tailscale funnel ... off && tailscale serve reset` đã có.
    - Bậc 2 (Guide line): `CLAUDE.md § RECURRING #1` và Panel Section 0 (`config-page.js:282-283`) đã ghi rõ.
    - Bậc 3 (Tool/CLI mới): chỉ được mở khi có bằng chứng thực tế bậc 1–2 thất bại lặp lại trong log (`akimcp-boundary.md` T5′). Hôm nay bằng chứng sau khi có Cloudflare Tunnel = 0 → **giữ ở bậc 1–2 là chuẩn xác nhất**!
  - `CLAUDE.md § Stable core`: Giữ bề mặt CLI `bin/akimcp.js` tinh gọn (chỉ `akimcp`, `akimcp --stdio`, `akimcp temp-token`), không phình thêm subcommand khi chưa có nhu cầu chứng minh được.

- **Vòng 10 — Bão hòa & chốt Verdict v2 cho `4A`:**
  - Đã kiểm toán đủ 8/8 nhóm v1, phát hiện thiếu sót Round 9 của v1, so sánh đủ 3 phương án (i/ii/iii), phản biện 2 vòng chủ dự án (user Windows & AI/dev debug), chạy inversion, pre-mortem, và đối chiếu bậc thang `CLAUDE.md`.
  - **Verdict v2 cho `4A`:**
    1. **`REJECT` hoàn toàn `akimcp doctor` bản 8 nhóm (v1)** — 7/8 nhóm trùng lặp với code đã chạy sẵn, đích thực là cồng kềnh.
    2. **`DEFER` (không mở subcommand CLI mới trong 4.9)** ngay cả với bản rút gọn 1-probe external ingress TLS — chưa đủ bằng chứng vận hành thực tế sau khi Cloudflare Tunnel đã trị tận gốc `RECURRING #1` và Panel Section 0 đã sẵn hướng dẫn + nút copy `Re-sync command`.
    3. **Reopen trigger rõ ràng:** >=3 ca thực tế bị kẹt chẩn đoán external ingress/Funnel sau 4.9 → khi đó chỉ làm đúng 1 probe thuần Node (~60 dòng, đo đủ mọi IP A-record gồm cả `tlsMs` Round 9), tuyệt đối không quay lại bản 8 nhóm.

---

## Đợt phản biện v2 — Wave 2 (2C, 1B, 1A+ · 10 vòng/mục)

- **Phạm vi & kỷ luật:** Chạy **10 vòng độc lập** riêng cho từng mục (**2C**: Vòng 1..10 · **1B**: Vòng 1..10 · **1A+**: Vòng 1..10 = **30 vòng độc lập**), áp `METHOD-audit-subtraction.md`, `METHOD-deep-think.md`, `METHOD-proportionality.md`, và dành `>=2` vòng/mục tự đóng vai chủ dự án bắt bẻ mọi điểm yếu.
- **Bằng chứng đọc trực tiếp:** `scripts/rule-context-mcp.js`, `public/guide/mcp-http.md`, `docs/feat/session-file.md`, `scripts/session-file.js`, `scripts/filesystem-mcp.js`, `scripts/search-mcp.js`, `scripts/shell-mcp.js`, `scripts/output-shape.js`, `test/rule-context.test.js`, `test/temp-token.test.js`, `test/mcp-http-helper.test.js`, `test/tool-surface.test.js`, `docs/feat/tools.md`, `~/.claude/hooks/aki-route-guard.mjs`, `git show --stat 72020ed`, và thống kê đo thật 1.083 lệnh gần nhất trong `~/.aki/mcpsv/tool-calls.jsonl`.

---

### Hạng mục 2C — Nơi lưu token/state trong container tạm (`scripts/rule-context-mcp.js:25` & `public/guide/mcp-http.md`) (10 vòng độc lập)

- **Vòng 1 — Bóc trần mâu thuẫn hiện hành & 3 lỗi chí mạng của v1:**
  - Đối chiếu trực tiếp 3 tệp nguồn của `aki-mcp-sv` với thực tế vận hành trên container VM tạm (nơi `/tmp` và `$HOME` rootfs bị xóa khi idle recycle, chỉ mount workspace còn sống bền):
    1. `scripts/rule-context-mcp.js:25` (`SHARED_WORK`): đặt `"outside the app/repo workspace (e.g. $HOME/.akimcp/token.json or /tmp/akimcp/token.json ...; never place TOKEN inside an app or repo workspace)"` — cấm tuyệt đối workspace và xếp `/tmp` ngang hàng làm mặc định.
    2. `public/guide/mcp-http.md:16,19,29`: dòng 16 **in đậm lệnh cấm tuyệt đối** `**never write TOKEN or token.json inside an app or repo workspace**`; dòng 29 thậm chí đặt `mkdir -p -m 700 /tmp/akimcp` lên **trước** `(or $HOME/.akimcp)`!
    3. `docs/feat/session-file.md:117` (`## Limits`): lặp lại đúng câu cấm workspace và ưu tiên `/tmp/akimcp/token.json`.
  - **3 lỗi chí mạng của v1:**
    1. *Vẫn cố chấp tư duy "mặc định ngoài workspace / `/tmp`":* v1 giữ nguyên nửa đầu câu cũ ở `SHARED_WORK` và chỉ nhét ngoại lệ vào đuôi — khiến LLM bám ngay cụm đầu tiên rồi đẩy token vào `/tmp`, tiếp diễn cảnh đứt kết nối hàng loạt khi VM recycle.
    2. *Bỏ sót hoàn toàn `public/guide/mcp-http.md`* với viện dẫn sai về commit `72020ed`: kiểm thực tế `git show --stat 72020ed` cho thấy commit đó chỉ cập nhật việc token sống qua restart và không tự revoke shared token — không hề đóng băng lệnh cấm workspace.
    3. *Làm vỡ test thật:* v1 đề xuất đưa từ `"export/share/deploy"` vào `SHARED_WORK`, vi phạm thẳng `test/rule-context.test.js:137` (`assert.equal(/push|release|deploy/.test(SHARED_WORK), false, 'commit and push rules stay in AkiDevRule')`)!

- **Vòng 2 — Phân tích đa chiều theo bản đồ môi trường & ma trận Thiệt hại vs Lợi ích:**
  - Các môi trường gọi AkiMCP qua HTTP không đồng nhất — cần phân loại 4 nhóm rõ ràng thay vì một quy tắc cứng nhắc duy nhất:
    1. **Persistent shell / máy dev / GUI client:** giữ trong bộ nhớ shell hoặc secret store của client (0 file đĩa).
    2. **VM/container có `$HOME` bền (Docker volume `/root`, VPS/SSH):** `$HOME/.akimcp/token.json` (`0600`, dir `0700`) — vừa bền qua recycle vừa ngoài workspace (0 rủi ro dev server serve hay git commit).
    3. **Container sandbox chỉ giữ bền workspace (cả `/tmp` lẫn `$HOME` bị xóa khi idle recycle):**
       - *Cố chấp lưu `/tmp`:* thiệt hại đứt kết nối xảy ra **thường xuyên (`measured` qua phản hồi chủ dự án ở vô vàn phiên)** → mất `TOKEN` + `ss` + `sid`, gãy toàn bộ phiên dài, thiệt hại thực tế **vượt xa lợi ích**.
       - *Lưu vào tệp `0600` trong workspace có đủ khóa an toàn* (`.gitignore` che + không symlink + xác minh canary nonce vô hại trả unserved/`HTTP 403`/`404` trên cổng dev server đang nghe + xóa sạch trước khi export/share): vừa sống qua VM recycle vừa đóng kín 2 nguy cơ rò rỉ thật (serve `HTTP 200` và git commit).
    4. **Sandbox không có chỗ bền an toàn nào (hoặc kiểm canary thất bại):** mới rơi về `/tmp/akimcp/token.json` (`0600`, dir `0700`) — fail-closed, chấp nhận đánh đổi để bảo vệ sàn bảo mật `coding.C4`.

- **Vòng 3 — Thứ bậc ưu tiên mới "Bền nhất còn an toàn `0600`" (4 tầng tùy cơ ứng biến):**
  - Phá bỏ tư duy giáo điều "ngoài workspace bằng mọi giá" lẫn thái cực ngược "luôn nhét vào workspace". Nguyên tắc nhất quán là **chọn nơi BỀN nhất còn vượt qua đủ 3 khóa an toàn (`0600` không symlink · không bị git track · không bị dev server phục vụ `HTTP 200`)**:
    - **Tầng 0 (Tôn trọng kickoff `GUIDE` đã xác minh):** nếu phiên nhận kickoff kèm một `GUIDE` chuyên biệt đã xác minh an toàn (`0600`, gitignored, canary unserved/`403`, lệnh `clean` trước khi chia sẻ/xuất bản), **tuân theo chính `GUIDE` đó** — cấm tự ý "sửa lưng" kickoff đẩy ngược về `/tmp`.
    - **Tầng 1 (`$HOME` bền ngoài workspace):** ưu tiên `$HOME/.akimcp/token.json` (`0600`, dir `0700`, atomic write, không symlink) khi `$HOME` bền qua recycle.
    - **Tầng 2 (Workspace bền có kiểm chứng an toàn — khi cả `$HOME` và `/tmp` bị xóa):** chỉ dùng tệp `0600` không symlink được `.gitignore` che và **đã xác minh bằng canary nonce vô hại rằng không bị dev server cục bộ phục vụ (`403`/`404` hoặc không có server)**, xóa sạch trước khi export/share/publish.
    - **Tầng 3 (`/tmp` — phương án dự phòng cuối cùng, fail-closed):** chỉ rơi về `/tmp/akimcp/token.json` (`0600`, dir `0700`) khi không có chỗ bền an toàn hoặc kiểm canary thất bại. Mất token hoặc `401` thì fail closed — không quét `/tmp/*` hay cache lạ.

- **Vòng 4 — Kiểm toán `public/guide/mcp-http.md` (ngân sách 145 dòng / 11 KB & `Stable core`):**
  - Kiểm `test/temp-token.test.js:354-363`:
    - `public/guide/mcp-http.md` chịu trần cứng **`<= 145 dòng`** và **`<= 11,264 bytes`** (hiện 144 dòng / ~10,800 bytes — chỉ còn ~460 bytes).
    - Cấm nhắc từ đặc thù sản phẩm ngoài (`assert.doesNotMatch(text, /AIObox|chủ|lead/i)`).
  - *Có nên copy nguyên bộ 2-step canary 14 KB (~270 dòng, gắn cứng `/app/applet`, `.aistudio/`, cổng `3000`/`8080`) vào `public/guide/mcp-http.md` không?* → **KHÔNG (`REJECT` nhồi canary đặc thù):** vừa phá vỡ hoàn toàn ngân sách 145 dòng/11 KB, vừa mang đặc thù nền tảng ngoài vào guide công cộng của AkiMCP (vi phạm `CLAUDE.md § Stable core`).
  - *Giải pháp tinh gọn cho `public/guide/mcp-http.md` (nâng lên **Guide rev 7**, giữ `<= 145 dòng` & `<= 11,264 bytes`):*
    1. Đổi §1 (`Security lock`): bỏ lệnh cấm giáo điều tuyệt đối với workspace, thay bằng thứ bậc 4 tầng (tôn trọng verified kickoff `GUIDE` → `$HOME/.akimcp/token.json` nếu bền → tệp workspace `0600` gitignored đã xác minh unserved/`403` bằng nonce vô hại khi cả `$HOME` và `/tmp` bị xóa, không sửa config dev server, xóa sạch trước khi export/share/deploy → chỉ rơi về `/tmp/akimcp/token.json` khi không còn chỗ bền an toàn).
    2. Đảo thứ tự dòng 29 (`§2a`): ưu tiên `$HOME/.akimcp` trước (`/tmp/akimcp` chỉ là fallback).
    3. Thêm đúng **1 dòng** trong `akimcp.py` (`F = os.environ.get("AKIMCP_TOKEN_FILE") or os.path.join(D, "token.json")`) + `os.makedirs(os.path.dirname(os.path.abspath(F)), mode=0o700, exist_ok=True)` trong `save()` để người dùng/agent có thể trỏ `TOKEN` sang đường dẫn bền `0600` đã xác minh ngay cả khi đặt helper ở `/tmp/akimcp/akimcp.py` (`clean()` tự xóa cả `F` lẫn `akimcp.py`).
    4. Trong §2/§3 nhắc gọn sau compaction chạy lại `ctx` (nối đồng bộ với `3A` Wave 1).

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: "Sửa câu chữ vậy đã chấm dứt triệt để cảnh AI đọc `SHARED_WORK` rồi cố tình đẩy token của tôi về `/tmp` chưa?"):**
  - *Chủ dự án bắt bẻ:* "v1 cũng bảo sửa 1 dòng `SHARED_WORK`, nhưng vẫn mở đầu bằng `outside the app/repo workspace` và `/tmp/akimcp/token.json`, nên AI đọc lướt là lại tống vào `/tmp` gây ngắt kết nối! Bản v2 có sửa được tâm lý bám chữ đầu câu của LLM không?"
  - *Giải pháp đặt trọng số chú ý (attention framing) vào `scripts/rule-context-mcp.js:25`:*
    - Đặt **tính bền + tôn trọng verified kickoff `GUIDE` lên ĐẦU câu**, đẩy `/tmp` xuống **vị trí fallback cuối cùng kèm từ `only`**:
      > `- In a chat VM with a shell, store the minted ss path with HTTP session state (url, token, name, sid, receipt) in the most persistent private 0600 location that stays uncommitted and unserved (follow a verified kickoff GUIDE if present; otherwise prefer persistent $HOME/.akimcp/token.json, or a gitignored 0600 workspace file verified unserved/HTTP 403 when both $HOME and /tmp reset — remove before export or share; fall back to /tmp/akimcp/token.json only when no safe persistent location exists; never print, commit, or serve TOKEN), so state survives both compaction and VM recycles.`
    - Kiểm chứng ngay 3 điều kiện: (1) khi kickoff có `GUIDE` đã xác minh, `SHARED_WORK` khẳng định trực diện *"follow a verified kickoff GUIDE if present"* → **0 xung đột**; (2) không còn chữ `"never place TOKEN inside an app or repo workspace"`; (3) không chứa `aiobox`, `push`, `release`, `deploy` → **qua sạch `test/rule-context.test.js:136-137`**!

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: "Nếu bỏ câu cấm cứng workspace, một con AI bất cẩn trên máy dev thường có tiện tay ghi `TOKEN` trần vào repo rồi dev server serve `HTTP 200` hoặc lỡ `git commit` không?"):**
  - *Chủ dự án bắt bẻ:* "Tôi không muốn bị đứt kết nối vì `/tmp`, nhưng tôi cũng tuyệt đối không chấp nhận lộ `TOKEN` qua `HTTP 200` hay `git commit`!"
  - *Kiểm chứng 4 chốt bảo vệ đồng thời (`coding.C4` + `METHOD-proportionality.md` § B2):*
    1. **Nhánh workspace chỉ mở khi cả `$HOME` lẫn `/tmp` đều bị xóa (`when both $HOME and /tmp reset`)** — trên máy dev bình thường có `$HOME` bền, nhánh `$HOME/.akimcp/token.json` luôn thắng trước.
    2. **Bắt buộc `.gitignore` che** — chặn lỡ tay `git commit`.
    3. **Bắt buộc xác minh không bị serve bằng nonce vô hại (`verified unserved/HTTP 403`)** — không được đoán mò; mọi dev server trả `200` rớt ngay về `/tmp` (fail-closed).
    4. **Bắt buộc `0600`, không symlink, xóa sạch trước khi export/share, cấm print/commit/serve `TOKEN`.**
    - Sàn bảo mật `coding.C4` giữ nguyên 100%, đồng thời triệt tiêu 100% nỗi đau cố chấp `/tmp`.

- **Vòng 7 — Inversion ("Làm sao để 2C vừa gây lộ token vừa vẫn làm đứt kết nối?"):**
  - *Hố 1 (lỗi v1):* Giữ câu cấm cứng trong `mcp-http.md` và mở đầu `"outside workspace ... /tmp"` ở `SHARED_WORK` → AI tiếp tục lưu `/tmp`, chủ dự án tiếp tục bị ngắt kết nối.
  - *Hố 2 (thái cực ngược):* Khuyên luôn lưu vào workspace bỏ qua kiểm `$HOME` / `.gitignore` / canary `403` → lộ token `HTTP 200` trên dev server phục vụ root.
  - *Hố 3 (phình kiến trúc):* Copy 14 KB canary đặc thù một nền tảng vào `public/guide/mcp-http.md` → vỡ trần 145 dòng/11 KB và phá `Stable core`.
  - Thiết kế Vòng 3–6 tránh sạch cả 3 hố.

- **Vòng 8 — Pre-mortem (6 tháng sau nhìn lại, khi nào 2C v2 vẫn sinh sự cố?):**
  - *Kịch bản rủi ro:* Một agent dùng AkiMCP standalone (không kèm playbook ngoài) trên cloud sandbox có dev server lạ serve cả `.env*` ở cổng khác `3000`/`8080`, bỏ qua bước kiểm canary rồi ghi thẳng token vào workspace.
  - *Phòng ngừa & Reopen trigger (`proportion.C1`):* `mcp-http.md` §1 ghi rõ chỉ dùng nhánh workspace khi đã tự probe nonce vô hại trên mọi cổng đang lắng nghe xác nhận unserved/`403`; nếu không chắc chắn thì fail closed về `/tmp/akimcp/token.json`. **Reopen trigger:** nếu xảy ra `>=1` sự cố lộ token thực tế từ nhánh workspace ở người dùng standalone dùng `mcp-http.md`, bổ sung hàm probe tổng quát ngắn (~10 dòng) vào `akimcp.py` (vẫn không gắn tên nền tảng ngoài).

- **Vòng 9 — Tác động bậc 2 & danh sách điểm chạm đầy đủ:**
  - `scripts/rule-context-mcp.js:25` (`SHARED_WORK`): 1 dòng viết lại (0 ký tự `tools/list`, 0 đổi `Always allow`).
  - `public/guide/mcp-http.md` (§1, §2a, §4): nâng lên **rev 7**, đảo ưu tiên `$HOME/.akimcp` lên trên `/tmp`, thay lệnh cấm cứng bằng thứ bậc 4 tầng bền-an-toàn, thêm 1 dòng `AKIMCP_TOKEN_FILE` vào `akimcp.py`, giữ gọn `<= 145 dòng` & `<= 11,264 bytes`, trung tính 100%.
  - `docs/feat/session-file.md:117` (§ `Limits`): đồng bộ 1 câu khớp thứ bậc mới.
  - `test/rule-context.test.js:132`: cập nhật chuỗi neo khớp dòng 25 mới, giữ xanh tuyệt đối dòng 136–137 (`no aiobox`, `no push/release/deploy`).
  - `test/temp-token.test.js:322-363` & `test/mcp-http-helper.test.js`: cập nhật snippet kỳ vọng rev 7 + thêm 1 test xác minh `AKIMCP_TOKEN_FILE` (`0600`, chống symlink, `clean` xóa sạch).

- **Vòng 10 — Bão hòa & chốt Verdict v2 cho `2C`:**
  - **Verdict v2 cho `2C`: `GO-SMALL` (viết lại dứt điểm, đồng bộ cả `SHARED_WORK`, `public/guide/mcp-http.md` rev 7, và `docs/feat/session-file.md` § `Limits`).**
  - *Thay đổi so với v1:* Phá bỏ hoàn toàn mặc định `/tmp` & câu cấm cứng workspace; chuyển sang thứ bậc **"bền nhất còn an toàn `0600`"** (tôn trọng verified kickoff `GUIDE` → `$HOME` bền → workspace gitignored `0600` đã xác minh unserved/`403` khi cả `$HOME` & `/tmp` bị xóa → chỉ rơi về `/tmp` khi không còn chỗ bền an toàn); nâng cấp cả `public/guide/mcp-http.md` rev 7 kèm 1 dòng `AKIMCP_TOKEN_FILE` và sửa lỗi chữ `deploy` vốn sẽ làm vỡ `test/rule-context.test.js:137`.

---

### Hạng mục 1B — Cảnh báo `## Now` cũ khi `## Log` thêm dòng trong `scripts/session-file.js` (10 vòng độc lập)

- **Vòng 1 — Đối chiếu bản chất 1B với 4 tín hiệu hiện có trong `shapeNote` (`scripts/session-file.js:202-211`):**
  - Toàn bộ 4 tín hiệu hiện tại của `shapeNote(text)` đều là **bất biến nội tại phi trạng thái (stateless invariants)** kiểm trực tiếp trên file vừa ghi với tỉ lệ báo nhầm ~`0%`:
    1. `shape: missing ...` (thiếu frontmatter key / heading bắt buộc).
    2. `asked empty` (`## Asked` hoàn toàn trống/placeholder — có nguồn gốc từ sự cố thật ở `docs/plan/done/ss-for-substantive-readonly-sessions.md`).
    3. `size: > 35 KB` (ngưỡng cắt thực tế trên web client — pinned note `task-1797164670766 (b)`).
    4. `parent open: N item(s)` (mục `## Open` ở file cha chưa chuyển sang file con).
  - Ngược lại, **1B (`Now unchanged while Log grew`)** là một **heuristic đoán ngữ nghĩa qua diff 2 phiên bản** (`prevText` → `nextText`): nó không biết thực chất trạng thái công việc đã đổi chưa, mà chỉ suy đoán *"hễ `## Log` thêm dòng mà `## Now` không đổi byte nào → quên sửa `## Now`"*.
  - Đồng thời 1B phá tính thuần 1 tham số của `shapeNote(text)` và bắt `scripts/filesystem-mcp.js` (`applyFileEdits`, `write_file`, `edit_file`, `withSessionLine`) phải gánh thêm việc truyền `original` xuyên 4 điểm nối.

- **Vòng 2 — Phân tích tỉ lệ báo nhầm (False Positive Rate):**
  - Có ít nhất **5 kịch bản hoàn toàn hợp lệ diễn ra hàng ngày** khi `## Log` thêm dòng nhưng `## Now` đúng là không cần đổi:
    1. **Sub-step trong cùng một pha lớn:** `## Now` đang nêu đúng pha hiện tại và bước tiếp theo tổng thể; AI ghi log từng chặng nhỏ (`"08:40 Đã đọc xong 13 file nguồn"`, `"08:50 Chốt xong 2C"`) → 1B báo nhầm.
    2. **Cập nhật `ss` bằng 2 lượt `edit_file` nối tiếp:** AI sửa `## Files` + `## Log` ở lượt 1, rồi mới sửa `## Now` ở lượt 2 → 1B nổ báo nhầm ngay lượt 1.
    3. **Trạng thái chờ / ping lại (`status: waiting`) hoặc bàn giao (`status: handed-off`):** `## Now` đã ghi sẵn `"Đang chờ phản hồi Lead"` ở lượt trước; lượt này chỉ thêm 1 dòng log xác nhận còn chờ hoặc ghi log đóng phiên (ngay chính v1 ở dòng 107 cũng thừa nhận ca này) → 1B báo nhầm.
    4. **Ghi log điều tra phụ / bổ sung bằng chứng (append-only):** AI ghi thêm kết quả kiểm chứng một nhánh phụ không làm thay đổi trạng thái hay bước kế tiếp trong `## Now` → 1B báo nhầm.
    5. **Tiếp quản `ss` theo `ss-long-round.md`:** chat kế tiếp nhận file `ss` mà `## Now` vẫn mô tả chính xác việc dang dở, đổi `chat:` và thêm dòng log mở đầu naming both chats → 1B báo nhầm.
  - *Định lượng (`estimated` dựa trên kiểm thực tế các file `ss` của `aki-mcp-sv` có 8–15 dòng `## Log`):* ước tính **25%–45%** số lượt thêm dòng `## Log` rơi vào 5 nhóm hợp lệ trên → **tỉ lệ báo nhầm (FP) cực cao** so với mức ~0% của 4 tín hiệu hiện tại!

- **Vòng 3 — Phân tích tỉ lệ bỏ sót (False Negative Rate) & hiệu ứng đối phó Goodhart:**
  - **5 kịch bản `## Now` THỰC SỰ cũ nhưng 1B bỏ sót hoàn toàn (FN = 100%):**
    1. AI đổi 1 ký tự/mốc giờ nhỏ trong `## Now` (vd `08:30` → `08:45`) nhưng giữ nguyên bước tiếp theo đã lạc hậu → `prevNow.trim() !== nextNow.trim()` → **1B im lặng báo `shape ok`**.
    2. AI sửa nối thêm vào dòng cuối hiện có của `## Log` thay vì tạo dòng mới → `nextLogLines.length === prevLogLines.length` → **1B im lặng**.
    3. AI cập nhật `## Decisions`/`## Files`/`## Open` mà quên cập nhật cả `## Now` lẫn `## Log` → **1B im lặng**.
    4. AI chuyển 2 dòng log cũ sang side folder `log-1.md` trong cùng lượt thêm 1 dòng log mới → số dòng `## Log` giảm → **1B im lặng**.
    5. File vừa tạo mới hoặc vừa tách sang `ss` mới → `prevText === null` → **1B không chạy**.
  - **Hiệu ứng Goodhart (tác dụng phụ bậc 2):** Khi gặp cảnh báo giả trên một sub-step, phản xạ rất phổ biến của LLM là **gọi thêm 1 lượt `edit_file` sửa chiếu lệ 1 chữ / thêm mốc giờ vào `## Now`** chỉ để dập cảnh báo — không làm `## Now` tốt hơn mà tốn thêm 1 round-trip tool call!

- **Vòng 4 — Phân tích tải nhiễu nhận thức lên Agent (COMPLY vs LOAD theo `METHOD-proportionality.md` § B3):**
  - `METHOD-proportionality.md` § B3 quy định rõ: *"Neither, when the act is recoverable and frequent or the question can be answered without looking: a question that fires on routine work is answered by habit and is deleted."*
  - Hiện tại dòng `ss file written: <path> · shape ok [· asked empty] [· size: ...] [· parent open: ...]` có **SNR (tỉ lệ tín hiệu/nhiễu) gần 100%**: mỗi hậu tố xuất hiện đều là lỗi thật phải xử lý ngay → **COMPLY rất cao, LOAD rất thấp**.
  - Trộn thêm một tín hiệu heuristic FP 25–45% vào **cùng một dòng kết quả** gây 2 thiệt hại thực tế (trái nhận định *"tác hại gần như bằng 0"* của v1!):
    1. **Alert fatigue (chú bé chăn cừu):** làm mòn sự tin cậy của LLM đối với dòng `ss file written:`, tăng nguy cơ bỏ qua các tín hiệu có giá trị thật (`asked empty`, `size > 35 KB`, `parent open`).
    2. **Chi phí token thật (`LOAD`):** mỗi lần LLM gọi thêm 1 `edit_file` chiếu lệ để dập báo giả trên một phiên dài 50k–100k token = tốn ngay 50k–100k input tokens + 5–10 giây độ trễ!

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: "Khoan, trên thực tế AI có hay quên cập nhật `## Now` khi append `## Log` làm phiên sau đọc nhầm không? Nếu bỏ 1B thì ai bắt lỗi đó?"):**
  - *Chủ dự án bắt bẻ:* "Đừng vội cắt vì lý thuyết FP! Thực tế khi bàn giao phiên dài, nếu AI cứ append `## Log` mà bỏ quên `## Now` thì phiên sau đọc `## Now` có bị dẫn sai hướng không?"
  - *Kiểm chứng bằng chứng thật & phân tích Blast Radius:*
    1. **Bằng chứng sự cố thực tế (`measured`):** Kiểm toàn bộ `docs/research/`, `docs/plan/done/`, và các file `ss` thực tế của `aki-mcp-sv` → **`0` sự cố được ghi nhận** về việc phiên kế tiếp đi sai hướng do `## Now` chậm hơn `## Log` (khác hẳn `asked empty`, `size > 35 KB`, `parent open` đều ra đời từ pinned note / sự cố có thật!).
    2. **Blast Radius (`proportion.A4`):** Theo `docs/feat/session-file.md:89`, phiên kế tiếp **đọc nguyên file `ss`** (<= 35 KB, cả `## Now` lẫn `## Log`). Nếu `## Now` có chậm 1 nhịp so với dòng cuối `## Log`, phiên kế tiếp **thấy ngay sự thật ở dòng cuối `## Log` trong chính lần đọc đó — khôi phục 100% trong 0 lượt gọi thêm, 0 dữ liệu bị mất**.
    3. **Quy định sẵn có:** `SS_STEP` (`scripts/rule-context-mcp.js:19`) đã nêu rõ *"In every turn that acted or updated `ss`, rewrite `## Now`..."* — không thiếu luật, cũng chưa có bằng chứng thất bại thực tế đòi nâng lên cảnh báo tự động.

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: "Có biến thể siêu hẹp nào giảm FP về gần 0 mà vẫn đáng giữ không — ví dụ chỉ báo khi `status` đổi sang `done`/`handed-off`, hoặc khi `Log` tăng >= 3 lần liên tiếp?"):**
  - *Thử nghiêm túc 3 biến thể thu hẹp để tránh bác bỏ vội:*
    1. *Biến thể A (chỉ báo khi `status` chuyển sang `done` / `handed-off` mà `## Now` không đổi):* Rất nhiều phiên đã cập nhật `## Now` thành `"Đã xong, chờ Lead duyệt / bàn giao"` ở lượt áp chót, rồi lượt cuối chỉ đổi `status: handed-off` + 1 dòng log đóng phiên → **vẫn báo giả ngay đúng ca bàn giao phổ biến nhất!**
    2. *Biến thể B (chỉ báo khi `## Log` tăng >= 3 lượt ghi liên tiếp mà `## Now` không đổi):* Đòi hỏi **lưu state đếm theo từng file `ss` trong RAM/đĩa**, mất state khi restart AkiMCP → phá sạch kiến trúc stateless của `session-file.js`, phức tạp hơn cả bản v1!
    3. *Biến thể C (so timestamp `HH:MM` giữa `## Now` và `## Log`):* Spec `docs/feat/session-file.md:56-57` không bắt buộc `## Now` có timestamp → không áp dụng được.
  - *Kết luận thử biến thể:* Không có biến thể thu hẹp nào giải quyết được gốc rễ bài toán ngữ nghĩa bằng diff văn bản thuần mà không sinh FP cao hoặc state cồng kềnh.

- **Vòng 7 — Đo lường `METHOD-proportionality.md` & phân loại `METHOD-audit-subtraction.md`:**
  - *4 chiều `METHOD-proportionality.md`:*
    - `Reach` (`measured`): mọi phiên cập nhật `ss` nhiều lần.
    - `Capability` (`measured`): lỗi sơ suất tự nhiên của LLM.
    - `Motive` (`estimated`): không có động cơ cố ý.
    - `Blast radius` (`measured`): **rất thấp & khôi phục tức thì** (`## Log` nằm trong cùng file `ss`; 0 dữ liệu mất; **`0` sự cố thực tế**).
  - *Phân loại `subtract.B2`:* **Unjustified** — thêm 3 helper parse Markdown + phá chữ ký thuần 1 tham số của `shapeNote` + nối `original` qua 4 điểm trong `filesystem-mcp.js` + làm giảm SNR của kênh `ss file written:` chỉ để chặn một lỗi chưa từng có sự cố thật bằng một heuristic FP 25–45% và dễ lọt. Trúng trực diện 2 red flag của `METHOD-deep-think.md` § B4 (*"Just add a guard/check"* và *"We might need this later"*).

- **Vòng 8 — Inversion & Pre-mortem (kiểm cả tương tác chéo với `1A+`):**
  - *Inversion:* Ship 1B hôm nay → tạo cảnh báo giả ở sub-step/waiting → tốn thêm tool call chiếu lệ (hiệu ứng Goodhart) hoặc gây alert fatigue làm giảm hiệu lực của `asked empty` / `size > 35 KB` / `parent open`.
  - *Pre-mortem (Khi nào quyết định `REJECT` 1B sẽ sai?):* Sau khi ship `1A+` (`startLine`/`endLine`), nếu phiên kế tiếp tập thói quen **chỉ đọc 40 dòng đầu `ss`** (chỉ thấy `## Now`, không thấy `## Log` cuối file) thì `## Now` bị cũ sẽ gây hiểu nhầm thật!
  - *Cách xử lý đúng & Reopen trigger (`proportion.C1`):* File `ss` có chuẩn thiết kế <= 35 KB để phiên bàn giao đọc toàn bộ (không cắt lát); tuy nhiên ghi rõ **Reopen trigger:** nếu phát sinh **`>=3` sự cố thực tế được ghi nhận** phiên kế tiếp đi sai hướng vì `## Now` cũ hơn `## Log`, mới mở lại và thiết kế cơ chế đúng bài toán (không quay lại heuristic đếm dòng FP cao).

- **Vòng 9 — Tác động bậc 2 & đối chiếu SRP / DRY / KISS / `CLAUDE.md`:**
  - *SRP:* `shapeNote(text)` trong `scripts/session-file.js` giữ đúng 1 trách nhiệm duy nhất: kiểm tra các bất biến nội tại chính xác ~100% của nội dung file `ss`. `filesystem-mcp.js` không phải gánh việc dẫn truyền `original` cho logic nghiệp vụ của `session-file.js`.
  - *SNR kênh `ss file written:`:* Bảo toàn tuyệt đối độ tin cậy cho 4 tín hiệu thực chứng.
  - *`CLAUDE.md § Stable core`:* 0 dòng code mới thêm vào `session-file.js` và `filesystem-mcp.js`.

- **Vòng 10 — Bão hòa & chốt Verdict v2 dứt khoát cho `1B`:**
  - **Verdict v2 cho `1B`: `REJECT` (xóa khỏi kế hoạch 4.9).**
  - *Tóm lược 1 câu:* Heuristic diff văn bản (`Log` tăng dòng + `Now` không đổi byte) có tỉ lệ báo nhầm cao (~25–45% ở sub-step/waiting/edit nhiều lượt), bỏ sót cao (sửa 1 chữ hoặc sửa dòng log cũ là lọt), kích thích Goodhart tốn token/tool call thừa và làm loãng độ tin cậy của dòng `ss file written:`, trong khi blast radius thấp và **`0` sự cố thực tế** từng ghi nhận (Reopen trigger: `>=3` ca thực tế phiên sau lạc hướng do `## Now` cũ).

---

### Hạng mục 1A+ — Tối ưu nhóm tool dùng nhiều hàng ngày (`scripts/filesystem-mcp.js`, `scripts/search-mcp.js`) (10 vòng độc lập)

- **Vòng 1 — Kiểm chứng bề mặt tool thực tế & đo đạc thật từ `tool-calls.jsonl`:**
  - Đối chiếu thực tế `scripts/filesystem-mcp.js`, `scripts/search-mcp.js`, và `docs/feat/tools.md:15`:
    - Các tool `read_multiple_files`, `list_directory`, `search_files` **đã bị gỡ chủ đích từ AkiMCP 2.0.0** (`docs/plan/done/2.0.0-improve.md §7`).
    - Nhóm tool đọc/tìm/sửa dùng nhiều hàng ngày thực tế gồm **5 tool**: `read_text_file`, `edit_file`, `search_content`, `write_file`, `find_path`.
  - **Số liệu đo thật (`measured`) trên `~/.aki/mcpsv/tool-calls.jsonl` (1.083 lệnh gần nhất):**
    - `aki__run_cmd`: **489 lệnh (45.2%)** — #1 toàn hệ thống (một phần lớn là đường vòng `sed -n`, `nl -ba`, `grep -C`, `wc -l`, `ls` khi tool chuyên dụng thiếu tính năng).
    - `aki__read_text_file`: **175 lệnh (16.2%)** — #2 toàn hệ thống.
    - `aki__edit_file`: **49 lệnh (4.5%)** — #5.
    - `aki__search_content`: **32 lệnh (3.0%)** — #7.
    - `aki__write_file`: **26 lệnh (2.4%)** — #8.
    - `aki__find_path`: **13 lệnh (1.2%)** — #10.
  - Tổng cộng 5 tool file/search đạt **295 lệnh trực tiếp (27.2%)** + trực tiếp kích thích phần lớn đường vòng sang `run_cmd`. Ngân sách hiện tại (`test/tool-surface.test.js:45`): **38,385 / 38,424 chars** (39 tools, còn dư 39 chars → mọi thay đổi schema phải qua `RAISES` minh bạch và giới hạn chặt số tool đổi hash `Always allow`).

- **Vòng 2 — Quét toàn diện 10 ứng viên cải tiến trên cả 5 tool (đánh trúng 4 nỗi đau: ngốn context, đọc thiếu, đi đường vòng, sửa nhầm):**
  1. **U1 (`read_text_file`):** Thêm `startLine`/`endLine` (1-based inclusive) đọc bằng stream `createReadStream` + `readline` dừng sớm — loại bỏ đi đường vòng `sed -n` và ngốn context khi đọc giữa file lớn / file spill `~/.aki/mcpsv/out/*.txt`.
  2. **U2 (`read_text_file`):** Trả kèm 1 dòng header lát cắt trung thực `[lines A–B of N]` (hoặc `beyond EOF (file has N lines)` / `more lines follow — X.X MB` với file `> 2 MB`) trên nhánh `startLine`/`endLine` — chống đọc thiếu và loại bỏ lệnh `wc -l` thừa (`0` ký tự schema).
  3. **U3 (`read_text_file`):** Sửa **bug thật trong production** cắt vỡ ký tự UTF-8 đa byte (tiếng Việt ra `` `U+FFFD`) trong `headFile`/`tailFile` (`scripts/filesystem-mcp.js:43,65` đang gọi `.toString('utf-8')` trực tiếp lên từng chunk thô `1024 B`!) (`0` ký tự schema).
  4. **U4 (`read_text_file`):** Đánh số dòng mặc định (`120: ...`) hoặc thêm cờ `lineNumbers: boolean`.
  5. **U5 (`read_text_file`):** Tự cắt ngầm kích thước khi đọc cả file (vd trần 50 KB) để chống ngốn context.
  6. **U6 (`search_content`):** Thêm tham số tùy chọn `context` (`0..10`, truyền `grep -C <N>`) để thấy ngay ngữ cảnh trước/sau kết quả trong 1 lệnh thay vì tốn thêm `read_text_file` cả file hoặc đi đường vòng `run_cmd grep -C`.
  7. **U7 (`search_content`):** Cắt gọn dòng output đơn quá dài (`> 400` chars sau prefix `file:line:`/`file-line-`, kèm `… [+N chars truncated]`) — chặn "bom context" khi regex khớp trúng dòng minified JS / SVG / lockfile (`0` ký tự schema).
  8. **U8 (`edit_file`):** Từ chối rõ ràng khi `oldText` rỗng hoặc khớp `> 1` chỗ (kèm danh sách số dòng bị trùng) — thay vì hành vi hiện tại (`scripts/filesystem-mcp.js:127-128`) âm thầm chỉ thay lần xuất hiện đầu tiên (`0` ký tự schema).
  9. **U9 (`find_path` / `list_directory`):** Hồi sinh `list_directory` hoặc thêm `maxDepth` cho `find_path`.
  10. **U10 (`read_multiple_files`):** Hồi sinh tool đọc nhiều file trong 1 lần gọi.

- **Vòng 3 — Lọc gắt vòng 1 theo `METHOD-audit-subtraction.md` & `think.B4` Elimination (loại thẳng 4 ứng viên gây hại/phình):**
  - **Loại U10 (`read_multiple_files`) — *Dominated / Redundant*:** Các client AI hiện đại đều gọi song song nhiều `read_text_file` trong cùng 1 lượt; hồi sinh 1 tool mới tốn vĩnh viễn +550–700 chars `tools/list` mỗi lượt + thêm prompt `Always allow` mới, trái `docs/feat/tools.md:15`.
  - **Loại U9a (hồi sinh `list_directory`) — *Dominated / Redundant*:** Tốn +500 chars `tools/list` mỗi lượt + `Always allow` mới, trong khi `find_path` và `run_cmd ls` đã có sẵn.
  - **Loại U5 (tự cắt ngầm full-read của `read_text_file`) — *Category error / Tạo lỗi đọc thiếu*:** `aki-route-guard.mjs` yêu cầu đọc nguyên vẹn file luật (`RULE-release.md` = 56 KB) và doc research dài (`118 KB`); cắt ngầm full-read sẽ tự tay gây ra lỗi "đọc thiếu" và làm hỏng quy trình đọc luật! Cách chống ngốn context đúng là đọc lát cắt chủ động (`U1` + `U2`) kết hợp `get_file_info`.
  - **Loại U4 (đánh số dòng mặc định / `lineNumbers`) — *Dominated / Tác dụng phụ ngược*:** Đánh số dòng mặc định phình ~10–15% token và khiến LLM hay copy dính prefix `120: ` sang `edit_file` gây fail liên tục; thêm cờ boolean tốn thêm ~90 chars `tools/list` trong khi `search_content` đã trả `file:line:` và `U2` đã báo chính xác `[lines A–B of N]`.

- **Vòng 4 — Soi kỹ 7 ứng viên còn lại (U1, U2, U3, U6, U7, U8, U9b `find_path.maxDepth`):**
  - **Giữ U1 (`read_text_file`: `startLine`, `endLine`) — ĐẮT GIÁ NHẤT:**
    - Đánh thẳng vào tool #2 (175 calls) và file spill (`scripts/output-shape.js:72` — cập nhật thêm gợi ý `startLine/endLine`, `0` chars `tools/list`).
    - Stream `createReadStream` + `readline`, dừng sớm tại `endLine`, cấm ghép với `head`/`tail`, từ chối `endLine < startLine`, `<= 0`, số thập phân.
    - Ràng buộc phối hợp bắt buộc ngoài repo (`akidevrule`): bổ sung camelCase `startLine`/`endLine` vào `~/.claude/hooks/aki-route-guard.mjs` (3 vị trí: dòng 279, 375, 563) để không lọt partial-read file luật.
  - **Giữ U2 (`read_text_file`: header `[lines A–B of N]` chỉ trên nhánh `startLine`/`endLine`) — CỰC ĐẮT GIÁ, `0` CHARS SCHEMA:**
    - Cho file `<= 2 MB`: đếm nhanh `\n` trên Buffer (< 1 ms, không giữ string trong RAM) → trả `[lines A–B of N]\n<raw text>`.
    - Cho file `> 2 MB`: đọc thêm tối đa 1 dòng `endLine + 1` để báo chính xác `[lines A–B; more lines follow — X.X MB]` hoặc `[lines A–B of B (EOF)]`, giữ O(endLine) siêu nhanh.
    - Khi `startLine > totalLines` hoặc file rỗng: trả `[lines A–B: beyond EOF (file has N lines)]` thay vì chuỗi rỗng `''` gây mù trạng thái.
    - **Bảo toàn 100% tương thích ngược:** giữ nguyên output raw của full-read, `head`, và `tail` (không chèn header vào các chế độ cũ).
  - **Giữ U3 (`read_text_file`: fix vỡ UTF-8 đa byte ở `headFile`/`tailFile`) — BUG THẬT, `0` CHARS SCHEMA:**
    - `headFile` chuyển dùng `StringDecoder('utf8')` (hoặc tái dùng chung lõi stream UTF-8 của `readLineRange`); `tailFile` gom mảnh `Buffer` rồi decode 1 lần (hoặc dịch biên đầu chunk qua continuation bytes `0x80..0xBF`) → xóa hẳn bug hỏng chữ tiếng Việt `` qua biên `1024 B`.
  - **Giữ U6 (`search_content`: thêm `context: 0..10` → `grep -C <N>`) — ĐẮT GIÁ CAO:**
    - Giảm mạnh số lượt đọc nguyên file sau khi search hoặc đi đường vòng `run_cmd grep -C`.
    - Chỉ thêm 1 tham số tùy chọn (~105 chars `tools/list`), xuyên OS 100% (macOS BSD `grep`, Linux GNU `grep`, Windows Git-for-Windows `grep` đều hỗ trợ `-C <N>`).
  - **Giữ U7 (`search_content`: cắt gọn dòng đơn `> 400` chars sau prefix `file:line:`/`file-line-`) — CỰC ĐẮT GIÁ, `0` CHARS SCHEMA:**
    - Chặn tận gốc bom context 50 KB từ file minified/SVG/lockfile mà không bao giờ ảnh hưởng code thông thường (< 400 chars) và không cắt đứt đường dẫn hay số dòng.
  - **Giữ U8 (`edit_file`: từ chối `oldText` rỗng hoặc khớp `> 1` chỗ kèm số dòng) — CHẶN LỖI SỬA NHẦM ÂM THẦM, `0` CHARS SCHEMA:**
    - Hiện tại `filesystem-mcp.js:127-128` âm thầm thay lần xuất hiện đầu tiên khi `oldText` trùng nhiều chỗ (và `oldText: ""` âm thầm chèn vào đầu file!).
    - Kiểm `test/filesystem-mcp.test.js`: 0 test nào phụ thuộc hành vi sửa chỗ đầu tiên khi trùng. Từ chối fail-loud kèm số dòng trùng (`oldText matched 3 times (lines 14, 88, 142); add surrounding context so the match is unique`) an toàn hơn hẳn và khớp kỳ vọng chuẩn của mọi AI coding tool hiện đại.
  - **Loại U9b (`find_path.maxDepth`) — `REJECT`:** `find_path` chỉ chiếm **13/1.083 lệnh (1.2%)**; thêm `maxDepth` tốn thêm ~95 chars `tools/list` và phá `Always allow` của tool thứ 3 chỉ để làm việc `run_cmd ls` (đã allow sẵn ở cả `Safe` preset) làm tự nhiên hơn nhiều (cần gì gõ `query: "*"` chỉ để liệt kê thư mục!).

- **Vòng 5 — Tự đóng vai Chủ dự án (Bắt bẻ #1: "Gói 6 mảnh U1+U2+U3+U6+U7+U8 có bị ôm đồm không? Soi chi phí thực sự lên `tools/list`, `Always allow` và tổng dòng code!"):**
  - *Bảng đối chiếu chi phí thực sự:*

    | Mảnh | Tool | Đụng `tools/list` / `Always allow`? | Dòng code mới (ước lượng) | Giá trị thực tế |
    |---|---|---|---|---|
    | **U1** `startLine`/`endLine` | `read_text_file` | **Có** (+~160 chars, 1 tool) | ~35 dòng | Trị ngốn context & đường vòng `sed -n` (tool #2, 175 calls) |
    | **U2** Header `[lines A–B of N]` | `read_text_file` | **Không (0 chars)** | ~15 dòng (chung U1) | Trị đọc thiếu & đường vòng `wc -l` |
    | **U3** Fix vỡ UTF-8 `head`/`tail` | `read_text_file` | **Không (0 chars)** | ~10 dòng (tại chỗ) | Fix bug thật hỏng tiếng Việt qua biên 1024 B |
    | **U6** `context` (`grep -C`) | `search_content` | **Có** (+~105 chars, 1 tool) | ~12 dòng | Xem ngữ cảnh trong 1 lệnh, giảm đọc cả file / `run_cmd grep -C` |
    | **U7** Cắt dòng `> 400` chars | `search_content` | **Không (0 chars)** | ~8 dòng | Chặn bom context từ file minified/lockfile |
    | **U8** Chặn `oldText` trùng `>1` / rỗng | `edit_file` | **Không (0 chars)** | ~18 dòng | Chặn lỗi sửa nhầm âm thầm (tool #5, 49 calls) |

  - *Kết luận chi phí:* Tổng cộng chỉ **~98 dòng code gọn gàng** trong đúng **2 file** (`scripts/filesystem-mcp.js`, `scripts/search-mcp.js`) + 1 dòng gợi ý trong `scripts/output-shape.js:72`. Trong toàn bộ **39 tool**, chỉ **đúng 2 tool** đổi schema (`aki__read_text_file` & `aki__search_content`, tổng cộng **+~265 chars**, tức < 0.7% ngân sách `38,424`); **37/39 tool giữ nguyên 100% hash `Always allow`**, **0 tool mới**, **0 dependency mới**, **0 state mới**!

- **Vòng 6 — Tự đóng vai Chủ dự án (Bắt bẻ #2: "Soi kỹ 4 bẫy edge-case chí mạng của U2, U6, U7, U8 — đừng để tối ưu xong lại đẻ bug mới!"):**
  - *Bẫy 1 (U8 — nhánh whitespace-tolerant fallback ở `filesystem-mcp.js:132-154`):*
    - Nếu chỉ kiểm trùng ở exact match (`content.includes`) mà quên vòng lặp whitespace-tolerant fallback (hiện đang `break` ở khớp đầu tiên!) thì lỗi sửa nhầm vẫn lọt qua fallback.
    - **Khóa chặt:** kiểm trùng ở **cả 2 nhánh** (exact match lẫn whitespace-tolerant fallback); thu thập mọi dòng khớp rồi mới quyết định: `0` → lỗi không tìm thấy, `> 1` → lỗi trùng kèm số dòng 1-based (tối đa 5 số dòng đầu + `…`), `1` → áp sửa như cũ.
  - *Bẫy 2 (U6 — bảo mật `credentialFiles()` & đếm sai `matching line(s)` khi chạy `grep -C` ở `search-mcp.js:101,111,117`):*
    - Khi có `-C`, `grep` in dòng ngữ cảnh bằng dấu `-` (`file-line-text`) thay vì `:` (`file:line:text`) và in dòng `--` ngăn nhóm.
    - **Khóa bảo mật:** `closed` phải chặn **cả** `${slashed(file)}:` **lẫn** `${slashed(file)}-` để không bao giờ lọt dòng context từ file credential!
    - **Khóa độ trung thực:** không được đếm dòng context (`-`) hay `--` làm `matching line(s)`! Đếm riêng số dòng khớp thật (match `:`) và số dòng output; khi `context > 0` header ghi rõ `M matching line(s) (context ±C), showing first K output line(s)` nếu bị cắt ở `limit`, và cắt sạch dấu `--` thừa ở cuối cùng.
  - *Bẫy 3 (U6 + U7 — đường dẫn Windows có ổ đĩa `C:`):*
    - Trên Windows (`Git for Windows grep`), mỗi dòng có dạng `C:/repo/a.js:12:text` hoặc `C:/repo/a.js-11-text`.
    - **Khóa xuyên OS:** dùng regex phân tách theo `^(.+?):(\d+):(.*)$` (match) và `^(.+?)-(\d+)-(.*)$` (context) hoặc tìm cặp `:digits:` / `-digits-` đứng sau vị trí `>= 2` (bỏ qua `C:`), đảm bảo phần prefix `file:line:` / `file-line-` **không bao giờ bị cắt đứt** khi cắt text vượt `400` chars!
  - *Bẫy 4 (U2 — `startLine`/`endLine` ở biên file rỗng, CRLF, và file lớn `> 2 MB`):*
    - File rỗng (0 dòng) hoặc `startLine > totalLines` → trả `[lines A–B: beyond EOF (file has N lines)]`, không trả chuỗi rỗng mơ hồ.
    - Không thêm header khi dùng `head`/`tail`/full-read → **0% vỡ tương thích ngược** với mọi caller và test cũ.

- **Vòng 7 — Inversion ("Làm sao để gói `1A+` phản tác dụng?"):**
  - (1) Đánh số dòng mặc định vào output `read_text_file` → tăng token & làm gãy `edit_file` (đã loại U4).
  - (2) Tự cắt ngầm full-read → làm hỏng đọc file luật 56 KB & gây đọc thiếu (đã loại U5).
  - (3) Quên lọc `file-` của `grep -C` → mở khe hở rò rỉ context của file credential (đã chặn ở Vòng 6 Bẫy 2).
  - (4) Quên đồng bộ `aki-route-guard.mjs` nhận diện `startLine`/`endLine` → cho phép vượt chốt đọc thiếu file luật qua MCP (đã ghim làm ràng buộc phối hợp bắt buộc).

- **Vòng 8 — Pre-mortem (6 tháng sau nhìn lại, kịch bản rủi ro nào có thể xảy ra?):**
  - *Kịch bản 1:* Một prompt cũ quen gửi `oldText` ngắn trùng lặp cho `edit_file` sẽ nhận lỗi `matched N times (lines ...)` thay vì sửa chỗ đầu tiên → fail-loud an toàn, AI tự thêm 1 dòng ngữ cảnh ở lượt sau, tốt hơn nhiều so với sửa sai âm thầm!
  - *Kịch bản 2:* Người dùng Claude web thấy hỏi lại `Always allow` 1 lần cho đúng 2 tool (`aki__read_text_file` và `aki__search_content`) sau khi nâng lên 4.9.0 → chấp nhận hoàn toàn và ghi rõ trong `CHANGELOG.md` 4.9.0.
  - *Kịch bản 3:* Trên dự án có đường dẫn chứa ký tự `-` trong tên thư mục (ví dụ `aki-mcp-sv`), regex tách `^(.+?)-(\d+)-(.*)$` có thể khớp nhầm nếu thư mục mang tên kiểu `v1-2-foo` → **CATCH TINH TẾ!** Khi kiểm chứng dòng context của `grep -C`, so sánh trước với prefix `base` (đã biết!) hoặc neo bằng phần đuôi không chứa `/` sau số dòng (`^(.+?):(\d+):(.*)$` ưu tiên kiểm trước; chỉ khi không phải match mới kiểm `^(.+)-(\d+)-(.*)$` với group 1 là đường dẫn bắt đầu từ `slashed(base)`!). Đưa thẳng test case thư mục có tên `a-1-b` vào `test/search-mcp.test.js`!

- **Vòng 9 — Kiểm tác động bậc 2 & đối chiếu `CLAUDE.md` + `test/tool-surface.test.js`:**
  - `test/tool-surface.test.js`: thêm đúng 1 mục `RAISES` đo chính xác cho `read_text_file` (`startLine`/`endLine`) + `search_content` (`context`) (~265 chars); cả 2 `description` vẫn xa dưới trần 700 ký tự; 37 tool còn lại 0 đổi hash.
  - `CLAUDE.md § OS-agnostic`: 100% thuần `node:fs`/`node:readline`/`StringDecoder` + `grep -C` tương thích BSD/GNU/Git-for-Windows, có test đường dẫn `C:` và tên thư mục chứa `-1-`.
  - `CLAUDE.md § Stable core`: 0 tham chiếu AIObox, 0 tool mới, 0 đụng `panel.js`/`oauth.js`/`system-mcp.js`.
  - Phối hợp ngoài repo (`akidevrule`): cập nhật `~/.claude/hooks/aki-route-guard.mjs` (3 vị trí: dòng 279, 375, 563) nhận diện `startLine`/`endLine` camelCase là partial read.

- **Vòng 10 — Bão hòa & chốt Verdict v2 cho `1A+`:**
  - **Verdict v2 cho `1A+`: `GO` — Gói nâng cấp gọn 6 mảnh trong 2 file (`scripts/filesystem-mcp.js`, `scripts/search-mcp.js` + 1 dòng `scripts/output-shape.js`), chỉ đổi schema đúng 2/39 tool (`aki__read_text_file`, `aki__search_content`, +~265 chars `tools/list`):**
    1. `read_text_file`: `startLine`/`endLine` stream dừng sớm (**U1**) + header lát cắt `[lines A–B of N]` chỉ trên nhánh range (**U2**) + fix bug vỡ UTF-8 đa byte ở `headFile`/`tailFile` (**U3**) + cập nhật gợi ý `output-shape.js:72`.
    2. `search_content`: thêm `context` `0..10` (`grep -C`, lọc credential cả `:` và `-`, đếm match trung thực, an toàn Windows `C:` và tên thư mục chứa `-digits-`) (**U6**) + cắt gọn dòng đơn `> 400` chars sau prefix chống bom context file minified (**U7**).
    3. `edit_file`: từ chối rõ ràng khi `oldText` rỗng hoặc khớp `> 1` chỗ (cả exact lẫn whitespace-tolerant) kèm số dòng trùng (**U8**).
  - *Đã loại dứt khoát (`REJECT`):* `read_multiple_files` (U10), `list_directory` & `find_path.maxDepth` (U9), tự cắt ngầm full-read (U5), đánh số dòng mặc định/`lineNumbers` (U4).

---

### Bảng chốt cuối cùng toàn đợt phản biện v2 (Wave 1 + Wave 2)

| Mã | Hạng mục | Verdict v1 | **Verdict v2 (chốt cuối)** | Ảnh hưởng `tools/list` / `Always allow` | Tóm tắt quyết định |
|---|---|---|---|---|---|
| **3A** | Nhắc nạp lại luật cho phiên dài / compaction | `GO-SMALL` (50 lượt) | **`GO-TINY`** | **0 chars / Không** | REJECT bộ đếm 50 lượt ở `rule-gate.js`; chỉ sửa 2 câu text ở `RULE_CONTEXT_INSTRUCTIONS` (`scripts/rule-context-mcp.js:38`) & `WEB_PROMPT` (`scripts/config-page.js:33-36`) nhắc gọi lại `akidevrule_context` (không truyền `knownReceipt`) + đọc lại `ss` sau compaction. *(Riêng nhánh 90 phút cũ ở `rule-gate.js`: tách thành câu hỏi chọn riêng cho chủ dự án giữ tạm hay xóa sạch.)* |
| **2C** | Nơi lưu token/state trong container tạm | `GO-SMALL` (lệch `/tmp`) | **`GO-SMALL`** | **0 chars / Không** | Phá bỏ mặc định `/tmp` & câu cấm cứng workspace; đồng bộ `SHARED_WORK` (`rule-context-mcp.js:25`), `public/guide/mcp-http.md` rev 7 (kèm `AKIMCP_TOKEN_FILE`), và `docs/feat/session-file.md` § `Limits` theo thứ bậc 4 tầng **"bền nhất còn an toàn `0600`"** (verified kickoff `GUIDE` → `$HOME` bền → workspace gitignored `0600` đã xác minh unserved/`403` khi cả `$HOME` & `/tmp` bị xóa → `/tmp` fallback cuối); né từ `deploy` trong `SHARED_WORK`. |
| **1A+** | Tối ưu nhóm tool đọc/tìm/sửa dùng nhiều | `GO-SMALL` (chỉ 1A) | **`GO`** | **+~265 chars / 2 tool** (`read_text_file`, `search_content`) | Gói 6 mảnh gọn trong 2 file: `read_text_file` (`startLine`/`endLine` + header `[lines A–B of N]` + fix vỡ UTF-8 `head`/`tail` + `output-shape.js:72`), `search_content` (`context` `0..10` + cắt dòng `> 400` chars), `edit_file` (chặn `oldText` rỗng/trùng `>1` kèm số dòng) + phối hợp `aki-route-guard.mjs`. |
| **1B** | Cảnh báo `## Now` cũ khi `## Log` tăng dòng | `GO-SMALL` | **`REJECT`** | — | Heuristic diff có FP cao (~25–45%), FN cao, gây Goodhart & alert fatigue làm loãng SNR của `ss file written:`, blast radius thấp, `0` sự cố thực tế. Reopen trigger: `>=3` ca thực tế phiên sau lạc hướng vì `## Now` cũ. |
| **3B** | `commandRoutes` trong `route-map.json` | `GO-SMALL` | **`REJECT`** | — | `RULE-release.md` (56 KB) vượt `MAX_RULE_BYTES` (32 KiB) → cắt 0 chữ luật; regex `git push` chặn oan push hàng ngày; `command-guard.js` + `/akiship` + `CLAUDE.md` đã bảo vệ; `0` ca thực tế. |
| **4A** | CLI `akimcp doctor` (8 nhóm) | `GO` | **`REJECT` / `DEFER`** | — | REJECT bản 8 nhóm (7/8 trùng code sẵn có ở `start.js`/`gatekeeper.js`/Panel); DEFER bản 1-probe external ingress vì Cloudflare Tunnel đã trị `RECURRING #1` và `0` ca thực tế. Reopen trigger: `>=3` ca kẹt chẩn đoán ingress ngoài (khi đó chỉ build 1 probe ~60 dòng). |
| **2A** | Thêm `rename`/`noSelfRevoke` vào `aki__temp_token` | `REJECT` | **`REJECT`** *(giữ v1)* | — | Giữ ở Panel HTTP API & CLI theo Stable core; đóng phần 2 `task-1798153500973` trong `.akidevsync/notes.json`. |
| **2B** | Cờ `readOnly: true` cho temp token | `REJECT` | **`REJECT`** *(giữ v1)* | — | Cảm giác an toàn giả (lộ PNG screenshot, clipboard, AIObox, SQLite), fail-open khi downgrade 4.8.0. |
| **4B** | Kiểm nhanh read-only trên panel web | `DEFER` | **`DEFER`** *(giữ v1)* | — | Không mở thêm trên Panel khi chưa có bằng chứng thực tế. |


