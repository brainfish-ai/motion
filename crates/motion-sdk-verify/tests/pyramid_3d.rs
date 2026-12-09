//! Runtime tests for pyramid-3d example.
//! Verifies torch flicker, beetle movement, and camera path through timeline evaluation.

use motion_sdk_spec::Scene;
use motion_sdk_verify::trace;

fn load_pyramid_3d() -> Scene {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let repo_root = std::path::Path::new(&manifest_dir)
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    let json_path = repo_root.join("examples/pyramid-3d.json");
    let json = std::fs::read_to_string(&json_path)
        .expect("pyramid-3d.json not found - run: node examples/ts/pyramid-3d/index.ts > examples/pyramid-3d.json");
    serde_json::from_str(&json).expect("Failed to parse pyramid-3d.json")
}

#[test]
fn torch_light_flickers() {
    let scene = load_pyramid_3d();

    // Sample torch_light_node position 10 times over 1 second at 10Hz
    let trace_data = trace(&scene, 10, Some(&["torch_light_node".to_string()]))
        .expect("Failed to trace torch_light_node");

    let positions = &trace_data.nodes["torch_light_node"].position;

    // Take first 10 samples (0.0, 0.1, 0.2, ..., 0.9 seconds)
    assert!(
        positions.len() >= 10,
        "Expected at least 10 position samples, got {}",
        positions.len()
    );

    let samples: Vec<_> = positions.iter().take(10).collect();

    // Calculate variance of x, y, z coordinates
    let calc_variance = |coords: Vec<f32>| -> f32 {
        let mean = coords.iter().sum::<f32>() / coords.len() as f32;
        coords.iter().map(|c| (c - mean).powi(2)).sum::<f32>() / coords.len() as f32
    };

    let x_coords: Vec<f32> = samples.iter().map(|p| p[0]).collect();
    let y_coords: Vec<f32> = samples.iter().map(|p| p[1]).collect();
    let z_coords: Vec<f32> = samples.iter().map(|p| p[2]).collect();

    let var_x = calc_variance(x_coords);
    let var_y = calc_variance(y_coords);
    let var_z = calc_variance(z_coords);

    // Total variance should be non-zero (torch is moving)
    let total_variance = var_x + var_y + var_z;

    assert!(
        total_variance > 0.001,
        "Torch light position variance is too low ({:.6}). Expected >0.001 to prove flicker track plays. \
        Variance breakdown: x={:.6}, y={:.6}, z={:.6}",
        total_variance, var_x, var_y, var_z
    );

    eprintln!(
        "✓ Torch light flickers (variance: x={:.4}, y={:.4}, z={:.4}, total={:.4})",
        var_x, var_y, var_z, total_variance
    );
}

#[test]
fn beetles_move_over_time() {
    let scene = load_pyramid_3d();

    // Sample 3 beetles at t15 zone (z=-5 to -15)
    // beetle_0, beetle_1, beetle_2 are the first three beetles
    let beetle_ids: Vec<String> = (0..3).map(|i| format!("beetle_{}", i)).collect();
    let beetle_refs: Vec<String> = beetle_ids.clone();

    // Sample at 10 fps for 5 seconds (t=0 to t=5) to check early descending passage
    let trace_data = trace(&scene, 10, Some(&beetle_refs)).expect("Failed to trace beetles");

    for id in &beetle_ids {
        let positions = &trace_data.nodes[id].position;

        // Take samples from t=0 to t=5 (should have ~50 samples)
        assert!(
            positions.len() >= 10,
            "Expected at least 10 position samples for {}, got {}",
            id,
            positions.len()
        );

        // Calculate total distance traveled (sum of distances between consecutive samples)
        let mut total_distance = 0.0;
        for i in 1..positions.len().min(50) {
            let prev = positions[i - 1];
            let curr = positions[i];
            let dx = curr[0] - prev[0];
            let dy = curr[1] - prev[1];
            let dz = curr[2] - prev[2];
            total_distance += (dx * dx + dy * dy + dz * dz).sqrt();
        }

        assert!(
            total_distance > 0.1,
            "Beetle {} barely moved (distance={:.3}m). Expected >0.1m to prove track plays.",
            id,
            total_distance
        );

        eprintln!("✓ {} moved {:.2}m over timeline", id, total_distance);
    }
}

#[test]
fn camera_reaches_kings_chamber() {
    let scene = load_pyramid_3d();

    // The camera is tracked through the camera.position animation, not as a node.
    // We need to directly evaluate the camera at specific times.
    // For now, we'll verify the camera animation keyframes exist and span the correct range.

    let timeline = &scene.timeline;
    let eye_track = timeline
        .tracks
        .get("eye")
        .expect("Timeline missing 'eye' track for camera position");

    // Check that the eye track has keyframes spanning t=50, t=65, t=80
    let keyframes = &eye_track.keyframes;
    assert!(!keyframes.is_empty(), "Camera 'eye' track has no keyframes");

    let last_t = keyframes.last().unwrap().t;

    assert!(
        last_t >= 80.0,
        "Camera 'eye' track ends at t={:.1}s, expected to reach t=80s",
        last_t
    );

    // Sample camera positions at t=50, t=65, t=80 by finding closest keyframes
    let find_keyframe_at = |target_t: f64| -> [f32; 3] {
        use motion_sdk_spec::timeline::AnimValue;
        keyframes
            .iter()
            .min_by_key(|k| ((k.t - target_t).abs() * 1000.0) as i64)
            .map(|k| match k.value {
                AnimValue::Vec3(v) => v,
                _ => panic!("Expected Vec3 for camera position"),
            })
            .unwrap()
    };

    let pos50 = find_keyframe_at(50.0);
    let pos65 = find_keyframe_at(65.0);
    let pos80 = find_keyframe_at(80.0);

    let times = [50.0, 65.0, 80.0];
    let positions = [pos50, pos65, pos80];

    eprintln!("Camera positions:");
    eprintln!(
        "  t={:.1}s: [{:.2}, {:.2}, {:.2}]",
        times[0], positions[0][0], positions[0][1], positions[0][2]
    );
    eprintln!(
        "  t={:.1}s: [{:.2}, {:.2}, {:.2}]",
        times[1], positions[1][0], positions[1][1], positions[1][2]
    );
    eprintln!(
        "  t={:.1}s: [{:.2}, {:.2}, {:.2}]",
        times[2], positions[2][0], positions[2][1], positions[2][2]
    );

    // Calculate distances between positions
    let dist_50_65 = {
        let dx = positions[1][0] - positions[0][0];
        let dy = positions[1][1] - positions[0][1];
        let dz = positions[1][2] - positions[0][2];
        (dx * dx + dy * dy + dz * dz).sqrt()
    };

    let dist_65_80 = {
        let dx = positions[2][0] - positions[1][0];
        let dy = positions[2][1] - positions[1][1];
        let dz = positions[2][2] - positions[1][2];
        (dx * dx + dy * dy + dz * dz).sqrt()
    };

    assert!(
        dist_50_65 > 1.0,
        "Camera moved only {:.2}m from t=50 to t=65 (expected >1m). Path may end early.",
        dist_50_65
    );

    assert!(
        dist_65_80 > 1.0,
        "Camera moved only {:.2}m from t=65 to t=80 (expected >1m). Path may end early.",
        dist_65_80
    );

    eprintln!(
        "✓ Camera path reaches King's Chamber (t50→t65: {:.2}m, t65→t80: {:.2}m)",
        dist_50_65, dist_65_80
    );
}

#[test]
fn camera_inside_kings_chamber_at_t80() {
    let scene = load_pyramid_3d();
    let timeline = &scene.timeline;
    let eye_track = timeline
        .tracks
        .get("eye")
        .expect("Timeline missing 'eye' track for camera position");

    // Find camera position closest to t=80
    let find_keyframe_at = |target_t: f64| -> [f32; 3] {
        use motion_sdk_spec::timeline::AnimValue;
        eye_track
            .keyframes
            .iter()
            .min_by_key(|k| ((k.t - target_t).abs() * 1000.0) as i64)
            .map(|k| match k.value {
                AnimValue::Vec3(v) => v,
                _ => panic!("Expected Vec3 for camera position"),
            })
            .expect("No keyframe found near target time")
    };

    let t80_pos = find_keyframe_at(80.0);

    // King's Chamber bounds (from WORLD_LAYOUT):
    // center: [0, ~20.2, ~-66.5], width: 10.5, height: 5.8, depth: 5.2
    // AABB: x: [-5.25, 5.25], y: [17.3, 23.1], z: [-69.1, -64.0]
    let chamber_min = [-5.25, 17.3, -69.1];
    let chamber_max = [5.25, 23.1, -64.0];

    eprintln!(
        "Camera at t=80: [{:.2}, {:.2}, {:.2}]",
        t80_pos[0], t80_pos[1], t80_pos[2]
    );
    eprintln!(
        "King's Chamber AABB: x=[{:.2}, {:.2}], y=[{:.2}, {:.2}], z=[{:.2}, {:.2}]",
        chamber_min[0],
        chamber_max[0],
        chamber_min[1],
        chamber_max[1],
        chamber_min[2],
        chamber_max[2]
    );

    // Camera should be inside chamber with at least 0.5m clearance from walls
    let clearance = 0.5;
    assert!(
        t80_pos[0] > chamber_min[0] + clearance && t80_pos[0] < chamber_max[0] - clearance,
        "Camera x={:.2} outside King's Chamber x bounds [{:.2}, {:.2}] with {:.2}m clearance. Camera may be outside chamber or past path end.",
        t80_pos[0], chamber_min[0] + clearance, chamber_max[0] - clearance, clearance
    );
    assert!(
        t80_pos[1] > chamber_min[1] + clearance && t80_pos[1] < chamber_max[1] - clearance,
        "Camera y={:.2} outside King's Chamber y bounds [{:.2}, {:.2}] with {:.2}m clearance. Camera may be outside chamber or past path end.",
        t80_pos[1], chamber_min[1] + clearance, chamber_max[1] - clearance, clearance
    );
    assert!(
        t80_pos[2] > chamber_min[2] + clearance && t80_pos[2] < chamber_max[2] - clearance,
        "Camera z={:.2} outside King's Chamber z bounds [{:.2}, {:.2}] with {:.2}m clearance. Camera may be outside chamber or past path end.",
        t80_pos[2], chamber_min[2] + clearance, chamber_max[2] - clearance, clearance
    );

    eprintln!(
        "✓ Camera at t=80 is inside King's Chamber with {:.2}m clearance",
        clearance
    );
}
