//! Substepped XPBD articulated rigid-body joints (Müller et al., SCA 2020).
//!
//! Supports `hinge` (1-DOF), `universal` (2-DOF), `ball` (3-DOF), and `fixed`
//! (0-DOF) constraints with angular limits, compliant PD motors, half-physics
//! keyframe tracking, and anatomical tendon coupling (e.g. DIP = 0.67 × PIP).

use glam::{Mat3, Quat, Vec3};
use motion_sdk_spec::{JointKind, Scene};

use crate::graph::SceneGraph;
use crate::physics::Rb;

/// Compiled articulated joint connecting two rigid bodies in `rbs`.
#[derive(Debug, Clone)]
pub(crate) struct JointDef {
    pub child: usize,
    pub parent: usize,
    pub kind: JointKind,
    /// Anchor in child local space (already scaled by child scale).
    pub anchor_child: Vec3,
    /// Anchor in parent local space (already scaled by parent scale).
    pub anchor_parent: Vec3,
    /// Primary rotation axis in child local space (unit).
    pub axis_child: Vec3,
    /// Primary rotation axis in parent local space (unit, aligned with rest pose).
    pub axis_parent: Vec3,
    /// Secondary axis in child local space (unit, for `universal`).
    pub axis2_child: Vec3,
    /// Secondary axis in parent local space (unit, for `universal`).
    pub axis2_parent: Vec3,
    /// Rest relative rotation `q_parent_0^-1 * q_child_0` at t = 0.
    pub rest_rel: Quat,
    /// Primary angular limits in radians `(min, max)`.
    pub limits: Option<(f32, f32)>,
    /// Secondary angular limits in radians `(min, max)` for `universal`.
    pub limits2: Option<(f32, f32)>,
    /// Compliant PD motor stiffness (`0` = passive).
    pub stiffness: f32,
    /// Velocity-level angular damping factor.
    pub damping: f32,
    /// Fixed motor target angle in radians.
    pub target_rad: Option<f32>,
    /// Half-physics mode: track keyed relative orientation.
    pub track_keyframes: bool,
    /// Tendon coupling: `(source_joint_index, ratio)`.
    pub couple: Option<(usize, f32)>,
    /// Whether child and parent collide with each other.
    pub collide_connected: bool,
    /// Latest measured primary joint angle in radians (used by coupled joints).
    pub angle: f32,
}

/// Compile every `Node.joint` in `scene` against the initialized `rbs` slice.
pub(crate) fn compile(scene: &Scene, graph: &SceneGraph, rbs: &[Rb]) -> Vec<JointDef> {
    let mut node_to_rb = vec![None; graph.len()];
    for (idx, rb) in rbs.iter().enumerate() {
        node_to_rb[rb.node as usize] = Some(idx);
    }

    let mut defs: Vec<JointDef> = Vec::new();
    let mut node_to_joint: Vec<Option<usize>> = vec![None; graph.len()];
    let mut pending_couples: Vec<(usize, String, f32)> = Vec::new();

    for (node_idx, id) in graph.ids.iter().enumerate() {
        let Some(joint) = scene.nodes.get(id).and_then(|n| n.joint.as_ref()) else {
            continue;
        };
        let Some(child) = node_to_rb[node_idx] else {
            continue;
        };
        let Some(parent_node) = graph.index_of(&joint.parent) else {
            continue;
        };
        let Some(parent) = node_to_rb[parent_node as usize] else {
            continue;
        };
        if child == parent {
            continue;
        }

        let rc = &rbs[child];
        let rp = &rbs[parent];

        let anchor_child = Vec3::from(joint.anchor) * rc.scale;
        let anchor_world = rc.pos + rc.rot * anchor_child;
        let anchor_parent = match joint.parent_anchor {
            Some(a) => Vec3::from(a) * rp.scale,
            None => rp.rot.inverse() * (anchor_world - rp.pos),
        };

        let axis_child = Vec3::from(joint.axis).normalize_or(Vec3::X);
        let rest_rel = (rp.rot.inverse() * rc.rot).normalize();
        let axis_parent = (rest_rel * axis_child).normalize_or(Vec3::X);

        let mut axis2_child = Vec3::from(joint.axis2).normalize_or(Vec3::Z);
        // Ensure axis2 is orthogonal to axis1 for universal joints.
        let proj = axis2_child - axis_child * axis2_child.dot(axis_child);
        if proj.length_squared() > 1e-6 {
            axis2_child = proj.normalize();
        } else {
            axis2_child = any_perp(axis_child);
        }
        let axis2_parent = (rest_rel * axis2_child).normalize_or(Vec3::Z);

        let to_rad = std::f32::consts::PI / 180.0;
        let limits = joint
            .limits
            .map(|[a, b]| (a.min(b) * to_rad, a.max(b) * to_rad));
        let limits2 = joint
            .limits2
            .map(|[a, b]| (a.min(b) * to_rad, a.max(b) * to_rad));

        let j_idx = defs.len();
        node_to_joint[node_idx] = Some(j_idx);
        if let Some(c) = &joint.couple {
            pending_couples.push((j_idx, c.from.clone(), c.ratio));
        }

        defs.push(JointDef {
            child,
            parent,
            kind: joint.kind,
            anchor_child,
            anchor_parent,
            axis_child,
            axis_parent,
            axis2_child,
            axis2_parent,
            rest_rel,
            limits,
            limits2,
            stiffness: joint.stiffness.max(0.0),
            damping: joint.damping.max(0.0),
            target_rad: joint.target.map(|d| d * to_rad),
            track_keyframes: joint.track_keyframes,
            couple: None,
            collide_connected: joint.collide_connected,
            angle: 0.0,
        });
    }

    for (j_idx, from_id, ratio) in pending_couples {
        if let Some(src_node) = graph.index_of(&from_id) {
            if let Some(src_joint) = node_to_joint[src_node as usize] {
                if src_joint != j_idx {
                    defs[j_idx].couple = Some((src_joint, ratio));
                }
            }
        }
    }

    defs
}

/// Returns `true` when two rigid bodies should skip collision:
/// - directly connected by a joint with `collide_connected == false`, or
/// - belonging to the same articulated tree (shared root) where no joint on
///   either chain opted into `collide_connected == true`.
#[inline]
pub(crate) fn skip_pair(joints: &[JointDef], i: usize, j: usize) -> bool {
    if let Some(jt) = joints
        .iter()
        .find(|jt| (jt.child == i && jt.parent == j) || (jt.child == j && jt.parent == i))
    {
        return !jt.collide_connected;
    }
    let root_of = |mut b: usize| -> Option<usize> {
        let mut has_joint = false;
        for _ in 0..32 {
            if let Some(jt) = joints.iter().find(|jt| jt.child == b) {
                if jt.collide_connected {
                    return None;
                }
                has_joint = true;
                b = jt.parent;
            } else {
                break;
            }
        }
        has_joint.then_some(b)
    };
    matches!((root_of(i), root_of(j)), (Some(ra), Some(rb)) if ra == rb)
}

/// Solve all XPBD positional and angular joint constraints for one substep.
/// `keyed_rot[rb_idx]` holds the keyframed world rotation of each body at time `t`
/// (used by `track_keyframes` half-physics motors).
pub(crate) fn solve_positions(
    rbs: &mut [Rb],
    joints: &mut [JointDef],
    keyed_rot: &[Quat],
    dt: f32,
) {
    // NVIDIA SCA 2020: 1 Gauss-Seidel pass per substep (substeps beat iterations).
    for idx in 0..joints.len() {
        let (child, parent) = (joints[idx].child, joints[idx].parent);
        if rbs[child].inv_m() + rbs[parent].inv_m() == 0.0 {
            continue;
        }

        // 1. Positional attachment constraint: anchor_child == anchor_parent.
        {
            let pc = rbs[child].pos + rbs[child].rot * joints[idx].anchor_child;
            let pp = rbs[parent].pos + rbs[parent].rot * joints[idx].anchor_parent;
            let diff = pp - pc;
            let dist = diff.length();
            if dist > 1e-6 {
                let n = diff / dist;
                apply_positional_correction(
                    rbs,
                    child,
                    parent,
                    pc - rbs[child].pos,
                    pp - rbs[parent].pos,
                    n,
                    dist,
                    0.0,
                    dt,
                );
            }
        }

        #[cfg(test)]
        crate::physics::hand_event_replay::sample("attachment", rbs, joints, Some(idx));
        // 2. Angular constraints & motors by JointKind.
        let kind = joints[idx].kind;
        match kind {
            JointKind::Fixed => {
                let target_q = (rbs[parent].rot * joints[idx].rest_rel).normalize();
                let err = shortest_rot_vec(rbs[child].rot, target_q);
                let ang = err.length();
                if ang > 1e-6 {
                    apply_angular_correction(rbs, child, parent, err / ang, ang, 0.0, dt);
                }
                joints[idx].angle = 0.0;
            }
            JointKind::Hinge => {
                // Align child's hinge axis to parent's hinge axis (2 swing DOFs).
                let a_c = (rbs[child].rot * joints[idx].axis_child).normalize_or(Vec3::X);
                let a_p = (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                let align = a_c.cross(a_p);
                let align_len = align.length();
                if align_len > 1e-6 {
                    let angle = align_len.clamp(-1.0, 1.0).asin();
                    apply_angular_correction(rbs, child, parent, align / align_len, angle, 0.0, dt);
                }

                // Measure signed twist angle about parent's hinge axis relative to rest.
                let cur_angle = measure_hinge_angle(
                    rbs[parent].rot,
                    rbs[child].rot,
                    joints[idx].rest_rel,
                    joints[idx].axis_parent,
                );
                joints[idx].angle = cur_angle;

                // Angular limits (hard XPBD projection).
                let mut angle_after = cur_angle;
                if let Some((lo, hi)) = joints[idx].limits {
                    let a_p = (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                    if cur_angle < lo {
                        let corr = lo - cur_angle;
                        apply_angular_correction(rbs, child, parent, a_p, corr, 0.0, dt);
                        angle_after = lo;
                    } else if cur_angle > hi {
                        let corr = hi - cur_angle;
                        apply_angular_correction(rbs, child, parent, a_p, corr, 0.0, dt);
                        angle_after = hi;
                    }
                }

                #[cfg(test)]
                crate::physics::thumb_experiment::sample("pre_motor", rbs, joints);
                #[cfg(test)]
                crate::physics::hand_event_replay::sample("hinge_limits", rbs, joints, Some(idx));
                // Compliant PD motor (target / tendon couple / half-physics keyframes).
                if joints[idx].stiffness > 0.0 {
                    let desired =
                        desired_hinge_angle(joints, idx, keyed_rot[parent], keyed_rot[child]);
                    #[cfg(test)]
                    let desired = if let Some((src, ratio)) = joints[idx].couple {
                        let source = &joints[src];
                        let fresh = measure_hinge_angle(
                            rbs[source.parent].rot,
                            rbs[source.child].rot,
                            source.rest_rel,
                            source.axis_parent,
                        );
                        if crate::physics::hand_event_replay::source_comparison(
                            rbs[joints[idx].child].node,
                            source.angle,
                            fresh,
                            ratio,
                        ) {
                            Some(fresh * ratio)
                        } else {
                            desired
                        }
                    } else {
                        desired
                    };
                    if let Some(mut goal) = desired {
                        if let Some((lo, hi)) = joints[idx].limits {
                            goal = goal.clamp(lo, hi);
                        }
                        #[cfg(test)]
                        crate::physics::hand_event_replay::motor(
                            rbs,
                            joints,
                            idx,
                            angle_after,
                            goal,
                        );
                        let diff = goal - angle_after;
                        if diff.abs() > 1e-5 {
                            let a_p =
                                (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                            let compliance = 1.0 / joints[idx].stiffness.max(1e-4);
                            apply_angular_correction(rbs, child, parent, a_p, diff, compliance, dt);
                        }
                    }
                }
                #[cfg(test)]
                crate::physics::thumb_experiment::sample("post_motor", rbs, joints);
                #[cfg(test)]
                crate::physics::hand_event_replay::sample("hinge_motor", rbs, joints, Some(idx));
            }
            JointKind::Universal => {
                // Remove twist by keeping parent's axis1 perpendicular to child's axis2.
                let a1_p = (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                let a2_c = (rbs[child].rot * joints[idx].axis2_child).normalize_or(Vec3::Z);
                let dot = a1_p.dot(a2_c).clamp(-1.0, 1.0);
                if dot.abs() > 1e-5 {
                    let twist_axis = a1_p.cross(a2_c);
                    let tl = twist_axis.length();
                    if tl > 1e-6 {
                        apply_angular_correction(
                            rbs,
                            child,
                            parent,
                            twist_axis / tl,
                            // The helper rotates the child positively about
                            // parent-axis1 × child-axis2, reducing a positive dot.
                            dot.asin(),
                            0.0,
                            dt,
                        );
                    }
                }

                // Decompose primary & secondary angles relative to rest.
                let angle1 = measure_hinge_angle(
                    rbs[parent].rot,
                    rbs[child].rot,
                    joints[idx].rest_rel,
                    joints[idx].axis_parent,
                );
                joints[idx].angle = angle1;

                if let Some((lo, hi)) = joints[idx].limits {
                    let a1_p = (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                    if angle1 < lo {
                        apply_angular_correction(rbs, child, parent, a1_p, lo - angle1, 0.0, dt);
                    } else if angle1 > hi {
                        apply_angular_correction(rbs, child, parent, a1_p, hi - angle1, 0.0, dt);
                    }
                }
                if let Some((lo, hi)) = joints[idx].limits2 {
                    // Primary projection may change both bodies: remeasure, then
                    // rotate about the child's current secondary axis, not the
                    // parent's rest secondary axis (which changes under flexion).
                    let angle2 = measure_hinge_angle(
                        rbs[parent].rot,
                        rbs[child].rot,
                        joints[idx].rest_rel,
                        joints[idx].axis2_parent,
                    );
                    let a2_c = (rbs[child].rot * joints[idx].axis2_child).normalize_or(Vec3::Z);
                    if angle2 < lo {
                        apply_angular_correction(rbs, child, parent, a2_c, lo - angle2, 0.0, dt);
                    } else if angle2 > hi {
                        apply_angular_correction(rbs, child, parent, a2_c, hi - angle2, 0.0, dt);
                    }
                }

                if joints[idx].stiffness > 0.0 {
                    let compliance = 1.0 / joints[idx].stiffness.max(1e-4);
                    if joints[idx].track_keyframes {
                        // A universal motor has two DOFs, not the three of a
                        // ball motor. Project the keyed pose onto those axes and
                        // clamp each target before applying a compliant torque.
                        // A full quaternion error drives forbidden twist and can
                        // undo the hard limits solved immediately above.
                        for secondary in [false, true] {
                            let local_axis = if secondary {
                                joints[idx].axis2_parent
                            } else {
                                joints[idx].axis_parent
                            };
                            let limits = if secondary {
                                joints[idx].limits2
                            } else {
                                joints[idx].limits
                            };
                            let mut goal = measure_hinge_angle(
                                keyed_rot[parent],
                                keyed_rot[child],
                                joints[idx].rest_rel,
                                local_axis,
                            );
                            if let Some((lo, hi)) = limits {
                                goal = goal.clamp(lo, hi);
                            }
                            let current = measure_hinge_angle(
                                rbs[parent].rot,
                                rbs[child].rot,
                                joints[idx].rest_rel,
                                local_axis,
                            );
                            let axis = if secondary {
                                rbs[child].rot * joints[idx].axis2_child
                            } else {
                                rbs[parent].rot * joints[idx].axis_parent
                            };
                            let diff = goal - current;
                            if diff.abs() > 1e-5 {
                                apply_angular_correction(
                                    rbs, child, parent, axis, diff, compliance, dt,
                                );
                            }
                        }
                    } else if let Some(mut goal) =
                        desired_hinge_angle(joints, idx, keyed_rot[parent], keyed_rot[child])
                    {
                        if let Some((lo, hi)) = joints[idx].limits {
                            goal = goal.clamp(lo, hi);
                        }
                        let diff = goal - angle1;
                        if diff.abs() > 1e-5 {
                            let a1_p =
                                (rbs[parent].rot * joints[idx].axis_parent).normalize_or(Vec3::X);
                            apply_angular_correction(
                                rbs, child, parent, a1_p, diff, compliance, dt,
                            );
                        }
                    }
                }
            }
            JointKind::Ball => {
                let angle1 = measure_hinge_angle(
                    rbs[parent].rot,
                    rbs[child].rot,
                    joints[idx].rest_rel,
                    joints[idx].axis_parent,
                );
                joints[idx].angle = angle1;

                // Swing cone limit using `limits.1` (max_deg) if specified.
                if let Some((_, max_cone)) = joints[idx].limits {
                    let cone = max_cone.abs();
                    let rest_q = (rbs[parent].rot * joints[idx].rest_rel).normalize();
                    let err = shortest_rot_vec(rbs[child].rot, rest_q);
                    let ang = err.length();
                    if ang > cone && ang > 1e-6 {
                        apply_angular_correction(
                            rbs,
                            child,
                            parent,
                            err / ang,
                            ang - cone,
                            0.0,
                            dt,
                        );
                    }
                }

                if joints[idx].stiffness > 0.0 && joints[idx].track_keyframes {
                    let compliance = 1.0 / joints[idx].stiffness.max(1e-4);
                    let rel_key = (keyed_rot[parent].inverse() * keyed_rot[child]).normalize();
                    let target_q = (rbs[parent].rot * rel_key).normalize();
                    let err = shortest_rot_vec(rbs[child].rot, target_q);
                    let ang = err.length();
                    if ang > 1e-5 {
                        apply_angular_correction(
                            rbs,
                            child,
                            parent,
                            err / ang,
                            ang,
                            compliance,
                            dt,
                        );
                    }
                }
            }
        }

        #[cfg(test)]
        crate::physics::hand_event_replay::sample("angular_complete", rbs, joints, Some(idx));
        // Re-pin anchor after angular rotation to keep zero knuckle drift.
        let pc = rbs[child].pos + rbs[child].rot * joints[idx].anchor_child;
        let pp = rbs[parent].pos + rbs[parent].rot * joints[idx].anchor_parent;
        let diff = pp - pc;
        let dist = diff.length();
        if dist > 1e-6 {
            apply_positional_correction(
                rbs,
                child,
                parent,
                pc - rbs[child].pos,
                pp - rbs[parent].pos,
                diff / dist,
                dist,
                0.0,
                dt,
            );
        }
        #[cfg(test)]
        crate::physics::hand_event_replay::sample("joint_repin", rbs, joints, Some(idx));
    }
}

/// Re-pin joint positional anchors after contact projection so high-friction
/// fingertip contacts never pull phalanges off their knuckles.
pub(crate) fn pin_anchors(rbs: &mut [Rb], joints: &[JointDef], dt: f32) {
    for jt in joints {
        let (child, parent) = (jt.child, jt.parent);
        if rbs[child].inv_m() + rbs[parent].inv_m() == 0.0 {
            continue;
        }
        let pc = rbs[child].pos + rbs[child].rot * jt.anchor_child;
        let pp = rbs[parent].pos + rbs[parent].rot * jt.anchor_parent;
        let diff = pp - pc;
        let dist = diff.length();
        if dist > 1e-6 {
            apply_positional_correction(
                rbs,
                child,
                parent,
                pc - rbs[child].pos,
                pp - rbs[parent].pos,
                diff / dist,
                dist,
                0.0,
                dt,
            );
        }
    }
}

/// Apply velocity-level angular damping across every joint so articulated
/// chains settle smoothly without ringing.
pub(crate) fn damp_velocities(rbs: &mut [Rb], joints: &[JointDef], dt: f32) {
    for jt in joints {
        if jt.damping <= 0.0 {
            continue;
        }
        let (c, p) = (jt.child, jt.parent);
        let inv_ic = rbs[c].inv_i_world();
        let inv_ip = rbs[p].inv_i_world();
        let wc = inv_ic != Mat3::ZERO;
        let wp = inv_ip != Mat3::ZERO;
        if !wc && !wp {
            continue;
        }
        let rel_w = rbs[c].ang - rbs[p].ang;
        if jt.anchor_child.length_squared() + jt.anchor_parent.length_squared() > 0.0 {
            // Couple angular damping to the bilateral attachment velocity.
            // With S(r)v = r×v, attachment mass A, coupling B and angular mass
            // D, eliminating the point impulse gives D - Bᵀ A⁻¹ B. Its inverse
            // is the constrained angular inertia (I + m r² for a fixed pivot).
            // First project existing anchor slip, then damp the constrained
            // mode at the existing rate. Both operations are mass-orthogonal/
            // dissipative; no extra stiffness, gain, or solver pass is added.
            let rc = rbs[c].rot * jt.anchor_child;
            let rp = rbs[p].rot * jt.anchor_parent;
            let cross =
                |r: Vec3| Mat3::from_cols(r.cross(Vec3::X), r.cross(Vec3::Y), r.cross(Vec3::Z));
            let sc = cross(rc);
            let sp = cross(rp);
            let inverse = |m: Mat3| -> Option<Mat3> {
                let scale = m
                    .x_axis
                    .abs()
                    .max_element()
                    .max(m.y_axis.abs().max_element())
                    .max(m.z_axis.abs().max_element());
                if !scale.is_finite() || scale <= 0.0 {
                    return None;
                }
                let n = m / scale;
                if !n.determinant().is_finite() || n.determinant() <= 0.0 {
                    return None;
                }
                Some(n.inverse() / scale)
            };
            let a = Mat3::IDENTITY * (rbs[c].inv_m() + rbs[p].inv_m())
                - sc * inv_ic * sc
                - sp * inv_ip * sp;
            let Some(ai) = inverse(a) else {
                continue;
            };
            let b = sc * inv_ic + sp * inv_ip;
            let d = inv_ic + inv_ip - b.transpose() * ai * b;
            let Some(di) = inverse(d) else {
                continue;
            };
            let slip = rbs[c].vel + rbs[c].ang.cross(rc) - rbs[p].vel - rbs[p].ang.cross(rp);
            let unconstrained = rel_w + b.transpose() * ai * slip;
            let decay = (-jt.damping * 80.0 * dt).exp().max(0.1);
            let torque = di * (unconstrained * (1.0 - decay));
            let impulse = -ai * (slip + b * torque);
            let dc = inv_ic * (rc.cross(impulse) - torque);
            let dp = inv_ip * (-rp.cross(impulse) + torque);
            if impulse.is_finite() && dc.is_finite() && dp.is_finite() {
                let mc = rbs[c].inv_m();
                let mp = rbs[p].inv_m();
                rbs[c].vel += impulse * mc;
                rbs[p].vel -= impulse * mp;
                rbs[c].ang += dc;
                rbs[p].ang += dp;
            }
            continue;
        }
        // Substep-invariant exponential angular damping across the joint.
        let factor = (1.0 - (-jt.damping * 80.0 * dt).exp()).clamp(0.0, 0.9);
        let delta_w = rel_w * factor;
        if wc && wp {
            // Equal/opposite angular impulse J preserves angular momentum:
            // (I_c^-1 + I_p^-1) J = factor * (omega_c - omega_p).
            // Normalize both tensors before inversion to avoid determinant
            // overflow/underflow for otherwise well-conditioned finite inertias.
            let scale = inv_ic
                .x_axis
                .abs()
                .max_element()
                .max(inv_ic.y_axis.abs().max_element())
                .max(inv_ic.z_axis.abs().max_element())
                .max(inv_ip.x_axis.abs().max_element())
                .max(inv_ip.y_axis.abs().max_element())
                .max(inv_ip.z_axis.abs().max_element());
            if !scale.is_finite() || scale <= 0.0 {
                continue;
            }
            let ic = inv_ic / scale;
            let ip = inv_ip / scale;
            let effective = ic + ip;
            let det = effective.determinant();
            if !det.is_finite() || det <= 0.0 {
                continue;
            }
            // scaled_impulse = scale * J; the scale cancels in each update.
            let scaled_impulse = effective.inverse() * delta_w;
            let child_ang = rbs[c].ang - ic * scaled_impulse;
            let parent_ang = rbs[p].ang + ip * scaled_impulse;
            if child_ang.is_finite() && parent_ang.is_finite() {
                rbs[c].ang = child_ang;
                rbs[p].ang = parent_ang;
            }
        } else if wc {
            rbs[c].ang -= delta_w;
        } else {
            rbs[p].ang += delta_w;
        }
    }
}

/// Compute desired primary motor angle in radians from tendon coupling,
/// half-physics keyframe tracking, or fixed `target`.
fn desired_hinge_angle(
    joints: &[JointDef],
    idx: usize,
    keyed_parent: Quat,
    keyed_child: Quat,
) -> Option<f32> {
    let jt = &joints[idx];
    if let Some((src, ratio)) = jt.couple {
        return Some(joints[src].angle * ratio);
    }
    if jt.track_keyframes {
        return Some(measure_hinge_angle(
            keyed_parent,
            keyed_child,
            jt.rest_rel,
            jt.axis_parent,
        ));
    }
    jt.target_rad
}

/// Signed twist angle of `q_child` relative to `q_parent * rest_rel` around
/// `axis_parent` (expressed in parent local space).
fn measure_hinge_angle(q_parent: Quat, q_child: Quat, rest_rel: Quat, axis_parent: Vec3) -> f32 {
    let q_rel = (q_parent.inverse() * q_child * rest_rel.inverse()).normalize();
    let v = Vec3::new(q_rel.x, q_rel.y, q_rel.z);
    let proj = v.dot(axis_parent);
    let mut angle = 2.0 * proj.atan2(q_rel.w);
    if angle > std::f32::consts::PI {
        angle -= std::f32::consts::TAU;
    } else if angle < -std::f32::consts::PI {
        angle += std::f32::consts::TAU;
    }
    angle
}

/// Shortest rotation vector taking `from` to `to` in world space.
fn shortest_rot_vec(from: Quat, to: Quat) -> Vec3 {
    let mut dq = to * from.inverse();
    if dq.w < 0.0 {
        dq = -dq;
    }
    let v = Vec3::new(dq.x, dq.y, dq.z);
    let sin_half = v.length();
    if sin_half < 1e-6 {
        return v * 2.0;
    }
    let angle = 2.0 * sin_half.atan2(dq.w);
    v * (angle / sin_half)
}

/// XPBD positional impulse between `a` (child) and `b` (parent).
/// Moves `a`'s anchor by `+dist * n` and `b`'s anchor by `-dist * n` weighted
/// by their generalized inverse masses.
#[allow(clippy::too_many_arguments)]
fn apply_positional_correction(
    rbs: &mut [Rb],
    ia: usize,
    ib: usize,
    ra: Vec3,
    rb_: Vec3,
    n: Vec3,
    dist: f32,
    compliance: f32,
    dt: f32,
) {
    let ma = rbs[ia].inv_m();
    let mb = rbs[ib].inv_m();
    let inv_ia = rbs[ia].inv_i_world();
    let inv_ib = rbs[ib].inv_i_world();

    let rn_a = ra.cross(n);
    let rn_b = rb_.cross(n);
    let wa = ma + rn_a.dot(inv_ia * rn_a);
    let wb = mb + rn_b.dot(inv_ib * rn_b);
    let alpha = compliance / (dt * dt);
    let denom = wa + wb + alpha;
    if denom < 1e-12 {
        return;
    }
    let lambda = dist / denom;
    let p = n * lambda;

    if ma > 0.0 {
        rbs[ia].pos += p * ma;
        let dq = inv_ia * ra.cross(p);
        integrate_quat(&mut rbs[ia].rot, dq);
    }
    if mb > 0.0 {
        rbs[ib].pos -= p * mb;
        let dq = inv_ib * rb_.cross(-p);
        integrate_quat(&mut rbs[ib].rot, dq);
    }
}

/// XPBD pure angular correction rotating `ia` by `+angle * axis` and `ib` by
/// `-angle * axis` weighted by their angular generalized inverse masses.
fn apply_angular_correction(
    rbs: &mut [Rb],
    ia: usize,
    ib: usize,
    axis: Vec3,
    angle: f32,
    compliance: f32,
    dt: f32,
) {
    let inv_ia = rbs[ia].inv_i_world();
    let inv_ib = rbs[ib].inv_i_world();
    let wa = axis.dot(inv_ia * axis);
    let wb = axis.dot(inv_ib * axis);
    let alpha = compliance / (dt * dt);
    let denom = wa + wb + alpha;
    if denom < 1e-12 {
        return;
    }
    let lambda = angle / denom;
    let tau = axis * lambda;
    if wa > 0.0 {
        integrate_quat(&mut rbs[ia].rot, inv_ia * tau);
    }
    if wb > 0.0 {
        integrate_quat(&mut rbs[ib].rot, inv_ib * (-tau));
    }
}

#[inline]
fn integrate_quat(q: &mut Quat, dtheta: Vec3) {
    let w = Quat::from_xyzw(dtheta.x, dtheta.y, dtheta.z, 0.0);
    *q = (*q + w * (*q) * 0.5).normalize();
}

fn any_perp(v: Vec3) -> Vec3 {
    let ref_v = if v.x.abs() < 0.9 { Vec3::X } else { Vec3::Y };
    v.cross(ref_v).normalize_or(Vec3::Z)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physics::Shape;
    use motion_sdk_spec::BodyType;

    const H: f32 = 1.0 / 1440.0;

    #[test]
    fn coupled_servo_pair_reaction_and_shared_source_lock_audit() {
        // Audit one existing motor update, then an explicit bilateral source-angle
        // lock. This is NOT a mechanical tendon implementation or a rollout:
        // attachment projection is a separate stage in the production solver.
        let ratio = 0.72;
        for world in [Quat::IDENTITY, Quat::from_rotation_y(0.7)] {
            for blocked in [false, true] {
                // 0 = driven child, 1 = shared driven parent/source child,
                // 2 = source parent. All three have ordinary finite inertia.
                let mut bs = [
                    body(
                        world * Quat::from_rotation_x(0.35),
                        Vec3::new(700.0, 500.0, 300.0),
                        true,
                    ),
                    body(
                        world * Quat::from_rotation_x(0.25),
                        Vec3::new(400.0, 250.0, 180.0),
                        true,
                    ),
                    body(world, Vec3::new(200.0, 150.0, 100.0), true),
                ];
                let mut driven = universal();
                driven.kind = JointKind::Hinge;
                driven.child = 0;
                driven.parent = 1;
                driven.rest_rel = Quat::IDENTITY;
                driven.axis_parent = Vec3::X;
                driven.anchor_child = Vec3::new(0.0, -0.07, 0.0);
                driven.anchor_parent = Vec3::new(0.0, 0.11, 0.0);
                driven.couple = Some((1, ratio));
                let mut source = driven.clone();
                source.child = 1;
                source.parent = 2;
                source.couple = None;
                source.angle = 0.25;
                bs[1].pos = world * Vec3::new(0.2, 0.4, -0.1);
                bs[0].pos =
                    bs[1].pos + bs[1].rot * driven.anchor_parent - bs[0].rot * driven.anchor_child;
                let js = [driven, source];
                let angle = |bs: &[Rb], j: &JointDef| {
                    measure_hinge_angle(
                        bs[j.parent].rot,
                        bs[j.child].rot,
                        j.rest_rel,
                        j.axis_parent,
                    )
                };
                let source_before = angle(&bs, &js[1]);
                let goal = desired_hinge_angle(&js, 0, Quat::IDENTITY, Quat::IDENTITY).unwrap();
                let error_before = goal - angle(&bs, &js[0]);
                let axis = world * Vec3::X;
                let inv_i: Vec<_> = bs.iter().map(Rb::inv_i_world).collect();
                let inertia: Vec<_> = inv_i.iter().map(|i| i.inverse()).collect();
                let w: Vec<_> = inv_i.iter().map(|i| axis.dot(*i * axis)).collect();
                let alpha = (1.0 / 18.0) / (H * H);
                let lambda = error_before / (w[0] + w[1] + alpha);
                let old: Vec<_> = bs.iter().map(|b| b.rot).collect();
                apply_angular_correction(&mut bs, 0, 1, axis, error_before, 1.0 / 18.0, H);
                // Invert the helper's normalized first-order quaternion update:
                // dtheta = 2*vector(dq)/scalar(dq), not an exact exponential map.
                let delta = |new: Quat, old: Quat| {
                    let q = new * old.inverse();
                    Vec3::new(q.x, q.y, q.z) * (2.0 / q.w)
                };
                let dc = delta(bs[0].rot, old[0]);
                let dp = delta(bs[1].rot, old[1]);
                assert!((dc - inv_i[0] * axis * lambda).length() < 3e-7);
                assert!((dp + inv_i[1] * axis * lambda).length() < 3e-7);
                assert_eq!(
                    bs[2].rot, old[2],
                    "one-way servo must not torque source parent"
                );
                // Position multiplier / h is the impulse-equivalent in this
                // frozen-inertia, single-update audit. Work below uses that
                // linearized correction, not a claim about whole-rollout energy.
                let motor_impulse = axis * (lambda / H);
                assert!((inertia[0] * dc / H - motor_impulse).length() < 2e-6);
                assert!((inertia[1] * dp / H + motor_impulse).length() < 2e-6);
                let mut omega = [dc / H, dp / H, Vec3::ZERO];
                let motor_work = motor_impulse.dot((omega[0] - omega[1]) * 0.5);
                let motor_ke = 0.5
                    * (omega[0].dot(inertia[0] * omega[0]) + omega[1].dot(inertia[1] * omega[1]));
                assert!((motor_ke - motor_work).abs() < 2e-6);
                let mut lock_work = 0.0;
                if blocked {
                    let before = [bs[1].rot, bs[2].rot];
                    let lock_error = source_before - angle(&bs, &js[1]);
                    apply_angular_correction(&mut bs, 1, 2, axis, lock_error, 0.0, H);
                    let d1 = delta(bs[1].rot, before[0]) / H;
                    let d2 = delta(bs[2].rot, before[1]) / H;
                    let impulse1 = inertia[1] * d1;
                    let impulse2 = inertia[2] * d2;
                    assert!((impulse1 + impulse2).length() < 2e-6);
                    lock_work =
                        impulse1.dot(omega[1] + 0.5 * d1) + impulse2.dot(omega[2] + 0.5 * d2);
                    omega[1] += d1;
                    omega[2] += d2;
                    assert!((angle(&bs, &js[1]) - source_before).abs() < 3e-7);
                }
                let momentum = (0..3).map(|i| inertia[i] * omega[i]).sum::<Vec3>();
                assert!(momentum.length() < 4e-6);
                let final_ke = 0.5
                    * (0..3)
                        .map(|i| omega[i].dot(inertia[i] * omega[i]))
                        .sum::<f32>();
                assert!((final_ke - motor_work - lock_work).abs() < 3e-6);
                let error_after = ratio * angle(&bs, &js[1]) - angle(&bs, &js[0]);
                assert!(error_after.abs() < error_before.abs());
                let anchor_gap = (bs[0].pos + bs[0].rot * js[0].anchor_child
                    - bs[1].pos
                    - bs[1].rot * js[0].anchor_parent)
                    .length();
                // A mechanical C=(theta0-theta1)-r*(theta1-theta2)
                // combines the shared-body coefficient BEFORE squaring it.
                let mechanical_w = w[0] + (1.0 + ratio).powi(2) * w[1] + ratio * ratio * w[2];
                eprintln!("SERVO_AUDIT rotated={} blocked={blocked} servo_w={:.6} mechanical_w={mechanical_w:.6} alpha={alpha:.3} impulse={:.9} motor_work={motor_work:.9} lock_work={lock_work:.9} final_ke={final_ke:.9} error={error_before:.9}->{error_after:.9} source_delta={:.9} momentum_residual={:.9} anchor_gap={anchor_gap:.9}",
                    world != Quat::IDENTITY, w[0] + w[1], motor_impulse.length(),
                    angle(&bs, &js[1]) - source_before, momentum.length());
            }
        }
    }

    #[test]
    fn off_center_damping_dynamic_pair_preserves_momentum_and_dissipates() {
        // Common world anchor, unequal rotated inertias, and initial anchor
        // slip. Both the constraint reaction and damping must be passive.
        for world in [Quat::IDENTITY, Quat::from_rotation_y(0.7)] {
            for linear in [
                Vec3::ZERO,
                Vec3::new(0.3, -0.8, 1.2),
                Vec3::new(0.0, 0.0, 0.1),
            ] {
                let mut bs = [
                    body(world, Vec3::new(2.0, 3.0, 4.0), true),
                    body(world, Vec3::new(5.0, 7.0, 9.0), true),
                ];
                bs[1].inv_mass = 0.5;
                let mut jt = universal();
                jt.kind = JointKind::Hinge;
                jt.anchor_child = Vec3::new(0.2, -0.3, 0.1);
                jt.anchor_parent = Vec3::new(-0.1, 0.4, 0.2);
                jt.damping = 0.9;
                bs[0].pos = -(world * jt.anchor_child);
                bs[1].pos = -(world * jt.anchor_parent);
                bs[0].vel = world * linear;
                bs[1].vel = world * -linear * 0.7;
                bs[0].ang = world * Vec3::new(1.0, -0.5, 0.3);
                bs[1].ang = world * Vec3::new(-0.4, 0.8, 0.1);
                let totals = |bs: &[Rb]| {
                    let mut p = Vec3::ZERO;
                    let mut l = Vec3::ZERO;
                    let mut e = 0.0;
                    for b in bs {
                        let mv = b.vel / b.inv_mass;
                        let iw = b.inv_i_world().inverse() * b.ang;
                        p += mv;
                        l += b.pos.cross(mv) + iw;
                        e += 0.5 * (b.vel.dot(mv) + b.ang.dot(iw));
                    }
                    (p, l, e)
                };
                let before = totals(&bs);
                damp_velocities(&mut bs, &[jt.clone()], H);
                let after = totals(&bs);
                assert!((after.0 - before.0).length() < 1e-5);
                assert!((after.1 - before.1).length() < 1e-5);
                assert!(
                    after.2 <= before.2 + 1e-6,
                    "anchor/damping reaction added energy: {} -> {}",
                    before.2,
                    after.2
                );
                let slip = bs[0].vel + bs[0].ang.cross(world * jt.anchor_child)
                    - bs[1].vel
                    - bs[1].ang.cross(world * jt.anchor_parent);
                assert!(slip.length() < 1e-5, "remaining anchor slip {slip:?}");
            }
        }
    }

    #[test]
    fn off_center_damping_uses_pivot_inertia_and_is_translation_invariant() {
        // A unit mass with COM inertia 0.1 and lever arm 0.3 has pivot
        // inertia 0.19. Initial COM motion contributes angular momentum even
        // when initial angular velocity is zero. Preserve that momentum during
        // attachment projection, then apply the configured decay.
        for translation in [Vec3::ZERO, Vec3::new(0.4, -0.2, 0.7)] {
            let mut bs = [
                body(Quat::IDENTITY, Vec3::splat(10.0), true),
                body(Quat::IDENTITY, Vec3::ONE, false),
            ];
            let mut jt = universal();
            jt.kind = JointKind::Hinge;
            jt.anchor_child = Vec3::new(0.0, -0.3, 0.0);
            jt.damping = 0.9;
            bs[0].pos = -jt.anchor_child;
            bs[0].vel = translation + Vec3::Z * 0.6;
            bs[1].vel = translation;
            let expected_speed = 0.3 * 0.6 / (0.1 + 0.3 * 0.3) * (-0.9 * 80.0 * H).exp();
            damp_velocities(&mut bs, &[jt.clone()], H);
            assert!((bs[0].ang.x - expected_speed).abs() < 1e-6);
            let slip = bs[0].vel + bs[0].ang.cross(jt.anchor_child) - translation;
            assert!(slip.length() < 1e-6, "remaining anchor slip {slip:?}");
            assert_eq!(bs[1].vel, translation);
        }
    }

    // Characterization, not approval of the discontinuous damping contract.
    #[test]
    fn off_center_damping_zero_dt_and_tiny_rate_contract() {
        for (rate, dt) in [(0.0, H), (1e-12, H), (0.9, 0.0)] {
            let mut bs = [
                body(Quat::IDENTITY, Vec3::splat(10.0), true),
                body(Quat::IDENTITY, Vec3::ONE, false),
            ];
            let mut jt = universal();
            jt.anchor_child = Vec3::new(0.0, -0.3, 0.0);
            jt.damping = rate;
            bs[0].vel = Vec3::Z * 0.6;
            damp_velocities(&mut bs, &[jt.clone()], dt);
            let slip = (bs[0].vel + bs[0].ang.cross(jt.anchor_child)).length();
            eprintln!(
                "CONTRACT rate={rate} dt={dt} slip={slip:.9} omega={:.9} speed={:.9}",
                bs[0].ang.x,
                bs[0].vel.length()
            );
            if rate == 0.0 {
                assert_eq!(bs[0].vel, Vec3::Z * 0.6);
                assert_eq!(bs[0].ang, Vec3::ZERO);
            } else {
                assert!(slip < 1e-6);
                assert!((bs[0].ang.x - 0.18 / 0.19).abs() < 1e-6);
            }
        }
    }

    #[test]
    fn off_center_damping_preserves_anchor_velocity_and_decay() {
        for world in [Quat::IDENTITY, Quat::from_rotation_y(0.7)] {
            let mut bs = [
                body(world, Vec3::splat(10.0), true),
                body(world, Vec3::ONE, false),
            ];
            let mut jt = universal();
            jt.kind = JointKind::Hinge;
            jt.anchor_child = Vec3::new(0.0, -0.3, 0.0);
            jt.damping = 0.9;
            let r = world * jt.anchor_child;
            bs[0].ang = world * Vec3::X * 2.0;
            bs[0].vel = -bs[0].ang.cross(r);
            let initial_ang = bs[0].ang;
            let initial_vel = bs[0].vel;
            damp_velocities(&mut bs, &[jt], H);
            let decay = (-0.9 * 80.0 * H).exp();
            assert!(
                (bs[0].vel + bs[0].ang.cross(r)).length() < 1e-6,
                "damping broke stationary anchor velocity: {:?}",
                bs[0].vel + bs[0].ang.cross(r)
            );
            assert!((bs[0].ang - initial_ang * decay).length() < 1e-6);
            assert!((bs[0].vel - initial_vel * decay).length() < 1e-6);
        }
    }

    #[test]
    fn universal_keyframe_motor_ignores_forbidden_twist_in_rotated_frames() {
        for world in [
            Quat::IDENTITY,
            Quat::from_rotation_z(0.7) * Quat::from_rotation_x(-0.4),
        ] {
            let mut bs = [body(world, Vec3::ONE, true), body(world, Vec3::ONE, false)];
            let mut jt = universal();
            jt.track_keyframes = true;
            jt.stiffness = 10000.0;
            let keyed = [world * Quat::from_rotation_y(0.4), world];
            solve_positions(&mut bs, &mut [jt], &keyed, H);
            assert!(
                (bs[0].rot * Vec3::Z - world * Vec3::Z).length() < 1e-6,
                "keyed forbidden twist generated motor work"
            );
        }
    }

    #[test]
    fn universal_keyframe_motor_clamps_both_target_directions() {
        for axis in [Vec3::X, Vec3::Z] {
            for sign in [-1.0, 1.0] {
                let world = Quat::from_rotation_y(0.6);
                let start = world * Quat::from_axis_angle(axis, sign * 0.2);
                let mut bs = [body(start, Vec3::ONE, true), body(world, Vec3::ONE, false)];
                let mut jt = universal();
                jt.track_keyframes = true;
                jt.stiffness = 10000.0;
                jt.limits = Some((-0.2, 0.2));
                jt.limits2 = Some((-0.2, 0.2));
                let keyed = [world * Quat::from_axis_angle(axis, sign * 0.6), world];
                solve_positions(&mut bs, &mut [jt], &keyed, H);
                let angle = measure_hinge_angle(world, bs[0].rot, Quat::IDENTITY, axis);
                assert!(
                    (angle - sign * 0.2).abs() < 1e-6,
                    "motor pushed beyond bound: {angle}"
                );
            }
        }
    }

    #[test]
    fn universal_keyframe_motor_respects_locked_axes() {
        let mut bs = [
            body(Quat::IDENTITY, Vec3::ONE, true),
            body(Quat::IDENTITY, Vec3::ONE, false),
        ];
        let mut jt = universal();
        jt.limits = Some((0.0, 0.0));
        jt.limits2 = Some((0.0, 0.0));
        jt.track_keyframes = true;
        jt.stiffness = 10000.0;
        let keyed = [
            Quat::from_rotation_x(0.4) * Quat::from_rotation_y(0.3) * Quat::from_rotation_z(0.2),
            Quat::IDENTITY,
        ];
        solve_positions(&mut bs, &mut [jt], &keyed, H);
        assert!(
            bs[0].rot.angle_between(Quat::IDENTITY) < 1e-6,
            "motor drove locked universal axes"
        );
    }

    #[test]
    fn passive_stationary_support_anchor_repin_preserves_rest() {
        let mut bs = [
            body(Quat::IDENTITY, Vec3::new(2.0, 3.0, 4.0), true),
            body(Quat::IDENTITY, Vec3::ONE, false),
        ];
        let mut jt = universal();
        jt.anchor_child = Vec3::new(0.2, -0.3, 0.1);
        jt.anchor_parent = jt.anchor_child;
        for _ in 0..1000 {
            pin_anchors(&mut bs, &[jt.clone()], H);
            assert_eq!(bs[0].pos, Vec3::ZERO);
            assert_eq!(bs[0].rot, Quat::IDENTITY);
        }
    }

    // Centered anchors isolate angular constraints: no integration, gravity,
    // contacts, damping, motors, or positional lever arms participate.
    fn body(rot: Quat, inv_inertia: Vec3, dynamic: bool) -> Rb {
        Rb {
            node: 0,
            kind: if dynamic {
                BodyType::Dynamic
            } else {
                BodyType::Kinematic
            },
            shape: Shape::Sphere(1.0),
            inv_mass: 1.0,
            inv_inertia,
            bounce: 0.0,
            friction: 0.0,
            pos: Vec3::ZERO,
            rot,
            vel: Vec3::ZERO,
            ang: Vec3::ZERO,
            released: dynamic,
            release: 0.0,
            launch: (Vec3::ZERO, Vec3::ZERO),
            scale: Vec3::ONE,
            still: 0.0,
            asleep: false,
            buoyancy: 0.0,
            water: f32::NAN,
            poses: Vec::new(),
        }
    }

    fn universal() -> JointDef {
        JointDef {
            child: 0,
            parent: 1,
            kind: JointKind::Universal,
            anchor_child: Vec3::ZERO,
            anchor_parent: Vec3::ZERO,
            axis_child: Vec3::X,
            axis_parent: Vec3::X,
            axis2_child: Vec3::Z,
            axis2_parent: Vec3::Z,
            rest_rel: Quat::IDENTITY,
            limits: None,
            limits2: None,
            stiffness: 0.0,
            damping: 0.0,
            target_rad: None,
            track_keyframes: false,
            couple: None,
            collide_connected: false,
            angle: 0.0,
        }
    }

    fn forbidden_twist(rbs: &[Rb]) -> f32 {
        (rbs[1].rot * Vec3::X).dot(rbs[0].rot * Vec3::Z)
    }

    fn check_orthogonality(epsilon: f32, frame: Quat) {
        for dynamic_parent in [false, true] {
            // Unequal anisotropic inertias also exercise world-space weighting.
            let mut rbs = [
                body(
                    frame * Quat::from_rotation_y(epsilon),
                    Vec3::new(0.5, 2.0, 1.0),
                    true,
                ),
                body(frame, Vec3::new(0.2, 0.4, 0.3), dynamic_parent),
            ];
            let before = forbidden_twist(&rbs).abs();
            solve_positions(&mut rbs, &mut [universal()], &[Quat::IDENTITY; 2], H);
            let after = forbidden_twist(&rbs).abs();
            assert!(
                after < before * 0.01,
                "orthogonality must contract: epsilon={epsilon}, dynamic_parent={dynamic_parent}, before={before}, after={after}"
            );
            for rb in &rbs {
                assert!(rb.rot.is_finite());
                assert!((rb.rot.length_squared() - 1.0).abs() < 1e-6);
                assert_eq!(rb.pos, Vec3::ZERO);
            }
        }
    }

    fn momentum_and_energy(rbs: &[Rb]) -> (Vec3, f32) {
        let mut momentum = Vec3::ZERO;
        let mut energy = 0.0;
        for rb in rbs {
            let l = rb.inv_i_world().inverse() * rb.ang;
            momentum += l;
            energy += 0.5 * rb.ang.dot(l);
        }
        (momentum, energy)
    }

    fn damp_pair(rbs: &mut [Rb]) {
        let mut jt = universal();
        jt.damping = 1.0;
        // Exactly the existing rate formula, with a factor of approximately 0.5.
        damp_velocities(rbs, &[jt], std::f32::consts::LN_2 / 80.0);
    }

    fn unequal_pair() -> [Rb; 2] {
        let child = body(Quat::IDENTITY, Vec3::splat(0.1), true);
        let mut parent = body(Quat::IDENTITY, Vec3::ONE, true);
        parent.ang = Vec3::X;
        [child, parent]
    }

    #[test]
    fn damping_unequal_inertia_conserves_momentum() {
        let mut rbs = unequal_pair();
        let (before, _) = momentum_and_energy(&rbs);
        damp_pair(&mut rbs);
        let (after, _) = momentum_and_energy(&rbs);
        assert!(
            (after - before).length() < 1e-6,
            "momentum changed: {before:?} -> {after:?}"
        );
    }

    #[test]
    fn damping_unequal_inertia_does_not_add_energy() {
        let mut rbs = unequal_pair();
        let (_, before) = momentum_and_energy(&rbs);
        damp_pair(&mut rbs);
        let (_, after) = momentum_and_energy(&rbs);
        assert!(after <= before, "energy increased: {before} -> {after}");
    }

    #[test]
    fn damping_rotated_anisotropic_pair_preserves_momentum_and_rate() {
        let mut rbs = [
            body(
                Quat::from_rotation_x(0.7) * Quat::from_rotation_y(0.4),
                Vec3::new(0.1, 0.2, 0.4),
                true,
            ),
            body(Quat::from_rotation_z(-0.6), Vec3::new(0.5, 1.0, 2.0), true),
        ];
        rbs[0].ang = Vec3::new(0.2, -0.4, 0.3);
        rbs[1].ang = Vec3::new(1.0, 0.8, -0.5);
        let (momentum, energy) = momentum_and_energy(&rbs);
        let relative = rbs[0].ang - rbs[1].ang;
        damp_pair(&mut rbs);
        let (after_momentum, after_energy) = momentum_and_energy(&rbs);
        assert!(
            (after_momentum - momentum).length() < 2e-6,
            "momentum changed: {momentum:?} -> {after_momentum:?}"
        );
        assert!(
            after_energy <= energy + 1e-6,
            "energy increased: {energy} -> {after_energy}"
        );
        assert!((rbs[0].ang - rbs[1].ang - relative * 0.5).length() < 1e-6);
        assert!(rbs.iter().all(|rb| rb.ang.is_finite()));
    }

    #[test]
    fn damping_fixed_and_kinematic_bodies_preserve_existing_behavior() {
        for kind in [BodyType::Static, BodyType::Kinematic] {
            for fixed in [0, 1] {
                let mut rbs = unequal_pair();
                rbs[fixed].kind = kind;
                rbs[fixed].released = false;
                // Nonzero prescribed angular velocity must not be modified.
                rbs[fixed].ang = Vec3::new(0.3, -0.2, 0.1);
                let prescribed = rbs[fixed].ang;
                let moving = 1 - fixed;
                let expected = rbs[moving].ang + (prescribed - rbs[moving].ang) * 0.5;
                damp_pair(&mut rbs);
                assert_eq!(rbs[fixed].ang, prescribed);
                assert!((rbs[moving].ang - expected).length() < 1e-6);
            }
        }
    }

    #[test]
    fn damping_disabled_stationary_and_immovable_pairs_are_unchanged() {
        let mut rbs = unequal_pair();
        let before = [rbs[0].ang, rbs[1].ang];
        damp_velocities(&mut rbs, &[universal()], H);
        assert_eq!([rbs[0].ang, rbs[1].ang], before);
        rbs[0].ang = rbs[1].ang;
        let before = [rbs[0].ang, rbs[1].ang];
        damp_pair(&mut rbs);
        assert_eq!([rbs[0].ang, rbs[1].ang], before);
        rbs[0].kind = BodyType::Static;
        rbs[1].kind = BodyType::Kinematic;
        rbs[0].ang = Vec3::ZERO;
        let before = [rbs[0].ang, rbs[1].ang];
        damp_pair(&mut rbs);
        assert_eq!([rbs[0].ang, rbs[1].ang], before);
    }

    #[test]
    fn damping_scaled_tensors_remain_finite_and_rate_is_capped() {
        for scale in [1e-20, 1.0, 1e20] {
            let mut rbs = [
                body(
                    Quat::from_rotation_x(0.7),
                    Vec3::new(0.2, 0.4, 0.8) * scale,
                    true,
                ),
                body(
                    Quat::from_rotation_y(-0.4),
                    Vec3::new(1.0, 2.0, 4.0) * scale,
                    true,
                ),
            ];
            rbs[0].ang = Vec3::new(0.1, 0.2, -0.3);
            rbs[1].ang = Vec3::new(-0.4, 0.8, 0.2);
            let relative = rbs[0].ang - rbs[1].ang;
            let mut jt = universal();
            jt.damping = 1.0;
            damp_velocities(&mut rbs, &[jt], 1.0);
            assert!(rbs.iter().all(|rb| rb.ang.is_finite()));
            assert!((rbs[0].ang - rbs[1].ang - relative * 0.1).length() < 1e-6);
        }
    }

    #[test]
    fn universal_orthogonality_positive() {
        check_orthogonality(0.01, Quat::IDENTITY);
    }

    #[test]
    fn universal_orthogonality_negative() {
        check_orthogonality(-0.01, Quat::IDENTITY);
    }

    #[test]
    fn universal_orthogonality_positive_rotated() {
        check_orthogonality(
            0.01,
            Quat::from_rotation_z(0.7) * Quat::from_rotation_x(-0.4),
        );
    }

    #[test]
    fn universal_orthogonality_negative_rotated() {
        check_orthogonality(
            -0.01,
            Quat::from_rotation_z(0.7) * Quat::from_rotation_x(-0.4),
        );
    }

    fn check_secondary_limit(sign: f32) {
        for frame in [Quat::IDENTITY, Quat::from_rotation_y(0.8)] {
            for primary_limit in [None, Some((-0.4, 0.4))] {
                let mut jt = universal();
                jt.limits = primary_limit;
                jt.limits2 = Some((-0.2, 0.2));
                let mut rbs = [
                    body(
                        frame * Quat::from_rotation_x(0.6) * Quat::from_rotation_z(sign * 0.23),
                        Vec3::ONE,
                        true,
                    ),
                    body(frame, Vec3::splat(0.25), true),
                ];
                assert!(forbidden_twist(&rbs).abs() < 1e-6);
                solve_positions(&mut rbs, &mut [jt], &[Quat::IDENTITY; 2], H);
                let twist = forbidden_twist(&rbs).abs();
                assert!(twist < 2e-6, "secondary limit introduced forbidden twist: sign={sign}, primary_limit={primary_limit:?}, dot={twist}");
                let secondary =
                    measure_hinge_angle(rbs[1].rot, rbs[0].rot, Quat::IDENTITY, Vec3::Z);
                assert!(
                    (secondary - sign * 0.2).abs() < 1e-5,
                    "secondary limit did not converge: {secondary}"
                );
            }
        }
    }

    #[test]
    fn universal_secondary_upper_limit_preserves_orthogonality() {
        check_secondary_limit(1.0);
    }

    #[test]
    fn universal_secondary_lower_limit_preserves_orthogonality() {
        check_secondary_limit(-1.0);
    }

    #[test]
    fn universal_secondary_limit_remeasures_after_primary_projection() {
        let mut jt = universal();
        jt.limits = Some((-0.4, 0.4));
        jt.limits2 = Some((-0.2, 0.2));
        let mut rbs = [
            body(
                Quat::from_rotation_x(0.6) * Quat::from_rotation_z(0.23),
                Vec3::new(0.5, 1.0, 2.0),
                true,
            ),
            body(Quat::IDENTITY, Vec3::ONE, false),
        ];
        let mut expected = rbs.clone();
        let primary = measure_hinge_angle(
            expected[1].rot,
            expected[0].rot,
            jt.rest_rel,
            jt.axis_parent,
        );
        let old_secondary = measure_hinge_angle(
            expected[1].rot,
            expected[0].rot,
            jt.rest_rel,
            jt.axis2_parent,
        );
        apply_angular_correction(&mut expected, 0, 1, Vec3::X, 0.4 - primary, 0.0, H);
        let secondary = measure_hinge_angle(
            expected[1].rot,
            expected[0].rot,
            jt.rest_rel,
            jt.axis2_parent,
        );
        assert!(
            (secondary - old_secondary).abs() > 1e-4,
            "fixture must exercise remeasurement"
        );
        let axis = (expected[0].rot * jt.axis2_child).normalize();
        apply_angular_correction(&mut expected, 0, 1, axis, 0.2 - secondary, 0.0, H);
        solve_positions(&mut rbs, &mut [jt], &[Quat::IDENTITY; 2], H);
        let error = shortest_rot_vec(rbs[0].rot, expected[0].rot).length();
        assert!(error < 1e-6, "secondary correction must use the updated angle and child axis: rotation error={error}");
    }
}
