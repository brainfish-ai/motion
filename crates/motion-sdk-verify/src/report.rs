//! The verify report: what failed, by how much, and how to fix it.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Result of checking a scene against its checks. `ok` is true only when
/// the scene is valid and every check passed.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct VerifyReport {
    /// Every check passed.
    pub ok: bool,
    /// Number of checks in the document.
    pub checks: u32,
    /// Number that passed.
    pub passed: u32,
    /// One entry per failed check (or one `invalid_scene` / `invalid_checks`
    /// entry when nothing could be checked), in check order.
    pub failures: Vec<VerifyFailure>,
}

/// One failed expectation, written for an agent to act on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct VerifyFailure {
    /// Position of the check in `checks` (absent for document errors).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    /// Stable failure code.
    pub code: FailureCode,
    /// The name given to a custom check.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// The predicate, such as `"moves"` (`"custom"` for custom checks,
    /// empty for document errors).
    pub check: String,
    /// The node the check is about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
    /// The second node, for checks that compare two.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other: Option<String>,
    /// The `[start, end]` seconds that were checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<[f64; 2]>,
    /// The first time, in seconds, where the check failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<f64>,
    /// What the check wanted (numbers in world units, seconds, degrees or
    /// frame fractions).
    pub expected: Value,
    /// What the scene does.
    pub actual: Value,
    /// One sentence: expected versus actual.
    pub message: String,
    /// A concrete next edit to the scene.
    pub hint: String,
}

/// Why a check failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FailureCode {
    /// The scene has validation errors, so nothing was checked.
    InvalidScene,
    /// The checks document does not parse, or a check is malformed.
    InvalidChecks,
    /// A check names a node that is not in the scene (after expansion).
    UnknownNode,
    /// The window ends before it starts.
    EmptyWindow,
    /// The node moved the right way, but not far enough.
    MovedTooLittle,
    /// The node moved the opposite way.
    MovedWrongWay,
    /// The node moved during a window where it should stay still.
    NotStill,
    /// The node is not at the expected position.
    WrongPosition,
    /// The rotation changed by the wrong amount.
    WrongRotation,
    /// The scale changed by the wrong amount.
    WrongScale,
    /// The node is hidden or transparent when it should be shown.
    NotVisible,
    /// The node is shown when it should be hidden.
    NotHidden,
    /// The node is never shown.
    NeverAppears,
    /// The node appears at the same time as, or after, the other.
    AppearsTooLate,
    /// Opacity does not go from low to high over the window.
    NotFadingIn,
    /// Opacity does not go from high to low over the window.
    NotFadingOut,
    /// The two nodes never touch on screen (or not throughout).
    NoOverlap,
    /// The two nodes touch on screen when they should not.
    UnexpectedOverlap,
    /// The node is on the wrong side of the other.
    WrongSide,
    /// Part of the node leaves the frame.
    OutOfFrame,
    /// The node has a different color.
    WrongColor,
    /// One of the two nodes never animates, so there is no order to check.
    NoMotion,
    /// The node's animation overlaps or follows the other's.
    MotionOutOfOrder,
    /// A custom check (`custom()` in `@motion-sdk/scene`) returned a
    /// failure.
    CustomCheckFailed,
    /// A custom check threw an error, such as a typo in a node id, instead
    /// of returning.
    CustomCheckError,
    /// A planted node slid on screen during its window.
    FootSlid,
    /// An IK chain's end did not reach its goal.
    IkUnreached,
    /// The node drifted away from the node it should stay attached to.
    Drifted,
    /// A swing foot did not rise far enough on screen.
    LowLift,
}

impl FailureCode {
    /// The code as written in JSON.
    pub fn as_str(self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_default()
    }
}

impl VerifyReport {
    /// Human-readable lines, one block per failure, then a summary.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        for f in &self.failures {
            let idx = f.index.map(|i| format!("[{i}] ")).unwrap_or_default();
            let who = match (&f.node, &f.other) {
                (Some(n), Some(o)) => format!(" {n} / {o}"),
                (Some(n), None) => format!(" {n}"),
                _ => String::new(),
            };
            let check = match &f.name {
                Some(n) => format!("{} {n}", f.check),
                None => f.check.clone(),
            };
            out += &format!(
                "FAIL {idx}{check}{who} ({}): {}\n  hint: {}\n",
                f.code.as_str(),
                f.message,
                f.hint
            );
        }
        out += &format!("{} of {} checks passed\n", self.passed, self.checks);
        out
    }
}
