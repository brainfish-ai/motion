//! Notices a model going round in circles: the same step again and again, a short
//! cycle of steps, or the same failure coming back.

use crate::routing::LoopGuardConfig;
use serde_json::Value;
use std::collections::VecDeque;
use std::hash::{DefaultHasher, Hash, Hasher};

/// What a step did, in a form that equal steps share.
pub fn signature<'a>(parts: impl IntoIterator<Item = (&'a str, &'a Value)>) -> u64 {
    let mut hasher = DefaultHasher::new();
    for (name, arguments) in parts {
        name.hash(&mut hasher);
        canonical(arguments).hash(&mut hasher);
    }
    hasher.finish()
}

/// JSON with object keys in one order, so field order does not matter.
fn canonical(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let fields: Vec<String> = keys
                .iter()
                .map(|k| format!("{k:?}:{}", canonical(&map[*k])))
                .collect();
            format!("{{{}}}", fields.join(","))
        }
        Value::Array(items) => {
            format!(
                "[{}]",
                items.iter().map(canonical).collect::<Vec<_>>().join(",")
            )
        }
        other => other.to_string(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Proceed,
    /// Tell the model it is repeating itself.
    Warn(u32),
    /// End the turn.
    Stop(u32),
}

#[derive(Debug, Clone, Copy)]
struct Entry {
    signature: u64,
    failed: bool,
}

pub struct LoopGuard {
    config: LoopGuardConfig,
    recent: VecDeque<Entry>,
}

impl LoopGuard {
    pub fn new(config: &LoopGuardConfig) -> Self {
        Self {
            config: config.clone(),
            recent: VecDeque::new(),
        }
    }

    /// A step that changed the scene or saved an asset is progress, so the
    /// window starts again from it.
    pub fn progress(&mut self, signature: u64) {
        self.recent.clear();
        self.recent.push_back(Entry {
            signature,
            failed: false,
        });
    }

    /// Records a step that changed nothing.
    pub fn record(&mut self, signature: u64, failed: bool) -> Verdict {
        self.recent.push_back(Entry { signature, failed });
        while self.recent.len() > self.config.window as usize {
            self.recent.pop_front();
        }
        let repeats = self.repeats();
        if repeats >= self.config.stop_repeats {
            Verdict::Stop(repeats)
        } else if repeats >= self.config.warn_repeats {
            Verdict::Warn(repeats)
        } else {
            Verdict::Proceed
        }
    }

    /// The most times the latest step or cycle has come round.
    fn repeats(&self) -> u32 {
        let recent: Vec<u64> = self.recent.iter().map(|e| e.signature).collect();
        let cycles = (1..=self.config.max_cycle as usize)
            .filter(|period| *period <= recent.len())
            .map(|period| {
                let tail = &recent[recent.len() - period..];
                recent
                    .rchunks_exact(period)
                    .take_while(|chunk| *chunk == tail)
                    .count()
            })
            .max()
            .unwrap_or(0);
        let failures = match self.recent.back() {
            Some(last) if last.failed => self
                .recent
                .iter()
                .filter(|e| e.failed && e.signature == last.signature)
                .count(),
            _ => 0,
        };
        u32::try_from(cycles.max(failures)).unwrap_or(u32::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn guard() -> LoopGuard {
        LoopGuard::new(&crate::routing::Harness::default().loop_guard)
    }

    fn run(guard: &mut LoopGuard, steps: &[u64]) -> Vec<Verdict> {
        steps.iter().map(|s| guard.record(*s, false)).collect()
    }

    use Verdict::{Proceed, Stop, Warn};

    #[test]
    fn identical_steps_warn_at_three_and_stop_at_five() {
        assert_eq!(
            run(&mut guard(), &[7, 7, 7, 7, 7]),
            [Proceed, Proceed, Warn(3), Warn(4), Stop(5)]
        );
    }

    #[test]
    fn cycles_of_two_to_four_steps_are_caught() {
        for period in 2..=4_u64 {
            let steps: Vec<u64> = (0..period * 5).map(|i| i % period).collect();
            let verdicts = run(&mut guard(), &steps);
            let at = |repeats: u64| verdicts[(period * repeats - 1) as usize];
            assert_eq!(at(2), Proceed, "period {period}");
            assert_eq!(at(3), Warn(3), "period {period}");
            assert_eq!(at(5), Stop(5), "period {period}");
        }
    }

    #[test]
    fn a_failure_that_keeps_coming_back_counts_even_between_other_steps() {
        let mut guard = guard();
        let mut verdicts = Vec::new();
        for other in 100..105 {
            verdicts.push(guard.record(1, true));
            guard.record(other, false);
        }
        assert_eq!(verdicts, [Proceed, Proceed, Warn(3), Warn(4), Stop(5)]);
    }

    #[test]
    fn progress_starts_the_count_again() {
        let mut guard = guard();
        run(&mut guard, &[7, 7, 7, 7]);
        guard.progress(8);
        assert_eq!(run(&mut guard, &[7, 7]), [Proceed, Proceed]);
        // Edit, render and review rounds each change the scene.
        for round in 0..20 {
            guard.progress(round);
            assert_eq!(guard.record(99, false), Proceed);
        }
    }

    #[test]
    fn equal_arguments_in_any_order_are_one_step() {
        let a = json!({"b": 1, "a": [{"y": 2, "x": 1}]});
        let b = json!({"a": [{"x": 1, "y": 2}], "b": 1});
        assert_eq!(signature([("op", &a)]), signature([("op", &b)]));
        assert_ne!(signature([("op", &a)]), signature([("other", &a)]));
    }
}
