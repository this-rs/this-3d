//! CPU static terrain material qualification. The actual Nadir material
//! inputs, material fractions, scanned mineral field and physical roughness
//! are retained. The complete view/weather GLSL is NOT reproduced.
use serde_json::{Value, json};
use std::{fs, io::BufWriter, path::Path};
use this_3d_clusters::{
    CLUSTER, Options, Source, cook,
    pictures::{self, Beyond, Picture},
};
use zune_jpeg::zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
type R<T> = Result<T, String>;
fn e(x: impl std::fmt::Display) -> String {
    x.to_string()
}
fn read(p: &Path) -> R<Vec<u8>> {
    fs::read(p).map_err(e)
}
fn val(p: &Path) -> R<Value> {
    serde_json::from_slice(&read(p)?).map_err(e)
}
fn vecn<const N: usize>(v: &Value) -> R<[f32; N]> {
    let a = v.as_array().ok_or("array")?;
    if a.len() != N {
        return Err("array size".into());
    }
    let mut x = [0.; N];
    for (i, v) in a.iter().enumerate() {
        x[i] = v.as_f64().filter(|v| v.is_finite()).ok_or("number")? as f32;
    }
    Ok(x)
}
fn floats<const N: usize>(p: &Path) -> R<Vec<[f32; N]>> {
    let b = read(p)?;
    if b.len() % (4 * N) != 0 {
        return Err("float count".into());
    }
    let p: Vec<_> = b
        .chunks_exact(4 * N)
        .map(|p| {
            std::array::from_fn(|i| f32::from_le_bytes(p[4 * i..4 * i + 4].try_into().unwrap()))
        })
        .collect();
    if p.iter().flatten().any(|v| !v.is_finite()) {
        return Err("nonfinite".into());
    }
    Ok(p)
}
fn tris(p: &Path) -> R<Vec<[u32; 3]>> {
    let b = read(p)?;
    if b.len() % 12 != 0 {
        return Err("indices".into());
    }
    Ok(b.as_chunks::<12>()
        .0
        .iter()
        .map(|a| {
            std::array::from_fn(|i| u32::from_le_bytes(a[4 * i..4 * i + 4].try_into().unwrap()))
        })
        .collect())
}
fn mix(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}
fn smooth(lo: f32, hi: f32, x: f32) -> f32 {
    let t = ((x - lo) / (hi - lo)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
fn sat(x: f32) -> f32 {
    x.clamp(0., 1.)
}
fn byte(x: f32) -> u8 {
    (sat(x) * 255.).round() as u8
}
fn norm(p: [f32; 3]) -> [f32; 3] {
    let n = p.iter().map(|x| x * x).sum::<f32>().sqrt();
    p.map(|x| x / n.max(1e-10))
}
fn encoded(v: f32) -> u8 {
    let x = v.max(0.);
    let l = x * (x * (x * 0.305_306_02 + 0.682_171_1) + 0.012522878);
    byte(if l <= 0.0031308 {
        12.92 * l
    } else {
        1.055 * l.powf(1. / 2.4) - 0.055
    })
}
struct Field {
    levels: Vec<(usize, Vec<[f32; 4]>)>,
}
impl Field {
    fn new(n: usize, p: Vec<[f32; 4]>) -> R<Self> {
        if p.len() != n * n || !n.is_power_of_two() {
            return Err("map size".into());
        }
        let mut levels = vec![(n, p)];
        while levels.last().unwrap().0 > 1 {
            let (n, p) = levels.last().unwrap();
            let m = n / 2;
            let mut q = Vec::with_capacity(m * m);
            for j in 0..m {
                for i in 0..m {
                    let a = 2 * j * n + 2 * i;
                    q.push(std::array::from_fn(|k| {
                        (p[a][k] + p[a + 1][k] + p[a + n][k] + p[a + n + 1][k]) * 0.25
                    }));
                }
            }
            levels.push((m, q));
        }
        Ok(Self { levels })
    }
    fn rgba(p: &Path, n: usize) -> R<Self> {
        let b = read(p)?;
        if b.len() != 4 * n * n {
            return Err("rgba size".into());
        }
        Self::new(
            n,
            b.as_chunks::<4>()
                .0
                .iter()
                .map(|r| std::array::from_fn(|i| f32::from(r[i]) / 255.))
                .collect(),
        )
    }
    fn jpeg(p: &Path) -> R<Self> {
        let b = read(p)?;
        let mut jpeg = zune_jpeg::JpegDecoder::new_with_options(
            ZCursor::new(b.as_slice()),
            DecoderOptions::default()
                .jpeg_set_out_colorspace(ColorSpace::RGB)
                .set_max_width(1024)
                .set_max_height(1024),
        );
        let b = jpeg.decode().map_err(e)?;
        if jpeg.dimensions() != Some((1024, 1024)) {
            return Err("source scan dimensions".into());
        }
        let mut texels = Vec::with_capacity(1024 * 1024);
        for row in b.as_chunks::<{ 3 * 1024 }>().0.iter().rev() {
            for rgb in row.as_chunks::<3>().0 {
                texels.push([
                    f32::from(rgb[0]) / 255.,
                    f32::from(rgb[1]) / 255.,
                    f32::from(rgb[2]) / 255.,
                    1.,
                ]);
            }
        }
        Self::new(1024, texels)
    }
    fn at(&self, k: usize, u: f32, v: f32) -> [f32; 4] {
        let (n, a) = &self.levels[k];
        let x = u * (*n) as f32 - 0.5;
        let z = v * (*n) as f32 - 0.5;
        let i = x.floor() as i32;
        let j = z.floor() as i32;
        let s = x - x.floor();
        let t = z - z.floor();
        let f = |i: i32, j: i32| {
            a[(j.rem_euclid(*n as i32) as usize) * n + i.rem_euclid(*n as i32) as usize]
        };
        let p = f(i, j);
        let q = f(i + 1, j);
        let r = f(i, j + 1);
        let w = f(i + 1, j + 1);
        std::array::from_fn(|k| {
            (p[k] + (q[k] - p[k]) * s) * (1. - t) + (r[k] + (w[k] - r[k]) * s) * t
        })
    }
    fn sample(&self, u: f32, v: f32, foot: f32) -> [f32; 4] {
        let l = (foot * self.levels[0].0 as f32)
            .max(1.)
            .log2()
            .clamp(0., (self.levels.len() - 1) as f32);
        let a = l.floor() as usize;
        let b = (a + 1).min(self.levels.len() - 1);
        let s = l - a as f32;
        let p = self.at(a, u, v);
        let q = self.at(b, u, v);
        std::array::from_fn(|k| p[k] + (q[k] - p[k]) * s)
    }
}
fn pcg(cell: [i32; 3]) -> [u32; 3] {
    let mut h = cell.map(|v| (v as u32).wrapping_mul(1664525).wrapping_add(1013904223));
    fn add(h: &mut [u32; 3]) {
        h[0] = h[0].wrapping_add(h[1].wrapping_mul(h[2]));
        h[1] = h[1].wrapping_add(h[2].wrapping_mul(h[0]));
        h[2] = h[2].wrapping_add(h[0].wrapping_mul(h[1]));
    }
    add(&mut h);
    h = h.map(|v| v ^ (v >> 16));
    add(&mut h);
    h
}
// CPU port of sediment.js groundScan/depositLattice/deposit using the
// exact home tangent chart, integer PCG3D, source JPEG and its metric scale.
fn deposit(
    x: f32,
    z: f32,
    step: f32,
    cell: [f32; 3],
    offset: [f32; 3],
    colour: &Field,
    normal: &Field,
) -> ([f32; 3], [f32; 2]) {
    let sag = (x * x + z * z) / 12742000.;
    let den = 1.5 * (1. + sag / 12742000.);
    let mut q = [x / den, -sag / den, z / den];
    let skew = q.iter().sum::<f32>() / 3.;
    for i in 0..3 {
        q[i] += offset[i] + skew;
    }
    let c: [i32; 3] = std::array::from_fn(|i| cell[i] as i32 + q[i].floor() as i32);
    let f = q.map(|v| v - v.floor());
    let g = [
        (f[0] >= f[1]) as i32,
        (f[1] >= f[2]) as i32,
        (f[0] < f[2]) as i32,
    ];
    let vary = [g[0].min(1 - g[2]), g[1].min(1 - g[0]), g[2].min(1 - g[1])];
    let more = [g[0].max(1 - g[2]), g[1].max(1 - g[0]), g[2].max(1 - g[1])];
    let mean = [0.575414, 0.503332, 0.418161];
    let mut sum = [0.; 3];
    let mut slope = [0.; 2];
    let mut variance = 0.;
    for k in [[0; 3], vary, more, [1; 3]] {
        let delta: [f32; 3] = std::array::from_fn(|i| f[i] - k[i] as f32);
        let unskew = delta.iter().sum::<f32>() / 6.;
        let d = delta.map(|v| v - unskew);
        let w = 0.5 - d.iter().map(|v| v * v).sum::<f32>();
        if w <= 0. {
            continue;
        }
        let w = w * w;
        variance += w * w;
        let hash = pcg(std::array::from_fn(|i| c[i] + k[i]));
        let h = hash.map(|v| (v >> 9) as f32 / 8388608.);
        let direction = hash.map(|v| (v & 511) as f32 - 255.5);
        let len = direction[0].hypot(direction[2]);
        let (a, b) = if len > 1e-5 {
            (direction[0] / len, direction[2] / len)
        } else {
            (1., 0.)
        };
        let scale = 0.38 + 0.21 * h[2];
        let u = scale * 1.5 * (a * d[0] + b * d[2]) + h[0];
        let v = scale * 1.5 * (b * d[0] - a * d[2]) + h[1];
        let p = colour.sample(u, v, step * scale);
        let n = normal.sample(u, v, step * scale);
        for i in 0..3 {
            sum[i] += w * (p[i] - mean[i]);
        }
        let n = [n[0] - 0.5, n[1] - 0.5];
        slope[0] += w * (a * n[0] + b * n[1]);
        slope[1] += w * (b * n[0] - a * n[1]);
    }
    let gain = 1. / variance.max(1e-12).sqrt();
    (
        std::array::from_fn(|i| sat(mean[i] + sum[i] * gain)),
        slope.map(|v| v * gain),
    )
}
fn finest(p: &this_3d_clusters::Packed) -> R<usize> {
    let a = p.words.get(p.parts().clusters).ok_or("cluster bounds")?;
    if a.len() % CLUSTER != 0 {
        return Err("cluster record".into());
    }
    Ok(a.as_chunks::<CLUSTER>()
        .0
        .iter()
        .filter(|v| (v[14] >> 16) & 31 == 0)
        .map(|v| ((v[12] & 127) + 1) as usize)
        .sum())
}
fn main() -> R<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [source, base, material, scans, out] = args.as_slice() else {
        return Err("source base material scans out".into());
    };
    let (source, base, material, scans, out) = (
        Path::new(source),
        Path::new(base),
        Path::new(material),
        Path::new(scans),
        Path::new(out),
    );
    fs::create_dir_all(out).map_err(e)?;
    let m = val(&material.join("inputs.json"))?;
    let native = val(&source.join("source.json"))?;
    if m["schema"] != "nadir-ground-material-input/1"
        || m["sourceCommit"] != "45babd877bfb75e78e9b24eb3e2cb50882bf20fd"
        || m["size"] != 1024
        || m["half"] != 128
        || m["step"] != 0.25
        || m["covered"] != 1024 * 1024
        || m["sourceTriangles"] != 749
        || m["id"] != native["id"]
        || m["frame"] != native["frame"]
        || m["views"] != native["views"]
        || m["depositFrame"] != json!([1, 0, 0, 0, 1, 0, 0, 0, 1])
    {
        return Err("material source mismatch".into());
    }
    let size = m["size"].as_u64().ok_or("size")? as usize;
    let half = m["half"].as_f64().ok_or("half")? as f32;
    let step = 2. * half / size as f32;
    let f = vecn::<3>(&m["frame"])?;
    let frame: [f64; 3] = std::array::from_fn(|i| m["frame"][i].as_f64().unwrap());
    let cell = vecn::<3>(&m["depositCell"])?;
    let offset = vecn::<3>(&m["depositOffset"])?;
    let w = floats::<6>(&material.join("terrain-material-inputs.f32"))?;
    if w.len() != size * size {
        return Err("weights".into());
    }
    let substrate = Field::rgba(&material.join("substrate.rgba"), 1024)?;
    let path = Field::rgba(&material.join("path.rgba"), 1024)?;
    let bedding = Field::rgba(&material.join("bedding.rgba"), 512)?;
    let wind = Field::rgba(&material.join("wind.rgba"), 256)?;
    let scan = Field::jpeg(&scans.join("rocky_trail.jpg"))?;
    let normals = Field::jpeg(&scans.join("rocky_trail-normal.jpg"))?;
    let mut color = Vec::with_capacity(w.len());
    let mut bumps = Vec::with_capacity(w.len());
    let mut grain = Vec::with_capacity(w.len());
    let mut mask = Vec::with_capacity(w.len());
    let eye = vecn::<3>(&m["views"][0]["eye"])?;
    for (i, a) in w.iter().enumerate() {
        let [rock, earth, sand, grass, h, _up] = *a;
        if (rock + earth + sand + grass - 1.).abs() > 1e-5 || a[..4].iter().any(|x| *x < 0.) {
            return Err("bad fractions".into());
        }
        let x = f[0] - half + (i % size) as f32 * step + 0.5 * step;
        let z = f[2] + half - (i / size) as f32 * step - 0.5 * step;
        let patch = path.sample(x / 64. + 0.5, z / 64. + 0.5, step / 64.);
        let noise = [patch[0] - 0.5, patch[1] - 0.5];
        let drift = patch[3] - 0.5;
        let bend = [1.14 * drift, drift * (0.42 - 1.37 * drift)];
        let chips = substrate.sample(
            (x + 0.63 * bend[1] + 0.064 * noise[0]) / 4.15,
            (z + 0.63 * bend[0] + 0.064 * noise[1]) / 4.15,
            step / 4.15,
        );
        let q = [
            x - 0.53 * bend[0] + 0.049 * noise[0],
            z - 0.53 * bend[1] + 0.049 * noise[1],
        ];
        let dust = substrate.sample(
            (0.8 * q[0] - 0.6 * q[1]) / 1.69,
            (0.6 * q[0] + 0.8 * q[1]) / 1.69,
            step / 1.69,
        );
        let stony = (0.65 + 0.9 * noise[0] + 0.52 * noise[1]).clamp(0.24, 0.98);
        let mat: [f32; 4] = std::array::from_fn(|k| dust[k] + (chips[k] - dust[k]) * stony);
        let grit = mat[0] - 0.5;
        let gravel = mat[1] - 0.47;
        let stems = mat[2] - 0.5;
        let tint = sat(0.495 + 0.495 * noise[0] - 0.692 * noise[1]);
        let mut clay = mix([0.322, 0.27, 0.207], [0.566, 0.481, 0.376], tint);
        clay = mix(clay, [0.375, 0.372, 0.356], gravel.max(0.) * 1.7);
        for k in 0..3 {
            clay[k] += [0.06, 0.018, -0.04][k] * (-gravel).max(0.);
        }
        let aggregate = smooth(0.22, 0.69, patch[0] - 0.25 * noise[1]);
        let gain = 0.99
            + (0.44 + 0.36 * aggregate) * grit
            + 0.49 * (dust[0] - 0.5)
            + 0.17 * (chips[3] - 0.5)
            + 0.31 * noise[0];
        clay = clay.map(|v| v * gain);
        let (mineral, slope) = deposit(x, z, step, cell, offset, &scan, &normals);
        let distance = (x - f[0] - eye[0])
            .hypot(z - f[2] - eye[2])
            .hypot(h - f[1] - eye[1]);
        let exposed = (1. - smooth(27., 67., distance)) * (0.4 + 0.54 * aggregate);
        clay = mix(
            clay,
            std::array::from_fn(|k| {
                mineral[k] * [0.92, 0.97, 1.04][k] * (0.91 + 0.24 * noise[1] + 0.17 * grit)
            }),
            exposed,
        );
        let mut litter = mix([0.115, 0.186, 0.08], [0.352, 0.397, 0.183], patch[0]);
        litter = mix(
            litter,
            [0.396, 0.341, 0.228],
            smooth(0.52, 0.98, patch[1] + 0.29 * stems),
        );
        litter = litter.map(|v| {
            v * (0.96 + 0.96 * stems + 0.68 * (dust[2] - 0.5) + 0.51 * grit + 0.26 * noise[1])
        });
        let heath = wind.sample(
            (x + 2.6 * bend[0]) / 105.,
            (z + 2.6 * bend[1]) / 105.,
            step / 105.,
        );
        let needles = wind.sample(
            (x + 3.8 * (heath[0] - 0.5) - bend[0]) / 14.,
            (z + 3.8 * (heath[1] - 0.5) - bend[1]) / 14.,
            step / 14.,
        );
        let fall = mix(
            [0.128, 0.155, 0.067],
            [0.425, 0.44, 0.199],
            sat(0.75 * heath[3] + 0.45 * heath[2] - 0.045),
        );
        litter = mix(
            litter,
            fall.map(|v| {
                v * (0.48 + 0.65 * needles[2] + 0.20 * needles[3] + 0.33 * (heath[1] - 0.5))
            }),
            smooth(17., 62., distance),
        );
        let quartz = [0.592, 0.519, 0.422]
            .map(|v| v * (0.98 + 0.25 * noise[0] + 0.44 * grit + 0.29 * (dust[0] - 0.5)));
        let stone = bedding.sample((x - 0.4 * z) / 257., (z + 0.4 * x) / 257., step / 257.);
        let stone_color = mix(
            [0.131, 0.143, 0.162],
            [0.598, 0.55, 0.488],
            sat(0.49 + 1.46 * (stone[2] - 0.5)),
        );
        let pigment: [f32; 3] = std::array::from_fn(|k| {
            earth * clay[k] + grass * litter[k] + sand * quartz[k] + rock * stone_color[k]
        });
        color.push(pigment.map(encoded));
        let n = norm([
            2. * slope[0] * (earth + sand) * exposed + (stone[0] - 0.5) * rock,
            -2. * slope[1] * (earth + sand) * exposed - (stone[1] - 0.5) * rock,
            1.,
        ]);
        bumps.push(n.map(|v| byte(0.5 + 0.5 * v)));
        grain.push([
            255,
            byte(rock * 0.67 + earth * 0.88 + sand * 0.79 + grass * 0.82),
            0,
        ]);
        mask.push(byte(earth + sand));
    }
    let pic = Picture {
        size: [size as u32; 2],
        beyond: [Beyond::Last; 2],
        color,
        bumps,
        grain,
    };
    let pages = pictures::cut(
        std::slice::from_ref(&pic),
        pictures::Options {
            threads: 1,
            ..Default::default()
        },
        &mut BufWriter::new(fs::File::create(out.join("terrain.pics")).map_err(e)?),
    )
    .map_err(e)?;
    for (name, bytes) in [
        ("terrain-color.rgb", pic.color.as_flattened()),
        ("terrain-bumps.rgb", pic.bumps.as_flattened()),
        ("terrain-grain.rgb", pic.grain.as_flattened()),
        ("terrain-mineral-share.u8", mask.as_slice()),
    ] {
        fs::write(out.join(name), bytes).map_err(e)?;
    }
    // Preserve exact oriented source corners; only duplicate an attribute
    // corner when the atlas applies to one incident triangle and not another.
    let raw = floats::<3>(&source.join("terrain-position.f32"))?;
    let norm0 = floats::<3>(&source.join("terrain-normal.f32"))?;
    let elev = floats::<1>(&source.join("terrain-elevation.f32"))?;
    let original = tris(&source.join("terrain-index.u32"))?;
    if original.len() != 159901 || raw.len() != norm0.len() || raw.len() != elev.len() {
        return Err("terrain source length".into());
    }
    let p0: Vec<_> = raw
        .iter()
        .map(|p| std::array::from_fn(|k| (f64::from(p[k]) - frame[k]) as f32))
        .collect();
    let mut map = vec![[u32::MAX; 2]; raw.len()];
    let (mut p, mut n, mut uv, mut tint, mut mat, mut tri, mut owners) = (
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
    );
    let mut textured = 0;
    for a in &original {
        let inside = a
            .iter()
            .all(|i| p0[*i as usize][0].abs() <= half && p0[*i as usize][2].abs() <= half);
        let slot = inside as usize;
        if inside {
            textured += 1;
        }
        let mut out_tri = [0; 3];
        for (k, i) in a.iter().enumerate() {
            let i = *i as usize;
            let old = map[i][slot];
            if old != u32::MAX {
                out_tri[k] = old;
                continue;
            }
            let j = p.len() as u32;
            map[i][slot] = j;
            out_tri[k] = j;
            p.push(p0[i]);
            n.push(norm0[i]);
            owners.push(i as u32);
            if inside {
                uv.push([
                    (p0[i][0] + half) / (2. * half),
                    (half - p0[i][2]) / (2. * half),
                ]);
                tint.push([1.; 4]);
            } else {
                uv.push([0.; 2]);
                let grass = smooth(0.22, 2.1, elev[i][0]) * smooth(0.35, 0.8, norm(norm0[i])[1]);
                let c = mix([0.444, 0.3755, 0.2915], [0.2335, 0.2915, 0.1315], grass);
                tint.push([c[0], c[1], c[2], 1.]);
            }
        }
        tri.push(out_tri);
        mat.push(slot as u16);
    }
    if !tri.iter().zip(&original).all(|(a, b)| {
        a.iter().zip(b).all(|(i, j)| {
            owners[*i as usize] == *j
                && p[*i as usize] == p0[*j as usize]
                && n[*i as usize] == norm0[*j as usize]
        })
    }) {
        return Err("changed source corner".into());
    }
    let packed = cook(
        &Source {
            positions: &p,
            normals: &n,
            uvs: &uv,
            tints: &tint,
            triangles: &tri,
            materials: &mat,
            ..Source::default()
        },
        Options {
            step: 0.001,
            threads: 1,
            ..Default::default()
        },
    )
    .map_err(e)?;
    let count = finest(&packed)?;
    if count != original.len() || packed.words[13] as usize != original.len() {
        return Err(format!("finest count {count}"));
    }
    fs::write(out.join("terrain.clus"), packed.bytes()).map_err(e)?;
    let mut scene = val(&base.join("scene.json"))?;
    let mut pictures_before = 0;
    for name in ["interior.pics", "district.pics"] {
        let b = read(&base.join(name))?;
        pictures_before += u32::from_le_bytes(b[8..12].try_into().unwrap());
        fs::copy(base.join(name), out.join(name)).map_err(e)?;
    }
    for name in ["interior.clus", "district.clus"] {
        fs::copy(base.join(name), out.join(name)).map_err(e)?;
    }
    let terrain_offset = scene["things"][2]["matter"]
        .as_u64()
        .ok_or("terrain matter")?;
    if terrain_offset as usize + 1 != scene["matters"].as_array().ok_or("matters")?.len() {
        return Err("wrong terrain material slot".into());
    }
    scene["matters"].as_array_mut().unwrap().push(json!({"name":"native static Nadir terrain material channel subset","baseColor":[1.,1.,1.],"roughness":1.,"metallic":0.,"ior":1.5,"emissive":[0.,0.,0.],"picture":pictures_before}));
    scene["pictures"]
        .as_array_mut()
        .unwrap()
        .push(json!("terrain.pics"));
    fs::write(
        out.join("scene.json"),
        serde_json::to_vec_pretty(&scene).map_err(e)?,
    )
    .map_err(e)?;
    let receipt = json!({"source":"exact #462 terrain geometry; PICS material subset, full dynamic shading unqualified","inputTriangles":original.len(),"finestTriangles":count,"originalVertices":raw.len(),"materialVertices":p.len(),"texturedTriangles":textured,"outsideOriginalMaterialTriangles":original.len()-textured,"orientedCornerIdentity":true,"picturePages":pages.pages,"pictureIndex":pictures_before,"size":size,"halfWidthM":half,"texelM":step,"clusters":packed.words[5],"material":"actual groundMix weights on the frozen source lattice; source mineral PCG3D/scan and producer fields + source pigments in CPU static mix; not exact shader shore selection, dry material only","waterAndFoliageAdmission":false});
    fs::write(
        out.join("terrain-material-receipt.json"),
        serde_json::to_vec_pretty(&receipt).map_err(e)?,
    )
    .map_err(e)?;
    println!("{receipt}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sampled_fields_are_periodic_and_mip_average_is_conservative() {
        let values = vec![
            [0.0, 0.2, 0.4, 1.0],
            [0.2, 0.4, 0.6, 1.0],
            [0.4, 0.6, 0.8, 1.0],
            [0.6, 0.8, 1.0, 1.0],
        ];
        let field = Field::new(2, values).unwrap();
        assert_eq!(field.at(0, 0.25, 0.25), field.at(0, 1.25, -0.75));
        let average = field.at(1, 0.12, 0.74);
        for (a, b) in average.into_iter().zip([0.3, 0.5, 0.7, 1.0]) {
            assert!((a - b).abs() < 1e-6);
        }
        assert!(Field::new(3, vec![[0.; 4]; 9]).is_err());
        assert!(Field::new(2, vec![[0.; 4]; 3]).is_err());
    }

    #[test]
    fn packed_finest_count_is_not_the_surplus_lod_count() {
        let p = [[0., 0., 0.], [1., 0., 0.], [0., 0., 1.], [1., 0., 1.]];
        let triangles = [[0, 2, 1], [1, 2, 3]];
        let packed = cook(
            &Source {
                positions: &p,
                triangles: &triangles,
                ..Default::default()
            },
            Options {
                threads: 1,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(finest(&packed).unwrap(), 2);
    }
}
