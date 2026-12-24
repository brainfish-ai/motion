//! Cancels a running turn, or steers it between steps without interrupting it.

use std::sync::{Arc, Mutex, MutexGuard};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Default)]
struct Inbox {
    pending: Vec<String>,
    closed: bool,
}

/// Shared between the caller and the running turn.
#[derive(Debug, Clone, Default)]
pub struct TurnControl {
    cancel: CancellationToken,
    inbox: Arc<Mutex<Inbox>>,
}

impl TurnControl {
    fn inbox(&self) -> MutexGuard<'_, Inbox> {
        self.inbox.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn cancel(&self) {
        self.cancel.cancel();
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel.is_cancelled()
    }

    pub fn token(&self) -> &CancellationToken {
        &self.cancel
    }

    /// Queues a note for the next step. `false` when the turn can no longer take
    /// one, so it should be sent as a new message.
    pub fn steer(&self, text: &str) -> bool {
        let text = text.trim();
        let mut inbox = self.inbox();
        if text.is_empty() || inbox.closed || self.is_cancelled() {
            return false;
        }
        inbox.pending.push(text.to_string());
        true
    }

    pub fn take_steers(&self) -> Vec<String> {
        std::mem::take(&mut self.inbox().pending)
    }

    /// Closes the inbox if nothing is waiting, in one step, so a note cannot slip
    /// in after the last look. `false` means there is still one to deliver.
    pub fn try_close(&self) -> bool {
        let mut inbox = self.inbox();
        inbox.closed = inbox.pending.is_empty();
        inbox.closed
    }

    /// Closes the inbox and returns whatever was never delivered.
    pub fn close(&self) -> Vec<String> {
        let mut inbox = self.inbox();
        inbox.closed = true;
        std::mem::take(&mut inbox.pending)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_is_delivered_once_and_refused_after_closing() {
        let control = TurnControl::default();
        assert!(control.steer("  warmer  "));
        assert!(!control.steer("   "));
        assert!(!control.try_close());
        assert_eq!(control.take_steers(), ["warmer"]);
        assert!(control.try_close());
        assert!(!control.steer("late"));
    }

    #[test]
    fn a_cancelled_turn_takes_no_notes() {
        let control = TurnControl::default();
        control.clone().cancel();
        assert!(control.is_cancelled());
        assert!(!control.steer("warmer"));
    }
}
