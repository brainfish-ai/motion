//! Retries on the same model before the fallback chain is tried.

use crate::events::TurnEvent;
use crate::provider::{ChatRequest, ChatResponse, DeltaSink, ModelProvider, ProviderError};
use crate::routing::RetryPolicy;
use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// The turn was cancelled while waiting for the model.
#[derive(Debug, PartialEq)]
pub struct Cancelled;

/// Keeps the books for the attempts of one request.
pub trait Meter: Send {
    /// Called for every billed reply, including empty ones that are retried.
    fn charge(&mut self, response: &ChatResponse);
    /// Whether the budget covers sending this request again.
    fn affords(&self, request: &ChatRequest) -> bool;
}

/// Rate limits, server faults, dropped connections and empty replies.
pub fn is_transient(error: &ProviderError) -> bool {
    match error {
        ProviderError::Network(_) | ProviderError::Empty => true,
        ProviderError::Status { status, .. } => {
            matches!(status, 408 | 425 | 429 | 500..=599)
        }
        ProviderError::Protocol(_) => false,
    }
}

fn too_large(error: &ProviderError) -> bool {
    matches!(error, ProviderError::Status { status: 413, .. })
}

/// Removes the images that the latest message does not depend on.
pub fn shed_images(request: &mut ChatRequest) -> bool {
    let kept = request.messages.len().saturating_sub(1);
    let mut shed = false;
    for message in &mut request.messages[..kept] {
        shed |= !message.images.is_empty();
        message.images.clear();
        for result in &mut message.tool_results {
            shed |= !result.images.is_empty();
            result.images.clear();
        }
    }
    shed
}

/// Some endpoints reject pictures in a tool exchange. The result text stays.
fn drop_tool_images(request: &mut ChatRequest, error: &ProviderError) -> bool {
    let ProviderError::Status {
        status: 400 | 422,
        message,
        ..
    } = error
    else {
        return false;
    };
    if !message.to_ascii_lowercase().contains("image") {
        return false;
    }
    let mut dropped = false;
    for result in request
        .messages
        .iter_mut()
        .flat_map(|m| &mut m.tool_results)
    {
        if !result.images.is_empty() {
            result.images.clear();
            result
                .content
                .push_str(" (The picture could not be attached for this model.)");
            dropped = true;
        }
    }
    dropped
}

/// Some models reject a request for readable reasoning.
fn drop_thinking_display(request: &mut ChatRequest, error: &ProviderError) -> bool {
    let ProviderError::Status {
        status: 400 | 422,
        message,
        ..
    } = error
    else {
        return false;
    };
    let message = message.to_ascii_lowercase();
    if request.hide_thinking || !(message.contains("thinking") || message.contains("thought")) {
        return false;
    }
    request.hide_thinking = true;
    true
}

/// Some models reject a tuning field the endpoint otherwise takes.
fn drop_rejected_field(request: &mut ChatRequest, error: &ProviderError) -> bool {
    let ProviderError::Status {
        status: 400 | 422,
        message,
        ..
    } = error
    else {
        return false;
    };
    let message = message.to_ascii_lowercase();
    if request.effort.is_some()
        && ["effort", "reasoning", "thinking"]
            .iter()
            .any(|word| message.contains(word))
    {
        request.effort = None;
        return true;
    }
    if request.cache && message.contains("cache_control") {
        request.cache = false;
        return true;
    }
    false
}

/// Exponential backoff with jitter, never shorter than the endpoint asked for and
/// never longer than the configured ceiling.
pub fn delay(policy: &RetryPolicy, attempt: u32, retry_after: Option<u64>) -> Duration {
    let full = policy
        .base_delay_ms
        .saturating_mul(1 << attempt.min(20))
        .min(policy.max_delay_ms);
    let half = full / 2;
    let jitter = RandomState::new().hash_one(attempt) % (full - half + 1);
    let asked = retry_after.map_or(0, |s| s.saturating_mul(1000));
    Duration::from_millis((half + jitter).max(asked).min(policy.max_delay_ms))
}

/// Sends `request`, retrying transient failures on the same model. A `413` sheds
/// old images once and a rejected tuning field is dropped once. Each resend is
/// reported, so partial output of the failed attempt can be dropped.
pub async fn complete(
    client: &dyn ModelProvider,
    request: &mut ChatRequest,
    policy: &RetryPolicy,
    cancel: &CancellationToken,
    on_delta: DeltaSink<'_>,
    meter: &mut dyn Meter,
) -> Result<Result<ChatResponse, ProviderError>, Cancelled> {
    let mut attempt = 0;
    let mut shed = false;
    let mut trimmed = false;
    loop {
        if cancel.is_cancelled() {
            return Err(Cancelled);
        }
        let outcome = tokio::select! {
            () = cancel.cancelled() => return Err(Cancelled),
            outcome = client.complete(request, on_delta) => outcome,
        };
        let error = match outcome {
            Ok(response) => {
                meter.charge(&response);
                if !response.is_empty() {
                    return Ok(Ok(response));
                }
                ProviderError::Empty
            }
            Err(error) => error,
        };
        if too_large(&error) && !shed && shed_images(request) {
            shed = true;
            on_delta(TurnEvent::StepReset);
            continue;
        }
        if drop_tool_images(request, &error) {
            on_delta(TurnEvent::StepReset);
            continue;
        }
        if drop_thinking_display(request, &error) {
            on_delta(TurnEvent::StepReset);
            continue;
        }
        if !trimmed && drop_rejected_field(request, &error) {
            trimmed = true;
            on_delta(TurnEvent::StepReset);
            continue;
        }
        if !is_transient(&error) || attempt >= policy.max_retries || !meter.affords(request) {
            return Ok(Err(error));
        }
        let retry_after = match &error {
            ProviderError::Status { retry_after, .. } => *retry_after,
            _ => None,
        };
        tokio::select! {
            () = cancel.cancelled() => return Err(Cancelled),
            () = tokio::time::sleep(delay(policy, attempt, retry_after)) => {}
        }
        attempt += 1;
        on_delta(TurnEvent::StepReset);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::Message;

    fn policy() -> RetryPolicy {
        RetryPolicy {
            max_retries: 3,
            base_delay_ms: 100,
            max_delay_ms: 1000,
        }
    }

    #[test]
    fn backoff_grows_with_jitter_and_stays_capped() {
        for _ in 0..50 {
            let first = delay(&policy(), 0, None).as_millis();
            let third = delay(&policy(), 2, None).as_millis();
            assert!((50..=100).contains(&first), "{first}");
            assert!((200..=400).contains(&third), "{third}");
            assert!(delay(&policy(), 30, None).as_millis() <= 1000);
        }
        assert_eq!(delay(&policy(), 0, Some(60)).as_millis(), 1000);
        assert_eq!(delay(&policy(), 0, Some(1)).as_millis(), 1000);
    }

    #[test]
    fn only_passing_failures_are_retried() {
        let status = |status| ProviderError::Status {
            status,
            message: String::new(),
            retry_after: None,
        };
        for code in [408, 429, 500, 502, 503, 529] {
            assert!(is_transient(&status(code)), "{code}");
        }
        for code in [400, 401, 403, 404, 413] {
            assert!(!is_transient(&status(code)), "{code}");
        }
        assert!(is_transient(&ProviderError::Network("reset".into())));
        assert!(is_transient(&ProviderError::Empty));
        assert!(!is_transient(&ProviderError::Protocol("bad".into())));
    }

    #[test]
    fn only_old_images_are_shed() {
        let mut old = Message::user("earlier");
        old.images.push("data:image/png;base64,AA==".into());
        let mut request = ChatRequest {
            messages: vec![old.clone(), old.clone()],
            ..ChatRequest::default()
        };
        assert!(shed_images(&mut request));
        assert!(request.messages[0].images.is_empty());
        assert_eq!(request.messages[1].images.len(), 1);
        assert!(!shed_images(&mut request));
    }
}
