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
