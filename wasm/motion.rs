#![no_std]

use core::panic::PanicInfo;
use core::ptr::addr_of_mut;
use this_3d::POSE_STRIDE;

const CAPACITY: usize = 128;
const BANK: usize = CAPACITY * POSE_STRIDE;

// This ABI is built for a single-threaded WASM instance with unshared memory.
static mut POSES: [f64; 3 * BANK] = [0.0; 3 * BANK];
static mut FRAME_REMAINDER: f64 = 0.0;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[unsafe(no_mangle)]
pub extern "C" fn motion_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn pose_capacity() -> usize {
    CAPACITY
}

#[unsafe(no_mangle)]
pub extern "C" fn pose_buffer() -> *mut f64 {
    addr_of_mut!(POSES).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn interpolate_poses(count: usize, alpha: f64) {
    let len = count.min(CAPACITY) * POSE_STRIDE;
    let p = pose_buffer();
    // The three banks are disjoint, bounded, and no caller aliases them during
    // this synchronous WebAssembly call. The module has no imports or threads.
    unsafe {
        this_3d::interpolate_poses(
            core::slice::from_raw_parts(p, len),
            core::slice::from_raw_parts(p.add(BANK), len),
            alpha,
            core::slice::from_raw_parts_mut(p.add(2 * BANK), len),
        );
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn fixed_frame(accumulator: f64, elapsed: f64) -> u32 {
    let frame = this_3d::fixed_frame(accumulator, elapsed);
    unsafe {
        FRAME_REMAINDER = frame.remainder;
    }
    frame.steps
}

#[unsafe(no_mangle)]
pub extern "C" fn frame_remainder() -> f64 {
    unsafe { FRAME_REMAINDER }
}
