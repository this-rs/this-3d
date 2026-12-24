use std::time::Instant;
use this_3d_clusters::{Clusters, Options, Source};

fn hash(x: i32, y: i32, z: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343) ^ (y as u32).wrapping_mul(0xd816_3841) ^ (z as u32).wrapping_mul(0xcb1a_b31f);
    h = (h ^ (h >> 13)).wrapping_mul(0x9e37_79b1);
    h ^= h >> 16;
    h as f32 / 4_294_967_295. * 2. - 1.
}
fn noise(p: [f32; 3]) -> f32 {
    let c = p.map(f32::floor);
    let f = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    let s = f.map(|t| t * t * t * (t * (t * 6. - 15.) + 10.));
    let mut sum = 0.;
    for k in 0..8 {
        let o = [k & 1, (k >> 1) & 1, k >> 2];
        let mut w = 1.;
        for a in 0..3 { w *= if o[a] == 1 { s[a] } else { 1. - s[a] }; }
        sum += w * hash(c[0] as i32 + o[0], c[1] as i32 + o[1], c[2] as i32 + o[2]);
    }
    sum
}
/// A stone: a ball that is bumpy down to `octaves`.
pub fn stone(n: usize, octaves: u32) -> (Vec<[f32; 3]>, Vec<[u32; 3]>) {
    // A cube of six faces of n × n squares, blown up.
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for face in 0..6 {
        let from = p.len() as u32;
        for y in 0..=n {
            for x in 0..=n {
                let grid = |k: usize| if 2 * k == n { 0. } else { ((k as f32 / n as f32 * 2. - 1.) * std::f32::consts::FRAC_PI_4).tan() };
                let (u, v) = (grid(x), grid(y));
                let q = match face { 0 => [1., u, v], 1 => [-1., v, u], 2 => [v, 1., u], 3 => [u, -1., v], 4 => [u, v, 1.], _ => [v, u, -1.] };
                // Edges of the cube are told exactly alike from both sides.
                let q: [f32; 3] = q.map(|c: f32| if (c.abs() - 1.).abs() < 1e-5 { c.signum() } else { c });
                let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt();
                let d = q.map(|c| c / l);
                let mut r = 1.;
                let (mut a, mut f) = (0.22, 1.7);
                for _ in 0..octaves {
                    r += a * noise(d.map(|c| c * f + 11.3));
                    a *= 0.48;
                    f *= 2.03;
                }
                p.push(d.map(|c| c * r));
            }
        }
        let w = n as u32 + 1;
        for y in 0..n as u32 {
            for x in 0..n as u32 {
                let a = from + y * w + x;
                if (x + y) % 2 == 0 {
                    t.push([a, a + 1, a + w + 1]);
                    t.push([a, a + w + 1, a + w]);
                } else {
                    t.push([a, a + 1, a + w]);
                    t.push([a + 1, a + w + 1, a + w]);
                }
            }
        }
    }
    (p, t)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n: usize = args.get(1).map_or(200, |s| s.parse().unwrap());
    let octaves: u32 = args.get(2).map_or(8, |s| s.parse().unwrap());
    let group: u32 = args.get(3).map_or(24, |s| s.parse().unwrap());
    let start = Instant::now();
    let (p, t) = stone(n, octaves);
    println!("{} triangles, {} vertices, made in {:?}", t.len(), p.len(), start.elapsed());
    let start = Instant::now();
    let made = Clusters::build(&Source { positions: &p, triangles: &t, ..Source::default() }, Options { group, ..Options::default() }).unwrap();
    let took = start.elapsed();
    let all: usize = made.clusters.iter().map(|c| c.triangles.len()).sum();
    println!("cooked in {took:?}: {} clusters, {} groups, {} levels, {:.3} triangles for each of the source, {:.0} k triangles/s", made.clusters.len(), made.groups.len(), made.levels, all as f64 / t.len() as f64, t.len() as f64 / took.as_secs_f64() / 1000.);
    let start = Instant::now();
    let packed = this_3d_clusters::Packed::new(&made);
    let parts = packed.parts();
    println!("packed in {:?}: {:.2} bytes for each triangle of the source: {} nodes, tree {} deep, {:.2} for them, {:.2} for clusters, {:.2} for geometry; a grid of {:.2e}", start.elapsed(), packed.words.len() as f64 * 4. / t.len() as f64, packed.words[3], packed.words[11], parts.nodes.len() as f64 * 4. / t.len() as f64, parts.clusters.len() as f64 * 4. / t.len() as f64, parts.geometry.len() as f64 * 4. / t.len() as f64, made.step);
    {
        let w = &packed.words[parts.clusters.clone()];
        let (mut v, mut t, mut long) = (0, 0, 0);
        for c in w.chunks(16) { t += (c[12] & 127) + 1; v += ((c[12] >> 7) & 127) + 1; long += c[12] >> 29; }
        println!("{:.3} vertices a triangle, {:.1} % of clusters need two words for a place", v as f32 / t as f32, 100. * long as f32 / made.clusters.len() as f32);
    }
    if let Some(to) = args.get(4) { std::fs::write(to, packed.bytes()).unwrap(); }
    for level in 0..made.levels {
        let of: Vec<_> = made.clusters.iter().filter(|c| c.level == level).collect();
        let many: usize = of.iter().map(|c| c.triangles.len()).sum();
        let mut errors: Vec<f32> = of.iter().map(|c| c.own.error).collect();
        let mut far: Vec<f32> = of.iter().map(|c| c.far).collect();
        errors.sort_by(f32::total_cmp);
        far.sort_by(f32::total_cmp);
        let stuck = of.iter().filter(|c| c.parent.error == f32::INFINITY).count();
        println!("level {level}: {} clusters, {many} triangles ({:.1} each), error {:.2e} in the middle, {:.2e} at most, far {:.2e}; {stuck} drawn from however far", of.len(), many as f64 / of.len() as f64, errors[of.len() / 2], errors[of.len() - 1], far[of.len() / 2]);
    }
    // What a view of 1280 × 720 draws, of a pixel at most, the stone in the middle of it.
    let focal = 360. / (25_f32.to_radians()).tan();
    print!("a view draws, in triangles for each pixel that the stone covers:");
    for far in [3_f32, 5., 8., 13., 21., 34., 55., 89.] {
        let eye = [far * 0.6, far * 0.48, far * 0.64];
        let seen = |told: &this_3d_clusters::Told| {
            let d = [0, 1, 2].map(|k| told.sphere.center[k] - eye[k]);
            let d = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt() - told.sphere.radius;
            told.error * focal / d.max(0.1)
        };
        let drawn: usize = made.clusters.iter().filter(|c| seen(&c.own) <= 1. && seen(&c.parent) > 1.).map(|c| c.triangles.len()).sum();
        let across = focal / far;
        print!(" {far}: {drawn} ({:.2})", drawn as f32 / (std::f32::consts::PI * across * across));
    }
    println!();
}
