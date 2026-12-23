//! A lattice as one side of a network, and sides so simple that what a network
//! makes of them is known in closed form.

use crate::lattice::{Input, Lattice, Spec, State};
use crate::network::{Banks, Figures, Law, Side, SideState, View};
use crate::read::{Error, list, object, triple};
use std::any::Any;
use std::rc::Rc;
use this_3d_json::Value;

fn fail(message: impl Into<String>) -> Error {
    Error(format!("lattice world: {}", message.into()))
}

/// A lattice in three directions: it takes momentum node by node, in the middle of its tick, and shows where its nodes
/// are and how fast they are about to set out. The twin of `latticeSide` in `web/src/lattice-world.js`, with
/// `turns: false`: it exchanges momentum alone. What it is given is an [`Input`]: a pin gets where it is told at a steady
/// speed by the end of the window, which has `pace` of its ticks; who leaves does at its first.
pub struct LatticeSide {
    id: String,
    pace: u32,
    producer: String,
    lattice: Lattice,
    latest: Rc<State>,
    first: Rc<State>,
    inside: f64,
}
/// What a law reads of a lattice.
pub struct LatticeView {
    pub tick: u32,
    pub mass: Vec<f64>,
    pub pinned: Vec<bool>,
    pub gone: Vec<bool>,
    pub position: Vec<f64>,
    pub velocity: Vec<f64>,
    /// How fast each node is about to set out, what it has been given in this tick included.
    pub ahead: Vec<f64>,
}
impl LatticeSide {
    /// `producer` names the build whose checkpoints it writes and reads.
    pub fn new(id: &str, spec: Spec, pace: u32, producer: &str) -> LatticeSide {
        let lattice = Lattice::new(spec);
        let first = Rc::new(lattice.state());
        let spec = lattice.spec();
        // What its links pass each other in a tick when they are a hundredth too long.
        let mut inside = 0.;
        for link in &spec.links {
            inside += 0.01 * link.stiffness * link.rest * spec.dt;
        }
        LatticeSide {
            id: id.to_owned(),
            pace,
            producer: producer.to_owned(),
            latest: first.clone(),
            first,
            inside,
            lattice,
        }
    }
    fn state_of(state: &SideState) -> Rc<State> {
        state
            .clone()
            .downcast::<State>()
            .expect("a state of a lattice")
    }
    fn hold(&mut self, state: &Rc<State>) {
        if !Rc::ptr_eq(state, &self.latest) {
            self.lattice.set(state);
            self.latest = state.clone();
        }
    }
    fn input(&self, state: &State, given: Option<&dyn Any>) -> (Input, Vec<usize>) {
        let given = given.map(|given| given.downcast_ref::<Input>().expect("a step of a lattice"));
        let mut input = given.cloned().unwrap_or_default();
        let left = self.pace - state.tick % self.pace;
        for (node, position) in &mut input.pins {
            for (k, to) in position.iter_mut().enumerate() {
                let from = state.positions[3 * *node + k];
                *to = from + (*to - from) / f64::from(left);
            }
        }
        let leaving = std::mem::take(&mut input.retire);
        (
            input,
            if left == self.pace {
                leaving
            } else {
                Vec::new()
            },
        )
    }
    fn momentum(&self, state: &State, of: impl Fn(f64) -> f64, start: f64) -> Vec<f64> {
        let mut sum = vec![start; 3];
        for (i, node) in self.lattice.spec().nodes.iter().enumerate() {
            if !node.pinned && !state.gone[i] {
                for (k, sum) in sum.iter_mut().enumerate() {
                    *sum += node.mass * of(state.velocities[3 * i + k]);
                }
            }
        }
        sum
    }
}
impl Side for LatticeSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "lattice"
    }
    fn period(&self) -> f64 {
        self.lattice.spec().dt
    }
    fn exchanges(&self) -> Vec<(String, usize)> {
        vec![("momentum".to_owned(), self.lattice.spec().nodes.len())]
    }
    fn resolution(&self) -> Vec<(String, f64)> {
        let spec = self.lattice.spec();
        vec![
            ("period".to_owned(), spec.dt),
            ("nodes".to_owned(), spec.nodes.len() as f64),
            ("links".to_owned(), spec.links.len() as f64),
        ]
    }
    fn identity(&self) -> String {
        format!("{}:{}", self.lattice.signature(), self.pace)
    }
    fn initial(&mut self) -> SideState {
        self.first.clone()
    }
    fn view(&mut self, state: &SideState, given: Option<&dyn Any>) -> View {
        let state = LatticeSide::state_of(state);
        let (input, leaving) = self.input(&state, given);
        self.hold(&state);
        let ahead = self.lattice.ahead(&input);
        let spec = self.lattice.spec();
        let mut gone = state.gone.clone();
        for node in leaving {
            gone[node] = true;
        }
        Rc::new(LatticeView {
            tick: state.tick,
            mass: spec.nodes.iter().map(|node| node.mass).collect(),
            pinned: spec.nodes.iter().map(|node| node.pinned).collect(),
            gone,
            position: state.positions.clone(),
            velocity: state.velocities.clone(),
            // A step that will be refused shows no speed: the refusal comes with it.
            ahead: ahead.unwrap_or_else(|_| state.velocities.clone()),
        })
    }
    fn foresees(&self) -> bool {
        true
    }
    fn foresee(
        &mut self,
        state: &SideState,
        received: &Banks,
        _since: f64,
        given: Option<&dyn Any>,
    ) -> Option<View> {
        let mut view = self
            .view(state, given)
            .downcast::<LatticeView>()
            .expect("a view of a lattice");
        let seen = Rc::get_mut(&mut view).expect("just made");
        let (given, _) = received.get("momentum").as_chunks::<3>();
        for (i, momentum) in given.iter().enumerate() {
            if !seen.pinned[i] {
                for (k, by) in momentum.iter().enumerate() {
                    seen.ahead[3 * i + k] += by / seen.mass[i];
                }
            }
        }
        Some(view)
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        let state = LatticeSide::state_of(state);
        let (mut input, leaving) = self.input(&state, given);
        let (given, _) = received.get("momentum").as_chunks::<3>();
        for (node, by) in given.iter().enumerate() {
            if by.iter().any(|v| *v != 0.) {
                input.impulses.push((node, *by));
            }
        }
        input.retire = leaving;
        self.hold(&state);
        self.lattice.step(&input)?;
        self.latest = Rc::new(self.lattice.state());
        Ok(self.latest.clone())
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        let state = LatticeSide::state_of(state);
        let ledger = &state.ledger;
        let had = (0..3)
            .map(|k| ledger.impulse[k] + ledger.forced[k] - ledger.taken[k])
            .collect();
        Some((
            vec![("momentum".to_owned(), self.momentum(&state, |v| v, 0.))],
            vec![("momentum".to_owned(), had)],
        ))
    }
    fn scale(&mut self, state: &SideState) -> Option<Figures> {
        let state = LatticeSide::state_of(state);
        let sum: f64 = {
            let mut sum = self.inside;
            for (i, node) in self.lattice.spec().nodes.iter().enumerate() {
                if !node.pinned {
                    for k in 0..3 {
                        sum += node.mass * state.velocities[3 * i + k].abs();
                    }
                }
            }
            sum
        };
        Some(vec![("momentum".to_owned(), vec![sum; 3])])
    }
    fn encode(&mut self, state: &SideState) -> Value {
        let state = LatticeSide::state_of(state);
        self.hold(&state);
        let mut pairs = vec![("frame".to_owned(), list([0.; 3]))];
        if let Value::Pairs(own) = self.lattice.checkpoint(&self.producer) {
            pairs.extend(own);
        }
        Value::Pairs(pairs)
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        let Value::Pairs(pairs) = saved else {
            return Err(fail("invalid checkpoint"));
        };
        if triple(saved.get("frame"), 1e6) != Some([0.; 3]) {
            return Err(fail("invalid checkpoint"));
        }
        let own: Vec<_> = pairs
            .iter()
            .filter(|(key, _)| key != "frame")
            .cloned()
            .collect();
        let state = self
            .lattice
            .read_checkpoint(&Value::Pairs(own), &self.producer)?;
        Ok(Rc::new(state))
    }
}

/// One mass, in one dimension or more, that nothing but the network pushes, evenly over each of its steps; `own` ties it
/// to its start by a spring of its own. The twin of `pointSide` in `web/support/coupling-points.mjs`.
pub struct PointSide {
    pub id: String,
    pub mass: f64,
    pub position: Vec<f64>,
    pub velocity: Vec<f64>,
    pub period: f64,
    pub own: f64,
}
pub struct PointView {
    pub mass: f64,
    pub position: Vec<f64>,
    pub velocity: Vec<f64>,
}
struct Point {
    position: Vec<f64>,
    velocity: Vec<f64>,
    given: Vec<f64>,
}
impl PointSide {
    fn go(&self, state: &Point, received: &[f64], seconds: f64) -> Point {
        let mut next = Point {
            position: Vec::new(),
            velocity: Vec::new(),
            given: Vec::new(),
        };
        for (k, home) in self.position.iter().enumerate() {
            let (x, v) = (state.position[k], state.velocity[k]);
            let there = x + seconds
                * (v + (received[k] - self.own * (x - home) * seconds) / (2. * self.mass));
            let pull = -self.own * (there + x - 2. * home) / 2. * seconds;
            next.position.push(there);
            next.velocity.push(v + (received[k] + pull) / self.mass);
            next.given.push(state.given[k] + pull);
        }
        next
    }
    fn show(&self, point: &Point) -> View {
        Rc::new(PointView {
            mass: self.mass,
            position: point.position.clone(),
            velocity: point.velocity.clone(),
        })
    }
}
fn point(state: &SideState) -> &Point {
    state.downcast_ref::<Point>().expect("a state of a point")
}
impl Side for PointSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "point"
    }
    fn period(&self) -> f64 {
        self.period
    }
    fn exchanges(&self) -> Vec<(String, usize)> {
        vec![("momentum".to_owned(), 1)]
    }
    fn resolution(&self) -> Vec<(String, f64)> {
        vec![("period".to_owned(), self.period)]
    }
    fn identity(&self) -> String {
        let write = |v: f64| Value::Number(v).json(false);
        format!("point/{}/{}", write(self.mass), write(self.own))
    }
    fn initial(&mut self) -> SideState {
        Rc::new(Point {
            position: self.position.clone(),
            velocity: self.velocity.clone(),
            given: vec![0.; self.position.len()],
        })
    }
    fn view(&mut self, state: &SideState, _given: Option<&dyn Any>) -> View {
        self.show(point(state))
    }
    fn foresees(&self) -> bool {
        true
    }
    fn foresee(
        &mut self,
        state: &SideState,
        received: &Banks,
        since: f64,
        _given: Option<&dyn Any>,
    ) -> Option<View> {
        Some(self.show(&self.go(point(state), received.get("momentum"), since)))
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        _given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        Ok(Rc::new(self.go(
            point(state),
            received.get("momentum"),
            self.period,
        )))
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        let state = point(state);
        let held = state.velocity.iter().map(|v| self.mass * v).collect();
        Some((
            vec![("momentum".to_owned(), held)],
            vec![("momentum".to_owned(), state.given.clone())],
        ))
    }
    fn encode(&mut self, state: &SideState) -> Value {
        let state = point(state);
        object(vec![
            ("position", list(state.position.iter().copied())),
            ("velocity", list(state.velocity.iter().copied())),
            ("given", list(state.given.iter().copied())),
        ])
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        let n = self.position.len();
        let read = |key: &str| crate::read::numbers(saved.get(key), n, -1e18, 1e18);
        match (read("position"), read("velocity"), read("given")) {
            (Some(position), Some(velocity), Some(given)) => Ok(Rc::new(Point {
                position,
                velocity,
                given,
            })),
            _ => Err(Error("no point".to_owned())),
        }
    }
}

/// A spring and a damper between two points, or between a node of a lattice, first, and a point.
pub struct Strut {
    pub node: Option<usize>,
    pub stiffness: f64,
    pub damping: f64,
}
impl Law for Strut {
    fn id(&self) -> String {
        let write = |v: f64| Value::Number(v).json(false);
        let (stiffness, damping) = (write(self.stiffness), write(self.damping));
        match self.node {
            None => format!("strut/{stiffness}/{damping}"),
            Some(node) => format!("tether/{node}/{stiffness}/{damping}"),
        }
    }
    fn reads(&self) -> [String; 2] {
        let first = if self.node.is_some() {
            "lattice"
        } else {
            "point"
        };
        [first.to_owned(), "point".to_owned()]
    }
    fn exchange(
        &self,
        a: &View,
        b: &View,
        dt: f64,
        into_a: &mut Banks,
        into_b: &mut Banks,
        _time: f64,
    ) -> Result<Figures, Error> {
        let b = b.downcast_ref::<PointView>().expect("a view of a point");
        let (at, place, speed): (usize, &[f64], &[f64]) = match self.node {
            None => {
                let a = a.downcast_ref::<PointView>().expect("a view of a point");
                (0, &a.position, &a.velocity)
            }
            Some(node) => {
                let a = a
                    .downcast_ref::<LatticeView>()
                    .expect("a view of a lattice");
                let own = 3 * node..3 * node + 3;
                (3 * node, &a.position[own.clone()], &a.ahead[own])
            }
        };
        let (into_a, into_b) = (into_a.bank("momentum"), into_b.bank("momentum"));
        for k in 0..place.len() {
            let push = (self.stiffness * (b.position[k] - place[k])
                + self.damping * (b.velocity[k] - speed[k]))
                * dt;
            into_a[at + k] += push;
            into_b[k] -= push;
        }
        Ok(Figures::new())
    }
}
