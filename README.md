# cc-stats

[![CI](https://github.com/shdennlin/claude-code-stats/actions/workflows/ci.yml/badge.svg)](https://github.com/shdennlin/claude-code-stats/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/live-demo-7c9eff)](https://shdennlin.github.io/claude-code-stats/)

Claude Code usage analytics — token / cost / active-time / skill-attribution / tool-use stats parsed from `~/.claude/projects/**/*.jsonl`.

Self-contained interactive HTML report. No server. Drop-in CLI: `cc-stats`.

## ⚡ Run it on YOUR own data (60 seconds, recommended)

The whole point is to see **your** numbers — the live demo below is just a preview. Recommended path:

```bash
# 1. Install (one of)
cargo install --git https://github.com/shdennlin/claude-code-stats     # if you have Rust
# OR download from https://github.com/shdennlin/claude-code-stats/releases

# 2. Run and open the report in your browser
cc-stats --open
```

That generates a single `out/report.html` from `~/.claude/projects/*.jsonl` and opens it. **The HTML is self-contained** (data embedded) — save it, share it, email it, no server needed.

In a clone of this repo, `make run` builds, generates and opens the report. `make open` opens the last one right away, without rescanning, and prints when it was generated.

## The report

`report.html` is one file that works offline: nothing is loaded from the network. It needs a browser with `DecompressionStream` (Chrome / Edge 80+, Firefox 113+, Safari 16.4+).

| Tab (key) | Answers |
|---|---|
| Overview (1) | Will the week hit its limit, and how does this period compare with the one before? |
| Timeline (2) | What happened when: cost, tokens, active hours, agent hours, parallelism, quota and merges on one shared time axis |
| Rhythm (3) | Which weekdays and hours do you work, and a calendar of every day |
| Breakdown (4) | Where money and time go, by project, model, skill, plugin, tool, MCP server, branch, content or stop reason |
| Runs & outcomes (5) | How long you let the agent run, and what landed in git |
| Sessions (6) | Find one session |

One filter bar (dates, comparison, projects) applies to every tab; ⚙ holds the display time zone, merge and omit rules and JSON export. The tab and date window are kept in the URL, without project names.

Two kinds of time are kept apart. **Active (attention) time** counts gaps up to `--gap` between messages, including your reading and typing. **Agent time** counts when agents were working, from Claude Code's turn records.

## 🌐 Live demo (preview without installing)

If you want to peek before installing: **[shdennlin.github.io/claude-code-stats](https://shdennlin.github.io/claude-code-stats/)** — anonymized dataset from my own usage. Just not your data. Quota figures are left out of anonymised reports, so the demo shows dollars only.

![Overview](docs/screenshots/01-overview.png)

<details>
<summary><b>More static views</b> — timeline, rhythm, breakdown, runs, sessions (click to expand)</summary>

> Reminder: these are just snapshots. The **[live demo](https://shdennlin.github.io/claude-code-stats/)** is interactive: date range and project filters, six tabs, drill-down, and a ⚙ drawer with display time zone and merge rules.

### Timeline — cost, tokens, active and agent hours, parallelism and merges on one time axis
![Timeline](docs/screenshots/02-timeline.png)

### Rhythm — weekday × hour heatmap and a calendar of active hours
![Rhythm](docs/screenshots/03-rhythm.png)

### Breakdown — rank projects, models, skills, tools, branches and more, with a detail panel
![Breakdown](docs/screenshots/04-breakdown.png)

### Runs & outcomes — how long you let the agent run, and what landed
![Runs](docs/screenshots/05-runs.png)

### Sessions — search and sort every session
![Sessions](docs/screenshots/06-sessions.png)

</details>

## Install (detailed options)

```bash
# Option A: cargo install (needs Rust)
cargo install --git https://github.com/shdennlin/claude-code-stats

# Option B: build from source
git clone https://github.com/shdennlin/claude-code-stats
cd claude-code-stats
cargo build --release
ln -sf "$(pwd)/target/release/cc-stats" ~/.local/bin/cc-stats

# Option C: pre-built binary
# Grab from https://github.com/shdennlin/claude-code-stats/releases
# (macOS arm64/x86_64, Linux x86_64/aarch64 — built by CI on tag push)
```

## Usage

```bash
cc-stats                                  # last 365 days, output to ./out/
cc-stats --all                            # full history
cc-stats --days 90                        # last 90 days
cc-stats --from 2026-05-01 --to 2026-05-26
cc-stats --project myproject -p frontend  # filter (repeatable substring match)
cc-stats --merge "myproject=Project-A"    # merge matching projects under one label
cc-stats --gap 30                         # active-time gap threshold (minutes; default 15)
cc-stats --run-exclude my-notes           # leave a slash command out of the Runs view (repeatable)
cc-stats --git-author me@example.com     # whose merges and commits count as yours (default: each repo's git user.email)
cc-stats --no-git                         # do not read git (no merged-PR / commit outcomes)
cc-stats --tz "+08:00"                    # force timezone for buckets (default: system local)
cc-stats --format html                    # html only (default: all = json+csv+html)
cc-stats --open                           # open report.html after generating
cc-stats --default-window-days 30         # HTML viewer's initial date window
```

### `--merge` (anonymize / group folders into one project)

`--merge "PATTERN=LABEL"` (repeatable, case-insensitive) collapses any project whose path contains `PATTERN` into a single project named `LABEL`. Without `=LABEL`, the pattern itself is used as the label.

`--anonymize` turns paths, project, branch and session names, titles, author emails and custom skill / command / plugin / MCP names into code names (`project-01`, `skill-02`, …). Names built into Claude Code, models on the price list and labels you spell out with `--merge PATTERN=LABEL` stay readable.

The HTML viewer also supports merge rules interactively (no rerun needed) — useful for anonymizing screenshots or grouping sub-paths on the fly.

### Move history after a rename

Merge rules only change the report. When a project directory was renamed, or two projects became one, `move` hands the sessions and memory themselves to the new path:

```bash
cc-stats move ~/work/temp-name ~/work/final-name           # preview: changes nothing
cc-stats move ~/work/temp-name ~/work/final-name --apply   # do it
cc-stats move --undo 20270102-181500                       # put it back
```

Several sources can go to one destination (the last path). Each path is exact: a subdirectory with its own history is a project of its own. The report writes this command for you: press *Move…* next to a merge rule in ⚙, or choose projects under *Move history*.

- A session moves together with its subagent and tool-result files, or not at all. Nothing is overwritten: when files of the same name differ, both stay where they are and are listed. Identical copies are kept once. Memory counts as one unit.
- Sessions that are running, or changed in the last 5 minutes, are skipped.
- Every file is first copied to `~/.local/share/cc-stats/moves/<id>`. These copies are never deleted for you.
- Moves that build on each other are undone last first; `--undo` refuses any other order.
- Transcript lines are not rewritten, and your code directory, `~/.claude.json` and the prompt history (`~/.claude/history.jsonl`) are not touched.
- How Claude Code stores history is internal to it and may change between versions.

### Keep it up to date

```bash
cc-stats schedule install --report-daily 07:00 -- --out ~/cc-stats-report
cc-stats schedule status
cc-stats schedule uninstall
```

On macOS this writes two LaunchAgents: one reads the quota sources every hour (`--every-hours N`), the other writes the report daily with the options after `--`. On other systems `install` prints the cron lines instead and writes nothing. macOS privacy protection can keep a scheduled job out of repositories under Documents or Desktop, which lowers the report's git coverage; messages land in `~/.local/share/cc-stats/schedule.log`.

## Output (`./out/`)

| File | Contents |
|---|---|
| `data.json` | Full structured report — `summary`, `projects`, `sessions`, `session_days`, `daily`, `by_model`, `by_skill`, `by_plugin`, `by_tool`, `by_mcp_server`, `by_content_type`, `by_stop_reason`, `by_branch`, `by_hour`, `by_weekday`, plus the Runs view: `runs`, `by_trigger`, `runs_weekly`, `runs_weekly_total`, `runs_git`. |
| `quota` in `data.json` | Quota burn: `series` (per window), `resets`, `promos`, `notes`. |
| `daily.csv` / `projects.csv` / `sessions.csv` | Flat CSVs for spreadsheet drilling. |
| `report.html` | Self-contained interactive viewer (data embedded). Open in any browser. Filters, charts, sortable tables, drilldown, localStorage-persisted state. |

## Burn rate

The Overview tab starts with the weekly curve: quota burned since each reset, this week against the past five, with
a safe-pace line and the forecast for this week. Below it are burn figures: the last 24 hours and 7 days against the
ones before, what 100% of a window is worth in API-equivalent dollars, and a table of past weeks. The Timeline tab
draws quota percent per hour for the 5-hour, weekly and Fable weekly windows with reset markers: a solid line for the
weekly reset, dashed or dotted ones for the others.

Quota percentages are read (never written) from two places:

| Source | Has |
|---|---|
| `~/.local/share/claude-rate-limits/history.jsonl` | 5h and weekly, written by a status line command of your own (rows of `ts, five_pct, five_reset, week_pct, week_reset`) |
| Syrtis `quota-pace-history-v3.json` (macOS, schema 4) | 5h, weekly and Fable weekly |

Each run appends new samples to `~/.local/share/cc-stats/quota-history.jsonl`, which is never rewritten, and every
figure comes from that file. Samples exist only while Claude Code or Syrtis is running, so run `cc-stats` every few
weeks to keep history that Syrtis may drop. Silences over 2 hours are left empty.

- **Resets** are detected, not configured: the scheduled weekly one, an extra full reset, and a Fable reset (which
  also removes Fable's share from the weekly total). A fall in percent is never counted as negative burn.
- **Normal quota** multiplies percentages during the 2026-12-22 to 2027-01-03 double-limit promotion by 2, so
  weeks can be compared.
- **Full week / 5h window ≈** divides the dollars by the percent they used. It only sees this machine.
- `--quota-only` reads the sources, updates the archive and prints one line, without scanning transcripts.
- `quota.forecast` says how the running week is likely to end (`level`, `at_reset`, `low`, `high`, `eta`, `method`). `pace` extends the last 24 hours; `weeks` adds what past full weeks added after the same point, and is used only if a backtest (`scripts/backtest_forecast.py`) shows it is closer.
- `--no-quota` reads and writes none of this; `--anonymize` does the same.

## What's measured

| Concept | How |
|---|---|
| **Unattributed** | Claude Code's own session total (`cost-state`) minus what the session's and its subagents' assistant lines add up to, when positive — calls such as compaction summaries write no line. Only for sessions that share no history with another file and lie wholly inside the scan window. Listed separately, never added to `cost_usd`, so costs are a lower bound. |
| **Active time (sum)** | Sum of gaps ≤ `--gap` minutes (default 15) between consecutive messages, per session. Parallel sessions double-counted. |
| **Active time (union)** | Wall-clock union of all sessions' gaps per day (parallel sessions deduped). The truer "you were really in front of the laptop" number. |
| **Parallelism** | `sum / union`. 1.0× = sequential; higher = you ran multiple Claude Code sessions in parallel. |
| **Total wall-clock** | First → last message per session, summed. Includes idle (sessions left open). |
| **Tokens** | input / output / cache_create (5m+1h) / cache_read from assistant `usage`. Repeated `message.id` + `requestId` snapshots merge by per-field maximum and are counted once across all transcript files. |
| **Cost (estimate)** | Pay-as-you-go API rates per model. Max-plan subscribers don't actually pay this — it's an equivalent-cost reference. |
| **Cache hit rate** | `cache_read / (cache_read + cache_create + input)`. |
| **Skills / plugins** | From `attributionSkill` / `attributionPlugin`. |
| **Tools** | Walks `assistant.content[].tool_use.name`. MCP tools also grouped by server (`mcp__<server>__*`). |
| **Content composition** | thinking / text / tool_use block ratio. |
| **Stop reason** | `end_turn` / `tool_use` / `stop_sequence` distribution. |
| **Run** | One human prompt until the next, answered by at least one assistant message. Main sessions only: subagent files and sidechain lines are part of their parent's run. A session resumed into a new file counts each prompt once. |
| **Run duration** | Claude Code's own `turn_duration` record where the turn has one (about nine in ten), less the time it waited for your answer to a question or plan. Turns without a record are estimated from gaps between events, each capped at `--gap`. Idle time between turns is not counted. `runs[].dur_source` says which was used (`recorded`, `gaps`, `mixed`). Sub-agent time has no record and is always estimated. |
| **Trigger** | What started the run, discovered from the transcript, never configured: the slash command you typed, else the first Skill the agent invoked, else `(plain prompt)`. Built-in local commands (`/compact`, `/model`, ...) are not runs; add more with `--run-exclude`. |
| **Interrupts** | `[Request interrupted by user]` markers inside a run, and whether the run ended on one. An observation of where you stepped in, not a score. |
| **runner / new** | `runner` = at least 5 runs and 30% of them over 10 minutes. `new` = first seen in the last 14 days of the data. |
| **Run parallelism** | Per week, agent hours / wall-clock hours with any agent working (and the peak number at once), from the run intervals of the main sessions. `*_all` fields count subagents too, as threads that are working: while a main session has a subagent working, its own waiting time is not counted, so one subagent running alone is 1, not 2, and two at once are 2. Also `subagent_hours` and `peak_subagents`. A segment belongs to the week it starts in. |
| **When agents work together** | `runs_heat`: 168 rows, one per weekday × local hour (`--tz`), over the whole window. Each row has the agent hours that started in that hour, and the average (time-weighted, while any agent in that cell was working) and peak number at once. Intervals are split at hour boundaries, so a run that crosses 10:00 counts in both hours. Its total equals the sum of the weekly `hours_all`. |
| **Landed (merges)** | What was accepted, read from local git history (no network). A *merged PR* is a first-parent commit on an integration branch whose subject names a PR (`(#123)`, `Merge pull request #123`). *Other merges* are merge commits without a PR number. Read from origin/HEAD's branch plus `main`, `master`, `develop`, `dev`, `development`, `trunk` where they exist, because many repos integrate on `develop` while origin/HEAD points at `main`. A merge whose source is one of those branches (a back-merge of `main` into `develop`, a release merge) is housekeeping and not counted, nor is `git pull` syncing the remote. Merges matter more than commits: a merge says the work was accepted. |
| **Commits** | Non-merge commits by you on any local or remote branch, each counted once however many clones or worktrees hold it. Kept for comparison. |
| **Whose landing** | A merge is yours when a commit of yours came in with it (`p1..p2`), whoever pressed merge; a squash commit when you authored it. A one-parent PR recognised only by its `(#123)` subject is counted and reported in `runs_git.prs_by_subject_only`. A rebase-merge with no number in the subject leaves no trace of the PR and is not counted as one. |
| **Per agent hour** | Landed (or PRs, or commits) divided by *tracked* agent hours: the working-thread hours of projects whose working directory is a git repo on this machine. Projects git cannot see (a deleted temp dir, another machine's backup) are left out of the denominator so they do not dilute it. `runs_git` reports how many projects were covered. Your author emails are cleared by `--anonymize`. |
| **Git branch** | Per-branch active / messages / cost. |
| **Session titles** | From `ai-title` / `custom-title` events (custom overrides AI-generated). |

### Pricing table (USD per million tokens)

Standard first-party API rates, checked **2026-12-25** against
[Anthropic's pricing documentation](https://platform.claude.com/docs/en/about-claude/pricing).
Models are matched by version, including dated snapshots and `-latest` aliases.

| Model | input | output | cache_write_5m | cache_write_1h | cache_read |
|---|---:|---:|---:|---:|---:|
| Fable / Mythos 5.2 | 8 | 40 | 10 | 16 | 0.20 |
| Fable / Mythos 5.1 | 10 | 50 | 12.50 | 20 | 0.25 |
| Fable / Mythos 5 | 10 | 50 | 12.50 | 20 | 1.00 |
| Opus 5.6 / 5.5 | 4 | 20 | 5 | 8 | 0.20 |
| Opus 5 / 4.8 / 4.7 / 4.6 / 4.5 | 5 | 25 | 6.25 | 10 | 0.50 |
| Opus 4.1 / 4 | 15 | 75 | 18.75 | 30 | 1.50 |
| Sonnet 5.6 / 5.5 | 2 | 10 | 2.50 | 4 | 0.10 |
| Sonnet 5 | 2 | 10 | 2.50 | 4 | 0.20 |
| Sonnet 4.6 / 4.5 / 4 | 3 | 15 | 3.75 | 6 | 0.30 |
| Haiku 5.5, prompt ≤100k | 0.10 | 0.50 | 0.125 | 0.20 | 0.01 |
| Haiku 5.5, prompt >100k | 0.50 | 2.50 | 0.625 | 1 | 0.05 |
| Haiku 4.5 | 1 | 5 | 1.25 | 2 | 0.10 |
| Haiku 3.5 | 0.80 | 4 | 1 | 1.60 | 0.08 |

Haiku's prompt length includes input, cache writes, and cache reads; output tokens
are excluded. Each request uses its own tier. When a message includes an
`iterations` breakdown that reconciles with its usage totals, each iteration is
priced separately; otherwise the top-level usage is used as an estimate.

Recorded `usage.speed: "fast"` doubles rates for Fable / Mythos 5.2, Opus 5.6, Opus 5.5, Opus 5, and Opus 4.8.
Recorded `usage.inference_geo: "us"` applies a 1.1× multiplier. Both stack with
cache pricing. Missing modifiers use standard global pricing.

Unknown models retain their token counts but contribute **zero estimated cost**;
the CLI warns when unpriced tokens are found, so the cost total is incomplete in
that case. `<synthetic>` messages with no tokens incur no charge.

Costs are API-equivalent estimates, not subscription bills. The calculation does
not include Batch discounts, partner-cloud pricing, server-tool fees, negotiated
discounts, or historical price changes. The committed live demo is a static
snapshot; run `make run` to generate a report using the corrected rates.

### Advisor calls

When a turn calls the advisor tool, `usage.iterations[]` holds an extra
`type: "advisor_message"` entry on the advisor's own model (for example
`claude-fable-5-2`). Claude Code leaves it out of the turn's top-level usage, so
it is read from the iteration itself: priced on the advisor's model and charged
to that model in the per-model views, not to the model that made the turn. It
adds tokens and cost (to sessions, days, hours and projects) but no message,
because an iteration is not a message. It follows the same
`message.id` + `requestId` deduplication as the turn that carries it, so
duplicate records and forked transcripts count it once. The advisor entry reports
no `speed` or `inference_geo`, so those modifiers apply to the host call only.

### Usage deduplication and date filters

Billing uses the same principles as Syrtis's pinned
[tokscale-core Claude parser](https://github.com/Nanako0129/tokscale-core/blob/8fc63cedfaf4aeec73c9a4e65711c280e7add15e/src/sessions/claudecode.rs):
`message.id` + `requestId` identifies a response; without a request ID, the
message ID is used, then the record UUID if available. Records with no stable
identifier are kept independently. Token usage takes its maximum across
streaming snapshots and copied/forked transcripts, rather than their sum.
Cache writes merge the total and 1-hour portion first; the 5-minute portion is
the remainder, so later TTL details do not inflate the total.

The earliest matching event owns the merged usage. Equal timestamps use sorted
file paths as a deterministic tie-breaker. This avoids double billing while
keeping totals stable across scans; a copied response contributes cost to one
project/session, not every transcript that contains it. Deduplication happens
before date and project filters, so filtering cannot re-bill a copied response.
Raw event counts, tools and activity remain transcript statistics.

CLI dates filter events in the scan timezone. HTML filters use `session_days`
(the daily slices of each session) for costs, tokens, activity, tool/skill counts,
and model/branch attribution, then regroup into one row per session. A session
that began before the selected dates still contributes usage within them.
Active intervals are split at hour and calendar-day boundaries. Costs divided
by days use the number of calendar days in the selected window.

`make test` runs the Rust unit tests, Python CLI regressions, and Node tests of the
viewer's selectors and state; Python 3 and Node 22+ are required for the latter two.
`node scripts/browser_check.mjs <report.html> --out <dir> --eval scripts/ui_smoke.js`
clicks through a generated report in headless Chrome.

## Performance

Scanning 12 GB of transcripts (about 6,600 sessions, 1.8M events) on a 12-core Mac takes about 10 s; files are
parsed on every core (`CC_STATS_THREADS` overrides).

## Layout

```
.
├── Cargo.toml / Cargo.lock
├── src/main.rs                # parser + aggregation + CLI
├── build.rs                   # splices ui/ into one HTML file, embedded into the binary
├── ui/                        # the report viewer: index.html, styles/, js/ (order in manifest.txt)
├── scripts/regen-demo.sh.example  # maintainer-only: regenerate docs/index.html
├── .github/workflows/
│   ├── ci.yml                 # fmt + clippy + build + test on push/PR
│   └── release.yml            # tag → cross-platform binaries on Releases
├── docs/
│   ├── index.html             # live demo (anonymized, committed)
│   ├── .nojekyll              # tells GH Pages: skip Jekyll
│   └── screenshots/           # hero shot for README
└── out/                       # gitignored; regenerated each `cc-stats` run
```

## License

MIT — see [LICENSE](LICENSE). The report bundles third-party libraries: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
