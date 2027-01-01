//! Measured books and furniture-surface contents. All visible solids are native
//! closed lofts, admitted by the same geometry contract as other places. The
//! shared constraint engine chooses dimensions/packing before any mesh exists.
//! Static support is an ideal rigid geometry and nominal uniform-density
//! equilibrium witness, not a material/friction simulation or renderer proof.
use crate::{
    design_choice::{ChoiceModel, Refusal, Resolved},
    dress::{Matter, Surface},
    shapes::{MaterialChart, Mesh},
};
use glam::{DVec3, Vec3};
use this_3d_generation::{
    Budget,
    native::{Topology, admit_metric_mesh},
};
use this_3d_mesh_edit::{
    Limits,
    poly::{metric_uv, primitives::coudre},
};

const BUDGET: Budget = Budget {
    conflicts: 60_000,
    decisions: 100_000,
    propagations: 10_000_000,
    steps: 20_000_000,
};
const H: [i32; 8] = [150, 170, 190, 210, 230, 250, 275, 300];
const D: [i32; 7] = [100, 115, 130, 145, 160, 180, 205];
const T: [i32; 6] = [18, 24, 30, 36, 42, 48];
const M: f64 = 0.001;
const C: f64 = 0.002;
const BEVEL: f64 = 0.0008;
const GAP: i32 = 2;
const TOL: f64 = 0.000003;
const UPRIGHT: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dims {
    pub height_mm: i32,
    pub depth_mm: i32,
    pub thickness_mm: i32,
}
impl Dims {
    fn valid(self) -> bool {
        (120..=360).contains(&self.height_mm)
            && (80..=250).contains(&self.depth_mm)
            && (12..=65).contains(&self.thickness_mm)
    }
    fn h(self) -> f64 {
        f64::from(self.height_mm) * M
    }
    fn d(self) -> f64 {
        f64::from(self.depth_mm) * M
    }
    fn t(self) -> f64 {
        f64::from(self.thickness_mm) * M
    }
    fn r(self) -> f64 {
        (self.t() * 0.22).clamp(0.003, 0.011)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Binding {
    Cloth,
    LeatherLike,
    Board,
}
#[derive(Clone, Debug)]
pub struct Part {
    pub id: String,
    pub mesh: Mesh,
    pub matter: Matter,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub min: [f64; 3],
    pub max: [f64; 3],
}
#[derive(Clone, Debug)]
pub struct Book {
    pub id: String,
    pub dims: Dims,
    pub parts: Vec<Part>,
}
impl Book {
    pub fn bounds(&self) -> Result<Bounds, String> {
        bounds(&self.parts)
    }
    /// Two material banks for many editable book instances. The original
    /// part meshes and their owner remain available. No triangles are removed;
    /// paper tone variations move to linear vertex tints, not new materials.
    pub fn coalesced(&self) -> Result<Vec<Part>, String> {
        let mut out = Vec::new();
        for signature in [false, true] {
            let group = self
                .parts
                .iter()
                .filter(|p| {
                    p.id.rsplit('/')
                        .next()
                        .is_some_and(|s| s.contains("signature"))
                        == signature
                })
                .collect::<Vec<_>>();
            if group.is_empty() {
                return Err("empty book material bank".into());
            }
            let mean = |m: Matter, k: usize| (m.colours[0][k] + m.colours[1][k]) * 0.5;
            let matter = group
                .iter()
                .max_by(|a, b| mean(a.matter, 0).total_cmp(&mean(b.matter, 0)))
                .unwrap()
                .matter;
            let mut mesh = Mesh::default();
            let charts = group[0].mesh.material_chart.is_some();
            if charts {
                mesh.material_chart = Some(Vec::new());
            }
            for p in group {
                let mut other = p.matter;
                other.colours = matter.colours;
                if other != matter
                    || p.mesh.material_chart.is_some() != charts
                    || !p.mesh.over.is_empty()
                {
                    return Err("incompatible material banks".into());
                }
                let base = mesh.count();
                for data in p.mesh.vertices.as_chunks::<{ crate::shapes::STRIDE }>().0 {
                    let mut data = data.to_vec();
                    for k in 0..3 {
                        let denom = mean(matter, k);
                        if denom <= 0. {
                            return Err("invalid paper tint basis".into());
                        }
                        data[6 + k] *= mean(p.matter, k) / denom;
                    }
                    mesh.vertices.extend(data);
                }
                mesh.indices.extend(p.mesh.indices.iter().map(|i| base + i));
                if let Some(chart) = &mut mesh.material_chart {
                    chart.extend_from_slice(p.mesh.material_chart.as_ref().unwrap());
                }
            }
            out.push(Part {
                id: part_id(&self.id, if signature { "paper-block" } else { "binding" }),
                mesh,
                matter,
            });
        }
        Ok(out)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ShelfBrief {
    /// Clear width between physical vertical sides; the right side must be
    /// present and rigid for the inclined terminal book to be supported.
    pub width_mm: i32,
    pub depth_mm: i32,
    pub height_mm: i32,
    pub right_wall: bool,
    pub minimum_fill_permille: i32,
    pub seed: u64,
}
#[derive(Clone, Debug)]
pub struct Shelf {
    pub books: Vec<Book>,
    pub witness: Resolved,
    pub lean_degrees: i32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StackBrief {
    pub width_mm: i32,
    pub depth_mm: i32,
    pub max_height_mm: i32,
    pub seed: u64,
}
#[derive(Clone, Debug)]
pub struct Stack {
    pub books: Vec<Book>,
    pub witness: Resolved,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OpenBrief {
    pub width_mm: i32,
    pub depth_mm: i32,
    pub margin_mm: i32,
    pub seed: u64,
}
#[derive(Clone, Debug)]
pub struct OpenBook {
    pub book: Book,
    pub witness: Resolved,
}

fn dims(v: &[i32]) -> Dims {
    Dims {
        thickness_mm: v[0],
        height_mm: v[1],
        depth_mm: v[2],
    }
}
fn domain() -> Vec<Vec<i32>> {
    vec![T.to_vec(), H.to_vec(), D.to_vec()]
}
fn bindings(i: usize) -> Binding {
    [Binding::Cloth, Binding::LeatherLike, Binding::Board][i % 3]
}
fn matter(b: Binding, tone: usize) -> Matter {
    let colors = [
        [0.13, 0.035, 0.027],
        [0.036, 0.077, 0.053],
        [0.045, 0.073, 0.125],
        [0.22, 0.13, 0.053],
        [0.11, 0.061, 0.128],
        [0.17, 0.16, 0.14],
    ];
    let a = colors[tone % colors.len()];
    let mut m = Matter::plain(a, a.map(|x| x * 1.12));
    match b {
        Binding::Cloth => m.roughness = 0.91,
        Binding::LeatherLike => {
            m.roughness = 0.57;
            m.varnish = 0.12;
        }
        Binding::Board => m.roughness = 0.78,
    };
    m.of(
        match b {
            Binding::Cloth => Surface::BookCloth,
            Binding::LeatherLike => Surface::BookLeather,
            Binding::Board => Surface::BookBoard,
        },
        0.04,
    )
}
fn paper(i: usize) -> Matter {
    let s = [0.78, 0.81, 0.75, 0.83][i % 4];
    let mut m = Matter::plain([s, s * 0.94, s * 0.82], [s * 0.97, s * 0.91, s * 0.79]);
    m.roughness = 0.97;
    m.of(Surface::Paper, 0.04)
}
/// Native actual profile loft: preserve all geometric vertices/triangles.
fn loft(
    id: String,
    rings: [Vec<[f64; 3]>; 2],
    matter: Matter,
    smooth: bool,
) -> Result<Part, String> {
    let mut p = coudre(&rings, false, true);
    let (charts, quality) =
        metric_uv::sweep(&mut p, rings[0].len()).map_err(|e| format!("{id}: {e}"))?;
    let admitted = admit_metric_mesh(
        &p,
        &charts,
        quality,
        Topology::ClosedPositiveVolume,
        Limits::default(),
    )
    .map_err(|e| format!("{id}: {e}"))?;
    let native = admitted.triangles();
    let mut mesh = Mesh::default();
    let normals = p.normales_des_sommets(None);
    // Keep source vertices for smooth curvature. For planar/edge profiles
    // use source triangles with real face normals (split visual vertices only).
    if smooth {
        for (&q, &n) in p.positions.iter().zip(&normals) {
            mesh.vertex(
                Vec3::from_array(q.map(|v| v as f32)),
                Vec3::from_array(n.map(|v| v as f32)),
                Vec3::ONE,
                0.,
            );
        }
        for f in &native.faces {
            mesh.indices.extend(f.vertices);
        }
    } else {
        for f in &native.faces {
            let [a, b, c] = f
                .vertices
                .map(|i| Vec3::from_array(native.positions[i as usize].map(|v| v as f32)));
            let n = (b - a).cross(c - a).normalize();
            if !n.is_finite() {
                return Err(format!("{id}: degenerate physical face"));
            }
            let tri = [a, b, c].map(|q| mesh.vertex(q, n, Vec3::ONE, 0.));
            mesh.indices.extend(tri);
        }
    }
    let tags = admitted.chart_tags().ok_or("missing book metric chart")?;
    mesh.material_chart = Some(
        native
            .faces
            .iter()
            .zip(tags)
            .map(|(f, tag)| MaterialChart {
                uv_m: f
                    .uv
                    .expect("admitted metric face")
                    .map(|q| q.map(|v| v as f32)),
                grain: tag.grain,
                wrap_m: tag.wrap_m.map(|v| v as f32),
            })
            .collect(),
    );
    Ok(Part { id, mesh, matter })
}
fn prism(
    id: String,
    profile: &[[f64; 2]],
    axis: usize,
    a: f64,
    b: f64,
    matter: Matter,
    smooth: bool,
) -> Result<Part, String> {
    let ring = |v: f64| {
        profile
            .iter()
            .map(|q| match axis {
                0 => [v, q[0], q[1]],
                1 => [q[0], v, q[1]],
                _ => [q[0], q[1], v],
            })
            .collect::<Vec<_>>()
    };
    loft(id, [ring(a), ring(b)], matter, smooth)
}
fn cover_profile(h: f64, r: f64, d: f64) -> [[f64; 2]; 6] {
    [
        [0., r],
        [0., d - BEVEL],
        [BEVEL, d],
        [h - BEVEL, d],
        [h, d - BEVEL],
        [h, r],
    ]
}
fn part_id(id: &str, part: &str) -> String {
    format!("{id}/{part}")
}
/// Actual closed book, spine front at z=0, thickness along x, y up, no
/// artificial whole-box proxy. Cover boards, rounded spine and touching
/// paper signatures are editable individual native meshes.
pub fn closed(id: &str, d: Dims, b: Binding, tone: usize) -> Result<Book, String> {
    if id.is_empty() || !d.valid() {
        return Err("invalid closed book dimensions or identity".into());
    }
    let (h, z, t, r) = (d.h(), d.d(), d.t(), d.r());
    let cover = matter(b, tone);
    let profile = cover_profile(h, r, z);
    let mut parts = vec![
        prism(part_id(id, "cover-front"), &profile, 0, 0., C, cover, false)?,
        prism(
            part_id(id, "cover-back"),
            &profile,
            0,
            t - C,
            t,
            cover,
            false,
        )?,
    ];
    let curve = (0..=24)
        .map(|i| {
            let angle = std::f64::consts::PI * i as f64 / 24.;
            let x = 0.5 * t * (1. - angle.cos());
            let zz = if i == 0 || i == 24 {
                r
            } else {
                r * (1. - angle.sin())
            };
            [x, zz]
        })
        .collect::<Vec<_>>();
    parts.push(prism(
        part_id(id, "round-spine"),
        &curve,
        1,
        0.,
        h,
        cover,
        true,
    )?);
    let count = (d.thickness_mm / 2).clamp(8, 24) as usize;
    for i in 0..count {
        let a = C + (t - 2. * C) * i as f64 / count as f64;
        let bb = C + (t - 2. * C) * (i + 1) as f64 / count as f64;
        // Real signature edge relief up to 0.6mm; contiguous in x.
        let fore = z - 0.002 - 0.00015 * ((i * 7 + tone) % 5) as f64;
        let profile = [[C, r], [C, fore], [h - C, fore], [h - C, r]];
        parts.push(prism(
            part_id(id, &format!("paper-signature-{i:02}")),
            &profile,
            0,
            a,
            bb,
            paper(i + tone),
            false,
        )?);
    }
    let book = Book {
        id: id.into(),
        dims: d,
        parts,
    };
    let ext = book.bounds()?;
    if (0..3).any(|k| ext.min[k].abs() > TOL || (ext.max[k] - [t, h, z][k]).abs() > TOL) {
        return Err("closed book geometry exceeds source dimensions".into());
    }
    Ok(book)
}
fn bounds(parts: &[Part]) -> Result<Bounds, String> {
    let (mut lo, mut hi) = (DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY));
    for part in parts {
        if part.mesh.count() == 0
            || part.mesh.indices.len() % 3 != 0
            || part.mesh.indices.iter().any(|&i| i >= part.mesh.count())
        {
            return Err("invalid book surface".into());
        }
        for i in 0..part.mesh.count() {
            let p = part.mesh.place(i).as_dvec3();
            lo = lo.min(p);
            hi = hi.max(p);
        }
    }
    if !lo.is_finite() || !hi.is_finite() || !(hi - lo).cmpgt(DVec3::ZERO).all() {
        return Err("empty/nonfinite book geometry".into());
    }
    Ok(Bounds {
        min: lo.to_array(),
        max: hi.to_array(),
    })
}
fn transform(book: &mut Book, angle: f64, shift: DVec3) {
    let (s, c) = angle.sin_cos();
    let rot = |p: DVec3| DVec3::new(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
    for part in &mut book.parts {
        for data in part
            .mesh
            .vertices
            .as_chunks_mut::<{ crate::shapes::STRIDE }>()
            .0
        {
            let p = rot(DVec3::new(data[0] as f64, data[1] as f64, data[2] as f64)) + shift;
            let n = rot(DVec3::new(data[3] as f64, data[4] as f64, data[5] as f64));
            data[..3].copy_from_slice(&p.to_array().map(|x| x as f32));
            data[3..6].copy_from_slice(&n.to_array().map(|x| x as f32));
        }
    }
}
fn centroid(b: &Book) -> Result<DVec3, String> {
    let origin = DVec3::from_array(b.bounds()?.min);
    let (mut vol, mut moment) = (0., DVec3::ZERO);
    for p in &b.parts {
        for f in p.mesh.indices.as_chunks::<3>().0 {
            let [a, b, c] = [f[0], f[1], f[2]].map(|i| p.mesh.place(i).as_dvec3() - origin);
            let v = a.dot(b.cross(c)) / 6.;
            vol += v;
            moment += (a + b + c) * (v * 0.25);
        }
    }
    if !vol.is_finite() || vol <= 0. || !moment.is_finite() {
        return Err("invalid nominal book volume".into());
    }
    Ok(origin + moment / vol)
}
fn part_points(p: &Part) -> impl Iterator<Item = DVec3> + '_ {
    (0..p.mesh.count()).map(|i| p.mesh.place(i).as_dvec3())
}
fn book_part<'a>(book: &'a Book, name: &str) -> Result<&'a Part, String> {
    book.parts
        .iter()
        .find(|p| p.id.rsplit('/').next() == Some(name))
        .ok_or_else(|| format!("missing physical book part {name}"))
}
/// Conservative rectangle on the real flat cover contact face.
fn flat_bearing(p: &Part, y: f64) -> Result<([f64; 2], [f64; 2]), String> {
    let points: Vec<_> = part_points(p).filter(|p| (p.y - y).abs() <= TOL).collect();
    if points.len() < 3 {
        return Err("no source flat bearing face".into());
    }
    let (a, b) = points.into_iter().fold(
        (
            glam::DVec2::splat(f64::INFINITY),
            glam::DVec2::splat(f64::NEG_INFINITY),
        ),
        |(lo, hi), p| {
            let q = glam::DVec2::new(p.x, p.z);
            (lo.min(q), hi.max(q))
        },
    );
    if !(b - a).cmpgt(glam::DVec2::ZERO).all() {
        return Err("zero source bearing area".into());
    }
    Ok((a.to_array(), b.to_array()))
}
/// Actual height at each native profile station/edge. Adjacent extruded
/// signatures share every interface edge and its linear interior exactly.
fn page_columns(p: &Part) -> std::collections::BTreeMap<(u32, u32), (f64, f64)> {
    let mut m = std::collections::BTreeMap::new();
    for p in part_points(p) {
        let key = ((p.x as f32).to_bits(), (p.z as f32).to_bits());
        let y = m.entry(key).or_insert((f64::INFINITY, f64::NEG_INFINITY));
        y.0 = y.0.min(p.y);
        y.1 = y.1.max(p.y);
    }
    m
}
fn points(b: &Book) -> impl Iterator<Item = DVec3> + '_ {
    b.parts
        .iter()
        .flat_map(|p| (0..p.mesh.count()).map(|i| p.mesh.place(i).as_dvec3()))
}
fn solve(m: &ChoiceModel, w: &[i32], seed: u64) -> Result<Resolved, Refusal> {
    let out = m.resolve(w, seed, BUDGET)?;
    m.verify(&out)?;
    Ok(out)
}
fn extent(t: i32, h: i32, a: i32) -> (f64, f64) {
    let (s, c) = (a as f64).to_radians().sin_cos();
    (t as f64 * c + h as f64 * s, h as f64 * c + t as f64 * s)
}
fn prefix(n: usize) -> Vec<i32> {
    (0..=5 * n)
        .map(|k| GAP + n as i32 * (18 + GAP) + 6 * k as i32)
        .collect()
}
fn want(i: usize, seed: u64) -> [i32; 3] {
    let s = (seed % 17) as usize;
    [
        T[(s + 3 * i) % T.len()],
        H[(s + 5 * i) % H.len()],
        D[(s + 2 * i) % D.len()],
    ]
}
/// A six-book row. The first five books choose height, depth, thickness and
/// cumulative occupied shelf position jointly; the terminal book also chooses
/// a physical lean angle. Prefix variables are exact integer sums, not a list
/// of complete arrangements.
pub fn shelf(id: &str, b: ShelfBrief) -> Result<Shelf, String> {
    if id.is_empty()
        || !b.right_wall
        || !(140..=600).contains(&b.width_mm)
        || !(110..=300).contains(&b.depth_mm)
        || !(160..=400).contains(&b.height_mm)
        || !(0..=950).contains(&b.minimum_fill_permille)
    {
        return Err("invalid shelf or absent right support".into());
    }
    let mut domains = Vec::new();
    let mut preferred = Vec::new();
    for i in 0..UPRIGHT {
        domains.extend(domain());
        domains.push(prefix(i + 1));
        preferred.extend(want(i, b.seed));
        preferred.push(GAP + (i as i32 + 1) * (36 + GAP));
    }
    domains.extend(domain());
    domains.push(vec![7, 9, 11, 13, 15]);
    preferred.extend(want(UPRIGHT, b.seed));
    preferred.push(11);
    let mut model = ChoiceModel::new(domains).map_err(|e| format!("{e:?}"))?;
    for i in 0..=UPRIGHT {
        let k = 4 * i;
        model
            .require(&[k + 2], |v| v[0] + 2 * GAP <= b.depth_mm)
            .map_err(|e| format!("{e:?}"))?;
        if i < UPRIGHT {
            model
                .require(&[k + 1], |v| v[0] <= b.height_mm)
                .map_err(|e| format!("{e:?}"))?;
            if i == 0 {
                model
                    .require(&[k, k + 3], |v| v[1] == 2 * GAP + v[0])
                    .map_err(|e| format!("{e:?}"))?;
            } else {
                model
                    .require(&[k - 1, k, k + 3], |v| v[2] == v[0] + v[1] + GAP)
                    .map_err(|e| format!("{e:?}"))?;
            }
        }
        if i > 0 {
            model
                .require(&[k - 3, k + 1], |v| v[0] != v[1])
                .map_err(|e| format!("{e:?}"))?;
            model
                .require(&[k - 4, k], |v| v[0] != v[1])
                .map_err(|e| format!("{e:?}"))?;
        }
    }
    let k = 4 * UPRIGHT;
    model
        .require(&[k, k + 1, k + 3], |v| {
            let (_, h) = extent(v[0], v[1], v[2]);
            let (s, c) = (v[2] as f64).to_radians().sin_cos();
            // Nominal centre of mass on the wall side of bottom bearing edge.
            h <= b.height_mm as f64 && v[1] as f64 * s > v[0] as f64 * c + 6.
        })
        .map_err(|e| format!("{e:?}"))?;
    model
        .require(&[k - 1, k, k + 1, k + 3], |v| {
            let (w, _) = extent(v[1], v[2], v[3]);
            v[0] as f64 + w + GAP as f64 <= b.width_mm as f64
                && (v[0] as f64 - (UPRIGHT as f64 + 1.) * GAP as f64 + w) * 1000.
                    >= b.width_mm as f64 * b.minimum_fill_permille as f64
        })
        .map_err(|e| format!("{e:?}"))?;
    let result = solve(&model, &preferred, b.seed).map_err(|e| format!("shelf: {e:?}"))?;
    let mut books = Vec::new();
    let mut x = GAP as f64 * M;
    for i in 0..UPRIGHT {
        let d = dims(&result.values[i * 4..]);
        let mut book = closed(
            &format!("{id}/book-{i}"),
            d,
            bindings(i),
            i + (b.seed % 6) as usize,
        )?;
        transform(&mut book, 0., DVec3::new(x, 0., GAP as f64 * M));
        books.push(book);
        x = result.values[i * 4 + 3] as f64 * M;
    }
    let d = dims(&result.values[k..]);
    let a = result.values[k + 3];
    let angle = (a as f64).to_radians();
    let (w, _) = extent(d.thickness_mm, d.height_mm, a);
    let mut book = closed(
        &format!("{id}/book-{UPRIGHT}"),
        d,
        bindings(UPRIGHT),
        (b.seed % 6) as usize + UPRIGHT,
    )?;
    transform(
        &mut book,
        -angle,
        DVec3::new(
            (b.width_mm as f64 - w) * M,
            d.t() * angle.sin(),
            GAP as f64 * M,
        ),
    );
    books.push(book);
    let shelf = Shelf {
        books,
        witness: result,
        lean_degrees: a,
    };
    verify_shelf(&shelf, b)?;
    Ok(shelf)
}
/// Independent actual visible bounds and nominal rigid support check, not the
/// solver's nominal prefix or per-object stored dimensions.
pub fn verify_shelf(s: &Shelf, b: ShelfBrief) -> Result<(), String> {
    if !b.right_wall || s.books.len() != UPRIGHT + 1 {
        return Err("missing shelf support or book".into());
    }
    let mut last = 0.;
    let mut sum = 0.;
    for book in &s.books {
        let e = book.bounds()?;
        if e.min[0] < last + f64::from(GAP) * M - TOL
            || e.min[1].abs() > TOL
            || e.min[2] < -TOL
            || e.max[0] > b.width_mm as f64 * M + TOL
            || e.max[1] > b.height_mm as f64 * M + TOL
            || e.max[2] > b.depth_mm as f64 * M + TOL
        {
            return Err("shelf overlap, floating book or clearance".into());
        }
        sum += e.max[0] - e.min[0];
        last = e.max[0];
    }
    if sum + TOL < b.width_mm as f64 * M * b.minimum_fill_permille as f64 / 1000. {
        return Err("actual occupied width below brief".into());
    }
    let book = s.books.last().unwrap();
    let e = book.bounds()?;
    let wall = b.width_mm as f64 * M;
    if (e.max[0] - wall).abs() > TOL {
        return Err("lean leaves right wall".into());
    }
    let floor: Vec<_> = points(book).filter(|p| p.y.abs() <= TOL).collect();
    let bearing = floor.iter().map(|p| p.x).fold(f64::NEG_INFINITY, f64::max);
    let wall_y = points(book)
        .filter(|p| (p.x - wall).abs() <= TOL)
        .map(|p| p.y)
        .fold(0., f64::max);
    let com = centroid(book)?;
    let (zlo, zhi) = floor
        .iter()
        .map(|p| p.z)
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), z| {
            (a.min(z), b.max(z))
        });
    let friction = (com.x - bearing) / wall_y;
    // Rigid nominal equilibrium: floor and vertical-wall reactions with
    // assumed minimal floor friction <=0.3. Never claim actual load strength.
    if !friction.is_finite()
        || !(0.0..=0.3).contains(&friction)
        || wall_y <= 0.
        || com.z < zlo - TOL
        || com.z > zhi + TOL
    {
        return Err("lean has no nominal equilibrium witness".into());
    }
    Ok(())
}
/// Three actual closed books, broad-side down, each fully over the lower
/// book's flat cover region rather than over its curved spine or empty edge.
pub fn stack(id: &str, b: StackBrief) -> Result<Stack, String> {
    if id.is_empty() || b.width_mm <= 0 || b.depth_mm <= 0 || b.max_height_mm <= 0 {
        return Err("invalid stack brief".into());
    }
    let mut domains = Vec::new();
    for _ in 0..3 {
        domains.extend(domain());
    }
    let mut m = ChoiceModel::new(domains).map_err(|e| format!("{e:?}"))?;
    m.require(&[1, 2], |v| {
        v[0] + 2 * GAP <= b.width_mm && v[1] + 2 * GAP <= b.depth_mm
    })
    .map_err(|e| format!("{e:?}"))?;
    m.require(&[0, 3, 6], |v| v.iter().sum::<i32>() <= b.max_height_mm)
        .map_err(|e| format!("{e:?}"))?;
    for k in [3, 6] {
        m.require(&[k - 2, k + 1], |v| v[1] + 2 * GAP <= v[0])
            .map_err(|e| format!("{e:?}"))?;
        m.require(&[k - 1, k + 2, k - 3], |v| {
            v[1] + 2 * GAP + ((v[2] as f64 * 0.22).ceil() as i32) + 2 <= v[0]
        })
        .map_err(|e| format!("{e:?}"))?;
    }
    let pref = [36, 275, 205, 30, 230, 160, 24, 190, 130];
    let witness = solve(&m, &pref, b.seed).map_err(|e| format!("stack: {e:?}"))?;
    let mut books: Vec<Book> = Vec::new();
    let mut atop = 0.;
    let (mut cx, mut cz) = (b.width_mm as f64 * M / 2., b.depth_mm as f64 * M / 2.);
    for i in 0..3 {
        let d = dims(&witness.values[i * 3..]);
        if let Some(prev) = books.last() {
            let ext = prev.bounds()?;
            cx = (ext.min[0] + ext.max[0]) / 2.;
            cz = (ext.min[2] + prev.dims.r() + ext.max[2] - BEVEL) / 2.;
        }
        let mut book = closed(
            &format!("{id}/book-{i}"),
            d,
            bindings(i),
            i + (b.seed % 6) as usize,
        )?;
        transform(
            &mut book,
            -std::f64::consts::FRAC_PI_2,
            DVec3::new(cx - d.h() / 2., atop + d.t(), cz - d.d() / 2.),
        );
        atop += d.t();
        books.push(book);
    }
    let stack = Stack { books, witness };
    verify_stack(&stack, b)?;
    Ok(stack)
}
pub fn verify_stack(s: &Stack, b: StackBrief) -> Result<(), String> {
    if s.books.len() != 3 {
        return Err("stack count".into());
    }
    let mut below: Option<(&Book, Bounds)> = None;
    for book in &s.books {
        let e = book.bounds()?;
        if e.min[0] < -TOL
            || e.min[2] < -TOL
            || e.max[0] > b.width_mm as f64 * M + TOL
            || e.max[2] > b.depth_mm as f64 * M + TOL
            || e.max[1] > b.max_height_mm as f64 * M + TOL
        {
            return Err("stack leaves table envelope".into());
        }
        if let Some((prev, p)) = below {
            let (lo, hi) = flat_bearing(book_part(prev, "cover-front")?, p.max[1])?;
            if (e.min[1] - p.max[1]).abs() > TOL
                || e.min[0] < lo[0] + BEVEL - TOL
                || e.max[0] > hi[0] - BEVEL + TOL
                || e.min[2] < lo[1] - TOL
                || e.max[2] > hi[1] - BEVEL + TOL
            {
                return Err("unsupported stacked book or overlap".into());
            }
        } else if e.min[1].abs() > TOL {
            return Err("floating stack".into());
        }
        below = Some((book, e));
    }
    Ok(())
}
/// Open book on a specified table region: two real curved, layered page
/// blocks and bound boards; the visible top surface is not a flat white box.
pub fn open(id: &str, b: OpenBrief) -> Result<OpenBook, String> {
    if id.is_empty() || b.margin_mm < 0 || b.width_mm <= 0 || b.depth_mm <= 0 {
        return Err("invalid table book brief".into());
    }
    let mut m = ChoiceModel::new(domain()).map_err(|e| format!("{e:?}"))?;
    m.require(&[1, 2], |v| {
        v[0] + 2 * b.margin_mm <= b.depth_mm && 2 * v[1] + 2 * b.margin_mm <= b.width_mm
    })
    .map_err(|e| format!("{e:?}"))?;
    let witness = solve(&m, &[30, 230, 150], b.seed).map_err(|e| format!("open: {e:?}"))?;
    let d = dims(&witness.values);
    let z = d.h();
    let w = d.d();
    let g = 0.002;
    let cover = matter(bindings((b.seed % 3) as usize), (b.seed % 6) as usize);
    let mut parts = Vec::new();
    for (name, l, r) in [
        ("left-board", -w, -g),
        ("hinge", -g, g),
        ("right-board", g, w),
    ] {
        let profile = [[l, 0.], [r, 0.], [r, C], [l, C]];
        parts.push(prism(part_id(id, name), &profile, 2, 0., z, cover, false)?);
    }
    let n = (d.thickness_mm / 4).clamp(6, 16) as usize;
    let h = (d.t() - 2. * C) * 0.5;
    for (name, side) in [("left", -1.), ("right", 1.)] {
        for i in 0..n {
            let profile_at = |k: usize, f: f64| {
                let u = k as f64 / 12.;
                let x = g + (w - 0.002 - g) * u;
                // Lower gutter; broad paper arch, then slightly lifted edge.
                let arch = 0.52 + 0.32 * (std::f64::consts::PI * u).sin() + 0.18 * u;
                [side * x, C + f * h * arch]
            };
            let mut profile = (0..=12)
                .map(|k| profile_at(k, i as f64 / n as f64))
                .collect::<Vec<_>>();
            profile.extend(
                (0..=12)
                    .rev()
                    .map(|k| profile_at(k, (i + 1) as f64 / n as f64)),
            );
            parts.push(prism(
                part_id(id, &format!("{name}-signature-{i:02}")),
                &profile,
                2,
                C,
                z - C,
                paper(i),
                i + 1 == n,
            )?);
        }
    }
    let mut book = Book {
        id: id.into(),
        dims: d,
        parts,
    };
    transform(
        &mut book,
        0.,
        DVec3::new(
            b.width_mm as f64 * M / 2.,
            0.,
            (b.depth_mm as f64 * M - z) / 2.,
        ),
    );
    let out = OpenBook { book, witness };
    verify_open(&out, b)?;
    Ok(out)
}
pub fn verify_open(o: &OpenBook, b: OpenBrief) -> Result<(), String> {
    let e = o.book.bounds()?;
    let margin = b.margin_mm as f64 * M;
    if e.min[1].abs() > TOL
        || e.min[0] < margin - TOL
        || e.min[2] < margin - TOL
        || e.max[0] > b.width_mm as f64 * M - margin + TOL
        || e.max[2] > b.depth_mm as f64 * M - margin + TOL
    {
        return Err("open book leaves supported table region".into());
    }
    for name in ["left-board", "hinge", "right-board"] {
        flat_bearing(book_part(&o.book, name)?, 0.)?;
    }
    for side in ["left", "right"] {
        let cover = book_part(&o.book, &format!("{side}-board"))?;
        let cover_top = part_points(cover).map(|p| p.y).fold(0., f64::max);
        let (lo, hi) = flat_bearing(cover, cover_top)?;
        let signatures = o
            .book
            .parts
            .iter()
            .filter(|p| {
                p.id.rsplit('/')
                    .next()
                    .is_some_and(|s| s.starts_with(&format!("{side}-signature-")))
            })
            .collect::<Vec<_>>();
        if signatures.len() < 2 {
            return Err("missing actual curved page layers".into());
        }
        let mut previous: Option<std::collections::BTreeMap<(u32, u32), (f64, f64)>> = None;
        for layer in signatures {
            let columns = page_columns(layer);
            if columns.is_empty() {
                return Err("missing paper profiles".into());
            }
            for (&(x, z), &(low, high)) in &columns {
                let x = f64::from(f32::from_bits(x));
                let z = f64::from(f32::from_bits(z));
                if x < lo[0] - TOL
                    || x > hi[0] + TOL
                    || z < lo[1] - TOL
                    || z > hi[1] + TOL
                    || high.partial_cmp(&low) != Some(std::cmp::Ordering::Greater)
                {
                    return Err("unsupported/open paper column".into());
                }
                if let Some(old) = &previous {
                    let upper = old
                        .get(&((x as f32).to_bits(), (z as f32).to_bits()))
                        .ok_or("paper interfaces have different sampling")?
                        .1;
                    if (low - upper).abs() > TOL || old.len() != columns.len() {
                        return Err("paper interface gap or overlap".into());
                    }
                } else if (low - cover_top).abs() > TOL {
                    return Err("paper block floats over cover".into());
                }
            }
            previous = Some(columns);
        }
        let top = previous
            .unwrap()
            .values()
            .map(|(_, high)| *high)
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), y| {
                (a.min(y), b.max(y))
            });
        if top.1 - top.0 < 0.002 {
            return Err("flat actual open page surface".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_shelf_and_mutants() {
        for seed in [2, 17] {
            let b = ShelfBrief {
                width_mm: 330,
                depth_mm: 245,
                height_mm: 320,
                right_wall: true,
                minimum_fill_permille: 700,
                seed,
            };
            let s = shelf("rack", b).unwrap();
            assert!(s.books.iter().all(|b| b.parts.len() >= 11));
            eprintln!(
                "shelf fill/degrees {:?} {}",
                s.books
                    .iter()
                    .map(|b| b.bounds().unwrap())
                    .collect::<Vec<_>>(),
                s.lean_degrees
            );
            let heights = s
                .books
                .iter()
                .map(|b| b.dims.height_mm)
                .collect::<std::collections::BTreeSet<_>>();
            assert!(heights.len() > 1);
            let mut broken = s.clone();
            transform(&mut broken.books[1], 0., DVec3::new(-0.02, 0., 0.));
            assert!(verify_shelf(&broken, b).is_err());
            let mut floating = s.clone();
            transform(
                floating.books.last_mut().unwrap(),
                0.,
                DVec3::new(-0.001, 0.002, 0.),
            );
            assert!(verify_shelf(&floating, b).is_err());
            assert!(
                shelf(
                    "rack",
                    ShelfBrief {
                        right_wall: false,
                        ..b
                    }
                )
                .is_err()
            );
            assert!(
                shelf(
                    "rack",
                    ShelfBrief {
                        width_mm: 140,
                        minimum_fill_permille: 900,
                        ..b
                    }
                )
                .is_err()
            );
        }
    }
    #[test]
    fn bank_keeps_source_triangle_and_tint_equivalence() {
        let b = closed(
            "asset",
            Dims {
                height_mm: 230,
                depth_mm: 145,
                thickness_mm: 30,
            },
            Binding::Cloth,
            2,
        )
        .unwrap();
        let banks = b.coalesced().unwrap();
        assert_eq!(banks.len(), 2);
        for (i, bank) in banks.iter().enumerate() {
            let src = b
                .parts
                .iter()
                .filter(|p| {
                    p.id.rsplit('/')
                        .next()
                        .is_some_and(|s| s.contains("signature"))
                        == (i == 1)
                })
                .collect::<Vec<_>>();
            let source_charts: Vec<_> = src
                .iter()
                .flat_map(|p| p.mesh.material_chart.as_ref().unwrap().iter().copied())
                .collect();
            assert_eq!(bank.mesh.material_chart.as_ref().unwrap(), &source_charts);
            assert_eq!(
                bank.mesh.triangles(),
                src.iter().map(|p| p.mesh.triangles()).sum::<usize>()
            );
            let mut offset = 0usize;
            for part in src {
                for j in 0..part.mesh.indices.len() {
                    let a = part.mesh.indices[j] as usize * crate::shapes::STRIDE;
                    let k = bank.mesh.indices[offset + j] as usize * crate::shapes::STRIDE;
                    assert_eq!(&part.mesh.vertices[a..a + 6], &bank.mesh.vertices[k..k + 6]);
                    for c in 0..3 {
                        let src = (part.matter.colours[0][c] + part.matter.colours[1][c])
                            * 0.5
                            * part.mesh.vertices[a + 6 + c];
                        let got = (bank.matter.colours[0][c] + bank.matter.colours[1][c])
                            * 0.5
                            * bank.mesh.vertices[k + 6 + c];
                        assert!((src - got).abs() < 2e-7);
                    }
                }
                offset += part.mesh.indices.len();
            }
        }
        assert_eq!(bounds(&banks).unwrap(), b.bounds().unwrap());
    }
    #[test]
    fn actual_book_glb_has_cached_pbr_metric_charts_and_exact_triangles() {
        use crate::dress::{Dressing, Part as DressPart, Seen, Spot, Stand};
        let d = Dims {
            height_mm: 230,
            depth_mm: 145,
            thickness_mm: 30,
        };
        let open = open(
            "reading",
            OpenBrief {
                width_mm: 400,
                depth_mm: 280,
                margin_mm: 15,
                seed: 5,
            },
        )
        .unwrap();
        let mut books = vec![open.book];
        for (i, binding) in [Binding::Cloth, Binding::LeatherLike, Binding::Board]
            .into_iter()
            .enumerate()
        {
            books.push(closed(&format!("closed-{i}"), d, binding, i).unwrap());
        }
        let mut dressing = Dressing::default();
        let mut labels = Vec::new();
        let mut source = Vec::new();
        let canonical = |t: [[f32; 3]; 3]| {
            let t = t.map(|p| p.map(|v| if v == 0. { 0 } else { v.to_bits() }));
            let i = (0..3).min_by_key(|&i| t[i]).unwrap();
            [t[i], t[(i + 1) % 3], t[(i + 2) % 3]]
        };
        for b in books {
            for p in b.coalesced().unwrap() {
                for f in p.mesh.indices.as_chunks::<3>().0 {
                    source.push(canonical(
                        [f[0], f[1], f[2]].map(|i| p.mesh.place(i).to_array()),
                    ));
                }
                labels.push(p.id);
                let index = dressing.parts.len();
                dressing.parts.push(DressPart {
                    mesh: p.mesh,
                    matter: p.matter,
                });
                dressing.stands.push(Stand {
                    part: index,
                    spots: vec![Spot {
                        p: Vec3::ZERO,
                        turn: 0.,
                        scale: Vec3::ONE,
                        tone: 0.,
                    }],
                    shadow: true,
                    range: [0., 200.],
                    seen: Seen::Always,
                });
            }
        }
        let bytes =
            crate::glb::write_labeled(&dressing, crate::glb::View::Inside, 128, &labels).unwrap();
        let long = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        let json: serde_json::Value = serde_json::from_slice(&bytes[20..20 + long]).unwrap();
        let mats = json["materials"].as_array().unwrap();
        assert!(mats.len() <= 16);
        assert!(mats.iter().all(|m| m["normalTexture"]["index"].is_number()
            && m["pbrMetallicRoughness"]["baseColorTexture"]["index"].is_number()
            && m["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"].is_number()
            && m["extras"]["metric_chart"] == true));
        assert_eq!(
            json["images"].as_array().unwrap().len(),
            12,
            "four cached actual three-map finishes"
        );
        let read = this_3d_clusters::glb::read(&bytes).unwrap();
        assert_eq!(read.pictures.len(), 4);
        assert!(
            read.pictures
                .iter()
                .all(|p| p.bumps.iter().any(|n| n[0] != 128 || n[1] != 128))
        );
        let mut actual = read
            .triangles
            .iter()
            .map(|t| canonical(t.map(|i| read.positions[i as usize])))
            .collect::<Vec<_>>();
        source.sort_unstable();
        actual.sort_unstable();
        assert_eq!(source, actual);
        let mut bad = dressing.clone();
        bad.parts[0].mesh.material_chart = None;
        assert!(crate::glb::write_labeled(&bad, crate::glb::View::Inside, 128, &labels).is_err());
        let mut bad = dressing.clone();
        bad.stands[0].spots[0].scale = Vec3::splat(1.1);
        assert!(crate::glb::write_labeled(&bad, crate::glb::View::Inside, 128, &labels).is_err());
        // Shared native templates with many real instance nodes, not one
        // material bank or texture allocation for each book.
        let mut many = dressing.clone();
        let stand = &mut many.stands[0];
        stand.spots = (0..1200)
            .map(|i| Spot {
                p: Vec3::new(i as f32 * 0.04, 0., 0.),
                turn: 0.,
                scale: Vec3::ONE,
                tone: 0.,
            })
            .collect();
        let all = crate::glb::write_labeled(&many, crate::glb::View::Inside, 128, &labels).unwrap();
        let len = u32::from_le_bytes(all[12..16].try_into().unwrap()) as usize;
        let doc: serde_json::Value = serde_json::from_slice(&all[20..20 + len]).unwrap();
        assert_eq!(doc["materials"].as_array().unwrap().len(), mats.len());
        assert_eq!(doc["images"].as_array().unwrap().len(), 12);
        assert_eq!(doc["nodes"].as_array().unwrap().len(), 1200 + 7);
        eprintln!(
            "book GLB {} source triangles, {} materials, {} actual cached pictures, 1207 node instances",
            source.len(),
            mats.len(),
            read.pictures.len()
        );
    }
    #[test]
    fn stack_open_geometry_and_refusals() {
        let b = StackBrief {
            width_mm: 320,
            depth_mm: 235,
            max_height_mm: 130,
            seed: 4,
        };
        let s = stack("desk/stack", b).unwrap();
        let mut bad = s.clone();
        transform(&mut bad.books[2], 0., DVec3::new(0.04, 0., 0.));
        assert!(verify_stack(&bad, b).is_err());
        let mut detached = s.clone();
        let cover = detached.books[0]
            .parts
            .iter_mut()
            .find(|p| p.id.ends_with("/cover-front"))
            .unwrap();
        for v in cover
            .mesh
            .vertices
            .as_chunks_mut::<{ crate::shapes::STRIDE }>()
            .0
        {
            v[1] -= 0.004;
        }
        assert!(verify_stack(&detached, b).is_err());

        let p = OpenBrief {
            width_mm: 400,
            depth_mm: 280,
            margin_mm: 15,
            seed: 5,
        };
        let o = open("desk/open", p).unwrap();
        assert!(o.book.parts.len() >= 15);
        assert!(open("fail", OpenBrief { width_mm: 150, ..p }).is_err());
        let mut f = o.clone();
        transform(&mut f.book, 0., DVec3::new(0., 0.004, 0.));
        assert!(verify_open(&f, p).is_err());
        let mut separated = o.clone();
        let page = separated
            .book
            .parts
            .iter_mut()
            .find(|p| p.id.ends_with("left-signature-02"))
            .unwrap();
        for v in page
            .mesh
            .vertices
            .as_chunks_mut::<{ crate::shapes::STRIDE }>()
            .0
        {
            v[1] += 0.0005;
        }
        assert!(verify_open(&separated, p).is_err());

        eprintln!(
            "open book actual bounds {:?}, stack top {:?}",
            o.book.bounds().unwrap(),
            s.books.last().unwrap().bounds().unwrap()
        );
    }
}
