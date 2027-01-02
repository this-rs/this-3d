//! Oracles that share no formula with the planner: explicit points in the
//! shell are displaced in space, and explicit pixels are looked up in a
//! shadow copy of the atlas that only knows the list of integrated tiles.
use std::f64::consts::{FRAC_PI_2, TAU};
use this_3d::{
    planet::{Math, RADIUS},
    sky_tiles::{
        CAPACITY, COLUMNS, Plan, ROWS, STEP, Shell, SkyTiles, TILE, TURN, Tile, View, slant,
    },
};

struct Native;
impl Math for Native {
    fn sin(x: f64) -> f64 {
        x.sin()
    }
    fn sqrt(x: f64) -> f64 {
        x.sqrt()
    }
}

const SHELL: Shell = Shell {
    floor: 3150.0,
    speed: 26.0,
    tolerance: 2.0,
};

/// A 16:9 lens whose centre pixel matches the mirror of a native 4K frame.
fn view(heading: f64, pitch: f64, eye: [f64; 3], seconds: f64) -> View {
    let (s, c) = heading.sin_cos();
    let (sp, cp) = pitch.sin_cos();
    let py = 2.0 / (STEP * 1080.0);
    View {
        right: [c, 0.0, s],
        up: [-s * sp, cp, c * sp],
        back: [-s * cp, -sp, c * cp],
        focal: [py * 9.0 / 16.0, py],
        eye,
        heading,
        seconds,
        pixel_angle: STEP,
    }
}

#[derive(Clone, Copy)]
struct Stamp {
    direction: usize,
    eye: [f64; 3],
    seconds: f64,
}

struct Atlas {
    tiles: Box<SkyTiles>,
    list: [Tile; CAPACITY],
    shadow: Vec<Option<Stamp>>,
}

impl Atlas {
    fn new() -> Self {
        Self {
            tiles: Box::new(SkyTiles::new()),
            list: [Tile::default(); CAPACITY],
            shadow: vec![None; CAPACITY],
        }
    }

    fn draw(&mut self, view: &View) -> Option<(usize, usize)> {
        let plan = self.plan(view)?;
        self.check(view, plan.centre);
        Some((plan.count, plan.visible))
    }

    fn plan(&mut self, view: &View) -> Option<Plan> {
        let plan = self.tiles.plan::<Native>(view, &SHELL, &mut self.list)?;
        for tile in &self.list[..plan.count] {
            self.shadow[tile.row as usize * COLUMNS + tile.column as usize] = Some(Stamp {
                direction: tile.row as usize * TURN + tile.azimuth as usize,
                eye: view.eye,
                seconds: view.seconds,
            });
        }
        Some(plan)
    }

    /// The lookup of the shader, for the directions under real pixels.
    fn check(&self, view: &View, centre: f64) {
        for i in 0..=16 {
            for j in 0..=12 {
                let u = (f64::from(i) / 8.0 - 1.0) / view.focal[0];
                let v = (f64::from(j) / 6.0 - 1.0) / view.focal[1];
                let ray: [f64; 3] =
                    std::array::from_fn(|k| view.right[k] * u + view.up[k] * v - view.back[k]);
                let elevation = ray[1].atan2(ray[0].hypot(ray[2]));
                if elevation < 0.0 {
                    continue;
                }
                let relative =
                    (ray[0].atan2(-ray[2]) - centre + TAU * 4.5).rem_euclid(TAU) - TAU / 2.0;
                let texel = (centre + relative) / STEP;
                let column = (texel / TILE as f64).floor();
                let row = (elevation / STEP / TILE as f64).floor() as usize;
                let slot = row * COLUMNS + column.rem_euclid(COLUMNS as f64) as usize;
                let stamp = self.shadow[slot].expect("a visible direction was never integrated");
                let azimuth = column.rem_euclid(TURN as f64) as usize;
                assert_eq!(stamp.direction, row * TURN + azimuth, "stale direction");
                let error = worst(&stamp, view, elevation, ray[0].atan2(-ray[2]));
                assert!(
                    error <= SHELL.tolerance * STEP * 1.0001,
                    "{} texels at row {row}",
                    error / STEP
                );
            }
        }
    }
}

/// Push the contents of the shell along 26 directions at full speed, and
/// measure the angle by which the held ray now misses what it had seen.
fn worst(stamp: &Stamp, view: &View, elevation: f64, azimuth: f64) -> f64 {
    let (se, ce) = elevation.sin_cos();
    let (sa, ca) = azimuth.sin_cos();
    let ray = [ce * sa, se, -ce * ca];
    let age = (view.seconds - stamp.seconds).abs();
    let mut worst: f64 = 0.0;
    for height in [3150.0, 4780.0, 10540.0] {
        // March to the sphere by bisection, away from the closed form.
        let (mut near, mut far) = (0.0, 500_000.0);
        for _ in 0..50 {
            let s = 0.5 * (near + far);
            let p: [f64; 3] = std::array::from_fn(|k| stamp.eye[k] + s * ray[k]);
            let altitude = p[0].hypot(p[2]).hypot(p[1] + RADIUS) - RADIUS;
            if altitude < height { near = s } else { far = s }
        }
        for n in 0..27 {
            let step = [n % 3 - 1, n / 3 % 3 - 1, n / 9 - 1].map(f64::from);
            let norm = step.iter().map(|v| v * v).sum::<f64>().sqrt().max(1.0);
            let now: [f64; 3] = std::array::from_fn(|k| {
                stamp.eye[k] + near * ray[k] + step[k] / norm * SHELL.speed * age - view.eye[k]
            });
            let cross = [
                ray[1] * now[2] - ray[2] * now[1],
                ray[2] * now[0] - ray[0] * now[2],
                ray[0] * now[1] - ray[1] * now[0],
            ];
            let dot = ray.iter().zip(&now).map(|(a, b)| a * b).sum::<f64>();
            let sine = cross.iter().map(|v| v * v).sum::<f64>().sqrt();
            worst = worst.max(sine.atan2(dot));
        }
    }
    worst
}

#[test]
fn every_visible_direction_stays_within_the_tolerance_while_walking_and_turning() {
    for rate in [0.0, 0.3, 2.4, -7.0] {
        let mut atlas = Atlas::new();
        let (mut drawn, mut seen) = (0, 0);
        for frame in 0..90 {
            let t = f64::from(frame) / 9.0;
            // Across the seam of atan2, over a planet whose relief moves the eye.
            let view = view(
                3.0 + rate * t,
                0.35 * (1.3 * t).sin() + 0.2,
                [6.5 * t, -1.7 - 0.4 * t, -900.0 + 3.0 * t],
                86_400.0 + t,
            );
            let (count, visible) = atlas.draw(&view).unwrap();
            drawn += count;
            seen += visible;
        }
        assert!(drawn < seen, "{rate}: nothing was reused");
    }
}

#[test]
fn a_heading_wrapped_by_the_host_keeps_the_atlas() {
    let mut atlas = Atlas::new();
    atlas.draw(&view(3.13, 0.2, [0.0; 3], 0.0)).unwrap();
    let wrapped = atlas.draw(&view(3.15 - TAU, 0.2, [0.0; 3], 0.0)).unwrap();
    assert!(wrapped.0 < 30, "{wrapped:?}");
}

#[test]
fn a_still_air_mass_is_integrated_once_per_direction() {
    let mut atlas = Atlas::new();
    let at = |a: f64| view(a, 0.3, [10.0, -2.0, 4.0], 50.0);
    let (first, visible) = atlas.draw(&at(0.0)).unwrap();
    assert_eq!(first, visible);
    assert_eq!(atlas.draw(&at(0.0)).unwrap().0, 0);
    // A turn and back only pays for the tiles it reveals.
    let out = atlas.draw(&at(0.2)).unwrap();
    assert!(out.0 > 0 && out.0 < out.1 / 2);
    assert_eq!(atlas.draw(&at(0.0)).unwrap().0, 0);
}

#[test]
fn deadlines_spread_after_a_first_view() {
    let mut atlas = Atlas::new();
    let mut worst = 0;
    for frame in 0..600 {
        let t = f64::from(frame) / 60.0;
        let view = view(0.4, 0.3, [0.0, -2.0, 0.0], t);
        let Plan {
            count,
            visible,
            centre,
        } = atlas.plan(&view).unwrap();
        if frame % 100 == 99 {
            atlas.check(&view, centre);
        }
        if frame == 0 {
            assert_eq!(count, visible);
        } else {
            worst = worst.max(count * 100 / visible);
        }
    }
    assert!(worst < 40, "{worst} % of the sky fell due on one frame");
}

#[test]
fn what_the_bound_does_not_cover_is_left_to_direct_integration() {
    let mut atlas = Atlas::new();
    let good = view(0.0, 0.3, [0.0, -2.0, 0.0], 0.0);
    atlas.draw(&good).unwrap();
    let wide = View {
        focal: [0.1, 0.1],
        ..good
    };
    let zoomed = View {
        pixel_angle: STEP * 0.5,
        ..good
    };
    let inside = View {
        eye: [0.0, 3150.0, 0.0],
        ..good
    };
    for broken in [
        wide,
        zoomed,
        inside,
        View {
            pixel_angle: f64::NAN,
            ..good
        },
        View {
            seconds: f64::NAN,
            ..good
        },
        View {
            heading: f64::INFINITY,
            ..good
        },
        View {
            eye: [f64::NAN, 0.0, 0.0],
            ..good
        },
        // Straight up, every azimuth is in view at once.
        view(0.0, FRAC_PI_2, [0.0; 3], 0.0),
    ] {
        assert!(atlas.draw(&broken).is_none(), "{broken:?}");
    }
    // A refusal must leave what was resident untouched.
    assert_eq!(atlas.draw(&good).unwrap().0, 0);
    atlas.tiles.invalidate();
    let (count, visible) = atlas.draw(&good).unwrap();
    assert_eq!(count, visible);
}

#[test]
fn the_horizon_of_a_sphere_is_closer_than_that_of_a_plane() {
    let level = slant::<Native>(0.0, 3150.0, 0.0);
    assert!((level - (2.0 * RADIUS * 3150.0 + 3150.0f64.powi(2)).sqrt()).abs() < 1e-3);
    assert!((slant::<Native>(0.0, 3150.0, 1.0) - 3150.0).abs() < 1e-6);
    let sine = (TILE as f64 * STEP).sin();
    assert!(slant::<Native>(0.0, 3150.0, sine) < 0.95 * 3150.0 / sine);
    assert!(ROWS as f64 * TILE as f64 * STEP >= FRAC_PI_2);
}
