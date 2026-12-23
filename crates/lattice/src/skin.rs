//! What a lattice is drawn with, as `web/presentation/lattice-skin.js` finds it:
//! one closed surface, in plain numbers. A sheet has two sides and a rim; a link
//! that no face goes along is a cord, with rounded ends; so is a thread that a
//! tear leaves behind. It knows no renderer, and no circular function either: a
//! circle is found by halving its quarters.

use crate::lattice::{Lattice, Spec};
use crate::read::Error;
use std::collections::HashMap;
use this_3d_json::Value;

const HALF: f64 = std::f64::consts::FRAC_1_SQRT_2;
const TURN: f64 = 2. * std::f64::consts::PI;
const AXES: [[f64; 3]; 3] = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];

fn refuse<T>(message: impl AsRef<str>) -> Result<T, Error> {
    Err(Error(format!("lattice skin: {}", message.as_ref())))
}
fn long(v: [f64; 3]) -> f64 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn over(v: [f64; 3], by: f64) -> [f64; 3] {
    v.map(|v| v / by)
}
/// `a` and `by` times `b`.
fn on(a: [f64; 3], by: f64, b: [f64; 3]) -> [f64; 3] {
    [a[0] + by * b[0], a[1] + by * b[1], a[2] + by * b[2]]
}
fn at(places: &[f64], node: usize) -> [f64; 3] {
    [places[3 * node], places[3 * node + 1], places[3 * node + 2]]
}
fn way(places: &[f64], from: usize, to: usize) -> [f64; 3] {
    let (a, b) = (at(places, from), at(places, to));
    [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
}
/// The points of a circle, the first one twice.
fn circle(sides: usize) -> Vec<[f64; 2]> {
    let mut ring = vec![[1., 0.], [0., 1.], [-1., 0.], [0., -1.]];
    while ring.len() < sides {
        ring = (0..ring.len())
            .flat_map(|i| {
                let ([x, y], [u, v]) = (ring[i], ring[(i + 1) % ring.len()]);
                let (s, t) = (x + u, y + v);
                let long = f64::sqrt(s * s + t * t);
                [[x, y], [s / long, t / long]]
            })
            .collect();
    }
    ring.push(ring[0]);
    ring
}

/// How a lattice is drawn.
#[derive(Clone, Debug)]
pub struct SkinOptions {
    /// Triangles of nodes to draw as a sheet, all turned the same way: those of the lattice by default.
    pub faces: Option<Vec<[usize; 3]>>,
    /// Metres, for the faces.
    pub thickness: Option<f64>,
    /// Metres, for the links under no face: half the thickness by default, or the radius of the lattice's contacts.
    pub radius: Option<f64>,
    /// Of a cord: 4, 8, 16 or 32.
    pub sides: usize,
    /// Two numbers for each node; by default a picture is laid once over the sheet at rest.
    pub uvs: Option<Vec<f64>>,
}
impl Default for SkinOptions {
    fn default() -> SkinOptions {
        SkinOptions {
            faces: None,
            thickness: None,
            radius: None,
            sides: 8,
            uvs: None,
        }
    }
}

/// Three numbers a vertex, two for `uvs`, and three vertices a triangle, counter-clockwise from outside.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Surface {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub indices: Vec<u32>,
    /// The box that holds it.
    pub low: [f64; 3],
    pub high: [f64; 3],
}
impl Surface {
    /// The surface as a node of a `SceneV2` document, as text.
    #[must_use]
    pub fn scene_node(&self, id: &str, material: Option<&str>) -> String {
        let text = |text: &str| Value::Text(text.to_owned()).json(false);
        let numbers = |list: &[f32]| {
            let list = list.iter().map(|&value| Value::Number(f64::from(value)));
            Value::List(list.collect()).json(false)
        };
        let indices: Vec<String> = self.indices.iter().map(u32::to_string).collect();
        format!(
            "{{\"id\":{},\"mesh\":{{\"positions\":{},\"normals\":{},\"indices\":[{}]}}{}}}",
            text(id),
            numbers(&self.positions),
            numbers(&self.normals),
            indices.join(","),
            material.map_or_else(String::new, |material| format!(
                ",\"material\":{}",
                text(material)
            ))
        )
    }
}

#[derive(Clone, Debug)]
struct Run {
    nodes: Vec<usize>,
    links: Vec<usize>,
    first: usize,
}
/// Which triangles there are, and what they are made of.
#[derive(Clone, Debug, Default)]
struct Net {
    alive: Vec<usize>,
    places: Vec<usize>,
    slots: Vec<usize>,
    rims: Vec<(usize, usize, usize)>,
    runs: Vec<Run>,
    indices: Vec<u32>,
    uvs: Vec<f32>,
    vertices: usize,
}
const NONE: usize = usize::MAX;

/// The surface of a lattice, kept from one tick to the next.
#[derive(Clone, Debug)]
pub struct Skin {
    nodes: usize,
    ends: Vec<(usize, usize)>,
    faces: Vec<[usize; 3]>,
    /// Which face has each side, taken the way the face turns.
    owner: HashMap<(usize, usize), usize>,
    along: Vec<[Option<usize>; 3]>,
    covers: Vec<Vec<(usize, usize)>>,
    lean: Vec<usize>,
    lengths: Vec<f64>,
    ring: Vec<[f64; 2]>,
    half: f64,
    radius: f64,
    uvs: Vec<f64>,
    seen: Option<(Vec<bool>, Vec<bool>)>,
    net: Net,
    surface: Surface,
}

fn pair(a: usize, b: usize) -> (usize, usize) {
    (a.min(b), a.max(b))
}
fn sides_of(face: [usize; 3]) -> [(usize, usize); 3] {
    let [a, b, c] = face;
    [(a, b), (b, c), (c, a)]
}
/// Where each node is on a picture laid over the sheet at rest: along its two longest sides, from 0 to 1.
fn spread(spec: &Spec) -> Vec<f64> {
    let bounds = [0, 1, 2].map(|k| {
        spec.nodes
            .iter()
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(low, high), node| {
                (low.min(node.position[k]), high.max(node.position[k]))
            })
    });
    let long = bounds.map(|(low, high)| high - low);
    let short = if long[2] <= long[0] && long[2] <= long[1] {
        2
    } else if long[1] <= long[0] {
        1
    } else {
        0
    };
    let mut out = Vec::with_capacity(2 * spec.nodes.len());
    for node in &spec.nodes {
        for k in (0..3).filter(|&k| k != short) {
            out.push(if long[k] > 0. {
                (node.position[k] - bounds[k].0) / long[k]
            } else {
                0.
            });
        }
    }
    out
}

impl Skin {
    /// # Errors
    ///
    /// Without a thickness for a sheet or a radius for a cord, or when two faces are not turned the same way.
    pub fn new(spec: &Spec, options: &SkinOptions) -> Result<Skin, Error> {
        let size = |value: Option<f64>| value.filter(|value| (1e-6..=1e3).contains(value));
        let n = spec.nodes.len();
        let faces = options.faces.clone().unwrap_or_else(|| spec.faces.clone());
        let thickness = size(options.thickness);
        if !faces.is_empty() && thickness.is_none() {
            return refuse("a sheet needs a thickness, 1e-6 to 1000 m");
        }
        let radius = options.radius.or(match options.thickness {
            Some(thickness) => Some(thickness / 2.),
            None => spec.contact.as_ref().map(|contact| contact.radius),
        });
        let Some(radius) = size(radius) else {
            return refuse("a cord needs a radius, 1e-6 to 1000 m");
        };
        if ![4, 8, 16, 32].contains(&options.sides) {
            return refuse("a cord has 4, 8, 16 or 32 sides");
        }
        let uvs = options.uvs.clone().unwrap_or_else(|| spread(spec));
        if uvs.len() != 2 * n || !uvs.iter().all(|value| value.is_finite()) {
            return refuse("expected two uvs for each node");
        }
        let link_at: HashMap<_, _> = spec
            .links
            .iter()
            .enumerate()
            .map(|(l, link)| (pair(link.a, link.b), l))
            .collect();
        let mut owner = HashMap::new();
        for (k, &face) in faces.iter().enumerate() {
            let [a, b, c] = face;
            if a == b || b == c || a == c || face.iter().any(|&i| i >= n) {
                return refuse(format!("faces[{k}] must be three distinct nodes"));
            }
            for side in sides_of(face) {
                if let Some(other) = owner.insert(side, k) {
                    return refuse(format!(
                        "faces[{k}] is turned another way than faces[{other}], or is one too many on a side"
                    ));
                }
            }
        }
        let along: Vec<_> = faces
            .iter()
            .map(|&face| sides_of(face).map(|(a, b)| link_at.get(&pair(a, b)).copied()))
            .collect();
        // A link is within the surface when a face goes along it, or when it is the other diagonal of two that stand together.
        let mut covers = vec![Vec::new(); spec.links.len()];
        for (k, &face) in faces.iter().enumerate() {
            for (s, (a, b)) in sides_of(face).into_iter().enumerate() {
                if let Some(l) = along[k][s] {
                    covers[l].push((k, k));
                }
                let Some(&other) = owner.get(&(b, a)) else {
                    continue;
                };
                if other < k {
                    continue;
                }
                let far = faces[other].into_iter().find(|&i| i != a && i != b);
                if let Some(&across) =
                    far.and_then(|far| link_at.get(&pair(face[(s + 2) % 3], far)))
                {
                    covers[across].push((k, other));
                }
            }
        }
        let apart = |link: &crate::lattice::Link| {
            let (a, b) = (spec.nodes[link.a].position, spec.nodes[link.b].position);
            [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
        };
        Ok(Skin {
            nodes: n,
            ends: spec.links.iter().map(|link| (link.a, link.b)).collect(),
            owner,
            along,
            covers,
            lean: spec
                .links
                .iter()
                .map(|link| {
                    let d = apart(link).map(f64::abs);
                    if d[0] <= d[1] && d[0] <= d[2] {
                        0
                    } else if d[1] <= d[2] {
                        1
                    } else {
                        2
                    }
                })
                .collect(),
            lengths: spec.links.iter().map(|link| link.rest).collect(),
            ring: circle(options.sides),
            half: if faces.is_empty() {
                0.
            } else {
                thickness.unwrap_or(0.) / 2.
            },
            faces,
            radius,
            uvs,
            seen: None,
            net: Net::default(),
            surface: Surface::default(),
        })
    }

    /// The surface as it was last put.
    #[must_use]
    pub fn surface(&self) -> &Surface {
        &self.surface
    }

    /// Put the surface where the nodes of `lattice` are. Whether its triangles are others than before.
    ///
    /// # Errors
    ///
    /// When the lattice is not made as the one this skin was made for.
    pub fn follow(&mut self, lattice: &Lattice) -> Result<bool, Error> {
        self.update(lattice.positions(), lattice.intact(), &lattice.gone())
    }

    /// The same, with three numbers for each node, whether each link is whole, and who has left.
    ///
    /// # Errors
    ///
    /// When there are not as many as there are nodes and links.
    pub fn update(
        &mut self,
        places: &[f64],
        intact: &[bool],
        gone: &[usize],
    ) -> Result<bool, Error> {
        if places.len() != 3 * self.nodes || intact.len() != self.ends.len() {
            return refuse("expected three numbers for each node, and whether each link is whole");
        }
        let mut left = vec![false; self.nodes];
        for &node in gone {
            if let Some(left) = left.get_mut(node) {
                *left = true;
            }
        }
        let same = self
            .seen
            .as_ref()
            .is_some_and(|(whole, away)| whole == intact && *away == left);
        if !same {
            self.net = self.weave(intact, &left);
            self.surface.indices.clone_from(&self.net.indices);
            self.surface.uvs.clone_from(&self.net.uvs);
            self.seen = Some((intact.to_vec(), left));
        }
        let mut surface = std::mem::take(&mut self.surface);
        self.dress(&self.net, places, &mut surface);
        self.surface = surface;
        Ok(!same)
    }

    /// A piece that left, to be drawn with what carries it: its nodes, its whole links, and the places of its nodes there.
    ///
    /// # Errors
    ///
    /// When there are not as many places as nodes, or one of them is not of this lattice.
    pub fn part(
        &self,
        nodes: &[usize],
        links: &[usize],
        places: &[[f64; 3]],
    ) -> Result<Surface, Error> {
        if nodes.len() != places.len()
            || nodes.iter().any(|&i| i >= self.nodes)
            || links.iter().any(|&l| l >= self.ends.len())
        {
            return refuse("expected nodes, links and as many places as nodes");
        }
        let mut x = vec![0.; 3 * self.nodes];
        let mut away = vec![true; self.nodes];
        let mut whole = vec![false; self.ends.len()];
        for (&i, place) in nodes.iter().zip(places) {
            away[i] = false;
            x[3 * i..3 * i + 3].copy_from_slice(place);
        }
        for &l in links {
            whole[l] = true;
        }
        let net = self.weave(&whole, &away);
        let mut surface = Surface {
            indices: net.indices.clone(),
            uvs: net.uvs.clone(),
            ..Surface::default()
        };
        self.dress(&net, &x, &mut surface);
        Ok(surface)
    }

    /// Which triangles there are: it changes only when something breaks or leaves.
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    fn weave(&self, intact: &[bool], gone: &[bool]) -> Net {
        let (sides, step) = (self.ring.len() - 1, self.ring.len());
        let stands: Vec<bool> = self
            .faces
            .iter()
            .zip(&self.along)
            .map(|(face, along)| {
                face.iter().all(|&i| !gone[i]) && along.iter().all(|l| l.is_none_or(|l| intact[l]))
            })
            .collect();
        let alive: Vec<usize> = (0..self.faces.len()).filter(|&k| stands[k]).collect();
        let mut slots = vec![NONE; self.nodes];
        let (mut places, mut indices, mut rims) = (Vec::new(), Vec::new(), Vec::new());
        for &k in &alive {
            for i in self.faces[k] {
                if slots[i] == NONE {
                    slots[i] = places.len();
                    places.push(i);
                }
            }
        }
        let mut put = |list: [usize; 6]| indices.extend(list.map(|v| v as u32));
        for &k in &alive {
            let [a, b, c] = self.faces[k].map(|i| 4 * slots[i]);
            put([a, b, c, c + 1, b + 1, a + 1]);
        }
        // Where a face has no neighbour, the two sides are joined.
        for &k in &alive {
            for (a, b) in sides_of(self.faces[k]) {
                if self.owner.get(&(b, a)).is_some_and(|&next| stands[next]) {
                    continue;
                }
                let (p, q) = (4 * slots[a] + 2, 4 * slots[b] + 2);
                rims.push((a, b, k));
                put([p, p + 1, q + 1, p, q + 1, q]);
            }
        }
        let mut uvs = Vec::new();
        for &i in &places {
            for _ in 0..4 {
                uvs.extend([self.uvs[2 * i] as f32, self.uvs[2 * i + 1] as f32]);
            }
        }
        // What holds under no face, followed from one end to the other: from the ends first, then round what has none.
        let mut loose: Vec<bool> = self
            .ends
            .iter()
            .enumerate()
            .map(|(l, &(a, b))| {
                intact[l]
                    && !gone[a]
                    && !gone[b]
                    && !self.covers[l]
                        .iter()
                        .any(|&(k, other)| stands[k] && stands[other])
            })
            .collect();
        let mut ends_at = vec![Vec::new(); self.nodes];
        for (l, &(a, b)) in self.ends.iter().enumerate() {
            if loose[l] {
                ends_at[a].push(l);
                ends_at[b].push(l);
            }
        }
        let mut runs: Vec<Run> = Vec::new();
        for ends_only in [true, false] {
            for i in 0..self.nodes {
                if ends_only && ends_at[i].len() == 2 {
                    continue;
                }
                for &first in &ends_at[i] {
                    if !loose[first] {
                        continue;
                    }
                    let mut run = Run {
                        nodes: vec![i],
                        links: Vec::new(),
                        first: 0,
                    };
                    let (mut at, mut next) = (i, Some(first));
                    while let Some(l) = next {
                        loose[l] = false;
                        let (a, b) = self.ends[l];
                        at = if a == at { b } else { a };
                        run.links.push(l);
                        run.nodes.push(at);
                        next = if ends_at[at].len() == 2 {
                            ends_at[at].iter().copied().find(|&other| loose[other])
                        } else {
                            None
                        };
                    }
                    runs.push(run);
                }
            }
        }
        let mut first = 4 * places.len();
        for run in &mut runs {
            run.first = first;
            let rings = run.links.len() + 3;
            let end = first + rings * step;
            // A pole, a ring half way to it, one at each node, and the same at the other end.
            for j in 0..rings - 1 {
                for s in 0..sides {
                    let p = first + j * step + s;
                    let q = p + step;
                    put([p, p + 1, q + 1, p, q + 1, q]);
                }
            }
            for s in 0..sides {
                let (p, q) = (first + s, end - step + s);
                put([end, p + 1, p, end + 1, q, q + 1]);
            }
            // A square of picture stays square on a cord: once round is once along.
            let mut turns = vec![-0.125, 0.];
            let mut last = 0.;
            for &l in &run.links {
                last += self.lengths[l] / (TURN * self.radius);
                turns.push(last);
            }
            turns.push(last + 0.125);
            for v in turns {
                for s in 0..step {
                    uvs.extend([(s as f64 / sides as f64) as f32, v as f32]);
                }
            }
            uvs.extend([0.5, -0.25, 0.5, (last + 0.25) as f32]);
            first = end + 2;
        }
        Net {
            alive,
            places,
            slots,
            rims,
            runs,
            indices,
            uvs,
            vertices: first,
        }
    }

    /// Where the vertices are, and how they are turned, with the nodes at `x`.
    fn dress(&self, net: &Net, x: &[f64], surface: &mut Surface) {
        surface.positions.clear();
        surface.normals.clear();
        surface.positions.resize(3 * net.vertices, 0.);
        surface.normals.resize(3 * net.vertices, 0.);
        let mut brush = Brush {
            positions: &mut surface.positions,
            normals: &mut surface.normals,
            low: [f64::INFINITY; 3],
            high: [f64::NEG_INFINITY; 3],
        };
        self.dress_sheet(net, x, &mut brush);
        for run in &net.runs {
            self.dress_cord(run, x, &mut brush);
        }
        (surface.low, surface.high) = if net.vertices == 0 {
            ([0.; 3], [0.; 3])
        } else {
            (brush.low, brush.high)
        };
    }
    fn dress_sheet(&self, net: &Net, x: &[f64], brush: &mut Brush) {
        let mut up = vec![[0.; 3]; net.places.len()];
        let mut out = up.clone();
        let mut faced = vec![[0.; 3]; self.faces.len()];
        for &k in &net.alive {
            let [a, b, c] = self.faces[k];
            faced[k] = cross(way(x, a, b), way(x, a, c));
            for node in self.faces[k] {
                let up = &mut up[net.slots[node]];
                *up = on(*up, 1., faced[k]);
            }
        }
        // The rim looks away from the sheet: across the side it closes, and across the face.
        for &(a, b, k) in &net.rims {
            let side = cross(way(x, a, b), faced[k]);
            let wide = long(side);
            if wide == 0. {
                continue;
            }
            for node in [a, b] {
                let out = &mut out[net.slots[node]];
                *out = on(*out, 1., over(side, wide));
            }
        }
        for (s, &node) in net.places.iter().enumerate() {
            let (place, u, o) = (at(x, node), long(up[s]), long(out[s]));
            // Folded flat on itself, a sheet has no side there.
            let n = if u == 0. {
                [0., 1., 0.]
            } else {
                over(up[s], u)
            };
            let rim = if o == 0. { n } else { over(out[s], o) };
            let h = n.map(|n| self.half * n);
            let (front, back) = (
                [place[0] + h[0], place[1] + h[1], place[2] + h[2]],
                [place[0] - h[0], place[1] - h[1], place[2] - h[2]],
            );
            brush.put(4 * s, front, n);
            brush.put(4 * s + 1, back, n.map(|n| -n));
            brush.put(4 * s + 2, front, rim);
            brush.put(4 * s + 3, back, rim);
        }
    }
    fn dress_cord(&self, run: &Run, x: &[f64], brush: &mut Brush) {
        let (step, last, first) = (self.ring.len(), run.links.len(), run.first);
        let end = first + (last + 3) * step;
        let straight = ([0.; 3], 0.);
        // The way of each link; where two nodes are at one place, that of the link before.
        let (mut d, mut p, mut a, mut t) = ([0.; 3], [0.; 3], [0.; 3], [0.; 3]);
        for j in 0..=last {
            let center = at(x, run.nodes[j]);
            if j < last {
                let e = way(x, run.nodes[j], run.nodes[j + 1]);
                let far = long(e);
                p = d;
                if far > 0. {
                    d = over(e, far);
                } else if j == 0 {
                    d = [0., 1., 0.];
                }
            }
            if j == 0 {
                // Across the first link, from the axis it was the furthest from; or from the next, should it now go along that one.
                for turn in 0..2 {
                    let axis = AXES[(self.lean[run.links[0]] + turn) % 3];
                    let flat = dot(axis, d);
                    a = [
                        axis[0] - flat * d[0],
                        axis[1] - flat * d[1],
                        axis[2] - flat * d[2],
                    ];
                    let wide = long(a);
                    if wide < 1e-3 && turn == 0 {
                        continue;
                    }
                    a = over(a, wide);
                    break;
                }
                t = d;
                self.around(brush, first, center, (t, a), -1., straight);
                brush.put(
                    end,
                    [
                        center[0] - self.radius * d[0],
                        center[1] - self.radius * d[1],
                        center[2] - self.radius * d[2],
                    ],
                    d.map(|d| -d),
                );
                self.around(brush, first + step, center, (t, a), 0., straight);
                continue;
            }
            // Between two links the ring stands half way, and is long enough there to be round along both, up to a sharp turn.
            let (mut s, mut bend) = (d, straight);
            if j < last {
                let middle = [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
                let turned = [d[0] - p[0], d[1] - p[1], d[2] - p[2]];
                let (far, bent) = (long(middle), long(turned));
                if far > 1e-6 {
                    s = over(middle, far);
                    if bent > 0. {
                        bend = (
                            over(turned, bent),
                            (if far < 1. { 2. } else { 2. / far }) - 1.,
                        );
                    }
                }
            }
            // The axes turn with the way, and not about it.
            let (flat, both) = (dot(a, s), 1. + t[0] * s[0] + t[1] * s[1] + t[2] * s[2]);
            if both > 1e-6 {
                let by = flat / both;
                for k in 0..3 {
                    a[k] -= by * (t[k] + s[k]);
                }
            }
            t = s;
            self.around(brush, first + (j + 1) * step, center, (t, a), 0., bend);
            if j == last {
                self.around(brush, first + (j + 2) * step, center, (t, a), 1., straight);
                brush.put(end + 1, on(center, self.radius, d), d);
            }
        }
    }
    /// A ring about the way `t`: `a` is the first of its two axes, and what leans to the inside of a turn is let out.
    fn around(
        &self,
        brush: &mut Brush,
        first: usize,
        center: [f64; 3],
        (t, a): ([f64; 3], [f64; 3]),
        forth: f64,
        (e, more): ([f64; 3], f64),
    ) {
        let b = cross(t, a);
        for (s, &[c, d]) in self.ring.iter().enumerate() {
            let q = [
                c * a[0] + d * b[0],
                c * a[1] + d * b[1],
                c * a[2] + d * b[2],
            ];
            let lean = more * dot(q, e);
            if forth == 0. {
                brush.put(first + s, on(center, self.radius, on(q, lean, e)), q);
            } else {
                let m = [0, 1, 2].map(|k| HALF * (q[k] + forth * t[k]));
                brush.put(first + s, on(center, self.radius, m), m);
            }
        }
    }
}

struct Brush<'a> {
    positions: &'a mut [f32],
    normals: &'a mut [f32],
    low: [f64; 3],
    high: [f64; 3],
}
impl Brush<'_> {
    #[allow(clippy::cast_possible_truncation)]
    fn put(&mut self, at: usize, place: [f64; 3], normal: [f64; 3]) {
        for k in 0..3 {
            self.positions[3 * at + k] = place[k] as f32;
            self.normals[3 * at + k] = normal[k] as f32;
            if place[k] < self.low[k] {
                self.low[k] = place[k];
            }
            if place[k] > self.high[k] {
                self.high[k] = place[k];
            }
        }
    }
}
