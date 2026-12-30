//! CPU ray witness on the actual source-generated Nadir lake and bed. The
//! conservative wet triangle subset is not a closed/dynamic water volume and
//! is NOT admitted to the opaque virtual-geometry renderer by this example.
use serde_json::{Value, json};
use std::{fs, path::Path};
use this_3d_liquid::optical_path::{Direction as V, EndV1, InterfaceV1, SideV1};
type R<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn read(p: &Path, n: &str) -> R<Vec<u8>> {
    fs::read(p.join(n)).map_err(err)
}
fn val(p: &Path, n: &str) -> R<Value> {
    serde_json::from_slice(&read(p, n)?).map_err(err)
}
fn trip(v: &Value) -> R<V> {
    let a = v.as_array().ok_or("vector")?;
    if a.len() != 3 {
        return Err("vector length".into());
    }
    let mut x = [0.; 3];
    for i in 0..3 {
        x[i] = a[i]
            .as_f64()
            .filter(|v| v.is_finite())
            .ok_or("coordinate")?
    }
    Ok(x)
}
fn add(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] + b[i])
}
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn scale(a: V, s: f64) -> V {
    a.map(|v| v * s)
}
fn dot(a: V, b: V) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: V) -> V {
    scale(a, 1. / dot(a, a).sqrt())
}
fn positions(dir: &Path, file: &str, offset: V) -> R<Vec<V>> {
    let b = read(dir, file)?;
    if b.len() % 12 != 0 {
        return Err("position bytes".into());
    }
    let out: Vec<V> = b
        .as_chunks::<12>()
        .0
        .iter()
        .map(|a| {
            std::array::from_fn(|i| {
                f64::from(f32::from_le_bytes(a[4 * i..4 * i + 4].try_into().unwrap())) - offset[i]
            })
        })
        .collect();
    if out.iter().flatten().any(|v| !v.is_finite()) {
        return Err("nonfinite position".into());
    }
    Ok(out)
}
fn indices(dir: &Path, file: &str) -> R<Vec<u32>> {
    let b = read(dir, file)?;
    if b.len() % 4 != 0 {
        return Err("index bytes".into());
    }
    Ok(b.as_chunks::<4>()
        .0
        .iter()
        .map(|v| u32::from_le_bytes(*v))
        .collect())
}
type Tri = [V; 3];
fn triangles(p: Vec<V>, ids: Vec<u32>) -> R<Vec<Tri>> {
    if ids.len() % 3 != 0 || ids.iter().any(|i| *i as usize >= p.len()) {
        return Err("index bounds".into());
    }
    Ok(ids
        .as_chunks::<3>()
        .0
        .iter()
        .map(|v| std::array::from_fn(|k| p[v[k] as usize]))
        .collect())
}
#[derive(Clone, Copy, Debug)]
struct Hit {
    t: f64,
    id: usize,
    normal: V,
    point: V,
}
// Möller–Trumbore two-sided first hit, in metres; deterministic ties by source ID.
fn hit(tris: &[Tri], eye: V, ray: V, near: f64) -> Option<Hit> {
    let mut best: Option<Hit> = None;
    for (id, &[a, b, c]) in tris.iter().enumerate() {
        let e = sub(b, a);
        let f = sub(c, a);
        let q = cross(ray, f);
        let det = dot(e, q);
        if det.abs() < 1e-12 {
            continue;
        }
        let inv = 1. / det;
        let s = sub(eye, a);
        let u = dot(s, q) * inv;
        if !(0. ..=1.).contains(&u) {
            continue;
        }
        let q = cross(s, e);
        let v = dot(ray, q) * inv;
        if v < 0. || u + v > 1. {
            continue;
        }
        let t = dot(f, q) * inv;
        if t <= near || best.is_some_and(|h| h.t <= t) {
            continue;
        }
        best = Some(Hit {
            t,
            id,
            normal: unit(cross(e, f)),
            point: add(eye, scale(ray, t)),
        });
    }
    best
}
// Continuous projected chord support: each affine barycentric weight and the
// surface-minus-ray height is nonnegative over an interval of the chord.
// A sorted interval union must cover [0,1] with at most numerical tolerance.
// This proves continuous support of this static source subset, not a closed
// fluid domain or dynamic volume.
fn covers_chord(surface: &[Tri], from: V, to: V) -> (bool, f64, usize) {
    const EPS: f64 = 1e-10;
    fn bound(lo: &mut f64, hi: &mut f64, a: f64, b: f64) -> bool {
        let d = b - a;
        if d.abs() < 1e-15 {
            return a >= -EPS;
        }
        let x = (-EPS - a) / d;
        if d > 0. {
            *lo = lo.max(x);
        } else {
            *hi = hi.min(x);
        }
        *lo <= *hi
    }
    let mut ranges = Vec::<(f64, f64)>::new();
    let min = [from[0].min(to[0]), from[2].min(to[2])];
    let max = [from[0].max(to[0]), from[2].max(to[2])];
    for &[a, b, c] in surface {
        if [0, 2].into_iter().enumerate().any(|(i, k)| {
            a[k].min(b[k]).min(c[k]) > max[i] + EPS || a[k].max(b[k]).max(c[k]) < min[i] - EPS
        }) {
            continue;
        }
        let e = sub(b, a);
        let f = sub(c, a);
        let det = e[0] * f[2] - e[2] * f[0];
        if det.abs() < 1e-12 {
            continue;
        }
        let part = |p: V| {
            let v = sub(p, a);
            let u = (v[0] * f[2] - v[2] * f[0]) / det;
            let w = (e[0] * v[2] - e[2] * v[0]) / det;
            [1. - u - w, u, w]
        };
        let l = part(from);
        let r = part(to);
        let (mut lo, mut hi) = (0., 1.);
        if !(0..3).all(|k| bound(&mut lo, &mut hi, l[k], r[k])) {
            continue;
        }
        let y = |w: V| dot(w, [a[1], b[1], c[1]]);
        if !bound(&mut lo, &mut hi, y(l) - from[1], y(r) - to[1]) {
            continue;
        }
        ranges.push((lo, hi));
    }
    ranges.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut end = 0.;
    let mut gap: f64 = 0.;
    let count = ranges.len();
    for (lo, hi) in ranges {
        gap = gap.max((lo - end).max(0.));
        end = end.max(hi);
    }
    gap = gap.max((1. - end).max(0.));
    (gap <= EPS, gap, count)
}
fn unpack_interior(dir: &Path) -> R<Vec<Tri>> {
    let b = read(dir, "interior.clus")?;
    if b.len() % 4 != 0 || b.get(..4) != Some(b"CLUS") {
        return Err("bad interior CLUS".into());
    }
    let w: Vec<u32> = b
        .as_chunks::<4>()
        .0
        .iter()
        .map(|v| u32::from_le_bytes(*v))
        .collect();
    let f = |i: usize| f32::from_bits(w[i]);
    if w[1] != 3 {
        return Err("CLUS edition".into());
    }
    let step = f(8);
    let mut out = Vec::new();
    for n in 0..w[5] as usize {
        let c = w[4] as usize + 20 * n;
        let tag = w[c + 14];
        if (tag >> 16) & 31 != 0 {
            continue;
        }
        let how = w[c + 12];
        let nt = ((how & 127) + 1) as usize;
        let nv = (((how >> 7) & 127) + 1) as usize;
        let bits = [14, 19, 24].map(|sh| (how >> sh) & 31);
        let stride = if bits.iter().sum::<u32>() > 48 {
            8
        } else if (how >> 29) & 1 != 0 {
            4
        } else {
            2
        };
        let at = w[6] as usize + w[c + 7] as usize;
        let corner: [f64; 3] =
            std::array::from_fn(|k| f64::from(((f(c + k) - f(c + 4 + k)) / step).round()));
        let mut v = Vec::new();
        for i in 0..nv {
            let p = at + stride * i;
            let mut spot =
                u64::from(w[p]) | u64::from(w[p + 1] & (if stride >= 4 { 65535 } else { 3 })) << 32;
            if stride == 8 {
                spot |= u64::from(w[p + 4]) << 48
            }
            let p: V = std::array::from_fn(|k| {
                let a = spot & ((1_u64 << bits[k]) - 1);
                spot >>= bits[k];
                (corner[k] + a as f64) * f64::from(step)
            });
            v.push(p)
        }
        let first = at + (nv * stride).div_ceil(4) * 4;
        for k in 0..nt {
            let x = w[first + k];
            let ids = [0, 8, 16].map(|s| ((x >> s) & 255) as usize);
            if ids.iter().any(|i| *i >= v.len()) {
                return Err("bad CLUS triangle".into());
            }
            out.push(ids.map(|i| v[i]));
        }
    }
    if out.len() != 109447 {
        return Err("wrong interior count".into());
    }
    Ok(out)
}
fn main() -> R<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [source, layers, scene, output] = args.as_slice() else {
        return Err("usage: source layers scene output.json".into());
    };
    let (source, layers, scene) = (Path::new(source), Path::new(layers), Path::new(scene));
    let m = val(source, "source.json")?;
    let l = val(layers, "layers.json")?;
    let s = val(scene, "scene.json")?;
    if l["schema"] != "nadir-world-layers/1"
        || l["sourceCommit"] != "9efc25a3a48bf8e2a0be64e68d917f93c394ef7e"
        || l["sourceTree"] != "ade68f7e8a724044aa0ab2e32dfd5082398735fd"
        || l["frame"] != m["frame"]
        || l["views"] != m["views"]
        || l["id"] != m["id"]
        || l["water"]["opticalAdmission"] != false
        || l["water"]["timeSeconds"] != 0
        || s["width"] != 1280
        || s["height"] != 720
    {
        return Err("source mismatch".into());
    }
    // The native interior was cooked directly in the same world-local frame.
    // Reject foreign things/poses rather than infer an unproved coordinate change.
    let all = s["things"].as_array().ok_or("things")?;
    if all.len() != 3
        || all.iter().enumerate().any(|(i, t)| {
            t["surface"].as_u64() != Some(i as u64)
                || t["rows"] != json!([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
        })
    {
        return Err("unexpected native scene thing".into());
    }
    let frame = trip(&m["frame"])?;
    let water = triangles(
        positions(layers, "water-position.f32", [0.; 3])?,
        indices(layers, "water-index.u32")?,
    )?;
    let wet_owner = indices(layers, "water-owner-triangle.u32")?;
    let bed = triangles(
        positions(source, "terrain-position.f32", frame)?,
        indices(source, "terrain-index.u32")?,
    )?;
    let bed_owner = indices(source, "terrain-original-triangles.u32")?;
    let district = triangles(
        positions(source, "district-position.f32", frame)?,
        indices(source, "district-kept-index.u32")?,
    )?;
    let interior = unpack_interior(scene)?;
    if water.len() != 288043
        || water.len() != wet_owner.len()
        || bed.len() != 159901
        || bed.len() != bed_owner.len()
        || district.len() != 19016
        || water
            .iter()
            .any(|t| cross(sub(t[1], t[0]), sub(t[2], t[0]))[1] <= 0.)
    {
        return Err("unqualified source geometry".into());
    }
    let material = &l["water"]["sourceMaterial"];
    let ior = material["ior"].as_f64().ok_or("source ior")?;
    let sigma = trip(&material["absorptionPerM"])?;
    let w = InterfaceV1::new(1., ior, sigma).map_err(|e| format!("{e:?}"))?;
    let view = &m["views"][0];
    let eye = trip(&view["eye"])?;
    let forward = unit(sub(trip(&view["aim"])?, eye));
    let right = unit(cross(forward, [0., 1., 0.]));
    let up = cross(right, forward);
    let near = view["near"].as_f64().ok_or("near")?;
    let tan = (view["fov"].as_f64().ok_or("fov")? / 2.).to_radians().tan();
    let mut rows = Vec::new();
    let mut accepted = 0;
    for [px, py] in [
        [350., 340.],
        [350., 380.],
        [640., 400.],
        [740., 400.],
        [790., 410.],
        [600., 400.],
        [680., 400.],
    ] {
        let ray = unit(add(
            forward,
            add(
                scale(right, ((px + 0.5) / 1280. * 2. - 1.) * tan * 1280. / 720.),
                scale(up, (1. - (py + 0.5) / 720. * 2.) * tan),
            ),
        ));
        let near = near / dot(forward, ray);
        let ground = hit(&bed, eye, ray, near);
        let surface = hit(&water, eye, ray, near);
        let d = hit(&district, eye, ray, near);
        let i = hit(&interior, eye, ray, near);
        let opaque = [ground, d, i]
            .into_iter()
            .flatten()
            .min_by(|a, b| a.t.total_cmp(&b.t));
        let mut row = json!({"pixel":[px,py],"groundPrimaryM":ground.map(|h|h.t),"waterPrimaryM":surface.map(|h|h.t),"districtPrimaryM":d.map(|h|h.t),"nativeInteriorPrimaryM":i.map(|h|h.t)});
        if let Some(entry) = surface.filter(|h| opaque.is_none_or(|o| h.t < o.t)) {
            let crossing = w.cross(ray, entry.normal).map_err(|e| format!("{e:?}"))?;
            if crossing.side != SideV1::Entering {
                return Err("unexpected side".into());
            }
            let trans = crossing.transmitted.ok_or("water entry lost")?;
            // Start at the true entry, skip only its numerical self hit (sub-micrometre).
            // Another interface, opaque object or absent bed is unknown, not depth.
            let b = hit(&bed, entry.point, trans, 1e-7);
            let exit = hit(&water, entry.point, trans, 1e-7);
            let d = hit(&district, entry.point, trans, 1e-7);
            let i = hit(&interior, entry.point, trans, 1e-7);
            let blocker = [exit, d, i]
                .into_iter()
                .flatten()
                .min_by(|a, b| a.t.total_cmp(&b.t));
            if let Some(b) = b.filter(|h| blocker.is_none_or(|o| h.t < o.t)) {
                let (covered, gap, intervals) = covers_chord(&water, entry.point, b.point);
                if covered {
                    let tr = w
                        .to_opaque_bed(
                            ray,
                            entry.normal,
                            entry.point,
                            EndV1::OpaqueBed { point_m: b.point },
                        )
                        .map_err(|e| format!("{e:?}"))?;
                    accepted += 1;
                    row["status"] = json!("source-refracted-bed-candidate");
                    row["entryTriangle"] = json!(entry.id);
                    row["entrySupportTriangle"] = json!(wet_owner[entry.id]);
                    row["refractedBedTriangle"] = json!(bed_owner[b.id]);
                    row["entryPointM"] = json!(entry.point);
                    row["bedPointM"] = json!(b.point);
                    row["normal"] = json!(entry.normal);
                    row["refractedDirection"] = json!(trans);
                    row["incidenceCosine"] = json!(crossing.incidence_cosine);
                    row["chordM"] = json!(tr.chord_m);
                    row["reflected"] = json!(tr.reflected);
                    row["reachesBed"] = json!(tr.reaches_bed);
                    row["absorbed"] = json!(tr.absorbed);
                    row["supportMaximumUncoveredFraction"] = json!(gap);
                    row["supportIntervals"] = json!(intervals);
                    row["reflectedPrimaryDistanceM"] = json!(
                        [
                            hit(&bed, entry.point, crossing.reflected, 1e-7),
                            hit(&district, entry.point, crossing.reflected, 1e-7),
                            hit(&interior, entry.point, crossing.reflected, 1e-7)
                        ]
                        .into_iter()
                        .flatten()
                        .map(|h| h.t)
                        .min_by(f64::total_cmp)
                    );
                } else {
                    row["status"] = json!("unknown-open-support");
                }
            } else {
                row["status"] = json!("unknown-blocked-or-no-bed");
            }
        } else {
            row["status"] = json!("not-first-visible-interface");
        }
        rows.push(row);
    }
    if accepted == 0
        || rows[2]["status"] != "source-refracted-bed-candidate"
        || rows[0]["status"] != "not-first-visible-interface"
        || rows[1]["status"] != "not-first-visible-interface"
    {
        return Err(format!("actual source ray controls failed {rows:?}"));
    }
    let receipt = json!({"schema":"nadir-optical-path-witness/1","source":l["sourceCommit"],"sourceId":l["id"],"waterTriangles":water.len(),"bedTriangles":bed.len(),"districtTriangles":district.len(),"nativeInteriorTriangles":interior.len(),"ior":ior,"absorptionPerM":sigma,"acceptedCandidatePaths":accepted,"actualRays":rows,"opticalAdmission":false,"limits":["smooth geometric surface normal only","actual first hits and continuous projected chord support within numeric tolerance on static conservative source wet subset; not a closed water-volume proof","no dynamic water or source foam, no secondary scattering, multiple crossings or GPU/shadow/indirect admission"]});
    fs::write(output, serde_json::to_vec_pretty(&receipt).map_err(err)?).map_err(err)?;
    println!("{receipt}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn support_union_detects_a_missing_interval_and_an_above_surface_ray() {
        let left = [
            [[0., 0., 0.], [0., 0., 1.], [1., 0., 0.]],
            [[1., 0., 0.], [0., 0., 1.], [1., 0., 1.]],
        ];
        let right = left.map(|t| t.map(|p| add(p, [1., 0., 0.])));
        let full: Vec<_> = left.into_iter().chain(right).collect();
        assert!(covers_chord(&full, [0.25, -0.1, 0.5], [1.75, -1., 0.5]).0);
        assert!(!covers_chord(&left, [0.25, -0.1, 0.5], [1.75, -1., 0.5]).0);
        assert!(!covers_chord(&full, [0.25, 0.1, 0.5], [1.75, -1., 0.5]).0);
    }
}
