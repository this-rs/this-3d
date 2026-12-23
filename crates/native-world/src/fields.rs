//! Fields of heights: what is missing from Rapier's, by the rules of the web
//! world (`web/src/height-fields.js`, where they are explained), statement for
//! statement. The border of a field that others go on from throws nothing, and
//! no ray falls between two of its cells.
use super::convex::{Form, Placed, Q, V, cross, distance, dot, minus, plus, product, turned};
use rapier3d::prelude::*;
use std::collections::{HashMap, HashSet};

/// A point this near a border is on it. A solid is looked at from a little
/// further than it reaches.
const EDGE: f64 = 1e-6;
const SLACK: f64 = 0.02;

fn size(v: V) -> f64 {
    dot(v, v).sqrt()
}

struct Field {
    collider: ColliderHandle,
    at: V,
    turn: Q,
    back: Q,
    half: [f64; 2],
    /// How far it goes from its centre along x and z of the world.
    spread: [f64; 2],
    straight: bool,
    /// How far its apron goes, at least and at most.
    within: f64,
    beyond: f64,
    apron: usize,
    cells: [usize; 2],
    step: [f64; 2],
    heights: Vec<f64>,
}
/// Where a ray meets a field: how far, and the way the ground faces there.
pub struct Reached {
    pub distance: f64,
    pub normal: V,
}

struct Part {
    collider: ColliderHandle,
    form: Form,
    reach: f64,
    at: V,
    turn: Q,
}
#[derive(Default)]
struct Parts {
    parts: Vec<Part>,
    reach: f64,
}

#[derive(Default)]
pub struct Fields {
    fields: Vec<Field>,
    known: HashMap<RigidBodyHandle, Parts>,
    /// The pairs left out of this step.
    refused: HashSet<(ColliderHandle, ColliderHandle)>,
}

fn pair(a: ColliderHandle, b: ColliderHandle) -> (ColliderHandle, ColliderHandle) {
    if a.into_raw_parts() < b.into_raw_parts() {
        (a, b)
    } else {
        (b, a)
    }
}
fn form_of(shape: &dyn Shape) -> Option<(Form, f64)> {
    let reach = |radius: f64, half: f64| (radius * radius + half * half).sqrt();
    Some(match shape.as_typed_shape() {
        TypedShape::Ball(ball) => {
            let radius = f64::from(ball.radius);
            (Form::Sphere(radius), radius)
        }
        TypedShape::Capsule(capsule) => {
            let (radius, half_height) =
                (f64::from(capsule.radius), f64::from(capsule.half_height()));
            (
                Form::Capsule {
                    radius,
                    half_height,
                },
                radius + half_height,
            )
        }
        TypedShape::Cylinder(cylinder) => {
            let (radius, half_height) =
                (f64::from(cylinder.radius), f64::from(cylinder.half_height));
            (
                Form::Cylinder {
                    radius,
                    half_height,
                },
                reach(radius, half_height),
            )
        }
        TypedShape::Cuboid(cuboid) => {
            let half = cuboid.half_extents.to_array().map(f64::from);
            (Form::Box(half), size(half))
        }
        _ => return None,
    })
}
/// What a sweep over cells does next.
enum Go {
    On,
    Enough,
}

impl Field {
    /// The two triangles of each cell between two places, cut as Rapier cuts them.
    fn triangles(&self, low: [f64; 2], high: [f64; 2], mut visit: impl FnMut([V; 3]) -> Go) {
        let row = self.cells[1] + 1 + 2 * self.apron;
        let corner = |i: usize, j: usize| {
            [
                i as f64 * self.step[0] - self.half[0],
                self.heights[(i + self.apron) * row + j + self.apron],
                j as f64 * self.step[1] - self.half[1],
            ]
        };
        let cell = |v: f64, k: usize| ((v + self.half[k]) / self.step[k]).floor();
        let from = [0, 1].map(|k| cell(low[k], k).max(0.));
        let to = [0, 1].map(|k| cell(high[k], k).min(self.cells[k] as f64 - 1.));
        if to[0] < from[0] || to[1] < from[1] {
            return;
        }
        for i in from[0] as usize..=to[0] as usize {
            for j in from[1] as usize..=to[1] as usize {
                let (b, c) = (corner(i, j + 1), corner(i + 1, j));
                for triangle in [[corner(i, j), b, c], [b, corner(i + 1, j + 1), c]] {
                    if matches!(visit(triangle), Go::Enough) {
                        return;
                    }
                }
            }
        }
    }
    /// Where a ray first meets the field, as a share of its way, and the normal
    /// there; all in the frame of the field.
    fn first(&self, origin: V, way: V) -> Option<(f64, V)> {
        let (mut from, mut to) = (0_f64, 1_f64);
        for (k, axis) in [(0, 0), (2, 1)] {
            let [a, b] = [-self.half[axis] - SLACK, self.half[axis] + SLACK]
                .map(|side| (side - origin[k]) / way[k]);
            if way[k] == 0. {
                if origin[k].abs() > self.half[axis] {
                    return None;
                }
            } else {
                from = from.max(a.min(b));
                to = to.min(a.max(b));
            }
        }
        if from.is_nan() || to.is_nan() || from > to {
            return None;
        }
        let along = 1.
            / (way[0].abs() / self.step[0])
                .max(way[2].abs() / self.step[1])
                .max(1. / (to - from + 1.));
        let mut best: Option<(f64, V)> = None;
        let mut at = from;
        while at <= to && best.is_none() {
            let [a, b] = [at, to.min(at + along)]
                .map(|share| [origin[0] + way[0] * share, origin[2] + way[2] * share]);
            let low = [0, 1].map(|k| a[k].min(b[k]) - EDGE);
            let high = [0, 1].map(|k| a[k].max(b[k]) + EDGE);
            self.triangles(low, high, |[a, b, c]| {
                let [p, q, r] = [a, b, c].map(|corner| minus(corner, origin));
                let sides = [
                    dot(way, cross(q, r)),
                    dot(way, cross(r, p)),
                    dot(way, cross(p, q)),
                ];
                if sides.iter().any(|v| *v < 0.) && sides.iter().any(|v| *v > 0.) {
                    return Go::On;
                }
                let normal = cross(minus(b, a), minus(c, a));
                let facing = dot(normal, way);
                if facing == 0. {
                    return Go::On;
                }
                let share = dot(normal, p) / facing;
                if (0. ..=1.).contains(&share) && best.is_none_or(|(least, _)| share < least) {
                    best = Some((share, normal));
                }
                Go::On
            });
            at += along;
        }
        best
    }
    /// Whether anything but the border of the field could hold this solid
    /// within the step. All in the frame of the field.
    fn holds(&self, part: &Part, centre: V, turn: Q, way: V) -> bool {
        if self.first(centre, way).is_some() {
            return true;
        }
        if part.reach <= self.within {
            return false;
        }
        let near = 2. * part.reach + SLACK;
        let placed = Placed::new(&part.form, centre, turn);
        let mut best: Option<(f64, V)> = None;
        let mut within = false;
        self.triangles(
            [centre[0] - near, centre[2] - near],
            [centre[0] + near, centre[2] + near],
            |corners| {
                let Some(met) = distance(&placed, &Placed::triangle(corners)) else {
                    within = true;
                    return Go::Enough;
                };
                if best.is_none_or(|(least, _)| met.distance < least) {
                    best = Some((met.distance, met.points[1]));
                }
                Go::On
            },
        );
        within
            || best.is_some_and(|(_, [x, _, z])| {
                x.abs() < self.half[0] - EDGE && z.abs() < self.half[1] - EDGE
            })
    }
}

impl Fields {
    /// Any collider of the world: noted if it is a height field, which may go
    /// on for `apron` cells on every side.
    pub fn note(&mut self, world: &mut PhysicsWorld, handle: ColliderHandle, apron: usize) {
        let collider = &mut world.colliders[handle];
        let Some(field) = collider.shape().as_heightfield() else {
            return;
        };
        let (rows, columns) = field.num_cells_ij();
        let scale = field.scale().to_array().map(f64::from);
        let heights: Vec<f64> = field
            .heights()
            .data()
            .iter()
            .map(|height| f64::from(*height) * scale[1])
            .collect();
        let cells = [columns, rows].map(|n| n - 2 * apron);
        let step = [scale[0] / columns as f64, scale[2] / rows as f64];
        let [x, z] = [cells[0] as f64 * step[0], cells[1] as f64 * step[1]];
        let turn = collider.rotation().to_array().map(f64::from);
        let straight = turn[3] == 1.;
        let high = heights.iter().fold(0_f64, |most, v| most.max(v.abs()));
        self.fields.push(Field {
            collider: handle,
            at: collider.translation().to_array().map(f64::from),
            turn,
            back: [-turn[0], -turn[1], -turn[2], turn[3]],
            half: [x / 2., z / 2.],
            spread: if straight {
                [x / 2., z / 2.]
            } else {
                [size([x / 2., high, z / 2.]); 2]
            },
            straight,
            within: apron as f64 * step[0].min(step[1]),
            beyond: apron as f64 * step[0].max(step[1]),
            apron,
            cells,
            step,
            heights,
        });
        collider.set_active_hooks(ActiveHooks::FILTER_CONTACT_PAIRS);
    }
    pub fn forget(&mut self, handle: ColliderHandle) {
        self.fields.retain(|field| field.collider != handle);
    }
    pub fn forget_body(&mut self, handle: RigidBodyHandle) {
        self.known.remove(&handle);
    }
    /// The frame of the world is somewhere else: so are they.
    pub fn moved(&mut self, world: &PhysicsWorld) {
        for field in &mut self.fields {
            field.at = world.colliders[field.collider]
                .translation()
                .to_array()
                .map(f64::from);
        }
    }
    pub fn start(&mut self) {
        self.refused.clear();
    }
    /// A body before a step: which fields may not hold which of its parts.
    pub fn watch(&mut self, world: &PhysicsWorld, handle: RigidBodyHandle) {
        let body = &world.bodies[handle];
        if self.fields.is_empty() || !body.is_dynamic() {
            return;
        }
        let parts = self.known.entry(handle).or_insert_with(|| {
            let parts: Vec<Part> = body
                .colliders()
                .iter()
                .filter_map(|&collider| {
                    let part = &world.colliders[collider];
                    let (form, reach) = form_of(part.shape())?;
                    let place = part.position_wrt_parent().copied().unwrap_or_default();
                    Some(Part {
                        collider,
                        form,
                        reach,
                        at: place.translation.to_array().map(f64::from),
                        turn: place.rotation.to_array().map(f64::from),
                    })
                })
                .collect();
            let reach = parts
                .iter()
                .map(|part| size(part.at) + part.reach)
                .fold(0., f64::max);
            Parts { parts, reach }
        });
        let at = body.translation().to_array().map(f64::from);
        let turn = body.rotation().to_array().map(f64::from);
        let velocity = body.linvel().to_array().map(f64::from);
        let dt = f64::from(world.integration_parameters.dt);
        let far = parts.reach + size(velocity) * dt + SLACK;
        for field in &self.fields {
            let out = ((at[0] - field.at[0]).abs() - field.spread[0])
                .max((at[2] - field.at[2]).abs() - field.spread[1]);
            if field.straight && out < -parts.reach || out > far + field.beyond {
                continue;
            }
            let from = turned(field.back, minus(at, field.at));
            let way = turned(field.back, velocity.map(|v| v * dt));
            for part in &parts.parts {
                let local = turned(field.back, turned(turn, part.at));
                let centre = plus(from, local);
                if centre[0].abs() <= field.half[0] && centre[2].abs() <= field.half[1] {
                    continue;
                }
                let turn = product(field.back, product(turn, part.turn));
                if !field.holds(part, centre, turn, way) {
                    self.refused.insert(pair(field.collider, part.collider));
                }
            }
        }
    }
    pub fn refuses(&self) -> bool {
        !self.refused.is_empty()
    }
    pub fn leaves(&self, one: ColliderHandle, other: ColliderHandle) -> bool {
        self.refused.contains(&pair(one, other))
    }
    /// Where a ray meets this field, if the collider is one: `None` when it is not.
    pub fn ray(
        &self,
        handle: ColliderHandle,
        origin: V,
        direction: V,
        most: f64,
    ) -> Option<Option<Reached>> {
        let field = self.fields.iter().find(|field| field.collider == handle)?;
        let origin = turned(field.back, minus(origin, field.at));
        let way = turned(field.back, direction.map(|v| v * most));
        Some(field.first(origin, way).map(|(share, normal)| {
            let length = size(normal);
            Reached {
                distance: share * most,
                normal: turned(field.turn, normal.map(|v| v / length)),
            }
        }))
    }
}
