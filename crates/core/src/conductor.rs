//! Дирижёр: спрашивает Claude Code пользователя и достаёт из ответа JSON.

use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::agents::shell_command;
use crate::{Error, Result};

/// Запрос уходит через stdin: он бывает длиннее, чем помещается в аргумент.
pub fn ask(dir: &Path, prompt: &str) -> Result<Value> {
    if prompt.trim().is_empty() {
        return Err(Error::Msg("пустой запрос".into()));
    }
    // дирижёр только советует: менять проект ему нельзя
    let mut child = shell_command("exec claude -p --disallowedTools Edit Write NotebookEdit Bash")
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let no_pipe = || Error::Msg("нет связи с claude".into());
    let mut input = child.stdin.take().ok_or_else(no_pipe)?;
    let mut output = child.stdout.take().ok_or_else(no_pipe)?;
    let prompt = prompt.to_owned();
    thread::spawn(move || {
        let _ = input.write_all(prompt.as_bytes());
    });
    let reader = thread::spawn(move || {
        let mut s = String::new();
        let _ = output.read_to_string(&mut s);
        s
    });
    let start = Instant::now();
    while child.try_wait()?.is_none() {
        if start.elapsed() > Duration::from_secs(180) {
            let _ = child.kill();
            return Err(Error::Msg("Claude не ответил за 3 минуты".into()));
        }
        thread::sleep(Duration::from_millis(200));
    }
    let text = reader.join().unwrap_or_default();
    object(&text).ok_or_else(|| {
        let head: String = text.trim().chars().take(300).collect();
        Error::Msg(if head.is_empty() { "Claude не ответил. Проверьте, что вы вошли в claude.".into() } else { head })
    })
}

/// Ответ может быть обёрнут в пояснения или блок кода.
fn object(text: &str) -> Option<Value> {
    let (start, end) = (text.find('{')?, text.rfind('}')?);
    serde_json::from_str::<Value>(text.get(start..=end)?).ok().filter(Value::is_object)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_json_out_of_prose() {
        let out = "Вот план:\n```json\n{\"reply\":\"ок\",\"tasks\":[{\"agent\":\"claude\"}]}\n```";
        assert_eq!(object(out).unwrap()["reply"], "ок");
        assert!(object("не знаю").is_none());
        assert!(object("} {").is_none());
    }
}
