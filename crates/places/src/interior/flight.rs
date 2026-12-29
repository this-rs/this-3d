//! Straight measured storey connection. Local millimetres, no navigation or actor simulation.
//! The upper slab's through hole and the actual stepped solids share the same run boundaries.
//! A footprint without sufficient landing/headroom is refused, not rescaled.
use super::{BoxMm, Face, Finish, MAX_SOLIDS, Object};

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_rise: i32,
    pub min_tread: i32,
    pub min_width: i32,
    pub landing: i32,
    pub headroom: i32,
}

/// Coordinates along ascent are in the signed axis of `direction` (negate X/Z for NegX/NegZ).
/// `run` is [first riser, upper landing edge]; `cross` is in the positive perpendicular axis.
#[derive(Debug, Clone, Copy)]
pub struct Flight {
    pub lower: BoxMm,
    pub upper: BoxMm,
    pub ceiling: BoxMm,
    pub direction: Face,
    pub run: [i32; 2],
    pub cross: [i32; 2],
    pub limits: Limits,
}

#[derive(Debug, Clone)]
pub struct Connection {
    pub objects: Vec<Object>,
    /// Floor penetration volume, with Y equal to the exact upper slab thickness.
    pub aperture: BoxMm,
    /// Ordered surface samples (lower landing, every actual tread, upper landing).
    /// They are not actor poses or a certified path through a furnished building.
    pub support: Vec<[i32; 3]>,
}

impl Flight {
    pub fn build(&self, id: &str, finish: Finish) -> Result<Connection, String> {
        if id.is_empty() || id.len() > 96 || !matches!(finish, Finish::Plain(_)) {
            return Err("invalid flight ID or nonplanar finish".into());
        }
        let l = self.limits;
        if [l.max_rise, l.min_tread, l.min_width, l.landing, l.headroom]
            .iter()
            .any(|&v| !(2..=128_000).contains(&v))
        {
            return Err("invalid flight limits".into());
        }
        let a = self.direction.axis();
        let c = self.direction.along();
        let negative = matches!(self.direction, Face::NegX | Face::NegZ);
        let lo = self.lower.min();
        let hi = self.lower.max();
        for b in [self.upper, self.ceiling] {
            if [a, c]
                .iter()
                .any(|&k| b.min()[k] != lo[k] || b.max()[k] != hi[k])
            {
                return Err("storey slab footprints differ".into());
            }
        }
        let low = hi[1];
        let high = self.upper.max()[1];
        let under = self.upper.min()[1];
        let roof = self.ceiling.min()[1];
        if under - low < l.headroom || roof - high < l.headroom {
            return Err("insufficient storey headroom".into());
        }
        let (start, end) = if negative {
            (-hi[a], -lo[a])
        } else {
            (lo[a], hi[a])
        };
        let [first, last] = self.run;
        let [side0, side1] = self.cross;
        // Bound each endpoint before any subtraction involving caller-provided coordinates.
        if first < start
            || last > end
            || first >= last
            || side0 < lo[c]
            || side1 > hi[c]
            || side0 >= side1
        {
            return Err("flight outside footprint".into());
        }
        if first - start < l.landing || end - last < l.landing || side1 - side0 < l.min_width {
            return Err("insufficient landing or flight width".into());
        }
        let rise = high - low;
        let n = (rise + l.max_rise - 1) / l.max_rise;
        if n < 2
            || n as usize + 8 > MAX_SOLIDS
            || rise < n
            || (last - first) / (n - 1) < l.min_tread
        {
            return Err("rise or tread constraints not satisfiable".into());
        }
        let b = |u0: i32, u1: i32, v0: i32, v1: i32, y0: i32, y1: i32| {
            let (mut p, mut q) = ([0; 3], [0; 3]);
            (p[a], q[a]) = if negative { (-u1, -u0) } else { (u0, u1) };
            (p[c], q[c]) = (v0, v1);
            (p[1], q[1]) = (y0, y1);
            BoxMm::new(p, q)
        };
        let aperture = b(first, last, side0, side1, under, high)?;
        let mut objects = vec![
            Object::solid(format!("{id}/lower"), self.lower, finish),
            Object::solid(format!("{id}/ceiling"), self.ceiling, finish),
        ];
        // Four disjoint slab cells; a zero-width side cell is absent, never padded.
        for (name, u0, u1, v0, v1) in [
            ("before", start, first, lo[c], hi[c]),
            ("after", last, end, lo[c], hi[c]),
            ("left", first, last, lo[c], side0),
            ("right", first, last, side1, hi[c]),
        ] {
            if u0 < u1 && v0 < v1 {
                objects.push(Object::solid(
                    format!("{id}/upper/{name}"),
                    b(u0, u1, v0, v1, under, high)?,
                    finish,
                ));
            }
        }
        let center = side0 + (side1 - side0) / 2;
        let point = |u: i32, y: i32| {
            let mut p = [0; 3];
            p[a] = if negative { -u } else { u };
            p[c] = center;
            p[1] = y;
            p
        };
        let mut support = vec![point(first - l.landing / 2, low)];
        // n risers include the last riser onto the upper slab. All intermediate treads have
        // actual solid columns and their integer partition closes the entire run exactly.
        for i in 1..n {
            let at = |j| first + (((last - first) as i64 * j as i64) / (n - 1) as i64) as i32;
            let (u0, u1) = (at(i - 1), at(i));
            let y = low + ((rise as i64 * i as i64) / n as i64) as i32;
            let tread = b(u0, u1, side0, side1, low, y)?;
            // The through aperture intentionally contains its own upper steps, but
            // those steps never overlap any surrounding slab cell.
            objects.push(Object::solid(format!("{id}/tread/{i}"), tread, finish));
            support.push(point(u0 + (u1 - u0) / 2, y));
        }
        support.push(point(last + l.landing / 2, high));
        Ok(Connection {
            objects,
            aperture,
            support,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Interior, Matter};
    use super::*;
    use glam::Vec3;

    fn flight(direction: Face) -> Flight {
        let b = |p, q| BoxMm::new(p, q).unwrap();
        Flight {
            lower: b([0, -180, 0], [7000, 0, 7000]),
            upper: b([0, 2600, 0], [7000, 2800, 7000]),
            ceiling: b([0, 5500, 0], [7000, 5700, 7000]),
            direction,
            run: if matches!(direction, Face::NegX | Face::NegZ) {
                [-5500, -1000]
            } else {
                [1000, 5500]
            },
            cross: [1200, 2200],
            limits: Limits {
                max_rise: 180,
                min_tread: 300,
                min_width: 900,
                landing: 900,
                headroom: 2100,
            },
        }
    }
    fn finish() -> Finish {
        Finish::Plain(Matter::plain([0.6; 3], [0.6; 3]))
    }
    fn actual_triangles(
        c: &super::super::Compiled,
        accept: impl Fn(&str) -> bool,
    ) -> Vec<[Vec3; 3]> {
        let mut out = Vec::new();
        for (i, s) in c.dressing.stands.iter().enumerate() {
            if !accept(&c.ids[i]) {
                continue;
            }
            let m = &c.dressing.parts[s.part].mesh;
            out.extend(
                m.indices
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .map(|t| t.map(|v| m.place(v) + s.spots[0].p)),
            );
        }
        out
    }
    // Actual emitted triangle intersections with a vertical ray, not envelope containment.
    fn heights(tris: &[[Vec3; 3]], x: f32, z: f32) -> impl Iterator<Item = f32> + '_ {
        tris.iter().filter_map(move |&[a, b, c]| {
            let q = [x - a.x, z - a.z];
            let r = [b.x - a.x, b.z - a.z];
            let s = [c.x - a.x, c.z - a.z];
            let det = |r: [f32; 2], s: [f32; 2]| r[0] * s[1] - r[1] * s[0];
            let d = det(r, s);
            if d.abs() < 1e-10 {
                return None;
            }
            let u = det(q, s) / d;
            let v = det(r, q) / d;
            (u >= -1e-6 && v >= -1e-6 && u + v <= 1.0 + 1e-6)
                .then_some(a.y + u * (b.y - a.y) + v * (c.y - a.y))
        })
    }
    #[test]
    fn actual_treads_close_each_rise_and_slab_has_exact_opening() {
        for direction in [Face::PosX, Face::NegX, Face::PosZ, Face::NegZ] {
            let f = flight(direction);
            let c = f.build("building/level0/flight0", finish()).unwrap();
            let d = Interior {
                objects: c.objects,
                ..Default::default()
            }
            .compile()
            .unwrap();
            assert_eq!(c.support.len(), 17);
            assert_eq!(c.support.first().unwrap()[1], 0);
            assert_eq!(c.support.last().unwrap()[1], 2800);
            let solved = actual_triangles(&d, |_| true);
            let slabs = actual_triangles(&d, |id| id.contains("/upper/"));
            for p in &c.support {
                let ground = p[1] as f32 * 0.001;
                let origin = ground + f.limits.headroom as f32 * 0.001;
                let x = p[0] as f32 * 0.001;
                let z = p[2] as f32 * 0.001;
                // The lower landing has a higher slab overhead. Start the downwards
                // ray below that slab, and assert actual clearance up to the origin.
                let y = heights(&solved, x, z)
                    .filter(|&y| y <= origin + 0.0001)
                    .reduce(f32::max)
                    .unwrap();
                assert!(
                    (y * 1000.0 - p[1] as f32).abs() < 0.1,
                    "{direction:?}: {p:?}"
                );
                assert!(
                    !heights(&solved, x, z).any(|y| y > ground + 0.0001 && y < origin - 0.0001),
                    "blocked headroom at {p:?}"
                );
            }
            for pair in c.support.windows(2) {
                assert_eq!(pair[1][1] - pair[0][1], 175);
                assert!(pair[1][1] - pair[0][1] <= f.limits.max_rise);
            }
            let lo = c.aperture.min();
            let hi = c.aperture.max();
            let samples = |a: usize| {
                let mut out: Vec<f32> = (0..70).map(|i| i as f32 * 100.0 + 50.0).collect();
                out.extend([
                    lo[a] as f32 - 0.5,
                    lo[a] as f32 + 0.5,
                    hi[a] as f32 - 0.5,
                    hi[a] as f32 + 0.5,
                ]);
                out
            };
            let mut probes = 0;
            for x in samples(0) {
                for z in samples(2) {
                    let hole = x > lo[0] as f32
                        && x < hi[0] as f32
                        && z > lo[2] as f32
                        && z < hi[2] as f32;
                    assert_eq!(
                        heights(&slabs, x * 0.001, z * 0.001).next().is_none(),
                        hole,
                        "{direction:?} [{x},{z}]"
                    );
                    probes += 1;
                }
            }
            assert_eq!(probes, 5476);
            // All emitted collision envelopes are the boxes whose meshes were just measured.
            // Nothing claims engine collider creation; consumer must map these unchanged.
            let volume = |b: BoxMm| b.dimensions().into_iter().map(i64::from).product::<i64>();
            let total: i64 = d
                .envelopes
                .iter()
                .filter(|(id, _)| id.contains("/upper/"))
                .map(|(_, b)| volume(*b))
                .sum();
            assert_eq!(total + volume(c.aperture), volume(f.upper));
            assert_eq!(d.ids.iter().filter(|id| id.contains("/tread/")).count(), 15);
        }
    }
    #[test]
    fn impossible_flights_are_refused_without_resize() {
        let f = flight(Face::PosZ);
        let mut bad = f;
        bad.run = [1000, 4000]; // 200 mm tread, not 300
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.cross = [1200, 1800];
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.run = [300, 4800]; // landing too short
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.limits.max_rise = 100;
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.ceiling = BoxMm::new([0, 4500, 0], [7000, 4700, 7000]).unwrap();
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.run = [i32::MIN, i32::MAX];
        assert!(bad.build("f", finish()).is_err());
        let mut bad = f;
        bad.cross = [i32::MIN, i32::MAX];
        assert!(bad.build("f", finish()).is_err());
    }
}
