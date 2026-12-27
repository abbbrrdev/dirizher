//! Claude Code сам сообщает, что делает: через hooks и строку статуса.
//! Настройки добавляются только на время сессии и файлы пользователя не меняют.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Value, json};

use crate::agents::quote;

pub(crate) struct HookFiles {
    pub state: PathBuf,
    pub ask: PathBuf,
    pub edits: PathBuf,
    pub limits: PathBuf,
    pub settings: PathBuf,
}

impl HookFiles {
    pub fn new(dir: &Path, id: u32) -> Self {
        let f = |ext: &str| dir.join(format!("{id}.{ext}"));
        Self { state: f("state"), ask: f("ask"), edits: f("edits"), limits: f("limits"), settings: f("json") }
    }

    pub fn settings_json(&self, user_statusline: Option<&str>) -> Value {
        let q = |p: &Path| quote(&p.to_string_lossy());
        let (state, ask, edits, limits) = (q(&self.state), q(&self.ask), q(&self.edits), q(&self.limits));
        let entry = |cmd: String, matcher: Option<&str>| {
            let mut e = json!({"hooks": [{"type": "command", "command": cmd}]});
            if let Some(m) = matcher {
                e["matcher"] = json!(m);
            }
            e
        };
        let word = |w: &str| format!("printf {w} > {state}");
        // своя строка статуса пользователя продолжает работать
        let status = match user_statusline {
            Some(cmd) => format!("tee {limits} | ( {cmd} )"),
            None => format!("cat > {limits}; printf 'Дирижёр'"),
        };
        json!({
            "statusLine": {"type": "command", "command": status},
            "hooks": {
                "SessionStart": [entry(word("idle"), None)],
                "UserPromptSubmit": [entry(word("working"), None)],
                "PreToolUse": [entry(word("working"), Some("*"))],
                "PostToolUse": [
                    entry(word("working"), Some("*")),
                    entry(format!("{{ cat; echo; }} >> {edits}"), Some("Edit|Write|MultiEdit|NotebookEdit")),
                ],
                "PermissionRequest": [entry(format!("cat > {ask}; printf waiting > {state}"), Some("*"))],
                "Notification": [entry(word("waiting"), Some("permission_prompt|elicitation_dialog"))],
                "Stop": [entry(word("done"), None)],
            }
        })
    }
}

/// Команда строки статуса из настроек пользователя, если она есть.
pub(crate) fn user_statusline(project: &Path) -> Option<String> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    [
        project.join(".claude/settings.local.json"),
        project.join(".claude/settings.json"),
        home.join(".claude/settings.json"),
    ]
    .iter()
    .find_map(|p| {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(p).ok()?).ok()?;
        v["statusLine"]["command"].as_str().map(String::from)
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Window {
    pub used: f64,
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Limits {
    pub five_hour: Option<Window>,
    pub seven_day: Option<Window>,
    pub context: Option<f64>,
}

pub(crate) fn parse_limits(text: &str) -> Option<Limits> {
    let v: Value = serde_json::from_str(text).ok()?;
    let window = |name: &str| {
        let w = &v["rate_limits"][name];
        Some(Window { used: w["used_percentage"].as_f64()?, resets_at: w["resets_at"].as_i64() })
    };
    let l = Limits {
        five_hour: window("five_hour"),
        seven_day: window("seven_day"),
        context: v["context_window"]["used_percentage"].as_f64(),
    };
    (l != Limits::default()).then_some(l)
}

/// Что именно просит разрешить агент.
pub(crate) fn parse_ask(text: &str) -> Option<(String, String)> {
    let v: Value = serde_json::from_str(text).ok()?;
    let tool = v["tool_name"].as_str()?.to_string();
    let input = &v["tool_input"];
    let detail = ["command", "file_path", "url", "pattern"]
        .iter()
        .find_map(|k| input[k].as_str())
        .map(String::from)
        .unwrap_or_else(|| input.to_string());
    Some((tool, detail.chars().take(300).collect()))
}

/// Пути из записей PostToolUse. Возвращает и число разобранных байт:
/// недописанная запись будет прочитана в следующий раз.
pub(crate) fn parse_edits(bytes: &[u8]) -> (Vec<String>, usize) {
    let mut stream = serde_json::Deserializer::from_slice(bytes).into_iter::<Value>();
    let (mut paths, mut used) = (Vec::new(), 0);
    while let Some(Ok(v)) = stream.next() {
        used = stream.byte_offset();
        let input = &v["tool_input"];
        if let Some(p) = input["file_path"].as_str().or(input["notebook_path"].as_str()) {
            paths.push(p.to_string());
        }
    }
    (paths, used)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_limits_edits_and_ask() {
        let l = parse_limits(r#"{"rate_limits":{"five_hour":{"used_percentage":42.5,"resets_at":100}},"context_window":{"used_percentage":8}}"#).unwrap();
        assert_eq!(l.five_hour, Some(Window { used: 42.5, resets_at: Some(100) }));
        assert_eq!(l.seven_day, None);
        assert_eq!(parse_limits(r#"{"model":{}}"#), None);
        let data = b"{\"tool_input\":{\"file_path\":\"/a\"}}\n{\"tool_in";
        let (p, used) = parse_edits(data);
        assert_eq!(p, vec!["/a"]);
        assert!(used < data.len());
        assert_eq!(parse_ask(r#"{"tool_name":"Bash","tool_input":{"command":"npm i"}}"#), Some(("Bash".into(), "npm i".into())));
    }

    #[test]
    fn keeps_user_statusline() {
        let f = HookFiles::new(Path::new("/tmp/a b"), 1);
        let v = f.settings_json(Some("my-line"));
        assert!(v["statusLine"]["command"].as_str().unwrap().contains("tee '/tmp/a b/1.limits' | ( my-line )"));
    }
}
