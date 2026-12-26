//! Windshield model shared with `web/examples/rainy-street/beads.mjs`.
//! Distances are in pixels on a 1280 × 720 pane, time is in seconds.
//! Spherical caps merge by adding r³. Pinning, motion and drainage are
//! approximations for a close-up view, not a bulk flow model in SI units.

use std::f64::consts::{PI, TAU};

const WIDTH: f64 = 1280.;
const HEIGHT: f64 = 720.;
const HZ: f64 = 60.;
const REST: f64 = 1.16;
const TURN: f64 = -0.65;
const SWEEP: u8 = 69;
const BLADE_PITCH: f64 = 8.;
pub const BLADE_STRIPS: usize = 192;

// Two padding cells on each side allow beads to straddle the pane edges.
const CELL: usize = 32;
const STRIDE: usize = (WIDTH as usize).div_ceil(CELL) + 4;
const ROWS: usize = (HEIGHT as usize).div_ceil(CELL) + 4;
const EMPTY: usize = usize::MAX;

fn volume(r: f64) -> f64 {
    r * r * r
}

/// A pinned (vy = 0) or sliding spherical cap.
#[derive(Clone, Copy, Debug)]
pub struct Drop {
    pub x: f64,
    pub y: f64,
    pub r: f64,
    pub vx: f64,
    pub vy: f64,
    pub seed: f64,
    trail: f64,
    test: bool,
}

impl Drop {
    fn cell(&self) -> usize {
        let col = ((self.x / CELL as f64).floor() + 2.) as usize;
        let row = ((self.y / CELL as f64).floor() + 2.) as usize;
        col.clamp(1, STRIDE - 2) + STRIDE * row.clamp(1, ROWS - 2)
    }

    fn merge(&mut self, other: &mut Self) {
        let dx = other.x - self.x;
        let dy = other.y - self.y;
        let reach = self.r + other.r;
        if dx * dx + dy * dy > reach * reach {
            return;
        }
        let v = volume(other.r);
        let total = v + volume(self.r);
        if other.r > self.r {
            self.seed = other.seed;
        }
        self.x += dx * (v / total);
        self.y += dy * (v / total);
        self.r = total.cbrt();
        self.vy = self.vy.max(other.vy);
        self.vx += (other.vx - self.vx) * (v / total);
        self.test = true;
        other.r = 0.;
    }
}

/// Short-lived optical trace. Its lifetime is in 60 Hz ticks and it
/// contributes no volume to contacts or to the wiper.
#[derive(Clone, Copy, Debug)]
pub struct Film {
    pub x: f64,
    pub y: f64,
    pub r: f64,
    pub life: u8,
    pub seed: f64,
}

#[derive(Clone, Debug)]
pub struct Rain {
    pub drops: Vec<Drop>,
    pub films: Vec<Film>,
    /// Blade orientation in radians from the upward vertical.
    pub angle: f64,
    /// Next tick of the current sweep, or zero when parked.
    pub blade: u8,
    /// Collected r³ by eight-pixel radial strip, starting at the hub.
    pub ridge: [f64; BLADE_STRIPS],
    /// Cumulative r³ carried off the pane by the wiper.
    pub drained: f64,
    state: u32,
    ticks: f64,
    impacts: f64,
    next_run: f64,
    grid: Vec<usize>,
    links: Vec<usize>,
}

impl Rain {
    /// Seed zero selects the same fallback as the web model.
    pub fn new(seed: u32) -> Self {
        let mut rain = Self {
            drops: Vec::with_capacity(14600),
            films: Vec::new(),
            angle: REST,
            blade: 0,
            ridge: [0.; BLADE_STRIPS],
            drained: 0.,
            state: if seed == 0 { 137 } else { seed },
            ticks: 0.,
            impacts: 0.,
            next_run: 0.65,
            grid: vec![EMPTY; STRIDE * ROWS],
            links: Vec::with_capacity(14600),
        };
        for _ in 0..11500 {
            rain.impact();
        }
        let x = 180. + 900. * rain.random();
        rain.bead(x, HEIGHT * 0.15, 10.6, 116.);
        rain.contacts();
        rain
    }

    fn random(&mut self) -> f64 {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 17;
        self.state ^= self.state << 5;
        f64::from(self.state) / 4294967296.
    }

    fn bead(&mut self, x: f64, y: f64, r: f64, vy: f64) {
        let seed = self.random();
        self.drops.push(Drop {
            x,
            y,
            r,
            vy,
            seed,
            vx: 0.,
            trail: 15.,
            test: true,
        });
    }

    fn impact(&mut self) {
        let x = self.random() * WIDTH;
        let mut y = self.random() * HEIGHT;
        if y > HEIGHT * 0.68 && self.random() < 0.66 {
            y = HEIGHT * (0.49 + 0.15 * self.random());
        }
        y += (10. * (y * 0.025 + x * 0.011).sin() + 8. * (y * 0.051 - x * 0.022).cos())
            * (PI * y / HEIGHT).sin();
        let f = self.random();
        let r = if f < 0.924 {
            0.69 + 1.94 * self.random().powf(1.85)
        } else if f < 0.993 {
            2.8 + 1.79 * self.random()
        } else {
            4.65 + 3.82 * self.random()
        };
        self.bead(x, y, r, 0.);
    }

    /// Begin a round trip unless the blade is already moving.
    pub fn wipe(&mut self) {
        if self.blade == 0 {
            self.blade = 1;
        }
    }

    fn drain(&mut self) {
        // Ascending order moves water by at most one strip per tick.
        // On the last tick the blade parks over the drain.
        let fraction = if self.blade == 0 { 1. } else { 0.135 };
        for i in 0..BLADE_STRIPS {
            let amount = self.ridge[i] * fraction;
            self.ridge[i] -= amount;
            if self.blade != 0 && i > 0 {
                self.ridge[i - 1] += amount;
            } else {
                self.drained += amount;
            }
        }
    }

    /// Advance by a frame interval, retaining the fractional tick.
    pub fn step(&mut self, dt: f64) {
        let delta = dt * HZ;
        if !(delta > 0. && delta < (1_u64 << 53) as f64) {
            return;
        }
        self.ticks += delta;
        while self.ticks >= 1. - 1e-9 {
            self.tick();
            self.ticks -= 1.;
        }
    }

    /// Advance by exactly 1/60 s.
    pub fn tick(&mut self) {
        let a = self.angle.tan();
        if self.blade >= SWEEP {
            self.angle = REST;
            self.blade = 0;
        } else if self.blade != 0 {
            let phase = TAU * f64::from(self.blade) / f64::from(SWEEP);
            self.angle = REST + 0.5 * (TURN - REST) * (1. - phase.cos());
            self.blade += 1;
        }
        let b = self.angle.tan();
        let (lo, hi) = (a.min(b), a.max(b));
        let swept =
            |x: f64, y: f64| a != b && x - 300. >= lo * (1250. - y) && x - 300. <= hi * (1250. - y);
        self.films.retain_mut(|f| {
            f.life = f.life.saturating_sub(1);
            f.life > 0 && !swept(f.x, f.y)
        });
        let mut moving = 0;
        // A sliding cap can shed another bead. Process appended beads in
        // this tick too, matching the iteration order of the web model.
        let mut i = 0;
        while i < self.drops.len() {
            let d = &mut self.drops[i];
            if swept(d.x, d.y) && (d.r > 3. || d.seed > 0.023) {
                let strip = ((d.x - 300.).hypot(1250. - d.y) / BLADE_PITCH) as usize;
                if strip < BLADE_STRIPS {
                    self.ridge[strip] += volume(d.r);
                } else {
                    self.drained += volume(d.r);
                }
                d.r = 0.;
            } else if d.vy != 0. {
                moving += 1;
                self.slide(i);
            }
            i += 1;
        }
        if a != b {
            self.drain();
        }
        // Removed beads still count towards saturation until compaction.
        self.impacts += 2490. / HZ * ((14600. - self.drops.len() as f64) / 2020.).clamp(0., 1.);
        while self.impacts >= 1. {
            self.impact();
            self.impacts -= 1.;
        }
        self.next_run -= 1. / HZ;
        if moving < 3 && self.next_run <= 0. {
            let x = 30. + (WIDTH - 60.) * self.random();
            let y = self.random() * HEIGHT * 0.64;
            let r = 9.2 + 2.2 * self.random();
            self.bead(x, y, r, 32.);
            self.next_run = 0.59 + 0.81 * self.random();
        }
        self.contacts();
    }

    fn slide(&mut self, i: usize) {
        let mut d = self.drops[i];
        d.test = true;
        let phase = 117. * d.seed;
        d.vy += ((26. * d.r + 70.).min(420.) - d.vy) * 0.076;
        let drift = 0.16 * (d.y * 0.046 + phase).sin() + 0.11 * (d.y * 0.125 - phase).sin();
        d.vx += (d.vy * (drift - 0.018 + 0.17 * (d.y * 0.084 + phase).sin()) - d.vx) * 0.34;
        if d.vy > 72. {
            self.films.push(Film {
                x: d.x,
                y: d.y,
                r: d.r * 0.28,
                life: 66,
                seed: d.seed,
            });
        }
        d.x += d.vx / HZ;
        d.y += d.vy / HZ;
        if d.y > HEIGHT + d.r || d.x < -d.r || d.x > WIDTH + d.r {
            d.r = 0.;
        } else {
            d.trail -= d.vy / HZ;
            if d.trail <= 0. {
                let r = 1. + 2.25 * self.random();
                let x = d.x - d.vx * (d.r + 6.) / d.vy + 3. * self.random() - 1.5;
                self.bead(x, d.y - d.r - 6., r, 0.);
                d.r = (volume(d.r) - volume(r)).cbrt();
                d.trail = 14. + 26. * self.random();
            }
        }
        self.drops[i] = d;
    }

    fn contacts(&mut self) {
        // Walk neighbouring cells in row order, newest bead first in each.
        // Do not re-bucket merged caps until the next tick.
        self.grid.fill(EMPTY);
        self.links.resize(self.drops.len(), EMPTY);
        for (i, d) in self.drops.iter().enumerate() {
            if d.r != 0. {
                let cell = d.cell();
                self.links[i] = self.grid[cell];
                self.grid[cell] = i;
            }
        }
        for i in 0..self.drops.len() {
            let mut d = self.drops[i];
            if d.r == 0. || !d.test {
                continue;
            }
            d.test = false;
            let key = d.cell();
            for row in [key - STRIDE, key, key + STRIDE] {
                for cell in row - 1..=row + 1 {
                    let mut j = self.grid[cell];
                    while j != EMPTY {
                        if j != i && self.drops[j].r != 0. {
                            d.merge(&mut self.drops[j]);
                        }
                        j = self.links[j];
                    }
                }
            }
            if d.vy == 0. && d.r > 9.9 + 1.6 * d.seed {
                d.vy = 30.;
            }
            self.drops[i] = d;
        }
        self.drops.retain(|d| d.r != 0.);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replay_driver_camera() {
        let mut rain = Rain::new(903);
        assert_eq!(rain.drops.len(), 8189);
        rain.step(1.335);
        assert_eq!(rain.drops.len(), 9432);
        rain.step(3.12 - 1.335);
        rain.wipe();
        rain.step(4.65 - 3.12);
        assert_eq!(rain.drops.len(), 1818);
        assert_eq!(rain.blade, 0);
        assert_eq!(rain.angle, REST);
        assert!(rain.drained > 0.);
    }

    #[test]
    fn two_caps_conserve_volume_through_merge_and_wipe() {
        let mut rain = Rain::new(903);
        rain.drops.clear();
        // Keep the pane free of new impacts for this sweep.
        rain.impacts = -1e4;
        rain.next_run = 10.;
        rain.bead(640., 200., 4., 0.);
        rain.bead(642., 201., 5., 0.);
        rain.contacts();
        assert_eq!(rain.drops.len(), 1);
        let total = volume(4.) + volume(5.);
        rain.wipe();
        let mut collected = false;
        while rain.blade != 0 {
            rain.tick();
            let glass: f64 = rain.drops.iter().map(|d| volume(d.r)).sum();
            let blade: f64 = rain.ridge.iter().sum();
            collected |= blade > 0.;
            assert!((glass + blade + rain.drained - total).abs() < 1e-9);
        }
        assert!(collected);
        assert!((rain.drained - total).abs() < 1e-9);
    }
}
