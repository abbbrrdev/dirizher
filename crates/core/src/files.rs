use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::{Error, Result};

#[derive(Debug, Serialize)]
pub struct Entry {
    pub path: String,
    pub dir: bool,
}

const SKIP: &[&str] = &[".git", "node_modules", "target", "build", "dist", ".dart_tool", ".next", "Pods", ".gradle", ".DS_Store", ".dirizher"];
const LIMIT: usize = 3000;

pub fn tree(root: &Path) -> Vec<Entry> {
    let mut out = Vec::new();
    walk(root, root, 0, &mut out);
    out
}

fn walk(root: &Path, dir: &Path, depth: u8, out: &mut Vec<Entry>) {
    let Ok(read) = std::fs::read_dir(dir) else { return };
    let mut items: Vec<_> = read
        .flatten()
        .filter(|e| !SKIP.contains(&e.file_name().to_string_lossy().as_ref()))
        .map(|e| (e.file_type().is_ok_and(|t| t.is_dir()), e.path()))
        .collect();
    items.sort_by_key(|(dir, p)| (!dir, p.clone()));
    for (is_dir, path) in items {
        if out.len() >= LIMIT {
            return;
        }
        let Ok(rel) = path.strip_prefix(root) else { continue };
        out.push(Entry { path: rel.to_string_lossy().into_owned(), dir: is_dir });
        if is_dir && depth < 7 {
            walk(root, &path, depth + 1, out);
        }
    }
}

/// Путь внутри проекта. Выход наружу через `..` или ссылку запрещён.
fn inside(root: &Path, rel: &str) -> Result<PathBuf> {
    let bad = || Error::Msg("путь вне проекта".into());
    let rel = Path::new(rel);
    if !rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(bad());
    }
    let root = root.canonicalize()?;
    let full = root.join(rel);
    let mut probe = full.as_path();
    while !probe.exists() {
        probe = probe.parent().ok_or_else(bad)?;
    }
    if probe.canonicalize()?.starts_with(&root) { Ok(full) } else { Err(bad()) }
}

pub fn read(root: &Path, rel: &str) -> Result<String> {
    let path = inside(root, rel)?;
    if std::fs::metadata(&path)?.len() > 1_000_000 {
        return Err(Error::Msg("файл больше 1 МБ".into()));
    }
    String::from_utf8(std::fs::read(path)?).map_err(|_| Error::Msg("это не текстовый файл".into()))
}

/// Картинки, PDF, видео — для просмотра без изменений.
pub fn read_bytes(root: &Path, rel: &str) -> Result<Vec<u8>> {
    let path = inside(root, rel)?;
    if std::fs::metadata(&path)?.len() > 100_000_000 {
        return Err(Error::Msg("файл больше 100 МБ".into()));
    }
    Ok(std::fs::read(path)?)
}

/// Открывает Finder с выделенным файлом. Сам файл не запускается.
pub fn reveal(root: &Path, rel: &str) -> Result<()> {
    let path = inside(root, rel)?;
    let status = if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg("-R").arg(&path).status()?
    } else {
        std::process::Command::new("xdg-open").arg(path.parent().unwrap_or(root)).status()?
    };
    if status.success() { Ok(()) } else { Err(Error::Msg("не получилось открыть папку".into())) }
}

pub fn write(root: &Path, rel: &str, text: &str) -> Result<()> {
    let path = inside(root, rel)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, text)?;
    Ok(())
}

/// Служебная папка `.dirizher` не должна попадать в коммиты.
pub fn hide_own_folder(root: &Path) {
    let exclude = root.join(".git/info/exclude");
    if root.join(".git").is_dir() {
        let text = std::fs::read_to_string(&exclude).unwrap_or_default();
        if !text.lines().any(|l| l == ".dirizher/") {
            let _ = std::fs::create_dir_all(root.join(".git/info"));
            let _ = std::fs::write(exclude, format!("{}\n.dirizher/\n", text.trim_end()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_project() {
        let root = std::env::temp_dir().join(format!("dz-files-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        write(&root, "a/b.txt", "x").unwrap();
        assert_eq!(read(&root, "a/b.txt").unwrap(), "x");
        assert!(read(&root, "../x").is_err());
        assert_eq!(read_bytes(&root, "a/b.txt").unwrap(), b"x");
        assert!(read_bytes(&root, "../x").is_err());
        assert!(read(&root, "/etc/hosts").is_err());
        std::os::unix::fs::symlink("/etc", root.join("out")).unwrap();
        assert!(read(&root, "out/hosts").is_err());
        assert!(write(&root, "out/new", "x").is_err());
        assert!(tree(&root).iter().any(|e| e.path == "a/b.txt"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
