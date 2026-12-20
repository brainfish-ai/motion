//! Run a loop sequentially or on the rayon pool. Results are always in
//! index order, so parallel and sequential runs produce identical meshes.
//! wasm32 builds have no thread pool and always run sequentially.
//!
//! `grain` is the fewest items worth a task: a loop shorter than two grains
//! runs inline, since handing it to the pool costs more than it saves.

#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;

pub(crate) fn map<R: Send>(
    par: bool,
    n: usize,
    grain: usize,
    f: impl Fn(usize) -> R + Sync + Send,
) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    if par && n >= 2 * grain {
        return (0..n).into_par_iter().with_min_len(grain).map(f).collect();
    }
    let _ = (par, grain);
    (0..n).map(f).collect()
}

/// `map` with per-worker state from `init` (one for a sequential run).
pub(crate) fn map_init<S, R: Send>(
    par: bool,
    n: usize,
    grain: usize,
    init: impl Fn() -> S + Sync + Send,
    f: impl Fn(&mut S, usize) -> R + Sync + Send,
) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    if par && n >= 2 * grain {
        return (0..n)
            .into_par_iter()
            .with_min_len(grain)
            .map_init(init, f)
            .collect();
    }
    let _ = (par, grain);
    let mut s = init();
    (0..n).map(|i| f(&mut s, i)).collect()
}

/// Concatenate the per-index outputs of `f`.
pub(crate) fn flat_map<R: Send>(
    par: bool,
    n: usize,
    grain: usize,
    f: impl Fn(usize, &mut Vec<R>) + Sync + Send,
) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    if par && n >= 2 * grain {
        let chunks: Vec<Vec<R>> = (0..n.div_ceil(grain))
            .into_par_iter()
            .map(|c| {
                let mut out = Vec::new();
                for i in c * grain..((c + 1) * grain).min(n) {
                    f(i, &mut out);
                }
                out
            })
            .collect();
        return chunks.into_iter().flatten().collect();
    }
    let _ = (par, grain);
    let mut out = Vec::new();
    for i in 0..n {
        f(i, &mut out);
    }
    out
}

pub(crate) fn sort<T: Ord + Send>(par: bool, v: &mut [T]) {
    #[cfg(not(target_arch = "wasm32"))]
    if par && v.len() >= 8192 {
        v.par_sort_unstable();
        return;
    }
    let _ = par;
    v.sort_unstable();
}

/// Run `a` and `b`, which hold `n` items of work between them.
pub(crate) fn join<A: Send, B: Send>(
    par: bool,
    n: usize,
    grain: usize,
    a: impl FnOnce() -> A + Send,
    b: impl FnOnce() -> B + Send,
) -> (A, B) {
    #[cfg(not(target_arch = "wasm32"))]
    if par && n >= 2 * grain {
        return rayon::join(a, b);
    }
    let _ = (par, n, grain);
    (a(), b())
}

/// Worker threads available to parallel runs.
pub fn threads() -> usize {
    #[cfg(not(target_arch = "wasm32"))]
    {
        rayon::current_num_threads()
    }
    #[cfg(target_arch = "wasm32")]
    {
        1
    }
}
