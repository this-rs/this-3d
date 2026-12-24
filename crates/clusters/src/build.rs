//! From a surface to its clusters, level after level: clusters that share the most border are put together, told with half the
//! triangles, and cut into clusters again. Everything that a group is drawn with changes at once, so two groups always meet
//! along a line that neither of them has moved.
use crate::cluster::{MOST_TRIANGLES, Table, edge, gather, groups, morton};
use crate::geometry::{P, Sphere, cross, length, sub, unit};
use crate::simplify::{Made, Points, reduce};
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

/// A surface as it is given: everything but the positions and the triangles may be left out.
#[derive(Clone, Copy, Debug, Default)]
pub struct Source<'a> {
    pub positions: &'a [P],
    pub normals: &'a [P],
    pub uvs: &'a [[f32; 2]],
    pub triangles: &'a [[u32; 3]],
    /// What each triangle is made of.
    pub materials: &'a [u16],
}

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// The grid that every place is on, as a length; it is brought down to a power of two. 0 is a thirty-second of the edge that
    /// the source has on the average.
    pub step: f32,
    /// How many clusters are told together with half their triangles.
    pub group: u32,
    /// How many threads work on it; 0 is as many as there are. The outcome is the same.
    pub threads: usize,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            step: 0.,
            group: 8,
            threads: 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// A triangle that names a vertex that is not there.
    Corner(usize),
    /// A number that is not one.
    NotANumber(usize),
    /// One list is not as long as the other.
    Length(&'static str),
    /// Nothing to draw.
    Empty,
    /// A grid that is no length.
    Step,
}
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Corner(t) => write!(f, "triangle {t} names a vertex that is not there"),
            Self::NotANumber(v) => write!(f, "vertex {v} is not made of finite numbers"),
            Self::Length(of) => write!(f, "there are not as many {of} as there should be"),
            Self::Empty => write!(f, "there is no triangle that has an area"),
            Self::Step => write!(f, "the step of the grid is not a length"),
        }
    }
}
impl std::error::Error for Refused {}

/// How far something is from the source, and from where that is judged.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Told {
    pub sphere: Sphere,
    pub error: f32,
}

#[derive(Clone, Debug)]
pub struct Cluster {
    /// Vertices of [`Clusters::vertices`].
    pub triangles: Vec<[u32; 3]>,
    pub bounds: Sphere,
    pub material: u16,
    pub level: u32,
    /// What it is drawn at, and what those that would be drawn in its place are.
    pub own: Told,
    pub parent: Told,
    /// The clusters that change at once with it.
    pub group: u32,
    /// The furthest that it is from the source, without what is due to its light.
    pub far: f32,
    hung: Vec<(u32, u32)>,
}

#[derive(Clone, Debug, Default)]
pub struct Clusters {
    pub positions: Vec<P>,
    pub normals: Vec<P>,
    pub uvs: Vec<[f32; 2]>,
    /// The first vertex that stands where each does.
    pub place: Vec<u32>,
    pub materials: Vec<u16>,
    /// How many of the vertices are of the source; the others were made for the levels.
    pub source: u32,
    /// Every place is a whole number of these, a power of two; and the furthest that this has put a vertex of the source.
    pub step: f32,
    pub rounded: f32,
    pub clusters: Vec<Cluster>,
    pub groups: Vec<Vec<u32>>,
    pub levels: u32,
    /// Triangles that were given, and those that have no area and were left out.
    pub given: usize,
    pub flat: usize,
}

fn work<T: Send, R: Send>(threads: usize, items: Vec<T>, each: impl Fn(T) -> R + Sync) -> Vec<R> {
    let many = items.len();
    if threads <= 1 || many <= 1 {
        return items.into_iter().map(each).collect();
    }
    let items: Vec<Mutex<Option<T>>> = items.into_iter().map(|t| Mutex::new(Some(t))).collect();
    let next = AtomicUsize::new(0);
    let mut out: Vec<Option<R>> = (0..many).map(|_| None).collect();
    let done = std::thread::scope(|scope| {
        let hands: Vec<_> = (0..threads.min(many))
            .map(|_| {
                scope.spawn(|| {
                    let mut held = Vec::new();
                    loop {
                        let k = next.fetch_add(1, Ordering::Relaxed);
                        let Some(item) = items.get(k) else {
                            return held;
                        };
                        let item = item.lock().expect("a thread that did not fail").take();
                        held.push((k, each(item.expect("an item taken once"))));
                    }
                })
            })
            .collect();
        hands
            .into_iter()
            .map(|hand| hand.join().expect("a thread that did not fail"))
            .collect::<Vec<_>>()
    });
    for (k, result) in done.into_iter().flatten() {
        out[k] = Some(result);
    }
    out.into_iter()
        .map(|r| r.expect("an item that was worked on"))
        .collect()
}

/// Vertices that are the same become one, those that stand at one place are told so, and triangles without an area go.
struct Welded {
    positions: Vec<P>,
    normals: Vec<P>,
    uvs: Vec<[f32; 2]>,
    place: Vec<u32>,
    materials: Vec<u16>,
    triangles: Vec<[u32; 3]>,
    made_of: Vec<u16>,
    step: f32,
    rounded: f32,
}

/// The grid: fine enough for the edges that the source has, and no finer than numbers of 24 bits can tell.
fn grid(source: &Source<'_>, asked: f32) -> Result<f32, Refused> {
    if !asked.is_finite() || asked < 0. {
        return Err(Refused::Step);
    }
    let (mut low, mut high, mut most) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3], 0_f32);
    for corners in source.triangles {
        for &v in corners {
            let p = source.positions[v as usize];
            for k in 0..3 {
                low[k] = low[k].min(p[k]);
                high[k] = high[k].max(p[k]);
                most = most.max(p[k].abs());
            }
        }
    }
    let across = (0..3).fold(0_f32, |m, k| m.max(high[k] - low[k]));
    if across.partial_cmp(&0.) != Some(std::cmp::Ordering::Greater) || !across.is_finite() {
        return Err(Refused::Empty);
    }
    let edges: f64 = source
        .triangles
        .iter()
        .map(|corners| {
            let [a, b, c] = corners.map(|v| source.positions[v as usize]);
            f64::from(length(sub(b, a)) + length(sub(c, b)) + length(sub(a, c)))
        })
        .sum();
    let mean = (edges / (3 * source.triangles.len()) as f64) as f32;
    let asked = if asked > 0. { asked } else { mean / 32. };
    let least = (across / (1 << 20) as f32).max(most / (1 << 22) as f32);
    // Down to a power of two, but not under the least, which goes up to one.
    let down = |x: f32| f32::from_bits(x.max(f32::MIN_POSITIVE).to_bits() & 0x7f80_0000);
    let floor = down(least);
    Ok(down(asked).max(if floor < least { floor * 2. } else { floor }))
}

fn weld(source: &Source<'_>, asked: f32) -> Result<Welded, Refused> {
    let many = source.positions.len();
    for (list, of) in [
        (source.normals.len(), "normals"),
        (source.uvs.len(), "texture coordinates"),
    ] {
        if list != 0 && list != many {
            return Err(Refused::Length(of));
        }
    }
    if !source.materials.is_empty() && source.materials.len() != source.triangles.len() {
        return Err(Refused::Length("materials"));
    }
    if let Some(t) = source
        .triangles
        .iter()
        .position(|t| t.iter().any(|&c| c as usize >= many))
    {
        return Err(Refused::Corner(t));
    }
    let finite = |v: &[f32]| v.iter().all(|x| x.is_finite());
    if let Some(v) = (0..many).find(|&v| {
        !finite(&source.positions[v])
            || source.normals.get(v).is_some_and(|n| !finite(n))
            || source.uvs.get(v).is_some_and(|u| !finite(u))
    }) {
        return Err(Refused::NotANumber(v));
    }
    if source.triangles.is_empty() {
        return Err(Refused::Empty);
    }
    let step = grid(source, asked)?;
    let mut rounded = 0_f32;
    let positions: Vec<P> = source
        .positions
        .iter()
        .map(|&p| {
            let q = p.map(|x| (x / step).round() * step);
            rounded = rounded.max(length(sub(q, p)));
            q
        })
        .collect();
    // −0 is where 0 is.
    let plus = |x: f32| (x + 0.).to_bits();
    let mut spots: Table<(u64, u32), u32> =
        Table::with_capacity_and_hasher(many, Default::default());
    let spot: Vec<u32> = positions
        .iter()
        .enumerate()
        .map(|(v, p)| {
            let key = (
                (u64::from(plus(p[0])) << 32) | u64::from(plus(p[1])),
                plus(p[2]),
            );
            *spots.entry(key).or_insert(v as u32)
        })
        .collect();
    drop(spots);
    let made: Vec<P>;
    let normals = if source.normals.is_empty() {
        made = shade(source, &spot);
        &made
    } else {
        source.normals
    };
    let mut out = Welded {
        positions: Vec::new(),
        normals: Vec::new(),
        uvs: Vec::new(),
        place: Vec::new(),
        materials: Vec::new(),
        triangles: Vec::with_capacity(source.triangles.len()),
        made_of: Vec::new(),
        step,
        rounded,
    };
    // A vertex is where it is, how it is lit, where it is in its picture, and what it is made of.
    let mut names: Table<(u64, u64, u64), u32> = Table::default();
    let mut home: Vec<u32> = vec![u32::MAX; many];
    // Which vertices of the source were given a name, for the common case of one use after the other.
    let mut last: Vec<(u32, u32)> = vec![(u32::MAX, u32::MAX); many];
    for (t, corners) in source.triangles.iter().enumerate() {
        let at = corners.map(|c| spot[c as usize]);
        if at[0] == at[1] || at[1] == at[2] || at[2] == at[0] {
            continue;
        }
        let [a, b, c] = at.map(|c| positions[c as usize]);
        if cross(sub(b, a), sub(c, a)) == [0.; 3] {
            continue;
        }
        let material = source.materials.get(t).copied().unwrap_or(0);
        let named = corners.map(|c| {
            let k = c as usize;
            if last[k].0 == u32::from(material) {
                return last[k].1;
            }
            let normal = unit(normals[k]);
            let uv = source.uvs.get(k).copied().unwrap_or([0.; 2]);
            let key = (
                (u64::from(spot[k]) << 32) | (u64::from(material) << 1),
                (u64::from(plus(normal[0])) << 32) | u64::from(plus(normal[1])),
                (u64::from(plus(uv[0])) << 32)
                    | u64::from(plus(uv[1]) ^ plus(normal[2]).rotate_left(7)),
            );
            let name = *names.entry(key).or_insert_with(|| {
                let name = out.positions.len() as u32;
                out.positions.push(positions[spot[k] as usize].map(|x| x + 0.));
                out.normals.push(normal);
                out.uvs.push(uv);
                out.materials.push(material);
                let first = &mut home[spot[k] as usize];
                if *first == u32::MAX {
                    *first = name;
                }
                out.place.push(*first);
                name
            });
            last[k] = (u32::from(material), name);
            name
        });
        out.triangles.push(named);
        out.made_of.push(material);
    }
    if out.triangles.is_empty() {
        return Err(Refused::Empty);
    }
    Ok(out)
}

/// Normals for a surface that came without: those of the triangles around, by their areas.
fn shade(source: &Source<'_>, spot: &[u32]) -> Vec<P> {
    let mut sum = vec![[0.; 3]; source.positions.len()];
    for corners in source.triangles {
        let [a, b, c] = corners.map(|c| source.positions[c as usize]);
        let n = cross(sub(b, a), sub(c, a));
        for &c in corners {
            let to: &mut P = &mut sum[spot[c as usize] as usize];
            for k in 0..3 {
                to[k] += n[k];
            }
        }
    }
    (0..sum.len()).map(|v| unit(sum[spot[v] as usize])).collect()
}

/// How many triangles are first put together by where they are.
const CHUNK: usize = 1 << 14;

impl Clusters {
    pub fn build(source: &Source<'_>, options: Options) -> Result<Self, Refused> {
        let threads = if options.threads == 0 {
            std::thread::available_parallelism().map_or(1, usize::from)
        } else {
            options.threads
        };
        let given = source.triangles.len();
        let welded = weld(source, options.step)?;
        let flat = given - welded.triangles.len();
        let mut out = Self {
            positions: welded.positions,
            normals: welded.normals,
            uvs: welded.uvs,
            place: welded.place,
            source: welded.materials.len() as u32,
            materials: welded.materials,
            step: welded.step,
            rounded: welded.rounded,
            given,
            flat,
            ..Self::default()
        };
        out.first(&welded.triangles, &welded.made_of, threads);
        drop(welded.triangles);
        let mut current: Vec<u32> = (0..out.clusters.len() as u32).collect();
        let mut locks = Vec::new();
        while current.len() > 1 {
            let before = current.len();
            locks.resize(out.positions.len(), u32::MAX);
            current = out.coarser(current, &mut locks, options.group.max(2), threads);
            // What is left cannot be told with less: pieces that nothing holds together, or borders that may not move.
            if current.len() >= before {
                break;
            }
        }
        // The last are drawn from however far.
        if !current.is_empty() {
            let group = out.groups.len() as u32;
            let sphere = current
                .iter()
                .map(|&c| out.clusters[c as usize].own.sphere)
                .reduce(Sphere::with)
                .expect("a last cluster");
            for &c in &current {
                let cluster = &mut out.clusters[c as usize];
                cluster.group = group;
                cluster.parent = Told {
                    sphere,
                    error: f32::INFINITY,
                };
            }
            out.groups.push(current);
        }
        out.levels = 1 + out.clusters.iter().map(|c| c.level).max().unwrap_or(0);
        for cluster in &mut out.clusters {
            cluster.hung = Vec::new();
        }
        Ok(out)
    }

    fn cluster(
        spot: impl Fn(u32) -> P + Copy,
        triangles: Vec<[u32; 3]>,
        material: u16,
        level: u32,
    ) -> Cluster {
        let bounds = Sphere::around(triangles.iter().flatten().map(|&v| spot(v)));
        Cluster {
            triangles,
            bounds,
            material,
            level,
            own: Told {
                sphere: bounds,
                error: 0.,
            },
            parent: Told {
                sphere: bounds,
                error: f32::INFINITY,
            },
            group: u32::MAX,
            far: 0.,
            hung: Vec::new(),
        }
    }

    /// The source, cut into clusters.
    fn first(&mut self, triangles: &[[u32; 3]], materials: &[u16], threads: usize) {
        let (mut low, mut high) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
        for p in &self.positions {
            for k in 0..3 {
                low[k] = low[k].min(p[k]);
                high[k] = high[k].max(p[k]);
            }
        }
        let long = (0..3).fold(0_f32, |m, k| m.max(high[k] - low[k]));
        let scale = if long > 0. { 2_097_151. / long } else { 0. };
        let mut order: Vec<(u16, u64, u32)> = triangles
            .iter()
            .enumerate()
            .map(|(t, corners)| {
                let [a, b, c] = corners.map(|v| self.positions[v as usize]);
                let center = [0, 1, 2].map(|k| (a[k] + b[k] + c[k]) / 3.);
                (materials[t], morton(center, low, scale), t as u32)
            })
            .collect();
        order.sort_unstable();
        let mut chunks = Vec::new();
        for same in order.chunk_by(|a, b| a.0 == b.0) {
            let many = same.len().div_ceil(CHUNK);
            chunks.extend(same.chunks(same.len().div_ceil(many)));
        }
        let made = {
            let this = &*self;
            work(threads, chunks, |chunk| {
                let held: Vec<[u32; 3]> = chunk.iter().map(|&(_, _, t)| triangles[t as usize]).collect();
                let spot = |v: u32| this.positions[v as usize];
                gather(&held, |v| this.place[v as usize], spot)
                    .into_iter()
                    .map(|own| {
                        let own = own.into_iter().map(|t| held[t as usize]).collect();
                        Self::cluster(spot, own, chunk[0].0, 0)
                    })
                    .collect::<Vec<_>>()
            })
        };
        self.clusters = made.into_iter().flatten().collect();
    }

    /// Those that take the place of `current`, and those of it that nothing could take the place of.
    fn coarser(
        &mut self,
        current: Vec<u32>,
        locks: &mut [u32],
        most: u32,
        threads: usize,
    ) -> Vec<u32> {
        // The edges of each cluster that it has on one side only.
        let borders: Vec<Vec<(u64, u32)>> = work(threads, (0..current.len()).collect(), |k| {
            let mut edges: Vec<u64> = self.clusters[current[k] as usize]
                .triangles
                .iter()
                .flat_map(|corners| {
                    let [a, b, c] = corners.map(|v| self.place[v as usize]);
                    [edge(a, b), edge(b, c), edge(c, a)]
                })
                .collect();
            edges.sort_unstable();
            edges
                .chunk_by(|a, b| a == b)
                .filter(|same| same.len() == 1)
                .map(|same| (same[0], k as u32))
                .collect()
        });
        let centers: Vec<P> = current
            .iter()
            .map(|&c| self.clusters[c as usize].bounds.center)
            .collect();
        let grouped = groups(borders.concat(), &centers, most);
        drop(borders);
        // A place that two groups have stays where it is.
        const SHARED: u32 = u32::MAX - 1;
        for (g, group) in grouped.iter().enumerate() {
            for &k in group {
                for &v in self.clusters[current[k as usize] as usize].triangles.iter().flatten() {
                    let lock = &mut locks[self.place[v as usize] as usize];
                    if *lock == u32::MAX {
                        *lock = g as u32;
                    } else if *lock != g as u32 {
                        *lock = SHARED;
                    }
                }
            }
        }
        let made = {
            let this = &*self;
            let locks = &*locks;
            work(threads, (0..grouped.len()).collect(), |g| {
                let held: Vec<&Cluster> = grouped[g]
                    .iter()
                    .map(|&k| &this.clusters[current[k as usize] as usize])
                    .collect();
                this.tell(&held, |place| locks[place as usize] == SHARED)
            })
        };
        for &c in &current {
            for &v in self.clusters[c as usize].triangles.iter().flatten() {
                locks[self.place[v as usize] as usize] = u32::MAX;
            }
        }
        let base = self.positions.len() as u32;
        let mut left = Vec::new();
        for (group, coarse) in grouped.iter().zip(made) {
            let Some(Coarse { told, made, clusters }) = coarse else {
                left.extend(group.iter().map(|&k| current[k as usize]));
                continue;
            };
            // What a group made is numbered after what the others did.
            let from = self.positions.len() as u32;
            for vertex in made {
                self.place.push(self.positions.len() as u32);
                self.positions.push(vertex.position);
                self.normals.push(vertex.normal);
                self.uvs.push(vertex.uv);
                self.materials.push(vertex.material);
            }
            let name = self.groups.len() as u32;
            let held: Vec<u32> = group.iter().map(|&k| current[k as usize]).collect();
            for &c in &held {
                let cluster = &mut self.clusters[c as usize];
                cluster.parent = told;
                cluster.group = name;
                cluster.hung = Vec::new();
            }
            self.groups.push(held);
            for mut cluster in clusters {
                for v in cluster.triangles.iter_mut().flatten() {
                    if *v >= base {
                        *v = *v - base + from;
                    }
                }
                left.push(self.clusters.len() as u32);
                self.clusters.push(cluster);
            }
        }
        left
    }

    /// A group told with half its triangles, if it can be.
    fn tell(&self, held: &[&Cluster], locked: impl Fn(u32) -> bool) -> Option<Coarse> {
        let mut triangles = Vec::with_capacity(held.len() * MOST_TRIANGLES);
        let mut hung = Vec::new();
        for cluster in held {
            let from = triangles.len() as u32;
            triangles.extend_from_slice(&cluster.triangles);
            hung.extend(cluster.hung.iter().map(|&(t, v)| (from + t, v)));
        }
        let points = Points {
            positions: &self.positions,
            normals: &self.normals,
            uvs: &self.uvs,
            place: &self.place,
            materials: &self.materials,
            source: self.source,
            step: self.step,
        };
        let reduced = reduce(&points, &triangles, &hung, locked, triangles.len() / 2);
        // Less than a fifth less is not worth a level.
        if reduced.triangles.len() * 5 > triangles.len() * 4 {
            return None;
        }
        let base = self.positions.len() as u32;
        let made = &reduced.made;
        let new = |v: u32| v.checked_sub(base).map(|k| &made[k as usize]);
        let spot = |v: u32| new(v).map_or_else(|| self.positions[v as usize], |v| v.position);
        let place = |v: u32| if v < base { self.place[v as usize] } else { v };
        // Vertices are not shared between materials, so one corner says what a triangle is made of.
        let material = |v: u32| new(v).map_or_else(|| self.materials[v as usize], |v| v.material);
        let level = 1 + held.iter().map(|c| c.level).max()?;
        let sphere = held.iter().map(|c| c.own.sphere).reduce(Sphere::with)?;
        let before = held.iter().fold(0_f32, |m, c| m.max(c.own.error));
        // Witnesses are where the grid has them, not where they were.
        let own = reduced.far + self.rounded;
        let far = held.iter().fold(own, |m, c| m.max(c.far));
        let told = Told {
            sphere,
            // Never less than what came before, or a view could take both, or neither.
            error: before
                .max(own)
                .max(reduced.bent)
                .max(f32::MIN_POSITIVE),
        };
        let mut by_material: BTreeMap<u16, Vec<u32>> = BTreeMap::new();
        for (t, corners) in reduced.triangles.iter().enumerate() {
            by_material
                .entry(material(corners[0]))
                .or_default()
                .push(t as u32);
        }
        let mut over: Vec<Vec<u32>> = vec![Vec::new(); reduced.triangles.len()];
        for &(t, v) in &reduced.hung {
            over[t as usize].push(v);
        }
        let mut clusters = Vec::new();
        for (material, own) in by_material {
            let part: Vec<[u32; 3]> = own.iter().map(|&t| reduced.triangles[t as usize]).collect();
            for cut in gather(&part, place, spot) {
                let held = cut.iter().map(|&t| part[t as usize]).collect();
                let mut cluster = Self::cluster(spot, held, material, level);
                cluster.own = told;
                cluster.far = far;
                for (k, &t) in cut.iter().enumerate() {
                    for &v in &over[own[t as usize] as usize] {
                        cluster.hung.push((k as u32, v));
                    }
                }
                clusters.push(cluster);
            }
        }
        Some(Coarse {
            told,
            made: reduced.made,
            clusters,
        })
    }
}

/// What takes the place of a group.
struct Coarse {
    told: Told,
    made: Vec<Made>,
    clusters: Vec<Cluster>,
}
