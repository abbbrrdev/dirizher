use std::path::Path;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    Claude,
    Codex,
    Gemini,
    Ollama,
    Shell,
}

#[derive(Debug, Default, Serialize)]
pub struct Detected {
    pub claude: bool,
    pub codex: bool,
    pub gemini: bool,
    pub ollama: bool,
    pub ollama_models: Vec<String>,
}

pub(crate) fn user_shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
}

/// Приложение из Finder не видит PATH из терминала, поэтому всё идёт через оболочку.
pub(crate) fn shell_command(script: &str) -> Command {
    let mut c = Command::new(user_shell());
    c.args(["-l", "-i", "-c", script]).stdin(Stdio::null());
    c
}

fn stdout_of(script: &str) -> String {
    shell_command(script)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default()
}

pub fn detect() -> Detected {
    let out = stdout_of(
        "for c in claude codex gemini ollama; do command -v $c >/dev/null 2>&1 && echo __found__$c; done",
    );
    let has = |name: &str| out.lines().any(|l| l.trim() == format!("__found__{name}"));
    let mut found = Detected {
        claude: has("claude"),
        codex: has("codex"),
        gemini: has("gemini"),
        ollama: has("ollama"),
        ollama_models: Vec::new(),
    };
    if found.ollama {
        found.ollama_models = parse_models(&stdout_of("echo __list__; ollama list"));
    }
    found
}

fn parse_models(out: &str) -> Vec<String> {
    out.lines()
        .skip_while(|l| l.trim() != "__list__")
        .skip(1)
        .filter_map(|l| l.split_whitespace().next())
        .filter(|m| *m != "NAME" && valid_model(m))
        .map(String::from)
        .collect()
}

fn valid_model(m: &str) -> bool {
    !m.is_empty()
        && !m.starts_with('-')
        && m.chars().all(|c| c.is_ascii_alphanumeric() || "._:/-".contains(c))
}

pub(crate) fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

pub(crate) struct Launch<'a> {
    pub kind: AgentKind,
    pub model: Option<&'a str>,
    pub settings: Option<&'a Path>,
    pub has_prompt: bool,
    pub has_memory: bool,
}

/// Строка для оболочки. Задача и правила передаются через переменные окружения,
/// поэтому их текст никогда не разбирается как команда.
pub(crate) fn command_line(l: Launch) -> Result<Option<String>> {
    let prompt = if l.has_prompt { " \"$DIRIZHER_PROMPT\"" } else { "" };
    Ok(match l.kind {
        AgentKind::Claude => {
            let mut s = String::from("exec claude");
            if let Some(p) = l.settings {
                s += &format!(" --settings {}", quote(&p.to_string_lossy()));
            }
            if l.has_memory {
                s += " --append-system-prompt \"$DIRIZHER_MEMORY\"";
            }
            Some(s + prompt)
        }
        AgentKind::Codex => Some(format!("exec codex{prompt}")),
        AgentKind::Gemini => Some(if l.has_prompt {
            "exec gemini -i \"$DIRIZHER_PROMPT\"".into()
        } else {
            "exec gemini".into()
        }),
        AgentKind::Ollama => {
            let model = l.model.filter(|m| valid_model(m)).ok_or(Error::BadModel)?;
            Some(format!("exec ollama run {model}"))
        }
        AgentKind::Shell => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(kind: AgentKind, model: Option<&str>) -> Result<Option<String>> {
        command_line(Launch { kind, model, settings: None, has_prompt: true, has_memory: true })
    }

    #[test]
    fn rejects_shell_injection_in_model() {
        for bad in ["a; rm -rf ~", "$(id)", "-x", ""] {
            assert!(line(AgentKind::Ollama, Some(bad)).is_err(), "{bad}");
        }
        assert!(line(AgentKind::Ollama, Some("qwen2.5:7b")).is_ok());
    }

    #[test]
    fn prompt_is_passed_by_variable() {
        assert!(line(AgentKind::Claude, None).unwrap().unwrap().ends_with("\"$DIRIZHER_PROMPT\""));
        assert_eq!(line(AgentKind::Shell, None).unwrap(), None);
    }

    #[test]
    fn parses_ollama_list_after_marker() {
        let out = "шум из .zshrc\n__list__\nNAME ID SIZE\nqwen:7b abc 4GB\n";
        assert_eq!(parse_models(out), vec!["qwen:7b"]);
    }
}
