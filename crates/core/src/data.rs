//! Данные для обучения: проверка, поиск дублей и сборка в один JSONL.

use std::collections::HashSet;
use std::path::Path;

use serde::Serialize;
use serde_json::json;

use crate::{Error, Result};

#[derive(Debug, Serialize)]
pub struct DataFile {
    pub name: String,
    pub records: usize,
    pub duplicates: usize,
    pub broken: usize,
    pub bytes: u64,
}

const DIR: &str = ".dirizher/data";
const KINDS: &[&str] = &["jsonl", "csv", "md", "txt"];

fn ext(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase()
}

/// Одна запись: строка для jsonl и csv, абзац для текста.
fn records(path: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    match ext(path).as_str() {
        "jsonl" => text.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect(),
        "csv" => text.lines().skip(1).map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect(),
        _ => text.split("\n\n").map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect(),
    }
}

pub fn add(root: &Path, source: &Path) -> Result<()> {
    if !KINDS.contains(&ext(source).as_str()) {
        return Err(Error::Msg("поддерживаются JSONL, CSV, MD и TXT".into()));
    }
    let name = source.file_name().ok_or_else(|| Error::Msg("нет имени файла".into()))?;
    let dir = root.join(DIR);
    std::fs::create_dir_all(&dir)?;
    std::fs::copy(source, dir.join(name))?;
    Ok(())
}

pub fn list(root: &Path) -> Vec<DataFile> {
    let Ok(read) = std::fs::read_dir(root.join(DIR)) else { return Vec::new() };
    let mut paths: Vec<_> = read.flatten().map(|e| e.path()).filter(|p| KINDS.contains(&ext(p).as_str())).collect();
    paths.sort();
    let mut seen = HashSet::new();
    paths
        .iter()
        .map(|p| {
            let rows = records(p);
            let broken = if ext(p) == "jsonl" {
                rows.iter().filter(|r| serde_json::from_str::<serde_json::Value>(r).is_err()).count()
            } else {
                0
            };
            let duplicates = rows.iter().filter(|r| !seen.insert((*r).clone())).count();
            DataFile {
                name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(),
                records: rows.len(),
                duplicates,
                broken,
                bytes: std::fs::metadata(p).map(|m| m.len()).unwrap_or(0),
            }
        })
        .collect()
}

/// Собирает все файлы без дублей и битых строк. Возвращает путь и число записей.
pub fn build(root: &Path) -> Result<(String, usize)> {
    let mut seen = HashSet::new();
    let mut out = String::new();
    for f in list(root) {
        let path = root.join(DIR).join(&f.name);
        for r in records(&path) {
            if !seen.insert(r.clone()) {
                continue;
            }
            let line = if ext(&path) == "jsonl" {
                if serde_json::from_str::<serde_json::Value>(&r).is_err() {
                    continue;
                }
                r
            } else {
                json!({"source": f.name, "text": r}).to_string()
            };
            out += &line;
            out.push('\n');
        }
    }
    let count = out.lines().count();
    if count == 0 {
        return Err(Error::Msg("нет записей для сборки".into()));
    }
    let target = root.join(".dirizher/dataset.jsonl");
    std::fs::write(&target, out)?;
    Ok((target.display().to_string(), count))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dedupes_and_skips_broken() {
        let root = std::env::temp_dir().join(format!("dz-data-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("a.jsonl");
        std::fs::write(&src, "{\"q\":1}\n{\"q\":1}\nbroken\n{\"q\":2}\n").unwrap();
        add(&root, &src).unwrap();
        let l = list(&root);
        assert_eq!((l[0].records, l[0].duplicates, l[0].broken), (4, 1, 1));
        assert_eq!(build(&root).unwrap().1, 2);
        std::fs::remove_dir_all(root).unwrap();
    }
}
