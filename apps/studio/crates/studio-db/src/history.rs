//! Linear undo/redo over copy-on-write snapshots.

/// `T` is cheap to clone (the engine stores `Arc` snapshots) and `M` is caller metadata.
#[derive(Debug, Clone)]
pub struct Entry<T, M> {
    pub label: String,
    pub snapshot: T,
    pub meta: M,
}

#[derive(Debug, Clone)]
pub struct History<T, M> {
    past: Vec<Entry<T, M>>,
    future: Vec<Entry<T, M>>,
    limit: usize,
}

impl<T: Clone, M: Clone> Default for History<T, M> {
    fn default() -> Self {
        Self::with_limit(200)
    }
}

impl<T: Clone, M: Clone> History<T, M> {
    pub fn with_limit(limit: usize) -> Self {
        Self {
            past: Vec::new(),
            future: Vec::new(),
            limit,
        }
    }

    /// Records the state that existed before a change.
    pub fn record(&mut self, label: impl Into<String>, before: T, meta: M) {
        self.future.clear();
        self.past.push(Entry {
            label: label.into(),
            snapshot: before,
            meta,
        });
        if self.past.len() > self.limit {
            self.past.remove(0);
        }
    }

    pub fn undo(&mut self, current: T) -> Option<Entry<T, M>> {
        let entry = self.past.pop()?;
        self.future.push(Entry {
            label: entry.label.clone(),
            snapshot: current,
            meta: entry.meta.clone(),
        });
        Some(entry)
    }

    pub fn redo(&mut self, current: T) -> Option<Entry<T, M>> {
        let entry = self.future.pop()?;
        self.past.push(Entry {
            label: entry.label.clone(),
            snapshot: current,
            meta: entry.meta.clone(),
        });
        Some(entry)
    }

    pub fn last_label(&self) -> Option<&str> {
        self.past.last().map(|e| e.label.as_str())
    }

    /// Labels of undoable steps, oldest first.
    pub fn undo_labels(&self) -> Vec<String> {
        self.past.iter().map(|e| e.label.clone()).collect()
    }

    /// Labels of redoable steps, next first.
    pub fn redo_labels(&self) -> Vec<String> {
        self.future.iter().rev().map(|e| e.label.clone()).collect()
    }
}
