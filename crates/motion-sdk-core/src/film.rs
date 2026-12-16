//! Film playback state: which shot plays (or which one a dissolve pass
//! renders), its time remap, and the shot-owned nodes it hides.

use motion_sdk_spec::{shot_at, Shot, TimeRemap};

use crate::graph::{NodeIndex, SceneGraph};

/// The shot being evaluated: index, record (timeline) time, and the
/// remapped time into the shot that drives its camera.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Active {
    pub shot: usize,
    pub record: f64,
    pub camera: f64,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct Film {
    starts: Vec<f64>,
    durations: Vec<f64>,
    remaps: Vec<Option<TimeRemap>>,
    /// Per shot: shot-owned nodes it does not own (hidden while it plays).
    hidden: Vec<Vec<NodeIndex>>,
    /// Set by the host to evaluate a given shot (each side of a dissolve).
    pub forced: Option<usize>,
    pub active: Option<Active>,
}

impl Film {
    pub fn compile(shots: &[Shot], graph: &SceneGraph) -> Self {
        let starts = motion_sdk_spec::film::shot_starts(shots);
        let owned: Vec<(NodeIndex, Vec<usize>)> = {
            let mut by: std::collections::BTreeMap<NodeIndex, Vec<usize>> = Default::default();
            for (k, s) in shots.iter().enumerate() {
                for id in &s.nodes {
                    if let Some(i) = graph.index_of(id) {
                        by.entry(i).or_default().push(k);
                    }
                }
            }
            by.into_iter().collect()
        };
        let hidden = (0..shots.len())
            .map(|k| {
                owned
                    .iter()
                    .filter(|(_, ks)| !ks.contains(&k))
                    .map(|(i, _)| *i)
                    .collect()
            })
            .collect();
        Self {
            starts,
            durations: shots.iter().map(|s| s.duration.max(0.0)).collect(),
            remaps: shots.iter().map(|s| s.remap.clone()).collect(),
            hidden,
            forced: None,
            active: None,
        }
    }

    /// Pick the shot for timeline time `lt` and return the action time to
    /// evaluate the scene at.
    pub fn enter(&mut self, shots: &[Shot], lt: f64) -> f64 {
        let shot = match self.forced.filter(|k| *k < shots.len()) {
            Some(k) => Some(k),
            None => shot_at(shots, lt).map(|(k, _)| k),
        };
        let Some(k) = shot else {
            self.active = None;
            return lt;
        };
        let (start, d) = (self.starts[k], self.durations[k]);
        let u = lt - start;
        let local = self.remaps[k].as_ref().map_or(u, |r| r.source(u, d));
        self.active = Some(Active {
            shot: k,
            record: lt,
            camera: local.clamp(0.0, d),
        });
        start + local
    }

    /// Hide the nodes the active shot does not own.
    pub fn hide(&self, visible: &mut [bool]) {
        let Some(a) = self.active else { return };
        for &i in self.hidden.get(a.shot).into_iter().flatten() {
            if let Some(v) = visible.get_mut(i as usize) {
                *v = false;
            }
        }
    }
}
