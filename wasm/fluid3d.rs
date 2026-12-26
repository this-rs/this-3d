#![no_std]
//! One atomic MAC velocity step, optionally transporting a passive fraction.
use core::{panic::PanicInfo, ptr::addr_of_mut};
use this_3d::fluid::{FluidError, MIN_CELLS, StepOptions};
use this_3d::fluid3d::{Axis, Fields, FluxOptions, Grid, Physics, Slip};

const CELLS: usize = 32_768;
// For N cells the faces number N*(3 + 1/nx + 1/ny + 1/nz) <= 4N.
// The public bank adds N fractions and four diagnostic values. Scratch is
// one face set + 4N for velocity, or two face sets + 5N with transport.
const _: () = assert!(MIN_CELLS >= 3);
const PUBLIC: usize = 5 * CELLS + 4;
const SCRATCH: usize = 13 * CELLS;
static mut BUFFERS: [f64; PUBLIC + SCRATCH] = [0.; PUBLIC + SCRATCH];

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[unsafe(no_mangle)]
pub extern "C" fn fluid3d_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn fluid3d_capacity() -> usize {
    CELLS
}

#[unsafe(no_mangle)]
pub extern "C" fn fluid3d_buffer() -> *mut f64 {
    addr_of_mut!(BUFFERS).cast()
}

fn boundary(code: u32) -> Option<Axis> {
    use Slip::{Free, NoSlip};
    let (low, high) = match code {
        0 => return Some(Axis::Periodic),
        1 => (Free, Free),
        2 => (NoSlip, NoSlip),
        3 => (Free, NoSlip),
        4 => (NoSlip, Free),
        _ => return None,
    };
    Some(Axis::Walls { low, high })
}

fn status(error: FluidError) -> u32 {
    match error {
        FluidError::InvalidGrid => 1,
        FluidError::InvalidTimeStep => 2,
        FluidError::InvalidOptions => 3,
        FluidError::InvalidInput(_) => 4,
        FluidError::InvalidLength { .. } => 5,
        FluidError::NonFinite(_) => 6,
        FluidError::BoundaryViolation => 7,
        FluidError::CflExceeded { .. } => 8,
        FluidError::NotConverged { .. } => 9,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn fluid3d_step(
    nx: usize,
    ny: usize,
    nz: usize,
    h: f64,
    bx: u32,
    by: u32,
    bz: u32,
    dt: f64,
    nu: f64,
    ax: f64,
    ay: f64,
    az: f64,
    tolerance: f64,
    max_iterations: u32,
    max_cfl: f64,
    with_fraction: u32,
    max_velocity_correction: f64,
) -> u32 {
    let [Some(x), Some(y), Some(z)] = [bx, by, bz].map(boundary) else {
        return 1;
    };
    let Ok(grid) = Grid::with_boundaries(nx, ny, nz, h, [x, y, z]) else {
        return 1;
    };
    if grid.cell_count() > CELLS {
        return 1;
    }
    if with_fraction > 1 {
        return 3;
    }

    // SAFETY: this synchronous module has no imports, threads or shared
    // memory. The host can access the array only between calls. All slices
    // below are disjoint, with lengths computed by the validated grid.
    let buffers = unsafe { &mut *addr_of_mut!(BUFFERS) };
    let (data, scratch) = buffers.split_at_mut(PUBLIC);
    let (u, rest) = data.split_at_mut(grid.u_len());
    let (v, rest) = rest.split_at_mut(grid.v_len());
    let (w, rest) = rest.split_at_mut(grid.w_len());
    let (fraction, rest) = rest.split_at_mut(grid.cell_count());
    let report = &mut rest[..4];
    let physics = Physics {
        nu,
        acceleration: [ax, ay, az],
    };
    let step = StepOptions {
        tolerance,
        max_iterations,
        max_cfl,
    };
    let result = if with_fraction == 1 {
        grid.step_with_fraction(
            Fields { u, v, w },
            fraction,
            dt,
            physics,
            &mut scratch[..grid.fraction_step_workspace_len()],
            FluxOptions {
                step,
                max_velocity_correction,
            },
        )
        .map(|r| {
            [
                f64::from(r.iterations),
                r.projected_divergence_rms,
                r.transported_divergence_rms,
                r.max_velocity_correction,
            ]
        })
    } else {
        grid.step(
            Fields { u, v, w },
            dt,
            physics,
            &mut scratch[..grid.step_workspace_len()],
            step,
        )
        .map(|iterations| {
            let rms = grid.divergence_rms(u, v, w);
            [f64::from(iterations), rms, rms, 0.]
        })
    };
    match result {
        Ok(values) => {
            report.copy_from_slice(&values);
            0
        }
        Err(error) => status(error),
    }
}
