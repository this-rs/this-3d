//! Bridge Nadir's pre-grown root charts to the native two-scale forest
//! solver. The charts are read once. No trees are regrown on the web.
use glam::Vec2;
use serde_json::{Value, json};
use std::cell::RefCell;
use this_3d_flora::ground::{Form, Ground, Kind, Limits, On, Print, Site, Stem};
const SIDE: usize = 64;
const FORMS: usize = 18;
const MAX_STEMS: usize = 32;

#[derive(Default)]
struct Stand {
    forms: Vec<Form>,
    result: Vec<u8>,
}
thread_local! {
    static STAND: RefCell<Stand> = RefCell::default();
    static CHART: RefCell<[u8; SIDE*SIDE]> = const { RefCell::new([0; SIDE*SIDE]) };
    static STEMS: RefCell<[[f32;5];MAX_STEMS]> = const { RefCell::new([[0.;5];MAX_STEMS]) };
}

#[unsafe(no_mangle)]
pub extern "C" fn stand_chart() -> *mut u8 {
    CHART.with(|v| v.borrow_mut().as_mut_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn stand_form(id: usize, reach: f32, tall: f32, crown: f32, trunk: f32) -> u32 {
    STAND.with_borrow_mut(|state| {
        if id == 0 {
            state.forms.clear()
        }
        if state.forms.len() != id
            || id >= FORMS
            || !(0.05..=4.).contains(&reach)
            || !(0.5..=60.).contains(&tall)
            || !(0.01..=25.).contains(&crown)
            || !(0.001..=2.).contains(&trunk)
        {
            return 0;
        }
        let distances = CHART.with_borrow(|bytes| {
            bytes
                .iter()
                .map(|&v| (v as f32 / 127.5 - 1.) * reach)
                .collect()
        });
        state.forms.push(Form {
            print: Print::from_chart(SIDE, reach, distances),
            tall,
            crown,
            trunk,
            family: id / 6,
        });
        1
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn stand_stems() -> *mut f32 {
    STEMS.with_borrow_mut(|v| v.as_mut_ptr().cast())
}

#[unsafe(no_mangle)]
pub extern "C" fn stand_result() -> *const u8 {
    STAND.with_borrow(|v| v.result.as_ptr())
}

fn tree(ground: &Ground<'_>, id: u32, turn: u8) -> Value {
    let things: Vec<_> = ground
        .things(id)
        .iter()
        .map(|t| {
            let kind = match t.kind {
                Kind::Stone => "stone",
                Kind::Fern => "fern",
                Kind::Moss => "moss",
                Kind::Stick => "stick",
            };
            let on = match t.on {
                On::Soil => "soil",
                On::Wood => "wood",
                On::Stone => "stone",
            };
            json!({"kind":kind,"on":on,"x":t.at.x,"z":t.at.y,"size":t.size,"angle":t.turn})
        })
        .collect();
    json!({"id":id,"angle":ground.angle(id,turn),"things":things})
}

fn solve(ground: &mut Ground<'_>, limits: Limits) -> Value {
    match ground.pass(limits) {
        Ok(pass)
            if pass.broken == 0
                && pass.descended.scales.iter().all(|s| s.cut == 0)
                && ground.faults().is_empty() =>
        {
            let trees: Vec<_> = ground
                .standing()
                .iter()
                .map(|&(id, turn)| tree(ground, id, turn))
                .collect();
            let scales: Vec<_> = pass
                .descended
                .scales
                .iter()
                .map(|s| json!({"parts":s.parts,"proved":s.proved}))
                .collect();
            json!({"status":"ok","trees":trees,"scales":scales,"steps":pass.descended.steps})
        }
        Ok(_) => json!({"status":"incomplete"}),
        Err(why) => json!({"status":format!("{why:?}").to_lowercase()}),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn stand_solve(count: usize, seed: u64, rock: f32, dx: f32, dz: f32) -> usize {
    STAND.with_borrow_mut(|state| {
        state.result.clear();
        if count > MAX_STEMS
            || state.forms.len() != FORMS
            || !(0.0..=1.0).contains(&rock)
            || !dx.is_finite()
            || !dz.is_finite()
        {
            return 0;
        }
        let mut stems = Vec::with_capacity(count);
        for [x, z, id, scale, worth] in &STEMS.with_borrow(|v| *v)[..count] {
            if !(x.abs() <= 1e6
                && z.abs() <= 1e6
                && *id == (*id as usize) as f32
                && (*id as usize) < FORMS)
                || !(0.01..=2.).contains(scale)
                || !(1.0..=1_000.0).contains(worth)
                || worth.fract() != 0.
                || state.forms[*id as usize].print.reach * scale > 4.
            {
                return 0;
            }
            stems.push(Stem {
                at: Vec2::new(*x, *z),
                form: *id as usize,
                scale: *scale,
                worth: *worth as u32,
            });
        }
        let site = Site {
            seed,
            rock,
            north: Vec2::NEG_Y,
            down: Vec2::new(dx, dz).normalize_or_zero(),
        };
        let mut ground = Ground::new(&state.forms, stems, site);
        let mut limits = Limits {
            seed,
            steps: 2_000_000,
            ..Limits::default()
        };
        limits.each.steps = 35_000;
        let output = solve(&mut ground, limits);
        serde_json::to_writer(&mut state.result, &output).expect("finite forest record");
        state.result.len()
    })
}
