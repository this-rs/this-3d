#![no_std]
//! Stateless Nadir height queries, in double precision throughout.
use core::panic::PanicInfo;
use this_3d::planet::{self, Detail, Math};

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

fn detail(mode: u32) -> Option<Detail> {
    match mode {
        0 => Some(Detail::Fine),
        1 => Some(Detail::Relief),
        2 => Some(Detail::Orbit),
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn planet_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn planet_elevation(x: f64, z: f64) -> f64 {
    planet::elevation::<Host>(x, z)
}

#[unsafe(no_mangle)]
pub extern "C" fn planet_height(x: f64, y: f64, z: f64, mode: u32) -> f64 {
    let Some(detail) = detail(mode) else {
        return f64::NAN;
    };
    planet::height::<Host>([x, y, z], detail)
}

#[unsafe(no_mangle)]
pub extern "C" fn planet_sample(x: f64, z: f64, c: f64, s: f64, u: f64, v: f64, mode: u32) -> f64 {
    let Some(detail) = detail(mode) else {
        return f64::NAN;
    };
    planet::sample::<Host>(x, z, [c, s, u, v], detail)
}
