//! `cc-stats move`: hand the session history of one project path to another, after a rename or to
//! join two projects. Files only change folders; a line inside a transcript is never rewritten.
//!
//! The unit is a session with everything that belongs to it, or the memory folder. A unit moves
//! whole or not at all, nothing is ever overwritten, and every file is copied to
//! `~/.local/share/cc-stats/moves/<id>` first, which is what `--undo` works from.

use super::{dirs_home, expand_tilde, own_command};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, ErrorKind, Read};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};
use walkdir::WalkDir;

/// A file changed this recently may still be written to, whatever the list of running sessions says.
const QUIET: Duration = Duration::from_secs(5 * 60);
/// Claude Code cuts longer folder names and adds a hash of its own.
const LONGEST_FOLDER: usize = 200;
const JOURNAL: &str = "journal.json";

#[derive(clap::Args, Debug)]
pub(crate) struct MoveArgs {
    /// Project paths to move from, then the path to move to
    #[arg(value_name = "FROM... TO", num_args = 2.., required_unless_present = "undo")]
    paths: Vec<String>,

    /// Do it. Without this, only show what would happen
    #[arg(long)]
    apply: bool,

    /// Put back what an earlier move changed
    #[arg(long, value_name = "ID", conflicts_with_all = ["paths", "apply", "dir"])]
    undo: Option<String>,

    /// Path to Claude projects dir
    #[arg(long, visible_alias = "source", default_value = "~/.claude/projects")]
    dir: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Op {
    Move,
    /// The destination already has the same bytes: only the source copy goes.
    Drop,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    op: Op,
    from: PathBuf,
    to: PathBuf,
    backup: PathBuf,
    modified: SystemTime,
}

#[derive(Serialize, Deserialize)]
struct Journal {
    projects_dir: PathBuf,
    /// The destination's history folder and the project path it stands for.
    folder: String,
    dest: String,
    entries: Vec<Entry>,
    undone: bool,
}

/// The folder Claude Code keeps a project's history in: every character but ASCII letters and
/// digits becomes a dash (per UTF-16 unit, as JavaScript sees it).
pub(crate) fn folder_name(path: &str) -> String {
    path.encode_utf16()
        .map(|u| match u8::try_from(u) {
            Ok(b) if b.is_ascii_alphanumeric() => b as char,
            _ => '-',
        })
        .collect()
}

fn moves_dir(home: &Path) -> PathBuf {
    home.join(".local/share/cc-stats/moves")
}

/// History folder -> project path, for folders that received a move. A folder with only moved
/// sessions has no transcript line that names its own path.
pub(crate) fn moved_folders(home: &Path) -> HashMap<String, String> {
    let mut journals: Vec<PathBuf> = fs::read_dir(moves_dir(home))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join(JOURNAL))
        .collect();
    journals.sort();
    journals
        .iter()
        .filter_map(|p| read_journal(p).ok())
        .filter(|j| !j.undone)
        .map(|j| (j.folder, j.dest))
        .collect()
}

pub(crate) fn run(args: MoveArgs) -> Result<()> {
    let home = dirs_home().context("HOME is not set")?;
    if let Some(id) = &args.undo {
        return undo(&home, id);
    }
    let projects = expand_tilde(&args.dir);
    let projects = projects
        .canonicalize()
        .with_context(|| format!("projects dir {}", projects.display()))?;
    let mut paths = args
        .paths
        .iter()
        .map(|p| project_path(p))
        .collect::<Result<Vec<_>>>()?;
    let dest = paths.pop().context("no destination")?;
    let dest_dir = projects.join(folder_name(&dest));
    ensure_real_dir(&dest_dir)?;

    let mut plan = Plan::new(&projects, dest_dir);
    let mut seen = BTreeSet::new();
    for source in &paths {
        let folder = folder_name(source);
        let dir = projects.join(&folder);
        ensure_real_dir(&dir)?;
        ensure!(dir.is_dir(), "no history for {source}");
        ensure!(
            !same_file(&dir, &plan.dest_dir),
            "{source} and {dest} use the same history folder; there is nothing to move"
        );
        if seen.insert(folder) {
            println!("{source} -> {dest}");
            plan.add(source, &dir)?;
        }
    }
    println!(
        "{} to move, {} already there, {} left where they are",
        plan.moved, plan.dropped, plan.left
    );
    if !Path::new(&dest).is_dir() {
        println!("note: {dest} does not exist on this computer");
    }
    if plan.entries.is_empty() {
        println!("Nothing to do.");
    } else if args.apply {
        apply(&home, &projects, &dest, plan)?;
    } else {
        println!("This was a preview: nothing was changed. Add --apply to do it.");
    }
    Ok(())
}

/// An absolute path spelled the way Claude Code records it: no trailing slash, no `..`.
fn project_path(given: &str) -> Result<String> {
    let path = std::path::absolute(expand_tilde(given))?;
    ensure!(
        !path.components().any(|c| c == Component::ParentDir),
        "{given}: write the path without `..`"
    );
    // collecting the components drops a trailing slash
    let path: PathBuf = path.components().collect();
    let text = path.to_str().context("the path is not valid UTF-8")?;
    ensure!(
        folder_name(text).len() <= LONGEST_FOLDER,
        "{given}: too long to tell which history folder it uses"
    );
    Ok(text.to_string())
}

fn ensure_real_dir(dir: &Path) -> Result<()> {
    match fs::symlink_metadata(dir) {
        Ok(m) => ensure!(m.is_dir(), "{} is not a plain folder", dir.display()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e).with_context(|| dir.display().to_string()),
    }
    Ok(())
}

/// Two names for one file or folder, as with `Foo` and `foo` on a disk that ignores case.
fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(x), Ok(y)) => (x.dev(), x.ino()) == (y.dev(), y.ino()),
        _ => a == b,
    }
}

fn same_bytes(a: &Path, b: &Path) -> Result<bool> {
    if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
        return Ok(false);
    }
    let (mut a, mut b) = (
        BufReader::new(File::open(a)?),
        BufReader::new(File::open(b)?),
    );
    let (mut x, mut y) = ([0u8; 64 * 1024], [0u8; 64 * 1024]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(b.read(&mut y[..1])? == 0);
        }
        if b.read_exact(&mut y[..n]).is_err() || x[..n] != y[..n] {
            return Ok(false);
        }
    }
}

/// Session id -> project path, for every session a running Claude Code has open.
fn running(projects: &Path) -> HashMap<String, String> {
    let dir = projects.parent().unwrap_or(projects).join("sessions");
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice::<Value>(&fs::read(e.path()).ok()?).ok())
        .filter(|v| v["pid"].as_u64().is_none_or(alive))
        .filter_map(|v| {
            let cwd = v["cwd"].as_str().unwrap_or_default().to_string();
            Some((v["sessionId"].as_str()?.to_string(), cwd))
        })
        .collect()
}

fn alive(pid: u64) -> bool {
    // when `ps` cannot be run, assume the worst
    std::process::Command::new("ps")
        .args(["-p", &pid.to_string()])
        .output()
        .map_or(true, |o| o.status.success())
}

fn recent(path: &Path) -> bool {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .map_or(true, |t| t.elapsed().map_or(true, |age| age < QUIET))
}

fn first_cwd(transcript: &Path) -> Option<String> {
    BufReader::new(File::open(transcript).ok()?)
        .lines()
        .map_while(Result::ok)
        .filter(|l| l.contains("\"cwd\""))
        .find_map(|l| {
            let v: Value = serde_json::from_str(&l).ok()?;
            v["cwd"].as_str().map(String::from)
        })
}

#[derive(Default)]
struct Unit {
    files: Vec<PathBuf>, // relative to the history folder
    odd: bool,           // holds something that is neither a file nor a folder
}

/// Everything in a history folder by what it belongs to: a session id, or `memory`.
fn units(dir: &Path) -> Result<BTreeMap<String, Unit>> {
    let mut out: BTreeMap<String, Unit> = BTreeMap::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        // an index Claude Code rebuilds, and files of the system
        if name == "sessions-index.json" || name.starts_with('.') {
            continue;
        }
        let key = name.split('.').next().unwrap_or(&name).to_string();
        let unit = out.entry(key).or_default();
        for e in WalkDir::new(entry.path()) {
            let e = e?;
            if e.file_type().is_file() {
                if e.file_name() != ".DS_Store" {
                    unit.files.push(e.path().strip_prefix(dir)?.to_path_buf());
                }
            } else if !e.file_type().is_dir() {
                unit.odd = true;
            }
        }
    }
    out.retain(|_, u| u.odd || !u.files.is_empty());
    Ok(out)
}

struct Plan {
    dest_dir: PathBuf,
    running: HashMap<String, String>,
    /// Destination -> source of what is already planned, so two sources cannot claim one name.
    claimed: HashMap<PathBuf, PathBuf>,
    entries: Vec<Entry>,
    moved: usize,
    dropped: usize,
    left: usize,
}

impl Plan {
    fn new(projects: &Path, dest_dir: PathBuf) -> Self {
        Plan {
            dest_dir,
            running: running(projects),
            claimed: HashMap::new(),
            entries: Vec::new(),
            moved: 0,
            dropped: 0,
            left: 0,
        }
    }

    fn add(&mut self, source: &str, dir: &Path) -> Result<()> {
        let folder = folder_name(source);
        let units = units(dir)?;
        // Two paths can share one folder (`a-b` and `a/b`): leave the other project's sessions.
        let foreign: HashMap<&String, String> = units
            .keys()
            .filter_map(|key| {
                let cwd = first_cwd(&dir.join(format!("{key}.jsonl")))?;
                (cwd != source && folder_name(&cwd) == folder).then_some((key, cwd))
            })
            .collect();
        let in_use = self.running.values().any(|cwd| folder_name(cwd) == folder);
        for (key, unit) in &units {
            let size: u64 = unit
                .files
                .iter()
                .filter_map(|f| fs::metadata(dir.join(f)).ok())
                .map(|m| m.len())
                .sum();
            let reason = if unit.odd {
                Some("holds a symbolic link or special file".to_string())
            } else if let Some(cwd) = foreign.get(key) {
                Some(format!("belongs to {cwd}"))
            } else if key == "memory" && !foreign.is_empty() {
                Some("shared with another project".to_string())
            } else if self.running.contains_key(key)
                || (key == "memory" && in_use)
                || unit.files.iter().any(|f| recent(&dir.join(f)))
            {
                Some("in use, or changed in the last 5 minutes".to_string())
            } else {
                self.place(dir, unit)?
            };
            let what = match &reason {
                Some(why) => {
                    self.left += 1;
                    format!("left: {why}")
                }
                None if self.entries.last().is_some_and(|e| e.op == Op::Drop)
                    && self.entries[self.entries.len() - unit.files.len()..]
                        .iter()
                        .all(|e| e.op == Op::Drop) =>
                {
                    self.dropped += 1;
                    "already there, identical: one copy is kept".to_string()
                }
                None => {
                    self.moved += 1;
                    "move".to_string()
                }
            };
            println!("  {key} ({}) {what}", human(size));
        }
        Ok(())
    }

    /// Plan every file of a unit, or none and say which files are in the way.
    fn place(&mut self, dir: &Path, unit: &Unit) -> Result<Option<String>> {
        let mut entries = Vec::new();
        let mut differ = Vec::new();
        for rel in &unit.files {
            let (from, to) = (dir.join(rel), self.dest_dir.join(rel));
            let there = self.claimed.get(&to).unwrap_or(&to);
            let op = match fs::symlink_metadata(there) {
                Err(e) if e.kind() == ErrorKind::NotFound => Op::Move,
                Err(e) => return Err(e).with_context(|| there.display().to_string()),
                Ok(m) if m.is_file() && !same_file(&from, there) && same_bytes(&from, there)? => {
                    Op::Drop
                }
                Ok(m) => {
                    differ.push(format!(
                        "{} ({} here, {} there)",
                        rel.display(),
                        human(fs::metadata(&from)?.len()),
                        human(m.len())
                    ));
                    continue;
                }
            };
            entries.push(Entry {
                op,
                modified: fs::metadata(&from)?.modified()?,
                from,
                to,
                backup: PathBuf::new(),
            });
        }
        if !differ.is_empty() {
            return Ok(Some(format!(
                "files of the same name differ, compare them yourself: {}",
                differ.join(", ")
            )));
        }
        for e in &entries {
            if e.op == Op::Move {
                self.claimed.insert(e.to.clone(), e.from.clone());
            }
        }
        self.entries.extend(entries);
        Ok(None)
    }
}

/// For pasting into a shell. (`schedule` quotes for cron, where `%` is special.)
fn quoted(program: &str) -> String {
    if program
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
    {
        return program.to_string();
    }
    format!("'{}'", program.replace('\'', "'\\''"))
}

fn human(bytes: u64) -> String {
    match bytes {
        0..=1023 => format!("{bytes} B"),
        1024..=1_048_575 => format!("{:.1} KB", bytes as f64 / 1024.0),
        _ => format!("{:.1} MB", bytes as f64 / 1_048_576.0),
    }
}

fn apply(home: &Path, projects: &Path, dest: &str, plan: Plan) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let root = moves_dir(home);
    fs::create_dir_all(&root)?;
    fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?; // transcripts are private
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let id = (1..100)
        .map(|n| match n {
            1 => stamp.clone(),
            n => format!("{stamp}-{n}"),
        })
        .find(|id| fs::create_dir(root.join(id)).is_ok())
        .context("could not create a backup folder")?;
    let base = root.join(&id);

    let mut journal = Journal {
        projects_dir: projects.to_path_buf(),
        folder: folder_name(dest),
        dest: dest.to_string(),
        entries: plan.entries,
        undone: false,
    };
    for e in &mut journal.entries {
        e.backup = base.join("files").join(e.from.strip_prefix(projects)?);
        make_parent(&e.backup)?;
        fs::copy(&e.from, &e.backup)
            .with_context(|| format!("back up {}; nothing was moved", e.from.display()))?;
    }
    // written before the first change, so an interrupted move can be undone as well
    write_journal(&base.join(JOURNAL), &journal)?;
    let hint = format!(
        "To put everything back: {} move --undo {id}",
        quoted(&own_command())
    );
    for e in &journal.entries {
        carry_out(e).with_context(|| format!("stopped part way. {hint}"))?;
        prune(&e.from, projects);
    }
    println!("Done. Backup: {}", base.display());
    println!("{hint}");
    Ok(())
}

fn carry_out(e: &Entry) -> Result<()> {
    ensure!(
        fs::metadata(&e.from)?.modified()? == e.modified,
        "{} changed meanwhile",
        e.from.display()
    );
    match e.op {
        Op::Move => relocate(&e.from, &e.to),
        Op::Drop => {
            ensure!(
                same_bytes(&e.from, &e.to)?,
                "{} changed meanwhile",
                e.to.display()
            );
            Ok(fs::remove_file(&e.from)?)
        }
    }
}

/// Move a file, failing when the name is taken: a rename would replace what is there.
fn relocate(from: &Path, to: &Path) -> Result<()> {
    make_parent(to)?;
    match fs::hard_link(from, to) {
        Ok(()) => fs::remove_file(from)?,
        Err(e) if e.kind() == ErrorKind::AlreadyExists => bail!("{} exists", to.display()),
        // a disk without hard links
        Err(_) => {
            ensure!(fs::symlink_metadata(to).is_err(), "{} exists", to.display());
            fs::rename(from, to)
                .with_context(|| format!("{} -> {}", from.display(), to.display()))?;
        }
    }
    Ok(())
}

fn make_parent(path: &Path) -> Result<()> {
    let parent = path.parent().context("no parent folder")?;
    fs::create_dir_all(parent).with_context(|| parent.display().to_string())
}

/// Remove the folders a file leaves behind, up to `root`. Only empty ones can go.
fn prune(file: &Path, root: &Path) {
    for dir in file.ancestors().skip(1).take_while(|d| *d != root) {
        if fs::remove_dir(dir).is_err() {
            break;
        }
    }
}

fn read_journal(path: &Path) -> Result<Journal> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn write_journal(path: &Path, journal: &Journal) -> Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(journal)?)?;
    Ok(fs::rename(tmp, path)?)
}

fn undo(home: &Path, id: &str) -> Result<()> {
    let root = moves_dir(home);
    let plain = id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let path = root.join(id).join(JOURNAL);
    if !plain || !path.is_file() {
        let mut known: Vec<String> = fs::read_dir(&root)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        known.sort();
        bail!("no move {id:?}; known: {}", known.join(", "));
    }
    let mut journal = read_journal(&path)?;
    ensure!(!journal.undone, "{id} is already undone");
    let later = built_on(&root, id, &journal);
    ensure!(
        later.is_empty(),
        "a later move took some of these files further. Undo in this order, last move first: {}",
        later
            .iter()
            .map(|id| format!("{} move --undo {id}", quoted(&own_command())))
            .collect::<Vec<_>>()
            .join(", then ")
    );
    let running = running(&journal.projects_dir);
    let mut problems = Vec::new();
    for e in journal.entries.iter().rev() {
        let result = put_back(e, &running);
        match result {
            Ok(()) => prune(&e.to, &journal.projects_dir),
            Err(why) => problems.push(format!("{}: {why:#}", e.from.display())),
        }
    }
    println!(
        "{} of {} files are back",
        journal.entries.len() - problems.len(),
        journal.entries.len()
    );
    if !problems.is_empty() {
        bail!(
            "not put back:\n  {}\nNothing was overwritten. Run the same command again afterwards.",
            problems.join("\n  ")
        );
    }
    journal.undone = true;
    write_journal(&path, &journal)?;
    println!("The backup stays in {}", root.join(id).display());
    Ok(())
}

/// When a move was made: its time stamp, then its number among moves of the same second.
fn order(id: &str) -> (&str, u32) {
    let (stamp, rest) = id.split_at_checked(15).unwrap_or((id, ""));
    (stamp, rest.trim_start_matches('-').parse().unwrap_or(1))
}

/// Later moves, last first, that are still in force and carried on files this one had moved.
/// Undoing this one alone would restore those files from the backup and leave two copies.
fn built_on(root: &Path, id: &str, journal: &Journal) -> Vec<String> {
    let moved: BTreeSet<&Path> = journal
        .entries
        .iter()
        .filter(|e| e.op == Op::Move)
        .map(|e| e.to.as_path())
        .collect();
    let mut later: Vec<String> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| order(&e.file_name().to_string_lossy()) > order(id))
        .filter(|e| {
            read_journal(&e.path().join(JOURNAL)).is_ok_and(|j| {
                !j.undone && j.entries.iter().any(|x| moved.contains(x.from.as_path()))
            })
        })
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    later.sort_by(|a, b| order(b).cmp(&order(a)));
    later
}

/// Safe to repeat: a file that is already back is left alone.
fn put_back(e: &Entry, running: &HashMap<String, String>) -> Result<()> {
    let here = fs::symlink_metadata(&e.from).is_ok();
    let moved = e.op == Op::Move && fs::symlink_metadata(&e.to).is_ok();
    if here {
        ensure!(
            !moved || same_bytes(&e.from, &e.to)?,
            "another file has that name now"
        );
        return Ok(());
    }
    if moved {
        let busy = e.to.iter().any(|part| {
            let part = part.to_string_lossy();
            running.contains_key(part.split('.').next().unwrap_or_default())
        });
        ensure!(!busy, "the session is running");
        return relocate(&e.to, &e.from);
    }
    make_parent(&e.from)?;
    fs::copy(&e.backup, &e.from)?;
    File::options()
        .write(true)
        .open(&e.from)?
        .set_modified(e.modified)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_names_match_claude_code() {
        assert_eq!(folder_name("/Users/me/a.b_c"), "-Users-me-a-b-c");
        assert_eq!(folder_name("/中文/🦢"), "------");
    }

    #[test]
    fn moves_are_ordered_by_time_then_number() {
        let mut ids = [
            "20270103-011156-10",
            "20270103-011157",
            "20270103-011156",
            "20270103-011156-2",
        ];
        ids.sort_by_key(|id| order(id));
        assert_eq!(
            ids,
            [
                "20270103-011156",
                "20270103-011156-2",
                "20270103-011156-10",
                "20270103-011157"
            ]
        );
    }

    #[test]
    fn project_paths_are_normalized() {
        assert_eq!(project_path("/a/b/").unwrap(), "/a/b");
        assert_eq!(project_path("/a//b/.").unwrap(), "/a/b");
        assert!(project_path("/a/../b").is_err());
    }
}
