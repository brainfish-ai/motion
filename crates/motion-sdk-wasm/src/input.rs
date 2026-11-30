//! Pointer / scroll input records and hover-click dispatch to state machines.
//!
//! JavaScript writes records of [`RECORD_LEN`] floats, `[kind, a, b]`, into a
//! shared buffer. Positions are normalized canvas coordinates (0..1, y down).

use motion_sdk_core::graph::NodeIndex;
use motion_sdk_core::Evaluator;
use motion_sdk_render::Renderer;
use motion_sdk_spec::InputEvent;

/// Floats per input record.
pub const RECORD_LEN: usize = 3;
/// Capacity of the shared input buffer, in records.
pub const MAX_RECORDS: usize = 128;

/// Record kinds (`kind` field).
pub mod kind {
    /// Pointer moved to `(a, b)`.
    pub const POINTER_MOVE: f32 = 1.0;
    /// Click (pointer released without dragging) at `(a, b)`.
    pub const CLICK: f32 = 2.0;
    /// Pointer left the canvas.
    pub const POINTER_LEAVE: f32 = 3.0;
    /// Page scroll progress `a` (0..1).
    pub const SCROLL: f32 = 4.0;
}

/// What input needs from the runtime: hit-testing, the hierarchy, and a way to
/// deliver events. Implemented by [`Renderer`]; mocked in tests.
pub trait Target {
    fn pick(&self, x: f32, y: f32) -> Option<NodeIndex>;
    fn parent(&self, node: NodeIndex) -> Option<NodeIndex>;
    fn id(&self, node: NodeIndex) -> &str;
    fn send(&mut self, event: &InputEvent<'_>, at: f64);
    fn set_pointer(&mut self, x: f32, y: f32);
}

impl Target for Renderer {
    fn pick(&self, x: f32, y: f32) -> Option<NodeIndex> {
        Renderer::pick(self, x, y)
    }
    fn parent(&self, node: NodeIndex) -> Option<NodeIndex> {
        self.evaluator().graph().parents[node as usize]
    }
    fn id(&self, node: NodeIndex) -> &str {
        &self.evaluator().graph().ids[node as usize]
    }
    fn send(&mut self, event: &InputEvent<'_>, at: f64) {
        Evaluator::send(self.evaluator_mut(), event, at);
    }
    fn set_pointer(&mut self, x: f32, y: f32) {
        self.evaluator_mut().set_pointer(x, y);
    }
}

/// Pointer state between frames.
#[derive(Debug, Default)]
pub struct Interaction {
    /// The node under the pointer plus its ancestors, innermost first.
    hovered: Vec<NodeIndex>,
    scratch: Vec<NodeIndex>,
    /// Last pointer position, re-picked every frame so animated nodes that
    /// move under a resting pointer still get hover events.
    pointer: Option<(f32, f32)>,
}

impl Interaction {
    /// Forget hover state (call after structural scene changes: node indices
    /// are no longer valid).
    pub fn reset(&mut self) {
        self.hovered.clear();
    }

    pub fn is_hovering(&self) -> bool {
        !self.hovered.is_empty()
    }

    /// Apply this frame's records at time `t`. Hover enter/leave fire for the
    /// hit node and each ancestor (so a trigger on a group node works when
    /// any child is hovered); clicks likewise.
    pub fn handle<T: Target + ?Sized>(&mut self, target: &mut T, records: &[f32], t: f64) {
        for r in records.chunks_exact(RECORD_LEN) {
            let (k, a, b) = (r[0], r[1], r[2]);
            if k == kind::POINTER_MOVE {
                self.pointer = Some((a, b));
                target.set_pointer(a, b);
            } else if k == kind::POINTER_LEAVE {
                self.pointer = None;
            } else if k == kind::CLICK {
                self.pointer = Some((a, b));
                self.update_hover(target, t);
                let mut n = target.pick(a, b);
                while let Some(i) = n {
                    let id = target.id(i).to_owned();
                    target.send(&InputEvent::Click(&id), t);
                    n = target.parent(i);
                }
            } else if k == kind::SCROLL {
                target.send(&InputEvent::Scroll(a.clamp(0.0, 1.0)), t);
            }
        }
        self.update_hover(target, t);
    }

    fn update_hover<T: Target + ?Sized>(&mut self, target: &mut T, t: f64) {
        self.scratch.clear();
        let mut n = self.pointer.and_then(|(x, y)| target.pick(x, y));
        while let Some(i) = n {
            self.scratch.push(i);
            n = target.parent(i);
        }
        if self.scratch == self.hovered {
            return;
        }
        for &i in &self.hovered {
            if !self.scratch.contains(&i) {
                let id = target.id(i).to_owned();
                target.send(&InputEvent::HoverLeave(&id), t);
            }
        }
        for &i in self.scratch.iter().rev() {
            if !self.hovered.contains(&i) {
                let id = target.id(i).to_owned();
                target.send(&InputEvent::HoverEnter(&id), t);
            }
        }
        std::mem::swap(&mut self.hovered, &mut self.scratch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Nodes: 0 = "group" (root), 1 = "orb" (child of group), 2 = "other".
    /// The orb covers x < 0.5; "other" covers x > 0.8.
    #[derive(Default)]
    struct Mock {
        log: Vec<String>,
    }

    impl Target for Mock {
        fn pick(&self, x: f32, _y: f32) -> Option<NodeIndex> {
            if x < 0.5 {
                Some(1)
            } else if x > 0.8 {
                Some(2)
            } else {
                None
            }
        }
        fn parent(&self, node: NodeIndex) -> Option<NodeIndex> {
            (node == 1).then_some(0)
        }
        fn id(&self, node: NodeIndex) -> &str {
            ["group", "orb", "other"][node as usize]
        }
        fn send(&mut self, event: &InputEvent<'_>, at: f64) {
            self.log.push(format!("{event:?}@{at}"));
        }
        fn set_pointer(&mut self, _x: f32, _y: f32) {}
    }

    #[test]
    fn hover_enter_leave_bubbles_and_dedupes() {
        let mut m = Mock::default();
        let mut i = Interaction::default();
        i.handle(&mut m, &[kind::POINTER_MOVE, 0.2, 0.5], 1.0);
        assert_eq!(m.log, ["HoverEnter(\"group\")@1", "HoverEnter(\"orb\")@1"]);
        m.log.clear();
        // Moving within the orb, and an empty frame, fire nothing.
        i.handle(&mut m, &[kind::POINTER_MOVE, 0.3, 0.4], 1.1);
        i.handle(&mut m, &[], 1.2);
        assert!(m.log.is_empty(), "{:?}", m.log);
        i.handle(&mut m, &[kind::POINTER_MOVE, 0.9, 0.5], 2.0);
        assert_eq!(
            m.log,
            [
                "HoverLeave(\"orb\")@2",
                "HoverLeave(\"group\")@2",
                "HoverEnter(\"other\")@2"
            ]
        );
        m.log.clear();
        i.handle(&mut m, &[kind::POINTER_LEAVE, 0.0, 0.0], 3.0);
        assert_eq!(m.log, ["HoverLeave(\"other\")@3"]);
        assert!(!i.is_hovering());
    }

    #[test]
    fn click_bubbles_and_hovers_first() {
        let mut m = Mock::default();
        let mut i = Interaction::default();
        i.handle(
            &mut m,
            &[kind::CLICK, 0.1, 0.1, kind::SCROLL, 1.5, 0.0],
            0.5,
        );
        assert_eq!(
            m.log,
            [
                "HoverEnter(\"group\")@0.5",
                "HoverEnter(\"orb\")@0.5",
                "Click(\"orb\")@0.5",
                "Click(\"group\")@0.5",
                "Scroll(1.0)@0.5"
            ]
        );
    }
}
