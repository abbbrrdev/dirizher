#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use conductor_core::{Detected, Event, Sessions, SpawnRequest, conductor, data, files, git};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct App {
    sessions: Sessions,
    root: Mutex<Option<PathBuf>>,
}

impl App {
    fn root(&self) -> Result<PathBuf, String> {
        self.root.lock().map_err(|e| e.to_string())?.clone().ok_or_else(|| "сначала откройте папку проекта".into())
    }
}

type Cmd<T> = Result<T, String>;

fn s<T>(r: conductor_core::Result<T>) -> Cmd<T> {
    r.map_err(|e| e.to_string())
}

fn payload(event: Event) -> Value {
    match event {
        Event::Output { id, data } => {
            json!({"type": "output", "id": id, "data": base64::engine::general_purpose::STANDARD.encode(data)})
        }
        Event::Status { id, status } => json!({"type": "status", "id": id, "status": status}),
        Event::Ask { id, tool, detail } => json!({"type": "ask", "id": id, "tool": tool, "detail": detail}),
        Event::Edit { id, path } => json!({"type": "edit", "id": id, "path": path}),
        Event::Limits(limits) => json!({"type": "limits", "limits": limits}),
    }
}

#[tauri::command(async)]
fn detect() -> Detected {
    conductor_core::detect()
}

#[derive(Serialize)]
struct Project {
    path: String,
    name: String,
}

/// Папку можно передать при запуске: `dirizher ~/code/app`.
#[tauri::command]
fn launch_dir() -> Option<String> {
    // пустая строка: новое окно, последний проект не открываем
    std::env::args().nth(1).filter(|a| a == NEW_WINDOW || Path::new(a).is_dir()).map(|a| if a == NEW_WINDOW { String::new() } else { a })
}

const NEW_WINDOW: &str = "--new-window";

/// У каждого окна свой проект и свои агенты, поэтому это отдельный процесс.
#[tauri::command]
fn new_window() -> Cmd<()> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut child = std::process::Command::new(exe).arg(NEW_WINDOW).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// Строка меню macOS: стандартная, но с нашим разделом «Файл».
fn file_menu(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str, keys: &str| MenuItem::with_id(app, id, text, true, Some(keys));
    let file = Submenu::with_items(
        app,
        "Файл",
        true,
        &[
            &item("folder", "Открыть папку…", "CmdOrCtrl+O")?,
            &item("file", "Открыть файл…", "CmdOrCtrl+Shift+O")?,
            &item("window", "Новое окно", "CmdOrCtrl+Shift+N")?,
            &PredefinedMenuItem::separator(app)?,
            &item("settings", "Настройки…", "CmdOrCtrl+,")?,
            &item("close", "Закрыть папку", "CmdOrCtrl+Shift+W")?,
            &PredefinedMenuItem::close_window(app, Some("Закрыть окно"))?,
        ],
    )?;
    let menu = Menu::default(app)?;
    for old in menu.items()? {
        if old.as_submenu().is_some_and(|m| m.text().is_ok_and(|t| t == "File")) {
            menu.remove(&old)?;
        }
    }
    menu.insert(&file, 1)?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let _ = app.emit_to("main", "menu", event.id().as_ref());
    });
    Ok(())
}

#[tauri::command(async)]
fn open_project(app: State<App>, path: PathBuf) -> Cmd<Project> {
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.is_dir() {
        return Err("это не папка".into());
    }
    files::hide_own_folder(&path);
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "/".into());
    *app.root.lock().map_err(|e| e.to_string())? = Some(path.clone());
    Ok(Project { path: path.display().to_string(), name })
}

#[tauri::command(async)]
fn spawn(app: State<App>, mut req: SpawnRequest) -> Cmd<()> {
    if req.cwd.as_os_str().is_empty() {
        req.cwd = app.root()?;
    }
    s(app.sessions.spawn(req))
}

// ввод идёт по порядку, поэтому команда синхронная
#[tauri::command]
fn write(app: State<App>, id: u32, data: String) -> Cmd<()> {
    s(app.sessions.write(id, &data))
}

#[tauri::command]
fn resize(app: State<App>, id: u32, cols: u16, rows: u16) -> Cmd<()> {
    s(app.sessions.resize(id, cols, rows))
}

#[tauri::command]
fn close(app: State<App>, id: u32) {
    app.sessions.close(id);
}

#[tauri::command(async)]
fn git_info(app: State<App>) -> Cmd<Option<git::GitInfo>> {
    Ok(git::info(&app.root()?))
}

#[tauri::command(async)]
fn git_log(app: State<App>) -> Cmd<Vec<git::Commit>> {
    s(git::log(&app.root()?))
}

#[tauri::command(async)]
fn git_branches(app: State<App>) -> Cmd<Vec<git::Branch>> {
    s(git::branches(&app.root()?))
}

#[tauri::command(async)]
fn git_action(app: State<App>, action: String, arg: String) -> Cmd<String> {
    let dir = app.root()?;
    s(match action.as_str() {
        "show" => git::show(&dir, &arg),
        "diff" => git::diff(&dir, &arg),
        "commit" => git::commit_all(&dir, &arg),
        "push" => git::push(&dir),
        "switch" => git::switch(&dir, &arg),
        "merge" => git::merge(&dir, &arg),
        "restore" => git::restore(&dir, &arg),
        _ => return Err("неизвестное действие".into()),
    })
}

#[tauri::command(async)]
fn copy_add(app: State<App>, name: String) -> Cmd<String> {
    s(git::add_worktree(&app.root()?, &name)).map(|p| p.display().to_string())
}

#[tauri::command(async)]
fn copy_diff(app: State<App>, copy: PathBuf) -> Cmd<String> {
    s(git::worktree_diff(&app.root()?, &copy))
}

#[tauri::command(async)]
fn copy_take(app: State<App>, copy: PathBuf, name: String) -> Cmd<()> {
    s(git::take_worktree(&app.root()?, &copy, &name))
}

#[tauri::command(async)]
fn copy_remove(app: State<App>, copy: PathBuf, name: String) -> Cmd<()> {
    s(git::remove_worktree(&app.root()?, &copy, &name))
}

#[tauri::command(async)]
fn tree(app: State<App>) -> Cmd<Vec<files::Entry>> {
    Ok(files::tree(&app.root()?))
}

#[tauri::command(async)]
fn read_file(app: State<App>, path: String) -> Cmd<String> {
    s(files::read(&app.root()?, &path))
}

#[tauri::command(async)]
fn read_bytes(app: State<App>, path: String) -> Cmd<tauri::ipc::Response> {
    s(files::read_bytes(&app.root()?, &path).map(tauri::ipc::Response::new))
}

#[tauri::command(async)]
fn reveal_file(app: State<App>, path: String) -> Cmd<()> {
    s(files::reveal(&app.root()?, &path))
}

#[tauri::command(async)]
fn write_file(app: State<App>, path: String, text: String) -> Cmd<()> {
    s(files::write(&app.root()?, &path, &text))
}

#[tauri::command(async)]
fn conduct(app: State<App>, prompt: String) -> Cmd<serde_json::Value> {
    s(conductor::ask(&app.root()?, &prompt))
}

#[tauri::command(async)]
fn data_add(app: State<App>, paths: Vec<PathBuf>) -> Cmd<()> {
    let root = app.root()?;
    paths.iter().try_for_each(|p| s(data::add(&root, p)))
}

#[tauri::command(async)]
fn data_list(app: State<App>) -> Cmd<Vec<data::DataFile>> {
    Ok(data::list(&app.root()?))
}

#[tauri::command(async)]
fn data_build(app: State<App>) -> Cmd<(String, usize)> {
    s(data::build(&app.root()?))
}

/// Отвечает ли локальный порт, и за сколько миллисекунд.
#[tauri::command(async)]
fn ping(port: u16) -> Option<u64> {
    let start = Instant::now();
    ["127.0.0.1", "[::1]"].iter().find_map(|host| {
        let addr: SocketAddr = format!("{host}:{port}").parse().ok()?;
        TcpStream::connect_timeout(&addr, Duration::from_millis(400)).ok()?;
        Some(start.elapsed().as_millis() as u64)
    })
}

#[tauri::command(async)]
fn island(handle: AppHandle, show: bool) -> Cmd<()> {
    match (handle.get_webview_window("island"), show) {
        (Some(w), false) => w.close().map_err(|e| e.to_string()),
        (None, true) => {
            const WIDTH: f64 = 460.0;
            let x = handle
                .primary_monitor()
                .ok()
                .flatten()
                .map(|m| (m.size().width as f64 / m.scale_factor() - WIDTH) / 2.0)
                .unwrap_or(200.0);
            WebviewWindowBuilder::new(&handle, "island", WebviewUrl::App(Path::new("index.html#island").into()))
                .title("Дирижёр")
                .inner_size(WIDTH, 56.0)
                .position(x, 6.0)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .skip_taskbar(true)
                .focused(false)
                .build()
                .map(drop)
                .map_err(|e| e.to_string())
        }
        _ => Ok(()),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let sessions = Sessions::new(move |e| {
                let _ = handle.emit_to("main", "engine", payload(e));
            })?;
            app.manage(App { sessions, root: Mutex::new(None) });
            if cfg!(target_os = "macos") {
                file_menu(app.handle())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect, launch_dir, new_window, open_project, spawn, write, resize, close, git_info, git_log, git_branches, git_action,
            copy_add, copy_diff, copy_take, copy_remove, tree, read_file, read_bytes, reveal_file, write_file, conduct, data_add,
            data_list, data_build, ping, island
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .build(tauri::generate_context!())
        .expect("не удалось запустить приложение")
        .run(|handle, event| {
            if matches!(event, RunEvent::Exit)
                && let Some(app) = handle.try_state::<App>()
            {
                app.sessions.close_all();
            }
        });
}
