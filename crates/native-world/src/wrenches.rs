//! Forces and torques a host applies for one step: the `wrenches` of the web
//! world, with the same bounds.
use super::*;

/// Greatest force (N) or torque (N·m), as a norm. Same rule as
/// `MAX_WRENCH_MAGNITUDE` in `web/src/world.js`.
const MAX_MAGNITUDE: f64 = 1e6;
const MAX_WRENCHES: usize = 4096;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WrenchSpec {
    body: String,
    /// The tick the world is at when it is asked: the step to the next one feels it.
    #[serde(rename = "atTick")]
    at_tick: u32,
    #[serde(default)]
    force: [f64; 3],
    #[serde(default)]
    torque: [f64; 3],
}
fn bounded(v: [f64; 3]) -> bool {
    within(v, -MAX_MAGNITUDE, MAX_MAGNITUDE)
        && v.iter().map(|x| x * x).sum::<f64>().sqrt() <= MAX_MAGNITUDE
}

pub fn schedule<'a>(
    specs: &'a [WrenchSpec],
    ticks: u32,
    authored: &BTreeMap<&str, &Body>,
) -> Result<BTreeMap<u32, Vec<&'a WrenchSpec>>, Error> {
    if specs.len() > MAX_WRENCHES {
        return Err(invalid("Native wrench budget exceeded (4096)"));
    }
    let mut out: BTreeMap<u32, Vec<&WrenchSpec>> = BTreeMap::new();
    for spec in specs {
        let at = out.entry(spec.at_tick).or_default();
        if authored.get(spec.body.as_str()).map(|b| b.mode) != Some(Mode::Dynamic)
            || spec.at_tick >= ticks
            || !bounded(spec.force)
            || !bounded(spec.torque)
            || at.iter().any(|other| other.body == spec.body)
        {
            return Err(invalid(format!("Invalid native wrench: {}", spec.body)));
        }
        at.push(spec);
    }
    Ok(out)
}

pub fn push(
    physics: &mut PhysicsWorld,
    handles: &BTreeMap<&str, RigidBodyHandle>,
    due: Option<Vec<&WrenchSpec>>,
) -> Vec<RigidBodyHandle> {
    let mut pushed = Vec::new();
    for spec in due.into_iter().flatten() {
        let Some(handle) = handles.get(spec.body.as_str()) else {
            continue; // gone below the world
        };
        let body = &mut physics.bodies[*handle];
        if spec.force != [0.; 3] {
            body.add_force(vec3(spec.force), true);
        }
        if spec.torque != [0.; 3] {
            body.add_torque(vec3(spec.torque), true);
        }
        pushed.push(*handle);
    }
    pushed
}
pub fn release(physics: &mut PhysicsWorld, pushed: Vec<RigidBodyHandle>) {
    for handle in pushed {
        if let Some(body) = physics.bodies.get_mut(handle) {
            body.reset_forces(false);
            body.reset_torques(false);
        }
    }
}
