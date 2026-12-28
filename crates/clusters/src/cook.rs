//! From a surface to its clusters, level after level: clusters that share the most border are put together, told with half the
//! triangles, and cut into clusters again. Everything that a group is drawn with changes at once, so two groups always meet
//! along a line that neither of them has moved.
use crate::cluster::{MOST_TRIANGLES, edge, gather, groups, morton};
use crate::geometry::{Box3, P, Sphere};
use crate::pack::{Cluster, Packed, assemble, tell};
use crate::simplify::{Made, Points, reduce};
use crate::skin::Bone;
use crate::weld::{Refused, Source, Vertices, Welded, weld};
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// The grid that every place is on, as a length; it is brought down to a power of two. 0 is a thirty-second of the edge that
    /// the source has on the average, and no more than one part in 8,192 of the whole.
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

/// How far something is from the source, and from where that is judged: the furthest that a vertex of the source is from it, and
/// how far its light is off, as a distance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Told {
    pub sphere: Sphere,
    pub far: f32,
    pub lit: f32,
}

/// A cluster of which it is not yet known what takes its place.
struct Open {
    triangles: Vec<[u32; 3]>,
    ball: Sphere,
    material: u16,
    level: u32,
    own: Told,
    /// `(triangle, vertex of the source)`: who is no longer a vertex, and which triangle stands for it.
    hung: Vec<(u32, u32)>,
}

/// What a group is told with from further away, and its clusters as they are from nearer.
struct Coarse {
    made: Vec<Made>,
    open: Vec<Open>,
    done: Vec<Cluster>,
}

fn work<T: Send, R: Send>(threads: usize, items: Vec<T>, each: impl Fn(T) -> R + Sync) -> Vec<R> {
    let many = items.len();
    if threads <= 1 || many <= 1 {
        return items.into_iter().map(each).collect();
    }
    let items: Vec<Mutex<Option<T>>> = items.into_iter().map(|t| Mutex::new(Some(t))).collect();
    let next = AtomicUsize::new(0);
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
                        held.push((k, each(item.expect("an item that is taken once"))));
                    }
                })
            })
            .collect();
        hands
            .into_iter()
            .map(|hand| hand.join().expect("a thread that did not fail"))
            .collect::<Vec<_>>()
    });
    let mut out: Vec<Option<R>> = (0..many).map(|_| None).collect();
    for (k, result) in done.into_iter().flatten() {
        out[k] = Some(result);
    }
    out.into_iter()
        .map(|r| r.expect("an item that was worked on"))
        .collect()
}

/// How many triangles are first put together by where they are.
const CHUNK: usize = 1 << 14;
/// Of how few triangles nothing coarser is made.
const FEWEST: usize = 8;

struct Kitchen<'a> {
    vertices: Vertices,
    /// Of what bends, the poses that it is looked at in, and how many bones they have.
    poses: &'a [Vec<Bone>],
    /// How many of the vertices are of the source; the others were made for the level that is worked on.
    source: u32,
    step: f32,
    rounded: f32,
    textured: bool,
    threads: usize,
}

/// Cuts a surface into clusters and levels, ready to be drawn.
pub fn cook(source: &Source<'_>, options: Options) -> Result<Packed, Refused> {
    let threads = if options.threads == 0 {
        std::thread::available_parallelism().map_or(1, usize::from)
    } else {
        options.threads
    };
    let Welded {
        vertices,
        triangles,
        step,
        rounded,
    } = weld(source, options.step)?;
    let closed = closed(&triangles, &vertices.place);
    let mut kitchen = Kitchen {
        source: vertices.positions.len() as u32,
        textured: vertices.uvs.iter().any(|uv| *uv != [0.; 2]),
        vertices,
        poses: if source.skins.is_empty() {
            &[]
        } else {
            source.poses
        },
        step,
        rounded,
        threads,
    };
    let mut open = kitchen.first(triangles);
    let mut done: Vec<Vec<Cluster>> = Vec::new();
    // Down to a cluster, and that further down to a few triangles, for whoever sees thousands of them from afar. What is no more than a cluster
    // from the outset stays as it is: walls and boxes are told exactly.
    let few = |open: &[Open]| open.iter().map(|c| c.triangles.len()).sum::<usize>();
    let small = open.len() == 1;
    while !small && few(&open) > FEWEST {
        let before = (open.len(), few(&open));
        open = kitchen.coarser(open, &mut done, options.group.max(2));
        // What is left cannot be told with less: pieces that nothing holds together, or borders that may not move.
        if (open.len(), few(&open)) >= before {
            break;
        }
    }
    // The last are drawn from however far.
    let sphere = open
        .iter()
        .map(|c| c.own.sphere)
        .reduce(Sphere::with)
        .expect("a surface that has a triangle");
    let parent = Told {
        sphere,
        far: f32::INFINITY,
        lit: f32::INFINITY,
    };
    let last = open.iter().map(|c| kitchen.finish(c, parent)).collect();
    done.push(last);
    drop(open);
    let Kitchen {
        vertices, textured, ..
    } = kitchen;
    drop(vertices);
    let bones = (source.skins.iter().flat_map(|skin| skin.held()))
        .map(|(bone, _)| u32::from(bone) + 1)
        .max()
        .unwrap_or(0)
        .max(if source.skins.is_empty() {
            0
        } else {
            source.poses.first().map_or(0, Vec::len) as u32
        });
    Ok(assemble(
        done,
        step,
        rounded,
        (textured, closed),
        source.triangles.len(),
        bones,
    ))
}

/// Whether each edge is gone along as often one way as the other: such a surface has an inside, and whoever looks from outside sees
/// nothing of it but fronts. Every edge has a number of its own, and those of a surface that is closed come to nought together;
/// that others do is as likely as to find one number among all that 64 bits can tell.
fn closed(triangles: &[[u32; 3]], place: &[u32]) -> bool {
    let number = |a: u32, b: u32| {
        let mut h = edge(a, b).wrapping_add(0x9e37_79b9_7f4a_7c15);
        h = (h ^ (h >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h = (h ^ (h >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        h ^ (h >> 31)
    };
    let sum = triangles.iter().fold(0_u64, |sum, corners| {
        let [a, b, c] = corners.map(|v| place[v as usize]);
        [(a, b), (b, c), (c, a)].iter().fold(sum, |sum, &(a, b)| {
            if a < b {
                sum.wrapping_add(number(a, b))
            } else {
                sum.wrapping_sub(number(a, b))
            }
        })
    });
    sum == 0
}

impl Kitchen<'_> {
    fn open(
        spot: impl Fn(u32) -> P + Copy,
        triangles: Vec<[u32; 3]>,
        material: u16,
        level: u32,
    ) -> Open {
        let ball = Sphere::around(triangles.iter().flatten().map(|&v| spot(v)));
        Open {
            triangles,
            ball,
            material,
            level,
            own: Told {
                sphere: ball,
                far: 0.,
                lit: 0.,
            },
            hung: Vec::new(),
        }
    }

    /// A cluster as it is kept, once what takes its place is known.
    fn finish(&self, held: &Open, parent: Told) -> Cluster {
        let own = &self.vertices;
        tell(
            &held.triangles,
            |v| {
                let v = v as usize;
                let way = own.tangents.get(v).copied().unwrap_or_default();
                let skin = own.skins.get(v).copied();
                let tint = own.tints.get(v).copied();
                (
                    own.positions[v],
                    own.normals[v],
                    own.uvs[v],
                    way,
                    skin,
                    tint,
                )
            },
            self.step,
            self.textured,
            (held.own, parent, held.level, held.material),
        )
    }

    /// The source, cut into clusters.
    fn first(&self, triangles: Vec<[u32; 3]>) -> Vec<Open> {
        let own = &self.vertices;
        let whole = own
            .positions
            .iter()
            .fold(Box3::NONE, |held, &p| held.point(p));
        let scale = whole.scale();
        let center = |corners: &[u32; 3]| {
            let [a, b, c] = corners.map(|v| own.positions[v as usize]);
            [0, 1, 2].map(|k| (a[k] + b[k] + c[k]) / 3.)
        };
        // By matter, then by where they are, as far as 48 bits tell it.
        let mut order: Vec<(u64, u32)> = triangles
            .iter()
            .zip(0..)
            .map(|(corners, t)| {
                let material = u64::from(own.materials[corners[0] as usize]);
                let place = morton(center(corners), whole.low, scale) >> 15;
                (material << 48 | place, t)
            })
            .collect();
        order.sort_unstable();
        let mut chunks = Vec::new();
        for same in order.chunk_by(|a, b| a.0 >> 48 == b.0 >> 48) {
            let many = same.len().div_ceil(CHUNK);
            chunks.extend(same.chunks(same.len().div_ceil(many)));
        }
        let made = work(self.threads, chunks, |chunk| {
            let held: Vec<[u32; 3]> = chunk.iter().map(|&(_, t)| triangles[t as usize]).collect();
            let spot = |v: u32| own.positions[v as usize];
            gather(&held, |v| own.place[v as usize], spot)
                .into_iter()
                .map(|cut| {
                    let cut = cut.into_iter().map(|t| held[t as usize]).collect();
                    Self::open(spot, cut, (chunk[0].0 >> 48) as u16, 0)
                })
                .collect::<Vec<_>>()
        });
        made.into_iter().flatten().collect()
    }

    /// Those that take the place of `current`, and those of it that nothing could take the place of.
    fn coarser(
        &mut self,
        current: Vec<Open>,
        done: &mut Vec<Vec<Cluster>>,
        most: u32,
    ) -> Vec<Open> {
        let place = &self.vertices.place;
        // The edges of each cluster that it has on one side only.
        let borders = work(self.threads, (0..current.len()).collect(), |k| {
            let mut edges: Vec<u64> = current[k]
                .triangles
                .iter()
                .flat_map(|corners| {
                    let [a, b, c] = corners.map(|v| place[v as usize]);
                    [edge(a, b), edge(b, c), edge(c, a)]
                })
                .collect();
            edges.sort_unstable();
            edges
                .chunk_by(|a, b| a == b)
                .filter(|same| same.len() == 1)
                .map(|same| (same[0], k as u32))
                .collect::<Vec<_>>()
        });
        let centers: Vec<P> = current.iter().map(|c| c.ball.center).collect();
        let grouped = groups(borders.concat(), &centers, most);
        drop(borders);
        // A place that two groups have stays where it is.
        const SHARED: u32 = u32::MAX - 1;
        let mut locks = vec![u32::MAX; place.len()];
        for (g, group) in grouped.iter().enumerate() {
            for &k in group {
                for &v in current[k as usize].triangles.iter().flatten() {
                    let lock = &mut locks[place[v as usize] as usize];
                    if *lock == u32::MAX {
                        *lock = g as u32;
                    } else if *lock != g as u32 {
                        *lock = SHARED;
                    }
                }
            }
        }
        let made = work(self.threads, (0..grouped.len()).collect(), |g| {
            let held: Vec<&Open> = grouped[g].iter().map(|&k| &current[k as usize]).collect();
            self.told(&held, |place| locks[place as usize] == SHARED)
        });
        drop(locks);
        let base = self.vertices.positions.len() as u32;
        let more = made.iter().flatten().map(|coarse| coarse.made.len()).sum();
        self.vertices.reserve(more);
        let mut current: Vec<Option<Open>> = current.into_iter().map(Some).collect();
        let mut left = Vec::new();
        for (group, coarse) in grouped.iter().zip(made) {
            let Some(coarse) = coarse else {
                left.extend(group.iter().filter_map(|&k| current[k as usize].take()));
                continue;
            };
            done.push(coarse.done);
            // What a group made is numbered after what the others did.
            let own = &mut self.vertices;
            let told_ways = !own.tangents.is_empty();
            let told_tints = !own.tints.is_empty();
            let from = own.positions.len() as u32;
            for vertex in coarse.made {
                own.place.push(own.positions.len() as u32);
                own.positions.push(vertex.position);
                own.normals.push(vertex.normal);
                own.areas.push(vertex.area);
                own.uvs.push(vertex.uv);
                if told_ways {
                    own.tangents.push(vertex.tangent);
                }
                if told_tints {
                    own.tints.push(vertex.tint);
                }
                own.materials.push(vertex.material);
                if let Some(skin) = vertex.skin {
                    own.skins.push(skin);
                }
            }
            for mut cluster in coarse.open {
                for v in cluster.triangles.iter_mut().flatten() {
                    if *v >= base {
                        *v = *v - base + from;
                    }
                }
                left.push(cluster);
            }
        }
        self.forget(&mut left);
        left
    }

    /// Vertices that were made for a level that is done with are let go.
    fn forget(&mut self, open: &mut [Open]) {
        let own = &mut self.vertices;
        let source = self.source as usize;
        let mut to = vec![u32::MAX; own.positions.len() - source];
        for &v in open.iter().flat_map(|c| &c.triangles).flatten() {
            if v >= self.source {
                to[v as usize - source] = 0;
            }
        }
        let mut next = source;
        for (k, name) in to.iter_mut().enumerate() {
            if *name == 0 {
                *name = next as u32;
                own.positions[next] = own.positions[source + k];
                own.normals[next] = own.normals[source + k];
                own.areas[next] = own.areas[source + k];
                own.uvs[next] = own.uvs[source + k];
                if !own.tangents.is_empty() {
                    own.tangents[next] = own.tangents[source + k];
                }
                if !own.tints.is_empty() {
                    own.tints[next] = own.tints[source + k];
                }
                own.materials[next] = own.materials[source + k];
                if !own.skins.is_empty() {
                    own.skins[next] = own.skins[source + k];
                }
                own.place[next] = next as u32;
                next += 1;
            }
        }
        own.positions.truncate(next);
        own.normals.truncate(next);
        own.areas.truncate(next);
        own.uvs.truncate(next);
        own.tangents.truncate(next);
        own.tints.truncate(next);
        own.materials.truncate(next);
        own.skins.truncate(next);
        own.place.truncate(next);
        for v in open.iter_mut().flat_map(|c| &mut c.triangles).flatten() {
            if *v >= self.source {
                *v = to[*v as usize - source];
            }
        }
    }

    /// A group told with half its triangles, if it can be.
    fn told(&self, held: &[&Open], locked: impl Fn(u32) -> bool) -> Option<Coarse> {
        let own = &self.vertices;
        let mut triangles = Vec::with_capacity(held.len() * MOST_TRIANGLES);
        let mut hung = Vec::new();
        for cluster in held {
            let from = triangles.len() as u32;
            triangles.extend_from_slice(&cluster.triangles);
            hung.extend(cluster.hung.iter().map(|&(t, v)| (from + t, v)));
        }
        let points = Points {
            vertices: own,
            source: self.source,
            step: self.step,
            poses: self.poses,
        };
        let reduced = reduce(&points, &triangles, &hung, locked, triangles.len() / 2);
        // Less than a fifth less is not worth a level.
        if reduced.triangles.len() * 5 > triangles.len() * 4 {
            return None;
        }
        let base = own.positions.len() as u32;
        let made = &reduced.made;
        let new = |v: u32| v.checked_sub(base).map(|k| &made[k as usize]);
        let spot = |v: u32| new(v).map_or_else(|| own.positions[v as usize], |v| v.position);
        let place = |v: u32| if v < base { own.place[v as usize] } else { v };
        // Vertices are not shared between materials, so one corner says what a triangle is made of.
        let material = |v: u32| new(v).map_or_else(|| own.materials[v as usize], |v| v.material);
        let level = 1 + held.iter().map(|c| c.level).max()?;
        let sphere = held.iter().map(|c| c.own.sphere).reduce(Sphere::with)?;
        // Never less than what came before, or a view could take both, or neither.
        let before = held.iter().fold([0_f32; 2], |m, c| {
            [m[0].max(c.own.far), m[1].max(c.own.lit)]
        });
        let told = Told {
            sphere,
            // Witnesses are where the grid has them, not where they were.
            far: before[0].max(reduced.far + self.rounded),
            lit: before[1].max(reduced.lit),
        };
        let mut by_material: BTreeMap<u16, Vec<u32>> = BTreeMap::new();
        for (t, corners) in reduced.triangles.iter().enumerate() {
            by_material
                .entry(material(corners[0]))
                .or_default()
                .push(t as u32);
        }
        // Which cluster each triangle goes to, and which it is there.
        let mut home = vec![(0, 0); reduced.triangles.len()];
        let mut open: Vec<Open> = Vec::new();
        for (material, own) in by_material {
            let part: Vec<[u32; 3]> = own.iter().map(|&t| reduced.triangles[t as usize]).collect();
            for cut in gather(&part, place, spot) {
                for (&t, k) in cut.iter().zip(0..) {
                    home[own[t as usize] as usize] = (open.len(), k);
                }
                let cut = cut.iter().map(|&t| part[t as usize]).collect();
                let mut cluster = Self::open(spot, cut, material, level);
                cluster.own = told;
                open.push(cluster);
            }
        }
        for &(t, v) in &reduced.hung {
            let (c, k) = home[t as usize];
            open[c].hung.push((k, v));
        }
        let done = held.iter().map(|c| self.finish(c, told)).collect();
        Some(Coarse {
            made: reduced.made,
            open,
            done,
        })
    }
}
