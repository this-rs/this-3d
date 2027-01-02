#![no_std]
//! One planner of resident sky tiles per instance. The host writes a view
//! into `sky_input`, then reads `sky_plan` tiles from `sky_list`.
use core::{cell::UnsafeCell, panic::PanicInfo};
use this_3d::{
    planet::Math,
    sky_tiles::{CAPACITY, Plan, Shell, SkyTiles, Tile, View},
};

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn sin(x: f64) -> f64;
    fn sqrt(x: f64) -> f64;
}

struct Host;

impl Math for Host {
    fn sin(x: f64) -> f64 {
        // The host imports are ordinary scalar functions, with no memory access.
        unsafe { sin(x) }
    }
    fn sqrt(x: f64) -> f64 {
        unsafe { sqrt(x) }
    }
}

const INPUTS: usize = 20;

struct State {
    input: [f64; INPUTS],
    list: [Tile; CAPACITY],
    tiles: SkyTiles,
    plan: Plan,
}

struct Single(UnsafeCell<State>);
// A module instance runs on a single thread and never calls itself back.
unsafe impl Sync for Single {}

static STATE: Single = Single(UnsafeCell::new(State {
    input: [0.0; INPUTS],
    list: [Tile {
        column: 0,
        row: 0,
        azimuth: 0,
    }; CAPACITY],
    tiles: SkyTiles::new(),
    plan: Plan {
        count: 0,
        visible: 0,
        centre: 0.0,
    },
}));

#[unsafe(no_mangle)]
pub extern "C" fn sky_abi() -> u32 {
    1
}

/// Right, up and back axes, two focal lengths, eye, heading, seconds, pixel
/// angle, then the floor, speed and tolerance of the shell.
#[unsafe(no_mangle)]
pub extern "C" fn sky_input() -> *mut f64 {
    unsafe { (&raw mut (*STATE.0.get()).input).cast() }
}

#[unsafe(no_mangle)]
pub extern "C" fn sky_list() -> *const u32 {
    unsafe { (&raw const (*STATE.0.get()).list).cast() }
}

/// Number of tiles to integrate, or -1 for a direct integration.
#[unsafe(no_mangle)]
pub extern "C" fn sky_plan() -> i32 {
    let state = unsafe { &mut *STATE.0.get() };
    let v = &state.input;
    let axis = |i: usize| [v[i], v[i + 1], v[i + 2]];
    let view = View {
        right: axis(0),
        up: axis(3),
        back: axis(6),
        focal: [v[9], v[10]],
        eye: axis(11),
        heading: v[14],
        seconds: v[15],
        pixel_angle: v[16],
    };
    let shell = Shell {
        floor: v[17],
        speed: v[18],
        tolerance: v[19],
    };
    match state.tiles.plan::<Host>(&view, &shell, &mut state.list) {
        Some(plan) => {
            state.plan = plan;
            plan.count as i32
        }
        None => -1,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sky_visible() -> u32 {
    unsafe { (*STATE.0.get()).plan.visible as u32 }
}

#[unsafe(no_mangle)]
pub extern "C" fn sky_centre() -> f64 {
    unsafe { (*STATE.0.get()).plan.centre }
}

#[unsafe(no_mangle)]
pub extern "C" fn sky_invalidate() {
    unsafe { (*STATE.0.get()).tiles.invalidate() }
}
