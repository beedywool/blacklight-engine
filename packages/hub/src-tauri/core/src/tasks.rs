//! Commands the hub runs in a project (dev server, builds, plugins, upgrades): one child process
//! each, its output kept (the last part) and every change sent to the window, at most every 100 ms.
//! The commands are the project's own CLI, so the hub does what a terminal in the game folder does.
use crate::env::{command, Env};
use crate::types::{now, TaskInfo, TaskKind, TaskState};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::Duration;

/// Output kept per task: enough to read an error, small enough to send on every change.
const MAX_OUTPUT: usize = 64 * 1024;
const FLUSH: Duration = Duration::from_millis(100);

static ANSI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07").unwrap());
static LONE_CR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\r([^\n]|$)").unwrap());
static LOCAL_URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"Local:\s+(https?://\S+)").unwrap());

/// Strips terminal colours and cursor moves: the window shows plain text.
pub fn plain(text: &str) -> String {
    let text = ANSI.replace_all(text, "");
    LONE_CR.replace_all(&text, "\n$1").into_owned()
}

fn quote(arg: &str) -> String {
    if !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "@./:#=+-_".contains(c))
    {
        arg.to_string()
    } else {
        format!("'{}'", arg.replace('\'', r"'\''"))
    }
}

fn keep_tail(text: &mut String) {
    if text.len() > MAX_OUTPUT {
        let mut cut = text.len() - MAX_OUTPUT;
        while !text.is_char_boundary(cut) {
            cut += 1;
        }
        text.drain(..cut);
    }
}

pub struct TaskSpec {
    pub project_id: String,
    pub kind: TaskKind,
    pub arg: Option<String>,
    pub cwd: PathBuf,
    pub program: String,
    pub args: Vec<String>,
}

struct Entry {
    info: TaskInfo,
    pid: Option<u32>,
    cwd: PathBuf,
}

#[derive(Default)]
struct Inner {
    tasks: HashMap<String, Entry>,
    order: Vec<String>,
    pending: HashSet<String>,
}

pub type Emit = Arc<dyn Fn(TaskInfo) + Send + Sync>;

#[derive(Clone)]
pub struct TaskRunner {
    inner: Arc<Mutex<Inner>>,
    env: Arc<dyn Fn() -> Env + Send + Sync>,
}

impl TaskRunner {
    pub fn new(emit: Emit, env: Arc<dyn Fn() -> Env + Send + Sync>) -> Self {
        let inner = Arc::new(Mutex::new(Inner::default()));
        let weak = Arc::downgrade(&inner);
        // One flusher for every task: changes are batched, and dev servers are watched for their URL.
        thread::spawn(move || loop {
            thread::sleep(FLUSH);
            let Some(inner) = weak.upgrade() else { break };
            let changed: Vec<TaskInfo> = {
                let mut guard = inner.lock().unwrap();
                let Inner { tasks, pending, .. } = &mut *guard;
                for entry in tasks.values_mut() {
                    if entry.info.kind == TaskKind::Dev
                        && entry.info.state == TaskState::Running
                        && entry.info.url.is_none()
                    {
                        if let Some(url) = dev_server_url(&entry.cwd) {
                            entry.info.url = Some(url);
                            pending.insert(entry.info.id.clone());
                        }
                    }
                }
                pending
                    .drain()
                    .filter_map(|id| tasks.get(&id).map(|e| e.info.clone()))
                    .collect()
            };
            for info in changed {
                emit(info);
            }
        });
        Self { inner, env }
    }

    pub fn list(&self) -> Vec<TaskInfo> {
        let inner = self.inner.lock().unwrap();
        inner
            .order
            .iter()
            .filter_map(|id| inner.tasks.get(id).map(|e| e.info.clone()))
            .collect()
    }

    /// The running task of this kind (and argument) in this project, if any.
    pub fn running(&self, project_id: &str, kind: TaskKind, arg: Option<&str>) -> Option<TaskInfo> {
        let inner = self.inner.lock().unwrap();
        inner
            .tasks
            .values()
            .find(|e| {
                e.info.project_id == project_id
                    && e.info.kind == kind
                    && e.info.state == TaskState::Running
                    && (arg.is_none() || e.info.arg.as_deref() == arg)
            })
            .map(|e| e.info.clone())
    }

    pub fn start(&self, spec: TaskSpec) -> TaskInfo {
        if let Some(running) = self.running(&spec.project_id, spec.kind, spec.arg.as_deref()) {
            return running;
        }
        let id = uuid::Uuid::new_v4().to_string();
        let info = TaskInfo {
            id: id.clone(),
            project_id: spec.project_id.clone(),
            kind: spec.kind,
            arg: spec.arg.clone(),
            command: std::iter::once(spec.program.as_str())
                .chain(spec.args.iter().map(String::as_str))
                .map(quote)
                .collect::<Vec<_>>()
                .join(" "),
            state: TaskState::Running,
            started_at: now(),
            ended_at: None,
            exit_code: None,
            output: String::new(),
            url: None,
        };
        {
            let mut inner = self.inner.lock().unwrap();
            // Finished runs of the same task give way: the window shows the latest one.
            let stale: Vec<String> = inner
                .tasks
                .values()
                .filter(|e| {
                    e.info.project_id == spec.project_id
                        && e.info.kind == spec.kind
                        && e.info.arg == spec.arg
                })
                .map(|e| e.info.id.clone())
                .collect();
            for old in stale {
                inner.tasks.remove(&old);
                inner.order.retain(|o| o != &old);
            }
            inner.tasks.insert(
                id.clone(),
                Entry {
                    info: info.clone(),
                    pid: None,
                    cwd: spec.cwd.clone(),
                },
            );
            inner.order.push(id.clone());
            inner.pending.insert(id.clone());
        }
        let mut cmd = command(&spec.program, &spec.args, &(self.env)());
        cmd.current_dir(&spec.cwd)
            .env("FORCE_COLOR", "0")
            .env("CI", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // Its own process group: Stop ends the whole tree (pnpm exec, then Vite).
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        match cmd.spawn() {
            Ok(child) => self.watch(id.clone(), child),
            Err(error) => {
                let text = if error.kind() == std::io::ErrorKind::NotFound {
                    format!(
                        "{} was not found. Install it, or check Settings > Tools.\n",
                        spec.program
                    )
                } else {
                    format!("{error}\n")
                };
                self.finish(&id, TaskState::Failed, None, &text);
            }
        }
        self.get(&id).unwrap_or(info)
    }

    pub fn get(&self, id: &str) -> Option<TaskInfo> {
        self.inner
            .lock()
            .unwrap()
            .tasks
            .get(id)
            .map(|e| e.info.clone())
    }

    pub fn stop(&self, id: &str) {
        let pid = {
            let mut inner = self.inner.lock().unwrap();
            let Some(entry) = inner.tasks.get_mut(id) else {
                return;
            };
            if entry.info.state != TaskState::Running {
                return;
            }
            entry.info.state = TaskState::Stopped;
            entry.info.ended_at = Some(now());
            let pid = entry.pid;
            inner.pending.insert(id.to_string());
            pid
        };
        if let Some(pid) = pid {
            kill_tree(pid);
        }
    }

    pub fn stop_all(&self) {
        let ids: Vec<String> = self.inner.lock().unwrap().tasks.keys().cloned().collect();
        for id in ids {
            self.stop(&id);
        }
    }

    /// Blocks until the task ends; its final state.
    pub fn wait(&self, id: &str) -> Option<TaskInfo> {
        loop {
            let info = self.get(id)?;
            if info.state != TaskState::Running {
                return Some(info);
            }
            thread::sleep(Duration::from_millis(50));
        }
    }

    fn watch(&self, id: String, mut child: Child) {
        if let Some(entry) = self.inner.lock().unwrap().tasks.get_mut(&id) {
            entry.pid = Some(child.id());
        }
        let mut readers = vec![];
        for stream in [
            child
                .stdout
                .take()
                .map(|s| Box::new(s) as Box<dyn Read + Send>),
            child
                .stderr
                .take()
                .map(|s| Box::new(s) as Box<dyn Read + Send>),
        ]
        .into_iter()
        .flatten()
        {
            let runner = self.clone();
            let id = id.clone();
            readers.push(thread::spawn(move || {
                let mut stream = stream;
                let mut buf = [0u8; 8192];
                while let Ok(n) = stream.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    runner.append(&id, &plain(&String::from_utf8_lossy(&buf[..n])));
                }
            }));
        }
        let runner = self.clone();
        thread::spawn(move || {
            let status = child.wait();
            for reader in readers {
                let _ = reader.join();
            }
            match status {
                Ok(status) => {
                    let state = if status.success() {
                        TaskState::Done
                    } else {
                        TaskState::Failed
                    };
                    runner.finish(&id, state, status.code(), "");
                }
                Err(error) => runner.finish(&id, TaskState::Failed, None, &format!("{error}\n")),
            }
        });
    }

    fn append(&self, id: &str, text: &str) {
        let mut inner = self.inner.lock().unwrap();
        let Some(entry) = inner.tasks.get_mut(id) else {
            return;
        };
        entry.info.output.push_str(text);
        keep_tail(&mut entry.info.output);
        if entry.info.kind == TaskKind::Dev && entry.info.url.is_none() {
            entry.info.url = LOCAL_URL
                .captures(&entry.info.output)
                .map(|c| c[1].to_string());
        }
        inner.pending.insert(id.to_string());
    }

    fn finish(&self, id: &str, state: TaskState, code: Option<i32>, text: &str) {
        let mut inner = self.inner.lock().unwrap();
        let Some(entry) = inner.tasks.get_mut(id) else {
            return;
        };
        entry.info.output.push_str(text);
        keep_tail(&mut entry.info.output);
        // A stopped task stays stopped: its exit code is the signal's.
        if entry.info.state == TaskState::Running {
            entry.info.state = state;
            entry.info.ended_at = Some(now());
            entry.info.exit_code = code;
        }
        inner.pending.insert(id.to_string());
    }
}

/// The dev server writes its address to .blacklight/dev-server.json once it listens.
fn dev_server_url(cwd: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(cwd.join(".blacklight/dev-server.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value.get("url")?.as_str().map(String::from)
}

fn kill_tree(pid: u32) {
    // The child leads its own process group (process_group(0) above): signalling the negative pid
    // reaches it and everything it started. A direct call, not the `kill` program, whose argument
    // parsing differs between systems (procps reads `kill -TERM -<pgid>` as our own group).
    #[cfg(unix)]
    if let Ok(pgid) = i32::try_from(pid) {
        if pgid > 1 {
            // SAFETY: kill() only sends a signal; a group that is gone gives ESRCH.
            unsafe { libc::kill(-pgid, libc::SIGTERM) };
        }
    }
    #[cfg(windows)]
    {
        let env: Env = std::env::vars().collect();
        let _ = command(
            "taskkill",
            &["/pid".into(), pid.to_string(), "/T".into(), "/F".into()],
            &env,
        )
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn runner() -> (TaskRunner, mpsc::Receiver<TaskInfo>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let emit: Emit = Arc::new(move |t| {
            let _ = tx.lock().unwrap().send(t);
        });
        (
            TaskRunner::new(emit, Arc::new(|| std::env::vars().collect())),
            rx,
        )
    }

    fn spec(kind: TaskKind, program: &str, args: &[&str]) -> TaskSpec {
        TaskSpec {
            project_id: "p".into(),
            kind,
            arg: None,
            cwd: std::env::temp_dir(),
            program: program.into(),
            args: args.iter().map(|a| a.to_string()).collect(),
        }
    }

    #[test]
    fn runs_and_keeps_the_output() {
        let (runner, rx) = runner();
        let task = runner.start(spec(
            TaskKind::Doctor,
            "sh",
            &[
                "-c",
                "printf '\\033[32mok\\033[0m\\n'; echo err >&2; exit 3",
            ],
        ));
        assert_eq!(
            task.command,
            "sh -c 'printf '\\''\\033[32mok\\033[0m\\n'\\''; echo err >&2; exit 3'"
        );
        let done = runner.wait(&task.id).unwrap();
        assert_eq!(done.state, TaskState::Failed);
        assert_eq!(done.exit_code, Some(3));
        assert!(
            done.output.contains("ok\n") && done.output.contains("err"),
            "{:?}",
            done.output
        );
        assert!(!done.output.contains('\x1b'));
        let last = rx.iter().find(|t| t.state != TaskState::Running).unwrap();
        assert_eq!(last.id, task.id);
    }

    #[test]
    fn stop_ends_the_whole_tree() {
        let (runner, _rx) = runner();
        let task = runner.start(spec(
            TaskKind::Dev,
            "sh",
            &[
                "-c",
                "echo 'Local:   http://localhost:5173/'; sleep 37.25 & wait",
            ],
        ));
        let same = runner.start(spec(TaskKind::Dev, "sh", &["-c", "true"]));
        assert_eq!(same.id, task.id, "one dev server per project");
        for _ in 0..50 {
            if runner.get(&task.id).unwrap().url.is_some() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(
            runner.get(&task.id).unwrap().url.as_deref(),
            Some("http://localhost:5173/")
        );
        runner.stop(&task.id);
        let done = runner.wait(&task.id).unwrap();
        assert_eq!(done.state, TaskState::Stopped);
        // The grandchild (`sleep`) goes too, not only the shell.
        let alive = || {
            std::process::Command::new("pgrep")
                .args(["-f", "sleep 37.25"])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        };
        let mut gone = false;
        for _ in 0..100 {
            if !alive() {
                gone = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(gone, "sleep survived Stop");
    }

    #[test]
    fn a_missing_program_fails_with_a_hint() {
        let (runner, _rx) = runner();
        let task = runner.start(spec(TaskKind::Install, "no-such-program-blacklight", &[]));
        assert_eq!(task.state, TaskState::Failed);
        assert!(task.output.contains("was not found"));
    }

    #[test]
    fn plain_text() {
        assert_eq!(
            plain("\x1b[1;31mred\x1b[0m\r\n50%\r100%\n"),
            "red\r\n50%\n100%\n"
        );
    }
}
