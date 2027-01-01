//! Independent test fixture: real closed masonry pieces and mortar, metres.
//! No runtime dependencies, texture maps, custom renderer or simulated mechanics.
use std::{collections::BTreeMap, fs, path::Path};
const RI: f64 = 1.30;
const RO: f64 = 1.53;
const SPRING: f64 = 1.80;
const N: usize = 13;
const HALF_CORE: f64 = 0.185;
// Exact authored material palette, not a whole-wall image. First material mortar.
const COLORS: [[f64; 3]; 9] = [
    [0.32, 0.30, 0.25],
    [0.44, 0.41, 0.35],
    [0.52, 0.47, 0.39],
    [0.47, 0.44, 0.38],
    [0.60, 0.55, 0.46],
    [0.39, 0.37, 0.33],
    [0.54, 0.50, 0.44],
    [0.48, 0.43, 0.36],
    [0.58, 0.53, 0.43],
];
type V = [f64; 3];
type P = [f64; 2];
type Tri = [usize; 3];
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn normal(a: V, b: V, c: V) -> V {
    let x = cross(sub(b, a), sub(c, a));
    let len = dot(x, x).sqrt();
    assert!(len > 1e-10);
    x.map(|v| v / len)
}
fn hash(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e3779b97f4a7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
    x ^ (x >> 31)
}
fn unit(x: u64) -> f64 {
    ((hash(x) >> 40) as f64) / 16777216.0
}
#[derive(Clone, Copy)]
struct Transform {
    u: V,
    v: V,
    w: V,
    origin: V,
}
impl Transform {
    fn apply(self, p: V) -> V {
        std::array::from_fn(|i| {
            self.origin[i] + self.u[i] * p[0] + self.v[i] * p[1] + self.w[i] * p[2]
        })
    }
}
const ID: Transform = Transform {
    u: [1., 0., 0.],
    v: [0., 1., 0.],
    w: [0., 0., 1.],
    origin: [0., 0., 0.],
};
#[derive(Clone)]
struct Piece {
    name: String,
    kind: &'static str,
    group: &'static str,
    mat: usize,
    vertices: Vec<V>,
    triangles: Vec<Tri>,
}
impl Piece {
    fn new(name: String, kind: &'static str, group: &'static str, mat: usize) -> Self {
        Self {
            name,
            kind,
            group,
            mat,
            vertices: vec![],
            triangles: vec![],
        }
    }
    fn quad(&mut self, a: usize, b: usize, c: usize, d: usize) {
        self.triangles.extend([[a, b, c], [a, c, d]])
    }
    fn transform(&mut self, t: Transform) {
        for p in &mut self.vertices {
            *p = t.apply(*p)
        }
    }
    fn audit(&self) -> (f64, f64) {
        let mut edges = BTreeMap::<(usize, usize), (u32, i32)>::new();
        let mut volume = 0.;
        let mut area_min = f64::INFINITY;
        for &[a, b, c] in &self.triangles {
            assert!(a != b && b != c && a != c);
            let (x, y, z) = (self.vertices[a], self.vertices[b], self.vertices[c]);
            assert!(x.into_iter().chain(y).chain(z).all(f64::is_finite));
            let n = cross(sub(y, x), sub(z, x));
            let area = dot(n, n).sqrt() * 0.5;
            assert!(area > 1e-10, "{} degenerate", self.name);
            area_min = area_min.min(area);
            volume += dot(x, cross(y, z)) / 6.;
            for (i, j) in [(a, b), (b, c), (c, a)] {
                let e = edges.entry((i.min(j), i.max(j))).or_default();
                e.0 += 1;
                e.1 += if i < j { 1 } else { -1 };
            }
        }
        assert!(
            edges.values().all(|&(n, d)| n == 2 && d == 0),
            "{} bad edge",
            self.name
        );
        assert!(volume > 1e-9, "{} winding/volume {volume}", self.name);
        (volume, area_min)
    }
}
fn rect(x0: f64, x1: f64, y0: f64, y1: f64) -> Vec<P> {
    vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}
// Convex clipped-octagon profile. Adjacent blocks have explicit independent joints.
fn clipped(x0: f64, x1: f64, y0: f64, y1: f64, seed: u64) -> Vec<P> {
    let [w, h] = [x1 - x0, y1 - y0];
    let g = 0.006;
    let (x0, x1, y0, y1) = (x0 + g, x1 - g, y0 + g, y1 - g);
    let c = |i| w.min(h) * (0.07 + 0.07 * unit(seed + i));
    let (a, b, c0, d) = (c(1), c(2), c(3), c(4));
    vec![
        [x0 + a, y0],
        [x1 - b, y0],
        [x1, y0 + b],
        [x1, y1 - c0],
        [x1 - c0, y1],
        [x0 + d, y1],
        [x0, y1 - d],
        [x0, y0 + a],
    ]
}
fn cross2(a: P, b: P) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
fn sub2(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}
fn area2(p: &[P]) -> f64 {
    (0..p.len())
        .map(|i| cross2(p[i], p[(i + 1) % p.len()]))
        .sum::<f64>()
        * 0.5
}
// Partition a convex cell into an inner solid stone and an interstitial mortar
// ring, not an overlapping backing volume. Project inner vertices to the
// outer boundary and insert all outer corners. Each cap sector is triangulated
// only within the ring. At central depth the two solids share just their faces.
fn joint_ring(name: String, group: &'static str, outer: &[P], inner: &[P], half: f64) -> Piece {
    let m = outer.len();
    let n = inner.len();
    assert!(area2(outer) > area2(inner) && area2(inner) > 0.);
    for &q in inner {
        for i in 0..m {
            assert!(
                cross2(sub2(outer[(i + 1) % m], outer[i]), sub2(q, outer[i])) > 1e-10,
                "stone outside mortar cell"
            );
        }
    }
    // Rectangular clipped profiles have two inner vertices per side; the
    // annular arch sectors have one per outer corner. The planar strips and
    // corner triangles cover the same region without artificial projected
    // subdivisions on cell boundaries. Real neighboring cuts are added later.
    assert_eq!(m, 4);
    assert!(n == m || n == 2 * m);
    let layer = m + n;
    let mut p = Piece::new(name, "mortar", group, 0);
    for z in [-half, half] {
        for &[x, y] in outer.iter().chain(inner) {
            p.vertices.push([x, y, z]);
        }
    }
    let mut cap = Vec::new();
    for i in 0..m {
        let j = (i + 1) % m;
        p.quad(i, j, j + layer, i + layer);
        if n == 2 * m {
            let a = m + 2 * i;
            let b = a + 1;
            let before = m + (2 * i + n - 1) % n;
            cap.extend([[i, j, b], [i, b, a], [i, a, before]]);
        } else {
            let a = m + i;
            let b = m + j;
            cap.extend([[i, j, b], [i, b, a]]);
        }
    }
    for i in 0..n {
        let j = (i + 1) % n;
        p.quad(m + i, m + i + layer, m + j + layer, m + j);
    }
    for [a, b, c] in cap {
        let q = [p.vertices[a], p.vertices[b], p.vertices[c]];
        assert!(
            cross2(
                [q[1][0] - q[0][0], q[1][1] - q[0][1]],
                [q[2][0] - q[0][0], q[2][1] - q[0][1]]
            ) > 1e-12,
            "annular strip winding"
        );
        p.triangles.push([a, c, b]);
        p.triangles.push([a + layer, b + layer, c + layer]);
    }
    let volume = p.audit().0;
    let expected = (area2(outer) - area2(inner)) * 2. * half;
    assert!((volume - expected).abs() < 1e-9, "mortar partition volume");
    p
}
// Each stone spans the wall depth, not a texture relief. Four rings form bevels;
// both faces have nonplanar, faceted crowns. Profile is convex in projection.
fn stone(
    name: String,
    kind: &'static str,
    group: &'static str,
    profile: Vec<P>,
    half: f64,
    seed: u64,
) -> Piece {
    let mut p = Piece::new(name, kind, group, 1 + (hash(seed) % 8) as usize);
    let n = profile.len();
    let center = [
        profile.iter().map(|p| p[0]).sum::<f64>() / n as f64,
        profile.iter().map(|p| p[1]).sum::<f64>() / n as f64,
    ];
    let front = half + 0.018 + 0.015 * unit(seed + 11);
    let back = half + 0.017 + 0.012 * unit(seed + 12);
    for ring in 0..4 {
        let scale = if ring == 0 || ring == 3 { 0.87 } else { 1. };
        for (i, q) in profile.iter().enumerate() {
            let rel = unit(seed + 71 + i as u64) * 0.008;
            let z = match ring {
                0 => -back - rel,
                1 => -half - 0.007,
                2 => half + 0.007,
                _ => front + rel,
            };
            p.vertices.push([
                if scale == 1. {
                    q[0]
                } else {
                    center[0] + (q[0] - center[0]) * scale
                },
                if scale == 1. {
                    q[1]
                } else {
                    center[1] + (q[1] - center[1]) * scale
                },
                z,
            ]);
        }
    }
    for r in 0..3 {
        for i in 0..n {
            let j = (i + 1) % n;
            p.quad(r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i);
        }
    }
    let back_c = p.vertices.len();
    p.vertices.push([center[0], center[1], -back - 0.012]);
    let front_c = p.vertices.len();
    p.vertices.push([center[0], center[1], front + 0.012]);
    for i in 0..n {
        let j = (i + 1) % n;
        p.triangles.push([back_c, j, i]);
        p.triangles.push([front_c, 3 * n + i, 3 * n + j]);
    }
    p
}
fn masonry(
    out: &mut Vec<Piece>,
    group: &'static str,
    name: &str,
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
    seed: u64,
    t: Transform,
) {
    let rows = ((y1 - y0) / 0.23).ceil() as usize;
    let ch = (y1 - y0) / rows as f64;
    for r in 0..rows {
        let yy0 = y0 + r as f64 * ch;
        let yy1 = y0 + (r + 1) as f64 * ch;
        let mut x = x0;
        let mut i = 0u64;
        while x < x1 - 1e-9 {
            let s = seed + 1000 * r as u64 + i;
            let width = 0.25 + 0.21 * unit(s);
            let left = x1 - x;
            let end = if left - width < 0.17 { x1 } else { x + width };
            assert!(end - x > 0.12);
            let profile = clipped(x, end, yy0, yy1, s);
            let mut mortar = joint_ring(
                format!("{name}-course-{r:02}-joint-{i:02}"),
                group,
                &rect(x, end, yy0, yy1),
                &profile,
                HALF_CORE,
            );
            let mut p = stone(
                format!("{name}-course-{r:02}-stone-{i:02}"),
                "wall-stone",
                group,
                profile,
                HALF_CORE,
                s,
            );
            p.transform(t);
            mortar.transform(t);
            out.push(p);
            out.push(mortar);
            x = end;
            i += 1;
        }
    }
}
#[derive(Clone, Copy)]
struct ArchSpec {
    inner: f64,
    outer: f64,
    spring: f64,
    sectors: usize,
    half: f64,
    joint_angle: f64,
}
const STANDARD_ARCH: ArchSpec = ArchSpec {
    inner: RI,
    outer: RO,
    spring: SPRING,
    sectors: N,
    half: HALF_CORE,
    joint_angle: 0.004,
};
impl ArchSpec {
    fn point(self, radius: f64, theta: f64) -> P {
        [radius * theta.cos(), self.spring + radius * theta.sin()]
    }
    fn valid(self) -> bool {
        self.inner > 0.1
            && self.outer > self.inner + 0.03
            && self.spring >= 0.
            && self.half > 0.02
            && self.sectors >= 3
            && self.sectors <= 128
            && self.joint_angle > 0.
            && self.joint_angle < std::f64::consts::PI / (self.sectors as f64 * 4.)
    }
}
fn polar(radius: f64, theta: f64) -> P {
    STANDARD_ARCH.point(radius, theta)
}
fn arch(out: &mut Vec<Piece>, spec: ArchSpec) {
    assert!(spec.valid());
    for i in 0..spec.sectors {
        let a = std::f64::consts::PI * i as f64 / spec.sectors as f64;
        let b = std::f64::consts::PI * (i + 1) as f64 / spec.sectors as f64;
        let outer = vec![
            spec.point(spec.inner, a),
            spec.point(spec.outer, a),
            spec.point(spec.outer, b),
            spec.point(spec.inner, b),
        ];
        let ai = a + spec.joint_angle;
        let bi = b - spec.joint_angle;
        let profile = vec![
            spec.point(spec.inner + 0.006, ai),
            spec.point(spec.outer - 0.006, ai),
            spec.point(spec.outer - 0.006, bi),
            spec.point(spec.inner + 0.006, bi),
        ];
        out.push(joint_ring(
            format!("arch-joint-{i:02}"),
            "arch",
            &outer,
            &profile,
            spec.half,
        ));
        out.push(stone(
            format!("arch-voussoir-{i:02}"),
            "voussoir",
            "arch",
            profile,
            spec.half,
            70000 + i as u64,
        ));
    }
}
// Corner quoins and foundations are solid, not decorative backings. Quoins
// occupy the precise interrupted wall interval; their central cell has a
// paired mortar joint. No bevel pushes a corner stone into adjoining panels.
fn prism(
    name: String,
    kind: &'static str,
    group: &'static str,
    mat: usize,
    profile: &[P],
    half: f64,
) -> Piece {
    let mut p = Piece::new(name, kind, group, mat);
    let n = profile.len();
    for z in [-half, half] {
        for &[x, y] in profile {
            p.vertices.push([x, y, z]);
        }
    }
    for i in 1..n - 1 {
        p.triangles.push([0, i + 1, i]);
        p.triangles.push([n, n + i, n + i + 1]);
    }
    for i in 0..n {
        let j = (i + 1) % n;
        p.quad(i, j, j + n, i + n);
    }
    p
}
fn corner(
    out: &mut Vec<Piece>,
    group: &'static str,
    label: &str,
    z0: f64,
    z1: f64,
    side: f64,
    seed: u64,
) {
    let half = (4.235 - 3.8) * 0.5;
    let t = Transform {
        u: [0., 0., 1.],
        v: [0., 1., 0.],
        w: [-1., 0., 0.],
        origin: [side * (3.8 + half), 0., 0.],
    };
    let rows = 13;
    for r in 0..rows {
        let y0 = 2.8 * r as f64 / rows as f64;
        let y1 = 2.8 * (r + 1) as f64 / rows as f64;
        let q = clipped(z0, z1, y0, y1, seed + r as u64);
        let mut m = joint_ring(
            format!("{label}-course-{r:02}-joint-00"),
            group,
            &rect(z0, z1, y0, y1),
            &q,
            half,
        );
        let mut s = prism(
            format!("{label}-course-{r:02}-stone-00"),
            "wall-stone",
            group,
            1 + (hash(seed + r as u64) % 8) as usize,
            &q,
            half,
        );
        m.transform(t);
        s.transform(t);
        out.push(s);
        out.push(m);
    }
}
#[derive(Clone, Copy)]
struct Foot {
    x0: f64,
    x1: f64,
    z0: f64,
    z1: f64,
}
fn footprints() -> Vec<Foot> {
    let mut f = vec![
        Foot {
            x0: -3.8,
            x1: -RI,
            z0: -0.185,
            z1: 0.185,
        },
        Foot {
            x0: RI,
            x1: 3.8,
            z0: -0.185,
            z1: 0.185,
        },
        Foot {
            x0: -3.8,
            x1: 3.8,
            z0: -4.685,
            z1: -4.315,
        },
    ];
    for side in [-1., 1.] {
        let (x0, x1) = if side < 0. {
            (-4.235, -3.865)
        } else {
            (3.865, 4.235)
        };
        let (a, b) = if side < 0. {
            (-4.235, -3.8)
        } else {
            (3.8, 4.235)
        };
        for (z0, z1) in [(-4.315, -0.185), (0.185, 4.5)] {
            f.push(Foot { x0, x1, z0, z1 });
        }
        for (z0, z1) in [(-4.685, -4.315), (-0.185, 0.185)] {
            f.push(Foot {
                x0: a,
                x1: b,
                z0,
                z1,
            });
        }
    }
    f
}
fn cuts(mut x: Vec<f64>, step: f64) -> Vec<f64> {
    x.sort_by(f64::total_cmp);
    x.dedup_by(|a, b| (*a - *b).abs() < 1e-10);
    let mut out = vec![x[0]];
    for q in x.windows(2) {
        let n = ((q[1] - q[0]) / step).ceil() as usize;
        for i in 1..=n {
            out.push(if i == n {
                q[1]
            } else {
                q[0] + (q[1] - q[0]) * i as f64 / n as f64
            });
        }
    }
    out
}
fn floor(out: &mut Vec<Piece>, feet: &[Foot]) {
    let t = Transform {
        u: [1., 0., 0.],
        v: [0., 0., -1.],
        w: [0., 1., 0.],
        origin: [0., -0.035, 0.],
    };
    let foundation_t = Transform {
        origin: [0., -0.04, 0.],
        ..t
    };
    let mut xs = vec![-4.3, 4.3];
    let mut ys = vec![-4.8, 5.1];
    for (i, f) in feet.iter().enumerate() {
        xs.extend([f.x0, f.x1]);
        ys.extend([-f.z1, -f.z0]);
        let mut p = prism(
            format!("foundation-{i:02}"),
            "foundation",
            "floor",
            0,
            &rect(f.x0, f.x1, -f.z1, -f.z0),
            0.04,
        );
        p.transform(foundation_t);
        out.push(p);
    }
    let xs = cuts(xs, 0.37);
    let ys = cuts(ys, 0.33);
    for (y, b) in ys.windows(2).enumerate() {
        for (x, a) in xs.windows(2).enumerate() {
            let (x0, x1, y0, y1) = (a[0], a[1], b[0], b[1]);
            let (xx, zz) = ((x0 + x1) * 0.5, -(y0 + y1) * 0.5);
            if feet
                .iter()
                .any(|f| xx > f.x0 && xx < f.x1 && zz > f.z0 && zz < f.z1)
            {
                continue;
            }
            let seed = 100000 + (y * xs.len() + x) as u64;
            let q = clipped(x0, x1, y0, y1, seed);
            let mut mortar = joint_ring(
                format!("paver-joint-{y:02}-{x:02}"),
                "floor",
                &rect(x0, x1, y0, y1),
                &q,
                0.025,
            );
            let mut p = stone(
                format!("paver-{y:02}-{x:02}"),
                "paver",
                "floor",
                q,
                0.025,
                seed,
            );
            for piece in [&mut p, &mut mortar] {
                for q in &mut piece.vertices {
                    q[2] *= 0.48;
                }
                piece.transform(t);
            }
            out.push(p);
            out.push(mortar);
        }
    }
}
fn scene() -> Vec<Piece> {
    let mut out = vec![];
    masonry(
        &mut out,
        "front",
        "west-jamb",
        -3.8,
        -RI,
        0.,
        SPRING,
        1000,
        ID,
    );
    masonry(
        &mut out,
        "front",
        "east-jamb",
        RI,
        3.8,
        0.,
        SPRING,
        21000,
        ID,
    );
    arch(&mut out, STANDARD_ARCH);
    masonry(
        &mut out,
        "back",
        "rear-wall",
        -3.8,
        3.8,
        0.,
        2.8,
        35000,
        Transform {
            origin: [0., 0., -4.5],
            ..ID
        },
    );
    for (side, group, tag, seed) in [
        (-1., "left", "west", 51000u64),
        (1., "right", "east", 81000u64),
    ] {
        let t = Transform {
            u: [0., 0., 1.],
            v: [0., 1., 0.],
            w: [-1., 0., 0.],
            origin: [side * 4.05, 0., 0.],
        };
        masonry(
            &mut out,
            group,
            &format!("{tag}-wall-middle"),
            -4.315,
            -0.185,
            0.,
            2.8,
            seed,
            t,
        );
        masonry(
            &mut out,
            group,
            &format!("{tag}-wall-front"),
            0.185,
            4.5,
            0.,
            2.8,
            seed + 10000,
            t,
        );
        corner(
            &mut out,
            group,
            &format!("{tag}-corner-back"),
            -4.685,
            -4.315,
            side,
            seed + 20000,
        );
        corner(
            &mut out,
            group,
            &format!("{tag}-corner-front"),
            -0.185,
            0.185,
            side,
            seed + 21000,
        );
    }
    floor(&mut out, &footprints());
    out
}
// Pure orthogonal-ray oracle: independent of the mesh's nominal bounds, no images.
// A test-only explicit cooker grid. Source geometry is never snapped to it;
// every segment must survive the requested cooker precision.
const GRID: f64 = 1. / 16384.;
type Line = (usize, u64, u64);
fn axis_edge(a: V, b: V) -> Option<(Line, f64, f64)> {
    let axes: Vec<_> = (0..3).filter(|&i| a[i] != b[i]).collect();
    if axes.len() != 1 {
        return None;
    }
    let i = axes[0];
    let other: Vec<_> = (0..3).filter(|&j| j != i).collect();
    Some((
        (i, a[other[0]].to_bits(), a[other[1]].to_bits()),
        a[i].min(b[i]),
        a[i].max(b[i]),
    ))
}
fn canonical_export(p: &mut Piece) {
    for v in &mut p.vertices {
        for x in v {
            *x = (*x as f32) as f64;
            if *x == 0. {
                *x = 0.;
            }
        }
    }
}
fn area_total(p: &Piece) -> f64 {
    p.triangles
        .iter()
        .map(|&[a, b, c]| {
            let n = cross(
                sub(p.vertices[b], p.vertices[a]),
                sub(p.vertices[c], p.vertices[a]),
            );
            dot(n, n).sqrt() * 0.5
        })
        .sum()
}
fn grid_check(p: &Piece) {
    let mut q = p.clone();
    for v in &mut q.vertices {
        for x in v {
            *x = (*x / GRID).round() * GRID;
        }
    }
    q.audit();
}
fn conform_axis(pieces: &mut [Piece]) {
    let mut lines = BTreeMap::<Line, Vec<f64>>::new();
    for p in &mut *pieces {
        canonical_export(p);
        for &[a, b, c] in &p.triangles {
            for (u, v) in [(a, b), (b, c), (c, a)] {
                if let Some((line, lo, hi)) = axis_edge(p.vertices[u], p.vertices[v]) {
                    lines.entry(line).or_default().extend([lo, hi]);
                }
            }
        }
    }
    for v in lines.values_mut() {
        v.sort_by(f64::total_cmp);
        v.dedup();
    }
    let mut inserted = 0usize;
    for p in &mut *pieces {
        let old_vol = p.audit().0;
        let old_area = area_total(p);
        let before = p.triangles.len();
        let original = std::mem::take(&mut p.triangles);
        let mut points = BTreeMap::<[u64; 3], usize>::new();
        for (i, v) in p.vertices.iter().enumerate() {
            points.insert(v.map(f64::to_bits), i);
        }
        for t in original {
            let mut work = vec![t];
            for (u, v) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let Some((line, lo, hi)) = axis_edge(p.vertices[u], p.vertices[v]) else {
                    continue;
                };
                let coords = &lines[&line];
                let lo_i = coords.partition_point(|&x| x <= lo);
                let hi_i = coords.partition_point(|&x| x < hi);
                let mut last = (lo / GRID).round();
                for &x in &coords[lo_i..hi_i] {
                    let gx = (x / GRID).round();
                    assert!(
                        gx > last && gx < (hi / GRID).round(),
                        "unrepresentable shared boundary {} {:?} {} {}",
                        p.name,
                        line,
                        lo,
                        hi
                    );
                    last = gx;
                    let mut q = p.vertices[u];
                    q[line.0] = x;
                    let key = q.map(f64::to_bits);
                    let w = *points.entry(key).or_insert_with(|| {
                        let k = p.vertices.len();
                        p.vertices.push(q);
                        k
                    });
                    let mut hit = None;
                    for (n, f) in work.iter().enumerate() {
                        for k in 0..3 {
                            let a = f[k];
                            let b = f[(k + 1) % 3];
                            let c = f[(k + 2) % 3];
                            if let Some((l, x0, x1)) = axis_edge(p.vertices[a], p.vertices[b]) {
                                if l == line && x0 < x && x < x1 {
                                    assert!(hit.is_none());
                                    hit = Some((n, a, b, c));
                                }
                            }
                        }
                    }
                    let (n, a, b, c) = hit.expect("shared endpoint not inside original edge");
                    work[n] = [a, w, c];
                    work.push([w, b, c]);
                }
            }
            p.triangles.extend(work);
        }
        let after = p.triangles.len();
        inserted += after - before;
        let new_vol = p.audit().0;
        let new_area = area_total(p);
        assert!(
            (new_vol - old_vol).abs() < 1e-9 && (new_area - old_area).abs() < 1e-9,
            "refinement changed shape {}",
            p.name
        );
        grid_check(p);
    }
    eprintln!("conforming axis refinement: {inserted} added boundary triangles at grid {GRID}m");
}
fn ray_z<'a>(pieces: impl Iterator<Item = &'a Piece>, x: f64, y: f64) -> Option<f64> {
    let mut high: Option<f64> = None;
    for p in pieces {
        for &[i, j, k] in &p.triangles {
            let (a, b, c) = (p.vertices[i], p.vertices[j], p.vertices[k]);
            let d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            if d.abs() < 1e-12 {
                continue;
            }
            let u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / d;
            let v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / d;
            if u >= -1e-10 && v >= -1e-10 && u + v <= 1.0 + 1e-10 {
                let z = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
                high = Some(high.map_or(z, |h| h.max(z)));
            }
        }
    }
    high
}
fn check(pieces: &[Piece], verbose: bool) {
    check_at_core(pieces, verbose, HALF_CORE);
}
fn check_at_core(pieces: &[Piece], verbose: bool, core: f64) {
    let mut min_area = f64::INFINITY;
    let mut triangles = 0usize;
    let mut counts = BTreeMap::new();
    for p in pieces {
        let (_, a) = p.audit();
        min_area = min_area.min(a);
        triangles += p.triangles.len();
        *counts.entry(p.kind).or_insert(0usize) += 1;
    }
    let mut seam = 0;
    let mut arch_miss = 0;
    let mut open = 0;
    for i in 1..N {
        for off in [-0.001, 0., 0.001] {
            let a = std::f64::consts::PI * i as f64 / N as f64 + off;
            for r in [RI + 0.03, (RI + RO) * 0.5, RO - 0.03] {
                let xy = polar(r, a);
                assert!(
                    ray_z(pieces.iter().filter(|p| p.group == "arch"), xy[0], xy[1]).is_some(),
                    "unclosed joint {i} {off} {r}"
                );
                if ray_z(
                    pieces
                        .iter()
                        .filter(|p| p.group == "arch" && p.kind != "mortar"),
                    xy[0],
                    xy[1],
                )
                .is_none()
                {
                    arch_miss += 1;
                }
                seam += 1;
            }
            let xy = polar(RI - 0.03, a);
            assert!(
                ray_z(pieces.iter().filter(|p| p.group == "arch"), xy[0], xy[1]).is_none(),
                "blocked aperture"
            );
            open += 1;
        }
    }
    assert!(
        arch_miss == seam,
        "mutant no mortar must expose all joints: {arch_miss}/{seam}"
    );
    let front: Vec<_> = pieces.iter().filter(|p| p.group == "front").collect();
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut rays = 0;
    for side in [-1., 1.] {
        for ix in 0..80 {
            for iy in 0..60 {
                let x = side * (RI + 0.001 + (3.8 - RI - 0.002) * ix as f64 / 79.);
                let y = 0.001 + (SPRING - 0.002) * iy as f64 / 59.;
                let z = ray_z(front.iter().copied(), x, y).expect("wall gap");
                lo = lo.min(z);
                hi = hi.max(z);
                rays += 1;
            }
        }
    }
    assert!(
        hi - lo > 0.035 && hi - lo < 0.065,
        "no genuine depth relief"
    );
    let mut flat: Vec<_> = front.iter().map(|p| (*p).clone()).collect();
    for p in &mut flat {
        for v in &mut p.vertices {
            if v[2] > core {
                v[2] = core
            }
        }
    }
    let mut flat_lo = f64::INFINITY;
    let mut flat_hi = f64::NEG_INFINITY;
    for ix in 0..20 {
        for iy in 0..20 {
            let x = RI + 0.001 + (3.8 - RI - 0.002) * ix as f64 / 19.;
            let y = 0.001 + (SPRING - 0.002) * iy as f64 / 19.;
            let z = ray_z(flat.iter(), x, y).unwrap();
            flat_lo = flat_lo.min(z);
            flat_hi = flat_hi.max(z);
        }
    }
    assert!(flat_hi - flat_lo < 1e-10, "flat mutant was not flat");
    if verbose {
        println!("pieces={} kinds={counts:?} triangles={triangles} min_triangle_area_m2={min_area:.9} wall_rays={rays} wall_depth_m={lo:.6}..{hi:.6} relief_m={:.6} arch_joint_rays={seam} mutant_misses={arch_miss} aperture_rays={open} flat_mutant_relief_m={:.9}",pieces.len(),hi-lo,flat_hi-flat_lo);
    }
}
fn push_bytes(b: &mut Vec<u8>, bytes: &[u8]) -> (usize, usize) {
    while b.len() % 4 != 0 {
        b.push(0);
    }
    let off = b.len();
    b.extend_from_slice(bytes);
    (off, bytes.len())
}
fn write_glb(path: &Path, pieces: &[Piece]) {
    let mut b = vec![];
    let mut views = vec![];
    let mut acc = vec![];
    let mut meshes = vec![];
    let mut nodes = vec![];
    for (i, p) in pieces.iter().enumerate() {
        let (mut positions, mut normals, mut indices) =
            (Vec::<u8>::new(), Vec::<u8>::new(), Vec::<u8>::new());
        let mut mins = [f32::INFINITY; 3];
        let mut maxs = [f32::NEG_INFINITY; 3];
        let mut j = 0u32;
        for &[u, v, w] in &p.triangles {
            let norm = normal(p.vertices[u], p.vertices[v], p.vertices[w]);
            for q in [p.vertices[u], p.vertices[v], p.vertices[w]] {
                for k in 0..3 {
                    let f = q[k] as f32;
                    mins[k] = mins[k].min(f);
                    maxs[k] = maxs[k].max(f);
                    positions.extend_from_slice(&f.to_le_bytes());
                    normals.extend_from_slice(&(norm[k] as f32).to_le_bytes());
                }
                indices.extend_from_slice(&j.to_le_bytes());
                j += 1;
            }
        }
        let ai = acc.len();
        for (k, data) in [&positions, &normals, &indices].into_iter().enumerate() {
            let (offset, len) = push_bytes(&mut b, data);
            let vi = views.len();
            let (target, ct, ty) = if k == 2 {
                (34963, 5125, "SCALAR")
            } else {
                (34962, 5126, "VEC3")
            };
            views.push(format!(
                r#"{{"buffer":0,"byteOffset":{offset},"byteLength":{len},"target":{target}}}"#
            ));
            let bounds = if k == 0 {
                format!(r#", "min":{:?}, "max":{:?}"#, mins, maxs)
            } else {
                String::new()
            };
            acc.push(format!(
                r#"{{"bufferView":{vi},"componentType":{ct},"count":{j},"type":"{ty}"{bounds}}}"#
            ));
        }
        meshes.push(format!(r#"{{"name":"{}","primitives":[{{"attributes":{{"POSITION":{ai},"NORMAL":{}}},"indices":{},"material":{},"mode":4}}]}}"#,p.name,ai+1,ai+2,p.mat));
        nodes.push(format!(
            r#"{{"name":"{}","mesh":{i},"extras":{{"kind":"{}","group":"{}"}}}}"#,
            p.name, p.kind, p.group
        ));
    }
    let mats:Vec<_>=COLORS.iter().enumerate().map(|(i,c)|format!(r#"{{"name":"masonry-{i}","doubleSided":false,"pbrMetallicRoughness":{{"baseColorFactor":[{},{},{},1],"metallicFactor":0,"roughnessFactor":0.87}}}}"#,c[0],c[1],c[2])).collect();
    let root: Vec<_> = (0..nodes.len()).map(|i| i.to_string()).collect();
    let mut json=format!(r#"{{"asset":{{"version":"2.0","generator":"This-3D independent solid masonry test fixture"}},"scene":0,"scenes":[{{"nodes":[{}]}}],"nodes":[{}],"meshes":[{}],"materials":[{}],"accessors":[{}],"bufferViews":[{}],"buffers":[{{"byteLength":{}}}]}}"#,root.join(","),nodes.join(","),meshes.join(","),mats.join(","),acc.join(","),views.join(","),b.len()).into_bytes();
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    while b.len() % 4 != 0 {
        b.push(0);
    }
    let mut glb = vec![];
    glb.extend(b"glTF");
    glb.extend(2u32.to_le_bytes());
    glb.extend(((28 + json.len() + b.len()) as u32).to_le_bytes());
    glb.extend((json.len() as u32).to_le_bytes());
    glb.extend(b"JSON");
    glb.extend(json);
    glb.extend((b.len() as u32).to_le_bytes());
    glb.extend(b"BIN\0");
    glb.extend(b);
    fs::write(path, glb).unwrap();
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    assert!(
        args.len() == 2
            || (args.len() == 3
                && ["--overlap-mutant", "--nonconforming-mutant"].contains(&args[2].as_str())),
        "usage: masonry OUTPUT.glb [--overlap-mutant|--nonconforming-mutant]"
    );
    let mut pieces = scene();
    if args.get(2).map(String::as_str) == Some("--overlap-mutant") {
        // Negative fixture: shrink the first mortar cavity but leave its paired
        // stone unchanged. Both pieces remain closed; interstitial partition is false.
        let x0 = -3.8;
        let x1 = x0 + 0.25 + 0.21 * unit(1000);
        let y1 = SPRING / (SPRING / 0.23).ceil();
        let mut inner = clipped(x0, x1, 0., y1, 1000);
        let cv = [
            inner.iter().map(|q| q[0]).sum::<f64>() / inner.len() as f64,
            inner.iter().map(|q| q[1]).sum::<f64>() / inner.len() as f64,
        ];
        for q in &mut inner {
            for k in 0..2 {
                q[k] = cv[k] + 0.97 * (q[k] - cv[k]);
            }
        }
        assert_eq!(pieces[1].name, "west-jamb-course-00-joint-00");
        pieces[1] = joint_ring(
            pieces[1].name.clone(),
            "front",
            &rect(x0, x1, 0., y1),
            &inner,
            HALF_CORE,
        );
        eprintln!("NEGATIVE FIXTURE: deliberate local stone/mortar overlap");
    }
    if args.get(2).map(String::as_str) == Some("--nonconforming-mutant") {
        eprintln!("NEGATIVE FIXTURE: omit shared boundary refinement");
    } else {
        conform_axis(&mut pieces);
    }
    check(&pieces, true);
    if args.len() == 2 {
        let mut q = pieces.clone();
        for p in &mut q {
            for v in &mut p.vertices {
                for x in v {
                    *x = (*x / GRID).round() * GRID;
                }
            }
        }
        println!("QUANTIZED GEOMETRY RAYS");
        check_at_core(&q, true, (HALF_CORE / GRID).round() * GRID);
    }
    write_glb(Path::new(&args[1]), &pieces);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_boundary_subdivision_preserves_volume() {
        let mut p = vec![
            prism("a".into(), "mortar", "test", 0, &rect(0., 2., 0., 1.), 0.2),
            prism(
                "b".into(),
                "mortar",
                "test",
                0,
                &rect(0.5, 2.5, 1., 2.),
                0.2,
            ),
        ];
        for q in &mut p {
            canonical_export(q);
        }
        let before: Vec<_> = p
            .iter()
            .map(|q| (q.audit().0, area_total(q), q.triangles.len()))
            .collect();
        conform_axis(&mut p);
        for (q, (v, a, n)) in p.iter().zip(before) {
            assert!((q.audit().0 - v).abs() < 1e-10);
            assert!((area_total(q) - a).abs() < 1e-10);
            assert!(q.triangles.len() > n);
        }
        let span = |q: &Piece| {
            q.triangles
                .iter()
                .flat_map(|t| [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])])
                .filter_map(|(a, b)| {
                    let a = q.vertices[a];
                    let b = q.vertices[b];
                    if a[1] == 1.
                        && b[1] == 1.
                        && a[2] == b[2]
                        && a[0].min(b[0]) >= 0.5
                        && a[0].max(b[0]) <= 2.
                        && a[0] != b[0]
                    {
                        Some([a[0].min(b[0]), a[0].max(b[0])])
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
        };
        assert!(!span(&p[0]).is_empty());
        assert!(span(&p[0]).iter().all(|e| span(&p[1]).contains(e)));
    }
    #[test]
    #[should_panic(expected = "unrepresentable shared boundary")]
    fn subgrid_shared_boundary_refused() {
        let mut p = vec![
            prism("a".into(), "mortar", "test", 0, &rect(0., 2., 0., 1.), 0.2),
            prism(
                "b".into(),
                "mortar",
                "test",
                0,
                &rect(GRID / 4., 2.5, 1., 2.),
                0.2,
            ),
        ];
        conform_axis(&mut p);
    }
    #[test]
    fn solid_scene() {
        check(&scene(), false)
    }
    #[test]
    fn open_joints_without_core() {
        let p = scene();
        for i in 1..N {
            let l = polar((RI + RO) * 0.5, std::f64::consts::PI * i as f64 / N as f64);
            assert!(ray_z(
                p.iter().filter(|q| q.group == "arch" && q.kind != "mortar"),
                l[0],
                l[1]
            )
            .is_none());
        }
    }
    #[test]
    fn alternate_arch() {
        for (inner, outer, spring, sectors) in [(0.8, 1.05, 1.2, 9), (1.6, 1.95, 2.1, 17)] {
            let spec = ArchSpec {
                inner,
                outer,
                spring,
                sectors,
                half: 0.15,
                joint_angle: 0.004,
            };
            let mut p = vec![];
            arch(&mut p, spec);
            assert_eq!(p.len(), sectors * 2);
            for q in &p {
                q.audit();
            }
            for i in 1..sectors {
                let t = std::f64::consts::PI * i as f64 / sectors as f64;
                let q = spec.point((inner + outer) * 0.5, t);
                assert!(ray_z(p.iter(), q[0], q[1]).is_some());
                assert!(ray_z(p.iter().filter(|v| v.kind != "mortar"), q[0], q[1]).is_none());
                let q = spec.point(inner - 0.05, t);
                assert!(ray_z(p.iter(), q[0], q[1]).is_none());
            }
        }
    }
    #[test]
    fn scale_is_geometrical() {
        let mut base = vec![];
        arch(&mut base, STANDARD_ARCH);
        for factor in [0.5, 2.0] {
            let mut scaled = base.clone();
            for p in &mut scaled {
                for v in &mut p.vertices {
                    for x in v {
                        *x *= factor
                    }
                }
            }
            for (a, b) in base.iter().zip(&scaled) {
                let va = a.audit().0;
                let vb = b.audit().0;
                assert!((vb / va - factor * factor * factor).abs() < 1e-10);
            }
            for i in 1..N {
                let q = polar((RI + RO) * 0.5, std::f64::consts::PI * i as f64 / N as f64);
                let a = ray_z(base.iter(), q[0], q[1]).unwrap();
                let b = ray_z(scaled.iter(), q[0] * factor, q[1] * factor).unwrap();
                assert!((b - a * factor).abs() < 1e-10);
            }
        }
    }
}
