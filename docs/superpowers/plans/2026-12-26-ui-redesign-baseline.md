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
