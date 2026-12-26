//! Test adapter for the typed solvers. Only accepts the fixtures constructed by
//! scripts/check-water-parity.mjs. This is not a public JSON reader.
use serde_json::{Value as V, json};
use std::io;
use this_3d_lattice::read::Error;
use this_3d_liquid::channel::Channel;
use this_3d_liquid::water::{BedMotion, Friction, Grid, Impulses, Outlet, Side, State, Water};

fn real(v: &V) -> f64 {
    v.as_f64().unwrap()
}
fn index(v: &V) -> usize {
    v.as_u64().unwrap() as usize
}
fn list(v: &V) -> Vec<f64> {
    v.as_array()
        .map(|a| a.iter().map(real).collect())
        .unwrap_or_default()
}
fn rows(v: &V, field: &str) -> Vec<(usize, f64)> {
    v.as_array()
        .into_iter()
        .flatten()
        .map(|r| (index(&r["cell"]), real(&r[field])))
        .collect()
}

fn water(s: &V) -> Result<Water, Error> {
    let h = list(&s["depth"]);
    let reach = s.get("cellWidth").is_some();
    let mut grid = if reach {
        Grid::reach(h.len(), real(&s["cellWidth"]))
    } else {
        Grid::new(
            index(&s["nx"]),
            index(&s["nz"]),
            real(&s["dx"]),
            real(&s["dz"]),
        )
    };
    if let Some(g) = s.get("gravity") {
        grid.gravity = real(g);
    }
    grid.bed = list(&s["bedElevation"]);
    grid.motion = s.get("bedMotion").map(|m| BedMotion {
        offsets: list(&m["offsets"]),
        duration: real(&m["duration"]),
        density: m["hydrostaticDensity"].as_f64(),
    });
    grid.order = s["order"].as_u64().unwrap_or(1) as u8;
    grid.allow_dry = s["allowDry"] == true;
    grid.reflect = s["boundary"] == "reflecting";
    if let Some(p) = s.get("pull") {
        grid.pull = if reach {
            [real(p), 0.]
        } else {
            [real(&p[0]), real(&p[1])]
        };
    }
    if let Some(r) = s.get("friction") {
        let (kind, values) = r.as_object().unwrap().iter().next().unwrap();
        let k = if values.is_number() {
            vec![real(values)]
        } else {
            list(values)
        };
        grid.friction = Some(match kind.as_str() {
            "manning" => Friction::Manning(k),
            "darcy" => Friction::Darcy(k),
            "laminar" => Friction::Laminar(k),
            _ => unreachable!(),
        });
    }
    for p in s["outlets"].as_array().into_iter().flatten() {
        let side = match p["side"].as_str().unwrap() {
            "-x" => Side::MinusX,
            "+x" => Side::PlusX,
            "-z" => Side::MinusZ,
            "+z" => Side::PlusZ,
            _ => unreachable!(),
        };
        grid.outlets.push(Outlet {
            side,
            index: index(&p["index"]),
            crest: real(&p["crest"]),
            coefficient: real(&p["coefficient"]),
        });
    }
    Water::new(
        grid,
        State {
            h,
            x: list(&s[if reach { "discharge" } else { "dischargeX" }]),
            z: list(&s["dischargeZ"]),
        },
    )
}

fn run(case: &V) -> Result<V, Error> {
    let s = &case["spec"];
    let script = case["script"].as_array().unwrap();
    let mut history = Vec::new();
    if let Some(gap) = s.get("gap") {
        let mut channel = Channel::new(
            real(gap),
            real(&s["kinematicViscosity"]),
            s["acceleration"].as_f64().unwrap_or(0.),
            s["intervals"].as_u64().unwrap_or(32) as usize,
            s.get("initialVelocity").map(list),
        )?;
        for step in script {
            let receipt = match channel.advance(real(&step["seconds"])) {
                Ok(n) => json!({"substeps":n}),
                Err(e) => json!({"refused":e.0}),
            };
            history.push(json!({"receipt":receipt,"time":channel.time(),"velocity":channel.velocity(),"spacing":channel.spacing()}));
        }
    } else {
        let mut w = water(s)?;
        for step in script {
            let dt = real(&step["seconds"]);
            let exchange = rows(&step["exchange"], "volume");
            let result = if let Some(v) = step.get("impulses") {
                w.advance_with_impulses(
                    dt,
                    &exchange,
                    Impulses {
                        at_time: real(&step["atTime"]),
                        density: real(&step["density"]),
                        cells: &rows(v, "impulse"),
                    },
                )
            } else {
                w.advance(dt, &exchange)
            };
            let receipt = match result {
                Ok(b) => json!({"substeps":b.substeps,"walls":b.walls,"bed":b.bed,"film":b.film,
                    "friction":b.friction,"pull":b.pull,"exchange":b.exchange}),
                Err(e) => json!({"refused":e.0}),
            };
            let state = w.state();
            let load=w.hydrostatics().map(|h|json!({
                "time":w.time(),"totalDownwardLoad":h.total_downward_load,"actuatedDownwardLoad":h.actuated_downward_load,
                "workOnWater":h.work_on_water,"kineticEnergy":h.kinetic_energy,"potentialEnergy":h.potential_energy,
                "energyResidual":h.energy_residual,
            }));
            history.push(
                json!({"receipt":receipt,"time":w.time(),"depth":state.h,"x":state.x,"z":state.z,
                "outlets":w.outlet_volumes(),"bed":w.bed_elevation(),"load":load}),
            );
        }
    }
    Ok(V::Array(history))
}

fn main() {
    let cases: Vec<V> = serde_json::from_reader(io::stdin().lock()).unwrap();
    let results: Vec<_> = cases
        .iter()
        .map(|c| run(c).unwrap_or_else(|e| json!({"refused":e.0})))
        .collect();
    serde_json::to_writer(io::stdout().lock(), &results).unwrap();
}
