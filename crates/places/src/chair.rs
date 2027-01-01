//! Parametric molded/bentwood chair: dimensions chosen jointly by the common
//! solver. The mesh follows cubic curves and closed lofts in the actual native
//! mesh-edit engine. The seat, curved rails, tapered legs and molded back are
//! editable distinct parts. Ergonomic ranges, support-region and ideal pin fit
//! are design constraints, not a seating standard or material-strength proof.

use crate::design_choice::{
    ChoiceModel, Refusal,
    bouture::{Bouture, Solution},
};
use crate::shapes::{MaterialChart, Mesh};
use glam::Vec3;
use serde_json::{Value, json};
use std::f64::consts::TAU;
use this_3d_generation::Budget;
use this_3d_generation::{
    CheckedChoice, StageRefusal,
    native::{Topology, admit_metric_mesh},
};
use this_3d_mesh_edit::{
    Limits,
    mechanical_fit::{ParallelPinFit, measure_parallel_pin},
    poly::{
        Maillage,
        metric_uv::{self, FaceChart, Quality},
        primitives::{balayage, cercle, coudre},
    },
};

const W: usize = 0;
const D: usize = 1;
const H: usize = 2;
const B: usize = 3;
const R: usize = 4;
const S: usize = 5;
const L: usize = 6;
const T: usize = 7;
const C: usize = 8;
const J: usize = 9;
const BUDGET: Budget = Budget {
    conflicts: 60_000,
    decisions: 100_000,
    propagations: 10_000_000,
    steps: 20_000_000,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Brief {
    pub footprint_mm: [i32; 2],
    pub height_mm: i32,
    pub seat_width_at_least_mm: i32,
    pub seat_depth_at_least_mm: i32,
    pub seat_height_mm: [i32; 2],
    /// Required half-extents of the nominal support region under static vertical load.
    pub support_mm: [i32; 2],
    pub seed: u64,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Design {
    witness: CheckedChoice<Brief>,
}

impl Design {
    pub fn solve(brief: Brief) -> Result<Self, Refusal> {
        Self::solve_with(brief, BUDGET)
    }
    pub fn solve_with(b: Brief, budget: Budget) -> Result<Self, Refusal> {
        let (m, preferred) = Self::model(b)?;
        let witness = m.resolve_for(b, &preferred, b.seed, budget)?;
        Self::checked(witness)
    }

    /// Build the original ten-axis model without choosing dimensions yet.
    /// The first three ports are seat width, depth and height in millimetres.
    pub fn bouture(b: Brief) -> Result<Bouture<Brief>, Refusal> {
        let (m, preferred) = Self::model(b)?;
        Bouture::leaf(std::sync::Arc::new(b), m, preferred.to_vec())
    }

    /// Join two complete chairs at a common seat height. Callers can add
    /// further constraints or compose this pair before spending a solve budget.
    pub fn pair(
        (a, first): (&str, Brief),
        (b, second): (&str, Brief),
    ) -> Result<Bouture<Brief>, Refusal> {
        let left = Self::bouture(first)?;
        let other = (first != second)
            .then(|| Self::bouture(second))
            .transpose()?;
        let mut pair = Bouture::compose(&[(a, &left), (b, other.as_ref().unwrap_or(&left))])?;
        pair.require(&[(a, H), (b, H)], |v| v[0] == v[1])?;
        Ok(pair)
    }

    pub fn seat_height_mm(&self) -> i32 {
        self.witness.resolved().values[H]
    }

    /// Reuse a joint decision without running a new independent solver.
    /// Reject substitute models, even when the ten numbers look plausible.
    pub fn from_solution(solution: &Solution<'_, Brief>, path: &str) -> Result<Self, Refusal> {
        let witness = solution.project(path)?;
        let b = *witness.brief();
        let (m, _) = Self::model(b)?;
        witness.verify_for(&b, &m)?;
        Self::checked(witness)
    }

    fn checked(witness: CheckedChoice<Brief>) -> Result<Self, Refusal> {
        let b = *witness.brief();
        let out = Self { witness };
        out.check(b).map_err(|_| Refusal::Unverified)?;
        Ok(out)
    }

    fn model(b: Brief) -> Result<(ChoiceModel, [i32; 10]), Refusal> {
        if b.footprint_mm.iter().any(|&x| !(250..=1000).contains(&x))
            || !(500..=1500).contains(&b.height_mm)
            || b.seat_height_mm[0] > b.seat_height_mm[1]
            || b.support_mm.iter().any(|&x| x <= 0)
            || b.seat_width_at_least_mm <= 0
            || b.seat_depth_at_least_mm <= 0
        {
            return Err(Refusal::Invalid);
        }
        let mut m = ChoiceModel::new(vec![
            vec![380, 400, 420, 440, 460, 480, 500, 520],
            vec![340, 360, 380, 400, 420, 440, 460, 480],
            vec![420, 440, 460, 480],
            vec![340, 380, 420, 440],
            vec![24, 36, 48, 60],
            vec![8, 14, 20, 26],
            vec![14, 17, 20, 23],
            vec![30, 36, 42],
            vec![8, 12, 16, 20],
            vec![6, 8, 10, 12],
        ])?;
        m.require(&[W], |v| v[0] >= b.seat_width_at_least_mm)?;
        m.require(&[D], |v| v[0] >= b.seat_depth_at_least_mm)?;
        m.require(&[H], |v| {
            (b.seat_height_mm[0]..=b.seat_height_mm[1]).contains(&v[0])
        })?;
        // Width and depth clearance are conservative over the entire curved
        // geometry, accounting for splay, rake and swept beam radius.
        m.require(&[W, S, L], |v| {
            v[0] + 2 * v[1] + 2 * v[2] <= b.footprint_mm[0]
        })?;
        m.require(&[D, R, S, L], |v| {
            v[0] + v[1] + 2 * v[2] + 2 * v[3] <= b.footprint_mm[1]
        })?;
        m.require(&[H, B, L], |v| v[0] + v[1] + v[2] <= b.height_mm)?;
        m.require(&[R, B], |v| 12 * v[0] >= v[1] && 5 * v[0] <= v[1])?;
        m.require(&[W, D], |v| {
            100 * v[1] >= 75 * v[0] && 100 * v[1] <= 110 * v[0]
        })?;
        // Four feet; centreline at 0.34 width and 0.32 depth, plus splay.
        m.require(&[W, S, L], |v| {
            34 * v[0] + 100 * (v[1] - v[2]) >= 100 * b.support_mm[0]
        })?;
        m.require(&[D, S, L], |v| {
            32 * v[0] + 100 * (v[1] - v[2]) >= 100 * b.support_mm[1]
        })?;
        // The rim transitions above a flat underside, with material left
        // beneath the dish. Joinery dimensions have a finite ideal pin fit.
        m.require(&[T, C], |v| v[0] - v[1] >= 18)?;
        m.require(&[L, J], |v| v[0] - v[1] >= 5)?;
        m.require(&[T, J], |v| v[0] >= 2 * v[1] + 12)?;
        // Preferred dimensions are wishes, not predetermined assignments.
        let preferred = [
            (b.footprint_mm[0] - 42).min(500),
            (b.footprint_mm[1] - 80).min(440),
            b.seat_height_mm[0].midpoint(b.seat_height_mm[1]),
            380,
            36,
            14,
            17,
            36,
            12,
            8,
        ];
        Ok((m, preferred))
    }
    fn mm(&self, i: usize) -> f64 {
        f64::from(self.witness.resolved().values[i]) * 0.001
    }
    /// Independently evaluate the public relations and ideal rigid pin margins.
    pub fn check(&self, b: Brief) -> Result<(), String> {
        self.witness
            .verify_context(&b)
            .map_err(|_| "dimension witness belongs to a different source brief")?;
        let v = &self.witness.resolved().values;
        if v.len() != 10 {
            return Err("invalid dimension witness".into());
        }
        let (w, d, h, back, rake, splay, leg, thick, dish, pin) =
            (v[W], v[D], v[H], v[B], v[R], v[S], v[L], v[T], v[C], v[J]);
        if w < b.seat_width_at_least_mm
            || d < b.seat_depth_at_least_mm
            || !(b.seat_height_mm[0]..=b.seat_height_mm[1]).contains(&h)
            || w + 2 * splay + 2 * leg > b.footprint_mm[0]
            || d + rake + 2 * splay + 2 * leg > b.footprint_mm[1]
            || h + back + leg > b.height_mm
            || 12 * rake < back
            || 5 * rake > back
            || 100 * d < 75 * w
            || 100 * d > 110 * w
            || 34 * w + 100 * (splay - leg) < 100 * b.support_mm[0]
            || 32 * d + 100 * (splay - leg) < 100 * b.support_mm[1]
            || thick - dish < 18
            || leg - pin < 5
            || thick < 2 * pin + 12
        {
            return Err("dimension relations refused".into());
        }
        // Equivalent axial/radial hardware fit constraint, an ideal bore
        // envelope only. Holes, joints and load-bearing material are not simulated.
        let fit = measure_parallel_pin(ParallelPinFit {
            bore_radius_m: self.mm(J) + 0.0006,
            depth_m: self.mm(T) - 0.006,
            pin_radius_m: self.mm(J),
            pin_length_m: 2.0 * self.mm(J),
            offset_xz_m: [0.0001, 0.0],
            lower_cap_y_m: 0.002,
        })
        .map_err(|e| format!("{e:?}"))?;
        if !fit.meets(0.00049, 0.00199).map_err(|e| format!("{e:?}"))? {
            return Err("nominal pin fit refused".into());
        }
        Ok(())
    }
    pub fn receipt(&self) -> Value {
        let v = &self.witness.resolved().values;
        let m = self.witness.resolved().metrics;
        json!({"engine":"this-inert-generator::cdcl_open","variables":self.witness.resolved().variables,"clauses":self.witness.resolved().clauses,
            "metrics":{"conflicts":m.conflicts,"decisions":m.decisions,"propagations":m.propagations,"steps":m.steps},
            "dimensions_mm":{"seat_width":v[W],"seat_depth":v[D],"seat_height":v[H],"back_rise":v[B],"back_rake":v[R],"leg_splay":v[S],"leg_radius":v[L],"seat_thickness":v[T],"seat_dish":v[C],"nominal_pin_radius":v[J]},
            "scope":"geometric dimensions and nominal support/ideal pin envelopes; no certified strength or physical joinery"})
    }
}

#[derive(Debug, Clone)]
pub struct Part {
    pub name: String,
    pub slot: &'static str,
    pub mesh: Mesh,
    pub chart_quality: Quality,
}
pub(crate) fn native(
    name: &str,
    slot: &'static str,
    p: Maillage,
    charts: Vec<FaceChart>,
    chart_quality: Quality,
) -> Result<Part, String> {
    let prepared = admit_metric_mesh(
        &p,
        &charts,
        chart_quality,
        Topology::ClosedPositiveVolume,
        Limits::default(),
    )
    .map_err(|e| format!("{name}: {e}"))?;
    let (tri, tags, _receipt) = prepared.into_components();
    let tags = tags.ok_or("native metric chart tags missing")?;
    let normals = p.normales_des_sommets(None);
    let mut mesh = Mesh::default();
    for (&q, &normal) in p.positions.iter().zip(&normals) {
        mesh.vertex(
            Vec3::from_array(q.map(|x| x as f32)),
            Vec3::from_array(normal.map(|x| x as f32)),
            Vec3::ONE,
            0.0,
        );
    }
    let mut material_chart = Vec::new();
    for (face, chart) in tri.faces.into_iter().zip(tags) {
        let uv = face.uv.ok_or("native chart was lost in triangulation")?;
        material_chart.push(MaterialChart {
            uv_m: uv.map(|x| x.map(|v| v as f32)),
            grain: chart.grain,
            wrap_m: chart.wrap_m.map(|v| v as f32),
        });
        mesh.indices.extend(face.vertices);
    }
    mesh.material_chart = Some(material_chart);
    Ok(Part {
        name: name.into(),
        slot,
        mesh,
        chart_quality,
    })
}
pub(crate) fn sweep(name: &str, r: f64, path: &[[f64; 3]], scale: &[f64]) -> Result<Part, String> {
    let mut p =
        balayage(&cercle(r, 24), path, scale, 0.0, false, true).map_err(|e| e.to_string())?;
    let (charts, quality) = metric_uv::sweep(&mut p, 24).map_err(|e| format!("{name}: {e}"))?;
    native(name, "frame", p, charts, quality)
}
fn ease(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}
fn signed_power(x: f64, p: f64) -> f64 {
    x.signum() * x.abs().powf(p)
}

/// A curved solid chair from a checked dimension model. All closed parts use
/// native authoring, no manually supplied mesh indices. Distinct mesh identities
/// persist across design changes. The measured allocation remains the owner.
pub fn parts(design: &Design, b: Brief) -> Result<Vec<Part>, String> {
    design.check(b)?;
    let admitted = design
        .witness
        .realize(
            &b,
            |_| build_parts(design).into(),
            |brief, _, parts| verify_parts(parts, *brief),
        )
        .map_err(|e| match e {
            StageRefusal::Choice(_) => {
                "dimension witness belongs to a different source brief".into()
            }
            StageRefusal::Unknown => "native geometry unknown".into(),
            StageRefusal::Construction(e) | StageRefusal::Measurement(e) => e,
        })?;
    Ok(admitted.into_parts().0)
}

/// The exact prior native continuous realization, held behind checked admission.
fn build_parts(design: &Design) -> Result<Vec<Part>, String> {
    let (w, d, h, back, rake, splay, r, thick, dish) = (
        design.mm(W),
        design.mm(D),
        design.mm(H),
        design.mm(B),
        design.mm(R),
        design.mm(S),
        design.mm(L),
        design.mm(T),
        design.mm(C),
    );
    let seat_z = -rake * 0.5;
    let base = h - thick;
    let mut out = Vec::new();
    // Molded seat: flat bearing underside, rounded full rim, concave dish
    // with an ergonomic waterfall at front. The narrowing toward the rear
    // is a section property, not assembled blocks. All section dimensions
    // come from the witnessed dimensions.
    let mut rings = Vec::new();
    for (f, y) in [
        (0.92, base),
        (0.985, base + thick * 0.16),
        (1.0, base + thick * 0.42),
        (0.985, h - thick * 0.12),
        (0.92, h),
        (0.68, h - dish * 0.4),
        (0.38, h - dish * 0.8),
        (0.10, h - dish),
    ] {
        rings.push(
            (0..64)
                .map(|k| {
                    let t = TAU * k as f64 / 64.0;
                    let z = signed_power(t.sin(), 0.55);
                    let x = signed_power(t.cos(), 0.55) * (1.0 - 0.09 * z);
                    let waterfall = if f < 0.92 {
                        0.0
                    } else {
                        (z.min(0.0).abs()).powi(4) * 0.004 * (1.0 - (h - y) / thick).clamp(0.0, 1.0)
                    };
                    [w * 0.46 * f * x, y - waterfall, seat_z + d * 0.49 * f * z]
                })
                .collect::<Vec<_>>(),
        );
    }
    let mut seat = coudre(&rings, false, true);
    let (charts, quality) = metric_uv::panel(&mut seat, 64, [1.0, 0.0, 0.0], [0.0, 1.0, 0.0])
        .map_err(|e| format!("seat: {e}"))?;
    out.push(native("seat-shell", "seat", seat, charts, quality)?);
    // Two separately turned front legs, with horizontal bearing caps.
    // The rear legs are not separately glued to the back: one continuous
    // native sweep below forms the full bentwood rear frame from foot to foot.
    for (side, sx) in [("left", -1.0), ("right", 1.0)] {
        for (end, sz) in [("front", -1.0)] {
            let path: Vec<_> = (0..=24)
                .map(|i| {
                    let t = i as f64 / 24.0;
                    let u = if i <= 1 {
                        0.0
                    } else if i >= 23 {
                        1.0
                    } else {
                        ease((i - 1) as f64 / 22.0)
                    };
                    [
                        sx * (w * (0.34 - 0.04 * u)
                            + splay * (1.0 - u)
                            + 0.003 * (TAU * t).sin().powi(2)),
                        t * base,
                        seat_z + sz * (d * (0.32 - 0.04 * u) + splay * (1.0 - u)),
                    ]
                })
                .collect();
            // The profile is vertical at both caps; keep horizontal endpoint
            // centres for the very first/last segment as well.
            let mut path = path;
            path[1][0] = path[0][0];
            path[1][2] = path[0][2];
            path[23][0] = path[24][0];
            path[23][2] = path[24][2];
            let scales: Vec<_> = (0..=24)
                .map(|i| {
                    let t = i as f64 / 24.0;
                    0.62 + 0.38 * ease(t) + 0.12 * (TAU * t).sin().powi(2)
                })
                .collect();
            let leg = sweep(&format!("leg-{end}-{side}"), r, &path, &scales)?;
            // The real upper cap must be seated within the convex native
            // underside polygon, not merely its axis-aligned envelope.
            let bearing = &rings[0];
            let mut caps = 0;
            for k in 0..leg.mesh.count() {
                let p = leg.mesh.place(k);
                if (f64::from(p.y) - base).abs() < 2e-6 {
                    caps += 1;
                    let mut pos = false;
                    let mut neg = false;
                    for i in 0..bearing.len() {
                        let a = bearing[i];
                        let b = bearing[(i + 1) % bearing.len()];
                        let cross = (b[0] - a[0]) * (f64::from(p.z) - a[2])
                            - (b[2] - a[2]) * (f64::from(p.x) - a[0]);
                        pos |= cross > 1e-10;
                        neg |= cross < -1e-10;
                    }
                    if pos && neg {
                        return Err("front leg bearing cap outside molded seat".into());
                    }
                }
            }
            if caps != 24 {
                return Err("front leg bearing cap not horizontal".into());
            }
            out.push(leg);
        }
    }
    // Bowed side/front/rear stretchers, not cuboids. Actual joints need
    // separately qualified cuts/fasteners; these overlap at their nominal
    // frame mating zones and are not claimed as manufacturing joinery.
    for (side, sx) in [("left", -1.0), ("right", 1.0)] {
        let path: Vec<_> = (0..=16)
            .map(|i| {
                let t = i as f64 / 16.0;
                [
                    sx * (w * (0.30 + 0.06 * t) + 0.004 * (TAU * t * 0.5).sin()),
                    base - 0.035 - 0.014 * (TAU * t * 0.5).sin(),
                    seat_z + (-0.28 + 0.64 * t) * d,
                ]
            })
            .collect();
        out.push(sweep(
            &format!("rail-{side}"),
            r * 0.69,
            &path,
            &vec![1.0; path.len()],
        )?);
    }
    for (end, sz) in [("front", -1.0), ("rear", 1.0)] {
        let path: Vec<_> = (0..=16)
            .map(|i| {
                let t = i as f64 / 16.0;
                [
                    (2.0 * t - 1.0) * w * if sz > 0.0 { 0.36 } else { 0.30 },
                    base - r * 0.69,
                    seat_z
                        + sz * (d * if sz > 0.0 { 0.36 } else { 0.28 }
                            - 0.06 * d * (TAU * t * 0.5).sin()),
                ]
            })
            .collect();
        out.push(sweep(
            &format!("rail-{end}"),
            r * 0.69,
            &path,
            &vec![1.0; path.len()],
        )?);
    }
    // A single continuous bentwood rear frame rises from one rear foot,
    // through the seat mounting level, arcs over the back and descends into
    // the opposite rear foot. No rear-leg/backrest seams. The horizontal
    // bottom caps and smoothly changing section are part of the actual mesh.
    let mut path = Vec::new();
    let mut scales = Vec::new();
    let foot = |side: f64, t: f64| {
        let p = ease(t);
        [
            side * ((w * 0.34 + splay) * (1.0 - p) + w * 0.36 * p),
            h * t,
            seat_z + (d * 0.32 + splay) * (1.0 - p) + d * 0.36 * p,
        ]
    };
    for i in 0..=32 {
        let t = i as f64 / 32.0;
        path.push(foot(-1.0, t));
        scales.push(0.62 + 0.21 * ease(t) + 0.10 * (TAU * t).sin().powi(2));
    }
    path[1][0] = path[0][0];
    path[1][2] = path[0][2];
    let last = path.len() - 1;
    path[last - 1][0] = path[last][0];
    path[last - 1][2] = path[last][2];
    for i in 1..=64 {
        let t = std::f64::consts::PI * i as f64 / 64.0;
        let y = t.sin();
        path.push([
            -w * 0.36 * t.cos(),
            h + back * y,
            seat_z + d * 0.36 + rake * ease(y),
        ]);
        scales.push(0.83 + 0.10 * y * y);
    }
    for i in (0..32).rev() {
        let t = i as f64 / 32.0;
        path.push(foot(1.0, t));
        scales.push(0.62 + 0.21 * ease(t) + 0.10 * (TAU * t).sin().powi(2));
    }
    let join = 32 + 64;
    path[join + 1][0] = path[join][0];
    path[join + 1][2] = path[join][2];
    let last = path.len() - 1;
    path[last - 1][0] = path[last][0];
    path[last - 1][2] = path[last][2];
    out.push(sweep("continuous-rear-bentwood-frame", r, &path, &scales)?);
    // Molded backrest: convex closed horizontal loops, a bowed front/back
    // section follows the sitter's torso, with a softer rounded perimeter.
    let mut rings = Vec::new();
    for (f, y) in [
        (0.84, 0.43_f64),
        (0.97, 0.46),
        (1.0, 0.52),
        (1.0, 0.66),
        (0.94, 0.73),
        (0.8, 0.76),
    ] {
        rings.push(
            (0..48)
                .map(|i| {
                    let t = TAU * i as f64 / 48.0;
                    let x = f * signed_power(t.cos(), 0.62);
                    let z = 0.010 * signed_power(t.sin(), 0.7);
                    [
                        w * 0.36 * (1.0 - y * y).sqrt() * x,
                        h + back * y,
                        seat_z + d * 0.36 + rake * ease(y) + 0.020 * x * x + z,
                    ]
                })
                .collect::<Vec<_>>(),
        );
    }
    let mut back = coudre(&rings, false, true);
    let (charts, quality) = metric_uv::panel(&mut back, 48, [1.0, 0.0, 0.0], [0.0, 0.0, 1.0])
        .map_err(|e| format!("back: {e}"))?;
    out.push(native("molded-back", "seat", back, charts, quality)?);
    Ok(out)
}

/// Independent actual native part envelope measurement; no load-strength claim.
fn verify_parts(out: &[Part], b: Brief) -> Result<(), String> {
    let limit = [
        b.footprint_mm[0] as f32 * 0.0005,
        b.height_mm as f32 * 0.001,
        b.footprint_mm[1] as f32 * 0.0005,
    ];
    for part in out {
        for i in 0..part.mesh.count() {
            let p = part.mesh.place(i);
            if !p.is_finite()
                || p.x.abs() > limit[0] + 1e-6
                || p.z.abs() > limit[2] + 1e-6
                || p.y < -1e-6
                || p.y > limit[1] + 1e-6
            {
                return Err(format!(
                    "solved part exceeded measured envelope: {}",
                    part.name
                ));
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn brief(large: bool) -> Brief {
        if large {
            Brief {
                footprint_mm: [580, 570],
                height_mm: 1000,
                seat_width_at_least_mm: 480,
                seat_depth_at_least_mm: 420,
                seat_height_mm: [460, 480],
                support_mm: [135, 135],
                seed: 17,
            }
        } else {
            Brief {
                footprint_mm: [460, 450],
                height_mm: 900,
                seat_width_at_least_mm: 380,
                seat_depth_at_least_mm: 340,
                seat_height_mm: [420, 460],
                support_mm: [100, 100],
                seed: 17,
            }
        }
    }
    #[test]
    fn constrained_models_change_actual_native_geometry() {
        let a = Design::solve(brief(false)).unwrap();
        let b = Design::solve(brief(true)).unwrap();
        assert_ne!(a.witness.resolved().values, b.witness.resolved().values);
        assert!(a.witness.resolved().values[W] < b.witness.resolved().values[W]);
        assert!(a.witness.resolved().values[D] < b.witness.resolved().values[D]);
        let x = parts(&a, brief(false)).unwrap();
        let y = parts(&b, brief(true)).unwrap();
        assert_eq!(a, Design::solve(brief(false)).unwrap());
        assert_eq!(x.len(), 9);
        assert_eq!(y.len(), 9);
        assert_eq!(
            x.iter().map(|p| &p.name).collect::<Vec<_>>(),
            y.iter().map(|p| &p.name).collect::<Vec<_>>()
        );
        assert_ne!(x[0].mesh.vertices, y[0].mesh.vertices);
        assert!(x.iter().map(|p| p.mesh.triangles()).sum::<usize>() > 3000);
        for part in x
            .iter()
            .filter(|p| p.name.starts_with("leg-") || p.name == "continuous-rear-bentwood-frame")
        {
            let min = (0..part.mesh.count())
                .map(|i| part.mesh.place(i).y)
                .fold(f32::INFINITY, f32::min);
            assert!(min.abs() < 1e-6);
        }
        let mut impossible = brief(false);
        impossible.seat_width_at_least_mm = 500;
        assert_eq!(Design::solve(impossible), Err(Refusal::Refuted));
        let mut close = brief(false);
        close.seat_depth_at_least_mm = 360;
        assert!(Design::solve(close).is_ok());
        // Taking a further 20mm from the allotted depth for table clearance
        // is not silently allowed: every permissible rake/leg/splay conflicts
        // with that demanded seat depth.
        close.footprint_mm[1] = 430;
        assert_eq!(Design::solve(close), Err(Refusal::Refuted));
        let mut invalid = brief(false);
        invalid.footprint_mm[0] = 0;
        assert_eq!(Design::solve(invalid), Err(Refusal::Invalid));
        assert!(parts(&b, brief(false)).is_err());
    }
}
