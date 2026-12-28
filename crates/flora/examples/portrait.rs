//! `cargo run --release -p this-3d-flora --example portrait -- OUT.ppm`: every tree of the set side by side, to be looked at beside photographs.
use glam::Vec3;
use std::io::Write;
use this_3d_flora::light::Canopy;
use this_3d_flora::{Dice, stand::stand};

struct Picture {
    w: usize,
    h: usize,
    deep: Vec<f32>,
    rgb: Vec<Vec3>,
}
impl Picture {
    fn dot(&mut self, x: f32, y: f32, r: f32, z: f32, c: Vec3) {
        let r = r.max(0.5);
        for j in
            (y - r).round().max(0.0) as usize..=((y + r).round().max(0.0) as usize).min(self.h - 1)
        {
            for i in (x - r).round().max(0.0) as usize
                ..=((x + r).round().max(0.0) as usize).min(self.w - 1)
            {
                let k = j * self.w + i;
                if z > self.deep[k] {
                    self.deep[k] = z;
                    self.rgb[k] = c;
                }
            }
        }
    }
    fn line(&mut self, a: Vec3, b: Vec3, r: f32, c: Vec3) {
        let n = ((b - a).truncate().length() / r.max(0.6)).ceil().max(1.0) as usize;
        for k in 0..=n {
            let p = a.lerp(b, k as f32 / n as f32);
            self.dot(p.x, p.y, r, p.z, c);
        }
    }
}

fn main() {
    let out = std::env::args().nth(1).expect("where to write");
    let only: Option<usize> = std::env::args().nth(2).map(|o| o.parse().unwrap());
    let set: Vec<_> = stand()
        .into_iter()
        .filter(|s| only.is_none_or(|o| s.family == o))
        .collect();
    let (each, h, scale) = (340, 640, 29.0f32);
    let mut pic = Picture {
        w: each * set.len(),
        h,
        deep: vec![-1e9; each * set.len() * h],
        rgb: vec![Vec3::new(0.42, 0.63, 0.88); each * set.len() * h],
    };
    let sun = Vec3::new(-0.75, 0.5, 0.42).normalize();
    for (n, one) in set.iter().enumerate() {
        let (name, site) = (["spruce", "beech", "pine"][one.family], one.site);
        let t = std::time::Instant::now();
        let tree = one.grown();
        let sprays = tree.sprays(this_3d_flora::pack::TWIG);
        let live = tree.axes.iter().filter(|a| a.alive()).count();
        println!(
            "{name} {site:?}: {:.1} m, foot {:.0} cm, {} axes, {live} alive, {} sprays, {:.0} m² of leaves, {:.1} s",
            tree.height(),
            200.0 * tree.axes[0].radius(0),
            tree.axes.len(),
            sprays.len(),
            tree.leaves().map(|l| l.1).sum::<f32>(),
            t.elapsed().as_secs_f32()
        );
        let canopy = Canopy::new(0.3, tree.leaves());
        let at = |p: Vec3| {
            Vec3::new(
                (n * each + each / 2) as f32 + p.x * scale,
                h as f32 - 20.0 - p.y * scale,
                p.z * scale,
            )
        };
        for a in tree.axes.iter().filter(|a| !a.gone) {
            for i in 0..a.shoots.len() {
                let lit = canopy.through(a.points[i], sun);
                let bark = Vec3::new(0.40, 0.34, 0.28) * (0.25 + 0.9 * lit);
                pic.line(
                    at(a.points[i]),
                    at(a.points[i + 1]),
                    a.radius(i) * scale,
                    bark,
                );
            }
        }
        let (dark, pale) = match name {
            "spruce" => (Vec3::new(0.05, 0.085, 0.05), Vec3::new(0.36, 0.40, 0.18)),
            "pine" => (Vec3::new(0.07, 0.11, 0.08), Vec3::new(0.40, 0.46, 0.27)),
            _ => (Vec3::new(0.05, 0.09, 0.03), Vec3::new(0.50, 0.54, 0.19)),
        };
        for (k, s) in sprays.iter().enumerate() {
            let mut dice = Dice::new(k as u64);
            let lit = canopy.through(s.centre(), sun)
                * (0.45 + 0.55 * s.along.cross(s.across).normalize_or_zero().dot(sun).abs());
            let open = canopy.through(s.centre(), Vec3::Y);
            for j in 0..14 {
                let t = (j as f32 + dice.draw()) / 14.0;
                let side = if j % 2 == 0 { 1.0 } else { -1.0 };
                let p = s.foot + s.along * t;
                let q = p
                    + (s.across * side + 0.5 * s.along.normalize() * s.across.length())
                        * (1.0 - 0.7 * t);
                let c = dark * (0.6 + 1.2 * open) + pale * lit * dice.between(0.6, 1.1);
                pic.line(at(p), at(q), 0.5, c);
            }
        }
    }
    let mut f = std::io::BufWriter::new(std::fs::File::create(out).unwrap());
    writeln!(f, "P6 {} {} 255", pic.w, pic.h).unwrap();
    for c in &pic.rgb {
        let c = c.clamp(Vec3::ZERO, Vec3::ONE) * 255.0;
        f.write_all(&[c.x as u8, c.y as u8, c.z as u8]).unwrap();
    }
}
