//! `--anonymize`: replace everything that identifies the user or their work with a code name.
//!
//! One alias table covers the whole report, so a project, skill or branch carries the same code
//! everywhere it appears. Names that ship with Claude Code stay readable: they say nothing about
//! the user. Anything not on those lists is treated as custom.

use super::{pricing, Report, PLAIN_PROMPT};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const BRANCHES: &[&str] = &["main", "master", "develop", "HEAD", ""];

const TOOLS: &[&str] = &[
    "Agent",
    "Artifact",
    "AskUserQuestion",
    "Bash",
    "BashOutput",
    "CronCreate",
    "CronDelete",
    "CronList",
    "Edit",
    "EndConversation",
    "EnterPlanMode",
    "EnterWorktree",
    "ExitPlanMode",
    "ExitWorktree",
    "Glob",
    "Grep",
    "KillShell",
    "LS",
    "LSP",
    "ListAgents",
    "ListMcpResourcesTool",
    "Monitor",
    "MultiEdit",
    "NotebookEdit",
    "NotebookRead",
    "PushNotification",
    "Read",
    "ReadMcpResourceTool",
    "ReadNotifications",
    "RemoteTrigger",
    "ReportFindings",
    "ScheduleWakeup",
    "SendMessage",
    "SendUserFile",
    "Skill",
    "SlashCommand",
    "StructuredOutput",
    "SubagentHandback",
    "Task",
    "TaskCreate",
    "TaskGet",
    "TaskList",
    "TaskOutput",
    "TaskStop",
    "TaskUpdate",
    "TeamCreate",
    "TeamDelete",
    "TodoWrite",
    "ToolSearch",
    "WebFetch",
    "WebSearch",
    "Workflow",
    "Write",
];

const MCP_SERVERS: &[&str] = &["claude-in-chrome", "computer-use", "ide"];

/// Built-in slash commands and the skills bundled with Claude Code.
const COMMANDS: &[&str] = &[
    "add-dir",
    "advisor",
    "agents",
    "bashes",
    "batch",
    "btw",
    "bug",
    "claude-api",
    "clear",
    "code-review",
    "color",
    "compact",
    "config",
    "context",
    "cost",
    "dataviz",
    "debug",
    "doctor",
    "effort",
    "exit",
    "export",
    "fast",
    "feedback",
    "fewer-permission-prompts",
    "goal",
    "help",
    "hooks",
    "ide",
    "init",
    "insights",
    "install-github-app",
    "keybindings-help",
    "login",
    "logout",
    "loop",
    "mcp",
    "memory",
    "model",
    "output-style",
    "permissions",
    "plan",
    "plugin",
    "pr-comments",
    "privacy-settings",
    "release-notes",
    "reload-plugins",
    "rename",
    "resume",
    "review",
    "rewind",
    "run",
    "schedule",
    "security-review",
    "simplify",
    "stats",
    "status",
    "statusline",
    "tasks",
    "terminal-setup",
    "theme",
    "todos",
    "update-config",
    "upgrade",
    "usage",
    "verify",
    "vim",
];

/// Names of one kind, numbered in the order they are first seen.
struct Aliases {
    prefix: &'static str,
    width: usize,
    seen: HashMap<String, String>,
}

impl Aliases {
    fn new(prefix: &'static str) -> Self {
        Aliases {
            prefix,
            width: 2,
            seen: HashMap::new(),
        }
    }

    fn get(&mut self, name: &str) -> String {
        let next = self.seen.len() + 1;
        let (prefix, width) = (self.prefix, self.width);
        self.seen
            .entry(name.to_string())
            .or_insert_with(|| format!("{prefix}-{next:0width$}"))
            .clone()
    }
}

struct Names {
    keep_projects: BTreeSet<String>,
    skill_names: BTreeSet<String>,
    project: Aliases,
    branch: Aliases,
    session: Aliases,
    skill: Aliases,
    command: Aliases,
    plugin: Aliases,
    server: Aliases,
    mcp_tool: Aliases,
    tool: Aliases,
    model: Aliases,
}

impl Names {
    fn project(&mut self, name: &str) -> String {
        if self.keep_projects.contains(name) {
            name.to_string()
        } else {
            self.project.get(name)
        }
    }

    fn branch(&mut self, name: &str) -> String {
        if BRANCHES.contains(&name) {
            name.to_string()
        } else {
            self.branch.get(name)
        }
    }

    fn skill(&mut self, name: &str) -> String {
        if COMMANDS.contains(&name) {
            name.to_string()
        } else {
            self.skill.get(name)
        }
    }

    /// A run's trigger is a slash command or a skill name; one that is both gets the skill's code.
    fn trigger(&mut self, name: &str) -> String {
        if name == PLAIN_PROMPT || COMMANDS.contains(&name) {
            name.to_string()
        } else if self.skill_names.contains(name) {
            self.skill.get(name)
        } else {
            self.command.get(name)
        }
    }

    fn server(&mut self, name: &str) -> String {
        if MCP_SERVERS.contains(&name) {
            name.to_string()
        } else {
            self.server.get(name)
        }
    }

    fn tool(&mut self, name: &str) -> String {
        if TOOLS.contains(&name) {
            return name.to_string();
        }
        match name.strip_prefix("mcp__").and_then(|r| r.split_once("__")) {
            Some((server, _)) if MCP_SERVERS.contains(&server) => name.to_string(),
            Some((server, _)) => {
                format!(
                    "mcp__{}__{}",
                    self.server.get(server),
                    self.mcp_tool.get(name)
                )
            }
            None => self.tool.get(name),
        }
    }

    /// Only models on the price list stay readable. Anything else may be a proxy or cloud
    /// deployment id, which can carry a company name or an account number.
    fn model(&mut self, name: &str) -> String {
        if name == "<synthetic>" || pricing(name, 0).is_some() {
            name.to_string()
        } else {
            self.model.get(name)
        }
    }
}

fn rekey<V>(map: &mut BTreeMap<String, V>, mut alias: impl FnMut(&str) -> String) {
    *map = std::mem::take(map)
        .into_iter()
        .map(|(k, v)| (alias(&k), v))
        .collect();
}

/// `keep_projects` are the labels the user spelled out with `--merge PATTERN=LABEL`.
pub(crate) fn anonymize(r: &mut Report, keep_projects: BTreeSet<String>) {
    let mut skill_names: BTreeSet<String> = r.by_skill.iter().map(|s| s.name.clone()).collect();
    skill_names.extend(r.runs.iter().flat_map(|run| run.skills.iter().cloned()));
    let mut session = Aliases::new("session");
    session.width = 4;
    let mut n = Names {
        keep_projects,
        skill_names,
        project: Aliases::new("project"),
        branch: Aliases::new("branch"),
        session,
        skill: Aliases::new("skill"),
        command: Aliases::new("command"),
        plugin: Aliases::new("plugin"),
        server: Aliases::new("mcp"),
        mcp_tool: Aliases::new("tool"),
        tool: Aliases::new("tool"),
        model: Aliases::new("model"),
    };

    // The ranked lists go first, so the codes follow rank: project-01 is the busiest project.
    for p in &mut r.projects {
        p.name = n.project(&p.name);
        p.cwd = None;
        rekey(&mut p.by_skill, |k| n.skill(k));
        rekey(&mut p.by_tool, |k| n.tool(k));
    }
    for s in &mut r.by_skill {
        s.name = n.skill(&s.name);
    }
    for s in &mut r.by_plugin {
        s.name = n.plugin.get(&s.name);
    }
    for t in &mut r.by_tool {
        t.name = n.tool(&t.name);
    }
    for s in &mut r.by_mcp_server {
        s.name = n.server(&s.name);
    }
    for b in &mut r.by_branch {
        b.project = n.project(&b.project);
        b.name = n.branch(&b.name);
    }
    for m in &mut r.by_model {
        m.name = n.model(&m.name);
    }
    for u in &mut r.summary.unpriced {
        u.model = n.model(&u.model);
    }

    let mut titles: HashMap<String, Option<String>> = HashMap::new();
    let mut titled = 0u64;
    let days = r.session_days.iter_mut().map(|d| &mut d.session);
    for s in r.sessions.iter_mut().chain(days) {
        // sessions come first, so their day slices reuse the title given here
        let title = titles.entry(s.file.clone()).or_insert_with(|| {
            s.title.is_some().then(|| {
                titled += 1;
                format!("Session {titled:04}")
            })
        });
        s.title = title.clone();
        s.file.clear();
        s.session_id = n.session.get(&s.session_id);
        s.project = n.project(&s.project);
        for m in &mut s.models {
            *m = n.model(m);
        }
        rekey(&mut s.by_model, |k| n.model(k));
        rekey(&mut s.by_skill, |k| n.skill(k));
        rekey(&mut s.by_tool, |k| n.tool(k));
        rekey(&mut s.by_mcp_server, |k| n.server(k));
        rekey(&mut s.by_branch, |k| n.branch(k));
        rekey(&mut s.by_plugin_usage, |k| n.plugin.get(k));
        rekey(&mut s.by_skill_usage, |k| n.skill(k));
    }
    for a in &mut r.activity {
        a.project = n.project(&a.project);
    }
    for a in &mut r.agent_activity {
        a.project = n.project(&a.project);
    }
    for day in &mut r.landed_daily {
        day.project = n.project(&day.project);
    }
    for day in &mut r.daily {
        rekey(&mut day.by_project, |k| n.project(k));
        rekey(&mut day.union_by_project, |k| n.project(k));
    }

    for run in &mut r.runs {
        run.project = n.project(&run.project);
        run.trigger = n.trigger(&run.trigger);
        for s in &mut run.skills {
            *s = n.skill(s);
        }
    }
    for t in &mut r.by_trigger {
        t.name = n.trigger(&t.name);
    }
    for t in &mut r.runs_weekly {
        t.trigger = n.trigger(&t.trigger);
    }

    // git author emails identify the person
    r.runs_git.authors.clear();
}
