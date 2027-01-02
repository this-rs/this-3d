//! Residency of a distant moving shell, tiled by viewing *direction*.
//!
//! A radiance integral through a cloud deck is far more expensive than
//! reading it back. It can be kept for as long as nothing in the shell may
//! have turned by more than a tolerance around the eye. The shell starts at
//! `floor` metres: a displacement `d` of the eye relative to the air moves
//! any of its points by at most `d / (s - d)` radians, where `s` is the
//! distance to the base of the shell on a *spherical* planet. Turning the
//! camera costs nothing but the newly revealed tiles.
//!
//! The planner is allocation free and never touches the GPU. It bounds
//! advection only: callers must integrate directly while the shell changes
//! faster than the wind carries it, for instance during a discharge.
use crate::planet::{Math, RADIUS};

/// Texels along the side of a tile.
pub const TILE: usize = 64;
/// Tiles around the horizon, and rows from the horizon to the zenith.
pub const TURN: usize = 105;
pub const ROWS: usize = 27;
/// Width of the toroidal atlas in tiles. Wider than a third of a turn.
pub const COLUMNS: usize = 48;
pub const CAPACITY: usize = COLUMNS * ROWS;
const TAU: f64 = core::f64::consts::TAU;
/// Angular pitch of a texel, in radians.
pub const STEP: f64 = TAU / (TURN * TILE) as f64;
const TILE_ANGLE: f64 = TAU / TURN as f64;
/// Directions are numbered from one: an empty atlas is all zero bytes, and
/// costs nothing in the data of a module.
const EMPTY: u32 = 0;

#[derive(Clone, Copy, Debug)]
pub struct View {
    /// Camera axes in world space. `back` points behind the eye.
    pub right: [f64; 3],
    pub up: [f64; 3],
    pub back: [f64; 3],
    /// Focal lengths of the projection, in half extents of the image.
    pub focal: [f64; 2],
    /// Metres from the origin of the site, `y` along its vertical.
    pub eye: [f64; 3],
    /// Azimuth of the optical axis, clockwise from `-z`.
    pub heading: f64,
    /// Time of the air mass in seconds.
    pub seconds: f64,
    /// Angle covered by a pixel at the centre of the image.
    pub pixel_angle: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Shell {
    /// Lowest altitude that can contain anything, in metres.
    pub floor: f64,
    /// Largest speed of its contents, in metres per second.
    pub speed: f64,
    /// Largest angular error allowed in a tile, in texels.
    pub tolerance: f64,
}

/// A tile to integrate again: its place in the atlas, then its azimuth.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(C)]
pub struct Tile {
    pub column: u32,
    pub row: u32,
    pub azimuth: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plan {
    /// Tiles written at the start of the list.
    pub count: usize,
    /// Tiles in the field of view, resident or not.
    pub visible: usize,
    /// Continuous heading of the centre of the atlas.
    pub centre: f64,
}

#[derive(Clone, Copy)]
struct Held {
    direction: u32,
    seconds: f64,
    eye: [f64; 3],
}

const VACANT: Held = Held {
    direction: EMPTY,
    seconds: 0.0,
    eye: [0.0; 3],
};

pub struct SkyTiles {
    held: [Held; CAPACITY],
    azimuth: [[f64; 2]; TURN],
    elevation: [[f64; 2]; ROWS],
    guard: f64,
    centre: f64,
    pixel_angle: f64,
}

#[inline]
fn floor(x: f64) -> f64 {
    let t = x as i64 as f64;
    if t > x { t - 1.0 } else { t }
}

#[inline]
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Distance from an eye at altitude `y` to the sphere at altitude `floor`,
/// along a ray at the elevation whose sine is given.
pub fn slant<M: Math>(y: f64, floor: f64, sine: f64) -> f64 {
    let b = (RADIUS + y) * sine;
    let k = (floor - y) * (2.0 * RADIUS + floor + y);
    k / (b + M::sqrt(b * b + k))
}

impl Default for SkyTiles {
    fn default() -> Self {
        Self::new()
    }
}

impl SkyTiles {
    /// An empty atlas. Constant, so that a module with a small stack can
    /// keep its state in static memory and never move it.
    pub const fn new() -> Self {
        Self {
            held: [VACANT; CAPACITY],
            azimuth: [[0.0; 2]; TURN],
            elevation: [[0.0; 2]; ROWS],
            guard: 0.0,
            centre: 0.0,
            pixel_angle: 0.0,
        }
    }

    fn prepare<M: Math>(&mut self) {
        let pair = |a: f64| [M::sin(a), M::sin(a + TAU / 4.0)];
        for (i, a) in self.azimuth.iter_mut().enumerate() {
            *a = pair((i as f64 + 0.5) * TILE_ANGLE);
        }
        for (j, e) in self.elevation.iter_mut().enumerate() {
            *e = pair((j as f64 + 0.5) * TILE_ANGLE);
        }
        // Circumscribed cone of a tile, with a texel for the filter.
        self.guard = M::sin(core::f64::consts::FRAC_1_SQRT_2 * (TILE + 2) as f64 * STEP);
    }

    pub fn invalidate(&mut self) {
        for held in &mut self.held {
            held.direction = EMPTY;
        }
    }

    /// Fill `list` with the tiles to integrate for this view and mark them
    /// resident. `None` asks for a direct integration, without any change to
    /// the atlas: the lens resolves more than a texel, the eye has reached
    /// the shell, or the field of view is wider than the atlas.
    pub fn plan<M: Math>(
        &mut self,
        view: &View,
        shell: &Shell,
        list: &mut [Tile; CAPACITY],
    ) -> Option<Plan> {
        let finite = [view.heading, view.seconds, view.focal[0], view.focal[1]]
            .iter()
            .chain(&view.eye)
            .all(|v| v.is_finite());
        // The comparison also rejects a pixel angle that is not a number.
        let resolved = view.pixel_angle >= 0.93 * STEP;
        if !finite || !resolved || view.eye[1] >= shell.floor {
            return None;
        }
        if self.guard == 0.0 {
            self.prepare::<M>();
        }
        let turns = floor((self.centre - view.heading) / TAU + 0.5);
        let centre = view.heading + TAU * turns;
        let middle = floor(centre / TILE_ANGLE) as i64;
        let half = (COLUMNS / 2) as i64;
        let [px, py] = view.focal;
        let guard = self.guard;
        let side = guard * M::sqrt(1.0 + px * px);
        let top = guard * M::sqrt(1.0 + py * py);

        // Visit the field of view once to check that it fits, before
        // touching any state. Tiles are few: no spatial index is needed.
        let (rows, turn) = (&self.elevation, &self.azimuth);
        let sees = |row: usize, azimuth: usize| {
            let [b, c] = rows[row];
            let [s, k] = turn[azimuth];
            let ray = [c * s, b, -c * k];
            let depth = -dot(view.back, ray);
            let u = dot(view.right, ray);
            let v = dot(view.up, ray);
            depth >= -guard && depth - px * u.abs() >= -side && depth - py * v.abs() >= -top
        };
        let first = middle - (TURN / 2) as i64;
        let azimuth = |n: usize| (first + n as i64).rem_euclid(TURN as i64) as usize;
        for row in 0..ROWS {
            for n in 0..TURN {
                let column = first + n as i64;
                if (column < middle - half || column >= middle + half) && sees(row, azimuth(n)) {
                    return None;
                }
            }
        }

        if self.pixel_angle != view.pixel_angle {
            for held in &mut self.held {
                held.direction = EMPTY;
            }
        }
        // The vertical of a distant eye leans away from that of the site.
        let [x, y, z] = view.eye;
        let tilt = M::sqrt(x * x + z * z) / RADIUS;
        let mut plan = Plan {
            count: 0,
            visible: 0,
            centre,
        };
        for row in 0..ROWS {
            let highest = ((row + 1) as f64 * TILE_ANGLE + tilt).min(TAU / 4.0);
            let reach = slant::<M>(y, shell.floor, M::sin(highest));
            for n in COLUMNS_START..COLUMNS_START + COLUMNS {
                let i = azimuth(n);
                if !sees(row, i) {
                    continue;
                }
                plan.visible += 1;
                let column = (first + n as i64).rem_euclid(COLUMNS as i64) as usize;
                let slot = &mut self.held[row * COLUMNS + column];
                let direction = (row * TURN + i + 1) as u32;
                if slot.direction == direction {
                    let moved = [x - slot.eye[0], y - slot.eye[1], z - slot.eye[2]];
                    let metres = shell.speed * (view.seconds - slot.seconds).abs()
                        + M::sqrt(dot(moved, moved));
                    // Spread the deadlines, always ahead of the bound. The
                    // tiles of a first view would otherwise all expire on
                    // the same frame.
                    let hash = direction.wrapping_mul(0x9e37_79b1);
                    let early = 0.6 + 0.4 * f64::from(hash) / 4_294_967_296.0;
                    if metres < reach && metres <= shell.tolerance * early * STEP * (reach - metres)
                    {
                        continue;
                    }
                }
                *slot = Held {
                    direction,
                    seconds: view.seconds,
                    eye: view.eye,
                };
                list[plan.count] = Tile {
                    column: column as u32,
                    row: row as u32,
                    azimuth: i as u32,
                };
                plan.count += 1;
            }
        }
        self.centre = centre;
        self.pixel_angle = view.pixel_angle;
        Some(plan)
    }
}

/// Offset of the atlas inside the turn visited from `middle - TURN / 2`.
const COLUMNS_START: usize = TURN / 2 - COLUMNS / 2;
