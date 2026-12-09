//! Interactive state machines: states, triggers and transitions.
//!
//! A state machine reacts to pointer, scroll, time and host events. Each state
//! can play a clip (a [`Timeline`](crate::Timeline) from `clips`), scrub a clip
//! from scroll progress, and/or pin property values. Transitions blend between
//! states over `duration` using `easing`.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{AnimValue, Easing, Property};

/// `from` value matching any state.
pub const ANY_STATE: &str = "*";

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StateMachine {
    /// State entered on load.
    pub initial: String,
    /// States keyed by name.
    #[serde(default)]
    pub states: BTreeMap<String, State>,
    /// Evaluated in order; the first matching transition wins.
    #[serde(default)]
    pub transitions: Vec<Transition>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct State {
    /// Clip (from `clips`) played when entering this state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    /// Drive the clip's time from an input instead of the clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scrub: Option<ScrubSource>,
    /// Property values held while in this state.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub set: Vec<PropertySet>,
}

/// Input that scrubs a clip (0..1 maps to the clip's 0..duration).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ScrubSource {
    /// Page scroll progress of the embed through the viewport.
    Scroll,
    /// Horizontal pointer position over the canvas.
    PointerX,
    /// Vertical pointer position over the canvas.
    PointerY,
}

/// Pin a property of a node (or `$camera`) to a value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PropertySet {
    pub target: String,
    pub property: Property,
    pub value: AnimValue,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    /// Source state name, or `"*"` for any state.
    pub from: String,
    pub to: String,
    pub trigger: Trigger,
    /// Blend time in seconds.
    #[serde(default = "default_blend")]
    #[schemars(range(min = 0.0))]
    pub duration: f64,
    #[serde(default = "default_blend_easing")]
    pub easing: Easing,
}

fn default_blend() -> f64 {
    0.35
}

fn default_blend_easing() -> Easing {
    Easing::SpringSnappy
}

/// What fires a transition. Written as `{"click": {"node": "button"}}`,
/// `{"scroll": {"min": 0.5}}`, `{"after": {"seconds": 2}}`, `"clip_end"`, ...
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Trigger {
    /// Pointer starts hovering a node (or any of its descendants).
    HoverEnter { node: String },
    /// Pointer stops hovering a node.
    HoverLeave { node: String },
    /// Node is clicked/tapped.
    Click { node: String },
    /// Scroll progress (0..1) enters `[min, max]`.
    Scroll {
        #[serde(default)]
        min: f32,
        #[serde(default = "one")]
        max: f32,
    },
    /// The embed scrolls into the viewport.
    InView,
    /// Time spent in the current state reaches `seconds`.
    After { seconds: f64 },
    /// The current state's clip finished (once/ping-pong clips).
    ClipEnd,
    /// Keyboard key (KeyboardEvent.key) pressed while focused.
    Key { key: String },
    /// Custom event sent from the host app via the SDK.
    Event { name: String },
    /// The colliders of `a` and `b` intersect. Each side is a node plus its
    /// descendants; a collider is the node's `body.shape`, else its mesh's
    /// shape, and path-instanced nodes test every copy against
    /// `instances.path.collider`. Checked on every evaluated frame against
    /// the frame's poses (keyframes, state sets, path copies, baked physics),
    /// so it fires the same way for the same frame times; no simulation.
    /// Authoring builds only (the browser loads the authoring bundle for it).
    #[cfg(feature = "authoring")]
    Overlap {
        /// First node (with its children).
        a: String,
        /// Second node (with its children).
        b: String,
    },
    /// Like `overlap`, but also fires when the colliders are within
    /// `distance` of touching. Use it for baked rigid bodies, which the solver
    /// keeps from interpenetrating (they rest touching, not overlapping).
    #[cfg(feature = "authoring")]
    Contact {
        /// First node (with its children).
        a: String,
        /// Second node (with its children).
        b: String,
        /// Gap in scene units that still counts as touching.
        #[serde(default = "contact_distance")]
        #[schemars(range(min = 0.0))]
        distance: f32,
    },
}

fn one() -> f32 {
    1.0
}

#[cfg(feature = "authoring")]
fn contact_distance() -> f32 {
    0.02
}

impl Trigger {
    /// Node referenced by this trigger, if any.
    pub fn node(&self) -> Option<&str> {
        match self {
            Trigger::HoverEnter { node }
            | Trigger::HoverLeave { node }
            | Trigger::Click { node } => Some(node),
            _ => None,
        }
    }

    /// The two node ids of an `overlap` or `contact` trigger, and the gap
    /// that still counts as touching (0 for `overlap`, which must intersect).
    #[cfg(feature = "authoring")]
    pub fn collision(&self) -> Option<(&str, &str, f32)> {
        match self {
            Trigger::Overlap { a, b } => Some((a, b, 0.0)),
            Trigger::Contact { a, b, distance } => Some((a, b, distance.max(0.0))),
            _ => None,
        }
    }
}

/// A concrete runtime input, matched against [`Trigger`]s.
#[derive(Debug, Clone, PartialEq)]
pub enum InputEvent<'a> {
    HoverEnter(&'a str),
    HoverLeave(&'a str),
    Click(&'a str),
    Scroll(f32),
    InView,
    /// Seconds elapsed in the current state.
    Elapsed(f64),
    ClipEnd,
    Key(&'a str),
    Event(&'a str),
}

impl Trigger {
    /// Whether `event` fires this trigger. Hover/click match the exact node;
    /// hit-testing up the hierarchy is the runtime's job.
    pub fn matches(&self, event: &InputEvent<'_>) -> bool {
        match (self, event) {
            (Trigger::HoverEnter { node }, InputEvent::HoverEnter(n))
            | (Trigger::HoverLeave { node }, InputEvent::HoverLeave(n))
            | (Trigger::Click { node }, InputEvent::Click(n)) => node == n,
            (Trigger::Scroll { min, max }, InputEvent::Scroll(p)) => p >= min && p <= max,
            (Trigger::InView, InputEvent::InView) => true,
            (Trigger::After { seconds }, InputEvent::Elapsed(e)) => e >= seconds,
            (Trigger::ClipEnd, InputEvent::ClipEnd) => true,
            (Trigger::Key { key }, InputEvent::Key(k)) => key == k,
            (Trigger::Event { name }, InputEvent::Event(n)) => name == n,
            _ => false,
        }
    }
}

impl StateMachine {
    /// The first transition out of `current` fired by `event`
    /// (deterministic: declaration order). Self-transitions from `"*"` are
    /// skipped so `"*"` rules don't restart the state they target.
    pub fn next(&self, current: &str, event: &InputEvent<'_>) -> Option<&Transition> {
        self.transitions.iter().find(|t| {
            let from_ok = t.from == current || (t.from == ANY_STATE && t.to != current);
            from_ok && t.trigger.matches(event)
        })
    }

    /// States reachable from `initial` (including it).
    pub fn reachable_states(&self) -> Vec<&str> {
        let mut seen: Vec<&str> = vec![self.initial.as_str()];
        let mut i = 0;
        while i < seen.len() {
            let cur = seen[i];
            for t in &self.transitions {
                if (t.from == cur || t.from == ANY_STATE) && !seen.contains(&t.to.as_str()) {
                    seen.push(t.to.as_str());
                }
            }
            i += 1;
        }
        seen
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn button_machine() -> StateMachine {
        serde_json::from_str(
            r#"{
              "initial": "idle",
              "states": {
                "idle": {"clip": "breathe"},
                "hover": {"set": [{"target": "btn", "property": "scale", "value": [1.1, 1.1, 1.1]}]},
                "pressed": {"clip": "burst"}
              },
              "transitions": [
                {"from": "idle", "to": "hover", "trigger": {"hover_enter": {"node": "btn"}}},
                {"from": "hover", "to": "idle", "trigger": {"hover_leave": {"node": "btn"}}},
                {"from": "hover", "to": "pressed", "trigger": {"click": {"node": "btn"}}},
                {"from": "pressed", "to": "idle", "trigger": "clip_end", "duration": 0.6},
                {"from": "*", "to": "idle", "trigger": {"key": {"key": "Escape"}}}
              ]
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn transitions_fire_on_matching_events() {
        let m = button_machine();
        assert_eq!(
            m.next("idle", &InputEvent::HoverEnter("btn")).unwrap().to,
            "hover"
        );
        assert!(m.next("idle", &InputEvent::HoverEnter("other")).is_none());
        assert_eq!(
            m.next("hover", &InputEvent::Click("btn")).unwrap().to,
            "pressed"
        );
        let t = m.next("pressed", &InputEvent::ClipEnd).unwrap();
        assert_eq!((t.to.as_str(), t.duration), ("idle", 0.6));
        assert_eq!(
            m.next("pressed", &InputEvent::Key("Escape")).unwrap().to,
            "idle"
        );
        assert!(m.next("idle", &InputEvent::Key("Escape")).is_none());
    }

    #[test]
    fn defaults_and_reachability() {
        let m = button_machine();
        assert_eq!(m.transitions[0].duration, 0.35);
        assert_eq!(m.transitions[0].easing, Easing::SpringSnappy);
        let mut r = m.reachable_states();
        r.sort();
        assert_eq!(r, vec!["hover", "idle", "pressed"]);
    }

    #[test]
    fn scroll_and_timer_triggers() {
        let t: Trigger = serde_json::from_str(r#"{"scroll":{"min":0.5}}"#).unwrap();
        assert!(t.matches(&InputEvent::Scroll(0.7)));
        assert!(!t.matches(&InputEvent::Scroll(0.2)));
        let t: Trigger = serde_json::from_str(r#"{"after":{"seconds":2}}"#).unwrap();
        assert!(t.matches(&InputEvent::Elapsed(2.5)));
        assert!(!t.matches(&InputEvent::Elapsed(1.0)));
    }
}
