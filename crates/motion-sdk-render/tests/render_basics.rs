mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

fn scene(json: &str) -> Scene {
    serde_json::from_str(json).unwrap()
}

#[test]
fn solid_background_renders_exact_color() {
    let s = scene(
        r##"{"environment": {"background": {"solid": "#3366cc"}}, "post": {"vignette": 0, "bloom": 0}}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(64, 48)).unwrap();
    assert_eq!((img.width, img.height), (64, 48));
    for (x, y) in [(0, 0), (32, 24), (63, 47)] {
        let p = img.pixel(x, y);
        assert!(
            p[0].abs_diff(0x33) <= 1 && p[1].abs_diff(0x66) <= 1 && p[2].abs_diff(0xcc) <= 1,
            "{p:?}"
        );
        assert_eq!(p[3], 255);
    }
}

#[test]
fn gradient_and_transparent_backgrounds() {
    let s = scene(
        r##"{"environment": {"background": {"linear_gradient": {"from": "#000000", "to": "#ffffff"}}}, "post": {"vignette": 0, "bloom": 0}}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(16, 64)).unwrap();
    assert!(img.pixel(8, 1)[0] < 10);
    assert!(img.pixel(8, 62)[0] > 245);
    assert!(
        img.pixel(8, 32)[0].abs_diff(128) < 8,
        "srgb-space interpolation like CSS"
    );

    let s = scene(r#"{"environment": {"background": "transparent"}}"#);
    let mut r = common::renderer(&s).unwrap();
    let img = r.render(0.0, RenderOptions::new(8, 8)).unwrap();
    assert_eq!(img.pixel(4, 4)[3], 0);
}

#[test]
fn shared_geometry_is_one_instanced_draw_and_offscreen_is_culled() {
    let mut nodes = serde_json::Map::new();
    for i in 0..100 {
        let x = (i % 10) as f32 - 4.5;
        let y = (i / 10) as f32 - 4.5;
        let mat = if i % 2 == 0 {
            "preset:chrome"
        } else {
            "preset:gold"
        };
        nodes.insert(
            format!("n{i}"),
            serde_json::json!({"transform": {"position": [x * 0.5, y * 0.5, 0]}, "mesh": {"geometry": {"box": {"size": [0.2, 0.2, 0.2]}}, "material": mat}}),
        );
    }
    nodes.insert(
        "far_away".into(),
        serde_json::json!({"transform": {"position": [500, 0, 0]}, "mesh": {"geometry": {"box": {"size": [0.2, 0.2, 0.2]}}}}),
    );
    nodes.insert(
        "ring".into(),
        serde_json::json!({"mesh": {"geometry": {"sphere": {"radius": 0.05}}, "instances": {"ring": {"count": 50, "radius": 1.0}}}}),
    );
    let s: Scene = serde_json::from_value(
        serde_json::json!({"camera": {"position": [0, 0, 8]}, "nodes": nodes}),
    )
    .unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(96, 96)).unwrap();
    let stats = r.stats();
    assert_eq!(
        stats.draw_calls, 2,
        "one draw per unique geometry: {stats:?}"
    );
    assert_eq!(stats.instances, 150);
    assert_eq!(stats.culled, 1);
    let bg = img.pixel(0, 0);
    assert!(img.pixel(48, 48) != bg, "mesh visible in the middle");
}

#[test]
fn mesh_lit_and_tinted_by_material() {
    let s = scene(
        r##"{"camera": {"position": [0, 0, 4]}, "environment": {"background": {"solid": "#000000"}},
            "lighting": {"rig": "studio_soft"}, "post": {"vignette": 0, "bloom": 0},
            "materials": {"red": {"color": "#ff0000", "roughness": 0.6}},
            "nodes": {"ball": {"mesh": {"geometry": {"sphere": {}}, "material": "red"}}}}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(64, 64)).unwrap();
    let c = img.pixel(32, 32);
    assert!(
        c[0] > 80 && c[0] > c[1] * 2 && c[0] > c[2] * 2,
        "lit red: {c:?}"
    );
    assert_eq!(img.pixel(1, 1)[..3], [0, 0, 0]);
}

#[test]
fn bloom_spills_light_around_emissive_objects() {
    let make = |bloom: f32| {
        scene(&format!(
            r##"{{"camera": {{"position": [0, 0, 6]}}, "environment": {{"background": {{"solid": "#000000"}}, "reflections": "none"}},
                "post": {{"vignette": 0, "bloom": {bloom}, "msaa": 1}},
                "materials": {{"hot": {{"preset": "neon", "emissive_intensity": 20}}}},
                "nodes": {{"orb": {{"mesh": {{"geometry": {{"sphere": {{"radius": 0.5}}}}, "material": "hot"}}}}}}}}"##
        ))
    };
    let Some(mut off) = common::renderer(&make(0.0)) else {
        return;
    };
    let mut on = common::renderer(&make(1.0)).unwrap();
    let a = off.render(0.0, RenderOptions::new(128, 128)).unwrap();
    let b = on.render(0.0, RenderOptions::new(128, 128)).unwrap();
    // Just outside the sphere's silhouette (radius ~ 20 px).
    let halo = |img: &motion_sdk_render::Image| img.pixel(64 + 28, 64)[2];
    assert!(halo(&a) < 3, "no glow without bloom: {}", halo(&a));
    assert!(halo(&b) > halo(&a) + 5, "glow with bloom: {}", halo(&b));
}

#[test]
fn text_and_particles_render() {
    let s = scene(
        r##"{"camera": {"position": [0, 0, 5]}, "environment": {"background": {"solid": "#000000"}},
            "post": {"vignette": 0, "bloom": 0},
            "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
            "nodes": {
                "title": {"text": {"content": "HELLO", "size": 0.6, "material": "ink"}},
                "dust": {"transform": {"position": [0, 1.5, 0]}, "particles": {"preset": "sparkles", "count": 200, "emitter": {"sphere": {"radius": 0.5}}, "size": 0.05}}
            }}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(1.0, RenderOptions::new(160, 120)).unwrap();
    let stats = r.stats();
    assert_eq!(stats.text_nodes, 1);
    assert!(stats.particles > 50, "{stats:?}");
    let bright = |y0: u32, y1: u32| {
        (y0..y1)
            .flat_map(|y| (0..160).map(move |x| (x, y)))
            .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
            .count()
    };
    assert!(
        bright(50, 70) > 150,
        "text band has ink: {}",
        bright(50, 70)
    );
    let lit = (5..40)
        .flat_map(|y| (0..160).map(move |x| (x, y)))
        .filter(|&(x, y)| img.pixel(x, y)[0] > 24)
        .count();
    assert!(lit > 3, "particles visible: {lit}");
}

#[test]
fn trail_particles_stay_where_they_were_born() {
    // A still emitter sweeping from x = -3 to x = 3: with `trail` its
    // particles line the whole path; without, they ride along at x = 3.
    let lit_left = |trail: bool| {
        let s = scene(&format!(
            r##"{{"camera": {{"position": [0, 0, 8]}}, "environment": {{"background": {{"solid": "#000000"}}}},
                "post": {{"vignette": 0, "bloom": 0}},
                "nodes": {{"e": {{"particles": {{"count": 400, "emitter": "point", "speed": 0.001, "size": 0.15,
                    "lifetime": 2, "colors": ["#ffffff"], "trail": {trail}}}}}}},
                "timeline": {{"duration": 2, "tracks": {{"move": {{"target": "e", "property": "position",
                    "keyframes": [{{"t": 0, "value": [-3, 0, 0], "easing": "linear"}}, {{"t": 2, "value": [3, 0, 0]}}]}}}}}}}}"##
        ));
        let mut r = common::renderer(&s)?;
        let img = r.render(1.99, RenderOptions::new(160, 90)).unwrap();
        Some(
            (0..90)
                .flat_map(|y| (0..70).map(move |x| (x, y)))
                .filter(|&(x, y)| img.pixel(x, y)[0] > 40)
                .count(),
        )
    };
    let (Some(on), Some(off)) = (lit_left(true), lit_left(false)) else {
        return;
    };
    assert!(on > 20, "trail lines the path: {on}");
    assert_eq!(off, 0, "no trail: particles ride with the emitter");
}

#[test]
fn shadow_darkens_the_floor_under_a_caster() {
    // Light comes from -x at 45 degrees, so the ball's shadow lands 1 unit to
    // +x of it on the floor; the camera looks straight down.
    let make = |cast: bool| {
        scene(&format!(
            r##"{{"camera": {{"position": [0, 6, 0.01], "target": [0, 0, 0], "fov": 50}},
                "environment": {{"background": {{"solid": "#000000"}}, "reflections": "none"}},
                "post": {{"vignette": 0, "bloom": 0}},
                "lighting": {{"rig_intensity": 0, "lights": {{"sun": {{"directional": {{"direction": [1, -1, 0], "intensity": 3, "cast_shadows": {cast}}}}}}}}},
                "nodes": {{
                    "floor": {{"transform": {{"rotation": [-90, 0, 0]}}, "mesh": {{"geometry": {{"plane": {{"size": [10, 10]}}}}, "cast_shadows": false}}}},
                    "ball": {{"transform": {{"position": [0, 1, 0]}}, "mesh": {{"geometry": {{"sphere": {{"radius": 0.4}}}}}}}}
                }}}}"##
        ))
    };
    let Some(mut lit) = common::renderer(&make(false)) else {
        return;
    };
    let mut shadowed = common::renderer(&make(true)).unwrap();
    let opts = RenderOptions::new(96, 96);
    let a = lit.render(0.0, opts).unwrap();
    let b = shadowed.render(0.0, opts).unwrap();
    assert!(
        a.pixel(5, 5)[0].abs_diff(b.pixel(5, 5)[0]) <= 2,
        "far floor unchanged"
    );
    // The shadow falls on the +x side (screen right) of the ball.
    let darkest = (52..90)
        .map(|x| b.pixel(x, 48)[0] as i32 - a.pixel(x, 48)[0] as i32)
        .min()
        .unwrap();
    assert!(darkest < -40, "shadow darkens the floor by {darkest}");
}

#[cfg(feature = "cascades")]
#[test]
fn cascades_keep_small_shadows_crisp_in_a_big_scene() {
    // A thin post on a 300 m floor that casts too: one map stretched over
    // the whole floor blurs the post's shadow away; cascades keep it.
    let make = |cast: bool, cascades: u32| {
        scene(&format!(
            r##"{{"camera": {{"position": [0, 4, 3], "target": [1, 0, 0], "fov": 45}},
                "environment": {{"background": {{"solid": "#000000"}}, "reflections": "none"}},
                "post": {{"vignette": 0, "bloom": 0}},
                "lighting": {{"rig_intensity": 0, "shadows": {{"cascades": {cascades}}},
                    "lights": {{"sun": {{"directional": {{"direction": [1, -1, 0], "intensity": 3, "cast_shadows": {cast}}}}}}}}},
                "nodes": {{
                    "floor": {{"transform": {{"rotation": [-90, 0, 0]}}, "mesh": {{"geometry": {{"plane": {{"size": [300, 300]}}}}}}}},
                    "post": {{"transform": {{"position": [0, 1, 0]}}, "mesh": {{"geometry": {{"box": {{"size": [0.12, 2, 0.12]}}}}}}}}
                }}}}"##
        ))
    };
    let Some(mut lit) = common::renderer(&make(false, 1)) else {
        return;
    };
    let opts = RenderOptions::new(128, 96);
    let a = lit.render(0.0, opts).unwrap();
    // The darkest the floor gets along the shadow (+x of the post's foot).
    let darkest = |cascades: u32| {
        let mut r = common::renderer(&make(true, cascades)).unwrap();
        let b = r.render(0.0, opts).unwrap();
        let mut d = 0;
        for y in 40..90 {
            for x in 64..124 {
                d = d.min(b.pixel(x, y)[0] as i32 - a.pixel(x, y)[0] as i32);
            }
        }
        d
    };
    let (one, four, auto) = (darkest(1), darkest(4), darkest(0));
    assert!(four < -35, "cascaded shadow only darkens by {four}");
    assert!(one > four + 25, "one map: {one}, cascades: {four}");
    assert_eq!(auto, four, "a scene this big gets cascades by default");
}

#[test]
fn pick_hits_the_nearest_interactive_mesh() {
    let scene = scene(
        r#"{
        "canvas": { "width": 200, "height": 200 },
        "camera": { "position": [0, 0, 6], "target": [0, 0, 0], "fov": 40 },
        "nodes": {
            "back": { "transform": { "position": [0, 0, -2] }, "mesh": { "geometry": { "sphere": { "radius": 1 } } } },
            "front": { "mesh": { "geometry": { "sphere": { "radius": 0.5 } } } },
            "ghost": { "interactive": false, "transform": { "position": [0, 0, 2] }, "mesh": { "geometry": { "sphere": { "radius": 0.3 } } } },
            "side": { "transform": { "position": [2, 0, 0] }, "mesh": { "geometry": { "box": {} } } }
        }
    }"#,
    );
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    r.prepare(0.0, RenderOptions::new(200, 200));
    let id = |i: Option<u32>| i.map(|i| r.evaluator().graph().ids[i as usize].clone());
    assert_eq!(id(r.pick(0.5, 0.5)).as_deref(), Some("front"));
    // Off the front sphere but inside the bigger one behind it.
    assert_eq!(id(r.pick(0.5, 0.36)).as_deref(), Some("back"));
    assert!(id(r.pick(0.5, 0.5)).as_deref() != Some("ghost"));
    assert_eq!(id(r.pick(0.02, 0.02)), None);
    assert_eq!(id(r.pick(0.95, 0.5)).as_deref(), Some("side"));
}

#[test]
fn sky_environment_lights_from_its_zenith_and_ground() {
    // No lights: a rough white floor seen from above takes the sky's blue
    // zenith; seen from below (its back is culled, so use a ceiling) the
    // ceiling's underside takes the green ground.
    let make = |rot: i32, cam_y: f32| {
        scene(&format!(
            r##"{{"camera": {{"position": [0, {cam_y}, 0.01], "target": [0, 0, 0], "fov": 50}},
                "environment": {{"background": {{"solid": "#000000"}}, "reflections": "sky",
                    "sky": {{"zenith": "#2050ff", "horizon": "#ffffff", "ground": "#20ff40", "sun": null, "clouds": null, "haze": 0}}}},
                "post": {{"vignette": 0, "bloom": 0, "tone_mapping": "none"}},
                "lighting": {{"rig_intensity": 0}},
                "materials": {{"m": {{"color": "#ffffff", "roughness": 1}}}},
                "nodes": {{"floor": {{"transform": {{"rotation": [{rot}, 0, 0]}}, "mesh": {{"geometry": {{"plane": {{"size": [10, 10]}}}}, "material": "m"}}}}}}}}"##
        ))
    };
    let Some(mut up) = common::renderer(&make(-90, 6.0)) else {
        return;
    };
    let opts = RenderOptions::new(32, 32);
    let a = up.render(0.0, opts).unwrap().pixel(16, 16);
    assert!(
        a[2] > a[0] + 30 && a[2] > a[1],
        "floor lit blue from above: {a:?}"
    );
    let b = common::renderer(&make(90, -6.0))
        .unwrap()
        .render(0.0, opts)
        .unwrap()
        .pixel(16, 16);
    assert!(
        b[1] > b[0] + 30 && b[1] > b[2],
        "ceiling lit green from below: {b:?}"
    );
}

#[test]
fn dust_particles_take_directional_sunlight_and_shadows() {
    let make = |with_blocker: bool, start: f32| {
        let blocker = if with_blocker {
            r#","blocker":{"transform":{"position":[3.5,0.5,0]},"mesh":{"geometry":{"box":{"size":[0.8,8,8]}},"cast_shadows":true}}"#
        } else {
            ""
        };
        scene(&format!(
            r##"{{"camera":{{"position":[0,1.2,7.5],"target":[0,0.6,0],"fov":42}},
                "environment":{{"background":{{"solid":"#000000"}},"reflections":"none"}},
                "post":{{"vignette":0,"bloom":0,"tone_mapping":"none"}},
                "lighting":{{"rig_intensity":0,"shadows":{{"softness":1.0,"strength":1.0,"distance":20}},
                    "lights":{{"amb":{{"ambient":{{"intensity":0.08}}}},"sun":{{"directional":{{"direction":[-1,-0.35,0],"color":"#ffaa50","intensity":4.2,"cast_shadows":true}}}}}}}},
                "nodes":{{"dust":{{"transform":{{"position":[0,0.6,0]}},"particles":{{"preset":"dust","burst":true,"start":{start},"count":45,"emitter":{{"sphere":{{"radius":0.4}}}},"size":1.1,"speed":0.25,"lifetime":3.0,"colors":["#d8ceb8"]}}}}{blocker}}}}}"##
        ))
    };
    let avg = |img: &motion_sdk_render::Image| -> [f32; 3] {
        let mut s = [0.0f32; 3];
        let mut n = 0.0;
        for y in 20..44 {
            for x in 20..44 {
                let p = img.pixel(x, y);
                s[0] += p[0] as f32;
                s[1] += p[1] as f32;
                s[2] += p[2] as f32;
                n += 1.0;
            }
        }
        [s[0] / n, s[1] / n, s[2] / n]
    };
    let opts = RenderOptions::new(64, 64);
    let Some(mut lit_r) = common::renderer(&make(false, 1.0)) else {
        return;
    };
    // Before `start`, burst emitter produces zero particles.
    let before = avg(&lit_r.render(0.5, opts).unwrap());
    assert!(
        before[0] < 1.0 && before[1] < 1.0 && before[2] < 1.0,
        "pre-start dust must be invisible: {before:?}"
    );

    let sunlit = avg(&lit_r.render(1.8, opts).unwrap());
    assert!(
        sunlit[0] > 30.0 && sunlit[0] > sunlit[2] + 15.0,
        "sunlit dust must catch warm directional light: {sunlit:?}"
    );

    let mut shad_r = common::renderer(&make(true, 1.0)).unwrap();
    let shadowed = avg(&shad_r.render(1.8, opts).unwrap());
    assert!(
        shadowed[0] < sunlit[0] * 0.55,
        "blocker must cast directional shadow onto dust: sunlit={sunlit:?}, shadowed={shadowed:?}"
    );
}
