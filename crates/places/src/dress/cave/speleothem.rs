//! Speleothems as what they are: structures grown by water, one drip at a
//! time, not cones hung on a ceiling.
//!
//! A dripstone is born where water finds a fissure. What it becomes depends
//! on how the water arrives: a hanging drop lays a ring at its rim and grows
//! a hollow straw (a fistuleuse, 4–8 mm across); when the canal clogs, the
//! film runs down the outside and thickens it into a stalactite whose mature
//! profile is a law, not a style — radius growing as the three-quarter power
//! of the distance from the tip (Short, Baygents & Goldstein), the tip itself
//! no wider than the drop that hangs there, about 2.6 mm in radius. A film
//! that follows an inclined ceiling lays a drapery, folded and banded; a
//! seep too weak for gravity wanders into a helictite. Below, the same drop
//! builds the stalagmite: wider, blunter, often cupped where it lands, and
//! when the two meet they fuse into a column that keeps thickening. Ice
//! keeps the same profile family — a freezing film is still a film — but
//! smoother, bluer, ringed at about a centimetre.
//!
//! Every formation here is grown from its own seed, its own flow and its own
//! age, in world coordinates, rooted into the rock along the ceiling's own
//! normal. Nothing is instanced: two neighbours share a fissure, never a
//! shape.

use crate::noise::{Dice, value3};
use crate::shapes::{Mesh, STRIDE};
use glam::Vec3;
use std::f32::consts::TAU;

/// One place where water comes through the ceiling.
#[derive(Debug, Clone, Copy)]
pub struct Drip {
    /// Where it meets the rock, and which way the rock faces there.
    pub root: Vec3,
    pub normal: Vec3,
    /// The floor under the drop: where its other half grows.
    pub floor: f32,
    /// How far it may hang without barring the way.
    pub room: f32,
    /// How much water, and for how long: 0 to 1 each.
    pub flow: f32,
    pub age: f32,
    pub seed: u32,
}

/// The collision surface locates the fissure, but the visible ceiling can recede
/// behind it. Cast upwards against its actual triangles before growing anything.
/// Index the few drips by square metre so the rock needs only one pass.
pub(super) fn anchor(drips: &mut Vec<Drip>, rock: &[Mesh]) {
    if drips.is_empty() {
        return;
    }
    let mut bins = std::collections::HashMap::<_, Vec<usize>>::new();
    for (i, d) in drips.iter().enumerate() {
        let p = d.root.floor().as_ivec3();
        bins.entry((p.x, p.z)).or_default().push(i);
    }
    let mut ceiling = vec![f32::INFINITY; drips.len()];
    for m in rock {
        for t in m.indices.as_chunks::<3>().0 {
            let [a, b, c] = t.map(|i| m.place(i));
            let (ab, ac) = (b - a, c - a);
            let det = ab.cross(ac).y;
            if det >= -1e-10 {
                continue;
            }
            let lo = a.min(b).min(c).floor().as_ivec3();
            let hi = a.max(b).max(c).floor().as_ivec3();
            for z in lo.z..=hi.z {
                for x in lo.x..=hi.x {
                    let Some(ids) = bins.get(&(x, z)) else {
                        continue;
                    };
                    for &i in ids {
                        let q = drips[i].root - a;
                        let u = q.cross(ac).y / det;
                        let v = ab.cross(q).y / det;
                        if u >= -1e-6 && v >= -1e-6 && u + v <= 1.0 + 1e-6 {
                            let y = a.y + u * ab.y + v * ac.y;
                            if y >= drips[i].root.y - 0.02 {
                                ceiling[i] = ceiling[i].min(y);
                            }
                        }
                    }
                }
            }
        }
    }
    // Keep the fissure order and the original allowance for hanging below it.
    // Embed the first ring by one centimetre. Nothing grows in an opening.
    for (d, y) in drips.iter_mut().zip(ceiling) {
        d.root.y = y + 0.01;
    }
    drips.retain(|d| d.root.y.is_finite());
}

/// What grew, counted by kind: the gate reads these, not impressions.
#[derive(Debug, Default)]
pub struct Grown {
    pub mesh: Mesh,
    pub straws: usize,
    pub stalactites: usize,
    pub draperies: usize,
    pub helictites: usize,
    pub paired: usize,
    pub columns: usize,
}

/// The tint of calcite (or ice) at a point of its growth: bands of age,
/// iron where the water carried it, wet and pale at the living tip.
fn tint(t: f32, band: f32, wet: f32, ice: bool, dice: &mut Dice) -> Vec3 {
    let _ = dice;
    if ice {
        let deep = Vec3::new(0.55, 0.72, 0.88);
        let pale = Vec3::new(0.92, 0.97, 1.0);
        return deep.lerp(pale, (0.35 + 0.45 * band + 0.3 * wet).clamp(0.0, 1.0));
    }
    let cream = Vec3::new(0.76, 0.65, 0.49);
    let amber = Vec3::new(0.5, 0.34, 0.2);
    let grey = Vec3::new(0.4, 0.38, 0.34);
    let mut c = cream.lerp(amber, band.clamp(0.0, 1.0));
    c = c.lerp(grey, (1.0 - t) * 0.35);
    c.lerp(Vec3::new(0.8, 0.74, 0.62), wet * 0.6)
}

/// A loft along a line of rings: (centre, radius, tint). Flutes run down it
/// where the water preferred to go; the section is never quite round, and
/// turns slowly as it grows.
fn loft(m: &mut Mesh, line: &[(Vec3, f32, Vec3)], sides: u32, seed: u32, flutes: f32, ecc: f32) {
    let mark = m.mark();
    let mut a = Dice::new(u64::from(seed) * 131 + 7);
    let (k1, k2) = (a.between(5.0, 11.0).round(), a.between(11.0, 19.0).round());
    let (ph, twist) = (a.between(0.0, TAU), a.sign() * a.between(0.4, 2.2));
    let base = m.count();
    for (i, (c, r, tone)) in line.iter().enumerate() {
        let t = i as f32 / (line.len() - 1).max(1) as f32;
        let next = line[(i + 1).min(line.len() - 1)].0;
        let prev = line[i.saturating_sub(1)].0;
        let axis = (next - prev).normalize_or(Vec3::NEG_Y);
        let u = axis
            .cross(Vec3::Y)
            .normalize_or(Vec3::X)
            .rotate_axis(axis, twist * t);
        let v = axis.cross(u).normalize_or(Vec3::Z);
        for j in 0..=sides {
            let th = j as f32 / sides as f32 * TAU;
            let flute = 1.0
                + flutes * (0.65 * (k1 * th + ph + 1.7 * t).cos() + 0.35 * (k2 * th - ph).cos())
                + 0.24
                    * (value3(
                        [
                            c.x * 14.0 + th.cos() * 2.0,
                            c.y * 14.0,
                            c.z * 14.0 + th.sin() * 2.0,
                        ],
                        seed,
                    ) - 0.5);
            let d = u * (th.cos() * (1.0 + ecc)) + v * (th.sin() * (1.0 - ecc));
            let p = *c + d * (*r * flute);
            // The valleys of the flutes stay wet and dark; the ribs dry pale.
            let shade = 0.86
                + 0.2 * ((flute - 1.0) / flutes.max(0.01)).clamp(-1.0, 1.0) * 0.5
                + 0.1 * (value3((p * 30.0).to_array(), seed ^ 0x51) - 0.5);
            m.vertex(p, d.normalize_or(Vec3::Y), *tone * shade, 0.0);
        }
    }
    for i in 0..line.len() as u32 - 1 {
        for j in 0..sides {
            let (x, y) = (base + i * (sides + 1) + j, base + (i + 1) * (sides + 1) + j);
            m.indices.extend([x, y, x + 1, x + 1, y, y + 1]);
        }
    }
    m.smooth(mark);
}

/// A hanging drop at a tip: the bead the next ring of calcite will be laid
/// around. Radius of a cave drop, a little swollen.
fn bead(m: &mut Mesh, tip: Vec3, r: f32, tone: Vec3) {
    let line: Vec<(Vec3, f32, Vec3)> = (0..=8)
        .map(|k| {
            let t = k as f32 / 8.0;
            let y = tip.y + r * (1.6 - 3.4 * t);
            let rr = r * (1.0 - (2.0 * t - 0.75).powi(2)).max(0.0).sqrt() + 0.0004;
            (Vec3::new(tip.x, y, tip.z), rr, tone)
        })
        .collect();
    loft(m, &line, 12, 99, 0.01, 0.0);
}

/// The profile of a stalactite, root to tip, as a line of rings. The radius
/// follows the three-quarter law from the tip; the root flares into a skirt
/// that is already inside the rock, so the formation is born from the
/// ceiling instead of being posed on it.
fn stalactite_line(d: &Drip, long: f32, ice: bool, a: &mut Dice) -> Vec<(Vec3, f32, Vec3)> {
    let rings = 48;
    let tip_r = if ice { 0.0028 } else { 0.0032 } * a.between(0.8, 1.5);
    // Length over base radius runs 3 to 15 in the wild; flow fattens.
    let base_r = (long / a.between(4.0, 13.0) * (0.55 + 0.9 * d.flow)).clamp(0.02, 0.5);
    let bend = Vec3::new(a.sign(), 0.0, a.sign()) * a.between(0.0, 0.06) * long;
    let pulses: Vec<(f32, f32, f32)> = (0..a.between(1.0, 4.0) as usize)
        .map(|_| (a.draw(), a.between(0.04, 0.16), a.between(0.08, 0.3)))
        .collect();
    let (ring_ph, band_ph) = (a.between(0.0, TAU), a.between(0.0, TAU));
    let band_len = a.between(0.05, 0.09);
    // Crenulations: 5–10 mm in nature, a little larger here so they read;
    // ice rings near a centimetre.
    let cren = if ice { 0.011 } else { 0.02 };
    (0..=rings)
        .map(|k| {
            let t = k as f32 / rings as f32;
            // The axis leaves the rock along its normal and gives in to
            // gravity: a root on a slope still hangs straight.
            let dir = d.normal.lerp(Vec3::NEG_Y, (t * 2.6).min(1.0)).normalize();
            let centre = d.root - d.normal * 0.3
                + dir * (0.3 + long * t)
                + bend * t * t
                + Vec3::new(
                    0.012 * (t * 9.0 + ring_ph).sin(),
                    0.0,
                    0.012 * (t * 7.0 - ring_ph).cos(),
                ) * t;
            let from_tip = (1.0 - t).max(0.0);
            let mut r = tip_r + (base_r - tip_r) * from_tip.powf(0.75);
            // The skirt: calcite that spread over the ceiling before it hung.
            r += base_r * 2.2 * (-t / 0.045).exp();
            for (at, wide, high) in &pulses {
                r *= 1.0 + high * (-((t - at) / wide).powi(2)).exp();
            }
            r += (0.0016 + 0.05 * r) * (TAU * long * t / cren + ring_ph).sin();
            let band = 0.5 + 0.5 * (TAU * long * t / band_len + band_ph).sin();
            let wet = ((t - 0.82) / 0.18).clamp(0.0, 1.0);
            (centre, r.max(0.0012), tint(t, band, wet, ice, a))
        })
        .collect()
}

/// A fistuleuse: a hollow straw, its canal open at the tip, a drop hanging
/// in the mouth of it.
fn straw(m: &mut Mesh, d: &Drip, ice: bool, a: &mut Dice) -> Vec3 {
    let long = (d.room * a.between(0.25, 0.95)).clamp(0.06, 1.4);
    let r = a.between(0.0035, 0.007) * if ice { 1.6 } else { 1.0 };
    let bend = Vec3::new(a.sign(), 0.0, a.sign()) * a.between(0.0, 0.05);
    let line: Vec<(Vec3, f32, Vec3)> = (0..=26)
        .map(|k| {
            let t = k as f32 / 26.0;
            let centre = d.root - d.normal * 0.12
                + d.normal.lerp(Vec3::NEG_Y, (t * 3.0).min(1.0)).normalize() * (0.12 + long * t)
                + bend * t * t;
            let rr = r * (1.0 + 2.6 * (-t / 0.05).exp()) + 0.0006 * (TAU * long * t / 0.012).sin();
            (centre, rr, tint(t, a.draw(), t, ice, a))
        })
        .collect();
    let tip = line[line.len() - 1].0;
    loft(m, &line, 12, d.seed, 0.03, 0.05);
    if !ice {
        // The canal: the tube turns back inside itself at the mouth.
        let inner: Vec<(Vec3, f32, Vec3)> = (0..=4)
            .map(|k| {
                let t = k as f32 / 4.0;
                (
                    tip + Vec3::Y * (0.035 * t),
                    r * (0.72 - 0.4 * t),
                    Vec3::splat(0.32),
                )
            })
            .collect();
        loft(m, &inner, 12, d.seed ^ 7, 0.0, 0.0);
    }
    bead(m, tip, 0.0032, tint(1.0, 0.5, 1.0, ice, a));
    tip
}

/// A drapery: a film that followed the ceiling and hung in a folded sheet,
/// banded like bacon, its free edge scalloped, straws at its low points.
fn drapery(m: &mut Mesh, d: &Drip, ice: bool, a: &mut Dice) -> Vec3 {
    let mark = m.mark();
    let dir = Vec3::new(a.sign(), 0.0, a.sign()).normalize();
    let side = Vec3::Y.cross(dir).normalize_or(Vec3::Z);
    let wide = a.between(0.25, 0.95);
    let drop = (d.room * a.between(0.2, 0.55)).clamp(0.12, 1.0);
    let (nx, ny) = (28usize, 20usize);
    let folds = a.between(3.0, 8.0);
    let band_len = a.between(0.03, 0.06);
    let ph = a.between(0.0, TAU);
    let base = m.count();
    // Two faces and the edge between them: a sheet has a thickness, however
    // thin, or it is a picture of one.
    for face in 0..2 {
        let thick = if face == 0 { 0.004 } else { -0.004 };
        for j in 0..=ny {
            let v = j as f32 / ny as f32;
            for i in 0..=nx {
                let u = i as f32 / nx as f32;
                let along = (u - 0.5) * wide;
                // The root follows the ceiling up at both ends; the hem
                // scallops where the film gathered.
                let root_y = d.root.y + 0.22 * (2.0 * u - 1.0).powi(2);
                let hem = 0.72 + 0.28 * (u * TAU * folds * 0.5 + ph).sin().abs();
                let y = root_y + 0.18 - drop * hem * v.powf(0.92);
                let fold = (0.008 + 0.045 * v) * (u * TAU * folds + ph + 1.3 * v).sin()
                    + 0.02 * v * (u * TAU * folds * 2.7 - ph).sin();
                let p = Vec3::new(d.root.x, y, d.root.z) + dir * along + side * (fold + thick);
                let band = 0.5 + 0.5 * (v * drop / band_len * TAU + ph).sin();
                let tone = tint(v, band, v * 0.7, ice, a);
                m.vertex(p, side, tone, 0.0);
            }
        }
    }
    let at = |face: usize, i: usize, j: usize| {
        base + (face * (ny + 1) * (nx + 1) + j * (nx + 1) + i) as u32
    };
    for j in 0..ny {
        for i in 0..nx {
            m.indices.extend([
                at(0, i, j),
                at(0, i, j + 1),
                at(0, i + 1, j),
                at(0, i + 1, j),
                at(0, i, j + 1),
                at(0, i + 1, j + 1),
            ]);
            m.indices.extend([
                at(1, i, j),
                at(1, i + 1, j),
                at(1, i, j + 1),
                at(1, i + 1, j),
                at(1, i + 1, j + 1),
                at(1, i, j + 1),
            ]);
        }
    }
    for i in 0..nx {
        m.indices.extend([
            at(0, i, ny),
            at(1, i, ny),
            at(0, i + 1, ny),
            at(0, i + 1, ny),
            at(1, i, ny),
            at(1, i + 1, ny),
        ]);
    }
    m.smooth(mark);
    Vec3::new(d.root.x, d.root.y - drop, d.root.z)
}

/// A helictite: too little water for gravity, so it wanders.
fn helictite(m: &mut Mesh, d: &Drip, ice: bool, a: &mut Dice) -> Vec3 {
    let long = a.between(0.08, 0.34);
    let mut dir = d.normal;
    let mut p = d.root - d.normal * 0.05;
    let line: Vec<(Vec3, f32, Vec3)> = (0..=30)
        .map(|k| {
            let t = k as f32 / 30.0;
            let turn = Vec3::new(a.sign(), a.sign() * 0.7, a.sign()).normalize();
            dir = (dir + turn * 0.24).normalize();
            p += dir * (long / 30.0);
            (
                p,
                a.between(0.002, 0.005) * (1.0 - 0.55 * t),
                tint(t, a.draw(), t, ice, a),
            )
        })
        .collect();
    let tip = line[line.len() - 1].0;
    loft(m, &line, 10, d.seed, 0.05, 0.1);
    tip
}

/// What the drop builds below: an apron of flowstone, a mound wider and
/// blunter than what hangs above it, cupped where the drop lands. When
/// `meet` is set it rises to the tip and the two are one column.
#[allow(clippy::too_many_arguments)]
fn mound(
    m: &mut Mesh,
    at: Vec3,
    floor: f32,
    high: f32,
    wide: f32,
    d: &Drip,
    ice: bool,
    a: &mut Dice,
) {
    let rings = 32;
    let flat = a.draw();
    let band_len = a.between(0.04, 0.08);
    let line: Vec<(Vec3, f32, Vec3)> = (0..=rings)
        .map(|k| {
            let t = k as f32 / rings as f32;
            // Apron, shoulder, then the regime the flow chose: candle,
            // cone or flat top.
            let r = wide
                * (1.25 * (-t / 0.08).exp()
                    + (1.0 - t).powf(0.35 + 0.75 * flat) * (0.45 + 0.55 * (1.0 - t))
                    + 0.06);
            let y = floor - 0.12 + (high + 0.12) * t;
            let band = 0.5 + 0.5 * (TAU * high * t / band_len).sin();
            (
                Vec3::new(at.x, y, at.z),
                r.max(0.004),
                tint(1.0 - t, band, t * 0.5, ice, a),
            )
        })
        .collect();
    loft(m, &line, 24, d.seed ^ 0xA5, 0.14, a.between(0.02, 0.16));
    // The splash cup: a rim, and the hollow the drop keeps open.
    let top = floor + high;
    let cup: Vec<(Vec3, f32, Vec3)> = (0..=6)
        .map(|k| {
            let t = k as f32 / 6.0;
            (
                Vec3::new(at.x, top + 0.012 * (1.0 - t) - 0.02 * t * t, at.z),
                (wide * 0.34 * (1.0 - t) + 0.002).max(0.002),
                tint(0.0, 0.4, 1.0, ice, a),
            )
        })
        .collect();
    loft(m, &cup, 18, d.seed ^ 0xB6, 0.04, 0.05);
}

/// Grows every drip: what hangs, and under it what rises.
pub fn grow_all(drips: &[Drip], ice: bool) -> Grown {
    let mut g = Grown::default();
    for d in drips {
        let mut a = Dice::new(u64::from(d.seed) * 2_654_435_761 + 13);
        let gap = d.root.y - d.floor;
        let kind = a.draw();
        // A column is not chosen, it is what happens when both halves are
        // old and the room is low enough for them to have met.
        let column = !ice && gap < 3.4 && d.age > 0.78 && d.flow > 0.35 && kind < 0.5;
        let tip = if column {
            g.columns += 1;
            let waist = a.between(0.35, 0.65);
            let line: Vec<(Vec3, f32, Vec3)> = (0..=64)
                .map(|k| {
                    let t = k as f32 / 64.0;
                    let y = d.floor - 0.15 + (gap + 0.45) * t;
                    let r = (0.09 + 0.34 * d.flow)
                        * (0.55 + 1.5 * (t - waist).powi(2))
                        * (1.0 + 0.05 * (TAU * gap * t / 0.03).sin());
                    let band = 0.5 + 0.5 * (TAU * gap * t / 0.07).sin();
                    (
                        Vec3::new(d.root.x, y, d.root.z),
                        r,
                        tint(t, band, 0.3, ice, &mut a),
                    )
                })
                .collect();
            loft(&mut g.mesh, &line, 26, d.seed, 0.09, a.between(0.03, 0.18));
            Vec3::new(d.root.x, d.floor + gap * waist, d.root.z)
        } else if kind < 0.2 {
            g.straws += 1;
            straw(&mut g.mesh, d, ice, &mut a)
        } else if kind < 0.34 {
            // Draperies need an inclined ceiling for the film to follow.
            g.draperies += 1;
            drapery(&mut g.mesh, d, ice, &mut a)
        } else if kind < 0.39 && !ice {
            g.helictites += 1;
            helictite(&mut g.mesh, d, ice, &mut a)
        } else {
            g.stalactites += 1;
            let long = (d.room * (0.15 + 0.85 * d.age) * a.between(0.5, 1.0)).clamp(0.08, 3.2);
            let line = stalactite_line(d, long, ice, &mut a);
            let tip = line[line.len() - 1].0;
            loft(
                &mut g.mesh,
                &line,
                22,
                d.seed,
                if ice { 0.025 } else { 0.075 },
                a.between(0.02, 0.2),
            );
            bead(&mut g.mesh, tip, 0.0032, tint(1.0, 0.5, 1.0, ice, &mut a));
            tip
        };
        if column {
            continue;
        }
        // The other half of the same water. Slow drips feed the ceiling,
        // fast ones the floor; either way something rises under a living
        // drip, wider than what hangs.
        let fall = tip.y - d.floor;
        if fall > 0.35 && fall < 30.0 && a.draw() < 0.25 + 0.55 * d.flow {
            g.paired += 1;
            let high = (fall * (0.06 + 0.5 * d.age * d.flow) * a.between(0.5, 1.15))
                .clamp(0.03, (fall - 0.18).max(0.03));
            let wide = (0.04 + 0.2 * d.flow * d.age.sqrt()) * a.between(0.7, 1.3);
            mound(
                &mut g.mesh,
                Vec3::new(tip.x, d.floor, tip.z),
                d.floor,
                high,
                wide,
                d,
                ice,
                &mut a,
            );
        }
    }
    let _ = STRIDE;
    g
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drips(n: u32) -> Vec<Drip> {
        (0..n)
            .map(|k| Drip {
                root: Vec3::new(k as f32 * 1.7, 6.0, (k % 5) as f32),
                normal: Vec3::new(0.25, -0.97, 0.1).normalize(),
                floor: 0.0,
                room: 3.0,
                flow: (k % 7) as f32 / 6.0,
                age: (k % 9) as f32 / 8.0,
                seed: 1000 + k * 17,
            })
            .collect()
    }

    #[test]
    fn a_drip_meets_the_first_visible_ceiling_or_is_dropped() {
        let roof = |y: f32| {
            let mut m = Mesh::default();
            for p in [
                Vec3::new(-1., y, -1.),
                Vec3::new(2., y + 0.3, -1.),
                Vec3::new(-1., y, 2.),
            ] {
                m.vertex(p, Vec3::NEG_Y, Vec3::ONE, 0.);
            }
            m.indices.extend([0, 1, 2]);
            m
        };
        let mut d = drips(3);
        d[2].root = Vec3::new(-0.5, 6., -0.5);
        let mut floor = roof(6.0);
        floor.indices.reverse();
        anchor(&mut d, &[roof(7.0), floor, roof(6.2), roof(3.0)]);
        assert_eq!(d.len(), 2);
        assert_eq!([d[0].seed, d[1].seed], [1000, 1034]);
        assert!((d[0].root.y - 6.31).abs() < 1e-5);
        assert!((d[1].root.y - 6.26).abs() < 1e-5);
    }

    /// Every kind grows, each from its own seed, and what rises stands under
    /// what hangs: no two formations are the same mesh twice.
    #[test]
    fn speleothems_grow_singular_and_paired() {
        let g = grow_all(&drips(160), false);
        assert!(
            g.straws > 5 && g.stalactites > 20 && g.draperies > 3 && g.helictites > 1,
            "{:?}",
            (g.straws, g.stalactites, g.draperies, g.helictites)
        );
        assert!(g.paired > 20, "paired {}", g.paired);
        assert!(g.mesh.triangles() > 100_000);
        assert!(g.mesh.vertices.iter().all(|x| x.is_finite()));
        // Singular: the same drip with another seed is another shape, in
        // place and in tint, not the same cone turned.
        let one = grow_all(&drips(1), false);
        let mut other = drips(1);
        other[0].seed += 1;
        let two = grow_all(&other, false);
        assert_ne!(one.mesh.vertices, two.mesh.vertices);
        // Ice keeps the family and changes the matter.
        let ice = grow_all(&drips(40), true);
        assert!(ice.stalactites > 5 && ice.mesh.triangles() > 10_000);
    }
}
