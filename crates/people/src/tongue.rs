//! A tongue that speaks. The expressions that come with the model move lips, jaw, lids and brows, and the tongue only follows the jaw. Here it gets its own: its tip that
//! rises to the ridge behind the upper teeth (t, d, n, l), its blade that nears the palate (i, s, ch), its back that meets the soft palate (k, g, r), what comes out between
//! the teeth, and the hollow of an open vowel. It is one muscle of a given volume: where it rises it narrows, where it spreads it sinks.

use crate::genes::lisse;
use crate::model::{Model, Part, Shape};
use crate::mouth::{self, Matter};
use glam::Vec3;

/// What a tongue does of its own, by the names an animation gives them.
pub const NAMES: [&str; 5] = [
    "tongueTipUp",
    "tongueBlade",
    "tongueBack",
    "tongueOut",
    "tongueFlat",
];

/// The tongue of the neutral head: from its root to its tip (metres).
const ROOT: f32 = 0.036;
const TIP: f32 = 0.0975;

/// How far the jaw takes the tip of the tongue down when it is wide open (metres): what the tip has to make up for to touch.
const JAW: f32 = 0.0290;
/// How far its tip, its blade and its back rise, each at its most, with the mouth shut.
const RISES: [f32; 3] = [0.0135, 0.0150, 0.0165];

/// Where this expression takes a point of the tongue.
fn moved(name: &str, p: Vec3) -> Vec3 {
    let t = ((p.z - ROOT) / (TIP - ROOT)).clamp(0.0, 1.0);
    let side = p.x / 0.019;
    // (Its sides are held by the teeth more than its middle; what is under it follows less than its top.)
    let middle = 1.0 - 0.35 * (side * side).min(1.0);
    let above = 0.55 + 0.45 * lisse(-0.0445, -0.034, p.y);
    let hump = |at: f32, wide: f32| (-((t - at) / wide).powi(2)).exp() * lisse(0.0, 0.14, t);
    match name {
        // (A tip that rises thins, points, and draws back a little: it curls.)
        "tongueTipUp" => {
            let k = lisse(0.48, 1.0, t);
            let k = k * (0.55 + 0.45 * k);
            Vec3::new(
                -0.24 * p.x * k,
                RISES[0] * k * (0.72 + 0.28 * above),
                -0.0035 * k * k,
            )
        }
        "tongueBlade" => {
            let k = hump(0.74, 0.27);
            Vec3::new(
                0.10 * p.x * k,
                RISES[1] * k * (1.0 - 0.10 * (side * side).min(1.0)) * above,
                0.0030 * lisse(0.4, 1.0, t),
            )
        }
        "tongueBack" => {
            let k = hump(0.36, 0.24);
            Vec3::new(
                -0.06 * p.x * k,
                RISES[2] * k * middle * above - 0.0012 * lisse(0.7, 1.0, t),
                -0.0075 * lisse(0.12, 0.8, t),
            )
        }
        "tongueOut" => {
            let k = lisse(0.12, 1.0, t);
            Vec3::new(
                -0.10 * p.x * k,
                0.0052 * k * (1.0 - 0.15 * k) + 0.0012 * k,
                0.0200 * k * (0.4 + 0.6 * k),
            )
        }
        _ => {
            let k = hump(0.66, 0.34);
            Vec3::new(
                0.07 * p.x * k,
                -0.0036 * k * above * (1.0 - 1.3 * (side * side).min(1.0)),
                -0.0022 * lisse(0.5, 1.0, t),
            )
        }
    }
}

/// How much more of it a tongue needs to touch what it touches when the jaw is that open (0 to 1).
pub fn reach(name: &str, jaw: f32) -> f32 {
    match name {
        "tongueTipUp" => 1.0 + jaw * JAW / RISES[0],
        "tongueBlade" => 1.0 + 0.55 * jaw * 0.0215 / RISES[1],
        "tongueBack" => 1.0 + 0.5 * jaw * 0.0095 / RISES[2],
        _ => 1.0,
    }
}

/// The points of the tongue on the model.
pub fn points(m: &Model) -> Vec<u32> {
    let mut v: Vec<u32> = m
        .quads
        .iter()
        .filter(|q| q.part == Part::Gums)
        .flat_map(|q| {
            (0..4)
                .filter(|k| mouth::matter(q.part, m.uv[q.uv[*k] as usize]) == Matter::Tongue)
                .map(|k| q.at[k])
        })
        .collect();
    v.sort_unstable();
    v.dedup();
    v
}

/// The expressions of the tongue, as the others: some points moved, each by so much.
pub fn shapes(m: &Model) -> Vec<(String, Shape)> {
    let who = points(m);
    NAMES
        .iter()
        .map(|name| {
            let (at, by) = who
                .iter()
                .map(|i| (*i, moved(name, m.neutral[*i as usize])))
                .filter(|(_, d)| d.length_squared() > 1e-12)
                .unzip();
            ((*name).to_owned(), Shape { at, by })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Its top, and the ridge behind the upper teeth, that its tip reaches.
    const TOP: f32 = -0.0307;
    const RIDGE: f32 = -0.0218;

    #[test]
    fn its_tip_touches_the_ridge_and_never_goes_through() {
        let m = Model::shipped();
        let who = points(m);
        assert!(who.len() > 300, "{} points", who.len());
        let jaw = &m.expressions[m.expression("jawOpen").unwrap()].1;
        let down = |i: u32| {
            jaw.at
                .iter()
                .position(|a| *a == i)
                .map_or(Vec3::ZERO, |k| jaw.by[k])
        };
        for open in [0.0, 0.13, 0.3] {
            let k = reach("tongueTipUp", open);
            // The highest point of its tip, behind the upper teeth.
            let top = who
                .iter()
                .map(|i| {
                    m.neutral[*i as usize]
                        + moved("tongueTipUp", m.neutral[*i as usize]) * k
                        + down(*i) * open
                })
                .filter(|p| p.z > 0.085 - 0.022 * open)
                .map(|p| p.y)
                .fold(f32::MIN, f32::max);
            assert!(
                (top - RIDGE).abs() < 0.004,
                "jaw {open}: the tip is at {top}, the ridge at {RIDGE}"
            );
        }
        assert!(
            m.expression("tongueBack").is_some()
                && who.iter().all(|i| m.neutral[*i as usize].y < TOP + 0.016)
        );
    }
}
