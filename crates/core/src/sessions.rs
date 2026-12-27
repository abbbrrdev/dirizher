use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Deserialize;

use crate::agents::{AgentKind, Launch, command_line, user_shell};
use crate::hooks::{HookFiles, Limits, parse_ask, parse_edits, parse_limits, user_statusline};
use crate::status::{Activity, Status, parse_hook};
use crate::{Error, Result};

#[derive(Debug)]
pub enum Event {
    Output { id: u32, data: Vec<u8> },
    Status { id: u32, status: Status },
    Ask { id: u32, tool: String, detail: String },
    Edit { id: u32, path: String },
    Limits(Limits),
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct SpawnRequest {
    /// Назначает интерфейс: так вывод не потеряется до ответа на запрос.
    pub id: u32,
    pub kind: Option<AgentKind>,
    pub cwd: PathBuf,
    pub model: Option<String>,
    /// Первая задача агенту.
    pub prompt: Option<String>,
    /// Общие правила проекта.
    pub memory: Option<String>,
    /// Команда для обычного терминала (например, сервер).
    pub command: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

struct Watched {
    files: HookFiles,
    state_seen: Option<SystemTime>,
    ask_seen: Option<SystemTime>,
    limits_seen: Option<SystemTime>,
    edits_read: u64,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    activity: Activity,
    watched: Option<Watched>,
    hook: Option<Status>,
    status: Status,
}

type Sink = Arc<dyn Fn(Event) + Send + Sync>;
type Map = Arc<Mutex<HashMap<u32, Session>>>;

pub struct Sessions {
    map: Map,
    sink: Sink,
    dir: PathBuf,
}

fn lock(map: &Map) -> MutexGuard<'_, HashMap<u32, Session>> {
    map.lock().unwrap_or_else(|e| e.into_inner())
}

fn pty<E: std::fmt::Display>(e: E) -> Error {
    Error::Pty(e.to_string())
}

impl Sessions {
    pub fn new(sink: impl Fn(Event) + Send + Sync + 'static) -> Result<Self> {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("dirizher-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        let sessions = Self { map: Map::default(), sink: Arc::new(sink), dir };
        sessions.watch();
        Ok(sessions)
    }

    pub fn spawn(&self, req: SpawnRequest) -> Result<()> {
        if !req.cwd.is_dir() {
            return Err(Error::NoFolder(req.cwd.display().to_string()));
        }
        let kind = req.kind.unwrap_or(AgentKind::Shell);
        let watched = (kind == AgentKind::Claude)
            .then(|| -> Result<Watched> {
                let files = HookFiles::new(&self.dir, req.id);
                let json = files.settings_json(user_statusline(&req.cwd).as_deref());
                std::fs::write(&files.settings, json.to_string())?;
                Ok(Watched { files, state_seen: None, ask_seen: None, limits_seen: None, edits_read: 0 })
            })
            .transpose()?;
        let memory = req.memory.as_deref().filter(|m| !m.trim().is_empty());
        let prompt = req.prompt.as_deref().filter(|m| !m.trim().is_empty());
        let line = command_line(Launch {
            kind,
            model: req.model.as_deref(),
            settings: watched.as_ref().map(|w| w.files.settings.as_path()),
            has_prompt: prompt.is_some(),
            has_memory: memory.is_some(),
        })?;
        let line = line.or_else(|| req.command.clone());

        let mut cmd = CommandBuilder::new(user_shell());
        cmd.args(["-l", "-i"]);
        if let Some(line) = &line {
            cmd.args(["-c", line]);
        }
        cmd.cwd(&req.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }
        if let Some(p) = prompt {
            cmd.env("DIRIZHER_PROMPT", p);
        }
        if let Some(m) = memory {
            cmd.env("DIRIZHER_MEMORY", m);
        }

        let pair = native_pty_system().openpty(size(req.cols, req.rows)).map_err(pty)?;
        let mut child = pair.slave.spawn_command(cmd).map_err(pty)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(pty)?;
        let session = Session {
            writer: pair.master.take_writer().map_err(pty)?,
            killer: child.clone_killer(),
            master: pair.master,
            activity: Activity::new(),
            watched,
            hook: None,
            status: Status::Starting,
        };
        lock(&self.map).insert(req.id, session);

        let (map, sink, id) = (self.map.clone(), self.sink.clone(), req.id);
        thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if let Some(s) = lock(&map).get_mut(&id) {
                    s.activity.output(Instant::now());
                }
                sink(Event::Output { id, data: buf[..n].to_vec() });
            }
            let _ = child.wait();
            if lock(&map).remove(&id).is_some() {
                sink(Event::Status { id, status: Status::Exited });
            }
        });
        Ok(())
    }

    pub fn write(&self, id: u32, data: &str) -> Result<()> {
        let mut map = lock(&self.map);
        let s = map.get_mut(&id).ok_or(Error::NoSession)?;
        s.activity.last_input = Some(Instant::now());
        // человек ответил на вопрос агента
        if s.hook == Some(Status::Waiting) && (data.contains('\r') || matches!(data, "1" | "2" | "3" | "\x1b")) {
            s.hook = Some(if data == "\x1b" { Status::Idle } else { Status::Working });
            s.activity.last_output = Some(Instant::now());
        }
        s.writer.write_all(data.as_bytes())?;
        s.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<()> {
        let map = lock(&self.map);
        let s = map.get(&id).ok_or(Error::NoSession)?;
        s.master.resize(size(cols, rows)).map_err(pty)
    }

    pub fn close(&self, id: u32) {
        // убираем из списка до kill, чтобы интерфейс не получил «вышел» на закрытый агент
        let session = lock(&self.map).remove(&id);
        if let Some(mut s) = session {
            let _ = s.killer.kill();
        }
    }

    pub fn close_all(&self) {
        let all: Vec<Session> = lock(&self.map).drain().map(|(_, s)| s).collect();
        for mut s in all {
            let _ = s.killer.kill();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }

    fn watch(&self) {
        let (map, sink) = (self.map.clone(), self.sink.clone());
        thread::spawn(move || {
            loop {
                thread::sleep(Duration::from_millis(400));
                let now = Instant::now();
                let mut events = Vec::new();
                for (&id, s) in lock(&map).iter_mut() {
                    poll(id, s, now, &mut events);
                }
                events.into_iter().for_each(|e| sink(e));
            }
        });
    }
}

/// Читает файл, только если он изменился.
fn changed(path: &Path, seen: &mut Option<SystemTime>) -> Option<String> {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    if Some(modified) == *seen {
        return None;
    }
    let text = std::fs::read_to_string(path).ok().filter(|t| !t.is_empty())?;
    *seen = Some(modified);
    Some(text)
}

fn poll(id: u32, s: &mut Session, now: Instant, events: &mut Vec<Event>) {
    if let Some(w) = &mut s.watched {
        if let Some((tool, detail)) = changed(&w.files.ask, &mut w.ask_seen).and_then(|t| parse_ask(&t)) {
            events.push(Event::Ask { id, tool, detail });
        }
        if let Some(h) = changed(&w.files.state, &mut w.state_seen).and_then(|t| parse_hook(&t)) {
            s.hook = Some(h);
            // только что начал работать: отсчёт тишины заново
            if h == Status::Working {
                s.activity.last_output = Some(now);
            }
        }
        if let Some(l) = changed(&w.files.limits, &mut w.limits_seen).and_then(|t| parse_limits(&t)) {
            events.push(Event::Limits(l));
        }
        if let Ok(mut f) = std::fs::File::open(&w.files.edits) {
            let mut new = Vec::new();
            if f.seek(SeekFrom::Start(w.edits_read)).is_ok() && f.read_to_end(&mut new).is_ok() {
                let (paths, used) = parse_edits(&new);
                w.edits_read += used as u64;
                events.extend(paths.into_iter().map(|path| Event::Edit { id, path }));
            }
        }
    }
    let status = match s.hook {
        // прерывание по Esc не вызывает hook Stop
        Some(Status::Working) if s.activity.stalled(now) => Status::Idle,
        Some(h) => h,
        None => s.activity.guess(now),
    };
    if status != s.status {
        s.status = status;
        events.push(Event::Status { id, status });
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn run(command: Option<&str>, input: Option<&str>) -> String {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sessions = Sessions::new(move |e| drop(tx.lock().unwrap().send(e))).unwrap();
        sessions
            .spawn(SpawnRequest { id: 1, cwd: std::env::temp_dir(), command: command.map(String::from), cols: 80, rows: 24, ..Default::default() })
            .unwrap();
        if let Some(i) = input {
            sessions.write(1, i).unwrap();
        }
        let mut out = Vec::new();
        loop {
            match rx.recv_timeout(Duration::from_secs(20)).expect("нет событий") {
                Event::Output { data, .. } => out.extend(data),
                Event::Status { status: Status::Exited, .. } => break,
                _ => {}
            }
        }
        assert!(sessions.write(1, "x").is_err());
        sessions.close_all();
        String::from_utf8_lossy(&out).into_owned()
    }

    #[test]
    fn shell_accepts_input_and_exits() {
        assert!(run(None, Some("echo при$((40+2))вет; exit\r")).contains("при42вет"));
    }

    #[test]
    fn runs_a_given_command() {
        assert!(run(Some("echo сервер-$((1+1))"), None).contains("сервер-2"));
    }
}
