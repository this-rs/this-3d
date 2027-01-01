//! Meshes, and the few plain shapes that things are put together from.

use glam::{Mat3, Quat, Vec3};
use std::collections::HashMap;
use std::f32::consts::{PI, TAU};

/// The numbers of a vertex.
pub const STRIDE: usize = 10;

/// Triangles whose vertices hold ten numbers: place, normal, tint, weight. The tint multiplies the colour of the matter: shadow
/// of a hollow, tone of a stone, dirt. The weight says how much of the second surface covers this point (0 to 1); negative, it
/// is the same all over one stone and picks the piece of the surface that this stone shows, so that two neighbours never go on
/// into one another: whoever draws it shifts where the surface is read by `fract(weight * (97.3, 57.1, 131.7))`.
/// Per-triangle authored surface chart in metres. A wrap is a real
/// circumferential period of the swept chart; vertex IDs are still geometric.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MaterialChart {
    pub uv_m: [[f32; 2]; 3],
    pub grain: this_3d_mesh_edit::poly::metric_uv::Grain,
    pub wrap_m: Option<f32>,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mesh {
    pub vertices: Vec<f32>,
    pub indices: Vec<u32>,
    /// None for legacy primitives; explicitly authored charts must cover all triangles.
    pub material_chart: Option<Vec<MaterialChart>>,
    /// What time has laid over each vertex, water, soot or dirt (see [`crate::age`]): how much is left of the three parts of its colour, tint and all, then of its
    /// roughness. Of none, where time has not been worked out.
    pub over: Vec<[f32; 4]>,
}
impl Mesh {
    pub fn vertex(&mut self, p: Vec3, n: Vec3, c: Vec3, weight: f32) -> u32 {
        self.vertices
            .extend([p.x, p.y, p.z, n.x, n.y, n.z, c.x, c.y, c.z, weight]);
        self.count() - 1
    }
    /// How many vertices it has.
    pub fn count(&self) -> u32 {
        (self.vertices.len() / STRIDE) as u32
    }
    pub fn triangles(&self) -> usize {
        self.indices.len() / 3
    }
    pub fn place(&self, i: u32) -> Vec3 {
        Vec3::from_slice(&self.vertices[i as usize * STRIDE..])
    }
    /// The vertices and the indices it has now: from where `smooth` goes on.
    pub fn mark(&self) -> (u32, usize) {
        (self.count(), self.indices.len())
    }
    /// Works out again, from the faces, the normals of the vertices added since `(vertex, index)`.
    pub fn smooth(&mut self, (since, faces): (u32, usize)) {
        let mut sum = vec![Vec3::ZERO; self.count() as usize];
        for t in self.indices[faces..].as_chunks::<3>().0 {
            let (a, b, c) = (self.place(t[0]), self.place(t[1]), self.place(t[2]));
            for i in t {
                sum[*i as usize] += (b - a).cross(c - a);
            }
        }
        for i in since..self.count() {
            let k = i as usize * STRIDE + 3;
            self.vertices[k..k + 3]
                .copy_from_slice(&sum[i as usize].normalize_or(Vec3::Y).to_array());
        }
    }
}

/// The directions and the faces of a sphere with equal facets, divided `level` times.
pub fn icosphere(level: u32) -> (Vec<Vec3>, Vec<[u32; 3]>) {
    let t = (1.0 + 5f32.sqrt()) / 2.0;
    let mut p: Vec<Vec3> = [
        [-1.0, t, 0.0],
        [1.0, t, 0.0],
        [-1.0, -t, 0.0],
        [1.0, -t, 0.0],
        [0.0, -1.0, t],
        [0.0, 1.0, t],
        [0.0, -1.0, -t],
        [0.0, 1.0, -t],
        [t, 0.0, -1.0],
        [t, 0.0, 1.0],
        [-t, 0.0, -1.0],
        [-t, 0.0, 1.0],
    ]
    .iter()
    .map(|v| Vec3::from_array(*v).normalize())
    .collect();
    let mut f: Vec<[u32; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..level {
        let mut middles: HashMap<(u32, u32), u32> = HashMap::new();
        let mut next = Vec::with_capacity(f.len() * 4);
        for [a, b, c] in f {
            let mut middle = |a: u32, b: u32| {
                *middles.entry((a.min(b), a.max(b))).or_insert_with(|| {
                    p.push(((p[a as usize] + p[b as usize]) / 2.0).normalize());
                    p.len() as u32 - 1
                })
            };
            let (ab, bc, ca) = (middle(a, b), middle(b, c), middle(c, a));
            next.extend([[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]);
        }
        f = next;
    }
    (p, f)
}

/// A tube along a line: (centre, radius) for each ring. `tint` depends on how far along (0 to 1) and on the side.
pub fn tube(m: &mut Mesh, line: &[(Vec3, f32)], sides: u32, tint: &dyn Fn(f32, u32) -> f32) {
    let (base, n) = (m.count(), line.len());
    let mut a = Vec3::X;
    for (k, (c, r)) in line.iter().enumerate() {
        let t = (line[(k + 1).min(n - 1)].0 - line[k.saturating_sub(1)].0).normalize_or(Vec3::Y);
        // The frame follows the line without twisting.
        a = (a - t * a.dot(t)).normalize_or(t.cross(Vec3::Z).normalize_or(Vec3::X));
        let b = t.cross(a);
        for j in 0..=sides {
            let (s, co) = (j as f32 / sides as f32 * TAU).sin_cos();
            let d = a * co + b * s;
            m.vertex(
                *c + d * *r,
                d,
                Vec3::splat(tint(k as f32 / (n - 1) as f32, j % sides)),
                0.0,
            );
        }
    }
    for k in 0..n as u32 - 1 {
        for j in 0..sides {
            let (i, s) = (base + k * (sides + 1) + j, base + (k + 1) * (sides + 1) + j);
            m.indices.extend([i, i + 1, s, i + 1, s + 1, s]);
        }
    }
}

/// A shape before it is laid: places, normals, tints (none: white), faces.
#[derive(Debug, Clone, Default)]
pub struct Form {
    pub p: Vec<Vec3>,
    pub n: Vec<Vec3>,
    pub c: Vec<Vec3>,
    pub f: Vec<[u32; 3]>,
}
impl Form {
    fn s(&mut self, p: Vec3, n: Vec3) {
        self.p.push(p);
        self.n.push(n);
    }
    /// The normals of its faces, averaged at the vertices they share.
    pub fn smooth(mut self) -> Form {
        let mut n = vec![Vec3::ZERO; self.p.len()];
        for t in &self.f {
            let [a, b, c] = t.map(|i| self.p[i as usize]);
            let k = (b - a).cross(c - a);
            for i in t {
                n[*i as usize] += k;
            }
        }
        self.n = n.into_iter().map(|n| n.normalize_or(Vec3::Y)).collect();
        self
    }
    pub fn scaled(mut self, e: Vec3) -> Form {
        let inv = Vec3::ONE / e;
        for p in &mut self.p {
            *p *= e;
        }
        for n in &mut self.n {
            *n = (*n * inv).normalize_or(Vec3::Y);
        }
        self
    }
    pub fn rotated(mut self, q: Quat) -> Form {
        let m = Mat3::from_quat(q);
        for p in &mut self.p {
            *p = m * *p;
        }
        for n in &mut self.n {
            *n = m * *n;
        }
        self
    }
}

const FACES: [(Vec3, Vec3, Vec3); 6] = [
    (Vec3::X, Vec3::NEG_Z, Vec3::Y),
    (Vec3::NEG_X, Vec3::Z, Vec3::Y),
    (Vec3::Y, Vec3::X, Vec3::NEG_Z),
    (Vec3::NEG_Y, Vec3::X, Vec3::Z),
    (Vec3::Z, Vec3::X, Vec3::Y),
    (Vec3::NEG_Z, Vec3::NEG_X, Vec3::Y),
];
/// A cube of side one.
pub fn cube() -> Form {
    let mut f = Form::default();
    for (n, u, v) in FACES {
        let b = f.p.len() as u32;
        for (x, y) in [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
            f.s((n + u * (2.0 * x - 1.0) + v * (2.0 * y - 1.0)) * 0.5, n);
        }
        f.f.extend([[b, b + 1, b + 2], [b, b + 2, b + 3]]);
    }
    f
}
/// A box whose edges are softened over `r`.
pub fn soft_box(w: f32, h: f32, d: f32, r: f32) -> Form {
    let mut f = Form::default();
    let half = Vec3::new(w, h, d) * 0.5;
    let r = r.min(half.min_element());
    let core = half - r;
    for (n, u, v) in FACES {
        let b = f.p.len() as u32;
        for j in 0..4 {
            for i in 0..4 {
                let k = |i: i32| [-1.0, -1e-3, 1e-3, 1.0][i as usize];
                let c = n + u * k(i) + v * k(j);
                // (The borders lean at forty-five degrees: the neighbouring face reaches the same normal there.)
                let slope = Vec3::new(
                    if c.x.abs() > 0.5 { c.x } else { 0.0 },
                    if c.y.abs() > 0.5 { c.y } else { 0.0 },
                    if c.z.abs() > 0.5 { c.z } else { 0.0 },
                )
                .normalize();
                f.s(core * c.signum() + slope * r, slope);
            }
        }
        for j in 0..3 {
            for i in 0..3 {
                let a = b + j * 4 + i;
                f.f.extend([[a, a + 1, a + 5], [a, a + 5, a + 4]]);
            }
        }
    }
    f
}
/// A profile (radius, height) turned around y.
pub fn lathe(profile: &[[f32; 2]], n: u32) -> Form {
    let mut f = Form::default();
    let k = profile.len();
    let slope = |i: usize| {
        let (a, b) = (profile[i.saturating_sub(1)], profile[(i + 1).min(k - 1)]);
        glam::Vec2::new(b[1] - a[1], a[0] - b[0]).normalize_or(glam::Vec2::X)
    };
    for j in 0..=n {
        let (s, c) = (TAU * j as f32 / n as f32).sin_cos();
        for (i, [r, y]) in profile.iter().enumerate() {
            let q = slope(i);
            f.s(
                Vec3::new(r * s, *y, r * c),
                Vec3::new(q.x * s, q.y, q.x * c),
            );
        }
    }
    for j in 0..n {
        for i in 0..k as u32 - 1 {
            let (a, b) = (j * k as u32 + i, (j + 1) * k as u32 + i);
            f.f.extend([[a, b, b + 1], [a, b + 1, a + 1]]);
        }
    }
    f
}
pub fn sphere(l: u32, h: u32) -> Form {
    let profile: Vec<[f32; 2]> = (0..=h)
        .map(|i| {
            let a = PI * i as f32 / h as f32 - PI / 2.0;
            [a.cos().max(0.0), a.sin()]
        })
        .collect();
    let mut f = lathe(&profile, l);
    for (n, p) in f.n.iter_mut().zip(&f.p) {
        *n = p.normalize_or(Vec3::Y);
    }
    f
}
/// A torus in the plane xy.
pub fn torus(large: f32, small: f32, across: u32, n: u32) -> Form {
    let mut f = Form::default();
    for i in 0..=n {
        for j in 0..=across {
            let (a, b) = (TAU * i as f32 / n as f32, TAU * j as f32 / across as f32);
            let nn = Vec3::new(a.cos() * b.cos(), a.sin() * b.cos(), b.sin());
            f.s(Vec3::new(a.cos(), a.sin(), 0.0) * large + nn * small, nn);
        }
    }
    for i in 0..n {
        for j in 0..across {
            let (a, b) = (i * (across + 1) + j, (i + 1) * (across + 1) + j);
            f.f.extend([[a, b, b + 1], [a, b + 1, a + 1]]);
        }
    }
    f
}
