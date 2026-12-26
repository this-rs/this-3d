//! First-order Saint-Venant solver. Each face has one Rusanov flux, shared by
//! the two cells. A step in the bed changes only the normal forces they see.

use super::*;
use crate::math::most;

#[derive(Clone, Copy, Default)]
struct Cell {
    h: f64,
    q: [f64; 2],
    velocity: [f64; 2],
    pressure: f64,
    wave: f64,
    bed: f64,
}

#[derive(Clone, Copy, Default)]
struct Flux {
    mass: f64,
    normal: f64,
    other: f64,
    tangent: f64,
}

fn pressure(gravity: f64, h: f64) -> f64 {
    0.5 * gravity * (h * h)
}

fn across(left: &Cell, right: &Cell, axis: usize, gravity: f64, bed: bool, reach: bool) -> Flux {
    let (ul, ur) = (left.velocity[axis], right.velocity[axis]);
    let tangent = 1 - axis;
    if !bed {
        let a = (ul.abs() + left.wave).max(ur.abs() + right.wave);
        let (ql, qr) = (left.q[axis], right.q[axis]);
        let (tl, tr) = (left.q[tangent], right.q[tangent]);
        // The reach computes each cell's momentum flux before adding them.
        // Keep this grouping distinct from the 2D solver for replay.
        let sum = if reach {
            (ql * ul + left.pressure) + (qr * ur + right.pressure)
        } else {
            ql * ul + left.pressure + qr * ur + right.pressure
        };
        let normal = 0.5 * (sum - a * (qr - ql));
        return Flux {
            mass: 0.5 * (ql + qr - a * (right.h - left.h)),
            normal,
            other: normal,
            tangent: 0.5 * (tl * ul + tr * ur - a * (tr - tl)),
        };
    }

    // Hydrostatic reconstruction over the higher bed (Audusse et al.).
    // Subtract only the rise, so a large common elevation cancels first.
    let rise = right.bed - left.bed;
    let hl = most(0., left.h - most(0., rise));
    let hr = most(0., right.h - most(0., -rise));
    let (ql, qr) = (hl * ul, hr * ur);
    let (tl, tr) = (hl * left.velocity[tangent], hr * right.velocity[tangent]);
    let a = (ul.abs() + (gravity * hl).sqrt()).max(ur.abs() + (gravity * hr).sqrt());
    let (pl, pr) = (pressure(gravity, hl), pressure(gravity, hr));
    let normal = 0.5 * (ql * ul + pl + qr * ur + pr - a * (qr - ql));
    Flux {
        mass: 0.5 * (ql + qr - a * (hr - hl)),
        normal: normal - pl + left.pressure,
        other: normal - pr + right.pressure,
        tangent: 0.5 * (tl * ul + tr * ur - a * (tr - tl)),
    }
}

// Index the four borders once. The outlet ledger stays in the grid's order.
struct Walls<'a> {
    grid: &'a Grid,
    ports: Vec<Option<usize>>,
}

impl<'a> Walls<'a> {
    fn offset(grid: &Grid, side: Side) -> usize {
        match side {
            Side::MinusX => 0,
            Side::PlusX => grid.nz,
            Side::MinusZ => 2 * grid.nz,
            Side::PlusZ => 2 * grid.nz + grid.nx,
        }
    }

    fn new(grid: &'a Grid) -> Self {
        let mut ports = if grid.outlets.is_empty() {
            Vec::new()
        } else {
            vec![None; 2 * (grid.nx + grid.nz)]
        };
        for (i, port) in grid.outlets.iter().enumerate() {
            ports[Self::offset(grid, port.side) + port.index] = Some(i);
        }
        Self { grid, ports }
    }

    fn face(
        &self,
        side: Side,
        index: usize,
        cell: &Cell,
        dt: f64,
        balance: &mut Balance,
    ) -> Result<Flux, Error> {
        let grid = self.grid;
        let (axis, sign, width) = match side {
            Side::MinusX => (0, -1., grid.dz),
            Side::PlusX => (0, 1., grid.dz),
            Side::MinusZ => (1, -1., grid.dx),
            Side::PlusZ => (1, 1., grid.dx),
        };
        let u = cell.velocity[axis];
        if let Some(&Some(i)) = self.ports.get(Self::offset(grid, side) + index) {
            let port = &grid.outlets[i];
            let head = most(0., cell.h - most(0., port.crest - cell.bed));
            let critical = 2. * head / 3.;
            let q = port.coefficient * grid.gravity.sqrt() * critical * critical.sqrt();
            if q != 0. {
                balance.spilt[i] += dt * width * q;
                if !balance.spilt[i].is_finite() {
                    return Err(grid.error("outlet volume"));
                }
                let mass = sign * q;
                let normal = cell.pressure + mass * u;
                return Ok(Flux {
                    mass,
                    normal,
                    other: normal,
                    tangent: mass * cell.velocity[1 - axis],
                });
            }
        }
        // A closed face reflects the normal discharge in a ghost cell.
        let q = cell.q[axis];
        let normal = q * u + cell.pressure + sign * (u.abs() + cell.wave) * q;
        Ok(Flux {
            mass: 0.,
            normal,
            other: normal,
            tangent: 0.,
        })
    }
}

pub(super) fn advance(
    grid: &Grid,
    state: &mut State,
    start: f64,
    seconds: f64,
    balance: &mut Balance,
    work: &mut f64,
) -> Result<(), Error> {
    let (nx, nz) = (grid.nx, grid.nz);
    let (dx, dz) = (grid.dx, grid.dz);
    let n = nx * nz;
    let reach = nz == 1;
    let motion = grid
        .motion
        .as_ref()
        .filter(|m| m.offsets.iter().any(|d| *d != 0.));
    let bed = motion.is_some() || grid.has_bed();
    let dry_limit = if reach { 0. } else { FILM_DEPTH };
    let walls = Walls::new(grid);
    let mut cells = vec![Cell::default(); n];
    let mut fx = vec![Flux::default(); n];
    let mut fz = vec![Flux::default(); if reach { 0 } else { n }];
    let mut elapsed = 0.;
    while elapsed < seconds {
        if balance.substeps >= MAX_SUBSTEPS {
            return Err(grid.error("CFL substep budget"));
        }
        let (mut ax, mut az) = (0_f64, 0_f64);
        for i in 0..n {
            let h = state.h[i];
            let q = [state.x[i], state.z[i]];
            let velocity = if grid.allow_dry && h <= dry_limit {
                [0.; 2]
            } else {
                [q[0] / h, q[1] / h]
            };
            let wave = (grid.gravity * h).sqrt();
            cells[i] = Cell {
                h,
                q,
                velocity,
                pressure: pressure(grid.gravity, h),
                wave,
                bed: grid.bed[i],
            };
            ax = ax.max(velocity[0].abs() + wave);
            az = az.max(velocity[1].abs() + wave);
        }
        // A dry grid has zero wave speed and can take the whole remaining step.
        let remaining = seconds - elapsed;
        let dt = remaining.min(if reach {
            0.45 * dx / ax
        } else {
            0.4 / (ax / dx + az / dz)
        });
        let (rx, rz) = (dt / dx, dt / dz);
        // Freeze the geometry at the midpoint. The floor moves the surface
        // with it, without injecting water.
        if let Some(m) = motion {
            let f = m.fraction(start + elapsed + dt / 2.);
            for (cell, d) in cells.iter_mut().zip(&m.offsets) {
                cell.bed += d * f;
            }
        }
        let mut ground = [0.; 2];
        for z in 0..nz {
            for x in 0..nx {
                let i = z * nx + x;
                if grid.reflect && x == nx - 1 {
                    fx[i] = walls.face(Side::PlusX, z, &cells[i], dt, balance)?;
                } else {
                    let j = if x == nx - 1 { z * nx } else { i + 1 };
                    fx[i] = across(&cells[i], &cells[j], 0, grid.gravity, bed, reach);
                    if bed {
                        ground[0] += fx[i].other - fx[i].normal;
                    }
                }
                if reach {
                    continue;
                }
                if grid.reflect && z == nz - 1 {
                    fz[i] = walls.face(Side::PlusZ, x, &cells[i], dt, balance)?;
                } else {
                    let k = if z == nz - 1 { x } else { i + nx };
                    fz[i] = across(&cells[i], &cells[k], 1, grid.gravity, bed, false);
                    if bed {
                        ground[1] += fz[i].other - fz[i].normal;
                    }
                }
            }
        }

        // Preserve the summation order of the web ledger, +X then +Z,
        // followed by the two negative sides in cell order.
        let mut wall = [0.; 2];
        if grid.reflect {
            for z in 0..nz {
                let face = fx[z * nx + nx - 1];
                wall[0] -= dz * face.normal;
                wall[1] -= dz * face.tangent;
            }
            if !reach {
                for face in &fz[n - nx..] {
                    wall[1] -= dx * face.normal;
                    wall[0] -= dx * face.tangent;
                }
            }
        }
        // All the old cell values and shared fluxes are now available, so
        // writing the new state needs no second set of discharge buffers.
        let mut rest = [0.; 2];
        for z in 0..nz {
            for x in 0..nx {
                let i = z * nx + x;
                let cell = &cells[i];
                let left = if grid.reflect && x == 0 {
                    let face = walls.face(Side::MinusX, z, cell, dt, balance)?;
                    wall[0] += dz * face.normal;
                    wall[1] += dz * face.tangent;
                    face
                } else {
                    fx[if x == 0 { i + nx - 1 } else { i - 1 }]
                };
                let mut h = cell.h - rx * (fx[i].mass - left.mass);
                let mut qx = cell.q[0] - rx * (fx[i].normal - left.other);
                let mut qz = 0.;
                if !reach {
                    let bottom = if grid.reflect && z == 0 {
                        let face = walls.face(Side::MinusZ, x, cell, dt, balance)?;
                        wall[1] += dx * face.normal;
                        wall[0] += dx * face.tangent;
                        face
                    } else {
                        fz[if z == 0 { n - nx + x } else { i - nx }]
                    };
                    h -= rz * (fz[i].mass - bottom.mass);
                    qx -= rz * (fz[i].tangent - bottom.tangent);
                    qz = cell.q[1]
                        - rx * (fx[i].tangent - left.tangent)
                        - rz * (fz[i].normal - bottom.other);
                    // Retain every bit of depth when bringing a dry film to rest.
                    if grid.allow_dry && h <= FILM_DEPTH {
                        rest[0] -= qx;
                        rest[1] -= qz;
                        qx = 0.;
                        qz = 0.;
                    }
                }
                grid.validate_cell(h, qx, qz)?;
                state.h[i] = h;
                state.x[i] = qx;
                state.z[i] = qz;
            }
        }
        balance.walls[0] += dt * wall[0];
        balance.walls[1] += dt * wall[1];
        balance.bed[0] += dt * dz * ground[0];
        balance.bed[1] += dt * dx * ground[1];
        balance.film[0] += dx * dz * rest[0];
        balance.film[1] += dx * dz * rest[1];
        let next = if dt == remaining {
            seconds
        } else {
            elapsed + dt
        };
        if let Some(m) = motion
            && let Some(density) = m.density
        {
            let stroke = m.fraction(start + next) - m.fraction(start + elapsed);
            if stroke != 0. {
                let mut integral = 0.;
                for i in 0..n {
                    integral += (cells[i].h + state.h[i]) * 0.5 * m.offsets[i];
                }
                *work += grid.gravity * (density * dx) * stroke * integral;
                if !work.is_finite() {
                    return Err(grid.error("computed hydrostatic work"));
                }
            }
        }
        if next <= elapsed {
            return Err(grid.error("substep clock"));
        }
        elapsed = next;
        balance.substeps += 1;
    }
    Ok(())
}
