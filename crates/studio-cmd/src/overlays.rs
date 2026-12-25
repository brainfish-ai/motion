//! Reusable 2D editorial UI and motion-graphics overlay command builders.
//!
//! Aesthetic defaults: solid hex fills, electric-blue UI accents, neutral
//! white/light-gray/dark-gray framing, crisp sans-serif and monospace typography.

use crate::command::{Command, TransformPatch};
use std::collections::BTreeMap;
use studio_db::{
    Easing, FontFamily, Geometry, Shape2d, SvgProps, TextAlign, TextProps, TextStroke,
};

pub const ACCENT_BLUE: &str = "#1d5cff";
pub const INK_DARK: &str = "#17181c";
pub const INK_MUTED: &str = "#5a606c";
pub const PANEL_DARK: &str = "#1d2026";
pub const BORDER_DARK: &str = "#2e323b";
pub const PAPER_LIGHT: &str = "#fbf9f4";
pub const WHITE: &str = "#ffffff";
pub const BORDER_LIGHT: &str = "#d8d4cb";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SurfaceTheme {
    Light,
    Dark,
}

impl SurfaceTheme {
    fn bg(self) -> &'static str {
        match self {
            Self::Light => WHITE,
            Self::Dark => PANEL_DARK,
        }
    }

    fn border(self) -> &'static str {
        match self {
            Self::Light => BORDER_LIGHT,
            Self::Dark => BORDER_DARK,
        }
    }

    fn fg(self) -> &'static str {
        match self {
            Self::Light => INK_DARK,
            Self::Dark => PAPER_LIGHT,
        }
    }

    fn muted(self) -> &'static str {
        match self {
            Self::Light => INK_MUTED,
            Self::Dark => "#a4aab5",
        }
    }
}

fn shape_cmd(
    id: String,
    shape: Shape2d,
    position: [f64; 3],
    color: &str,
    layer: i32,
    opacity: Option<f64>,
) -> Command {
    Command::AddObject {
        id,
        label: None,
        parent: None,
        geometry: Some(Geometry::Shape(Box::new(shape))),
        svg: None,
        text: None,
        layer: Some(layer),
        clip: None,
        opacity,
        color: Some(color.to_string()),
        with_overrides: None,
        transform: Some(TransformPatch {
            position: Some(position),
            rotation: None,
            scale: None,
        }),
        material_id: None,
        visible: Some(true),
        locked: Some(false),
    }
}

struct TextSpec<'a> {
    content: &'a str,
    font: FontFamily,
    size: f64,
    align: TextAlign,
    color: &'a str,
    position: [f64; 3],
    layer: i32,
    stroke: Option<TextStroke>,
}

fn text_cmd(id: String, spec: TextSpec<'_>) -> Command {
    Command::AddObject {
        id,
        label: None,
        parent: None,
        geometry: None,
        svg: None,
        text: Some(TextProps {
            content: spec.content.to_string(),
            font: Some(spec.font),
            size: Some(spec.size),
            max_width: None,
            align: Some(spec.align),
            depth: None,
            letter_spacing: None,
            material: None,
            stroke: spec.stroke,
            animate_in: None,
            dynamic: None,
        }),
        layer: Some(spec.layer),
        clip: None,
        opacity: Some(1.0),
        color: Some(spec.color.to_string()),
        with_overrides: None,
        transform: Some(TransformPatch {
            position: Some(spec.position),
            rotation: None,
            scale: None,
        }),
        material_id: None,
        visible: Some(true),
        locked: Some(false),
    }
}

fn key(object_id: String, property: &str, frame: f64, value: f64, easing: Easing) -> Command {
    Command::SetKeyframe {
        track_id: None,
        object_id,
        property: property.to_string(),
        frame,
        value,
        easing: Some(easing),
    }
}

/// Selection bounding box with corner/edge handles and subtle anchor nodes.
pub fn selection_box(
    prefix: &str,
    center: [f64; 2],
    size: [f64; 2],
    layer: i32,
    accent: &str,
) -> Vec<Command> {
    let [cx, cy] = center;
    let [w, h] = size;
    let (hw, hh) = (w * 0.5, h * 0.5);
    let stroke = (w.min(h) * 0.014).clamp(0.015, 0.06);
    let handle = stroke * 3.8;
    let mut ops = Vec::new();

    ops.push(shape_cmd(
        format!("{prefix}_frame"),
        Shape2d {
            rect: Some([w, h]),
            stroke: Some(stroke),
            radius: Some(0.0),
            ..Default::default()
        },
        [cx, cy, 0.0],
        accent,
        layer,
        Some(0.95),
    ));

    let points = [
        ("tl", cx - hw, cy + hh),
        ("tc", cx, cy + hh),
        ("tr", cx + hw, cy + hh),
        ("ml", cx - hw, cy),
        ("mr", cx + hw, cy),
        ("bl", cx - hw, cy - hh),
        ("bc", cx, cy - hh),
        ("br", cx + hw, cy - hh),
    ];
    for (tag, x, y) in points {
        ops.push(shape_cmd(
            format!("{prefix}_h_{tag}_fill"),
            Shape2d {
                rect: Some([handle, handle]),
                radius: Some(handle * 0.14),
                ..Default::default()
            },
            [x, y, 0.0],
            WHITE,
            layer + 1,
            Some(1.0),
        ));
        ops.push(shape_cmd(
            format!("{prefix}_h_{tag}_ring"),
            Shape2d {
                rect: Some([handle, handle]),
                stroke: Some(stroke * 0.9),
                radius: Some(handle * 0.14),
                ..Default::default()
            },
            [x, y, 0.0],
            accent,
            layer + 2,
            Some(1.0),
        ));
    }

    // Subtle anchor nodes flanking the upper edge.
    let node_r = stroke * 1.65;
    for (i, nx) in [cx - hw * 0.35, cx + hw * 0.35].into_iter().enumerate() {
        ops.push(shape_cmd(
            format!("{prefix}_anchor_{i}"),
            Shape2d {
                circle: Some(node_r),
                ..Default::default()
            },
            [nx, cy + hh, 0.0],
            accent,
            layer + 3,
            Some(0.9),
        ));
    }
    ops
}

/// Compact dark or light prompt/generation-metric pill overlay.
pub fn metric_pill(
    prefix: &str,
    center: [f64; 2],
    size: [f64; 2],
    label: &str,
    value: &str,
    theme: SurfaceTheme,
    layer: i32,
) -> Vec<Command> {
    let [cx, cy] = center;
    let [w, h] = size;
    let border = (h * 0.045).clamp(0.012, 0.04);
    let mut ops = vec![
        shape_cmd(
            format!("{prefix}_bg"),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.5),
                ..Default::default()
            },
            [cx, cy, 0.0],
            theme.bg(),
            layer,
            Some(0.96),
        ),
        shape_cmd(
            format!("{prefix}_border"),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.5),
                stroke: Some(border),
                ..Default::default()
            },
            [cx, cy, 0.0],
            theme.border(),
            layer + 1,
            Some(1.0),
        ),
        shape_cmd(
            format!("{prefix}_dot"),
            Shape2d {
                circle: Some(h * 0.14),
                ..Default::default()
            },
            [cx - w * 0.42, cy, 0.0],
            ACCENT_BLUE,
            layer + 2,
            Some(1.0),
        ),
        text_cmd(
            format!("{prefix}_label"),
            TextSpec {
                content: label,
                font: FontFamily::JetbrainsMono,
                size: h * 0.34,
                align: TextAlign::Left,
                color: theme.muted(),
                position: [cx - w * 0.34, cy, 0.0],
                layer: layer + 2,
                stroke: None,
            },
        ),
    ];
    if !value.is_empty() {
        ops.push(text_cmd(
            format!("{prefix}_value"),
            TextSpec {
                content: value,
                font: FontFamily::SpaceGrotesk,
                size: h * 0.38,
                align: TextAlign::Right,
                color: theme.fg(),
                position: [cx + w * 0.42, cy, 0.0],
                layer: layer + 2,
                stroke: None,
            },
        ));
    }
    ops
}

/// Minimal light or dark browser/app panel mockup frame.
pub fn panel_frame(
    prefix: &str,
    center: [f64; 2],
    size: [f64; 2],
    title: &str,
    theme: SurfaceTheme,
    layer: i32,
) -> Vec<Command> {
    let [cx, cy] = center;
    let [w, h] = size;
    let bar_h = (h * 0.11).clamp(0.28, 0.6);
    let top = cy + h * 0.5;
    let bar_y = top - bar_h * 0.5;
    let border = (h * 0.008).clamp(0.015, 0.045);
    let radius = (h * 0.032).clamp(0.06, 0.2);
    let chrome = match theme {
        SurfaceTheme::Light => "#f2efe9",
        SurfaceTheme::Dark => "#242831",
    };

    let mut ops = vec![
        shape_cmd(
            format!("{prefix}_body"),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(radius),
                ..Default::default()
            },
            [cx, cy, 0.0],
            theme.bg(),
            layer,
            Some(1.0),
        ),
        shape_cmd(
            format!("{prefix}_bar"),
            Shape2d {
                rect: Some([w - border, bar_h]),
                radius: Some(radius * 0.8),
                ..Default::default()
            },
            [cx, bar_y, 0.0],
            chrome,
            layer + 1,
            Some(1.0),
        ),
        shape_cmd(
            format!("{prefix}_divider"),
            Shape2d {
                line: Some(vec![
                    [cx - w * 0.5, top - bar_h],
                    [cx + w * 0.5, top - bar_h],
                ]),
                stroke: Some(border),
                ..Default::default()
            },
            [0.0, 0.0, 0.0],
            theme.border(),
            layer + 2,
            Some(1.0),
        ),
        shape_cmd(
            format!("{prefix}_border"),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(radius),
                stroke: Some(border),
                ..Default::default()
            },
            [cx, cy, 0.0],
            theme.border(),
            layer + 3,
            Some(1.0),
        ),
    ];

    for i in 0..3 {
        ops.push(shape_cmd(
            format!("{prefix}_dot_{i}"),
            Shape2d {
                circle: Some(bar_h * 0.13),
                ..Default::default()
            },
            [cx - w * 0.45 + (i as f64) * (bar_h * 0.42), bar_y, 0.0],
            theme.border(),
            layer + 4,
            Some(1.0),
        ));
    }
    ops.push(text_cmd(
        format!("{prefix}_title"),
        TextSpec {
            content: title,
            font: FontFamily::JetbrainsMono,
            size: bar_h * 0.34,
            align: TextAlign::Center,
            color: theme.muted(),
            position: [cx, bar_y, 0.0],
            layer: layer + 4,
            stroke: None,
        },
    ));
    ops
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CursorWaypoint {
    pub frame: f64,
    pub x: f64,
    pub y: f64,
    pub click: bool,
}

/// Animated mouse cursor moving along waypoints with subtle click dips.
pub fn cursor_path(
    prefix: &str,
    waypoints: &[CursorWaypoint],
    width: f64,
    layer: i32,
) -> Vec<Command> {
    let start = waypoints.first().copied().unwrap_or(CursorWaypoint {
        frame: 0.0,
        x: 0.0,
        y: 0.0,
        click: false,
    });
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 28 32\" width=\"28\" height=\"32\">\
         <path d=\"M2 2 L24 14.5 L14 17.5 L9.5 28 Z\" fill=\"{INK_DARK}\" stroke=\"{WHITE}\" stroke-width=\"2\" stroke-linejoin=\"round\"/>\
         </svg>"
    );
    let id = format!("{prefix}_cursor");
    let mut ops = vec![Command::AddObject {
        id: id.clone(),
        label: None,
        parent: None,
        geometry: None,
        svg: Some(SvgProps {
            src: svg,
            width: Some(width),
            anchor: Some([0.07, 0.06]),
            material: None,
            bones: BTreeMap::new(),
            morph: BTreeMap::new(),
        }),
        text: None,
        layer: Some(layer),
        clip: None,
        opacity: Some(1.0),
        color: None,
        with_overrides: None,
        transform: Some(TransformPatch {
            position: Some([start.x, start.y, 0.0]),
            rotation: None,
            scale: None,
        }),
        material_id: None,
        visible: Some(true),
        locked: Some(false),
    }];
    for wp in waypoints {
        ops.push(key(id.clone(), "pos.x", wp.frame, wp.x, Easing::EaseInOut));
        ops.push(key(id.clone(), "pos.y", wp.frame, wp.y, Easing::EaseInOut));
        if wp.click {
            if wp.frame >= 2.0 {
                ops.push(key(
                    id.clone(),
                    "scale",
                    wp.frame - 2.0,
                    1.0,
                    Easing::EaseOut,
                ));
            }
            ops.push(key(id.clone(), "scale", wp.frame, 0.86, Easing::EaseIn));
            ops.push(key(
                id.clone(),
                "scale",
                wp.frame + 3.0,
                1.0,
                Easing::EaseOut,
            ));
        }
    }
    ops
}

/// Linear progress bar animated from `0.0` to `1.0` across `[start_frame, end_frame]`.
pub fn linear_progress_bar(
    prefix: &str,
    center: [f64; 2],
    size: [f64; 2],
    start_frame: f64,
    end_frame: f64,
    theme: SurfaceTheme,
    layer: i32,
) -> Vec<Command> {
    let [cx, cy] = center;
    let [w, h] = size;
    let fill_id = format!("{prefix}_fill");
    vec![
        shape_cmd(
            format!("{prefix}_track"),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.5),
                ..Default::default()
            },
            [cx, cy, 0.0],
            theme.border(),
            layer,
            Some(0.65),
        ),
        shape_cmd(
            fill_id.clone(),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.5),
                ..Default::default()
            },
            [cx - w * 0.5, cy, 0.0],
            ACCENT_BLUE,
            layer + 1,
            Some(1.0),
        ),
        key(
            fill_id.clone(),
            "scale.x",
            start_frame,
            0.01,
            Easing::Linear,
        ),
        key(fill_id.clone(), "scale.x", end_frame, 1.0, Easing::EaseOut),
        key(
            fill_id.clone(),
            "pos.x",
            start_frame,
            cx - w * 0.5,
            Easing::Linear,
        ),
        key(fill_id, "pos.x", end_frame, cx, Easing::EaseOut),
    ]
}

/// Configuration for a circular progress ring.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CircularProgressSpec {
    pub center: [f64; 2],
    pub radius: f64,
    pub stroke: f64,
    pub start_frame: f64,
    pub end_frame: f64,
    pub target: f64,
    pub theme: SurfaceTheme,
    pub layer: i32,
}

/// Circular progress ring animated via `trim_end` from `0.0` to `target`.
pub fn circular_progress_bar(prefix: &str, spec: CircularProgressSpec) -> Vec<Command> {
    let [cx, cy] = spec.center;
    let arc_id = format!("{prefix}_arc");
    let clamped = spec.target.clamp(0.01, 1.0);
    vec![
        shape_cmd(
            format!("{prefix}_track"),
            Shape2d {
                circle: Some(spec.radius),
                stroke: Some(spec.stroke),
                ..Default::default()
            },
            [cx, cy, 0.0],
            spec.theme.border(),
            spec.layer,
            Some(0.55),
        ),
        shape_cmd(
            arc_id.clone(),
            Shape2d {
                circle: Some(spec.radius),
                stroke: Some(spec.stroke),
                round: Some(true),
                trim: Some([0.0, 0.01]),
                ..Default::default()
            },
            [cx, cy, 0.0],
            ACCENT_BLUE,
            spec.layer + 1,
            Some(1.0),
        ),
        key(
            arc_id.clone(),
            "trim_end",
            spec.start_frame,
            0.0,
            Easing::Linear,
        ),
        key(arc_id, "trim_end", spec.end_frame, clamped, Easing::EaseOut),
    ]
}

/// Configuration for a toast notification pop-in.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ToastSpec<'a> {
    pub center: [f64; 2],
    pub size: [f64; 2],
    pub title: &'a str,
    pub subtitle: &'a str,
    pub in_frame: f64,
    pub out_frame: f64,
    pub theme: SurfaceTheme,
    pub layer: i32,
}

/// Toast notification pop-in with slide and opacity keyframes.
pub fn toast_notification(prefix: &str, spec: ToastSpec<'_>) -> Vec<Command> {
    let [cx, cy] = spec.center;
    let [w, h] = spec.size;
    let rise = h * 0.45;
    let border = (h * 0.028).clamp(0.012, 0.035);
    let ids = [
        format!("{prefix}_bg"),
        format!("{prefix}_border"),
        format!("{prefix}_accent"),
        format!("{prefix}_title"),
        format!("{prefix}_sub"),
    ];
    let mut ops = vec![
        shape_cmd(
            ids[0].clone(),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.2),
                ..Default::default()
            },
            [cx, cy - rise, 0.0],
            spec.theme.bg(),
            spec.layer,
            Some(0.0),
        ),
        shape_cmd(
            ids[1].clone(),
            Shape2d {
                rect: Some([w, h]),
                radius: Some(h * 0.2),
                stroke: Some(border),
                ..Default::default()
            },
            [cx, cy - rise, 0.0],
            spec.theme.border(),
            spec.layer + 1,
            Some(0.0),
        ),
        shape_cmd(
            ids[2].clone(),
            Shape2d {
                rect: Some([h * 0.09, h * 0.56]),
                radius: Some(h * 0.045),
                ..Default::default()
            },
            [cx - w * 0.43, cy - rise, 0.0],
            ACCENT_BLUE,
            spec.layer + 2,
            Some(0.0),
        ),
        text_cmd(
            ids[3].clone(),
            TextSpec {
                content: spec.title,
                font: FontFamily::InterBold,
                size: h * 0.25,
                align: TextAlign::Left,
                color: spec.theme.fg(),
                position: [cx - w * 0.36, cy + h * 0.14 - rise, 0.0],
                layer: spec.layer + 2,
                stroke: None,
            },
        ),
        text_cmd(
            ids[4].clone(),
            TextSpec {
                content: spec.subtitle,
                font: FontFamily::JetbrainsMono,
                size: h * 0.18,
                align: TextAlign::Left,
                color: spec.theme.muted(),
                position: [cx - w * 0.36, cy - h * 0.17 - rise, 0.0],
                layer: spec.layer + 2,
                stroke: None,
            },
        ),
    ];
    let base_y = [cy, cy, cy, cy + h * 0.14, cy - h * 0.17];
    for (id, y) in ids.iter().zip(base_y) {
        ops.push(key(
            id.clone(),
            "opacity",
            spec.in_frame,
            0.0,
            Easing::EaseOut,
        ));
        ops.push(key(
            id.clone(),
            "opacity",
            spec.in_frame + 6.0,
            1.0,
            Easing::EaseOut,
        ));
        ops.push(key(
            id.clone(),
            "opacity",
            spec.out_frame - 6.0,
            1.0,
            Easing::EaseIn,
        ));
        ops.push(key(
            id.clone(),
            "opacity",
            spec.out_frame,
            0.0,
            Easing::EaseIn,
        ));
        ops.push(key(
            id.clone(),
            "pos.y",
            spec.in_frame,
            y - rise,
            Easing::EaseOut,
        ));
        ops.push(key(
            id.clone(),
            "pos.y",
            spec.in_frame + 8.0,
            y,
            Easing::EaseOut,
        ));
    }
    ops
}

/// Configuration for a stroke-to-fill headline reveal.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HeadlineSpec<'a> {
    pub content: &'a str,
    pub center: [f64; 2],
    pub size: f64,
    pub start_frame: f64,
    pub fill_frame: f64,
    pub stroke_color: &'a str,
    pub fill_color: &'a str,
    pub layer: i32,
}

/// Stroke-to-fill headline reveal: outlined typography appears first, then solid ink locks in.
pub fn stroke_to_fill_headline(prefix: &str, spec: HeadlineSpec<'_>) -> Vec<Command> {
    let [cx, cy] = spec.center;
    let stroke_id = format!("{prefix}_stroke");
    let fill_id = format!("{prefix}_fill");
    vec![
        text_cmd(
            stroke_id.clone(),
            TextSpec {
                content: spec.content,
                font: FontFamily::DisplayBlack,
                size: spec.size,
                align: TextAlign::Center,
                color: spec.stroke_color,
                position: [cx, cy, 0.0],
                layer: spec.layer,
                stroke: Some(TextStroke {
                    color: Some(spec.stroke_color.to_string()),
                    width: (spec.size * 0.025).max(0.015),
                }),
            },
        ),
        text_cmd(
            fill_id.clone(),
            TextSpec {
                content: spec.content,
                font: FontFamily::DisplayBlack,
                size: spec.size,
                align: TextAlign::Center,
                color: spec.fill_color,
                position: [cx, cy, 0.0],
                layer: spec.layer + 1,
                stroke: None,
            },
        ),
        key(
            stroke_id.clone(),
            "opacity",
            spec.start_frame,
            0.0,
            Easing::EaseOut,
        ),
        key(
            stroke_id.clone(),
            "opacity",
            spec.start_frame + 6.0,
            1.0,
            Easing::EaseOut,
        ),
        key(
            stroke_id.clone(),
            "opacity",
            spec.fill_frame + 6.0,
            1.0,
            Easing::EaseInOut,
        ),
        key(
            stroke_id,
            "opacity",
            spec.fill_frame + 12.0,
            0.0,
            Easing::EaseInOut,
        ),
        key(
            fill_id.clone(),
            "opacity",
            spec.fill_frame,
            0.0,
            Easing::EaseInOut,
        ),
        key(
            fill_id,
            "opacity",
            spec.fill_frame + 10.0,
            1.0,
            Easing::EaseOut,
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{Studio, TurnRequest, TurnStatus};
    use studio_db::seeds;

    #[test]
    fn all_editorial_overlay_helpers_validate_and_apply() {
        let mut commands = Vec::new();
        commands.extend(selection_box(
            "sel",
            [0.0, 0.0],
            [3.0, 2.0],
            20,
            ACCENT_BLUE,
        ));
        commands.extend(metric_pill(
            "pill",
            [0.0, 2.2],
            [4.0, 0.6],
            "MODEL",
            "Nano Banana 3",
            SurfaceTheme::Dark,
            30,
        ));
        commands.extend(panel_frame(
            "panel",
            [0.0, -0.2],
            [6.0, 3.6],
            "motion-studio / 48s",
            SurfaceTheme::Light,
            5,
        ));
        commands.extend(cursor_path(
            "ptr",
            &[
                CursorWaypoint {
                    frame: 0.0,
                    x: -2.0,
                    y: 1.0,
                    click: false,
                },
                CursorWaypoint {
                    frame: 24.0,
                    x: 0.5,
                    y: -0.4,
                    click: true,
                },
            ],
            0.35,
            50,
        ));
        commands.extend(linear_progress_bar(
            "lbar",
            [0.0, -2.4],
            [4.5, 0.14],
            0.0,
            72.0,
            SurfaceTheme::Light,
            40,
        ));
        commands.extend(circular_progress_bar(
            "cbar",
            CircularProgressSpec {
                center: [3.2, 2.2],
                radius: 0.32,
                stroke: 0.045,
                start_frame: 0.0,
                end_frame: 48.0,
                target: 0.88,
                theme: SurfaceTheme::Dark,
                layer: 40,
            },
        ));
        commands.extend(toast_notification(
            "toast",
            ToastSpec {
                center: [2.4, -2.1],
                size: [3.2, 0.78],
                title: "Vectorized SVG ready",
                subtitle: "18 shapes, 0.1s",
                in_frame: 12.0,
                out_frame: 84.0,
                theme: SurfaceTheme::Dark,
                layer: 60,
            },
        ));
        commands.extend(stroke_to_fill_headline(
            "headline",
            HeadlineSpec {
                content: "DRAW WITH VECTOR",
                center: [0.0, 1.4],
                size: 0.65,
                start_frame: 0.0,
                fill_frame: 18.0,
                stroke_color: ACCENT_BLUE,
                fill_color: INK_DARK,
                layer: 70,
            },
        ));

        let mut studio = Studio::open(seeds::load("empty-studio").unwrap()).unwrap();
        let turn = studio.run_turn(TurnRequest {
            thread: "thread_main".into(),
            prompt: "Add editorial 2D overlays".into(),
            reply: "Added overlays.".into(),
            commands,
            ..TurnRequest::default()
        });
        assert_eq!(turn.status, TurnStatus::Applied, "{}", turn.reply);
        assert!(studio.store().objects().any(|o| o.id == "sel_frame"));
        assert!(studio.store().objects().any(|o| o.id == "pill_bg"));
        assert!(studio.store().objects().any(|o| o.id == "panel_body"));
        assert!(studio.store().objects().any(|o| o.id == "ptr_cursor"));
        assert!(studio.store().objects().any(|o| o.id == "lbar_fill"));
        assert!(studio.store().objects().any(|o| o.id == "cbar_arc"));
        assert!(studio.store().objects().any(|o| o.id == "toast_bg"));
        assert!(studio.store().objects().any(|o| o.id == "headline_fill"));
    }

    #[test]
    fn cursor_click_at_frame_zero_and_progress_bar_scale_x_only() {
        let ptr_cmds = cursor_path(
            "c0",
            &[CursorWaypoint {
                frame: 0.0,
                x: 1.0,
                y: 2.0,
                click: true,
            }],
            0.35,
            10,
        );
        for cmd in &ptr_cmds {
            if let Command::SetKeyframe { frame, .. } = cmd {
                assert!(*frame >= 0.0, "negative keyframe generated: {frame}");
            }
        }
        assert!(ptr_cmds.iter().any(|c| matches!(
            c,
            Command::SetKeyframe {
                frame,
                property,
                ..
            } if *frame == 0.0 && property == "scale"
        )));

        let bar_cmds = linear_progress_bar(
            "p0",
            [0.0, 0.0],
            [4.0, 0.2],
            0.0,
            48.0,
            SurfaceTheme::Dark,
            20,
        );
        let scale_props: Vec<&str> = bar_cmds
            .iter()
            .filter_map(|c| match c {
                Command::SetKeyframe { property, .. } if property.starts_with("scale") => {
                    Some(property.as_str())
                }
                _ => None,
            })
            .collect();
        assert!(!scale_props.is_empty());
        assert!(
            scale_props.iter().all(|p| *p == "scale.x"),
            "{scale_props:?}"
        );
    }
}
