//! Движок: запускает агентов в псевдотерминалах и следит за ними.
//! Не зависит от Tauri, поэтому позже его можно перенести на сервер.

mod agents;
pub mod conductor;
pub mod data;
pub mod files;
pub mod git;
mod hooks;
mod sessions;
mod status;

pub use agents::{AgentKind, Detected, detect};
pub use hooks::{Limits, Window};
pub use sessions::{Event, Sessions, SpawnRequest};
pub use status::Status;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("ошибка терминала: {0}")]
    Pty(String),
    #[error("ошибка ввода-вывода: {0}")]
    Io(#[from] std::io::Error),
    #[error("папка не найдена: {0}")]
    NoFolder(String),
    #[error("недопустимое имя модели")]
    BadModel,
    #[error("агент уже закрыт")]
    NoSession,
    #[error("{0}")]
    Msg(String),
}

pub type Result<T> = std::result::Result<T, Error>;
