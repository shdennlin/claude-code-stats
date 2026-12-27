//! Quota-percent history (5h, weekly, Fable weekly): import, archive, and burn derivation.

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Serialize, Deserialize)]
pub enum Window {
    #[serde(rename = "5h")]
    FiveHour,
    #[serde(rename = "week")]
    Week,
    #[serde(rename = "fable")]
    Fable,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Live,
    Syrtis,
}

#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Sample {
    pub t: i64,
    pub w: Window,
    pub pct: f64,
    pub reset: i64,
    pub src: Source,
}

/// Rows of the status line's `history.jsonl`; a torn or foreign line is skipped.
pub fn parse_live(text: &str) -> Vec<Sample> {
    let mut out = Vec::new();
    for v in text
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
    {
        let Some(t) = v["ts"].as_i64() else { continue };
        for (w, pct, reset) in [
            (Window::FiveHour, "five_pct", "five_reset"),
            (Window::Week, "week_pct", "week_reset"),
        ] {
            if let (Some(pct), Some(reset)) = (v[pct].as_f64(), v[reset].as_i64()) {
                out.push(Sample {
                    t,
                    w,
                    pct,
                    reset,
                    src: Source::Live,
                });
            }
        }
    }
    out
}

/// Syrtis's private quota history. Only the schema this was written against is read.
pub fn parse_syrtis(text: &str) -> Result<Vec<Sample>> {
    let v: Value = serde_json::from_str(text).context("not valid JSON")?;
    if v["schemaVersion"].as_i64() != Some(4) {
        bail!(
            "schemaVersion {} is not supported (expected 4)",
            v["schemaVersion"]
        );
    }
    let series = v["series"].as_array().context("no series list")?;
    let claude = || series.iter().filter(|s| s["providerId"] == "claude");
    // several accounts would interleave into one meter: keep the one with the most samples
    let mut sizes: BTreeMap<String, usize> = BTreeMap::new();
    for s in claude() {
        *sizes.entry(s["accountScope"].to_string()).or_default() +=
            s["samples"].as_array().map_or(0, Vec::len);
    }
    let account = sizes.into_iter().max_by_key(|(_, n)| *n).map(|(a, _)| a);
    let mut out = Vec::new();
    for s in claude().filter(|s| Some(s["accountScope"].to_string()) == account) {
        let w = match s["windowKey"].as_str() {
            Some("session.v1") => Window::FiveHour,
            Some("weekly.v1") => Window::Week,
            Some("weekly_scoped.fable.v1") => Window::Fable,
            _ => continue,
        };
        for x in s["samples"].as_array().into_iter().flatten() {
            if let (Some(t), Some(reset), Some(pct)) = (
                x["sampledAt"].as_f64(),
                x["resetAt"].as_f64(),
                x["usedPercent"].as_f64(),
            ) {
                out.push(Sample {
                    t: t as i64,
                    w,
                    pct,
                    reset: reset as i64,
                    src: Source::Syrtis,
                });
            }
        }
    }
    Ok(out)
}

fn archive_key(s: &Sample) -> (Window, i64, Source, u64) {
    (s.w, s.t, s.src, s.pct.to_bits())
}

/// Appends samples whose (w, t, src, pct) is new, then returns everything archived, deduplicated,
/// sorted by (w, t). Existing bytes are never rewritten.
pub fn archive(path: &Path, incoming: &[Sample]) -> Result<Vec<Sample>> {
    let old = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e).with_context(|| format!("read {}", path.display())),
    };
    let mut seen = HashSet::new();
    let mut all: Vec<Sample> = String::from_utf8_lossy(&old)
        .lines()
        .filter_map(|l| serde_json::from_str::<Sample>(l).ok())
        .filter(|s| seen.insert(archive_key(s)))
        .collect();
    let mut add = String::new();
    for s in incoming {
        if seen.insert(archive_key(s)) {
            add.push_str(&serde_json::to_string(s)?);
            add.push('\n');
            all.push(s.clone());
        }
    }
    if !add.is_empty() {
        // a run that was killed mid-write leaves no newline; keep the new rows on their own lines
        if old.last().is_some_and(|b| *b != b'\n') {
            add.insert(0, '\n');
        }
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)?
            .write_all(add.as_bytes())
            .with_context(|| format!("append to {}", path.display()))?;
    }
    all.sort_by_key(|s| (s.w, s.t));
    Ok(all)
}

/// Drops Syrtis samples within 30 minutes of a Live sample of the same window.
pub fn prefer_live(samples: Vec<Sample>) -> Vec<Sample> {
    let live: std::collections::BTreeSet<(Window, i64)> = samples
        .iter()
        .filter(|s| s.src == Source::Live)
        .map(|s| (s.w, s.t))
        .collect();
    samples
        .into_iter()
        .filter(|s| {
            s.src == Source::Live
                || live
                    .range((s.w, s.t - 1800)..=(s.w, s.t + 1800))
                    .next()
                    .is_none()
        })
        .collect()
}

#[derive(Serialize, Debug)]
pub struct Increment {
    pub t: i64,
    pub pct: f64,
    pub norm: f64,
    pub gapped: bool,
    /// What the dashboard read at `t`, and when that window ends.
    pub level: f64,
    pub reset: i64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ResetKind {
    Scheduled,
    Extra,
    Fable,
    /// The week dropped part of the way while Fable readings were missing: it cannot be told apart.
    Unknown,
}

#[derive(Serialize, Debug)]
pub struct Reset {
    pub t: i64,
    pub kind: ResetKind,
}

#[derive(Serialize, Debug)]
pub struct Promo {
    pub from: i64,
    pub to: i64,
    pub mult: f64,
}

#[derive(Serialize, Debug, Default)]
pub struct QuotaReport {
    pub series: BTreeMap<String, Vec<Increment>>,
    pub resets: Vec<Reset>,
    pub promos: Vec<Promo>,
    /// False when --project left some of the account's spending out of the report.
    pub costs_complete: bool,
    pub notes: Vec<String>,
    /// The notes worth a warning on stderr: a source that is simply absent is not one.
    #[serde(skip)]
    pub warnings: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast: Option<Forecast>,
}

// Holiday 2026 double limits: 2026-12-21T16:00Z .. 2027-01-04T00:00Z.
const PROMOS: &[(i64, i64, f64)] = &[(1_797_868_800, 1_799_020_800, 2.0)];
/// Longer silence than this between samples is "no data", not a slow burn.
const GAP_SEC: i64 = 2 * 3600;
/// A lower reading that climbs back within this long was stale, not a reset.
const BOUNCE_SEC: i64 = 30 * 60;
/// Reset times closer than this are the same window.
const SAME_RESET_SEC: i64 = 3600;

/// A fall of more than one point between two kept samples: (before, after, percent after).
type Drop = (i64, i64, f64);

/// Whether `rest[0]`, a reading below `prev` in the same window, was old news rather than a reset.
fn is_stale(prev: &Sample, rest: &[&Sample]) -> bool {
    let same = |x: &Sample| (x.reset - prev.reset).abs() <= SAME_RESET_SEC;
    let s = rest[0];
    if s.pct >= prev.pct || !same(s) {
        return false;
    }
    let back = |x: &Sample| x.pct >= prev.pct - 1.0;
    // climbed back soon after
    let soon = rest[1..]
        .iter()
        .take_while(|next| next.t - s.t <= BOUNCE_SEC)
        .any(|next| same(next) && next.pct > s.pct && back(next));
    if soon {
        return true;
    }
    // or stayed low for longer, then snapped back in one step: a real reset climbs back gradually
    let mut low = s;
    for next in rest[1..].iter().take_while(|next| same(next)) {
        if !back(next) {
            low = next;
            continue;
        }
        return next.t - low.t <= BOUNCE_SEC && (prev.pct - low.pct) * 2.0 >= prev.pct - s.pct;
    }
    false
}

/// Drops expired windows and stale readings from one window's time-ordered samples.
fn clean<'a>(samples: impl Iterator<Item = &'a Sample>) -> Vec<&'a Sample> {
    let live: Vec<&Sample> = samples.filter(|s| s.reset > s.t).collect();
    let mut kept: Vec<&Sample> = Vec::with_capacity(live.len());
    for (i, s) in live.iter().enumerate() {
        let stale = kept.last().is_some_and(|prev| is_stale(prev, &live[i..]));
        if !stale {
            kept.push(s);
        }
    }
    kept
}

/// Fable is read at all, but not on both sides of this drop.
fn fable_missing(samples: &[Sample], from: i64, to: i64) -> bool {
    let fable = || samples.iter().filter(|s| s.w == Window::Fable);
    fable().next().is_some()
        && !(fable().any(|s| (s.t - from).abs() <= GAP_SEC)
            && fable().any(|s| (s.t - to).abs() <= GAP_SEC))
}

/// Burn and reset events from samples sorted by (w, t).
pub fn derive(samples: &[Sample]) -> QuotaReport {
    let mut report = QuotaReport {
        promos: PROMOS
            .iter()
            .map(|&(from, to, mult)| Promo { from, to, mult })
            .collect(),
        ..Default::default()
    };
    let (mut week_drops, mut fable_drops): (Vec<Drop>, Vec<Drop>) = (Vec::new(), Vec::new());
    for (w, key) in [
        (Window::FiveHour, "5h"),
        (Window::Week, "week"),
        (Window::Fable, "fable"),
    ] {
        let mut increments = Vec::new();
        for pair in clean(samples.iter().filter(|s| s.w == w)).windows(2) {
            let (prev, cur) = (pair[0], pair[1]);
            let advanced = cur.reset - prev.reset > SAME_RESET_SEC;
            // a reset time that moves before the old one passed, with no fall, is not a new window
            let pct = if advanced && (cur.t >= prev.reset || cur.pct < prev.pct) {
                cur.pct
            } else {
                (cur.pct - prev.pct).max(0.0)
            };
            let mult = PROMOS
                .iter()
                .find(|&&(from, to, _)| (from..to).contains(&cur.t))
                .map_or(1.0, |p| p.2);
            increments.push(Increment {
                t: cur.t,
                pct,
                norm: pct * mult,
                gapped: cur.t - prev.t > GAP_SEC,
                level: cur.pct,
                reset: cur.reset,
            });

            let scheduled = advanced && cur.t >= prev.reset;
            let dropped = !scheduled && prev.pct - cur.pct > 1.0;
            match w {
                Window::Week if scheduled => report.resets.push(Reset {
                    t: cur.t,
                    kind: ResetKind::Scheduled,
                }),
                Window::Week if dropped => week_drops.push((prev.t, cur.t, cur.pct)),
                Window::Fable if dropped && cur.pct <= 5.0 => {
                    fable_drops.push((prev.t, cur.t, cur.pct))
                }
                _ => {}
            }
        }
        if !increments.is_empty() {
            report.series.insert(key.to_string(), increments);
        }
    }
    for (from, to, after) in week_drops {
        let kind = if after <= 5.0 {
            ResetKind::Extra
        } else if fable_drops.iter().any(|f| from < f.1 && f.0 < to) {
            ResetKind::Fable
        } else if fable_missing(samples, from, to) {
            ResetKind::Unknown
        } else {
            continue;
        };
        report.resets.push(Reset { t: to, kind });
    }
    report.resets.sort_by_key(|r| r.t);
    report
}

/// Imports both sources into the archive and derives the report. Never fails: problems become notes.
pub fn load(home: &Path) -> QuotaReport {
    let mut notes = Vec::new();
    let mut warnings = Vec::new();
    let mut note = |text: String, absent: bool| {
        // the report may be shared: it must not spell out the home directory
        let text = text.replace(&home.display().to_string(), "~");
        if !absent {
            warnings.push(text.clone());
        }
        notes.push(text);
    };
    let mut incoming = Vec::new();
    match fs::read_to_string(home.join(".local/share/claude-rate-limits/history.jsonl")) {
        Ok(text) => incoming.extend(parse_live(&text)),
        Err(e) => note(
            format!("status line history not read: {e}"),
            e.kind() == std::io::ErrorKind::NotFound,
        ),
    }
    let syrtis =
        home.join("Library/Application Support/com.nyanako.tokenbar/quota-pace-history-v3.json");
    match fs::read_to_string(syrtis) {
        Ok(text) => match parse_syrtis(&text) {
            Ok(samples) => incoming.extend(samples),
            Err(e) => note(format!("Syrtis history not read: {e:#}"), false),
        },
        Err(e) => note(
            format!("Syrtis history not read: {e}"),
            e.kind() == std::io::ErrorKind::NotFound,
        ),
    }
    let samples = archive(
        &home.join(".local/share/cc-stats/quota-history.jsonl"),
        &incoming,
    )
    .unwrap_or_else(|e| {
        note(format!("archive not updated: {e:#}"), false);
        incoming.sort_by_key(|s| (s.w, s.t));
        incoming
    });
    let mut report = derive(&prefer_live(samples));
    report.notes = notes;
    report.warnings = warnings;
    report
}

const WEEK_SEC: i64 = 7 * 86_400;
/// A past week is complete when it was read within this long of both its start and its end.
const EDGE_SEC: i64 = 36 * 3600;
const PAST_WEEKS: usize = 6;

/// How the current week is likely to end. Percentages are of the current weekly limit.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Forecast {
    pub level: f64,
    pub reset: i64,
    /// When 100% is reached, if before the reset.
    pub eta: Option<i64>,
    /// The reading at reset: expected, and the range around it (equal for "pace").
    pub at_reset: f64,
    pub low: f64,
    pub high: f64,
    /// "weeks": what past weeks added after this point of the week. "pace": the last 24 hours' rate.
    pub method: &'static str,
}

fn multiplier(t: i64) -> f64 {
    PROMOS
        .iter()
        .find(|&&(from, to, _)| (from..to).contains(&t))
        .map_or(1.0, |p| p.2)
}

/// Weekly increments grouped by the window (reset time) they belong to, oldest first.
fn weeks(report: &QuotaReport) -> Vec<(i64, Vec<&Increment>)> {
    let mut out: Vec<(i64, Vec<&Increment>)> = Vec::new();
    for i in report.series.get("week").into_iter().flatten() {
        match out.last_mut() {
            Some((reset, items)) if (i.reset - *reset).abs() <= SAME_RESET_SEC => items.push(i),
            _ => out.push((i.reset, vec![i])),
        }
    }
    out
}

/// (level, reset) of the week that is running at `now`.
fn running(report: &QuotaReport, now: i64) -> Option<(f64, i64)> {
    let last = report.series.get("week")?.last()?;
    (last.reset > now).then_some((last.level, last.reset))
}

fn by_pace(report: &QuotaReport, now: i64) -> Option<Forecast> {
    let (level, reset) = running(report, now)?;
    let rate = report.series["week"]
        .iter()
        .filter(|i| !i.gapped && i.t > now - 86_400 && i.t <= now)
        .map(|i| i.pct)
        .sum::<f64>()
        / 86_400.0;
    let at_reset = level + rate * (reset - now) as f64;
    let eta = if level >= 100.0 {
        Some(now)
    } else {
        (rate > 0.0)
            .then(|| now + ((100.0 - level) / rate) as i64)
            .filter(|&t| t < reset)
    };
    Some(Forecast {
        level,
        reset,
        eta,
        at_reset,
        low: at_reset,
        high: at_reset,
        method: "pace",
    })
}

/// Linear interpolation between the two nearest ranks of a sorted list.
fn quantile(sorted: &[f64], q: f64) -> f64 {
    let at = q * (sorted.len() - 1) as f64;
    let (lo, hi) = (at.floor() as usize, at.ceil() as usize);
    sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo as f64)
}

fn by_weeks(report: &QuotaReport, now: i64) -> Option<Forecast> {
    let (level, reset) = running(report, now)?;
    let elapsed = now - (reset - WEEK_SEC);
    let past: Vec<(i64, Vec<&Increment>)> = weeks(report)
        .into_iter()
        .rev()
        .filter(|(r, items)| {
            *r <= now
                && items
                    .first()
                    .is_some_and(|i| i.t <= r - WEEK_SEC + EDGE_SEC)
                && items.last().is_some_and(|i| i.t >= r - EDGE_SEC)
        })
        .take(PAST_WEEKS)
        .collect();
    if past.len() < 2 {
        return None;
    }
    let mult = multiplier(now);
    // what each past week had added `offset` seconds into the week, counting from `elapsed`
    let added = |offset: i64| {
        let mut each: Vec<f64> = past
            .iter()
            .map(|(r, items)| {
                let start = r - WEEK_SEC;
                items
                    .iter()
                    .filter(|i| i.t > start + elapsed && i.t <= start + offset)
                    .map(|i| i.norm / mult)
                    .sum()
            })
            .collect();
        each.sort_by(f64::total_cmp);
        each
    };
    let rest = added(WEEK_SEC + SAME_RESET_SEC);
    let at_reset = level + quantile(&rest, 0.5);
    let eta = if level >= 100.0 {
        Some(now)
    } else {
        (elapsed / 3600 + 1..=168)
            .map(|hour| hour * 3600)
            .find(|&offset| level + quantile(&added(offset), 0.5) >= 100.0)
            .map(|offset| reset - WEEK_SEC + offset)
    };
    Some(Forecast {
        level,
        reset,
        eta,
        at_reset,
        low: level + quantile(&rest, 0.25),
        high: level + quantile(&rest, 0.75),
        method: "weeks",
    })
}

/// Which method the backtest (scripts/backtest_forecast.py) found closer to what happened: over 6
/// weeks, 36 points, a median error of 20.5 percentage points against 39.0 for the 24-hour pace.
const PREFER_PAST_WEEKS: bool = true;

/// The one forecast: the viewer only displays it.
pub fn forecast(report: &QuotaReport, now: i64) -> Option<Forecast> {
    PREFER_PAST_WEEKS
        .then(|| by_weeks(report, now))
        .flatten()
        .or_else(|| by_pace(report, now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("cc-stats-quota-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("sub").join("quota-history.jsonl")
    }

    fn sample(t: i64, w: Window, src: Source) -> Sample {
        Sample {
            t,
            w,
            pct: 5.0,
            reset: t + 1000,
            src,
        }
    }

    #[test]
    fn live_row_yields_both_windows_and_skips_torn_line() {
        let s = parse_live(
            "{\"ts\":100,\"five_pct\":1,\"five_reset\":200,\"week_pct\":2,\"week_reset\":300}\n{\"ts\":1",
        );
        assert_eq!(s.len(), 2);
        assert_eq!((s[0].w, s[0].pct, s[0].reset), (Window::FiveHour, 1.0, 200));
        assert_eq!((s[1].w, s[1].pct, s[1].reset), (Window::Week, 2.0, 300));
    }

    #[test]
    fn syrtis_maps_claude_window_keys_only() {
        let one = r#"[{"sampledAt":100.5,"resetAt":200,"usedPercent":3}]"#;
        let text = format!(
            r#"{{"schemaVersion":4,"series":[
              {{"providerId":"claude","windowKey":"session.v1","samples":{one}}},
              {{"providerId":"claude","windowKey":"weekly.v1","samples":{one}}},
              {{"providerId":"claude","windowKey":"weekly_scoped.fable.v1","samples":{one}}},
              {{"providerId":"codex","windowKey":"weekly.v1","samples":{one}}}]}}"#
        );
        let s = parse_syrtis(&text).unwrap();
        let windows: Vec<Window> = s.iter().map(|x| x.w).collect();
        assert_eq!(windows, [Window::FiveHour, Window::Week, Window::Fable]);
        assert_eq!((s[0].t, s[0].src), (100, Source::Syrtis));
    }

    #[test]
    fn syrtis_rejects_other_schema() {
        assert!(parse_syrtis("{\"schemaVersion\":5,\"series\":[]}").is_err());
    }

    #[test]
    fn archive_is_idempotent_and_keeps_rows_the_source_dropped() {
        let p = tmp("idempotent");
        let a = sample(10, Window::Week, Source::Live);
        let b = sample(20, Window::Week, Source::Live);
        archive(&p, &[b.clone(), a.clone()]).unwrap();
        let got = archive(&p, std::slice::from_ref(&b)).unwrap();
        assert_eq!(got, [a, b]);
        assert_eq!(fs::read_to_string(&p).unwrap().lines().count(), 2);
    }

    #[test]
    fn archive_repairs_missing_newline_before_appending() {
        let p = tmp("torn");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, "garbage-without-newline").unwrap();
        let a = sample(10, Window::Week, Source::Live);
        assert_eq!(archive(&p, std::slice::from_ref(&a)).unwrap(), [a]);
        let text = fs::read_to_string(&p).unwrap();
        assert!(text.starts_with("garbage-without-newline\n"));
    }

    #[test]
    fn syrtis_only_fills_live_gaps() {
        let kept = prefer_live(vec![
            sample(10_000, Window::Week, Source::Live),
            sample(11_799, Window::Week, Source::Syrtis),
            sample(11_801, Window::Week, Source::Syrtis),
            sample(10_000, Window::Fable, Source::Syrtis),
        ]);
        let got: Vec<(i64, Window)> = kept.iter().map(|x| (x.t, x.w)).collect();
        assert_eq!(
            got,
            [
                (10_000, Window::Week),
                (11_801, Window::Week),
                (10_000, Window::Fable)
            ]
        );
    }

    // minutes since the epoch, far from the promo window
    fn s(w: Window, t_min: i64, pct: f64, reset_min: i64) -> Sample {
        Sample {
            t: t_min * 60,
            w,
            pct,
            reset: reset_min * 60,
            src: Source::Live,
        }
    }
    const R: i64 = 100_000;
    const WEEK_MIN: i64 = 7 * 24 * 60;
    fn week(points: &[(i64, f64)]) -> Vec<Sample> {
        points
            .iter()
            .map(|&(t, p)| s(Window::Week, t, p, R))
            .collect()
    }
    fn pcts(q: &QuotaReport, key: &str) -> Vec<f64> {
        q.series
            .get(key)
            .into_iter()
            .flatten()
            .map(|i| i.pct)
            .collect()
    }
    fn kinds(q: &QuotaReport) -> Vec<&ResetKind> {
        q.resets.iter().map(|r| &r.kind).collect()
    }

    #[test]
    fn drop_is_not_negative_burn() {
        let q = derive(&week(&[(0, 40.0), (40, 60.0), (80, 0.0), (120, 10.0)]));
        assert_eq!(pcts(&q, "week"), [20.0, 0.0, 10.0]);
    }

    #[test]
    fn new_window_counts_from_zero() {
        let q = derive(&[
            s(Window::Week, R - 10, 90.0, R),
            s(Window::Week, R + 10, 4.0, R + WEEK_MIN),
        ]);
        assert_eq!(pcts(&q, "week"), [4.0]);
        assert_eq!(kinds(&q), [&ResetKind::Scheduled]);
    }

    #[test]
    fn stale_bounce_is_not_recounted() {
        let q = derive(&week(&[(0, 50.0), (5, 20.0), (10, 51.0)]));
        assert_eq!(pcts(&q, "week"), [1.0]);
        assert!(q.resets.is_empty());
    }

    #[test]
    fn stale_reading_outlasting_the_bounce_window_is_not_recounted() {
        let q = derive(&week(&[(0, 50.0), (10, 20.0), (45, 20.0), (50, 51.0)]));
        assert_eq!(pcts(&q, "week"), [1.0]);
    }

    #[test]
    fn a_reset_regained_gradually_stays_a_reset() {
        let q = derive(&week(&[
            (0, 50.0),
            (10, 20.0),
            (60, 30.0),
            (100, 49.0),
            (105, 51.0),
        ]));
        assert_eq!(pcts(&q, "week"), [0.0, 10.0, 19.0, 2.0]);
    }

    #[test]
    fn reset_time_moving_mid_window_is_not_recounted() {
        let q = derive(&[
            s(Window::Week, 0, 50.0, R),
            s(Window::Week, 10, 51.0, R),
            s(Window::Week, 20, 52.0, R + 120),
        ]);
        assert_eq!(pcts(&q, "week"), [1.0, 1.0]);
    }

    #[test]
    fn increments_carry_the_meter_reading_and_its_window() {
        let q = derive(&week(&[(0, 40.0), (40, 60.0), (80, 5.0)]));
        let got: Vec<(f64, i64)> = q.series["week"]
            .iter()
            .map(|i| (i.level, i.reset))
            .collect();
        assert_eq!(got, [(60.0, R * 60), (5.0, R * 60)]);
    }

    #[test]
    fn expired_window_sample_ignored() {
        let q = derive(&[
            s(Window::Week, 10, 10.0, R),
            s(Window::Week, 15, 50.0, 12),
            s(Window::Week, 20, 11.0, R),
        ]);
        assert_eq!(pcts(&q, "week"), [1.0]);
    }

    #[test]
    fn long_silence_is_marked_gapped() {
        let q = derive(&week(&[(0, 1.0), (120, 2.0), (300, 3.0)]));
        let gapped: Vec<bool> = q.series["week"].iter().map(|i| i.gapped).collect();
        assert_eq!(gapped, [false, true]);
    }

    #[test]
    fn full_drop_with_same_reset_is_extra() {
        let q = derive(&week(&[(0, 100.0), (1, 0.0)]));
        assert_eq!(kinds(&q), [&ResetKind::Extra]);
    }

    #[test]
    fn fable_reset_with_partial_weekly_drop() {
        // the weekly series shows the drop between two Fable samples six hours apart
        let mut samples = week(&[(0, 98.0), (60, 64.0), (360, 77.0)]);
        samples.push(s(Window::Fable, 0, 71.0, R));
        samples.push(s(Window::Fable, 360, 1.0, R));
        let q = derive(&samples);
        assert_eq!(kinds(&q), [&ResetKind::Fable]);
        assert_eq!(q.resets[0].t, 60 * 60);
    }

    #[test]
    fn promo_doubles_norm_only_inside_window() {
        let at = |x: &str| chrono::DateTime::parse_from_rfc3339(x).unwrap().timestamp();
        let from = at("2026-12-21T16:00:00Z");
        let to = at("2027-01-04T00:00:00Z");
        let mk = |t: i64, pct: f64| Sample {
            t,
            w: Window::Week,
            pct,
            reset: to + 1000,
            src: Source::Live,
        };
        let q = derive(&[
            mk(from - 2, 0.0),
            mk(from - 1, 1.0),
            mk(from, 2.0),
            mk(to, 3.0),
        ]);
        let norm: Vec<f64> = q.series["week"].iter().map(|i| i.norm).collect();
        assert_eq!(norm, [1.0, 2.0, 1.0]);
        assert_eq!(
            (q.promos[0].from, q.promos[0].to, q.promos[0].mult),
            (from, to, 2.0)
        );
    }

    #[test]
    fn a_changed_reading_at_the_same_instant_is_archived_too() {
        let p = tmp("pct");
        let a = sample(10, Window::Week, Source::Live);
        let b = Sample {
            pct: 6.0,
            ..a.clone()
        };
        assert_eq!(archive(&p, &[a.clone(), b, a]).unwrap().len(), 2);
    }

    #[test]
    fn only_the_account_with_the_most_samples_is_read() {
        let series = |scope: &str, samples: &str| {
            format!(
                r#"{{"providerId":"claude","accountScope":"{scope}","windowKey":"weekly.v1","samples":[{samples}]}}"#
            )
        };
        let one = r#"{"sampledAt":100,"resetAt":900,"usedPercent":3}"#;
        let text = format!(
            r#"{{"schemaVersion":4,"series":[{},{}]}}"#,
            series("small", one),
            series(
                "big",
                &format!(
                    "{one},{}",
                    one.replace("\"usedPercent\":3", "\"usedPercent\":8")
                )
            ),
        );
        let got: Vec<f64> = parse_syrtis(&text).unwrap().iter().map(|s| s.pct).collect();
        assert_eq!(got, [3.0, 8.0]);
    }

    #[test]
    fn a_partial_drop_during_a_fable_blackout_is_marked_unknown() {
        let mut samples = week(&[(0, 90.0), (10, 60.0)]);
        samples.push(s(Window::Fable, 600, 1.0, R));
        assert_eq!(kinds(&derive(&samples)), [&ResetKind::Unknown]);
        // with Fable read on both sides and not dropping, it stays a non-event
        let mut seen = week(&[(0, 90.0), (10, 60.0)]);
        seen.push(s(Window::Fable, 0, 50.0, R));
        seen.push(s(Window::Fable, 10, 50.0, R));
        assert!(derive(&seen).resets.is_empty());
    }

    #[test]
    fn a_missing_source_is_noted_without_a_warning_and_paths_are_home_relative() {
        let home = tmp("home").parent().unwrap().to_path_buf();
        // the archive path is a directory, so updating it fails
        fs::create_dir_all(home.join(".local/share/cc-stats/quota-history.jsonl")).unwrap();
        let q = load(&home);
        assert_eq!(q.notes.len(), 3);
        assert_eq!(q.warnings.len(), 1, "{:?}", q.warnings);
        let all = q.notes.join(" ");
        assert!(all.contains("~/.local/share"), "{all}");
        assert!(!all.contains(&home.display().to_string()), "{all}");
    }

    /// `weeks` past weeks that each climb 10% a day, then `days` days of the running week.
    fn climbing(weeks: i64, days: i64, per_day: f64) -> QuotaReport {
        let mut samples = Vec::new();
        for w in 0..=weeks {
            let start = w * WEEK_MIN;
            let (last_day, step) = if w == weeks {
                (days, per_day)
            } else {
                (7, 10.0)
            };
            for hour in 0..=last_day * 24 {
                let t = start + hour * 60;
                if t < start + WEEK_MIN {
                    let pct = step * hour as f64 / 24.0;
                    samples.push(s(Window::Week, t, pct, start + WEEK_MIN));
                }
            }
        }
        derive(&samples)
    }

    #[test]
    fn past_weeks_say_how_the_rest_of_this_week_goes() {
        let q = climbing(3, 2, 30.0);
        let now = (3 * WEEK_MIN + 2 * 24 * 60) * 60;
        let f = by_weeks(&q, now).unwrap();
        assert!((f.level - 60.0).abs() < 0.01);
        // past weeks added about 50 more points after day 2
        assert!((f.at_reset - 110.0).abs() < 1.0, "{}", f.at_reset);
        assert!((f.low - f.high).abs() < 0.01);
        let days_in = (f.eta.unwrap() - (f.reset - WEEK_SEC)) as f64 / 86_400.0;
        assert!((days_in - 6.0).abs() < 0.2, "{days_in}");
    }

    #[test]
    fn pace_covers_a_short_history_and_a_full_meter_is_reached_now() {
        let q = climbing(1, 2, 30.0);
        let now = (WEEK_MIN + 2 * 24 * 60) * 60;
        assert!(by_weeks(&q, now).is_none(), "one past week is not enough");
        let f = forecast(&q, now).unwrap();
        assert_eq!(f.method, "pace");
        assert!((f.at_reset - 210.0).abs() < 2.0, "{}", f.at_reset);
        assert!(f.eta.unwrap() > now && f.eta.unwrap() < f.reset);
        let full = climbing(0, 4, 30.0);
        let now = 4 * 24 * 3600;
        assert_eq!(forecast(&full, now).unwrap().eta, Some(now));
        assert!(forecast(&full, 8 * 86_400).is_none(), "that week is over");
    }

    /// Not a test: compares both methods on a real archive. See scripts/backtest_forecast.py.
    #[test]
    #[ignore]
    fn backtest() {
        let path = std::env::var("CC_STATS_BACKTEST").expect("path to a quota archive");
        let mut samples: Vec<Sample> = fs::read_to_string(path)
            .unwrap()
            .lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect();
        samples.sort_by_key(|s| (s.w, s.t));
        let samples = prefer_live(samples);
        let full = derive(&samples);
        let (mut pace, mut past, mut evaluable, mut reached) = (Vec::new(), Vec::new(), 0, 0);
        for (reset, items) in weeks(&full) {
            reached += usize::from(items.iter().any(|i| i.level >= 100.0));
            let mut counted = false;
            for day in 1..=6 {
                let now = reset - WEEK_SEC + day * 86_400;
                let so_far: Vec<Sample> = samples.iter().filter(|s| s.t <= now).cloned().collect();
                let then = derive(&so_far);
                let (Some(a), Some(b)) = (by_weeks(&then, now), by_pace(&then, now)) else {
                    continue;
                };
                if (a.reset - reset).abs() > SAME_RESET_SEC || reset > samples_end(&samples) {
                    continue;
                }
                let actual = a.level
                    + items
                        .iter()
                        .filter(|i| i.t > now)
                        .map(|i| i.norm / multiplier(now))
                        .sum::<f64>();
                past.push((a.at_reset - actual).abs());
                pace.push((b.at_reset - actual).abs());
                counted = true;
            }
            evaluable += usize::from(counted);
        }
        past.sort_by(f64::total_cmp);
        pace.sort_by(f64::total_cmp);
        println!("evaluable weeks: {evaluable}, weeks that reached 100%: {reached}");
        if !past.is_empty() {
            println!("points compared: {}", past.len());
            println!(
                "median error, percentage points: weeks {:.1}, pace {:.1}",
                quantile(&past, 0.5),
                quantile(&pace, 0.5)
            );
        }
    }

    fn samples_end(samples: &[Sample]) -> i64 {
        samples.iter().map(|s| s.t).max().unwrap_or(0)
    }
}
