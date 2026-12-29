//! How an actor's upright capsule stands, walks, climbs, is carried, is pushed
//! and falls: `web/src/actor-motion.js`, statement for statement, with the
//! rules that `web/src/physics.js` gives its controller. The contract, the
//! reasons and the measures are in `docs/actor-locomotion.md`.
use super::convex::{V, cross, dot, hypot, minus, plus, times, turned};
use super::vec3;
use rapier3d::parry::shape::ShapeType;
use rapier3d::prelude::*;

/// Metres between a standing capsule and the height at which it would touch its support.
const STANDING_GAP: f64 = 0.02;
const SKIN: f64 = 0.01;
const SUPPORTED: f64 = 0.009;
const HELD: f64 = 0.06;
const STEP: f64 = 0.275;
const STILL: f64 = 1e-4;
const TIE: f64 = 1e-5;
const GRAZE: f64 = 1e-6;
const PROGRESS: f64 = 0.7;
const NEIGHBOUR: f64 = 0.5;
const UP: V = [0., 1., 0.];
const ZERO: V = [0.; 3];

// What the web tells its controller, in the single precision it keeps.
const CLIMB: f32 = std::f32::consts::FRAC_PI_3;
const SLIDE: f32 = std::f32::consts::FRAC_PI_4;
const LEDGE_HEIGHT: f32 = 0.265;
const LEDGE_WIDTH: f32 = 0.125;
const SNAP: f32 = 0.19;
/// The normal of a ground this steep has this height: what can be climbed, and what holds without sliding.
fn climbable() -> f64 {
    f64::from(CLIMB).cos()
}
fn level() -> f64 {
    f64::from(SLIDE).cos()
}

/// The capsule of an actor, in the physics.
pub struct Walker {
    pub body: RigidBodyHandle,
    pub collider: ColliderHandle,
    /// From the sole of a standing actor to the middle of its capsule.
    pub height: f64,
    pub radius: f64,
}
impl Walker {
    /// `feet` is where its sole stands.
    pub fn insert(physics: &mut PhysicsWorld, feet: V, radius: f64, half_height: f64) -> Self {
        let height = (STANDING_GAP + half_height) + radius;
        let (body, collider) = physics.insert(
            RigidBodyBuilder::kinematic_position_based().translation(vec3([
                feet[0],
                feet[1] + height,
                feet[2],
            ])),
            ColliderBuilder::capsule_y(half_height as f32, radius as f32).friction(0.9),
        );
        Self {
            body,
            collider,
            height,
            radius,
        }
    }
}

/// What a tick did to an actor.
pub struct Motion {
    pub position: V,
    pub grounded: bool,
    pub ceiling_hit: bool,
    pub blocked: bool,
}

fn size(v: V) -> f64 {
    hypot(&v)
}
fn wide(v: Vector) -> V {
    v.to_array().map(f64::from)
}

/// A solid near an actor.
#[derive(Clone, Copy)]
struct Thing {
    collider: ColliderHandle,
    /// The actor it is, by its place in the list.
    peer: Option<usize>,
    /// A sheet: several features near a place, and no inside.
    mesh: bool,
    /// The body that moves it over the coming step. An actor is not a platform.
    mover: Option<RigidBodyHandle>,
}
#[derive(Clone, Copy)]
struct Look {
    v: f64,
    gap: f64,
    normal: V,
    level: f64,
    point: V,
}
#[derive(Clone, Copy)]
struct Met {
    share: f64,
    normal: V,
    closing: f64,
    thing: Thing,
}
#[derive(Clone, Copy)]
struct Touch {
    thing: Thing,
    gap: f64,
    normal: V,
}
#[derive(Clone, Copy)]
struct Support {
    drop: f64,
    normal: V,
    thing: Thing,
    walkable: bool,
}
struct Slid {
    at: V,
    /// Nothing was asked of it.
    still: bool,
    ledge: bool,
    trace: ContactTrace,
}
const MAX_SELECTED_CONTACTS: usize = 8; // slide() itself admits no more than eight iterations
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(test), allow(dead_code))]
struct ActorContact {
    collider: ColliderHandle,
    body: Option<RigidBodyHandle>,
    point: V,
    /// Unit normal from the actor toward the collider.
    normal: V,
    asked_normal_m: f64,
    remaining_normal_m: f64,
    dynamic: bool,
}
#[derive(Default)]
struct ContactTrace {
    selected: Vec<ActorContact>,
    climbed: usize,
    projection_refused: usize,
    abandoned: usize,
    capacity_refused: bool,
}
struct TracedMotion {
    motion: Motion,
    trace: ContactTrace,
}
struct SlideMode {
    rise: f64,
    trace_walk: Option<V>,
}

/// What one tick of one actor works with.
struct Tick<'a> {
    physics: &'a PhysicsWorld,
    walkers: &'a [Walker],
    actor: &'a Walker,
    near: Vec<Thing>,
    half: f64,
    tie: f64,
}

fn moves(body: &RigidBody) -> bool {
    let (from, to) = (body.position(), body.next_position());
    from.translation != to.translation || from.rotation != to.rotation
}
/// Two looks at a sheet are no further apart than this.
fn stride(radius: f64) -> f64 {
    (0.008 * radius).sqrt()
}
fn along(left: V, normal: V) -> V {
    minus(left, times(normal, dot(left, normal).min(0.)))
}
fn past(left: V, normal: V) -> V {
    let side = [-normal[2], 0., normal[0]];
    let flat = dot(side, side);
    if flat > 1e-12 {
        times(side, dot(left, side) / flat)
    } else {
        ZERO
    }
}
/// The displacement of a body's point over the coming step.
fn pending(body: &RigidBody, point: V) -> V {
    let (from, to) = (body.position(), body.next_position());
    let shift = minus(wide(to.translation), wide(from.translation));
    if from.rotation == to.rotation {
        return shift;
    }
    let a = from.rotation.to_array().map(f64::from);
    let b = to.rotation.to_array().map(f64::from);
    let axis = |q: [f64; 4]| [q[0], q[1], q[2]];
    // q = b·a⁻¹ turns the arm from the body's origin to the point.
    let turn = plus(
        minus(times(axis(b), a[3]), times(axis(a), b[3])),
        cross(axis(a), axis(b)),
    );
    let q = [
        turn[0],
        turn[1],
        turn[2],
        a[3] * b[3] + dot(axis(a), axis(b)),
    ];
    let arm = minus(point, wide(from.translation));
    plus(shift, minus(turned(q, arm), arm))
}

impl<'a> Tick<'a> {
    fn new(
        physics: &'a PhysicsWorld,
        walkers: &'a [Walker],
        index: usize,
        at: V,
        reach: f64,
        skips: &[ColliderHandle],
    ) -> Self {
        let actor = &walkers[index];
        let side = actor.radius + reach;
        let around = Aabb::from_half_extents(vec3(at), vec3([side, actor.height + reach, side]));
        let mut near: Vec<_> = physics
            .intersect_aabb_conservative(around, QueryFilter::default())
            .filter(|(handle, collider)| {
                *handle != actor.collider && !collider.is_sensor() && !skips.contains(handle)
            })
            .map(|(handle, collider)| {
                let peer = walkers.iter().position(|peer| peer.collider == handle);
                let mesh = matches!(
                    collider.shape().shape_type(),
                    ShapeType::TriMesh | ShapeType::HeightField | ShapeType::Compound
                );
                let mover = collider.parent().filter(|&parent| {
                    let body = &physics.bodies[parent];
                    body.is_kinematic() && peer.is_none() && moves(body)
                });
                Thing {
                    collider: handle,
                    peer,
                    mesh,
                    mover,
                }
            })
            .collect();
        near.sort_by_key(|thing| {
            let (index, generation) = thing.collider.into_raw_parts();
            (generation, index)
        });
        let furthest = at.iter().fold(0., |most: f64, v| most.max(v.abs()));
        Self {
            physics,
            walkers,
            actor,
            near,
            half: actor.height - actor.radius - STANDING_GAP,
            tie: TIE.max(3e-7 * furthest),
        }
    }

    /// The closest point of one collider: how far, on which side, and the way straight from it.
    fn closest(&self, thing: &Thing, at: [f32; 3]) -> (V, f64, V) {
        let collider = &self.physics.colliders[thing.collider];
        let found =
            collider
                .shape()
                .project_point(collider.position(), Vector::from_array(at), false);
        let side = if found.is_inside && !thing.mesh {
            -1.
        } else {
            1.
        };
        let point = wide(found.point);
        (times(minus(at.map(f64::from), point), side), side, point)
    }

    /// The distance between the capsule at `at` and one collider, and the
    /// direction straight away from it.
    fn apart_feature(&self, thing: &Thing, at: V) -> Look {
        let half = self.half;
        let look = |v: f64| {
            let place = [at[0] as f32, (at[1] + v) as f32, at[2] as f32];
            let (away, side, point) = self.closest(thing, place);
            let distance = size(away);
            Look {
                v,
                gap: distance * side - self.actor.radius,
                normal: if distance > 1e-9 {
                    times(away, 1. / distance)
                } else {
                    UP
                },
                level: (point[1] - at[1]).max(-half).min(half),
                point,
            }
        };
        let told = |look: Look| look;
        let mut low = look(-half);
        if half == 0. || !thing.mesh && low.normal[1] >= -GRAZE {
            return told(low);
        }
        let mut high = look(half);
        let mut best = if high.gap < low.gap { high } else { low };
        if thing.mesh {
            // One beside the middle can only hide when both ends have something near.
            let hidden = low.gap.max(high.gap)
                < hypot(&[self.actor.radius + SKIN, half]) - self.actor.radius;
            for &start in &[low.level, high.level, 0.][..if hidden { 3 } else { 2 }] {
                let mut v = start;
                for _ in 0..4 {
                    if !((v - low.v).abs() > GRAZE && (v - high.v).abs() > GRAZE) {
                        break;
                    }
                    let next = look(v);
                    if next.gap < best.gap {
                        best = next;
                    }
                    if (next.level - v).abs() < GRAZE {
                        break;
                    }
                    v = next.level;
                }
            }
            return told(best);
        }
        if high.normal[1] <= GRAZE {
            return told(high);
        }
        for i in 0..24 {
            // Not the same as `<=`: a height that is no number ends the search as well.
            if !matches!(
                (high.v - low.v).partial_cmp(&GRAZE),
                Some(std::cmp::Ordering::Greater)
            ) {
                break;
            }
            let v = if best.level > low.v && best.level < high.v && i % 3 < 2 {
                best.level
            } else {
                (low.v + high.v) / 2.
            };
            let next = look(v);
            if next.gap < best.gap {
                best = next;
            }
            if next.normal[1].abs() < 1e-5 {
                return told(next);
            }
            if next.normal[1] < 0. {
                low = next;
            } else {
                high = next;
            }
        }
        told(best)
    }

    fn apart(&self, thing: &Thing, at: V) -> (f64, V) {
        let x = self.apart_feature(thing, at);
        (x.gap, x.normal)
    }

    /// What share of `motion` the capsule can do before one collider is a skin away.
    fn meet(&self, thing: &Thing, at: V, motion: V) -> Option<(f64, V)> {
        let way = size(motion);
        let longest = if thing.mesh {
            stride(self.actor.radius) / way
        } else {
            f64::INFINITY
        };
        let mut share = 0.;
        let mut back = None;
        for _ in 0..48 {
            let (gap, normal) = self.apart(thing, plus(at, times(motion, share)));
            let left = gap - SKIN;
            let closing = -dot(motion, normal);
            if left < -self.tie && closing > GRAZE && share != 0. {
                share = (share + left / closing).max(0.);
                back = Some((share, normal));
                continue;
            }
            if back.is_some() {
                return back;
            }
            if left <= self.tie && closing > GRAZE {
                return Some((share, normal));
            }
            if share >= 1. || closing <= GRAZE && !thing.mesh {
                return None;
            }
            let onwards = if closing > GRAZE {
                left / closing
            } else {
                f64::INFINITY
            };
            share = (share + onwards.min((left / way).max(longest))).min(1.);
        }
        back.or_else(|| Some((0., self.apart(thing, at).1)))
    }

    /// The first thing met on the way. Of several met at once, the one run into
    /// most squarely, then by the direction it faces.
    fn first(&self, among: &[Thing], at: V, motion: V) -> Option<Met> {
        if size(motion) < GRAZE {
            return None;
        }
        let mut best: Option<Met> = None;
        for thing in among {
            let Some((share, normal)) = self.meet(thing, at, motion) else {
                continue;
            };
            let met = Met {
                share,
                normal,
                closing: -dot(motion, normal),
                thing: *thing,
            };
            if let Some(best) = &best {
                let later = share - best.share;
                if later > 1e-9 {
                    continue;
                }
                let order = [
                    best.closing - met.closing,
                    normal[0] - best.normal[0],
                    normal[1] - best.normal[1],
                    normal[2] - best.normal[2],
                ];
                if later >= -1e-9 && order.into_iter().find(|v| *v != 0.).unwrap_or(0.) >= 0. {
                    continue;
                }
            }
            best = Some(met);
        }
        best
    }

    /// How far a sphere at `centre` comes down before it touches one collider.
    fn touch(&self, thing: &Thing, centre: V, radius: f64, reach: f64) -> Option<(f64, V)> {
        let longest = if thing.mesh {
            stride(radius)
        } else {
            f64::INFINITY
        };
        let mut gap = 0.;
        for _ in 0..48 {
            let at = [centre[0] as f32, (centre[1] - gap) as f32, centre[2] as f32];
            let (away, side, _) = self.closest(thing, at);
            let distance = size(away);
            let left = distance * side - radius;
            let facing = away[1] / distance;
            let here = centre[1] - f64::from(at[1]);
            let faces = facing > 1e-4;
            if faces {
                if left.abs() < self.tie || !thing.mesh && facing == 1. && here + left <= reach {
                    return Some((here + left / facing, times(away, 1. / distance)));
                }
            } else if !thing.mesh || left < 0. {
                return None;
            }
            let step = if faces { left / facing } else { f64::INFINITY };
            if left > 0. && (here >= reach || !thing.mesh && here + step > reach) {
                return None;
            }
            let onwards = if step > 0. {
                step.min(left.max(longest))
            } else {
                step
            };
            gap = reach.min(here + onwards);
        }
        None
    }

    /// The first thing the foot would come within `skin` of going straight down.
    fn nearest(&self, among: &[Thing], at: V, reach: f64, skin: f64) -> Option<Touch> {
        let centre = [
            f64::from(at[0] as f32),
            at[1] - self.half,
            f64::from(at[2] as f32),
        ];
        let touched: Vec<_> = among
            .iter()
            .filter_map(|thing| {
                let (gap, normal) = self.touch(thing, centre, self.actor.radius + skin, reach)?;
                // Deeper than a step into a solid is in it, not on it.
                (thing.mesh || gap >= -STEP).then_some(Touch {
                    thing: *thing,
                    gap,
                    normal,
                })
            })
            .collect();
        if touched.len() < 2 {
            return touched.first().copied();
        }
        let gap = touched
            .iter()
            .fold(f64::INFINITY, |gap, met| gap.min(met.gap));
        let level = || touched.iter().filter(|met| met.gap <= gap + self.tie);
        // Of supports at one height, the one the foot is square on is stood on,
        // and of those the one that moves.
        let square = level().fold(f64::NEG_INFINITY, |most, met| most.max(met.normal[1]));
        let under = || level().filter(|met| met.normal[1] == square);
        let found = under()
            .find(|met| met.thing.mover.is_some())
            .or_else(|| under().next())?;
        Some(Touch { gap, ..*found })
    }

    /// What the capsule would come to rest on if it were lowered from `at`.
    fn support(&self, among: &[Thing], at: V, reach: f64) -> Option<Support> {
        let met = self.nearest(among, at, reach, 0.)?;
        let flat = hypot(&[met.normal[0], met.normal[2]]) < 1e-4;
        Some(Support {
            drop: met.gap,
            normal: if flat { UP } else { met.normal },
            thing: met.thing,
            walkable: met.normal[1] >= level(),
        })
    }

    fn selected_contact(&self, trace: &mut ContactTrace, at: V, left: V, hit: &Met, walk: V) {
        let n = hit.normal;
        let asked = -(walk[0] * n[0] + walk[2] * n[2]);
        let remaining = -(left[0] * n[0] + left[2] * n[2]);
        // Horizontal commanded actuation only: no gravity, resting, separating, peer or carrier contact.
        if asked <= GRAZE
            || remaining <= GRAZE
            || hit.thing.peer.is_some()
            || hit.thing.mover.is_some()
            || trace.capacity_refused
        {
            return;
        }
        let chosen = self.apart_feature(&hit.thing, at);
        // meet() may back off while storing previous normal. Re-project the *selected collider only*
        // at the actual accepted contact. Do not invent a point if this feature is not at skin.
        if chosen.gap < -self.tie
            || chosen.gap > SKIN + 1e-4 + self.tie
            || dot(chosen.normal, n) < 0.999
            || !chosen.point.iter().all(|v| v.is_finite())
        {
            trace.projection_refused += 1;
            return;
        }
        // A capacity failure is a refusal of the entire trace, not a partly applied impulse list.
        if trace.selected.len() == MAX_SELECTED_CONTACTS {
            trace.selected.clear();
            trace.capacity_refused = true;
            return;
        }
        let body = self.physics.colliders[hit.thing.collider].parent();
        let dynamic = body.is_some_and(|h| self.physics.bodies[h].is_dynamic());
        trace.selected.push(ActorContact {
            collider: hit.thing.collider,
            body,
            point: chosen.point,
            normal: times(chosen.normal, -1.),
            asked_normal_m: asked,
            remaining_normal_m: remaining,
            dynamic,
        });
    }

    /// Go along what is met. `turn` says how a motion goes on after a contact;
    /// `met` may take over, by returning a place.
    fn slide(
        &self,
        among: &[Thing],
        from: V,
        motion: V,
        mode: SlideMode,
        mut turn: impl FnMut(V, V) -> V,
        met: impl Fn(V, V, &Met) -> Option<V>,
    ) -> Slid {
        let SlideMode { rise, trace_walk } = mode;
        let (mut at, mut left) = (from, motion);
        let mut faces: Vec<V> = Vec::new();
        let mut still = true;
        let mut trace = ContactTrace::default();
        for _ in 0..8 {
            if !matches!(
                size(left).partial_cmp(&GRAZE),
                Some(std::cmp::Ordering::Greater)
            ) {
                break;
            }
            still = false;
            let Some(hit) = self.first(among, at, left) else {
                at = plus(at, left);
                break;
            };
            at = plus(at, times(left, hit.share));
            left = times(left, 1. - hit.share);
            if let Some(at) = met(at, left, &hit) {
                if trace_walk.is_some() {
                    trace.climbed += 1;
                }
                return Slid {
                    at,
                    still,
                    ledge: true,
                    trace,
                };
            }
            let normal = hit.normal;
            let slack = size(left) * 1e-4;
            let before: Vec<V> = faces
                .iter()
                .copied()
                .filter(|face| dot(*face, normal) < 0.9999)
                .collect();
            faces = before.clone();
            faces.push(normal);
            let free = |way: V| faces.iter().all(|face| dot(way, *face) >= -slack);
            let mut on = turn(left, normal);
            if !free(on) {
                on = before
                    .iter()
                    .map(|face| {
                        let edge = cross(normal, *face);
                        let square = dot(edge, edge);
                        if square > 1e-12 {
                            times(edge, dot(left, edge) / square)
                        } else {
                            ZERO
                        }
                    })
                    .find(|way| way[1] <= rise * size(*way) && free(*way) && dot(*way, left) > 0.)
                    .unwrap_or(ZERO);
            }
            let next = if dot(on, motion) > 0. { on } else { ZERO };
            if let Some(walk) = trace_walk {
                // A genuinely upward continuation on a support/slope is not a blocked actuation.
                if next[1] > GRAZE && normal[1] > GRAZE {
                    trace.climbed += 1;
                } else {
                    self.selected_contact(&mut trace, at, left, &hit, walk);
                }
            }
            left = next;
        }
        Slid {
            at,
            still,
            ledge: false,
            trace,
        }
    }

    /// Straight down by at most `length`: to standing height above what holds
    /// an actor, to the skin from what is too steep to.
    fn lower(&self, among: &[Thing], at: V, length: f64) -> V {
        let beside = self.nearest(among, at, length, SKIN);
        let below = self.support(among, at, STANDING_GAP + length);
        let down = length.min(beside.map_or(f64::INFINITY, |met| met.gap)).min(
            below
                .filter(|below| below.walkable)
                .map_or(f64::INFINITY, |below| below.drop - STANDING_GAP),
        );
        [at[0], at[1] - down.max(0.), at[2]]
    }

    /// Move the capsule by what another body does to it.
    fn transport(&self, from: V, motion: V) -> V {
        let still: Vec<_> = self
            .near
            .iter()
            .copied()
            .filter(|thing| thing.mover.is_none())
            .collect();
        let fixed: Vec<_> = still
            .iter()
            .copied()
            .filter(|thing| thing.peer.is_none())
            .collect();
        let at = self
            .slide(
                &still,
                from,
                [motion[0], 0., motion[2]],
                SlideMode {
                    rise: 0.,
                    trace_walk: None,
                },
                past,
                |_, _, _| None,
            )
            .at;
        if motion[1] < 0. {
            self.lower(&still, at, -motion[1])
        } else {
            self.slide(
                &fixed,
                at,
                [0., motion[1], 0.],
                SlideMode {
                    rise: 1.,
                    trace_walk: None,
                },
                along,
                |_, _, _| None,
            )
            .at
        }
    }

    /// Raise or lower a capsule to its standing height on a support it was found to have.
    fn settle(&self, at: V, below: &Support) -> V {
        let error = STANDING_GAP - below.drop;
        if error.abs() <= STILL {
            at
        } else if error > 0. {
            self.transport(at, [0., error, 0.])
        } else {
            self.lower(&self.near, at, -error)
        }
    }

    /// Every moving body that would come closer than the skin takes the actor with it.
    fn push(&self, from: V, carriers: [Option<RigidBodyHandle>; 2]) -> V {
        let mut at = from;
        for thing in &self.near {
            let Some(mover) = thing.mover else { continue };
            if carriers.contains(&Some(mover)) {
                continue;
            }
            let motion = pending(&self.physics.bodies[mover], at);
            if let Some(hit) = self.first(std::slice::from_ref(thing), at, times(motion, -1.)) {
                let onwards = dot(motion, hit.normal) * (1. - hit.share);
                at = self.transport(at, times(hit.normal, onwards));
            }
        }
        at
    }

    /// An actor that already moved this tick is also met where it is going.
    fn clear_peers(&self, from: V, start: V) -> V {
        let actor = self.actor;
        let mut at = from;
        for thing in &self.near {
            let Some(peer) = thing.peer.map(|peer| &self.walkers[peer]) else {
                continue;
            };
            let body = &self.physics.bodies[peer.body];
            let next = body.next_position().translation;
            if body.translation() == next {
                continue;
            }
            let next = wide(next);
            let (x, z) = (at[0] - next[0], at[2] - next[2]);
            let flat = hypot(&[x, z]);
            let tall = actor.height - actor.radius + peer.height - peer.radius - 2. * STANDING_GAP;
            let rise = ((at[1] - next[1]).abs() - tall).max(0.);
            let room = actor.radius + peer.radius + SKIN;
            if flat < 1e-6 || flat * flat + rise * rise >= room * room {
                continue;
            }
            let back = (room * room - rise * rise).max(0.).sqrt() - flat;
            // Never further back than where this tick started: standing still was free.
            let away = [x / flat, 0., z / flat];
            let own = (-((at[0] - start[0]) * away[0] + (at[2] - start[2]) * away[2])).max(0.);
            if own > 0. {
                at = self.transport(at, times(away, back.min(own)));
            }
        }
        at
    }

    /// Over a ledge: the place reached, or none when it is no ledge.
    fn climb(&self, at: V, left: V, hit: &Met) -> Option<V> {
        let normal = hit.normal;
        let steep = climbable();
        let length = hypot(&[left[0], left[2]]);
        if normal[1] >= steep || normal[1] < -0.01 || length < 1e-5 {
            return None;
        }
        let ahead = [left[0] / length, 0., left[2] / length];
        let facing = -dot(ahead, normal);
        let tilt = normal[1].max(0.);
        if facing < 0.01 {
            return None;
        }
        let height = f64::from(LEDGE_HEIGHT) + SKIN;
        let inwards = times(ahead, f64::from(LEDGE_WIDTH) + SKIN);
        let free = height
            * self
                .first(&self.near, at, times(UP, height))
                .map_or(1., |met| met.share);
        // Under a lintel the full height may not fit where the ledge itself does.
        let reach = self.actor.radius + SKIN;
        let off = facing * reach - size(inwards);
        let enough = (reach * reach - off * off).max(0.).sqrt() - tilt * reach + STANDING_GAP;
        let stands = |lift: f64| {
            let raised = plus(at, times(UP, lift));
            if self.first(&self.near, raised, inwards).is_some() {
                return false;
            }
            self.support(&self.near, plus(raised, inwards), lift + STANDING_GAP)
                .is_some_and(|top| top.normal[1] >= steep && lift + STANDING_GAP - top.drop > STILL)
        };
        if !stands(free) && !(tilt > 0.02 && enough < free && stands(enough)) {
            return None;
        }
        let scale = length / hypot(&[tilt, facing]);
        let way = [
            ahead[0] * tilt * scale,
            facing * scale,
            ahead[2] * tilt * scale,
        ];
        let share = self.first(&self.near, at, way).map_or(1., |met| met.share);
        let over = plus(at, times(way, share));
        let rise = over[1] - at[1];
        // The ground it came from is a whole rise below: only the ledge is nearer.
        let on = self.support(&self.near, over, STANDING_GAP + rise / 2.);
        Some(match on {
            Some(on) if on.walkable => self.settle(over, &on),
            _ => over,
        })
    }

    fn resolve(&self, asked: V, trace_enabled: bool) -> TracedMotion {
        let [dx, dy, dz] = asked;
        let p = wide(self.physics.bodies[self.actor.body].translation());
        let walk = [dx, 0., dz];
        let trace_walk = trace_enabled.then_some(walk);
        let mut abandoned = 0;
        let wanted = dx * dx + dz * dz;
        let snap = f64::from(SNAP);
        let steep = climbable();
        let rise = f64::from(CLIMB).sin();
        // Uphill a walk loses cos² of the slope, so that much less is not an obstacle.
        let uphill = |normal: &V| {
            let into = dot(walk, *normal);
            if into < 0. && normal[1] > 0.5 {
                into * into
            } else {
                0.
            }
        };
        let obstructed = |at: V, normals: &[V]| {
            let lost = normals.iter().map(uphill).fold(0., f64::max);
            wanted > 1e-10 && (at[0] - p[0]) * dx + (at[2] - p[2]) * dz < PROGRESS * (wanted - lost)
        };
        // What a support does to who stands on it.
        let carry = |below: &Support, at: V| -> Option<(Option<RigidBodyHandle>, V)> {
            if let Some(mover) = below.thing.mover {
                let foot = [
                    at[0],
                    at[1] - self.actor.height - below.drop + STANDING_GAP,
                    at[2],
                ];
                return Some((Some(mover), pending(&self.physics.bodies[mover], foot)));
            }
            let peer = &self.physics.bodies[self.walkers[below.thing.peer?].body];
            let lift =
                f64::from(peer.next_position().translation.y) - f64::from(peer.translation().y);
            Some((None, [0., lift, 0.]))
        };
        let finish = |at: V,
                      carriers: [Option<RigidBodyHandle>; 2],
                      grounded,
                      ceiling_hit,
                      blocked,
                      trace: ContactTrace| {
            TracedMotion {
                motion: Motion {
                    position: self.clear_peers(self.push(at, carriers), p),
                    grounded,
                    ceiling_hit,
                    blocked,
                },
                trace,
            }
        };
        let on_ledge = |at: V, trace: ContactTrace| {
            finish(at, [None, None], true, false, obstructed(at, &[]), trace)
        };
        let ledge = |at: V, left: V, hit: &Met| self.climb(at, left, hit);
        let near = &self.near;

        let here = if dy <= 0. {
            self.support(near, p, STANDING_GAP + SUPPORTED)
        } else {
            None
        };
        if let Some(here) = here.filter(|here| here.walkable) {
            // Up a slope in its plane, down it level: the ground is found again below.
            let walked = self.slide(
                near,
                p,
                along(walk, here.normal),
                SlideMode { rise, trace_walk },
                |left, normal| {
                    if normal[1] >= steep {
                        along(left, normal)
                    } else {
                        past(left, normal)
                    }
                },
                ledge,
            );
            let over = walked.at;
            if walked.ledge {
                return on_ledge(over, walked.trace);
            }
            let there = if walked.still {
                Some(here)
            } else {
                self.support(near, over, STANDING_GAP + snap)
            };
            if let Some(there) = there.filter(|there| there.walkable) {
                let from = carry(&here, p);
                let onto = if walked.still {
                    from
                } else {
                    carry(&there, over)
                };
                let across = from.map_or(ZERO, |(_, motion)| motion);
                let up = onto.map_or(ZERO, |(_, motion)| motion);
                let at = self.transport(self.settle(over, &there), [across[0], up[1], across[2]]);
                return finish(
                    at,
                    [
                        from.and_then(|(body, _)| body),
                        onto.and_then(|(body, _)| body),
                    ],
                    true,
                    false,
                    obstructed(over, &[here.normal, there.normal]),
                    walked.trace,
                );
            }
            // This trial did not produce the accepted path. Do not retain any of its contact identities.
            abandoned = walked.trace.selected.len()
                + walked.trace.climbed
                + walked.trace.projection_refused;
            if walked.trace.capacity_refused {
                abandoned += 1;
            }
        }

        // In the air, or on something too steep to stand on: the walk and the fall are one motion.
        let hold = level();
        let mut ceiling_hit = false;
        let flown = self.slide(
            near,
            p,
            asked,
            SlideMode {
                rise: if dy <= 0. { rise } else { 1. },
                trace_walk,
            },
            |left, normal| {
                if dy > 0. && normal[1] < -0.15 {
                    ceiling_hit = true;
                }
                // Landing ends the fall, and the walk goes on.
                if dy <= 0. && normal[1] >= hold {
                    return along([left[0], 0., left[2]], normal);
                }
                let on = along(left, normal);
                if dy <= 0. && on[1] > 0. && normal[1] < steep {
                    past(left, normal)
                } else {
                    on
                }
            },
            |at, left, hit| (dy <= 0.).then(|| ledge(at, left, hit)).flatten(),
        );
        let mut trace = flown.trace;
        trace.abandoned = abandoned;
        if flown.ledge {
            return on_ledge(flown.at, trace);
        }
        let mut at = flown.at;
        if dy > 0. {
            return finish(
                at,
                [None, None],
                false,
                ceiling_hit,
                obstructed(at, &[]),
                trace,
            );
        }
        // Ground that falls away by less than the snap distance is followed.
        let held = here.is_some() || self.support(near, p, STANDING_GAP + HELD).is_some();
        let reach = if held && at[1] <= p[1] {
            snap
        } else {
            SUPPORTED
        };
        if let Some(below) = self
            .support(near, at, STANDING_GAP + reach)
            .filter(|below| below.walkable)
        {
            let stood = self.settle(at, &below);
            let onto = carry(&below, stood);
            return finish(
                onto.map_or(stood, |(_, motion)| self.transport(stood, motion)),
                [onto.and_then(|(body, _)| body), None],
                true,
                ceiling_hit,
                obstructed(at, &[below.normal]),
                trace,
            );
        }
        let rest = self.nearest(near, at, reach, SKIN);
        if let Some(rest) = rest.filter(|rest| rest.gap > 0.) {
            at[1] -= rest.gap;
        }
        finish(
            at,
            [None, None],
            rest.is_some(),
            ceiling_hit,
            obstructed(at, &[]),
            trace,
        )
    }
}

/// Whether an actor stands: on ground it could climb, no more than `SUPPORTED`
/// above its standing height.
pub fn is_supported(physics: &PhysicsWorld, walkers: &[Walker], index: usize) -> bool {
    let at = wide(physics.bodies[walkers[index].body].translation());
    let reach = STANDING_GAP + SUPPORTED;
    let tick = Tick::new(physics, walkers, index, at, reach, &[]);
    tick.support(&tick.near, at, reach)
        .is_some_and(|below| below.normal[1] >= climbable())
}

/// One tick of an actor: the walk it asks for, and what gravity or a jump adds.
/// Two actors found inside one another may only part.
fn advance_impl(
    physics: &mut PhysicsWorld,
    walkers: &[Walker],
    index: usize,
    asked: V,
    trace_enabled: bool,
) -> TracedMotion {
    let actor = &walkers[index];
    let p = wide(physics.bodies[actor.body].translation());
    let [dx, _, dz] = asked;
    let parting: Vec<_> = walkers
        .iter()
        .enumerate()
        .filter(|(other, peer)| {
            let q = wide(physics.bodies[peer.body].translation());
            let (x, z) = (p[0] - q[0], p[2] - q[2]);
            let tall = actor.height - actor.radius + peer.height - peer.radius - 0.04;
            let vertical = ((p[1] - q[1]).abs() - tall).max(0.);
            let apart = x * x + z * z + vertical * vertical;
            let room = actor.radius + peer.radius;
            *other != index
                && apart < room * room
                && (x * dx + z * dz > 0. || apart < 1e-8 && (dx != 0. || dz != 0.))
        })
        .map(|(_, peer)| peer.collider)
        .collect();
    let reach = NEIGHBOUR + hypot(&asked);
    let moved =
        Tick::new(physics, walkers, index, p, reach, &parting).resolve(asked, trace_enabled);
    physics.bodies[actor.body].set_next_kinematic_translation(vec3(moved.motion.position));
    moved
}

pub fn advance(physics: &mut PhysicsWorld, walkers: &[Walker], index: usize, asked: V) -> Motion {
    let TracedMotion { motion, trace } = advance_impl(physics, walkers, index, asked, false);
    debug_assert!(trace.selected.is_empty() && !trace.capacity_refused);
    motion
}

#[cfg(test)]
fn advance_with_trace(
    physics: &mut PhysicsWorld,
    walkers: &[Walker],
    index: usize,
    asked: V,
) -> TracedMotion {
    advance_impl(physics, walkers, index, asked, true)
}

#[cfg(test)]
mod selected_contact_tests {
    use super::*;

    fn setup(
        blocked: bool,
        low: bool,
    ) -> (
        PhysicsWorld,
        [Walker; 1],
        RigidBodyHandle,
        Option<ColliderHandle>,
    ) {
        let mut world = PhysicsWorld::new();
        world.gravity = Vector::ZERO;
        world.insert(
            RigidBodyBuilder::fixed().translation(Vector::new(0., -0.1, 0.)),
            ColliderBuilder::cuboid(4., 0.1, 4.),
        );
        let actor = Walker::insert(&mut world, [0., 0., 0.], 0.35, 0.2);
        // Exact real box, dynamic but no gravity or impulse applied in this trace-only witness.
        let (y, hy) = if low { (0.0875, 0.0875) } else { (0.25, 0.25) };
        let (body, _) = world.insert(
            RigidBodyBuilder::dynamic().translation(Vector::new(1., y, 0.)),
            ColliderBuilder::cuboid(0.25, hy, 2.).density(2.),
        );
        let wall = blocked.then(|| {
            world
                .insert(
                    RigidBodyBuilder::fixed().translation(Vector::new(0.58, 0.5, 0.)),
                    ColliderBuilder::cuboid(0.05, 0.5, 2.),
                )
                .1
        });
        world.integration_parameters.dt = 0.;
        world.step();
        world.integration_parameters.dt = 1. / 60.;
        (world, [actor], body, wall)
    }

    fn actual_trace(
        world: &mut PhysicsWorld,
        actor: &[Walker],
        body: RigidBodyHandle,
        asked: V,
    ) -> TracedMotion {
        let before = *world.bodies[body].position();
        let v = world.bodies[body].linvel();
        let w = world.bodies[body].angvel();
        let moved = advance_with_trace(world, actor, 0, asked);
        // No impulse, body pose, velocity, or physics time advanced by trace selection.
        assert_eq!(*world.bodies[body].position(), before);
        assert_eq!(world.bodies[body].linvel(), v);
        assert_eq!(world.bodies[body].angvel(), w);
        assert!(!moved.trace.capacity_refused);
        moved
    }

    fn signature(trace: &ContactTrace) -> Vec<u64> {
        let mut out = vec![
            trace.climbed as u64,
            trace.projection_refused as u64,
            trace.abandoned as u64,
            trace.capacity_refused as u64,
        ];
        for c in &trace.selected {
            let (i, g) = c.collider.into_raw_parts();
            out.extend([i as u64, g as u64]);
            let (i, g) = c
                .body
                .map(|b| b.into_raw_parts())
                .unwrap_or((u32::MAX, u32::MAX));
            out.extend([i as u64, g as u64]);
            out.extend(c.point.map(f64::to_bits));
            out.extend(c.normal.map(f64::to_bits));
            out.extend([
                c.asked_normal_m.to_bits(),
                c.remaining_normal_m.to_bits(),
                c.dynamic as u64,
            ]);
        }
        out
    }

    #[test]
    fn direct_dynamic_contact_is_actual_and_default_pose_is_bitwise_unchanged() {
        let (mut old, oa, _, _) = setup(false, false);
        let (mut new, na, body, _) = setup(false, false);
        let (mut replay, ra, rb, _) = setup(false, false);
        let mut seen = 0;
        for _ in 0..80 {
            let asked = [0.03, -0.01, 0.];
            let base = advance(&mut old, &oa, 0, asked);
            let one = actual_trace(&mut new, &na, body, asked);
            let two = actual_trace(&mut replay, &ra, rb, asked);
            assert_eq!(
                base.position.map(f64::to_bits),
                one.motion.position.map(f64::to_bits)
            );
            assert_eq!(
                (base.grounded, base.ceiling_hit, base.blocked),
                (
                    one.motion.grounded,
                    one.motion.ceiling_hit,
                    one.motion.blocked
                )
            );
            assert_eq!(signature(&one.trace), signature(&two.trace));
            for c in &one.trace.selected {
                assert!(c.dynamic && c.body == Some(body));
                // True cube face at x=.75; point and normal must be from that body, not another.
                assert!((c.point[0] - 0.75).abs() < 0.0002);
                assert!(c.normal[0] > 0.99 && c.asked_normal_m > 0. && c.remaining_normal_m > 0.);
                seen += 1;
            }
            old.step();
            new.step();
            replay.step();
        }
        assert!(seen > 0, "direct dynamic contact missing");
        // Now resting at the actual face or walking away cannot request an actuation impulse.
        for asked in [[0., -0.01, 0.], [-0.03, -0.01, 0.]] {
            let t = actual_trace(&mut new, &na, body, asked);
            assert!(t.trace.selected.is_empty());
            new.step();
        }
    }

    #[test]
    fn fixed_wall_occludes_dynamic_body_and_sliding_only_reports_the_contact_normal() {
        let (mut world, actor, body, wall) = setup(true, false);
        let wall = wall.unwrap();
        let mut seen = 0;
        for _ in 0..80 {
            let t = actual_trace(&mut world, &actor, body, [0.03, -0.01, 0.]);
            for c in &t.trace.selected {
                assert_eq!(c.collider, wall);
                assert!(!c.dynamic && c.body != Some(body));
                seen += 1;
            }
            world.step();
        }
        assert!(seen > 0);
        let (mut world, actor, body, _) = setup(false, false);
        let mut seen = 0;
        let mut z_at_first = None;
        for _ in 0..60 {
            let t = actual_trace(&mut world, &actor, body, [0.03, -0.01, 0.015]);
            for c in &t.trace.selected {
                assert!(c.dynamic && c.body == Some(body));
                assert!(c.normal[0] > 0.99 && c.normal[2].abs() < 1e-3);
                z_at_first.get_or_insert(t.motion.position[2]);
                seen += 1;
            }
            world.step();
        }
        assert!(seen > 0);
        assert!(
            f64::from(world.bodies[actor[0].body].translation().z) - z_at_first.unwrap() > 0.2,
            "slide lost tangential motion"
        );
    }

    #[test]
    fn climbed_surface_does_not_become_a_dynamic_actuation_contact() {
        let (mut world, actor, body, _) = setup(false, true);
        let mut highest: f64 = 0.;
        let mut climbed = 0;
        for _ in 0..90 {
            let t = actual_trace(&mut world, &actor, body, [0.03, -0.01, 0.]);
            highest = highest.max(t.motion.position[1] - actor[0].height);
            climbed += t.trace.climbed;
            assert!(
                t.trace.selected.iter().all(|c| c.body != Some(body)),
                "climbed obstacle selected as actuation contact"
            );
            world.step();
        }
        assert!(
            highest > 0.14 && climbed > 0,
            "fixture must actually climb the 175mm obstacle: highest {highest}, climbed {climbed}"
        );
    }

    #[test]
    fn abandoned_ground_trial_is_counted_but_not_merged_into_selected_trace() {
        let mut world = PhysicsWorld::new();
        world.gravity = Vector::ZERO;
        // A short floor, ending at x=.1, and a dynamic side obstacle whose near face is z=.5.
        world.insert(
            RigidBodyBuilder::fixed().translation(Vector::new(-0.5, -0.1, 0.)),
            ColliderBuilder::cuboid(0.6, 0.1, 1.),
        );
        let actor = [Walker::insert(&mut world, [0., 0., 0.], 0.35, 0.2)];
        let (body, _) = world.insert(
            RigidBodyBuilder::dynamic().translation(Vector::new(0.2, 0.5, 0.75)),
            ColliderBuilder::cuboid(1.2, 0.5, 0.25).density(2.),
        );
        world.integration_parameters.dt = 0.;
        world.step();
        world.integration_parameters.dt = 1. / 60.;
        // The walking trial slides at the side obstacle, then runs beyond support.
        // The fallback is a different actual attempt. Its trace must not append the abandoned hit.
        let asked = [0.8, -0.25, 0.4];
        let t = actual_trace(&mut world, &actor, body, asked);
        assert!(
            t.trace.abandoned > 0,
            "fixture failed to exercise abandoned trial"
        );
        assert!(
            t.trace
                .selected
                .iter()
                .filter(|c| c.body == Some(body))
                .count()
                <= 1,
            "abandoned contact duplicated in selected trace"
        );
    }

    #[test]
    fn actual_selected_dynamic_contact_drives_one_bounded_impulse() {
        use crate::contact_impulse_experiment::{Body, Contact, solve};
        let (mut world, actor, body, _) = setup(false, false);
        let asked = [0.03, -0.01, 0.];
        let mut exercised = false;
        for _ in 0..80 {
            let t = actual_trace(&mut world, &actor, body, asked);
            if t.trace.selected.is_empty() {
                world.step();
                continue;
            }
            assert_eq!(t.trace.projection_refused, 0);
            assert_eq!(t.trace.selected.len(), 1);
            let c = t.trace.selected[0];
            assert!(c.dynamic && c.body == Some(body));
            let b = &world.bodies[body];
            let props = b.mass_properties();
            let p = *b.position();
            // Fixture: 0.5 x 0.5 x 4m box, uniform density 2kg/m³, mass 2kg.
            let m = f64::from(b.mass());
            assert!((m - 2.).abs() < 1e-5);
            let cols = [
                props.effective_world_inv_inertia * Vector::X,
                props.effective_world_inv_inertia * Vector::Y,
                props.effective_world_inv_inertia * Vector::Z,
            ];
            let state = Body {
                inv_mass: wide(props.effective_inv_mass),
                inv_inertia: std::array::from_fn(|r| {
                    std::array::from_fn(|k| f64::from(cols[k].to_array()[r]))
                }),
                velocity: wide(b.linvel()),
                angular: wide(b.angvel()),
            };
            let point = vec3(c.point);
            let contact = Contact {
                body: 0,
                arm: wide(point - props.world_com),
                normal: c.normal,
            };
            let proxy = [asked[0] * 60., 0., asked[2] * 60.];
            // Independent analytic energy from actual body velocities and box dimensions,
            // not the solver's matrix or its returned energy.
            let kinetic = |b: &RigidBody| {
                // Rotate the observed world angular velocity into the box's
                // actual local frame; minute floor-contact rotation is physical.
                let [wx, wy, wz] = wide(b.position().rotation.inverse() * b.angvel());
                let inertia = m / 12.;
                0.5 * m * dot(wide(b.linvel()), wide(b.linvel()))
                    + 0.5 * inertia * (16.25 * wx * wx + 16.25 * wy * wy + 0.5 * wz * wz)
            };
            let before = kinetic(b);
            let mut j = [-1.];
            let receipt = solve(70., proxy, &[state], &[contact], &mut j).unwrap();
            assert!(j[0] > 0. && j[0] <= 70. * size(proxy));
            assert!((receipt.impulse_l1 - j[0]).abs() < 1e-10);
            assert!(receipt.total_work <= 1e-6);
            let impulse = vec3(times(c.normal, j[0]));
            world.bodies[body].apply_impulse_at_point(impulse, point, true);
            let b = &world.bodies[body];
            assert_eq!(*b.position(), p);
            let work = kinetic(b) - before;
            assert!((work - receipt.body_work).abs() < 1e-5 * (1. + work.abs()));
            let normal_speed = dot(wide(b.velocity_at_point(point)), c.normal);
            assert!((normal_speed - dot(receipt.proxy_after, c.normal)).abs() < 1e-5);
            world.step();
            assert!(world.bodies[body].translation().x > p.translation.x);
            eprintln!(
                "actual selected contact: point {:?}, normal {:?}, mass {m}, impulse {}, body energy delta {work}, total proxy+body work {}",
                c.point, c.normal, j[0], receipt.total_work
            );
            exercised = true;
            break;
        }
        assert!(exercised, "real contact not exercised");
    }
}
