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
    let mut out = Vec::new();
    for s in series.iter().filter(|s| s["providerId"] == "claude") {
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

/// Appends samples whose (w, t, src) is new, then returns everything archived, deduplicated,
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
        .filter(|s| seen.insert((s.w, s.t, s.src)))
        .collect();
    let mut add = String::new();
    for s in incoming {
        if seen.insert((s.w, s.t, s.src)) {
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
    let mut incoming = Vec::new();
    match fs::read_to_string(home.join(".local/share/claude-rate-limits/history.jsonl")) {
        Ok(text) => incoming.extend(parse_live(&text)),
        Err(e) => notes.push(format!("status line history not read: {e}")),
    }
    let syrtis =
        home.join("Library/Application Support/com.nyanako.tokenbar/quota-pace-history-v3.json");
    match fs::read_to_string(syrtis)
        .map_err(anyhow::Error::from)
        .and_then(|text| parse_syrtis(&text))
    {
        Ok(samples) => incoming.extend(samples),
        Err(e) => notes.push(format!("Syrtis history not read: {e:#}")),
    }
    let samples = archive(
        &home.join(".local/share/cc-stats/quota-history.jsonl"),
        &incoming,
    )
    .unwrap_or_else(|e| {
        notes.push(format!("archive not updated: {e:#}"));
        incoming.sort_by_key(|s| (s.w, s.t));
        incoming
    });
    let mut report = derive(&prefer_live(samples));
    report.notes = notes;
    report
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
}
