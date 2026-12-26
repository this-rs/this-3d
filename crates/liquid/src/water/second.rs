//! MUSCL reconstruction, HLL fluxes and Heun stepping as in web/src/water-scheme.js.
//! Keep the order of the sums, including the per-row force accounts.
use super::*;
use crate::film::limited;
use crate::math::{least, most};

const COURANT: f64 = 0.4;
const MAX_COURANT: f64 = 0.5;

// Halley's method, with the same seed and rounding as the web solver.
fn cube_root(x: f64) -> f64 {
    let mut y = x.sqrt().sqrt();
    y *= y.sqrt().sqrt();
    for _ in 0..4 {
        let cube = y * y * y;
        y *= (cube + 2. * x) / (2. * cube + x);
    }
    y
}

fn drag(grid: &Grid, depth: &[f64], x: &mut [f64], z: &mut [f64], time: f64, given: &mut [f64; 2]) {
    let Some(law) = &grid.friction else { return };
    let area = grid.dx * grid.dz;
    for i in 0..depth.len() {
        let h = depth[i];
        if h <= FILM_DEPTH || (x[i] == 0. && z[i] == 0.) {
            continue;
        }
        let left = match law {
            Friction::Laminar(k) => {
                let r = 3. * k[i] * time / (h * h);
                1. / (1. + r + r * r / 2.)
            }
            Friction::Manning(k) | Friction::Darcy(k) => {
                let speed = (x[i] * x[i] + z[i] * z[i]).sqrt() / h;
                let rate = if matches!(law, Friction::Manning(_)) {
                    grid.gravity * k[i] * k[i] / (h * cube_root(h))
                } else {
                    k[i] / (8. * h)
                };
                1. / (1. + rate * speed * time)
            }
        };
        given[0] -= area * x[i] * (1. - left);
        given[1] -= area * z[i] * (1. - left);
        x[i] *= left;
        z[i] *= left;
    }
}

// One end of a cell in a row. u is normal to the face, v tangential.
#[derive(Clone, Copy, Default)]
struct End {
    h: f64,
    bed: f64,
    u: f64,
    v: f64,
}

#[derive(Clone, Copy, Default)]
struct Flux {
    mass: f64,
    tangent: f64,
    // The momentum flux has one pressure correction for each neighbouring cell.
    before: f64,
    after: f64,
}

#[derive(Default)]
struct Sweep {
    normal: f64,
    tangent: f64,
    bed: f64,
    fastest: f64,
}

impl Sweep {
    fn wall(&mut self, end: End, sign: f64, g: f64, port: Option<&Outlet>) -> Flux {
        let End { h, bed, u, v } = end;
        if let Some(port) = port {
            let head = most(0., h - most(0., port.crest - bed));
            let critical = 2. * head / 3.;
            let flow = port.coefficient * g.sqrt() * critical * critical.sqrt();
            if flow > 0. {
                let mass = sign * flow;
                let push = 0.5 * g * h * h + mass * u;
                return Flux {
                    mass,
                    tangent: mass * v,
                    before: push,
                    after: push,
                };
            }
        }
        let speed = u.abs() + (g * h).sqrt();
        self.fastest = self.fastest.max(speed);
        let push = h * u * u + 0.5 * g * h * h + sign * speed * h * u;
        Flux {
            mass: 0.,
            tangent: 0.,
            before: push,
            after: push,
        }
    }

    fn interior(&mut self, left: End, right: End, g: f64, uneven: bool) -> Flux {
        let (mut hl, mut hr, ul, ur) = (left.h, right.h, left.u, right.u);
        if uneven {
            let top = most(left.bed, right.bed);
            hl = most(0., hl + left.bed - top);
            hr = most(0., hr + right.bed - top);
        }
        let (mass, force) = if hl > 0. || hr > 0. {
            let (cl, cr) = ((g * hl).sqrt(), (g * hr).sqrt());
            // A front over dry ground travels at twice the wave speed relative to the water.
            let (slow, fast) = if hl <= 0. {
                (ur - 2. * cr, ur + cr)
            } else if hr <= 0. {
                (ul - cl, ul + 2. * cl)
            } else {
                let middle = (ul + ur) / 2. + cl - cr;
                let c = (cl + cr) / 2. + (ul - ur) / 4.;
                (least(ul - cl, middle - c), most(ur + cr, middle + c))
            };
            self.fastest = self.fastest.max(most(-slow, fast));
            let (ql, qr) = (hl * ul, hr * ur);
            let (fl, fr) = (ql * ul + 0.5 * g * hl * hl, qr * ur + 0.5 * g * hr * hr);
            if slow >= 0. {
                (ql, fl)
            } else if fast <= 0. {
                (qr, fr)
            } else {
                let span = fast - slow;
                (
                    (fast * ql - slow * qr + slow * fast * (hr - hl)) / span,
                    (fast * fl - slow * fr + slow * fast * (qr - ql)) / span,
                )
            }
        } else {
            (0., 0.)
        };
        let mut flux = Flux {
            mass,
            tangent: mass * if mass >= 0. { left.v } else { right.v },
            before: force,
            after: force,
        };
        if uneven {
            flux.before += 0.5 * g * (left.h * left.h - hl * hl);
            flux.after += 0.5 * g * (right.h * right.h - hr * hr);
        }
        flux
    }
}

struct Forces {
    walls: [f64; 2],
    bed: [f64; 2],
    weight: f64,
    crossed: f64,
}

// Scratch shared by both directions, both stages and all retries.
struct Work {
    uneven: bool,
    ends: Vec<[End; 2]>,
    faces: Vec<Flux>,
    u: Vec<f64>,
    v: Vec<f64>,
    rate: State,
    out: Vec<f64>,
}

impl Work {
    fn sweep(&mut self, grid: &Grid, depth: &[f64], along_x: bool) -> Sweep {
        let (count, rows, stride, step, width, low, high) = if along_x {
            (
                grid.nx,
                grid.nz,
                1,
                grid.dx,
                grid.dz,
                Side::MinusX,
                Side::PlusX,
            )
        } else {
            (
                grid.nz,
                grid.nx,
                grid.nx,
                grid.dz,
                grid.dx,
                Side::MinusZ,
                Side::PlusZ,
            )
        };
        let (u, v, normal, tangent) = if along_x {
            (&self.u, &self.v, &mut self.rate.x, &mut self.rate.z)
        } else {
            (&self.v, &self.u, &mut self.rate.z, &mut self.rate.x)
        };
        let (ends, faces) = (&mut self.ends, &mut self.faces);
        let (last, g, reflect) = (count - 1, grid.gravity, grid.reflect);
        let mut sweep = Sweep::default();
        for row in 0..rows {
            let at = if along_x { row * grid.nx } else { row };
            for i in 0..count {
                let c = at + i * stride;
                let p = if i > 0 {
                    c - stride
                } else if reflect {
                    c
                } else {
                    at + last * stride
                };
                let q = if i < last {
                    c + stride
                } else if reflect {
                    c
                } else {
                    at
                };
                let h = depth[c];
                let up = if i == 0 && reflect { -u[c] } else { u[p] };
                let uq = if i == last && reflect { -u[c] } else { u[q] };
                let du = limited(u[c] - up, uq - u[c]);
                let dv = limited(v[c] - v[p], v[q] - v[c]);
                let thick = limited(h - depth[p], depth[q] - h) / 2.;
                let (lo, hi) = (h - thick, h + thick);
                let b = grid.bed[c];
                let (bl, bh) = if self.uneven {
                    let tilt = limited(
                        h + b - (depth[p] + grid.bed[p]),
                        depth[q] + grid.bed[q] - (h + b),
                    ) / 2.;
                    (h + b - tilt - lo, h + b + tilt - hi)
                } else {
                    (b, b)
                };
                // Weight each velocity slope by the opposite depth to conserve discharge.
                let to = if h > 0. { hi / h / 2. } else { 0. };
                let from = if h > 0. { lo / h / 2. } else { 0. };
                ends[i] = [
                    End {
                        h: lo,
                        bed: bl,
                        u: u[c] - to * du,
                        v: v[c] - to * dv,
                    },
                    End {
                        h: hi,
                        bed: bh,
                        u: u[c] + from * du,
                        v: v[c] + from * dv,
                    },
                ];
            }
            let (mut wall_n, mut wall_t, mut bed_n) = (0., 0., 0.);
            for f in 0..=count {
                if reflect && (f == 0 || f == count) {
                    let (edge, end, sign) = if f == 0 {
                        (low, ends[0][0], -1.)
                    } else {
                        (high, ends[last][1], 1.)
                    };
                    let port = grid
                        .outlets
                        .binary_search_by_key(&(edge, row), |p| (p.side, p.index))
                        .ok();
                    let flux = sweep.wall(end, sign, g, port.map(|i| &grid.outlets[i]));
                    if let Some(i) = port {
                        self.out[i] += width * flux.mass.abs();
                    }
                    wall_n += -sign * flux.before;
                    wall_t += -sign * flux.tangent;
                    faces[f] = flux;
                } else if f == count {
                    // The periodic seam has one flux and one entry in the bed account.
                    faces[f] = faces[0];
                } else {
                    let a = if f == 0 { last } else { f - 1 };
                    let flux = sweep.interior(ends[a][1], ends[f][0], g, self.uneven);
                    if self.uneven {
                        bed_n += flux.after - flux.before;
                    }
                    faces[f] = flux;
                }
            }
            for i in 0..count {
                let c = at + i * stride;
                self.rate.h[c] -= (faces[i + 1].mass - faces[i].mass) / step;
                let mut push = faces[i + 1].before - faces[i].after;
                if self.uneven {
                    let [lo, hi] = ends[i];
                    let lean = 0.5 * g * (lo.h + hi.h) * (lo.bed - hi.bed);
                    push -= lean;
                    bed_n += lean;
                }
                normal[c] -= push / step;
                tangent[c] -= (faces[i + 1].tangent - faces[i].tangent) / step;
            }
            sweep.normal += width * wall_n;
            sweep.tangent += width * wall_t;
            sweep.bed += width * bed_n;
        }
        sweep
    }

    fn rates(&mut self, grid: &Grid, h: &[f64], x: &[f64], z: &[f64]) -> Forces {
        for i in 0..h.len() {
            let wet = h[i] > FILM_DEPTH;
            self.u[i] = if wet { x[i] / h[i] } else { 0. };
            self.v[i] = if wet { z[i] / h[i] } else { 0. };
        }
        self.rate.h.fill(0.);
        self.rate.x.fill(0.);
        self.rate.z.fill(0.);
        self.out.fill(0.);
        let along = self.sweep(grid, h, true);
        let across = if grid.nz == 1 {
            Sweep::default()
        } else {
            self.sweep(grid, h, false)
        };
        let mut weight = 0.;
        if grid.pull != [0., 0.] {
            for i in 0..h.len() {
                self.rate.x[i] += h[i] * grid.pull[0];
                self.rate.z[i] += h[i] * grid.pull[1];
                weight += h[i];
            }
        }
        Forces {
            walls: [along.normal + across.tangent, along.tangent + across.normal],
            bed: [along.bed, across.bed],
            weight,
            crossed: along.fastest / grid.dx + across.fastest / grid.dz,
        }
    }
}

// Preserve the water in a film and book the momentum it loses.
fn settle(state: &mut State, share: f64, film: &mut [f64; 2]) -> bool {
    for i in 0..state.h.len() {
        if state.h[i] < 0. {
            if state.h[i] <= -1e-18 {
                return false;
            }
            state.h[i] = 0.;
        }
        if state.h[i] <= FILM_DEPTH && (state.x[i] != 0. || state.z[i] != 0.) {
            film[0] -= share * state.x[i];
            film[1] -= share * state.z[i];
            state.x[i] = 0.;
            state.z[i] = 0.;
        }
    }
    true
}

pub(super) fn advance(
    grid: &Grid,
    state: &mut State,
    seconds: f64,
    balance: &mut Balance,
) -> Result<(), Error> {
    let n = state.h.len();
    let long = grid.nx.max(grid.nz);
    let zeros = || vec![0.; n];
    let field = || State {
        h: zeros(),
        x: zeros(),
        z: zeros(),
    };
    let mut work = Work {
        uneven: grid.has_bed(),
        ends: vec![[End::default(); 2]; long],
        faces: vec![Flux::default(); long + 1],
        u: zeros(),
        v: zeros(),
        rate: field(),
        out: vec![0.; grid.outlets.len()],
    };
    let (mut x0, mut z0, mut next) = (zeros(), zeros(), field());
    let mut spilt = vec![0.; grid.outlets.len()];
    let area = grid.dx * grid.dz;
    let mut elapsed = 0.;
    let mut courant = COURANT;
    while elapsed < seconds {
        if balance.substeps >= MAX_SUBSTEPS || courant <= 1e-6 {
            return Err(grid.error("CFL substep budget"));
        }
        let (mut ax, mut az) = (0., 0.);
        for i in 0..n {
            let h = state.h[i];
            let c = (grid.gravity * h).sqrt();
            let wet = h > FILM_DEPTH;
            ax = most(ax, (if wet { (state.x[i] / h).abs() } else { 0. }) + c);
            az = most(az, (if wet { (state.z[i] / h).abs() } else { 0. }) + c);
        }
        let remaining = seconds - elapsed;
        let crossed = ax / grid.dx + if grid.nz == 1 { 0. } else { az / grid.dz };
        let dt = if crossed == 0. {
            remaining
        } else {
            least(remaining, courant / crossed)
        };
        // A faster reconstructed wave or a negative depth retries from the same
        // state with half the Courant number. Only accepted steps enter the balance.
        courant /= 2.;
        let (mut rubbed, mut film) = ([0.; 2], [0.; 2]);
        x0.copy_from_slice(&state.x);
        z0.copy_from_slice(&state.z);
        drag(grid, &state.h, &mut x0, &mut z0, dt / 2., &mut rubbed);
        let first = work.rates(grid, &state.h, &x0, &z0);
        if first.crossed * dt > MAX_COURANT {
            continue;
        }
        spilt.copy_from_slice(&work.out);
        for i in 0..n {
            next.h[i] = state.h[i] + dt * work.rate.h[i];
            next.x[i] = x0[i] + dt * work.rate.x[i];
            next.z[i] = z0[i] + dt * work.rate.z[i];
        }
        if !settle(&mut next, 0.5 * area, &mut film) {
            continue;
        }
        let second = work.rates(grid, &next.h, &next.x, &next.z);
        if second.crossed * dt > MAX_COURANT {
            continue;
        }
        for i in 0..n {
            next.h[i] = (state.h[i] + (next.h[i] + dt * work.rate.h[i])) / 2.;
            next.x[i] = (x0[i] + (next.x[i] + dt * work.rate.x[i])) / 2.;
            next.z[i] = (z0[i] + (next.z[i] + dt * work.rate.z[i])) / 2.;
        }
        if !settle(&mut next, area, &mut film) {
            continue;
        }
        drag(
            grid,
            &next.h,
            &mut next.x,
            &mut next.z,
            dt / 2.,
            &mut rubbed,
        );
        for i in 0..n {
            grid.validate_cell(next.h[i], next.x[i], next.z[i])?;
        }
        for k in 0..2 {
            balance.walls[k] += dt / 2. * (first.walls[k] + second.walls[k]);
            balance.bed[k] += dt / 2. * (first.bed[k] + second.bed[k]);
            balance.film[k] += film[k];
            balance.friction[k] += rubbed[k];
            balance.pull[k] += dt / 2. * area * grid.pull[k] * (first.weight + second.weight);
        }
        for k in 0..spilt.len() {
            balance.spilt[k] += dt / 2. * (spilt[k] + work.out[k]);
        }
        std::mem::swap(state, &mut next);
        courant = COURANT;
        let end = if dt == remaining {
            seconds
        } else {
            elapsed + dt
        };
        if end <= elapsed {
            return Err(grid.error("substep clock"));
        }
        elapsed = end;
        balance.substeps += 1;
    }
    Ok(())
}
