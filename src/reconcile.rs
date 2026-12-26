//! Claude Code records what a session cost (`cost-state`). Calls it makes without writing an
//! assistant line (compaction summaries, for one) are only in that record, so the shortfall is
//! listed as unattributed spending. It is never added to `cost_usd`.

use super::{date_key, subagent_session, within_range, Transcript};
use chrono::NaiveDate;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

/// Main transcript -> recorded cost minus the cost of its own and its subagents' lines.
///
/// A record covers one whole session, so sessions are skipped when the comparison would not be like
/// for like: when any of their files shares history with another (resumed or forked), or reaches
/// outside the report's window.
pub(crate) fn unattributed(
    loaded: &[Transcript],
    shared: &HashSet<usize>,
    window: (Option<NaiveDate>, Option<NaiveDate>),
) -> HashMap<PathBuf, f64> {
    let mut children: HashMap<PathBuf, Vec<usize>> = HashMap::new();
    for (i, (path, _, _)) in loaded.iter().enumerate() {
        let Some(parent) = subagent_session(path) else {
            continue;
        };
        if let Some(dir) = path.ancestors().find(|a| a.ends_with(&parent)) {
            children
                .entry(dir.with_file_name(format!("{parent}.jsonl")))
                .or_default()
                .push(i);
        }
    }
    let mut out = HashMap::new();
    for (i, (path, meta, _)) in loaded.iter().enumerate() {
        let Some(recorded) = meta.recorded_cost else {
            continue;
        };
        if subagent_session(path).is_some() {
            continue;
        }
        let group = || std::iter::once(&i).chain(children.get(path).into_iter().flatten());
        let inside = |i: &usize| {
            loaded[*i]
                .2
                .iter()
                .all(|e| within_range(&date_key(e.dt_utc), &window.0, &window.1))
        };
        if group().any(|i| shared.contains(i)) || !group().all(inside) {
            continue;
        }
        let ours: f64 = group()
            .flat_map(|i| &loaded[*i].2)
            .map(|e| e.cost_usd)
            .sum();
        // under half a cent is rounding
        if recorded - ours > 0.005 {
            out.insert(path.clone(), recorded - ours);
        }
    }
    out
}
