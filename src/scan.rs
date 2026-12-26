//! Find every transcript under a directory and parse them on several threads.

use super::{process_jsonl, Event, SessionMeta};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use walkdir::WalkDir;

pub(crate) type Transcript = (PathBuf, SessionMeta, Vec<Event>);

/// `CC_STATS_THREADS` when it is a positive number, otherwise one per core.
pub(crate) fn thread_count() -> usize {
    std::env::var("CC_STATS_THREADS")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|&n| n > 0)
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get()))
}

/// All transcripts under `dir`, sorted by path whatever order the threads finish in.
pub(crate) fn scan(dir: &Path, threads: usize) -> Vec<Transcript> {
    let mut files: Vec<(u64, PathBuf)> = WalkDir::new(dir)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .map(|e| (e.metadata().map_or(0, |m| m.len()), e.into_path()))
        .collect();
    // Largest first: a big file picked up last would leave the other threads idle.
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let next = AtomicUsize::new(0);
    let worker = || {
        let mut done = Vec::new();
        while let Some((_, path)) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
            if let Some((meta, events)) = process_jsonl(path) {
                done.push((path.clone(), meta, events));
            }
        }
        done
    };
    let mut loaded: Vec<Transcript> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..threads.max(1)).map(|_| s.spawn(worker)).collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().expect("transcript parser thread"))
            .collect()
    });
    loaded.sort_by(|a, b| a.0.cmp(&b.0));
    loaded
}
