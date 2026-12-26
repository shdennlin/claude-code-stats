//! Quota-percent history (5h, weekly, Fable weekly): import, archive, and burn derivation.

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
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
}
