use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

use crate::{Error, Result};

#[derive(Debug, Serialize, PartialEq)]
pub struct Change {
    pub code: String,
    pub path: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct GitInfo {
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<Change>,
}

#[derive(Debug, Serialize)]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub refs: Vec<String>,
    pub author: String,
    pub time: i64,
    pub subject: String,
}

#[derive(Debug, Serialize)]
pub struct Branch {
    pub name: String,
    pub current: bool,
    pub ahead: u32,
    pub behind: u32,
}

fn run(dir: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["--no-optional-locks", "-c", "core.quotePath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let mut msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if msg.is_empty() {
            msg = String::from_utf8_lossy(&out.stdout).trim().to_string();
        }
        Err(Error::Msg(msg))
    }
}

/// `None`, если папка не репозиторий или git не установлен.
pub fn info(dir: &Path) -> Option<GitInfo> {
    run(dir, &["status", "--porcelain=v1", "-b", "-uall"]).ok().map(|t| parse_status(&t))
}

fn parse_status(text: &str) -> GitInfo {
    let mut info = GitInfo { branch: String::new(), ahead: 0, behind: 0, changes: Vec::new() };
    for line in text.lines() {
        if let Some(head) = line.strip_prefix("## ") {
            let head = head.strip_prefix("No commits yet on ").unwrap_or(head);
            let (names, counts) = head.split_once(" [").unwrap_or((head, ""));
            info.branch = names.split("...").next().unwrap_or(names).to_string();
            for part in counts.trim_end_matches(']').split(", ") {
                match part.split_once(' ') {
                    Some(("ahead", n)) => info.ahead = n.parse().unwrap_or(0),
                    Some(("behind", n)) => info.behind = n.parse().unwrap_or(0),
                    _ => {}
                }
            }
        } else if let (Some(code), Some(path)) = (line.get(..2), line.get(3..)) {
            let path = path.rsplit(" -> ").next().unwrap_or(path).trim_matches('"');
            info.changes.push(Change { code: code.trim().to_string(), path: path.to_string() });
        }
    }
    info
}

pub fn log(dir: &Path) -> Result<Vec<Commit>> {
    let text = run(dir, &["log", "--all", "--date-order", "-n", "60", "--pretty=%h%x1f%p%x1f%D%x1f%an%x1f%ct%x1f%s"])?;
    Ok(text
        .lines()
        .filter_map(|l| {
            let mut f = l.splitn(6, '\x1f');
            Some(Commit {
                hash: f.next()?.into(),
                parents: f.next()?.split_whitespace().map(String::from).collect(),
                refs: f.next()?.split(", ").filter(|r| !r.is_empty()).map(String::from).collect(),
                author: f.next()?.into(),
                time: f.next()?.parse().ok()?,
                subject: f.next()?.into(),
            })
        })
        .collect())
}

pub fn branches(dir: &Path) -> Result<Vec<Branch>> {
    let current = run(dir, &["branch", "--show-current"])?.trim().to_string();
    let names = run(dir, &["for-each-ref", "--format=%(refname:short)", "refs/heads"])?;
    let base = if names.lines().any(|n| n == "main") {
        "main".to_string()
    } else if names.lines().any(|n| n == "master") {
        "master".to_string()
    } else {
        current.clone()
    };
    Ok(names
        .lines()
        .map(|name| {
            let range = format!("{base}...{name}");
            let counts = run(dir, &["rev-list", "--left-right", "--count", &range]).unwrap_or_default();
            let mut n = counts.split_whitespace().map(|n| n.parse().unwrap_or(0));
            let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
            Branch { name: name.into(), current: name == current, ahead, behind }
        })
        .collect())
}

/// Имя ветки или хеш не должны читаться как ключ командной строки.
fn check_ref(r: &str) -> Result<()> {
    if r.is_empty() || r.starts_with('-') { Err(Error::Msg("недопустимое имя ветки".into())) } else { Ok(()) }
}

pub fn show(dir: &Path, commit: &str) -> Result<String> {
    check_ref(commit)?;
    run(dir, &["show", "--stat", "--patch", "--format=%s%n%n%b", commit]).map(cap)
}

/// Изменения файла относительно последнего коммита. Новый файл показывается целиком.
pub fn diff(dir: &Path, path: &str) -> Result<String> {
    let text = run(dir, &["diff", "HEAD", "--", path]).or_else(|_| run(dir, &["diff", "--", path]))?;
    if !text.is_empty() {
        return Ok(cap(text));
    }
    let body = crate::files::read(dir, path)?;
    Ok(cap(body.lines().map(|l| format!("+{l}\n")).collect()))
}

fn cap(s: String) -> String {
    if s.len() <= 200_000 { s } else { s.chars().take(100_000).collect::<String>() + "\n… обрезано" }
}

pub fn commit_all(dir: &Path, message: &str) -> Result<String> {
    if message.trim().is_empty() {
        return Err(Error::Msg("напишите сообщение коммита".into()));
    }
    run(dir, &["add", "-A"])?;
    run(dir, &["commit", "-m", message])
}

pub fn push(dir: &Path) -> Result<String> {
    let branch = run(dir, &["branch", "--show-current"])?.trim().to_string();
    check_ref(&branch)?;
    run(dir, &["push", "-u", "origin", &branch])
}

pub fn switch(dir: &Path, branch: &str) -> Result<String> {
    check_ref(branch)?;
    run(dir, &["switch", branch])
}

/// При конфликте слияние отменяется, чтобы не оставить папку наполовину слитой.
pub fn merge(dir: &Path, branch: &str) -> Result<String> {
    check_ref(branch)?;
    run(dir, &["merge", "--no-edit", branch]).inspect_err(|_| {
        let _ = run(dir, &["merge", "--abort"]);
    })
}

pub fn restore(dir: &Path, path: &str) -> Result<String> {
    run(dir, &["restore", "--staged", "--worktree", "--source=HEAD", "--", path])
}

/// Отдельная копия проекта на своей ветке, чтобы агенты не мешали друг другу.
pub fn add_worktree(dir: &Path, name: &str) -> Result<PathBuf> {
    check_ref(name)?;
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(Error::Msg("имя копии: латиница, цифры и дефис".into()));
    }
    let root = PathBuf::from(run(dir, &["rev-parse", "--show-toplevel"])?.trim());
    let folder = root.file_name().and_then(|n| n.to_str()).unwrap_or("repo");
    let path = root.with_file_name(format!("{folder}-копии")).join(name);
    let branch = format!("dirizher/{name}");
    run(dir, &["worktree", "add", &path.to_string_lossy(), "-b", &branch])?;
    Ok(path)
}

/// Всё, что изменено в копии, по сравнению с тем местом, откуда она создана.
pub fn worktree_diff(dir: &Path, copy: &Path) -> Result<String> {
    let base = run(dir, &["rev-parse", "HEAD"])?.trim().to_string();
    let fork = run(copy, &["merge-base", "HEAD", &base])?.trim().to_string();
    let mut text = run(copy, &["diff", &fork])?;
    for f in run(copy, &["ls-files", "--others", "--exclude-standard"])?.lines() {
        text += &format!("\n+++ новый файл {f}\n");
        text.extend(crate::files::read(copy, f).unwrap_or_default().lines().map(|l| format!("+{l}\n")));
    }
    Ok(cap(text))
}

/// Коммитит работу из копии и вливает её в текущую ветку.
pub fn take_worktree(dir: &Path, copy: &Path, name: &str) -> Result<()> {
    run(copy, &["add", "-A"])?;
    if !run(copy, &["status", "--porcelain"])?.trim().is_empty() {
        run(copy, &["commit", "-m", &format!("дуэль: {name}")])?;
    }
    merge(dir, &format!("dirizher/{name}"))?;
    Ok(())
}

/// Удаляет копию вместе с её веткой. Только копии, созданные приложением.
pub fn remove_worktree(dir: &Path, copy: &Path, name: &str) -> Result<()> {
    check_ref(name)?;
    let ours = copy.parent().and_then(|p| p.file_name()).and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("-копии"));
    if !ours {
        return Err(Error::Msg("это не копия, созданная приложением".into()));
    }
    run(dir, &["worktree", "remove", "--force", &copy.to_string_lossy()])?;
    run(dir, &["branch", "-D", &format!("dirizher/{name}")])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status() {
        let i = parse_status("## feature/x...origin/feature/x [ahead 2, behind 1]\n M src/a.ts\n?? новый.md\nR  a -> b\n");
        assert_eq!((i.branch.as_str(), i.ahead, i.behind), ("feature/x", 2, 1));
        assert_eq!(i.changes[1].path, "новый.md");
        assert_eq!(i.changes[2].path, "b");
    }

    #[test]
    fn duel_flow_on_a_real_repo() {
        let base = std::env::temp_dir().join(format!("dz-git-{}", std::process::id()));
        let repo = base.join("proj");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-b", "main"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"]] {
            run(&repo, args).unwrap();
        }
        std::fs::write(repo.join("a.txt"), "один\n").unwrap();
        commit_all(&repo, "старт").unwrap();
        let a = add_worktree(&repo, "a").unwrap();
        let b = add_worktree(&repo, "b").unwrap();
        std::fs::write(a.join("a.txt"), "два\n").unwrap();
        std::fs::write(a.join("n.txt"), "новый\n").unwrap();
        assert!(worktree_diff(&repo, &a).unwrap().contains("+новый"));
        take_worktree(&repo, &a, "a").unwrap();
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap(), "два\n");
        remove_worktree(&repo, &a, "a").unwrap();
        remove_worktree(&repo, &b, "b").unwrap();
        assert!(remove_worktree(&repo, &repo, "main").is_err());
        assert_eq!(branches(&repo).unwrap().len(), 1);
        assert!(log(&repo).unwrap().len() >= 2);
        std::fs::remove_dir_all(base).unwrap();
    }
}
