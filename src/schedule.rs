//! `cc-stats schedule`: run the quota reader often and the report daily, with launchd on macOS.
//! Elsewhere it prints the equivalent cron lines and writes nothing.

use super::{dirs_home, expand_tilde, Args};
use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const QUOTA: &str = "io.github.shdennlin.cc-stats.quota";
const REPORT: &str = "io.github.shdennlin.cc-stats.report";

#[derive(Subcommand, Debug)]
pub(crate) enum Cmd {
    /// Keep the quota archive and the report up to date on a timer
    Schedule {
        #[command(subcommand)]
        action: Action,
    },
}

#[derive(Subcommand, Debug)]
pub(crate) enum Action {
    /// Install the timers, replacing any installed before
    Install {
        /// Read the quota sources every N hours
        #[arg(long, default_value_t = 1, value_parser = clap::value_parser!(u32).range(1..=168))]
        every_hours: u32,
        /// Also write the report every day at HH:MM
        #[arg(long, value_parser = parse_time)]
        report_daily: Option<(u32, u32)>,
        /// Options for the daily report, after `--` (--dir, --out, --merge, --tz, --days, …)
        #[arg(last = true)]
        report_args: Vec<String>,
    },
    /// Remove the timers this command installed
    Uninstall,
    /// Show which timers are installed
    Status,
}

fn parse_time(s: &str) -> Result<(u32, u32), String> {
    s.split_once(':')
        .and_then(|(h, m)| Some((h.parse().ok()?, m.parse().ok()?)))
        .filter(|&(h, m)| h < 24 && m < 60)
        .ok_or_else(|| format!("{s:?} is not a time of day, HH:MM"))
}

pub(crate) fn run(cmd: Cmd) -> Result<()> {
    let Cmd::Schedule { action } = cmd;
    // tests choose the platform, so the launchd files can be checked anywhere
    let platform =
        std::env::var("CC_STATS_PLATFORM").unwrap_or_else(|_| std::env::consts::OS.to_string());
    let mac = platform == "macos";
    let home = dirs_home().context("HOME is not set")?;
    let agents = home.join("Library/LaunchAgents");
    let plist = |label: &str| agents.join(format!("{label}.plist"));
    match action {
        Action::Install {
            every_hours,
            report_daily,
            report_args,
        } => {
            let exe = std::env::current_exe().context("own path")?;
            let exe = exe.to_string_lossy().to_string();
            let quota = vec![exe.clone(), "--quota-only".to_string()];
            let report = [vec![exe], absolute_report_args(&report_args, &home)?].concat();
            if !mac {
                // worked out first, so an impossible interval prints no lines at all
                let timing = every(every_hours)?;
                println!("# add these to `crontab -e`");
                println!("{timing} {}", shell(&quota));
                if let Some((h, m)) = report_daily {
                    println!("{m} {h} * * * {}", shell(&report));
                }
                return Ok(());
            }
            let log = home.join(".local/share/cc-stats/schedule.log");
            fs::create_dir_all(&agents)?;
            fs::create_dir_all(log.parent().context("log directory")?)?;
            remove(&plist(QUOTA))?;
            remove(&plist(REPORT))?;
            let interval = format!(
                "<key>StartInterval</key><integer>{}</integer>",
                every_hours * 3600
            );
            install(&plist(QUOTA), &agent(QUOTA, &quota, &interval, &log))?;
            if let Some((h, m)) = report_daily {
                let at = format!(
                    "<key>StartCalendarInterval</key><dict><key>Hour</key><integer>{h}</integer>\
                     <key>Minute</key><integer>{m}</integer></dict>"
                );
                install(&plist(REPORT), &agent(REPORT, &report, &at, &log))?;
            }
            println!("installed; messages go to {}", log.display());
        }
        Action::Uninstall => {
            if !mac {
                println!("remove the cc-stats lines with `crontab -e`");
                return Ok(());
            }
            remove(&plist(QUOTA))?;
            remove(&plist(REPORT))?;
            println!("removed");
        }
        Action::Status => {
            if !mac {
                println!("cron lines are not tracked: see `crontab -l`");
                return Ok(());
            }
            for label in [QUOTA, REPORT] {
                let state = if plist(label).is_file() {
                    "installed"
                } else {
                    "not installed"
                };
                println!("{label}: {state}");
            }
        }
    }
    Ok(())
}

/// The five cron time fields for "every N hours". Cron steps restart at each day, week and month
/// boundary, so an interval that does not divide them runs a little more often there.
fn every(hours: u32) -> Result<String> {
    Ok(match hours {
        1 => "0 * * * *".into(),
        2..=23 => format!("0 */{hours} * * *"),
        24 => "0 0 * * *".into(),
        168 => "0 0 * * 0".into(),
        n if n % 24 == 0 => format!("0 0 */{} * *", n / 24),
        n => bail!("cron cannot run every {n} hours: use less than 24 or a multiple of 24"),
    })
}

/// The report options with `--dir` and `--out` spelled as absolute paths: a timer starts in `/`.
fn absolute_report_args(given: &[String], home: &Path) -> Result<Vec<String>> {
    let parsed =
        Args::try_parse_from(std::iter::once("cc-stats").chain(given.iter().map(|s| &**s)))
            .context("the options after `--` are not valid cc-stats options")?;
    if parsed.quota_only || parsed.command.is_some() {
        bail!("the options after `--` are for the report itself");
    }
    let cwd = std::env::current_dir()?;
    let absolute = |p: PathBuf| cwd.join(p).to_string_lossy().to_string();
    let mut out = Vec::new();
    let mut rest = given.iter();
    while let Some(token) = rest.next() {
        match token.as_str() {
            "-o" | "--out" | "--dir" | "--source" => {
                rest.next();
            }
            t if t.starts_with("--out=")
                || t.starts_with("--dir=")
                || t.starts_with("--source=")
                || (t.starts_with("-o") && t.len() > 2) => {}
            t => out.push(t.to_string()),
        }
    }
    let dir = expand_tilde(&parsed.dir);
    let dir = match dir.strip_prefix("~") {
        Ok(rest) => home.join(rest),
        Err(_) => dir,
    };
    out.extend(["--dir".into(), absolute(dir)]);
    out.extend(["--out".into(), absolute(parsed.out)]);
    Ok(out)
}

fn shell(args: &[String]) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_=./:+,@".contains(c);
    args.iter()
        .map(|a| {
            if !a.is_empty() && a.chars().all(plain) {
                a.clone()
            } else {
                // `%` is special to cron even inside quotes
                format!("'{}'", a.replace('\'', "'\\''")).replace('%', "\\%")
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn agent(label: &str, args: &[String], when: &str, log: &Path) -> String {
    let args: String = args
        .iter()
        .map(|a| format!("<string>{}</string>", xml(a)))
        .collect();
    let log = xml(&log.to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>{label}</string>
<key>ProgramArguments</key><array>{args}</array>
{when}
<key>StandardOutPath</key><string>{log}</string>
<key>StandardErrorPath</key><string>{log}</string>
</dict></plist>
"#
    )
}

fn launchctl(args: &[&str], plist: &Path) -> Result<bool> {
    let program = std::env::var("CC_STATS_LAUNCHCTL").unwrap_or_else(|_| "launchctl".into());
    let status = Command::new(&program)
        .args(args)
        .arg(plist)
        .status()
        .with_context(|| format!("run {program}"))?;
    Ok(status.success())
}

fn install(path: &Path, text: &str) -> Result<()> {
    fs::write(path, text).with_context(|| format!("write {}", path.display()))?;
    if !launchctl(&["load", "-w"], path)? {
        bail!("launchctl could not load {}", path.display());
    }
    Ok(())
}

fn remove(path: &Path) -> Result<()> {
    if path.is_file() {
        // it may not be loaded; removing the file is what matters
        launchctl(&["unload", "-w"], path)?;
        fs::remove_file(path).with_context(|| format!("remove {}", path.display()))?;
    }
    Ok(())
}
