# UI 重構 — 基準檔

只記計數、比例、百分比差、耗時、大小。金額、專案名、分支名、個人路徑不進 repo。

## 量測條件

- 快照：`~/.cache/cc-stats-ui-redesign/projects`（2026-12-26 `cp -cRp`，16,617 個檔案，12 GB，只讀）
- 固定參數：`--dir <快照> --from 2026-01-01 --to 2026-12-25 --no-quota`，`--tz` 用預設 local（+08:00）
- 機器：12 核，macOS
- 實際資料範圍：2026-05-07 至 2026-12-25（233 天），6,660 個 session

## golden（產生後不得重建，已設唯讀）

| 版本 | 位置（快照旁） | sha256 |
|---|---|---|
| `--no-git`（欄位比對用） | `golden-nogit/data.json` | `8e1b7f753021b75a64812ba50fb247c4487997c2078f84d159f7e30dbc542dc2` |
| 含 git | `golden-git/data.json` | `687a0be6be6a89aec73a334c39676291debfed0351a4369d4b8856ef7f07ec32` |

同一份輸入跑兩次，`data.json` 只有 `summary.generated_at` 不同。

## 改動前效能

| 項目 | 值 |
|---|---|
| 掃描 wall time（`--no-git`，第 2 次） | 29.72 s（目標 ≤ 11.9 s） |
| 掃描 wall time（含 git） | 32.70 s |
| `report.html` | 28,445,422 bytes |
| 內嵌資料 | 28,314,126 bytes |
| `data.json` | 52,424,304 bytes |
| `init`（headless Chrome，1440px） | 600–643 ms（舊版一次畫完；外部載入 Chart.js CDN） |
| 總覽頁高度 | 1440px：17,711 px；900px：26,364 px |

## 各 Task 的量測與查證

（執行時填寫）

### Task 1：匿名化（快照，`scripts/measure_anonymize.py`）

| 仍出現在匿名輸出的值 | 改前 | 改後 |
|---|---|---|
| 專案（共 141） | 141 | 0 |
| 分支（共 466） | 466 | 0 |
| session id（共 6,621） | 6,621 | 0 |
| 帶 plugin 前綴的 skill（共 50） | 50 | 0 |
| MCP 工具名（共 230） | 230 | 0 |
| `data.json` 裡的家目錄字串 | 41,855 | 0 |

原因：舊版只清 `session.file`、`project.cwd`、標題和 `by_branch`，專案名本身就是完整路徑。

### Task 2：平行解析

| 項目 | 改前 | 改後 |
|---|---|---|
| 掃描 wall time（`--no-git`，4 次） | 29.72 s | 9.81–10.56 s（基準的 33–36%，目標 ≤ 40%） |
| 與 golden 的差異（JSON、三個 CSV） | — | 無 |

只做平行解析時是 10.5–12.7 s，壓在門檻上。`sample` 顯示序列階段的熱點是逐事件的時間格式化和無緩衝的 CSV 寫入，一併改掉。

### Task 4：精簡並壓縮 HTML 資料

| 項目 | 改前 | 改後 |
|---|---|---|
| `report.html` | 28,445,422 bytes | 2,276,302 bytes（8%） |
| `init`（headless Chrome，1440px，3 次） | 600–643 ms | 393–450 ms |
| `data.json` 對 golden | — | 無差異 |

時間（load average 約 8.5，有雜訊）：`--no-git` 9.7–11.4 s；含 git 12.8–14.5 s（基準 32.7 s 的 39–44%）。壓縮與 HTML 編碼只占 0.2–0.5 s，其餘是 git 約 3 s。Task 9 要把多 repo 的 git 讀取平行化。

### Task 6：複製事件去重

**查證（快照，6,926 個 jsonl、153.9 萬個帶 `uuid` 的事件）**

- 跨檔共用的 `uuid` 60,113 個（3.9%），共 108 個檔案對；時間戳全部相同。
- 沒有任何來源欄位（`forkedFrom` 等都不存在）。
- 主 session 81 對：`sessionId` 全被改成新檔名。sub-agent 27 對：保留原 `sessionId`，且多數可由所在目錄認出原始檔。
- 「建檔時間最早」與內容規則只有 70 對中 57 對一致，且備份複製不保證保留建檔時間 → 採內容規則（決策 D6）。

**影響（`scripts/measure_totals.py`，`--no-git`）**

| 指標 | 變化 |
|---|---|
| session 數 | 6,660 → 6,622（31 個純複製檔不再算） |
| 事件數 | −4.14% |
| 工具次數 | −5.23% |
| 時數（加總） | −4.70% |
| 時數（union） | −0.01% |
| sub-agent 時數 | −0.45% |
| 花費、tokens、run 數 | 不變 |
| 每日／每模型／每小時花費 | 逐項相同；141 個專案中 2 個之間移動歸屬 |

原因：續接／分叉把歷史複製到新檔，舊版每一份都算事件和時間（花費原本就有去重）。

### Task 7：agent 時間以 `turn_duration` 為準

**查證**

- 主 session 有 28,222 筆紀錄，1 筆不合理（退回間隔法）。
- `durationMs` 含等人時間：56 個含超過 5 分鐘 `AskUserQuestion`／`ExitPlanMode` 等待的輪次，全部 `durationMs ≥ 等待時間` → 扣掉這兩種等待。授權按鈕的等待和工具執行分不出來，照算。
- 紀錄起點早於該 run 提問的部分（工作中途排入新提問）歸前一個 run，依規定夾住起點。

**影響（`--no-git`）**

| 指標 | 變化 |
|---|---|
| run 總時數 | −21.3% |
| 單一輪次的 run（20,507） | −11.1% |
| 多輪次的 run（2,082） | −43.0% |
| agent 時數 | −18.3% |
| 平均平行度 | −8.8% |
| 尖峰平行度 | 34 → 33 |
| 沒有任何紀錄的 run | 3,253 個逐一比對，零差異 |
| `dur_source` | recorded 86.8%、gaps 12.7%、mixed 0.5%（依時數 87.9／10.0／2.1） |
| sub-agent 時數、花費、tokens、注意力時間 | 不變 |

原因：舊版把「agent 停下等背景工作、被喚醒」之間的閒置（15 分鐘內；Bash 後 2 小時內）算成工作。抽查降幅最大的 run，全是一連串喚醒之間的靜默。

### Task 8：只扣主 agent 真正在等的時間

| 指標（`--no-git`） | 變化 |
|---|---|
| agent 時數 | +5.42% |
| 平均平行度 | +5.42% |
| 尖峰平行度 | 33 → 33 |
| run 時數、sub-agent 時數、花費 | 不變 |

原因：舊版只要同 session 的子 agent 在跑就扣掉主 agent 的時間，背景子 agent 期間主 agent 其實也在工作。現在只扣「`Agent`／`Task`／`Workflow` 呼叫到結果之間、且子 agent 有紀錄」的部分。

### Task 9：PR／merge 歸屬看分支 commit 作者

| 指標（含 git，33 個 repo） | 改前 | 改後 |
|---|---|---|
| merged PR | 593 | 584（−1.52%） |
| 其他 merge | 648 | 647（−0.15%） |
| 有變動的週（共 52） | — | PR 5 週、其他 merge 1 週，單週最多 −3 |
| commits | — | 不變 |
| `prs_by_subject_only` | — | 584 中 5 個 |
| 掃描 wall time（含 git） | 12.8–13.8 s | 9.9–11.2 s |

原因：舊版看 merge commit 的作者，我按下合併的別人分支也算自己的。時間縮短是因為多個 repo 改成平行讀取。

### Task 10：回覆數

新增 `replies`（模型回覆數，`<synthetic>` 不算）。`messages` 不變：1,758,414 個事件對 252,886 則回覆（6.95 行／則）。每日、session、專案、session-day 加總都等於總數。三個 CSV 在最後多一欄。

### Task 11：分支用「專案＋分支」，skill 花費按天

`by_branch` 列數 469 → 658（同名分支依專案拆開），花費總和不變。`session_days[].by_skill_usage` 為新增欄位。舊版畫面仍按分支名合併顯示，新的組成頁（Task 23）才用專案鍵。

### Task 12：未歸屬花費

**`cost-state` 查證**：1,912 個主 session 檔有紀錄（sub-agent 檔沒有）；`sessionId` 都等於檔名；同檔多筆時 `totalCostUSD` 遞增（1,902／1,912，10 個有下降）→ 取最大值；紀錄沒有時間戳；總額包含 sub-agent（有 sub-agent 的 session：只算主檔 0.55，加上 sub-agent 0.94）。

**結果**：701 個 session（共 6,622）有差額，合計為已歸屬花費的 4.0%。多算超過 5% 的 session 只有 4 個。不符條件（共用歷史、超出掃描區間）的不計。

### Task 14：撞牆預測與 quota 收尾

**回測**（`scripts/backtest_forecast.py`，真實存檔唯讀，每週第 1–6 天整點）

| 項目 | 值 |
|---|---|
| 可評估的週 | 6（6 週都到過 100%） |
| 比較點 | 36 |
| 到重置時讀數的中位誤差：`weeks`（過去週的增量） | 20.5 百分點 |
| 中位誤差：`pace`（最近 24 小時） | 39.0 百分點 |

→ 預設 `weeks`，完整週少於 2 個時退回 `pace`。誤差 20 百分點仍大，畫面要連同區間一起顯示。

`--quota-only` wall time：0.32 s（第 2 次 0.02 s），目標 ≤ 2 s。

### Task 16：夏令時間

`--tz local` 改成每個時間戳用當下的 offset。本機時區沒有夏令時間，快照上 `local`、`+08:00`、`TZ=Asia/Taipei` 三者輸出完全相同（零欄位差異）；行為差異由 `tests/tz_regression.py`（`TZ=America/New_York`）驗證。掃描時間 10.2–11.2 s，無變化。

### Task 17：選取與聚合純函式（`scripts/measure_select.cjs`）

| 項目 | 舊版公式 | 新版 |
|---|---|---|
| 全選的 Avg/day | 10.80 h（session 加總 ÷ 天數） | 5.07 h（union ÷ 天數） |
| 單一專案的平行度 | 120 個專案中 119 個小於 1（分母用了全部專案的 union） | 中位數 1.25，最小 1.00 |

### Task 26：功能核對（§5）

驗證方式：`scripts/ui_smoke.js` 在 headless Chrome 實際點擊。fixture（無額度）37 項、快照真實資料（含額度與 git）42 項，全部通過，console 錯誤 0、對話框 0、網路請求 0。

| §5 項目 | 在哪裡 | 結果 |
|---|---|---|
| 日期起訖、快速區間 10 種 | 篩選列 | ✓ |
| 顯示時區 3 種（標明分桶固定用 scan TZ） | ⚙ | ✓ |
| merge、omit 規則 | ⚙ | ✓ |
| 專案勾選／全選／全不選 | 篩選列 Projects | ✓ |
| 重置篩選、清除儲存狀態、匯出篩選後 JSON | ⚙ | ✓ |
| 平均基準切換與說明、欄位開關／排序／拖欄寬、欄位提示、專案展開明細 | 組成 → Full table | ✓ |
| Session 搜尋、筆數、欄位 | Sessions | ✓ |
| Cache hit、in／out tokens、Sessions 數、Avg/day | 總覽小字列 | ✓ |
| 頁首資料範圍、產生時間、gap、scan TZ | 頁首 | ✓ |
| by-hour 三種指標（active／output／cost） | 作息 | ✓ |
| Actual／Normal quota、週曲線與安全線、視窗推估與逐週表、帳號層級與偏低註記 | 總覽 | ✓ |
| 1h／3h／1d、縮放拖動、套用為篩選、重置標記 | 時間軸 | ✓ |
| Runs 分組、min runs、charts、min week、plain、subagents、outcome 指標、pin、散佈圖、趨勢小圖、熱圖、triggers 表、說明 | 執行與成果 | ✓ |

重置標記的三種樣式由 `CC.charts.RESETS` 定義；快照區間內實際看到固定與額外兩種，Fable 樣式只在含該事件的資料上出現。

### Task 27：最終量測

| 完成條件 | 基準 | 結果 |
|---|---|---|
| 掃描 wall time（`--no-git`，3 次） | 29.72 s（目標 ≤ 11.9） | 9.84／10.00／11.16 s |
| 掃描 wall time（含 git，3 次） | 32.70 s（目標 ≤ 13.1） | 10.14／10.22／11.51 s |
| `report.html` | 28.4 MB（目標 ≤ 8 MB） | 3.9 MB，無外部資源 |
| `init`（快照，6 頁 × 2 寬度） | 目標 ≤ 2 s | 113–345 ms |
| 切換日期區間 | 目標 ≤ 300 ms | 18–173 ms |
| 切換分頁 | — | 23–204 ms |
| 1440px／900px | — | 6 頁無 console 錯誤、無水平捲軸、卡片無溢出 |

量測時機器 load average 約 6–11。

**與 golden（`--no-git`）的最終比對**：總花費、總 token、每日／每模型／每小時／每星期花費完全相同；沒有移除任何頂層欄位。有差異的欄位都屬於 §4 表列（事件與時數去重、run 時長與平行度、分支改鍵、花費歸屬），比對按清單位置，重排序的清單整列會標記。

**未驗收**：`DecompressionStream` 的最低瀏覽器版本未查到文件佐證（只在本機 Chrome 驗證過）。

### Task 28：獨立審查

唯讀 reviewer 審 `main..HEAD`：Critical 0、Important 4、Minor 13。

| 修掉的項目 | 測試（先紅後綠） |
|---|---|
| I1 長條與折線軌道同一時刻不在同一 x | `ui_smoke`：每條軌道的像素位置 |
| I2 區間含今天時，非專案維度拿整天比 | `select_breakdown`：沒有時刻資料的維度，兩期都去掉未完的那天 |
| I3 同一 run 裡沒有紀錄的輪次被丟掉 | `run_tests::an_unrecorded_turn_before_a_recorded_one_is_still_counted` |
| I4 沒有額度來源時時間軸留空軌道 | `select_burn` 的 `sampled`，並以空 `HOME` 在瀏覽器確認 |
| M1 時間軸、Runs 沒有空狀態（升級） | `ui_smoke`：六頁的空狀態 |
| M2 早於所有資料的前期被拿來比（升級） | `select_time` |
| M3 `#now?r` 讓頁面停在 Loading（升級） | `state` |
| M4 舊版儲存讓 Cost 欄消失（升級） | `state` |

I3 修正後，快照的 run 時數與 agent 時數各 +0.04%，花費與事件數不變。未修的 Minor：M5–M13。
