#![no_std]
//! Optional field ABI, kept out of the small motion-only module.
use core::{panic::PanicInfo, ptr::addr_of_mut, slice};
use this_3d::field::{Error, Grid};

const CELLS: usize = 32_768;
const BANK: usize = 2 * CELLS;
static mut BUFFERS: [f64; 2 * BANK] = [0.0; 2 * BANK];

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[unsafe(no_mangle)]
pub extern "C" fn field_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn field_capacity() -> usize {
    CELLS
}

#[unsafe(no_mangle)]
pub extern "C" fn field_buffer() -> *mut f64 {
    addr_of_mut!(BUFFERS).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn field_step(
    nx: usize,
    ny: usize,
    nz: usize,
    spacing: f64,
    da: f64,
    db: f64,
    forward: f64,
    reverse: f64,
    dt: f64,
) -> u32 {
    let grid = Grid {
        size: [nx, ny, nz],
        spacing,
        diffusion: [da, db],
        rates: [forward, reverse],
    };
    let Ok(n) = grid.len_values() else { return 1 };
    if n > BANK {
        return 1;
    }
    let base = field_buffer();
    // Disjoint banks with checked length. This module has no imports,
    // reentrancy, shared memory or threads. JS copies the result after return.
    let (input, output) = unsafe {
        (
            slice::from_raw_parts(base, n),
            slice::from_raw_parts_mut(base.add(BANK), n),
        )
    };
    match grid.step(dt, input, output) {
        Ok(()) => 0,
        Err(Error::UnstableStep) => 2,
        Err(_) => 1,
    }
}
