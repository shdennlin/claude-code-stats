# 前端重構與效能改善 — 實作計畫

> **給執行者：** REQUIRED SUB-SKILL: superpowers:executing-plans。Task 0–28 照編號順序做，步驟用 `- [ ]` 追蹤。本文件同時是設計與計畫，沒有另外的 spec。**中斷或 context 被壓縮後：先讀本文件的勾選狀態、基準檔和 `git log`，再繼續。**

**Goal:** 把報表從「一長頁堆疊的圖和表」重做成有主次、時間軸可對齊、以圖為主的 6 個分頁，並讓產生報表和開啟報表都明顯變快。

**Architecture:** `templates/report.html` 拆成 `ui/` 下的多個原生 JS/CSS 檔，由 `build.rs` 依清單串成單一 HTML，不引入 Node 建置鏈。畫面用 Preact + htm 寫元件（tagged template，不需編譯），圖表改用 Apache ECharts，兩者都內嵌（離線可開）。Rust 端平行解析 transcripts、修正數個計算方式，並另外產生給 HTML 用的精簡壓縮資料；`data.json` 既有欄位名稱不變。

**Tech Stack:** Rust（新增 `flate2`、`base64`；平行化用 `std::thread::scope`）、原生 JS、Preact + htm（vendored）、ECharts（vendored）、Python/Node 回歸測試。

## 0. 現況（已量測）

| 項目 | 現在 |
|---|---|
| 總覽頁高度 | 約 18 個螢幕；「Projects detail」一張表約佔六成 |
| 掃描時間 | 約 30 秒（約 7,000 個 transcript、12 GB），單執行緒，關掉 git 只快幾秒 |
| HTML 內嵌資料 | 約 30 MB：`session_days` 13 MB、`sessions` 10 MB（畫面有 `session_days` 時用不到）、`runs` 5 MB |
| 模板 | 單一檔案約 3,000 行 |
| 圖表庫 | Chart.js 從 CDN 載入（離線打不開圖） |
| 花費完整性 | 和 Claude Code 自己的 `cost-state` 紀錄比，非分叉 session 合計約 0.90；有 compaction 約 0.80、有 sub-agent 約 0.90 |
| 匿名化 | `--anonymize` 沒有匿名專案路徑與大部分分支名 |

## 1. 設計原則

1. **一個畫面回答一個問題。** 分頁依問題分，不依資料來源分。
2. **所有時間圖共用一條時間軸。** 同一個 x 位置就是同一個時刻。
3. **全域篩選只有一份，永遠看得到。** 不受篩選影響的圖要在圖上標明。
4. **先圖後表。** 表格預設只顯示前 15 列，其餘按需展開。
5. **每個數字都有比較基準。** 對比前一段等長期間。
6. **不知道就留白。** 沒有樣本不畫成 0。

## 2. 資訊架構

```
┌ Claude Code Stats   [本週 ▾ 12/20 – 12/26] [對比前期 ✓] [專案: 全部 ▾] [⚙] ┐  ← sticky
│ 總覽 │ 時間軸 │ 作息 │ 組成 │ 執行與成果 │ Sessions                          │
└──────────────────────────────────────────────────────────────────────────┘
```

| 分頁 | 回答的問題 | 取代現有的 |
|---|---|---|
| 總覽 `now` | 這週會撞牆嗎？跟之前比如何？ | summary cards、週曲線、burn 卡片 |
| 時間軸 `timeline` | 某段時間發生了什麼？各指標怎麼一起動？ | Hours by day、Per hour、每週 agent hours、parallelism、What landed 趨勢 |
| 作息 `rhythm` | 我都什麼時候在燒？ | By hour of day、By weekday、When agents work together |
| 組成 `breakdown` | 錢和時間花在哪裡？誰變多了？ | Top projects、Projects detail、By model、skills、tools、MCP、content、stop reason、branches |
| 執行與成果 `runs` | 放手跑多久？產出如何？ | Runs 頁其餘部分 |
| Sessions `sessions` | 找某一個 session | Session log |

### 2.1 總覽

```
┌ 花費 ──────┐┌ 實際時數 ──┐┌ Tokens ────┐┌ 平行度 ────┐┌ 合併數 ────┐
│ $X  ▲12%  ││ Yh  ▼3%   ││ ...        ││ 2.7× ▲    ││ 31  ▲8%   │
│ ▁▂▅▇▃ 走勢 ││ ▁▃▃▅▂     ││            ││            ││            │
└───────────┘└───────────┘└────────────┘└────────────┘└────────────┘
┌ 週額度累積曲線（本週粗、上週紫、更早淡、安全線、預測帶） ────┐┌ 現在 ──────┐
│                                                        ││ 週   23%    │
│                                                        ││ 5h   41%    │
│                                                        ││ Fable 8%    │
│                                                        ││ 預計 週三14:00 │
└────────────────────────────────────────────────────────┘└─────────────┘
┌ 小字列：Replies · Sessions · in/out tokens · Cache hit · 每日平均 · 未歸屬花費 ─┐
┌ 跟前期比變化最大的（專案／模型／skill 各前 3，點了跳到組成頁） ─────────┐
```

### 2.2 時間軸

一個 ECharts instance、多個上下排列的 grid，共用 x 軸、十字線和縮放。

```
[粒度: 自動|1h|3h|1d|1w]  [軌道: ✓花費 ✓Tokens ✓時數 ✓Agent ✓平行度 ✓額度 ✓合併]
花費 $        ▁▂▇▅▁▁▃
Tokens        ▁▂▆▅▁▁▃          ← 十字線貫穿全部軌道
實際時數      ▃▃▅▅▂▁▃
Agent 時數    ▃▅▇▇▃▁▅          ← 堆疊：主 agent／sub-agent
平行度 ×      ──╱╲──╱─
額度 %        ──╱‾‾╲──  重置標記
合併          ▁  ▃    ▂
[━━━━━■■■━━━━━] 縮放滑桿        [把目前區間套用為全域篩選]
```

勾選「對比前期」時，每條軌道以虛線疊上前一段等長期間（依區間內位置對齊）。

點任一時間點，右側滑出「那一天」面板：總數、前 5 專案、前 5 session（可點進 Sessions 頁）。

### 2.3 作息

- 星期 × 小時熱圖，指標可切換：實際時數、花費、tokens、平均同時 agent 數。數值是**每次出現的平均**。
- 右側和下方各一條邊際長條（各小時、各星期的平均）。
- 全期間日曆熱圖（GitHub 風格），點某天把全域篩選設成那天。

### 2.4 組成

```
[維度: 專案|模型|Skill|Plugin|工具|MCP|分支|內容|停止原因]  [指標: 花費|時數|tokens|訊息]
┌ 排行（長條 + 佔比 + 對比前期 + 迷你走勢）┐┌ 選中項目：趨勢、作息、模型分布、相關 session ┐
│ ████████ A  41%  ▲12%  ▁▃▅            ││                                           │
│ █████    B  22%  ▼ 4%  ▅▃▂            ││                                           │
└────────────────────────────────────────┘└───────────────────────────────────────────┘
完整表格（預設收合，15 列 + 「顯示全部」；可排序、選欄位、調欄寬）
```

排行可勾選 2–4 項，在右側同一張趨勢圖上並排比較。指標在該維度沒有資料時（例如工具沒有花費），該選項停用。

### 2.5 執行與成果、Sessions

保留現有全部功能（分組、門檻、pin、散佈圖、趨勢小圖、triggers 表、outcomes），版面改為：上方 KPI 卡，中間兩欄圖，下方表格。每個頁首顯示資料範圍、`generated_at`、gap、scan TZ；資料超過 24 小時未更新時標示。Sessions 頁：搜尋、欄位選擇、分頁（每頁 50／100／200）。

### 2.6 圖表增刪、合併、樣式

| 現有 | 處理 |
|---|---|
| Hours by day、Per hour、每週 agent hours、parallelism、合併趨勢 | 合併成時間軸的軌道 |
| By hour of day、By weekday、When agents work together | 合併成一張星期×小時熱圖＋兩側邊際長條 |
| Top projects、專案表、模型、skill、工具、MCP 表 | 合併成一個「組成」元件 |
| Stop reason、content composition | 不再是獨立區塊，收進「組成」的維度 |
| 週曲線 | 保留並加預測帶，總覽頁主角 |
| Run 時間散佈圖（How long you let it run）、趨勢小圖、triggers 表 | 保留在「執行與成果」 |
| Per hour 的 5 條線雙 y 軸 | 拆成各自軌道，全站不用雙軸 |
| Hours by day 的平行相加長條 | 主長條改牆鐘時間，平行度另畫 |
| （新增） | sub-agent 堆疊軌道、日曆熱圖、KPI 走勢線、前期對比、未計價 token 橫幅 |

樣式：同一指標全站同色；長條＝一段時間的量，線＝某一刻的讀數；主 agent 實色、sub-agent 同色系淺色；重置標記只畫在額度軌道。

## 3. 想法清單

**採用（本計畫會做）**

| # | 類別 | 想法 |
|---|---|---|
| 1 | 版面 | 6 個分頁 + sticky 全域篩選列 |
| 2 | 版面 | 專案選擇改成可搜尋的下拉面板；merge/omit/時區/匯出/重置收進 ⚙ 抽屜 |
| 3 | 版面 | 分頁、日期、維度寫進 URL hash，重新整理不跑掉 |
| 4 | 版面 | 統一設計 token（色票、間距、字級）；同一個指標在所有圖用同一個顏色 |
| 5 | 版面 | 寬度 900px 以上都可用；鍵盤 1–6 切分頁、Esc 關抽屜 |
| 6 | 版面 | 每張圖右上角「?」說明定義，取代長段說明文字 |
| 7 | 圖表 | 多軌道對齊時間軸 + 連動十字線、縮放 |
| 8 | 圖表 | KPI 卡加走勢線和前期對比 |
| 9 | 圖表 | 日曆熱圖、星期×小時熱圖 |
| 10 | 圖表 | 一個「組成」元件吃所有維度，取代約 10 張表 |
| 11 | 圖表 | 點圖鑽取：某天、某專案 → 明細 |
| 12 | 算法 | 星期／小時改成每次出現的平均（現在是總和） |
| 13 | 算法 | 篩選部分專案時，實際時數（union）正確重算（現在用全部專案的 union） |
| 14 | 算法 | 「平行 session 相加」不再當主要時數；主圖用 union，平行度另開一軌 |
| 15 | 算法 | 期間對比：等長、今天未過完時對齊到同一時刻 |
| 16 | 算法 | 撞牆預測改用「過去幾週同一時點之後還增加多少」，附區間；回測比現行「最近 24 小時」好才採用 |
| 17 | 算法 | 視窗大小推估：納入相鄰樣本之間所有小時的花費（稀疏資料偏低） |
| 18 | 算法 | 暫緩清單收尾：不完整的週要標示、日期帶年份、存檔 key 納入 pct、錯誤訊息不帶家目錄、來源不存在不印警告、Syrtis 多帳號只取樣本最多的一個、Fable 缺口時的部分下降畫中性標記 |
| 19 | 效能 | 平行解析 transcripts |
| 20 | 效能 | HTML 資料：移除重複的 `sessions`、字串用索引表、gzip + base64 |
| 21 | 效能 | 分頁首次顯示才畫圖；聚合結果依篩選條件快取 |
| 22 | 穩定 | 圖表庫內嵌，離線可開 |
| 23 | 維護 | 模板拆檔、純函式與畫面分離、各自有測試 |
| 24 | 算法 | 花費對帳：顯示「未歸屬花費」 |
| 25 | 隱私 | `--anonymize` 一併匿名專案、分支與自訂名稱 |
| 26 | 算法 | 夏令時間正確分桶 |
| 27 | 圖表 | 時間軸前期疊圖、組成頁多項並排 |

**考慮過但不做**

| 想法 | 原因 |
|---|---|
| 首頁 active time 改成超過 gap 算上限（現在整段丟掉，和 Runs 規則不同） | 會改掉全站時數；本次不動，只在說明文字寫清楚兩者差異 |
| 自動 `git fetch`、自動更新價格表、自動更新公開 demo、常駐背景程式 | 會動到 repo／網路，或算錯、外洩而不自知 |
| Vite／Svelte／React 等需要編譯的框架 | `cargo install` 使用者會多一套 Node 建置鏈；Preact + htm 不用編譯就有元件化 |
| CSS 框架（Tailwind 等） | 要編譯或很大；自訂 token 就夠 |
| 常駐伺服器、即時更新 | 與「單一 HTML、不需伺服器」衝突 |
| 逐檔增量快取 | 先量平行化的效果；不夠再另案 |
| 亮色主題、多語系 | 與整理版面無關 |
| 自動產生文字洞察 | 容易說出沒根據的結論；只做「變化最大」排行 |
| 更新 README 截圖與公開 demo | 會帶到個人資料，由使用者自己跑 `scripts/regen-demo.sh` |

## 4. Global Constraints

**相容性**

- CLI 既有參數全部保留。`data.json` 與三個 CSV 的既有欄位名稱不變，只能新增。
- 既有欄位的**值**只有下表允許改變，每一列都要在基準檔有修正前後的彙總數字：

| 欄位 | 允許的 Task |
|---|---|
| `--anonymize` 下的專案、分支、session id、自訂 skill／MCP／指令名稱 | 1 |
| 時數、事件數、工具次數、content、stop reason、session 數、花費的專案／session 歸屬（總額不變） | 6 |
| run 時長、agent 時數、平行度 | 7、8 |
| merged PR、其他 merge | 9 |
| `by_branch` 的鍵與列數 | 11 |
| 有夏令時間的時區下的日／時／週分桶 | 16 |

- 同一份輸入，平行化前後的 `data.json` 除 `generated_at` 外逐位元組相同。
- 現有 localStorage（`cc-stats-v1`）的 merge／omit 規則要能沿用。`file://` 下 localStorage 行為不保證，讀寫失敗不得讓頁面壞掉。
- 介面文字沿用英文（本文件的中文標籤是說明用）。

**安全與隱私**

- HTML 是單一檔案、不連任何網路資源。
- 來自 transcript 的字串一律經 Preact 插值或 ECharts 跳脫進 DOM；tooltip 用 HTML formatter 時必須跳脫。現有的防注入測試改寫成解壓後驗證，不得刪除或放寬。
- `~/.local/share/cc-stats/quota-history.jsonl` 只能追加；測試一律用暫時的 `HOME` 或 `--no-quota`。
- 排程只能由使用者自己執行 `cc-stats schedule install`；開發和測試期間不得在本機安裝。
- **repo 是公開的。** 基準檔和任何 commit 只能寫計數、比例、百分比差、耗時、大小；金額、專案名、分支名、路徑留在 repo 外。

**流程**

- 新增任何測試檔，同一個 commit 要加進 `Makefile` 的 `test` 與 `.github/workflows/ci.yml`。
- 每個 Task 完成時勾掉本文件的 checkbox，和程式一起 commit。
- 查函式庫或瀏覽器相容性用 Context7，不抓其他網頁。

## 5. 功能不可遺失清單（Task 26 逐項打勾）

日期起訖、快速區間 10 種、顯示時區 3 種（只影響時間戳，畫面要標明分桶固定用 scan TZ）、merge 規則、omit 規則、專案勾選／全選／全不選、重置篩選、清除儲存狀態、匯出篩選後 JSON、平均基準（avg basis）切換與說明、專案表欄位開關／排序／拖欄寬、專案展開明細（by-hour、weekday、top skills、tools、sessions）、欄位說明提示、session 搜尋／筆數／欄位、Cache hit、in／out tokens、Sessions 數、Avg/day、頁首資料範圍／產生時間／gap／scan TZ、by-hour 三種指標、Actual／Normal quota、1h／3h／1d、縮放拖動、週曲線與安全線、重置標記三類、視窗推估與逐週表、「額度是帳號層級」與「估算可能偏低」註記、Runs 的分組／min runs／top／min week／plain／subagents／outcome 指標／pin／散佈圖／趨勢小圖／熱圖／triggers 表／說明。

## 6. 目標檔案結構

```
build.rs                     依 ui/manifest.txt 串接成 $OUT_DIR/report.html
ui/manifest.txt              檔案順序（測試也讀它）
ui/index.html                外殼與佔位符
ui/styles/{tokens,layout,components}.css
ui/vendor/                   echarts.min.js、preact-htm.umd.js、各自的 LICENSE／NOTICE、VERSION
ui/js/core/{format,state,payload,filters}.js
ui/js/select/{time,breakdown,rhythm,burn,runs,export}.js   純函式，不碰 DOM
ui/js/charts/{theme,timeline,heatmap,ranked}.js
ui/js/components/{kpi,card,table,picker,drawer,empty,chart}.js
ui/js/views/{now,timeline,rhythm,breakdown,runs,sessions,settings}.js
ui/js/app.js
src/{scan,payload,anonymize,reconcile,schedule}.rs
tests/ui_harness.cjs         載入 manifest 裡的 JS 到 vm（注入 DecompressionStream、Blob、Response、atob）
```

所有 JS 掛在單一全域 `CC`，不用 ES modules（`file://` 下不可靠）。元件與畫面用 `html\`…\``；`select/` 不依賴 Preact 也不碰 DOM。ECharts 只由 `components/chart.js` 建立和銷毀。禁用 `dangerouslySetInnerHTML`。

## 7. 資料格式

**Rust 新增（同時出現在 `data.json`）**

```
summary.scan_from        : "YYYY-MM-DD" | null        // 掃描起點；更早的資料沒有載入
summary.unpriced         : [{model, tokens}]
summary.unattributed_usd : f64
sessions[].unattributed_usd、session_days[].unattributed_usd
*.replies                : 不重複的 message.id+requestId 數（summary、projects、sessions、session_days、daily）
session_days[].by_hour_tokens  : [u64; 24]
session_days[].by_skill_usage  : {skill: {cost_usd, tokens}}
session_days[].by_plugin_usage : {plugin: {messages, cost_usd, tokens}}
activity       : [{date, project, intervals}]                  // 間隔法的 active time（「注意力時間」）
agent_activity : [{date, project, kind:"main"|"sub", intervals}]  // Task 7、8 的 agent 工作時間
landed_daily   : [{date, project, prs, other_merges, commits}]    // --no-git 時為 []
by_branch[].project、runs[].dur_source、runs_git.prs_by_subject_only、quota.forecast
```

`intervals` 是 scan TZ 當天分鐘的 `[[start,end]]`，已合併。「注意力時間」（含你讀和打字）和「agent 時間」是兩個指標，畫面分開命名，不混用。

**HTML payload**：`base64(gzip(json))`，JSON 內有 `strings` 索引表，不含頂層 `sessions`。瀏覽器以 `DecompressionStream('gzip')` 解開，`CC.payload.decode` 還原成與 `data.json` 同形狀（不含 `sessions`）。不支援時顯示一行可讀訊息。

## 8. Review Focus

- 篩到 0 筆資料：每頁顯示空狀態，console 沒有錯誤。
- 只有一天的區間，或前期超出 `scan_from`：不出現 NaN／Infinity，前期比較顯示「—」。
- 專案名含 `<img onerror>`：所有 tooltip、圖例、表格原樣顯示成文字。
- 沒有額度資料（`--no-quota`、`--anonymize`、沒有來源）：總覽改顯示花費曲線，不留空框。
- merge 規則把兩個同時活躍的專案合併：union 不重複計算。

## 9. Tasks

每個 Task：先寫失敗的測試 → 看它失敗 → 實作 → 通過 → `make test` 全過 → 勾選 → commit。純版面步驟以瀏覽器檢查代替單元測試。

**量測方式（Task 1、6–11、16 共用）：** 先寫 `scripts/measure_<name>.py`，只輸出彙總數字；用快照資料在改前、改後各跑一次，兩組數字和差異原因寫進基準檔。

### Task 0: 基準線與快照

**Files:** Create `docs/superpowers/plans/2026-12-26-ui-redesign-baseline.md`, `tests/fixtures/make_fixture.py`, `scripts/browser_check.mjs`

- [x] `git checkout -b feat/ui-redesign`；`make test` 全過。
- [x] 快照：`cp -cRp ~/.claude/projects ~/.cache/cc-stats-ui-redesign/projects`（APFS clone，repo 外、不會被清掉）。之後的 golden 與所有量測一律用 `--dir <快照> --from <固定日期> --to <固定日期> --no-quota --out <repo 外>`，日期寫死在基準檔。
- [x] golden：用現行程式跑一次（另跑一次 `--no-git`），`data.json` 存在快照旁；基準檔記路徑、日期、sha256。**golden 產生後不得重建。** 欄位比對用 `--no-git` 版本（git 紀錄會隨時間變）。
- [x] 量掃描 wall time（跑 2 次取第 2 次）、`report.html` 大小、內嵌資料大小。
- [x] `browser_check.mjs`：用 `/Applications/Google Chrome.app` 的 headless 模式走 CDP，截圖、收 console 錯誤、讀 `performance` 量測。`init` 時間 = 導覽開始到 `CC_READY` mark；切換時間 = `CC.state.set` 到下一個 rAF。headless 不可用才改用 claude-in-chrome；兩者都不行時該項標「未驗收」，不得算完成。
- [x] `make_fixture.py`：至少 3 專案、平行 session、跨午夜、前景與背景 subagent、workflow 目錄、advisor、續接（複製歷史）檔、`turn_duration`、`cost-state`、compaction、含 `<img onerror=alert(1)>` 的專案名、自訂的 skill／MCP／指令／分支名。
- [x] 連同本計畫檔 commit。

### Task 1: `--anonymize` 補齊

**Files:** Create `src/anonymize.rs`；Modify `src/main.rs`（移出 `anonymize_report`）, `scripts/regen-demo.sh.example`, `README.md`；Test `tests/anonymize_regression.py`

**Produces:** 一份代號表套用到整份 report：`project-NN`、`branch-NN`、`session-NN`、`skill-NN`、`mcp-NN`、`command-NN`。

- [x] 規則：使用者 `--merge` 給的 label 保留；`main`／`master`／`develop`／`HEAD` 保留；Claude Code 內建的工具、指令、bundled skill 名稱保留（常數清單）；其他專案、分支、session id、skill、plugin、MCP server 與其工具名、trigger、cwd 全部換代號；title、file、git authors 沿用現行清除。同一名稱在所有位置換成同一代號（含 `daily.by_project`／`union_by_project`、`runs`、`session_days` 的 key、CSV）。
- [x] 測試：fixture 的任何自訂字串與路徑不出現在 JSON、三個 CSV、HTML（之後的 Task 加欄位時此測試必須涵蓋新欄位）。
- [x] regen 範例腳本在產生後檢查輸出，找到家目錄字串就失敗。Commit `fix(privacy): anonymise projects, branches and custom names`。

### Task 2: 平行解析

**Files:** Create `src/scan.rs`, `tests/scan_regression.py`；Modify `src/main.rs`

**Produces:** `pub fn scan(dir: &Path, threads: usize) -> Vec<(PathBuf, SessionMeta, Vec<Event>)>`，依路徑排序。

- [x] 測試：`CC_STATS_THREADS=1` 與 `=8` 的輸出相同（去掉 `generated_at`）。
- [x] 實作：收集並排序路徑，`std::thread::scope` + atomic index 分派，結果放回原位。
- [x] 量測：wall time ≤ 基準 40%（8 核以上）；未達到就用 `sample <pid>` 找瓶頸處理後再量，仍未達到則記錄原因。
- [x] 與 golden 相同。Commit。

### Task 3: 拆分模板（行為不變）

**Files:** Create `build.rs`, `ui/**`, `tests/ui_harness.cjs`；Delete `templates/report.html`；Modify `src/main.rs`, `tests/{report_dates,runs_view,burn_view}.cjs`, `tests/runs_regression.py`（讀模板路徑處）, `README.md`, `scripts/regen-demo.sh.example`

- [x] 原樣搬移；Chart.js 暫時照舊。`build.rs` 對 `ui/` 設 `rerun-if-changed`，任何串入的 JS 含 `</script` 或 `<!--` 就建置失敗。
- [x] Node 測試改用 harness，斷言不變。`cargo package --list` 要包含 `ui/`。
- [x] 瀏覽器開 fixture 報表：與改動前一致、console 無錯誤。Commit。

### Task 4: 精簡並壓縮 HTML 資料

**Files:** Create `src/payload.rs`, `ui/js/core/payload.js`, `tests/payload.cjs`, `tests/payload_regression.py`；Modify `Cargo.toml`, `src/main.rs`, `tests/runs_regression.py`

**Produces:** `payload::encode(&Report) -> Result<String>`；`CC.payload.inflate(b64) -> Promise<obj>`；`CC.payload.decode(obj) -> data`。

- [x] 測試：fixture 的 HTML 解壓 decode 後，除 `sessions` 外與 `data.json` 深度相等；引號、`</script>`、中文往返不變。
- [x] `runs_regression.py` 解析 `const DATA = ` 的防注入測試改成解壓後驗證同樣的斷言。
- [x] 移除對 `DATA.sessions` 的依賴；`init` 改 async。
- [x] `tests/anonymize_regression.py` 改成解壓 HTML 後掃描，斷言不變。
- [x] 量測 `report.html` ≤ 8 MB（預期約 2–5 MB）。Commit。

### Task 5: 新增資料欄位

**Files:** Modify `src/main.rs`, `src/git_outcomes.rs`, `src/payload.rs`, `src/anonymize.rs`；Test `tests/fields_regression.py`

- [x] 實作 `scan_from`、`by_hour_tokens`、`by_plugin_usage`、`activity`、`landed_daily`。
- [x] 測試（數值寫死於 fixture）：同時段 session 的 `activity` 合併；跨午夜切兩天；`by_hour_tokens` 總和等於當天 token；plugin 可按天加總；PR merge 出現在對應日期；`--no-git` 為 `[]`；匿名化測試涵蓋新欄位。Commit。

### Task 6: 複製的事件去重

**Files:** Modify `src/main.rs`（`deduplicate_usage`，新增 `deduplicate_events`）；Test：單元測試、`tests/usage_regression.py`

**背景：** 續接／分叉會把歷史複製到新檔，複製事件的時間戳完全相同、`sessionId` 被改成新檔名，檔名是隨機 UUID，所以不能用「時間最早」或路徑順序決定誰是原始檔。

- [x] 先查真實的重複檔案對（只看結構）：有沒有可辨認來源的欄位；沒有的話比較「檔案建立時間最早」與「被複製段之後自有事件的起點」兩種規則哪個穩定。結論寫進基準檔。最後的平手才用路徑。
- [x] 同一 `uuid` 只算一次，歸屬原始檔；花費去重改用同一個歸屬順序。沒有 `uuid` 的事件照舊。`build_runs` 仍吃完整事件。
- [x] 時間間隔用去重前的事件序列計算後再歸屬，續接處不遺失。
- [x] 沒有任何自有事件的檔案不算一個 session。原始檔的標題保留。
- [x] sub-agent 檔案（含 workflow 目錄）套用同一套去重。
- [x] 測試：歷史出現兩次只算一份；**續接檔排序在原始檔之前**時歸屬仍正確；完全複製的檔案不增加 session 數；續接檔多一筆新事件算一個 session 且只含新事件；複製的 sub-agent 檔時數與尖峰平行度不變；花費與 token 總額不變。
- [x] 量測（`--all`）：active、事件數、工具次數、session 數、sub-agent 時數。Commit。

### Task 7: agent 時間以 `turn_duration` 為準

**Files:** Modify `src/main.rs`（`parse_event`, `build_runs`）；Test：單元測試、`tests/runs_regression.py`

**背景：** `{"type":"system","subtype":"turn_duration","durationMs":…}` 約覆蓋九成的主 session 提問，sub-agent 檔沒有。現行間隔法把長 run 截短、把喚醒之間的閒置算成工作。

- [x] 查證 `durationMs` 含不含等人時間（`AskUserQuestion`／`ExitPlanMode`、授權等待）。找不到等待超過 5 分鐘的樣本時，預設「扣掉 `tool_use`→`tool_result` 的等人時間」。
- [x] 有紀錄的輪次：區間 = `[timestamp - durationMs, timestamp]`，起點不得早於該 run 第一個事件；沒有紀錄的沿用間隔法；多輪取聯集。`durationMs` 為負、超過 24 小時或缺欄位時退回間隔法。
- [x] 測試涵蓋上述每一條；紀錄 40 分鐘而中間 30 分鐘無訊息 → 40 分鐘；兩輪間閒置 1 小時不計。
- [x] `runs[].dur_source`。sub-agent 時間仍是推估，README 寫明。
- [x] 量測：總 run 時數、單輪／多輪、recorded 佔比。Commit。

### Task 8: sub-agent 只扣主 agent 真正在等的時間，產生 `agent_activity`

**Files:** Modify `src/main.rs`（`Event` 加 tool_use／tool_result id，`working_threads`, `weekly_totals`, `heatmap` 輸入）

**Produces:** `fn parent_wait_intervals(events) -> Vec<(i64,i64)>`（`Agent`／`Task`／`Workflow` 的 `tool_use` 到同 id `tool_result`）；`agent_activity`。

- [x] 測試：前景 agent 期間主 agent 不重複計；背景 agent（`async_launched`，結果立刻回來）期間兩者相加；兩個 sub-agent 同時；workflow 目錄；沒有 `tool_result` 時只扣到 run 結束。現有「等待中的主 agent 算一次」測試保留意義。
- [x] 主 agent 區間來自 Task 7。
- [x] 量測：agent 總時數、平均／尖峰平行度、sub-agent 佔比。Commit。

### Task 9: PR／merge 歸屬看分支 commit 作者

**Files:** Modify `src/git_outcomes.rs`；Test：單元測試、`tests/outcomes_regression.py`

- [x] merge commit 看 `p1..p2` 內非 merge commit 的作者，任一是自己就算；squash 看其 author。
- [x] 只靠標題 `(#N)` 認定的單親 PR 照算並計數 `prs_by_subject_only`。rebase 合併且無編號者寫進 README 限制。
- [x] git 呼叫仍走 `git()` 包裝，安全性測試要過。測試：別人合併我的分支算、我合併別人的不算、混合作者算一次、squash、cherry-pick 去重。
- [x] 量測：PR／其他 merge 總數與週值；掃描時間增加 ≤ 3 秒。Commit。

### Task 10: 回覆數

**Files:** Modify `src/main.rs`（`Summary`, `ProjectStat`, `SessionStat`, `SessionDay`, `daily`, `write_csv`）

- [x] `messages` 不動（transcript 事件數）；新增 `replies`。CSV 在最後加欄。
- [x] 測試：一則回覆 2 行串流 → `messages` 2、`replies` 1；跨檔複製只算 1；各日加總等於總數。畫面改標「Events」，主顯示「Replies」（Task 20、23、25）。Commit。

### Task 11: 分支用「專案＋分支」，skill 花費按天

**Files:** Modify `src/main.rs`（`BranchStat`, `by_branch`, `SessionDay`）, `src/anonymize.rs`

- [x] `by_branch[].project`，鍵為（專案, 分支）；`session_days[].by_skill_usage`（原 `by_skill` 不變）。
- [x] 測試：兩專案的 `main` 是兩列；區間 skill 花費加總正確；merge 規則併專案時同名分支合併；匿名化不外洩。量測列數。Commit。

### Task 12: 未歸屬花費

**Files:** Create `src/reconcile.rs`；Modify `src/main.rs`；Test `tests/reconcile_regression.py`

**背景：** `cost-state` 紀錄有 Claude Code 自己算的 `totalCostUSD`、`modelUsage`、web search 次數；compaction 摘要等呼叫不會寫成 assistant usage。

- [x] 先查紀錄結構與語意（是否累積、同檔多筆取哪一筆、是否含 sub-agent）。查不清楚就在基準檔寫明並停用本項（值為 0、畫面不顯示），繼續後面的 Task。
- [x] 只對沒有與其他檔共用事件的 session：`unattributed = max(0, recorded - 我們算的)`，記在該 session 最後一天。分叉／續接的 session 不算。`cost_usd` 意義不變，未歸屬另列。
- [x] 測試：少算時出現差額、多算時為 0、分叉 session 略過、沒有紀錄時為 0。
- [x] 畫面列名「Unattributed (recorded by Claude Code, not in transcripts)」；視窗推估不納入，註記「下限」。量測全體比例。Commit。

### Task 13: 未計價模型

**Files:** Modify `src/main.rs`；Test `tests/usage_regression.py`

- [x] `summary.unpriced`；測試：未知模型列出且 tokens 正確，0 token 的 `<synthetic>` 不列。橫幅在 Task 20。Commit。

### Task 14: 撞牆預測、`--quota-only`、quota 收尾

**Files:** Modify `src/quota.rs`, `src/main.rs`, `README.md`；Create `scripts/backtest_forecast.py`；Test `tests/quota_regression.py`

**Produces:** `quota::forecast(report, now) -> Option<Forecast{level, reset, eta, low, high, method}>` → `quota.forecast`。唯一的預測實作，網頁只顯示。只在網頁呈現，不送系統通知。CLI `--quota-only`：只讀額度來源、更新存檔、印一行，不掃 transcripts、不寫報表。

- [x] `weeks`：過去最多 6 個完整週「同一時點之後的增量」（`norm` 除以目前倍率），中位數為預測、25／75 百分位為區間；完整週 < 2 退回 `pace`。
- [x] 回測：過去每週第 1–6 天整點比兩法。可評估的週少於 4 個、或沒有任何一週到 100% 時，預設 `pace` 並在基準檔寫「未回測」；否則取中位誤差較小者。
- [x] 視窗推估納入相鄰非 gapped 樣本之間所有小時的花費（畫面端在 Task 17）。
- [x] 存檔去重鍵納入 `pct`；notes 裡的路徑改成相對家目錄；來源檔不存在不印 stderr 警告；Syrtis 多帳號只取樣本最多的一個；Fable 樣本有缺口時的週部分下降畫中性標記。各一個測試。
- [x] 量測 `--quota-only` ≤ 2 秒。Commit。

### Task 15: 定時產生

**Files:** Create `src/schedule.rs`, `tests/schedule_regression.py`；Modify `src/main.rs`, `README.md`

**Produces:** `cc-stats schedule install [--every-hours N=1] [--report-daily HH:MM] -- <report 參數>`、`schedule uninstall`、`schedule status`。

- [x] 兩個 LaunchAgent：每 N 小時 `--quota-only`；每天產生報表。plist 保存使用者給的 report 參數（`--dir`、`--merge`、`--tz`、`--gap`、`--days`、`--git-author`、`--out` 等），用執行檔與輸出的絕對路徑，XML 跳脫。
- [x] 重複 install 覆蓋不重複；uninstall 只移除自己的兩個 label。
- [x] `CC_STATS_LAUNCHCTL` 可換假指令、平台可注入（讓 Linux CI 也能測 plist）；非 macOS 印 cron 行、不寫檔。
- [x] README 說明安裝／移除，以及 macOS 隱私保護可能讓排程讀不到 Documents／Desktop 下的 repo（畫面的 git 覆蓋率會下降）。本機不得安裝。Commit。

### Task 16: 夏令時間

**Files:** Modify `src/main.rs`, `src/git_outcomes.rs`（`tz()` 使用處）

- [x] `--tz local` 時每個時間戳用它當時的 offset（`chrono::Local`），固定 offset 參數行為不變。`summary.tz_offset` 保留（目前 offset），新增各日期的 offset 供畫面換算。
- [x] 測試（子行程設 `TZ=America/New_York`）：夏令切換前後的事件落在正確的小時與日期；`TZ=Asia/Taipei` 與 golden 相同。Commit。

### Task 17: 選取與聚合純函式

**Files:** Create `ui/js/core/filters.js`, `ui/js/select/*.js`, `tests/select_*.cjs`

**Produces:**
```js
CC.filters.make(data, state) -> F   // {from,to,preset,projects,mergeRules,omitRules,compare}；previous() 回傳等長前期，超出 scan_from 時為 null
CC.select.time.series(data, F, {bucket, metric:'cost'|'tokens'|'union'|'sum'|'agentMain'|'agentSub'|'parallel'|'merges'}) -> [{t, v|null}]
CC.select.time.totals(data, F) -> {cost, unattributed, tokens:{input,output,...}, cacheHit, unionSec, sumSec, parallel, avgPerDaySec, merges, messages, replies, sessions}
CC.select.time.delta(cur, prev) -> pct|null
CC.select.breakdown.rank(data, F, dim, metric) -> [{key, value, share, prev, spark}]
CC.select.breakdown.detail(data, F, dim, keys /*1–4*/) -> {trends, byHour, byModel, sessions}
CC.select.rhythm.grid(data, F, metric) -> {cells[7][24], byHour[24], byWeekday[7]}   // 每次出現的平均
CC.select.rhythm.calendar(data, F, metric) -> [{date, v}]
CC.select.export.filtered(data, F) -> 與現行匯出相同結構
CC.select.burn.* / CC.select.runs.*   // 現有函式搬入；weekEta 移除
```

- [x] 視窗推估（`CC.select.burn`）納入相鄰非 gapped 樣本之間所有小時的花費；不完整的週要標示、日期帶年份。各一個測試。
- [x] `unionSec` 只由篩選後專案的 `activity` 聯集；`parallel = sumSec / unionSec`（0 時 `null`）；`avgPerDaySec = unionSec / 日曆天數`。
- [x] 測試：只選一專案時平行度 ≥ 1；重疊的兩專案 union 等於一份、Avg/day ≤ 24h；合併規則不重複計；某星期出現 2 次共 6 小時 → 平均 3；今天未過完時前期比到同一時刻；前期超出 `scan_from` → `null`；share 加總 100%；沒有樣本是 `null`；匯出結構與改動前相同。
- [x] 量測：單一專案的平行度、全選的 Avg/day 改前改後。Commit。

### Task 18: 內嵌套件

**Files:** Create `ui/vendor/*`, `ui/js/charts/theme.js`, `ui/js/components/chart.js`, `ui/styles/tokens.css`, `THIRD_PARTY_NOTICES.md`；Modify `build.rs`, `.github/workflows/release.yml`, `README.md`

**Produces:** `CC.ui.Chart({option, height, onEvent})`（重用 instance、ResizeObserver、隱藏時延後繪製、卸載 dispose）；`CC.charts.color(metric)`。

- [x] `npm view <pkg> version` → `npm pack <pkg>@<v>` 到 repo 外的新空目錄，只取 min／UMD 檔與 LICENSE／NOTICE，不執行套件內任何程式。ECharts 取 `dist/echarts.min.js`；htm 先列出內容找 Preact standalone UMD 與全域名稱，沒有就分別取 `preact`、`preact/hooks`、`htm`。版本與 sha256 寫 `VERSION`。
- [x] 授權：`THIRD_PARTY_NOTICES.md`（含 ECharts 帶的 zrender）；`build.rs` 在 HTML 寫授權註解；release tarball 附上。授權類型以套件內的檔案為準。
- [x] 用 Context7 查多 grid 共用軸、`axisPointer.link`、`dataZoom`、熱圖、calendar、事件、tooltip 跳脫後再寫。
- [x] 測試：`ui/vendor` 的檔案可在 harness 載入。（「產物內沒有外部資源」的測試在 Task 26。）Commit。

### Task 19: 外殼與全域篩選

**Files:** `ui/index.html`, `ui/styles/{layout,components}.css`, `ui/js/core/state.js`, `ui/js/views/settings.js`, `ui/js/app.js`；Test `tests/state.cjs`

**Produces:** `CC.app.register(name, View)`（只掛載目前分頁）；`CC.state.{get,set,subscribe}`。

- [x] URL hash 與儲存的是 preset 名稱（`this_week`…），載入時重新計算日期；只有自訂區間才存日期。hash 不放專案名。
- [x] 測試：往返；超出資料範圍夾回；隔週重開 `this_week` 是新的一週；舊 merge／omit 規則可讀；壞掉或不可用的 localStorage 不壞頁面。
- [x] sticky 列、6 分頁、專案下拉、⚙ 抽屜、空狀態、頁首資料資訊與過期標示、鍵盤 1–6／Esc。舊畫面暫掛在分頁下，之後逐一替換。Commit。

### Task 20: 總覽頁
- [x] §2.1：5 張 KPI（值、前期變化、走勢線）、週曲線、`quota.forecast`、「現在」欄、小字列指標、變化最大項目、未計價橫幅、未歸屬花費。
- [x] 沒有額度資料時改畫本週累積花費 vs 前幾週。兩種情況都做瀏覽器檢查。Commit。

### Task 21: 時間軸頁
- [x] §2.2：軌道（含 `agent_activity` 堆疊）、前期虛線疊圖、自動粒度（≤3 天 1h、≤14 天 3h、≤180 天 1d、更長 1w，縮放後重算）、重置標記（固定＝紅實線、額外＝青虛線、Fable＝橘點線）、加倍期間底色、「那一天」側欄、套用為全域篩選、額度軌道標「account-wide」。
- [x] 瀏覽器檢查：十字線貫穿、同一 x 同一時刻、縮放拖動、關閉軌道後重排。Commit。

### Task 22: 作息頁
- [x] §2.3；格子 tooltip 顯示平均與樣本週數；日曆點擊設定日期。Commit。

### Task 23: 組成頁
- [x] §2.4：九維度、四指標、排行、2–4 項並排趨勢、明細、收合表格（欄位開關、排序、欄寬、展開明細、avg basis）。每個維度在瀏覽器至少點一次。Commit。

### Task 24: 執行與成果頁
- [x] §2.5；圖改 ECharts；`tests/runs_view.cjs` 改斷言 option 資料並保留原意義；顯示 `dur_source` 與 `prs_by_subject_only` 註記。Commit。

### Task 25: Sessions 頁
- [x] 搜尋、欄位、排序、分頁、由他頁帶入條件。Commit。

### Task 26: 清理與功能核對
- [x] 刪除 Chart.js 與舊畫面程式、`weekEta` 測試。
- [x] 測試：產物沒有任何外部 `<script src>`、`<link href=http`、`https://cdn`。
- [x] §5 逐項在瀏覽器確認，結果表寫進基準檔；缺的補上。Commit。

### Task 27: 效能與畫面驗收、文件
- [x] 快照資料量測掃描時間、HTML 大小、`init`、日期切換、切分頁。
- [x] `browser_check.mjs` 在 1440px 與 900px 逐頁截圖：無重疊、裁切、水平捲軸、console 錯誤；惡意專案名顯示為文字。
- [x] README：分頁、指標定義（注意力時間 vs agent 時間）、離線、瀏覽器最低版本（Context7 查 `DecompressionStream`）、第三方授權。Commit。

### Task 28: 獨立審查
- [x] 派全新的 reviewer（最強模型、唯讀）審 `main..HEAD`，附本計畫與 §8。Critical／Important 一次修完，各有先失敗的測試；Minor 列在最後回報。

## 10. 完成條件（全部要有實際指令輸出或截圖為證）

1. `make test`、`cargo fmt --all -- --check` 通過；`tests/` 下每個測試檔都被 `make test` 執行。
2. 掃描 wall time ≤ 基準 40%（未達到須附瓶頸分析）。
3. `report.html` ≤ 8 MB，且沒有任何外部資源載入。
4. 快照資料下 `init` ≤ 2 秒、切換日期 ≤ 300 ms（量不到標「未驗收」，不算完成）。
5. §5 全部打勾。
6. 6 分頁在 1440px、900px 下 console 無錯誤、無版面破裂。
7. 與 golden（`--no-git`）比對：差異只出現在 §4 表列欄位與新增欄位，且基準檔有前後數字與原因。
8. Task 1、6–11、16 都有修正前後量測；`turn_duration`、複製事件歸屬、`cost-state` 三項查證有結論。
9. Task 28 完成，Critical／Important 為 0。
10. 本機沒有安裝任何 LaunchAgent。
11. 已 commit 的檔案不含金額、專案名、分支名、個人路徑。
12. `git status` 乾淨，停在 `feat/ui-redesign`。

## 11. 無人值守規則

- 不 `git push`、不開 PR、不 merge 到 `main`。
- 不重新產生或修改 `docs/index.html`、`docs/screenshots/`。
- 不刪改 `~/.claude/projects` 與 `quota-history.jsonl`；快照只讀，跑完保留並在回報中寫出路徑讓使用者自己刪。
- 本機伺服器只綁 `127.0.0.1`；結束時關分頁、停掉自己啟動的程序。
- 遇到沒寫的選擇：自己決定，記在「決策紀錄」，不要停下來問。
- 某一步試 3 次仍失敗：記下原因，繼續不相依的 Task，最後回報。不得為了通過而放寬測試或完成條件。
- 完成時回報：完成條件逐條結果、決策紀錄、未完成與未驗收項目、暫緩的 Minor。

## 決策紀錄

- D1（Task 1）：價格表認不得的模型 id 換代號 `model-NN`，因為代理或雲端部署 id 可能帶公司名或帳號。
- D4（Task 5）：`by_plugin_usage.tokens` 是四類 token 的總和（單一數字）；`by_hour_tokens`、`by_plugin_usage` 只放在 `session_days`。
- D5（Task 5）：一個 repo 對到多個專案時，落地記到工作目錄最短的那個專案，避免重複計。
- D6（Task 6）：原始檔只從內容判斷（sub-agent 目錄對得上 `sessionId` → 被完全包含的檔案 → 獨有事件起點最早 → 路徑），不用建檔時間。
- D7（Task 6）：既有測試 `test_advisor_iteration_is_counted_once_across_duplicate_records` 的事件數期望 6 → 3，因為本 Task 要求複製事件只算一次；花費斷言不變。
- D8（Task 8）：主 agent 扣掉的是「等子 agent 的區間 ∩ 同 session 子 agent 實際有工作的區間」，子 agent 紀錄缺漏時不會讓時間消失。既有測試與 fixture 原本沒表達「等待」，已補上呼叫列，期望值不變。
- D9（Task 8）：`agent_activity.intervals` 只在單一執行緒內合併、跨執行緒不合併，長度加總才等於 agent 時數。
- D10（Task 14）：`forecast` 多一個 `at_reset`；`low`／`high` 是到重置時讀數的 25／75 百分位。
- D11（Task 14）：既有測試 `test_missing_sources_still_builds` 原本要求印 stderr 警告，依本 Task「來源檔不存在不印警告」改為不印，報表內的 notes 保留。
- D12（Task 15）：每日報表的 LaunchAgent 只在給了 `--report-daily` 時安裝（額度讀取那個一定裝）；重新 install 沒給就移除舊的。用 `launchctl load/unload`，不需要查 uid。
- D13（Task 16）：`summary.tz_offsets` 是 `[[起始 unix 秒, offset 秒]]` 的變化點清單（比「各日期」精確且短）。夏令結束時重複的那一小時，`activity` 的牆上分鐘會重疊並合併（一年一次，最多少 1 小時顯示）。順便修 `--tz -05:00` 被 clap 當旗標的既有問題。
- D14（Task 17）：`CC.select.runs` 在移除舊畫面前一併完成。
- D15（Task 19）：不把舊畫面掛在新外殼下（要另寫用完即丟的膠水層），直接移除；`report_dates`／`runs_view`／`burn_view` 三個舊測試的斷言移植到 `select_export`／`select_runs`／`select_burn`。Task 19–25 合成一個 commit，中間狀態無法單獨建置。
- D16（Task 18）：`htm` 自帶 standalone，依同意條件沒有下載 `preact`。Preact 與 zrender 的授權全文不在已下載的兩個套件裡，`THIRD_PARTY_NOTICES.md` 只列名稱、類型與上游連結；**發版前需補全文**。
- D17（Task 22）：作息頁多一個 Output tokens 指標，對應舊版「by hour of day」的三種指標。
- D18（Task 28）：審查的 M1–M4 依使用者實際影響升級並修掉；M5–M13 暫緩。模型名稱的 `compared` 欄只用於算變化，表格的 Previous 仍顯示可比較區段的值。
- D3（Task 1）：`--merge` 只有 `PATTERN=LABEL` 明寫的 label 保留；裸 pattern 是真實路徑的一部分，照樣換代號。
- D2（Task 1）：不在內建清單的非 MCP 工具名換成 `tool-NN`；清單採白名單，新的內建工具會暫時顯示代號。
