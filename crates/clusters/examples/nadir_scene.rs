//! Static native qualification of actual Nadir source geometry + authored parcel.
//! No second renderer. All surfaces feed the same clusters/PICS and Drawing.
//! The source shader's procedural microdetail, climate and water optics do not
//! have exact native PBR equivalents in this first witness. Read the receipt.
use serde_json::{Value, json};
use std::{fs, io::BufWriter, path::Path};
use this_3d_clusters::{
    CLUSTER, Options, Packed, Source, cook, glb,
    pictures::{self, Beyond, Picture},
};

type R<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn read(path: &Path) -> R<Vec<u8>> {
    fs::read(path).map_err(err)
}
fn val(path: &Path) -> R<Value> {
    serde_json::from_slice(&read(path)?).map_err(err)
}
fn nums<const N: usize>(v: &Value) -> R<[f64; N]> {
    let a = v.as_array().ok_or("expected number array")?;
    if a.len() != N {
        return Err("array length".into());
    }
    let mut b = [0.; N];
    for (i, x) in a.iter().enumerate() {
        b[i] = x
            .as_f64()
            .filter(|x| x.is_finite())
            .ok_or("nonfinite number")?;
    }
    Ok(b)
}
fn floats<const N: usize>(path: &Path) -> R<Vec<[f32; N]>> {
    let b = read(path)?;
    if b.len() % (N * 4) != 0 {
        return Err("float byte length".into());
    }
    let a: Vec<_> = b
        .chunks_exact(N * 4)
        .map(|p| {
            std::array::from_fn(|i| f32::from_le_bytes(p[i * 4..i * 4 + 4].try_into().unwrap()))
        })
        .collect();
    if a.iter().flatten().any(|x| !x.is_finite()) {
        return Err("nonfinite source floats".into());
    }
    Ok(a)
}
fn tri(path: &Path) -> R<Vec<[u32; 3]>> {
    let b = read(path)?;
    if b.len() % 12 != 0 {
        return Err("triangle byte length".into());
    }
    Ok(b.as_chunks::<12>()
        .0
        .iter()
        .map(|p| {
            std::array::from_fn(|i| u32::from_le_bytes(p[i * 4..i * 4 + 4].try_into().unwrap()))
        })
        .collect())
}
fn write(path: &Path, b: impl AsRef<[u8]>) -> R<()> {
    fs::write(path, b).map_err(err)
}
fn wo(path: &Path, data: &Value) -> R<()> {
    write(path, serde_json::to_vec_pretty(data).map_err(err)?)
}
fn sub(p: [f32; 3], q: [f64; 3]) -> [f32; 3] {
    std::array::from_fn(|i| (f64::from(p[i]) - q[i]) as f32)
}
fn mul(p: [f32; 3], r: [f64; 12]) -> [f32; 3] {
    std::array::from_fn(|i| (0..3).map(|j| r[i * 4 + j] * f64::from(p[j])).sum::<f64>() as f32)
}
fn norm(p: [f32; 3]) -> [f32; 3] {
    let n = p.iter().map(|x| x * x).sum::<f32>().sqrt();
    if n > 0. { p.map(|x| x / n) } else { p }
}
fn srgb(x: f32) -> u8 {
    let y = if x <= 0.0031308 {
        12.92 * x
    } else {
        1.055 * x.powf(1. / 2.4) - 0.055
    };
    (y * 255.).round().clamp(0., 255.) as u8
}
fn unit_byte(v: f32) -> u8 {
    ((v * 0.5 + 0.5) * 255.).round().clamp(0., 255.) as u8
}
fn packed_at(p: &Packed, finest: usize) -> Value {
    json!({"triangles":finest,"given":p.words[13],"clusters":p.words[5],"levels":p.words[12],"step":f32::from_bits(p.words[8]),"bytes":p.bytes().len()})
}
/// Word 13 is merely `given` (input count). Sum actual level-zero cluster
/// records in CLUS v3, so quantization/welding losses cannot pass this gate.
fn finest_triangles(p: &Packed) -> R<usize> {
    let words = p
        .words
        .get(p.parts().clusters)
        .ok_or("invalid native cluster table")?;
    if words.len() % CLUSTER != 0 {
        return Err("incomplete native cluster record".into());
    }
    let mut total = 0usize;
    for c in words.as_chunks::<CLUSTER>().0 {
        if (c[14] >> 16) & 31 == 0 {
            total = total
                .checked_add(((c[12] & 127) + 1) as usize)
                .ok_or("finest count overflow")?;
        }
    }
    Ok(total)
}
fn cook_surface(path: &Path, s: Source<'_>, step: f32) -> R<Value> {
    let p = cook(
        &s,
        Options {
            step,
            threads: 2,
            ..Default::default()
        },
    )
    .map_err(err)?;
    let finest = finest_triangles(&p)?;
    if finest != s.triangles.len() || p.words[13] as usize != s.triangles.len() {
        return Err(format!(
            "Native cooker lost finest source triangles: {finest} vs {}",
            s.triangles.len()
        ));
    }
    write(path, p.bytes())?;
    Ok(packed_at(&p, finest))
}
fn matter(name: &str, color: [f32; 3], roughness: f32, ior: f32, picture: Option<usize>) -> Value {
    json!({"name":name,"baseColor":color,"roughness":roughness,"metallic":0.,"ior":ior,"emissive":[0.,0.,0.],"picture":picture})
}
fn identity(surface: usize, matter: usize) -> Value {
    json!({"surface":surface,"matter":matter,"rows":[1,0,0,0,0,1,0,0,0,0,1,0]})
}
fn smooth(lo: f32, hi: f32, x: f32) -> f32 {
    let t = ((x - lo) / (hi - lo)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
fn mix(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    std::array::from_fn(|i| a[i] + t * (b[i] - a[i]))
}
/// Admit the new source-programme carrier explicitly. The exact historical
/// 109447-triangle witness remains mandatory on the no-flag route.
fn rich_contract(
    interior: &Path,
    old: &Value,
    bytes: &[u8],
    triangle_count: usize,
    matter_count: usize,
    parcel_id: &Value,
) -> R<Value> {
    let source = val(&interior.join("source.json"))?;
    let fixture: Value = serde_json::from_str(include_str!(
        "../../places/tests/fixtures/waterfront-parcels.json"
    ))
    .map_err(err)?;
    if source["parcel_id"] != *parcel_id
        || !fixture["parcels"]
            .as_array()
            .ok_or("source parcel inventory")?
            .iter()
            .any(|p| p == &source)
    {
        return Err("rich room differs from exact measured parcel".into());
    }
    let r = val(&interior.join("furnishing.json"))?;
    if r["edition"] != "source-room-rich-programme/1"
        || r["source_parcel"] != *parcel_id
        || r["layout"]["program"] != "cafe"
        || r["choice"]["values"].as_array().map(Vec::len) != Some(16)
        || r["native_glb_triangles"].as_u64() != Some(triangle_count as u64)
        || r["native_clus_finest_triangles"].as_u64() != Some(triangle_count as u64)
        || r["source_materials"].as_u64() != Some(matter_count as u64)
    {
        return Err("wrong measured rich programme receipt".into());
    }
    let header = bytes.get(12..20).ok_or("GLB JSON header")?;
    let size = u32::from_le_bytes(header[..4].try_into().unwrap()) as usize;
    if &header[4..] != b"JSON" {
        return Err("GLB JSON tag".into());
    }
    let end = 20usize
        .checked_add(size)
        .ok_or("GLB JSON length overflow")?;
    let doc: Value =
        serde_json::from_slice(bytes.get(20..end).ok_or("short GLB JSON")?).map_err(err)?;
    let nodes = doc["nodes"].as_array().ok_or("GLB owner nodes")?;
    let mesh_count = |n: &Value| -> R<usize> {
        let idx = n["mesh"].as_u64().ok_or("owner mesh")? as usize;
        let prims = doc["meshes"].get(idx).ok_or("owner mesh reference")?["primitives"]
            .as_array()
            .ok_or("owner primitives")?;
        let mut total = 0usize;
        for p in prims {
            let a = p["indices"].as_u64().ok_or("owner index accessor")? as usize;
            let count = doc["accessors"].get(a).ok_or("owner accessor reference")?["count"]
                .as_u64()
                .ok_or("owner index count")? as usize;
            if count % 3 != 0 {
                return Err("owner nontriangle indices".into());
            }
            total = total
                .checked_add(count / 3)
                .ok_or("owner triangle overflow")?;
        }
        Ok(total)
    };
    let parts = r["native_parts"].as_array().ok_or("rich native parts")?;
    if parts.is_empty() {
        return Err("no native room parts".into());
    }
    let mut ids = std::collections::BTreeSet::new();
    for p in parts {
        let id = p["id"].as_str().ok_or("native source identity")?;
        let original = p["source_triangles_before_admission"]
            .as_u64()
            .ok_or("original part count")?;
        let retained = p["triangles"].as_u64().ok_or("physical part count")?;
        let retired = p["retired_exact_zero_area_triangles"]
            .as_u64()
            .ok_or("zero-area source count")?;
        if retained == 0
            || retained.checked_add(retired) != Some(original)
            || (p["authored_metric_chart"] == true && retired != 0)
        {
            return Err("invalid source geometry admission accounting".into());
        }

        if !ids.insert(id) {
            return Err("duplicate native source identity".into());
        }
        let found: Vec<_> = nodes
            .iter()
            .filter(|n| n["extras"]["placeObject"] == id)
            .collect();
        if found.len() != 1
            || mesh_count(found[0])? as u64 != p["triangles"].as_u64().ok_or("native part count")?
        {
            return Err(format!("rich native owner triangle mismatch: {id}"));
        }
    }
    let door = r["entrance"]["id"]
        .as_str()
        .ok_or("entrance source identity")?;
    let prefix = format!("{}:{door}/", door.len());
    let source_doors: Vec<_> = nodes
        .iter()
        .filter(|n| {
            n["extras"]["placeObject"]
                .as_str()
                .is_some_and(|id| id.starts_with(&prefix))
        })
        .collect();
    if source_doors.len() as u64 != r["entrance"]["parts"].as_u64().ok_or("door parts")?
        || source_doors
            .iter()
            .map(|n| mesh_count(n))
            .collect::<R<Vec<_>>>()?
            .into_iter()
            .sum::<usize>() as u64
            != r["entrance"]["triangles"]
                .as_u64()
                .ok_or("door triangles")?
    {
        return Err("source door assembly count mismatch".into());
    }
    let support = r["ceiling_support"]
        .as_str()
        .ok_or("light support identity")?;
    if !nodes.iter().any(|n| n["extras"]["placeObject"] == support) {
        return Err("source light support missing".into());
    }
    let lights: Vec<_> = r["functions"]
        .as_array()
        .ok_or("room functions")?
        .iter()
        .filter(|f| f["function"] == "illuminate")
        .collect();
    let lamps = old["lamps"].as_array().ok_or("rich lamps")?;
    if lights.len() != lamps.len() || !(1..=2).contains(&lamps.len()) {
        return Err("rich source light count mismatch".into());
    }
    for (lamp, light) in lamps.iter().zip(lights) {
        let p = nums::<3>(&lamp["position"])?;
        let q = nums::<3>(&light["lamp_m"])?;
        if p.iter().zip(q).any(|(a, b)| (*a - b).abs() > 1e-6) {
            return Err("rich source light position mismatch".into());
        }
    }
    Ok(r)
}
fn main() -> R<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (source, interior, out, rich) = match args.as_slice() {
        [source, interior, out] => (source, interior, out, false),
        [source, interior, out, mode] if mode == "--rich" => (source, interior, out, true),
        _ => return Err("nadir_scene SOURCE_DIR RESOLVED_PARCEL_DIR OUT_DIR [--rich]".into()),
    };
    let (source, interior, out) = (Path::new(source), Path::new(interior), Path::new(out));
    fs::create_dir_all(out).map_err(err)?;
    let m = val(&source.join("source.json"))?;
    let old = val(&interior.join("scene.json"))?;
    if m["schema"] != "nadir-native-source/1"
        || m["id"] != "nadir/1/front/15/16383/16384/13721/waterfront/1/2/1"
        || m["handedness"] != -1
        || m["district"]["sourceBuildings"] != 61
        || m["terrain"]["independentSelectedTriangles"] != 159901
        || m["terrain"]["staticFloorTriangles"].as_u64().unwrap_or(0) == 0
        || m["terrain"]["staticMaxUnderfloorMm"]
            .as_f64()
            .ok_or("static floor")?
            > 1.
        || m["terrain"]["maxUnderfloorMm"]
            .as_f64()
            .ok_or("underfloor")?
            > 1.
    {
        return Err("unqualified source".into());
    }
    let frame = nums::<3>(&m["frame"])?;
    let rows = nums::<12>(&m["placement"])?;
    let sun = nums::<3>(&m["sun"])?;
    for i in 0..3 {
        for j in 0..3 {
            let d = (0..3)
                .map(|k| rows[4 * i + k] * rows[4 * j + k])
                .sum::<f64>();
            if (d - if i == j { 1. } else { 0. }).abs() > 1e-8 {
                return Err("nonmetric chart".into());
            }
        }
        if (rows[4 * i + 3] - frame[i]).abs() > 1e-9 {
            return Err("frame mismatch".into());
        }
    }
    let determinant = rows[0] * (rows[5] * rows[10] - rows[6] * rows[9])
        - rows[1] * (rows[4] * rows[10] - rows[6] * rows[8])
        + rows[2] * (rows[4] * rows[9] - rows[5] * rows[8]);
    if (determinant + 1.).abs() > 1e-8 {
        return Err("expected one reflection".into());
    }
    let inside_bytes = read(&interior.join("place.glb"))?;
    let mut inside = glb::read(&inside_bytes)?;
    if inside.matters.len() != old["matters"].as_array().ok_or("interior matters")?.len() {
        return Err("wrong resolved interior materials".into());
    }
    let rich_receipt = if rich {
        Some(rich_contract(
            interior,
            &old,
            &inside_bytes,
            inside.triangles.len(),
            inside.matters.len(),
            &m["id"],
        )?)
    } else {
        if inside.triangles.len() != 109447 {
            return Err("wrong resolved interior".into());
        }
        None
    };
    let mut max_error = 0.;
    for p in &mut inside.positions {
        let old = *p;
        *p = mul(old, rows);
        let v: [f64; 3] =
            std::array::from_fn(|i| (0..3).map(|j| rows[j * 4 + i] * f64::from(p[j])).sum());
        for i in 0..3 {
            max_error = f64::max(max_error, (v[i] - f64::from(old[i])).abs());
        }
    }
    if max_error > 0.0001 {
        return Err("interior reflected position error".into());
    }
    for n in &mut inside.normals {
        *n = norm(mul(*n, rows));
    }
    for t in &mut inside.tangents {
        *t = norm(mul(*t, rows));
    }
    for t in &mut inside.triangles {
        t.swap(1, 2);
    }
    let interior_cook = cook_surface(&out.join("interior.clus"), inside.source(), 0.00005)?;
    write(
        &out.join("interior.pics"),
        read(&interior.join("place.pics"))?,
    )?;
    let mut matters = if rich {
        inside.matters.iter().map(|m|json!({"baseColor":m.base_color,"roughness":m.roughness,"metallic":m.metallic,"ior":m.ior,"emissive":m.emissive,"picture":m.picture})).collect::<Vec<_>>()
    } else {
        old["matters"].as_array().unwrap().clone()
    };
    let offset = matters.len();
    let pic_offset = inside.pictures.len();
    // District keeps source arrays and every triangle outside the target owners' range.
    let positions = floats::<3>(&source.join("district-position.f32"))?;
    let normals = floats::<3>(&source.join("district-normal.f32"))?;
    let uvs = floats::<2>(&source.join("district-uv.f32"))?;
    let pigment = floats::<4>(&source.join("district-pigment.f32"))?;
    let triangles = tri(&source.join("district-kept-index.u32"))?;
    let raw_old = read(&source.join("district-original-index.u16"))?;
    if raw_old.len() != 19732 * 6
        || triangles.len() != 19016
        || positions.len() != normals.len()
        || positions.len() != uvs.len()
        || positions.len() != pigment.len()
    {
        return Err("district source length".into());
    }
    let orig: Vec<_> = raw_old
        .as_chunks::<6>()
        .0
        .iter()
        .map(|p| {
            std::array::from_fn(|i| {
                u16::from_le_bytes(p[i * 2..i * 2 + 2].try_into().unwrap()) as u32
            })
        })
        .collect();
    if !orig[..7398]
        .iter()
        .chain(orig[8114..].iter())
        .copied()
        .eq(triangles.iter().copied())
    {
        return Err("unexpected original district omissions".into());
    }
    let max_pigment = pigment
        .iter()
        .flat_map(|p| p[..3].iter())
        .fold(1_f32, |a, &x| a.max(x));
    let atlas = read(&source.join("district-atlas.rgba"))?;
    if atlas.len() != 6 * 256 * 256 * 4 {
        return Err("atlas byte length".into());
    }
    let mut pictures = Vec::new();
    for i in 0..6 {
        let color = atlas
            .as_chunks::<{ 256 * 256 * 4 }>()
            .0
            .get(i)
            .unwrap()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| [srgb(f32::from(c[2]) / 255.); 3])
            .collect();
        let bumps = atlas
            .as_chunks::<{ 256 * 256 * 4 }>()
            .0
            .get(i)
            .unwrap()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| {
                norm([
                    (f32::from(c[0]) - 128.) / 128.,
                    (f32::from(c[1]) - 128.) / 128.,
                    1.,
                ])
                .map(unit_byte)
            })
            .collect();
        let grain = atlas
            .as_chunks::<{ 256 * 256 * 4 }>()
            .0
            .get(i)
            .unwrap()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| [255, c[3], 0])
            .collect();
        pictures.push(Picture {
            size: [256, 256],
            beyond: [Beyond::Again; 2],
            color,
            bumps,
            grain,
        });
    }
    let shop = val(&source.join("shop.json"))?;
    let s = (
        shop["width"].as_u64().ok_or("shop width")? as u32,
        shop["height"].as_u64().ok_or("shop height")? as u32,
    );
    let shop_raw = read(&source.join("shop.rgba"))?;
    if s != (1024, 960) || shop_raw.len() != 4 * s.0 as usize * s.1 as usize {
        return Err("shop source dimensions".into());
    }
    let padded = s.1.next_power_of_two();
    let shop_color = (0..padded)
        .flat_map(|y| {
            let row = y.min(s.1 - 1) as usize;
            let start = row * s.0 as usize * 4;
            shop_raw[start..start + s.0 as usize * 4]
                .as_chunks::<4>()
                .0
                .iter()
                .map(|c| [c[0], c[1], c[2]])
        })
        .collect();
    pictures.push(Picture {
        size: [s.0, padded],
        beyond: [Beyond::Last; 2],
        color: shop_color,
        bumps: vec![],
        grain: vec![],
    });
    let cut = pictures::cut(
        &pictures,
        pictures::Options {
            threads: 2,
            ..Default::default()
        },
        &mut BufWriter::new(fs::File::create(out.join("district.pics")).map_err(err)?),
    )
    .map_err(err)?;
    let periods = [
        [2.4, 1.6],
        [2.16, 2.4],
        [3.6, 3.6],
        [2.85, 2.1],
        [2.4, 1.6],
        [1.35, 1.35],
    ];
    let mut kinds = Vec::new();
    let mut placed = Vec::new();
    let mut mapped = Vec::new();
    let mut tints = Vec::new();
    for (i, p) in positions.iter().enumerate() {
        let k = pigment[i][3];
        if k < 0. || k > 8. || k.fract() != 0. {
            return Err("undefined categorical finish".into());
        }
        let k = k as usize;
        kinds.push(k);
        placed.push(sub(*p, frame));
        let u = uvs[i];
        mapped.push(if k < 6 {
            [u[0] / periods[k][0], u[1] / periods[k][1]]
        } else if k > 6 {
            [u[0], (1. - u[1]) * s.1 as f32 / padded as f32]
        } else {
            u
        });
        let p = pigment[i];
        if p[..3].iter().any(|x| *x < 0.) {
            return Err("negative source pigment".into());
        }
        tints.push([
            p[0] / max_pigment,
            p[1] / max_pigment,
            p[2] / max_pigment,
            1.,
        ]);
    }
    let mut materials = Vec::new();
    let mut kinds_count = [0usize; 9];
    for t in &triangles {
        let k = *kinds.get(t[0] as usize).ok_or("district vertex")?;
        if t.iter().any(|i| kinds.get(*i as usize).copied() != Some(k)) {
            return Err("mixed finish triangle".into());
        }
        materials.push(k as u16);
        kinds_count[k] += 1;
    }
    for (i, name) in ["timber", "roof-tile", "lime", "masonry", "deck", "gravel"]
        .iter()
        .enumerate()
    {
        matters.push(matter(
            name,
            [max_pigment * 255. / 128.; 3],
            1.,
            1.5,
            Some(pic_offset + i),
        ));
    }
    matters.push(matter("glazing", [max_pigment; 3], 0.31, 1.613, None));
    matters.push(matter(
        "source-lettering",
        [max_pigment; 3],
        0.47,
        1.5,
        Some(pic_offset + 6),
    ));
    matters.push(matter(
        "source-display",
        [max_pigment; 3],
        0.33,
        1.5,
        Some(pic_offset + 6),
    ));
    let district = cook_surface(
        &out.join("district.clus"),
        Source {
            positions: &placed,
            normals: &normals,
            uvs: &mapped,
            tints: &tints,
            triangles: &triangles,
            materials: &materials,
            ..Source::default()
        },
        0.0002,
    )?;
    // Exact unmodified source terrain subset. Its material is explicitly only a
    // baseline approximation from documented Nadir verge clay/litter end colors.
    let ground = floats::<3>(&source.join("terrain-position.f32"))?;
    let ground_n = floats::<3>(&source.join("terrain-normal.f32"))?;
    let elev = floats::<1>(&source.join("terrain-elevation.f32"))?;
    let ground_tri = tri(&source.join("terrain-index.u32"))?;
    if ground.len() != ground_n.len() || ground.len() != elev.len() || ground_tri.len() != 159901 {
        return Err("unqualified ground geometry".into());
    }
    let ground_local: Vec<_> = ground.into_iter().map(|p| sub(p, frame)).collect();
    let ground_color: Vec<_> = elev
        .iter()
        .zip(&ground_n)
        .map(|(h, n)| {
            let grass = smooth(0.22, 2.1, h[0]) * smooth(0.35, 0.8, norm(*n)[1]);
            let c = mix([0.444, 0.3755, 0.2915], [0.2335, 0.2915, 0.1315], grass);
            [c[0], c[1], c[2], 1.]
        })
        .collect();
    let terrain_offset = matters.len();
    matters.push(matter(
        "source-verge mean palette (qualification only)",
        [1.; 3],
        0.88,
        1.5,
        None,
    ));
    let terrain = cook_surface(
        &out.join("terrain.clus"),
        Source {
            positions: &ground_local,
            normals: &ground_n,
            tints: &ground_color,
            triangles: &ground_tri,
            ..Source::default()
        },
        0.001,
    )?;
    let mut lamps = old["lamps"].as_array().ok_or("lamps")?.clone();
    for l in &mut lamps {
        let p = nums::<3>(&l["position"])?.map(|x| x as f32);
        l["position"] = json!(mul(p, rows));
        if let Some(d) = l.get("direction") {
            let d = nums::<3>(d)?.map(|x| x as f32);
            l["direction"] = json!(norm(mul(d, rows)));
        }
    }
    if !rich && lamps.len() != 2 {
        return Err("native lamps changed".into());
    }
    // Source solar noon at this exact equatorial world frame. This is native
    // atmosphere + native direct/indirect lighting, not the Web sky shader.
    let light = json!({"sun":[sun[0],sun[1],sun[2],0.],"sunlight":[2.20,1.81,1.42,0.],"above":[0.195,0.29,0.45,1.],"below":[0.067,0.064,0.053,1.],"behind":[0.,0.,0.,1.],"environment":{"toneMapping":"photograph","sky":{"mode":"procedural","sunDirection":sun,"sunIntensity":1.,"turbidity":2.}}});
    let mut views = Vec::new();
    for v in m["views"].as_array().ok_or("views")? {
        let mut v = v.clone();
        for (k, x) in [
            ("steady", true),
            ("bounced", true),
            ("reflections", true),
            ("shadow", true),
            ("whole", true),
            ("calm", false),
        ] {
            v[k] = json!(x);
        }
        for _ in 0..8 {
            views.push(v.clone());
        }
    }
    let scene = json!({"width":1280,"height":720,"files":["interior.clus","district.clus","terrain.clus"],"pictures":["interior.pics","district.pics"],"things":[identity(0,0),identity(1,offset),identity(2,terrain_offset)],"matters":matters,"lamps":lamps,"light":light,"rooms":{"near":32768,"leaves":4096,"pages":2048},"views":views});
    wo(&out.join("scene.json"), &scene)?;
    let mut receipt = json!({"source":"exact static Nadir source subset with native interior; original photographs not claimed","interior":interior_cook,"interiorInputTriangles":inside.triangles.len(),"interiorInputPositions":inside.positions.len(),"interiorMirrorErrorMm":max_error*1000.,"district":district,"districtInputTriangles":triangles.len(),"districtFinishCounts":kinds_count,"districtPictures":pictures.len(),"districtPicturePages":cut.pages,"pictureOffset":pic_offset,"districtMaterialOffset":offset,"terrain":terrain,"terrainInputTriangles":ground_tri.len(),"terrainMaterialOffset":terrain_offset,"camera":"right-handed centered source world; exact eye, aim, FOV, near and reverse projection from Web witness; two views 8 native frames each","limits":["static terrain blend1 exact geometry; no moving tread, water optics or vegetation yet","district base layer RGB/slope/roughness + sign texels converted into native PBR; dynamic shader microdetail/letter glow/glass horizon omitted","ground mean palette only; no source shader equivalence","no live collision changes"]});
    if let Some(rich) = rich_receipt {
        receipt["richProgramme"] = rich;
    }
    wo(&out.join("receipt.json"), &receipt)?;
    println!("{receipt}");
    Ok(())
}
