use std::time::{Duration, Instant};

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Starting,
    Working,
    /// Нужен ответ человека. Определяется только по hooks Claude Code.
    Waiting,
    Done,
    Idle,
    Exited,
}

pub(crate) fn parse_hook(word: &str) -> Option<Status> {
    match word.trim() {
        "idle" => Some(Status::Idle),
        "working" => Some(Status::Working),
        "waiting" => Some(Status::Waiting),
        "done" => Some(Status::Done),
        _ => None,
    }
}

const QUIET: Duration = Duration::from_millis(2500);
/// Claude во время работы постоянно перерисовывает индикатор.
const HOOK_STALL: Duration = Duration::from_secs(10);
const ECHO: Duration = Duration::from_millis(600);
const LONG_RUN: Duration = Duration::from_secs(5);

/// Для агентов без hooks судим по выводу в терминал.
pub(crate) struct Activity {
    pub last_output: Option<Instant>,
    pub last_input: Option<Instant>,
    busy_since: Option<Instant>,
    finished: bool,
}

impl Activity {
    pub fn new() -> Self {
        Self { last_output: None, last_input: None, busy_since: None, finished: false }
    }

    pub fn output(&mut self, now: Instant) {
        // эхо набранного текста работой не считается
        if self.last_input.is_none_or(|t| now.duration_since(t) > ECHO) {
            self.last_output = Some(now);
        }
    }

    pub fn guess(&mut self, now: Instant) -> Status {
        let Some(last) = self.last_output else { return Status::Starting };
        if now.duration_since(last) < QUIET {
            self.busy_since.get_or_insert(now);
            self.finished = false;
            return Status::Working;
        }
        if let Some(start) = self.busy_since.take() {
            self.finished = last.duration_since(start) > LONG_RUN;
        }
        if self.finished { Status::Done } else { Status::Idle }
    }

    pub fn stalled(&self, now: Instant) -> bool {
        self.last_output.is_some_and(|t| now.duration_since(t) > HOOK_STALL)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_work_ends_as_done_short_as_idle() {
        let t = Instant::now();
        let s = |n| t + Duration::from_secs(n);
        let mut a = Activity::new();
        assert_eq!(a.guess(t), Status::Starting);
        for n in 0..=8 {
            a.output(s(n));
            assert_eq!(a.guess(s(n)), Status::Working);
        }
        assert_eq!(a.guess(s(20)), Status::Done);
        assert_eq!(a.guess(s(30)), Status::Done);
        a.output(s(40));
        assert_eq!(a.guess(s(40)), Status::Working);
        assert_eq!(a.guess(s(50)), Status::Idle);
    }

    #[test]
    fn echo_is_not_work() {
        let t = Instant::now();
        let mut a = Activity::new();
        a.last_input = Some(t);
        a.output(t + Duration::from_millis(50));
        assert_eq!(a.guess(t + Duration::from_millis(60)), Status::Starting);
    }

    #[test]
    fn hook_words() {
        assert_eq!(parse_hook("waiting\n"), Some(Status::Waiting));
        assert_eq!(parse_hook("?"), None);
    }
}
