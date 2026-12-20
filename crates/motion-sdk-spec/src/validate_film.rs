//! Checks on the film fields: shot ownership, sequences, time remaps,
//! dissolves and dips, the per-shot texture budget, glow and weather.

use super::*;
use crate::film::{self, Weather, MAX_MAPS, MAX_MATERIALS};
use crate::ShotTransition;

pub(super) fn check(cx: &mut Ctx) {
    let scene = cx.scene;
    let n = scene.shots.len();
    for (k, shot) in scene.shots.iter().enumerate() {
        let base = format!("/shots/{k}");
        for (i, id) in shot.nodes.iter().enumerate() {
            if !scene.nodes.contains_key(id) {
                let fix = cx.suggest_node(id);
                cx.dangling(
                    format!("{base}/nodes/{i}"),
                    format!("shot {k} owns node `{id}`, which does not exist"),
                    fix,
                );
            }
        }
        if let Some(q) = &shot.sequence {
            if !scene.sequences.contains_key(q) {
                let fix = match did_you_mean(q, scene.sequences.keys().map(String::as_str)) {
                    Some(s) => format!("did you mean sequence `{s}`? otherwise add it: {{\"op\":\"add\",\"path\":\"/sequences/{}\",\"value\":{{}}}}", escape_pointer(q)),
                    None => format!("{{\"op\":\"add\",\"path\":\"/sequences/{}\",\"value\":{{}}}}", escape_pointer(q)),
                };
                cx.dangling(
                    format!("{base}/sequence"),
                    format!("shot {k} is in sequence `{q}`, which is not in `sequences`"),
                    fix,
                );
            }
        }
        if let Some(r) = &shot.remap {
            check_remap(cx, r, shot.duration, &format!("{base}/remap"));
        }
        if let Some(p) = &shot.post {
            check_post_override(cx, p, &format!("{base}/post"));
        }
        match &shot.transition {
            Some(ShotTransition::Dissolve { duration }) => {
                cx.positive(
                    format!("{base}/transition/dissolve/duration"),
                    "dissolve duration",
                    *duration,
                );
                if k == 0 {
                    cx.report.warn(
                        "transition_without_cut",
                        format!("{base}/transition"),
                        "the first shot has no shot before it to dissolve from",
                        format!("fade in from black instead: {{\"op\":\"replace\",\"path\":\"{base}/transition\",\"value\":{{\"dip\":{{\"duration\":{}}}}}}}", duration * 2.0),
                    );
                }
            }
            Some(ShotTransition::Dip { duration, hold, .. }) => {
                cx.positive(
                    format!("{base}/transition/dip/duration"),
                    "dip duration",
                    *duration,
                );
                if *hold < 0.0 || *hold > *duration {
                    cx.report.error(
                        "out_of_range",
                        format!("{base}/transition/dip/hold"),
                        format!("dip hold is {hold}s, must be between 0 and its duration ({duration}s)"),
                        format!("{{\"op\":\"replace\",\"path\":\"{base}/transition/dip/hold\",\"value\":{}}}", (duration * 0.5).max(0.0)),
                    );
                }
            }
            _ => {}
        }
        if let (Some(tr), true) = (&shot.transition, k > 0) {
            let half = film::transition_span(tr) * 0.5;
            let short = scene.shots[k - 1].duration.min(shot.duration);
            if half > short + 1e-9 {
                let name = match tr {
                    ShotTransition::Flash { .. } => "flash",
                    ShotTransition::Fade { .. } => "fade",
                    ShotTransition::Wipe { .. } => "wipe",
                    ShotTransition::Whip { .. } => "whip",
                    ShotTransition::Dissolve { .. } => "dissolve",
                    ShotTransition::Dip { .. } => "dip",
                };
                cx.report.warn(
                    "transition_too_long",
                    format!("{base}/transition/{name}/duration"),
                    format!("the {name} runs {half:.3}s each side of the cut, longer than the shorter of the two shots ({short:.3}s)"),
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/transition/{name}/duration\",\"value\":{}}}", short * 2.0),
                );
            }
        }
    }
    for (name, q) in &scene.sequences {
        let path = pointer(["sequences", name]);
        if let Some(p) = &q.post {
            check_post_override(cx, p, &format!("{path}/post"));
        }
        if cx.mode == Mode::Final
            && !scene
                .shots
                .iter()
                .any(|s| s.sequence.as_ref() == Some(name))
        {
            cx.report.warn(
                "unused",
                path.clone(),
                format!("sequence `{name}` has no shots"),
                format!("put a shot in it: {{\"op\":\"add\",\"path\":\"/shots/0/sequence\",\"value\":\"{name}\"}}, or remove it: {{\"op\":\"remove\",\"path\":\"{path}\"}}"),
            );
        }
    }
    if n > 0 {
        check_budget(cx);
    }
    for (name, m) in &scene.materials {
        let Some(g) = &m.glow else { continue };
        let path = pointer(["materials", name, "glow"]);
        cx.range(format!("{path}/rim"), "glow rim", g.rim as f64, 0.0, 4.0);
        cx.range(
            format!("{path}/power"),
            "glow power",
            g.power as f64,
            0.5,
            8.0,
        );
        let r = m.resolve();
        let dark = r.emissive.r + r.emissive.g + r.emissive.b <= 0.0 || r.emissive_intensity <= 0.0;
        if dark {
            cx.report.warn(
                "glow_without_emissive",
                path.clone(),
                format!("material `{name}` glows with its emissive colour, but it emits nothing"),
                format!("{{\"op\":\"add\",\"path\":\"{}\",\"value\":\"#ff4d6d\"}} and {{\"op\":\"add\",\"path\":\"{}\",\"value\":2}}", pointer(["materials", name, "emissive"]), pointer(["materials", name, "emissive_intensity"])),
            );
        }
        if let Some(p) = &g.pulse {
            if let Some(bpm) = p.bpm {
                cx.range(format!("{path}/pulse/bpm"), "pulse bpm", bpm, 1.0, 400.0);
            }
            cx.range(
                format!("{path}/pulse/depth"),
                "pulse depth",
                p.depth as f64,
                0.0,
                1.0,
            );
            cx.range(
                format!("{path}/pulse/every"),
                "pulse every",
                p.every as f64,
                1.0,
                64.0,
            );
        }
    }
    for (id, node) in &scene.nodes {
        let Some(w) = &node.weather else { continue };
        let (kind, intensity, area) = match w {
            Weather::Rain(r) => ("rain", r.intensity, r.area),
            Weather::Snow(s) => ("snow", s.intensity, s.area),
            Weather::Fog(m) => ("fog", m.intensity, m.area),
        };
        let path = format!("{}/weather/{kind}", pointer(["nodes", id]));
        cx.range(
            format!("{path}/intensity"),
            "weather intensity",
            intensity as f64,
            0.0,
            2.0,
        );
        for (i, a) in area.iter().enumerate() {
            cx.positive(format!("{path}/area/{i}"), "weather area", *a as f64);
        }
        if let Weather::Rain(r) = w {
            cx.range(format!("{path}/wet"), "wet sheen", r.wet as f64, 0.0, 1.0);
            if let Some(t) = &r.wet_target {
                if !scene.nodes.contains_key(t) {
                    let fix = cx.suggest_node(t);
                    cx.dangling(
                        format!("{path}/wet_target"),
                        format!("rain wets node `{t}`, which does not exist"),
                        fix,
                    );
                }
            }
            if r.wet > 0.0 && r.wet_surfaces == crate::WetSurfaces::All {
                cx.report.warn(
                    "wet_everywhere",
                    format!("{path}/wet_surfaces"),
                    "rain puts a glossy clear lacquer on every surface, walls included: the street looks varnished and bumpy walls can glint with specks",
                    format!("wet only what faces the sky: {{\"op\":\"remove\",\"path\":\"{path}/wet_surfaces\"}}"),
                );
            }
        }
    }
    for (name, m) in &scene.materials {
        let path = pointer(["materials", name]);
        if let Some(w) = m.wet {
            cx.range(format!("{path}/wet"), "wet", w as f64, 0.0, 1.0);
        }
        if let Some(f) = &m.finish {
            check_finish(cx, f, m, &path);
        }
    }
    check_staging(cx);
    check_lights(cx);
}

fn check_finish(cx: &mut Ctx, f: &crate::Finish, m: &crate::Material, path: &str) {
    let o = f.options();
    let fp = format!("{path}/finish/{}", f.name());
    if let Some(v) = o.scale {
        cx.range(format!("{fp}/scale"), "finish scale", v as f64, 0.05, 100.0);
    }
    if let Some(v) = o.bump {
        cx.range(format!("{fp}/bump"), "finish bump", v as f64, 0.0, 2.0);
    }
    if let Some(r) = o.repeat {
        for (i, v) in r.iter().enumerate() {
            cx.positive(format!("{fp}/repeat/{i}"), "finish repeat", *v as f64);
        }
    }
    if let Some(v) = o.puddles {
        cx.range(format!("{fp}/puddles"), "puddles", v as f64, 0.0, 1.0);
        if !matches!(f, crate::Finish::Asphalt(_) | crate::Finish::Stone(_)) {
            cx.report.warn(
                "finish_option_ignored",
                format!("{fp}/puddles"),
                format!("only asphalt and stone hold puddles, not {}", f.name()),
                format!("{{\"op\":\"remove\",\"path\":\"{fp}/puddles\"}}"),
            );
        }
    }
    if m.outline.is_some() && f.world_scale().is_some() {
        cx.report.warn(
            "finish_option_ignored",
            fp,
            "an outlined material maps its finish with the geometry's UVs, not in world metres",
            format!(
                "{{\"op\":\"add\",\"path\":\"{path}/finish/{}/repeat\",\"value\":[2,2]}}",
                f.name()
            ),
        );
    }
}

fn check_staging(cx: &mut Ctx) {
    let scene = cx.scene;
    for (id, node) in &scene.nodes {
        let path = pointer(["nodes", id]);
        if let Some(c) = &node.contact_shadow {
            if let Some(o) = c.opacity {
                cx.range(
                    format!("{path}/contact_shadow/opacity"),
                    "contact shadow opacity",
                    o as f64,
                    0.0,
                    1.0,
                );
            }
            for (i, v) in c.size.iter().flatten().enumerate() {
                cx.positive(
                    format!("{path}/contact_shadow/size/{i}"),
                    "contact shadow size",
                    *v as f64,
                );
            }
        }
        match &node.practical {
            Some(crate::Practical::Lamp(l)) => {
                cx.range(
                    format!("{path}/practical/lamp/angle"),
                    "lamp angle",
                    l.angle as f64,
                    1.0,
                    89.0,
                );
                cx.range(
                    format!("{path}/practical/lamp/penumbra"),
                    "lamp penumbra",
                    l.penumbra as f64,
                    0.0,
                    1.0,
                );
            }
            Some(crate::Practical::Glow(g)) => {
                cx.positive(
                    format!("{path}/practical/glow/range"),
                    "glow range",
                    g.range as f64,
                );
                let emits = node
                    .mesh
                    .as_ref()
                    .and_then(|m| m.material.as_deref())
                    .and_then(|m| scene.materials.get(m))
                    .is_some_and(|m| m.emissive.is_some());
                if g.color.is_none() && !emits {
                    cx.report.warn(
                        "practical_without_emissive",
                        format!("{path}/practical/glow"),
                        format!("node `{id}` casts glow light but its material emits nothing, so the light comes from nowhere"),
                        format!("give the light a colour: {{\"op\":\"add\",\"path\":\"{path}/practical/glow/color\",\"value\":\"#ffd29a\"}}, and its material an `emissive`"),
                    );
                }
            }
            None => {}
        }
        if let Some(r) = node.dome.as_ref().and_then(|d| d.radius) {
            cx.positive(format!("{path}/dome/radius"), "dome radius", r as f64);
        }
    }
}

/// The renderer draws 8 non-ambient lights; the rest are dropped. With
/// shots owning nodes, lights riding on another shot's nodes don't count.
fn check_lights(cx: &mut Ctx) {
    let scene = cx.scene;
    let owned = scene.shots.iter().any(|s| !s.nodes.is_empty());
    let sets: Vec<(String, Vec<usize>)> = if owned {
        (0..scene.shots.len())
            .map(|k| (format!("shot {k}"), vec![k]))
            .collect()
    } else {
        vec![("the scene".to_string(), Vec::new())]
    };
    for (what, active) in sets {
        let view = if active.is_empty() {
            std::borrow::Cow::Borrowed(scene)
        } else {
            std::borrow::Cow::Owned(film::view(scene, &active))
        };
        let rig = view.lighting.effective_rig().map_or(0, |r| {
            r.lights()
                .iter()
                .filter(|l| !matches!(l, crate::Light::Ambient { .. }))
                .count()
        });
        let named: Vec<&String> = view
            .lighting
            .lights
            .iter()
            .filter(|(_, l)| !matches!(l, crate::Light::Ambient { .. }))
            .map(|(k, _)| k)
            .collect();
        let total = rig + named.len();
        if total > MAX_LIGHTS {
            let dropped: Vec<&str> = named
                .iter()
                .skip(MAX_LIGHTS.saturating_sub(rig))
                .map(|k| k.as_str())
                .collect();
            cx.report.warn(
                "too_many_lights",
                "/lighting/lights".into(),
                format!("{what} has {total} lights ({rig} from the rig); only {MAX_LIGHTS} render, so {} are dropped", dropped.join(", ")),
                if owned || scene.shots.is_empty() {
                    "remove some, or set `\"rig\": null` and light with your own".to_string()
                } else {
                    "let each shot own its set (`shots[].nodes`) and put each set's lights on a node it owns (`parent`), so only the playing shot's lights count".to_string()
                },
            );
            return;
        }
    }
}

/// Non-ambient lights one frame draws.
pub const MAX_LIGHTS: usize = 8;

fn check_remap(cx: &mut Ctx, r: &crate::TimeRemap, duration: f64, base: &str) {
    if r.speed < 0.0 {
        cx.report.error(
            "out_of_range",
            format!("{base}/speed"),
            format!(
                "remap speed is {}, must be 0 or more (use `reverse` to play backwards)",
                r.speed
            ),
            format!(
                "{{\"op\":\"replace\",\"path\":\"{base}/speed\",\"value\":{}}}",
                -r.speed
            ),
        );
    }
    if let Some(f) = r.freeze {
        if f < 0.0 || f > duration {
            cx.report.warn(
                "out_of_range",
                format!("{base}/freeze"),
                format!("freeze at {f}s is outside the shot (0 to {duration}s)"),
                format!(
                    "{{\"op\":\"replace\",\"path\":\"{base}/freeze\",\"value\":{}}}",
                    f.clamp(0.0, duration)
                ),
            );
        }
    }
    if r.keys.windows(2).any(|w| w[1].t <= w[0].t) {
        let mut sorted = r.keys.clone();
        sorted.sort_by(|a, b| a.t.total_cmp(&b.t));
        sorted.dedup_by(|b, a| b.t == a.t);
        let value = serde_json::to_string(&sorted).unwrap_or_default();
        cx.report.error(
            "unsorted_keyframes",
            format!("{base}/keys"),
            "remap keys must have strictly increasing `t`",
            format!("{{\"op\":\"replace\",\"path\":\"{base}/keys\",\"value\":{value}}}"),
        );
    }
    for (i, key) in r.keys.iter().enumerate() {
        check_easing(cx, &key.easing, format!("{base}/keys/{i}/easing"));
    }
}

fn check_post_override(cx: &mut Ctx, p: &crate::PostOverride, base: &str) {
    let fields = [
        ("exposure", p.exposure, -8.0, 8.0),
        ("bloom", p.bloom, 0.0, 2.0),
        ("bloom_threshold", p.bloom_threshold, 0.0, 16.0),
        ("bloom_radius", p.bloom_radius, 0.0, 1.0),
        ("mist", p.mist, 0.0, 1.0),
        ("vignette", p.vignette, 0.0, 1.0),
        ("grain", p.grain, 0.0, 1.0),
        ("chromatic_aberration", p.chromatic_aberration, 0.0, 1.0),
    ];
    for (name, v, min, max) in fields {
        if let Some(v) = v {
            cx.range(format!("{base}/{name}"), name, v as f64, min, max);
        }
    }
    if let Some(d) = &p.dof {
        if let Some(f) = &d.focus {
            if !cx.scene.nodes.contains_key(f) {
                let fix = cx.suggest_node(f);
                cx.dangling(
                    format!("{base}/dof/focus"),
                    format!("depth of field focuses on node `{f}`, which does not exist"),
                    fix,
                );
            }
        }
    }
}

/// One frame holds 64 texture maps and 111 named materials. With shots
/// owning nodes only the playing shot's (both shots' in a dissolve) count.
fn check_budget(cx: &mut Ctx) {
    let scene = cx.scene;
    let (maps, mats) = film::table_use(scene);
    if maps <= MAX_MAPS && mats <= MAX_MATERIALS {
        return;
    }
    let owned = scene.shots.iter().any(|s| !s.nodes.is_empty());
    if !owned {
        let root = scene
            .nodes
            .iter()
            .find(|(_, n)| n.parent.is_none())
            .map_or("set", |(id, _)| id.as_str());
        cx.report.warn(
            "texture_budget",
            "/shots/0/nodes".into(),
            format!("the scene maps {maps} textures with {mats} materials, more than one frame holds ({MAX_MAPS} maps, {MAX_MATERIALS} materials); the rest draw as plain colour"),
            format!("let each shot own the nodes it shows, so only its textures load: {{\"op\":\"add\",\"path\":\"/shots/0/nodes\",\"value\":[\"{root}\"]}} (film() does this for sets and takes)"),
        );
        return;
    }
    let mut sets: Vec<(String, Vec<usize>)> = (0..scene.shots.len())
        .map(|k| (format!("/shots/{k}/nodes"), vec![k]))
        .collect();
    for (k, s) in scene.shots.iter().enumerate().skip(1) {
        if matches!(s.transition, Some(ShotTransition::Dissolve { .. })) {
            sets.push((format!("/shots/{k}/transition"), vec![k - 1, k]));
        }
    }
    for (path, active) in sets {
        let (maps, mats) = film::table_use(&film::view(scene, &active));
        if maps > MAX_MAPS || mats > MAX_MATERIALS {
            let what = if active.len() > 1 {
                format!(
                    "the dissolve into shot {} draws shots {} and {} together",
                    active[1], active[0], active[1]
                )
            } else {
                format!("shot {} draws", active[0])
            };
            cx.report.warn(
                "texture_budget",
                path,
                format!("{what} with {maps} texture maps and {mats} materials, more than one frame holds ({MAX_MAPS} maps, {MAX_MATERIALS} materials); the rest draw as plain colour"),
                "share textures between materials, combine maps into an atlas, or move some nodes into another shot's `nodes`".to_string(),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{validate_value, Mode};
    use serde_json::json;

    fn codes(v: serde_json::Value) -> Vec<(String, String)> {
        validate_value(&v, Mode::Final)
            .report
            .issues
            .into_iter()
            .map(|i| (i.code, i.path))
            .collect()
    }

    fn has(v: serde_json::Value, code: &str, path: &str) {
        let got = codes(v);
        assert!(
            got.iter().any(|(c, p)| c == code && p == path),
            "want {code} at {path}, got {got:?}"
        );
    }

    #[test]
    fn materials_only_drawn_wet_count_as_used() {
        let scene = json!({
            "materials": {"road": {"color": "#303030"}},
            "nodes": {
                "street": {},
                "ground": {"parent": "street", "mesh": {"geometry": {"plane": {}}, "material": "road"}},
                "rain": {"parent": "street", "weather": {"rain": {"wet": 0.8}}}
            }
        });
        assert!(!codes(scene).iter().any(|(c, _)| c == "unused"));
        assert_eq!(crate::film::wet_source("road_wet80"), Some("road"));
        assert_eq!(crate::film::wet_source("road_wet"), None);
    }

    #[test]
    fn shot_ownership_and_sequences_are_checked() {
        has(
            json!({"nodes": {"fox": {}}, "shots": [{"duration": 1, "nodes": ["fx"]}]}),
            "dangling_ref",
            "/shots/0/nodes/0",
        );
        has(
            json!({"shots": [{"duration": 1, "sequence": "night"}]}),
            "dangling_ref",
            "/shots/0/sequence",
        );
    }

    #[test]
    fn remaps_are_checked() {
        has(
            json!({"shots": [{"duration": 1, "remap": {"speed": -1}}]}),
            "out_of_range",
            "/shots/0/remap/speed",
        );
        has(
            json!({"shots": [{"duration": 1, "remap": {"keys": [{"t": 1, "source": 0}, {"t": 0, "source": 1}]}}]}),
            "unsorted_keyframes",
            "/shots/0/remap/keys",
        );
    }

    #[test]
    fn transitions_need_room_and_a_cut() {
        has(
            json!({"shots": [{"duration": 2, "transition": {"dissolve": {}}}]}),
            "transition_without_cut",
            "/shots/0/transition",
        );
        has(
            json!({"shots": [{"duration": 0.5}, {"duration": 2, "transition": {"dissolve": {"duration": 3}}}]}),
            "transition_too_long",
            "/shots/1/transition/dissolve/duration",
        );
        assert!(codes(json!({"timeline": {"duration": 4}, "shots": [{"duration": 2}, {"duration": 2, "transition": {"dissolve": {"duration": 1}}}]})).is_empty());
    }

    #[test]
    fn glow_needs_emissive() {
        has(
            json!({"materials": {"m": {"glow": {}}}}),
            "glow_without_emissive",
            "/materials/m/glow",
        );
        assert!(!codes(
            json!({"materials": {"m": {"emissive": "#ff3060", "glow": {"pulse": {"bpm": 72}}}}})
        )
        .iter()
        .any(|(c, _)| c == "glow_without_emissive"));
    }

    #[test]
    fn finishes_and_wetness_are_checked() {
        has(
            json!({"materials": {"m": {"finish": {"brick": {"puddles": 0.3}}}}}),
            "finish_option_ignored",
            "/materials/m/finish/brick/puddles",
        );
        has(
            json!({"materials": {"m": {"finish": {"stone": {"scale": 0}}}}}),
            "out_of_range",
            "/materials/m/finish/stone/scale",
        );
        has(
            json!({"materials": {"m": {"wet": 2}}}),
            "out_of_range",
            "/materials/m/wet",
        );
        has(
            json!({"nodes": {"r": {"weather": {"rain": {"wet": 0.8, "wet_surfaces": "all"}}}}}),
            "wet_everywhere",
            "/nodes/r/weather/rain/wet_surfaces",
        );
        has(
            json!({"nodes": {"r": {"weather": {"rain": {"wet": 0.8, "wet_target": "ground"}}}}}),
            "dangling_ref",
            "/nodes/r/weather/rain/wet_target",
        );
    }

    #[test]
    fn rain_wets_up_facing_surfaces_of_its_target() {
        let scene: crate::Scene = serde_json::from_value(json!({
            "materials": {"road": {"color": "#303030"}, "wall": {"color": "#a08070"}},
            "nodes": {
                "street": {},
                "ground": {}, 
                "road": {"parent": "ground", "mesh": {"geometry": {"plane": {}}, "material": "road"}},
                "wall": {"parent": "street", "mesh": {"geometry": {"box": {}}, "material": "wall"}},
                "rain": {"parent": "street", "weather": {"rain": {"wet": 0.8, "wet_target": "ground"}}}
            }
        }))
        .unwrap();
        let s = scene.expanded();
        assert_eq!(
            s.nodes["road"].mesh.as_ref().unwrap().material.as_deref(),
            Some("road_wet80")
        );
        assert_eq!(
            s.nodes["wall"].mesh.as_ref().unwrap().material.as_deref(),
            Some("wall")
        );
        let wet = &s.materials["road_wet80"];
        assert_eq!(wet.wet, Some(0.8));
        assert_eq!(wet.clearcoat, None, "no lacquer by default");
        assert_eq!(s.expanded(), s, "expanding again changes nothing");
    }

    #[test]
    fn generated_staging_ids_are_valid_and_never_clash() {
        let long = "a".repeat(64);
        let v = json!({
            "materials": {
                "set_dome": {"color": "#c03020"},
                "hot": {"emissive": "#ff6040"},
                "wood": {"finish": {"planks": {}}},
                "shade": {"color": "#202020", "map": {"texture": "contact_shadow"}}
            },
            "textures": {"contact_shadow": {"src": "linear-gradient(#ffffff, #000000)"}},
            "lighting": {"lights": {"lamp_practical": {"point": {"position": [0, 3, 0]}}}},
            "nodes": {
                "set": {"dome": {}},
                "city.block": {"dome": {}},
                "lamp": {"practical": {"lamp": {}}},
                long.clone(): {"practical": {"lamp": {}}},
                "heart": {"mesh": {"geometry": {"sphere": {}}, "material": "hot"}, "practical": {"glow": {}}},
                "crate": {"mesh": {"geometry": {"box": {}}, "material": "wood"}, "contact_shadow": {}},
                "red": {"mesh": {"geometry": {"box": {}}, "material": "set_dome"}},
                "rug": {"mesh": {"geometry": {"box": {}}, "material": "shade"}}
            }
        });
        let got = codes(v.clone());
        assert!(got.is_empty(), "{got:?}");
        let s = serde_json::from_value::<crate::Scene>(v)
            .unwrap()
            .expanded()
            .into_owned();
        let plain = |k: &String| {
            !k.is_empty()
                && k.len() <= 64
                && k.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        };
        assert!(s.materials.keys().all(plain), "{:?}", s.materials.keys());
        assert!(s.textures.keys().all(plain), "{:?}", s.textures.keys());
        assert!(
            s.lighting.lights.keys().all(plain),
            "{:?}",
            s.lighting.lights.keys()
        );
        let mat = |n: &str| s.nodes[n].mesh.as_ref().unwrap().material.clone().unwrap();
        assert_eq!(mat("set#dome"), "set_dome_2");
        assert_eq!(s.materials["set_dome"].color.unwrap().to_hex(), "#c03020");
        assert_eq!(mat("city.block#dome"), "city_block_dome");
        assert!(s.lighting.lights.contains_key("lamp_practical_2"));
        assert_eq!(
            s.textures["contact_shadow"].src,
            "linear-gradient(#ffffff, #000000)"
        );
        let contact = &s.materials[&mat("crate#contact")];
        assert_eq!(contact.map.as_ref().unwrap().texture, "contact_shadow_2");
        assert_eq!(*s.expanded(), s, "expanding again changes nothing");
    }

    #[test]
    fn staging_helpers_are_checked() {
        has(
            json!({"nodes": {"n": {"contact_shadow": {"opacity": 3}}}}),
            "out_of_range",
            "/nodes/n/contact_shadow/opacity",
        );
        has(
            json!({"nodes": {"n": {"practical": {"glow": {}}}}}),
            "practical_without_emissive",
            "/nodes/n/practical/glow",
        );
        has(
            json!({"nodes": {"n": {"practical": {"lamp": {"angle": 120}}}}}),
            "out_of_range",
            "/nodes/n/practical/lamp/angle",
        );
    }

    #[test]
    fn lights_over_the_limit_are_reported_per_shot() {
        let mut lights = json!({});
        for i in 0..10 {
            lights[format!("l{i}")] =
                json!({"point": {"position": [i, 1, 0], "parent": if i < 5 { "a" } else { "b" }}});
        }
        let scene = json!({"lighting": {"rig": null, "lights": lights}, "nodes": {"a": {}, "b": {}}, "timeline": {"duration": 2}});
        has(scene.clone(), "too_many_lights", "/lighting/lights");
        let mut owned = scene;
        owned["shots"] = json!([{"duration": 1, "nodes": ["a"]}, {"duration": 1, "nodes": ["b"]}]);
        assert!(!codes(owned).iter().any(|(c, _)| c == "too_many_lights"));
    }

    #[test]
    fn texture_budget_counts_each_shot() {
        let maps = |i: usize| json!({"map": {"texture": format!("t{i}")}, "normal_map": {"texture": format!("t{i}")}});
        let mut textures = json!({});
        let mut materials = json!({});
        let mut nodes = json!({});
        for i in 0..60 {
            textures[format!("t{i}")] = json!({"src": format!("t{i}.png")});
            materials[format!("m{i}")] = maps(i);
            nodes[format!("n{i}")] =
                json!({"mesh": {"geometry": {"box": {}}, "material": format!("m{i}")}});
        }
        let base = json!({"textures": textures, "materials": materials, "nodes": nodes, "timeline": {"duration": 2}});
        // 120 maps drawn together.
        let mut all = base.clone();
        all["shots"] = json!([{"duration": 1}, {"duration": 1}]);
        has(all, "texture_budget", "/shots/0/nodes");
        // Split between two shots: 60 maps each, fine alone, over together.
        let owned = |r: std::ops::Range<usize>| r.map(|i| format!("n{i}")).collect::<Vec<_>>();
        let mut split = base.clone();
        split["shots"] = json!([{"duration": 1, "nodes": owned(0..30)}, {"duration": 1, "nodes": owned(30..60)}]);
        assert!(!codes(split.clone())
            .iter()
            .any(|(c, _)| c == "texture_budget"));
        split["shots"][1]["transition"] = json!({"dissolve": {"duration": 0.5}});
        has(split, "texture_budget", "/shots/1/transition");
    }
}
