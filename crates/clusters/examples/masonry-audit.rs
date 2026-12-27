use serde_json::Value;
use std::{collections::HashMap, fs};
type P = [i32; 3];
type Tri = [P; 3];
type Line = [i64; 6];
fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
fn f32_at(b: &[u8], o: usize) -> f32 {
    f32::from_bits(u32_at(b, o))
}
fn key(t: Tri, mat: u32) -> [i32; 10] {
    let i = (0..3).min_by_key(|&i| t[i]).unwrap();
    let mut out = [0; 10];
    for k in 0..3 {
        out[k * 3..k * 3 + 3].copy_from_slice(&t[(i + k) % 3]);
    }
    out[9] = mat as i32;
    out
}
fn sub(a: P, b: P) -> [i64; 3] {
    std::array::from_fn(|i| a[i] as i64 - b[i] as i64)
}
fn cross(a: [i64; 3], b: [i64; 3]) -> [i64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn gcd(mut a: i64, mut b: i64) -> i64 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}
fn line(a: P, b: P) -> (Line, i32, i32) {
    let mut d = sub(b, a);
    let g = gcd(gcd(d[0], d[1]), d[2]);
    assert!(g > 0);
    d = d.map(|x| x / g);
    let i = d.iter().position(|&x| x != 0).unwrap();
    if d[i] < 0 {
        d = d.map(|x| -x);
    }
    let m = cross(d, a.map(i64::from));
    (
        [d[0], d[1], d[2], m[0], m[1], m[2]],
        a[i].min(b[i]),
        a[i].max(b[i]),
    )
}
fn count(x: &Value) -> usize {
    x.as_u64().unwrap() as usize
}
fn measure(t: [[f64; 3]; 3]) -> (f64, f64) {
    let sub = |a: [f64; 3], b: [f64; 3]| -> [f64; 3] { std::array::from_fn(|i| a[i] - b[i]) };
    let cross = |a: [f64; 3], b: [f64; 3]| {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    };
    let dot = |a: [f64; 3], b: [f64; 3]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    (dot(t[0], cross(t[1], t[2])) / 6., dot(n, n).sqrt() * 0.5)
}
fn glb(path: &str, step: f32) -> (HashMap<[i32; 10], i32>, usize, usize) {
    let b = fs::read(path).unwrap();
    let len = u32_at(&b, 12) as usize;
    let j: Value = serde_json::from_slice(&b[20..20 + len]).unwrap();
    let bin = &b[28 + len..];
    let acc = j["accessors"].as_array().unwrap();
    let views = j["bufferViews"].as_array().unwrap();
    let read = |id: usize, k: usize, ar: usize| {
        let a = &acc[id];
        let v = &views[count(&a["bufferView"])];
        count(&v["byteOffset"]) + a["byteOffset"].as_u64().unwrap_or(0) as usize + 4 * k * ar
    };
    let mut map = HashMap::new();
    let (mut total, mut bad) = (0, 0);
    let (
        mut sum_v,
        mut sum_q,
        mut max_v,
        mut max_rel_v,
        mut sum_a,
        mut sum_qa,
        mut max_a,
        mut max_position,
    ) = (
        0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64,
    );
    for mesh in j["meshes"].as_array().unwrap() {
        let p = &mesh["primitives"][0];
        let id = count(&p["indices"]);
        let pos = count(&p["attributes"]["POSITION"]);
        let mat = count(&p["material"]) as u32;
        let (mut volume, mut qvolume, mut area, mut qarea) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        for k in (0..count(&acc[id]["count"])).step_by(3) {
            let source: [[f64; 3]; 3] = std::array::from_fn(|i| {
                let v = u32_at(bin, read(id, k + i, 1)) as usize;
                let o = read(pos, v, 3);
                std::array::from_fn(|q| f32_at(bin, o + 4 * q) as f64)
            });
            let t: Tri = source.map(|p| p.map(|q| (q / step as f64).round() as i32));
            let quantized = t.map(|p| p.map(|x| x as f64 * step as f64));
            for i in 0..3 {
                for j in 0..3 {
                    max_position = max_position.max((source[i][j] - quantized[i][j]).abs());
                }
            }
            let (v, a) = measure(source);
            let (qv, qa) = measure(quantized);
            volume += v;
            area += a;
            qvolume += qv;
            qarea += qa;
            if cross(sub(t[1], t[0]), sub(t[2], t[0])) == [0; 3] {
                bad += 1;
            }
            *map.entry(key(t, mat)).or_insert(0) += 1;
            total += 1;
        }
        assert!(
            volume.is_finite()
                && volume > 0.
                && qvolume.is_finite()
                && qvolume > 0.
                && area.is_finite()
                && area > 0.
                && qarea.is_finite()
                && qarea > 0.,
            "Invalid source/quantized volume or area"
        );
        sum_v += volume;
        sum_q += qvolume;
        sum_a += area;
        sum_qa += qarea;
        max_v = max_v.max((volume - qvolume).abs());
        max_rel_v = max_rel_v.max((volume - qvolume).abs() / volume);
        max_a = max_a.max((area - qarea).abs());
    }
    assert!(
        max_position <= step as f64 * 0.5,
        "Quantization exceeds half-step coordinate error"
    );
    println!(
        "sourceVolumeM3={sum_v:.12} quantizedVolumeM3={sum_q:.12} maxPieceVolumeDeltaM3={max_v:.12} maxPieceRelativeVolumeDelta={max_rel_v:.12} sourceAreaM2={sum_a:.12} quantizedAreaM2={sum_qa:.12} maxPieceAreaDeltaM2={max_a:.12} maxVertexCoordinateDeltaM={max_position:.12}"
    );
    (map, total, bad)
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 3, "masonry-audit CLUS GLB");
    let b = fs::read(&args[1]).unwrap();
    let (words, tail) = b.as_chunks::<4>();
    assert!(tail.is_empty(), "Trailing packed bytes");
    let w: Vec<_> = words.iter().copied().map(u32::from_le_bytes).collect();
    let step = f32::from_bits(w[8]);
    assert_eq!(w[0], 0x53554c43);
    assert_eq!(w[1], 3);
    assert_eq!(w[24], 0);
    assert_eq!(step, 1. / 16384., "Unexpected cooker grid");
    assert_eq!(
        w[12], 1,
        "Unexpected LOD; complete primitive witness requires one level"
    );
    let (mut reference, source_count, source_bad) = glb(&args[2], step);
    let mut lines = HashMap::<Line, Vec<(i32, i32)>>::new();
    let (mut count, mut bad, mut maxbits, mut maxcoord, mut worst, mut extra) =
        (0usize, 0usize, 0u32, 0i32, f64::INFINITY, 0usize);
    for k in 0..w[5] as usize {
        let o = w[4] as usize + 20 * k;
        let q = &w[o..o + 20];
        let how = q[12];
        let n = ((how >> 7) & 127) + 1;
        let tr = (how & 127) + 1;
        let bits = [(how >> 14) & 31, (how >> 19) & 31, (how >> 24) & 31];
        let lng = (how >> 29) & 1 != 0;
        let lngr = bits.iter().sum::<u32>() > 48;
        maxbits = maxbits.max(bits.iter().sum());
        let lo: P = std::array::from_fn(|i| {
            ((f32::from_bits(q[i]) - f32::from_bits(q[4 + i])) / step).round() as i32
        });
        let at = w[6] as usize + q[7] as usize;
        let ll = if lng {
            if lngr { 2 * n } else { n }
        } else {
            n.div_ceil(2)
        };
        let corners = at + 4 * ll as usize;
        let verts: Vec<P> = (0..n as usize)
            .map(|v| {
                let (a, h) = if lng {
                    let i = at + 4 * v * if lngr { 2 } else { 1 };
                    (
                        w[i],
                        (w[i + 1] & 0xffff) | if lngr { w[i + 4] << 16 } else { 0 },
                    )
                } else {
                    (w[at + 2 * v], w[at + 2 * v + 1] & 3)
                };
                let packed = (a as u64) | ((h as u64) << 32);
                std::array::from_fn(|i| {
                    lo[i]
                        + ((packed >> bits[..i].iter().sum::<u32>()) & ((1u64 << bits[i]) - 1))
                            as i32
                })
            })
            .collect();
        for &p in &verts {
            maxcoord = maxcoord.max(p.iter().map(|x| x.abs()).max().unwrap());
        }
        for i in 0..tr as usize {
            let c = w[corners + i];
            let t: Tri = std::array::from_fn(|j| verts[((c >> (8 * j)) & 255) as usize]);
            let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
            if n == [0; 3] {
                bad += 1;
                continue;
            }
            let a = n.iter().map(|&x| (x as f64).powi(2)).sum::<f64>().sqrt()
                * 0.5
                * (step as f64).powi(2);
            worst = worst.min(a);
            let mat = q[14] & 65535;
            match reference.get_mut(&key(t, mat)) {
                Some(v) if *v > 0 => *v -= 1,
                _ => extra += 1,
            }
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let (l, a, b) = line(a, b);
                lines.entry(l).or_default().push((a, b));
            }
            count += 1;
        }
    }
    let missing: usize = reference.values().map(|x| *x as usize).sum();
    let (mut nedge, mut tj, mut axes, mut inserts) = (0usize, 0usize, 0usize, 0usize);
    let mut examples = vec![];
    for (l, edges) in &mut lines {
        edges.sort_unstable();
        edges.dedup();
        let mut coords = Vec::with_capacity(edges.len() * 2);
        for &(a, b) in edges.iter() {
            coords.extend([a, b]);
        }
        coords.sort_unstable();
        coords.dedup();
        for &(a, b) in edges.iter() {
            nedge += 1;
            let lo = coords.partition_point(|&x| x <= a);
            let hi = coords.partition_point(|&x| x < b);
            if hi > lo {
                tj += 1;
                inserts += hi - lo;
                if l[..3].iter().filter(|&&x| x != 0).count() == 1 {
                    axes += 1;
                }
                examples.push((*l, a, b, coords[lo..hi].to_vec()));
            }
        }
    }
    println!(
        "step={step} clusters={} packedTriangles={count} headerTriangles={} sourceTriangles={source_count} sourceDegenerate={source_bad} packedDegenerate={bad} missingOrientedTriangles={missing} extraOrientedTriangles={extra} maxPositionBits={maxbits} maxCoordinate={maxcoord} minAreaM2={worst:.12} lines={} distinctIntervals={nedge} TjunctionEdges={tj} axisTjunctionEdges={axes} interiorEndpoints={inserts}",
        w[5],
        w[13],
        lines.len()
    );
    examples.sort();
    examples.truncate(12);
    println!("examples={examples:?}");
    assert!(
        count == w[13] as usize
            && count == source_count
            && source_bad == 0
            && bad == 0
            && missing == 0
            && extra == 0
            && maxbits <= 64,
        "Incomplete or degenerate cooked primitive inventory"
    );
    assert_eq!(
        tj, 0,
        "Nonconforming cooked edge: endpoint inside collinear interval"
    );
    println!(
        "PASS: zero nonconforming edges, exact oriented quantized triangle/material inventory"
    );
}
