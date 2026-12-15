//! The environment the hub runs commands in. Started from a desktop launcher (not a terminal), the
//! hub gets a short PATH without nvm's Node, pnpm or `code`: on macOS and Linux it asks the login
//! shell for its PATH once, as a terminal would have it.
use crate::types::ToolStatus;
use std::collections::HashMap;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

pub type Env = HashMap<String, String>;

static SHELL_ENV: OnceLock<Env> = OnceLock::new();

/// The process environment with the login shell's PATH (read once).
pub fn shell_env() -> Env {
    SHELL_ENV
        .get_or_init(|| {
            let mut env: Env = std::env::vars().collect();
            if cfg!(windows) {
                return env;
            }
            let shell = std::env::var("SHELL").unwrap_or_else(|_| {
                if cfg!(target_os = "macos") {
                    "/bin/zsh"
                } else {
                    "/bin/bash"
                }
                .into()
            });
            let marker = "__BLACKLIGHT_PATH__";
            let out = Command::new(shell)
                .args(["-ilc", &format!("printf '{marker}%s{marker}' \"$PATH\"")])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output();
            if let Ok(out) = out {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Some(path) = text.split(marker).nth(1).filter(|p| !p.is_empty()) {
                    env.insert("PATH".into(), path.to_string());
                }
            }
            env
        })
        .clone()
}

/// A command for a program found in PATH. On Windows, pnpm, npx and code are .cmd scripts that
/// only `cmd` runs, and no console window may open.
pub fn command(program: &str, args: &[String], env: &Env) -> Command {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(program).args(args);
        c
    } else {
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    cmd.env_clear().envs(env);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// First line of `program --version`, or `None` when it does not run.
fn version_of(program: &str, env: &Env) -> Option<String> {
    let out = command(program, &["--version".into()], env)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().next()?.trim();
    let line = line.strip_prefix("git version ").unwrap_or(line);
    Some(line.trim_start_matches('v').to_string()).filter(|l| !l.is_empty())
}

/// The programs projects need, with their versions.
pub fn tool_status(env: &Env) -> ToolStatus {
    ToolStatus {
        node: version_of("node", env),
        pnpm: version_of("pnpm", env),
        git: version_of("git", env),
        code: version_of("code", env),
    }
}
