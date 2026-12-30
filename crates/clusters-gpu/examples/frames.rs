//! Draws the views of a scene that is told in JSON, natively, and writes what came of each: the picture, who is seen at each
//! pixel, which clusters were drawn, and what was counted. `cargo run --release --example frames -- scene.json folder`.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, io::Cursor, path::Path};
use this_3d_clusters_gpu::{
    Album, Cone, Drawing, Environment, Fog, Lamp, Matter, Pages, Rooms, Row, Sky, Stone, Thing,
    Tone, View, pixels, read, wait,
};

fn numbers<const N: usize>(from: &Value) -> [f32; N] {
    let list = from.as_array().expect("a list of numbers");
    std::array::from_fn(|k| list[k].as_f64().expect("a number") as f32)
}

fn stone(value: &Value) -> Result<Option<Stone>, &'static str> {
    if value.is_null() {
        return Ok(None);
    }
    let size = value["size"]
        .as_f64()
        .ok_or("stone.size must be a number")?;
    let relief = value
        .get("relief")
        .map_or(Some(0.5), Value::as_f64)
        .ok_or("stone.relief must be a number")?;
    let world = value
        .get("world")
        .map_or(Some(false), Value::as_bool)
        .ok_or("stone.world must be a boolean")?;
    Stone::new(size, relief, world).map(Some)
}

/// As a scene has it, with colours that are light as it is.
fn environment(told: &Value) -> Environment {
    let one = |from: &Value, none: f32| from.as_f64().map_or(none, |x| x as f32);
    if told.is_null() {
        return Environment::default();
    }
    let (sky, fog) = (&told["sky"], &told["fog"]);
    Environment {
        sky: match sky["mode"].as_str() {
            Some("gradient") => Sky::Gradient {
                zenith: numbers(&sky["zenith"]),
                horizon: numbers(&sky["horizon"]),
                ground: numbers(sky.get("ground").unwrap_or(&sky["horizon"])),
            },
            Some("procedural") => Sky::Day {
                sun_direction: numbers(&sky["sunDirection"]),
                sun_intensity: one(&sky["sunIntensity"], 1.),
                turbidity: one(&sky["turbidity"], 2.),
            },
            _ => Sky::Behind,
        },
        fog: match fog["mode"].as_str() {
            Some("linear") => Fog::Linear {
                color: numbers(&fog["color"]),
                near: one(&fog["near"], 0.),
                far: one(&fog["far"], 1.),
            },
            Some("exp2") => Fog::Dense {
                color: numbers(&fog["color"]),
                density: one(&fog["density"], 0.),
            },
            _ => Fog::None,
        },
        exposure: one(&told["exposure"], 1.),
        tone: match told["toneMapping"].as_str() {
            Some("photograph") => Tone::Photograph,
            Some("photograph-hdr") => Tone::PhotographHdr,
            Some("linear") => Tone::Linear,
            Some("reinhard") => Tone::Reinhard,
            Some("aces") => Tone::Aces,
            Some("neutral") => Tone::Neutral,
            Some("agx") => Tone::Agx,
            _ => Tone::None,
        },
    }
}

// Opt-in only. Ordinary scene rendering below keeps its existing inputs and
// output schema. These budgets govern qualification, not an accepted partial result.
#[derive(Clone, Copy)]
struct StaticGi {
    warmup_limit: u32,
    sample_frames: u32,
    drain_limit: u32,
}
fn static_gi_options(extra: &[String]) -> Option<StaticGi> {
    if extra.is_empty() {
        return None;
    }
    assert!(
        extra.iter().any(|x| x == "--static-gi-v2"),
        "static GI options require --static-gi-v2"
    );
    let mut o = StaticGi {
        warmup_limit: 512,
        sample_frames: 64,
        drain_limit: 512,
    };
    let mut seen = std::collections::BTreeSet::new();
    for x in extra {
        let (key, value) = x.split_once('=').unwrap_or((x.as_str(), ""));
        assert!(seen.insert(key), "duplicate option {key}");
        if key == "--static-gi-v2" {
            assert!(value.is_empty());
            continue;
        }
        let n = value.parse::<u32>().expect("positive frame budget");
        assert!(n > 0, "frame budget must be positive");
        match key {
            "--gi-warmup-limit" => o.warmup_limit = n,
            "--gi-sample-frames" => o.sample_frames = n,
            "--gi-drain-limit" => o.drain_limit = n,
            _ => panic!("unknown option {key}"),
        }
    }
    assert!(
        o.warmup_limit >= 40 && o.sample_frames >= 2,
        "static GI needs at least 40 warmup and 2 sample frames"
    );
    Some(o)
}
fn require_static_scene(scene: &Value) {
    let files = scene["files"].as_array().expect("files");
    assert!(
        !files.is_empty() && files.iter().all(Value::is_string),
        "static GI requires exact cluster files"
    );
    assert!(
        scene["pictures"].is_null()
            || scene["pictures"].is_string()
            || scene["pictures"]
                .as_array()
                .is_some_and(|p| p.iter().all(Value::is_string)),
        "invalid static GI picture list"
    );
    let views = scene["views"].as_array().expect("views");
    assert_eq!(views.len(), 1, "static GI requires exactly one fixed view");
    let v = &views[0];
    assert!(
        v["whole"] == true
            && v["bounced"] == true
            && v["steady"] != true
            && v["reflections"] != true
            && v["cut"] != true,
        "static GI requires explicit WHOLE/bounced, no temporal jitter, reflections, or cut"
    );
    assert!(
        v["show"].as_u64().unwrap_or(0) == 0 && v["share"].as_f64().unwrap_or(1.) == 1.,
        "static GI requires full-size final view, no debug output"
    );
    assert!(
        v["before"].is_null() && v["bones"].as_array().is_none_or(Vec::is_empty),
        "static GI refuses camera history and animated bones"
    );
    assert!(
        scene["things"]
            .as_array()
            .expect("things")
            .iter()
            .all(|t| t["before"].is_null() && t["bones"].is_null()),
        "static GI refuses moving/skinned things"
    );
}
struct SceneReceipt {
    hash: Sha256,
    files: Vec<Value>,
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
impl SceneReceipt {
    fn new() -> Self {
        let mut hash = Sha256::new();
        hash.update(b"this-3d static GI v2 exact scene receipt\0");
        Self {
            hash,
            files: Vec::new(),
        }
    }
    fn add(&mut self, kind: &str, name: &str, bytes: &[u8]) {
        for part in [kind.as_bytes(), name.as_bytes(), bytes] {
            self.hash.update((part.len() as u64).to_le_bytes());
            self.hash.update(part);
        }
        self.files.push(json!({"kind":kind,"name":name,"size":bytes.len(),"sha256":hex(&Sha256::digest(bytes))}));
    }
    fn finish(self) -> ([u32; 8], Value) {
        let digest = self.hash.finalize();
        let words = std::array::from_fn(|i| {
            u32::from_le_bytes(digest[i * 4..i * 4 + 4].try_into().unwrap())
        });
        (
            words,
            json!({"sha256":hex(&digest),"wordsLE":words,"files":self.files,
            "definition":"SHA256(domain || per file length-prefixed kind, name, actual bytes), ordered scene, clusters, pictures"}),
        )
    }
}
const GI_HEADER: usize = 7_211_012;
const GI_LEDGER: usize = 7_211_028;
const GI_SLOT: usize = 8_259_604;
const GI_ID: usize = 10_356_756;
const GI_END: usize = 10_618_900;
const GI_TILES: usize = 65_536;
#[derive(Clone, Debug)]
struct GiTile {
    n: u32,
    m: u32,
    state: u32,
    seq: u32,
    step: u32,
    visible: bool,
    identity: [u32; 3],
    direct: [f32; 3],
    indirect: [f32; 3],
}
struct GiSnapshot {
    epoch: u32,
    frame: u32,
    tiles: Vec<GiTile>,
    tail: Vec<u8>,
    summary: Value,
    violations: usize,
}
fn parse_gi_snapshot(raw: &[u8], view: &[u8], scene: [u32; 8]) -> Result<GiSnapshot, &'static str> {
    if raw.len() != GI_END * 4 || view.len() < 96 * 4 {
        return Err("static GI readback length");
    }
    let word = |i: usize| u32::from_le_bytes(raw[i * 4..i * 4 + 4].try_into().unwrap());
    let vw = |i: usize| u32::from_le_bytes(view[i * 4..i * 4 + 4].try_into().unwrap());
    if [
        word(GI_HEADER),
        word(GI_HEADER + 1),
        word(GI_HEADER + 2),
        word(GI_HEADER + 3),
    ] != [0x444c4947, 2, 32, 65536]
    {
        return Err("static GI header magic/version/stride/capacity");
    }
    let epoch = word(GI_HEADER + 4);
    let frame = vw(95);
    if epoch == 0
        || epoch > frame
        || vw(40) & 1024 == 0
        || (5..8).any(|i| word(GI_HEADER + i) != 0)
        || (0..8).any(|i| word(GI_HEADER + 8 + i) != scene[i])
    {
        return Err("static GI stale header/view/scene");
    }
    let grid = [vw(92), vw(93)];
    let count = grid[0].checked_mul(grid[1]).ok_or("tile grid overflow")? as usize;
    if count == 0 || count > GI_TILES {
        return Err("invalid static GI tile grid");
    }
    let mut tiles = Vec::with_capacity(count);
    let mut violations = 0usize;
    let mut problems = Vec::new();
    let mut states = [0u32; 9];
    let mut admitted = 0u64;
    let mut committed = 0u64;
    let mut visible = 0u64;
    let mut complete_visible = 0u64;
    let mut fault_codes = std::collections::BTreeMap::<u32, u32>::new();
    let mut bad = |tile: usize, why: &str| {
        violations += 1;
        if problems.len() < 64 {
            problems.push(json!({"tile":tile,"reason":why}));
        }
    };
    for tile in 0..count {
        let l = GI_LEDGER + 16 * tile;
        let s = GI_SLOT + 32 * tile;
        let id = GI_ID + 4 * tile;
        let spot = 12 * tile;
        let (n, m, state) = (word(l + 3), word(l + 11), word(s + 3));
        let far = f32::from_bits(word(spot + 11));
        let on = far > 0.;
        if !far.is_finite() || far < 0. {
            bad(tile, "invalid primary surface distance");
        }
        let identity = std::array::from_fn(|i| word(id + i));
        let d = std::array::from_fn(|i| f32::from_bits(word(l + i)));
        let r = std::array::from_fn(|i| f32::from_bits(word(l + 8 + i)));
        if on {
            visible += 1;
            if n > 0 && n == m && state == 0 {
                complete_visible += 1;
            }
        }
        if (state as usize) < states.len() {
            states[state as usize] += 1;
        } else {
            bad(tile, "invalid slot state");
        }
        if word(l + 15) == 0 {
            if (0..16).any(|i| word(l + i) != 0)
                || (0..32).any(|i| word(s + i) != 0)
                || (0..4).any(|i| word(id + i) != 0)
            {
                bad(tile, "uninitialized ledger with data");
            }
        } else if word(l + 15) != 2 || word(l + 7) != epoch || n < m || n - m > 1 || n > 16_777_216
        {
            bad(tile, "ledger version/epoch or count invariant");
        }
        if !d.into_iter().chain(r).all(|x| x.is_finite() && x >= 0.) {
            bad(tile, "nonfinite or negative contribution");
        }
        if (n > 0 || state != 0) && (!on || identity != std::array::from_fn(|i| word(spot + 4 + i)))
        {
            bad(tile, "canonical static surface identity changed");
        }
        match state {
            0 => {
                if n != m || (0..32).any(|k| word(s + k) != 0) {
                    bad(tile, "idle slot with outstanding contribution");
                }
            }
            4..=6 => {
                if n != m || [word(s), word(s + 1), word(s + 2)] != [epoch, n, tile as u32] {
                    bad(tile, "primary token/count mismatch");
                }
            }
            1 | 2 | 7 => {
                if n != m.saturating_add(1)
                    || [word(s), word(s + 1), word(s + 2)] != [epoch, m, tile as u32]
                {
                    bad(tile, "secondary token/count mismatch");
                }
            }
            8 => {
                *fault_codes.entry(word(s + 31)).or_default() += 1;
                bad(tile, "explicit path refusal");
            }
            _ => bad(tile, "unexpected completed or unknown slot after frame"),
        }
        if state != 0 && state != 8 && identity != std::array::from_fn(|i| word(s + 4 + i)) {
            bad(tile, "pending slot geometry identity mismatch");
        }
        admitted += u64::from(n);
        committed += u64::from(m);
        tiles.push(GiTile {
            n,
            m,
            state,
            seq: word(s + 1),
            step: word(s + 14),
            visible: on,
            identity,
            direct: d,
            indirect: r,
        });
    }
    for tile in count..GI_TILES {
        if (0..16).any(|k| word(GI_LEDGER + 16 * tile + k) != 0)
            || (0..32).any(|k| word(GI_SLOT + 32 * tile + k) != 0)
            || (0..4).any(|k| word(GI_ID + 4 * tile + k) != 0)
        {
            bad(tile, "write to unused tile");
        }
    }
    let pending = states[1] + states[2] + states[4] + states[5] + states[6] + states[7];
    let summary = json!({"epoch":epoch,"frame":frame,"grid":grid,"tileSide":vw(94),"visibleTiles":visible,
        "completeVisibleTiles":complete_visible,"admitted":admitted,"committed":committed,"pending":pending,
        "states":states,"faultCodes":fault_codes,"violations":violations,"problems":problems,
        "tailSHA256":hex(&Sha256::digest(&raw[GI_HEADER*4..]))});
    Ok(GiSnapshot {
        epoch,
        frame,
        tiles,
        tail: raw[GI_HEADER * 4..].to_vec(),
        summary,
        violations,
    })
}
fn gi_snapshot(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    drawing: &Drawing,
    scene: [u32; 8],
) -> Result<GiSnapshot, &'static str> {
    let raw = read(device, queue, drawing.buffer("glow").expect("glow"));
    let view = read(device, queue, drawing.buffer("view").expect("view"));
    parse_gi_snapshot(&raw, &view, scene)
}
fn validate_gi_progress(a: &GiSnapshot, b: &GiSnapshot) -> Result<(), String> {
    if a.epoch != b.epoch || b.frame < a.frame || a.tiles.len() != b.tiles.len() {
        return Err("static GI source/frame changed".into());
    }
    for (i, (a, b)) in a.tiles.iter().zip(&b.tiles).enumerate() {
        if b.n < a.n
            || b.m < a.m
            || (a.n > 0 && a.identity != b.identity)
            || a.visible != b.visible
            || (a.state != 0 && b.state != 0 && a.seq == b.seq && b.step < a.step)
            || a.direct.into_iter().zip(b.direct).any(|(x, y)| y < x)
            || a.indirect.into_iter().zip(b.indirect).any(|(x, y)| y < x)
        {
            return Err(format!("static GI lost progress at tile {i}"));
        }
    }
    Ok(())
}
fn gi_ready(s: &GiSnapshot) -> bool {
    s.violations == 0
        && s.tiles.iter().any(|t| t.visible)
        && s.tiles
            .iter()
            .all(|t| t.state == 0 && t.n == t.m && (!t.visible || t.n > 0))
}
struct GiReport<'a> {
    to: &'a Path,
    k: usize,
    scene: &'a Value,
    adapter: &'a Value,
    options: StaticGi,
}
fn gi_report(
    GiReport {
        to,
        k,
        scene,
        adapter,
        options,
    }: &GiReport<'_>,
    warmup: u32,
    sampling: u32,
    drained: u32,
    status: &str,
    detail: &str,
    checkpoints: &[Value],
) {
    let shaders = {
        let mut hash = Sha256::new();
        for (name, source) in this_3d_clusters::gpu::MODULES {
            for part in [name.as_bytes(), source.as_bytes()] {
                hash.update((part.len() as u64).to_le_bytes());
                hash.update(part);
            }
        }
        hex(&hash.finalize())
    };
    fs::write(to.join(format!("{k}.gi-v2.json")),json!({"status":status,"detail":detail,
        "sceneReceipt":scene,"adapter":adapter,"frameSHA256":hex(&Sha256::digest(this_3d_clusters::gpu::FRAME.as_bytes())),
        "shaderModulesSHA256":shaders,
        "limits":{"warmup":options.warmup_limit,"sampling":options.sample_frames,"drain":options.drain_limit},
        "warmupFrames":warmup,"sampleFrames":sampling,"drainFrames":drained,
        "checkpoints":checkpoints}).to_string()).expect("GI diagnostic receipt");
}

/// Read-only, opt-in measurement of the actual native photographic path.
fn photograph_receipt(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    drawing: &Drawing,
    output: &Path,
    frame: usize,
    final_frame: bool,
    scene_sha: &str,
) -> Value {
    let save = |kind: &str, bytes: Vec<u8>, layout: Value| {
        let file = format!("{frame}.{kind}.bin");
        fs::write(output.join(&file), &bytes).expect("photometric witness bytes");
        json!({"file":file,"sha256":hex(&Sha256::digest(&bytes)),"bytes":bytes.len(),"layout":layout})
    };
    let mut parts = serde_json::Map::new();
    for (name, bytes) in [("view", 384), ("eye", 921632)] {
        let buffer = drawing.buffer(name).expect("native photometric buffer");
        assert_eq!(buffer.size(), bytes);
        parts.insert(
            name.into(),
            save(
                name,
                read(device, queue, buffer),
                json!({"format":"words-le","wordBytes":4}),
            ),
        );
    }
    // Preserve the actual shader render target and the temporally resolved
    // target separately. Neither is display RGBA; alpha has different meaning.
    // Read only the final phase's full surfaces, bounding archive traffic.
    if final_frame {
        for name in ["light", "steady"] {
            let texture = drawing.texture(name).expect("native HDR texture");
            assert_eq!(texture.format(), wgpu::TextureFormat::Rgba16Float);
            assert!(texture.width() <= 1920 && texture.height() <= 1080);
            let bytes = pixels(device, queue, texture);
            assert_eq!(
                bytes.len(),
                (u64::from(texture.width()) * u64::from(texture.height()) * 8) as usize
            );
            parts.insert(name.into(), save(name, bytes, json!({"format":"rgba16float-le","width":texture.width(),"height":texture.height()})));
        }
        let depth = drawing.depth().expect("native depth texture");
        assert_eq!(depth.format(), wgpu::TextureFormat::Depth32Float);
        assert!(depth.width() <= 1920 && depth.height() <= 1080);
        let bytes = pixels(device, queue, depth);
        assert_eq!(
            bytes.len(),
            (u64::from(depth.width()) * u64::from(depth.height()) * 4) as usize
        );
        parts.insert(
            "depth".into(),
            save(
                "depth",
                bytes,
                json!({"format":"depth32float-le","width":depth.width(),"height":depth.height()}),
            ),
        );
    }
    json!({"kind":"native-photograph-readback-v1","frame":frame,"sceneSHA256":scene_sha,"parts":parts})
}

/// Opt-in raw visibility at the existing eighth frame, independently of photo tone.
fn visibility_receipt(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    drawing: &Drawing,
    output: &Path,
    scene_sha: &str,
) -> Value {
    let save = |kind: &str, bytes: Vec<u8>, layout: Value| {
        let file = format!("7.{kind}.bin");
        fs::write(output.join(&file), &bytes).expect("visibility witness bytes");
        json!({"file":file,"sha256":hex(&Sha256::digest(&bytes)),"bytes":bytes.len(),"layout":layout})
    };
    let view = drawing.buffer("view").expect("visibility view");
    assert_eq!(view.size(), 384);
    let view = save(
        "view",
        read(device, queue, view),
        json!({"format":"words-le","wordBytes":4}),
    );
    let depth = drawing.depth().expect("visibility depth texture");
    assert_eq!(depth.format(), wgpu::TextureFormat::Depth32Float);
    assert!(depth.width() <= 1920 && depth.height() <= 1080);
    let raw = pixels(device, queue, depth);
    assert_eq!(
        raw.len(),
        (u64::from(depth.width()) * u64::from(depth.height()) * 4) as usize
    );
    let depth = save(
        "depth",
        raw,
        json!({"format":"depth32float-le","width":depth.width(),"height":depth.height()}),
    );
    let already = |file: &str| {
        let bytes = fs::read(output.join(file)).expect("existing frame capture");
        json!({"file":file,"sha256":hex(&Sha256::digest(&bytes)),"bytes":bytes.len()})
    };
    json!({"kind":"native-visibility-phase7-v1","frame":7,"sceneSHA256":scene_sha,
        "parts":{"view":view,"depth":depth,"seen":already("7.seen"),"drawn":already("7.drawn")}})
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    assert!(
        args.len() >= 2,
        "frames scene.json folder [--static-gi-v2 --gi-warmup-limit=N --gi-sample-frames=N --gi-drain-limit=N]"
    );
    let (from, to) = (Path::new(&args[0]), Path::new(&args[1]));
    let static_gi = static_gi_options(&args[2..]);
    let photograph_witness = match std::env::var("THIS_3D_PHOTOMETRY_WITNESS") {
        Ok(value) => {
            assert_eq!(value, "1", "photometry witness expects 1");
            assert!(
                static_gi.is_none(),
                "photometry witness is ordinary RGB only"
            );
            true
        }
        Err(std::env::VarError::NotPresent) => false,
        Err(error) => panic!("photometry witness: {error}"),
    };
    let visibility_witness = match std::env::var("THIS_3D_VISIBILITY_WITNESS") {
        Ok(value) => {
            assert_eq!(value, "1", "visibility witness expects 1");
            assert!(
                static_gi.is_none() && !photograph_witness,
                "ordinary phase7 visibility witness only"
            );
            true
        }
        Err(std::env::VarError::NotPresent) => false,
        Err(error) => panic!("visibility witness: {error}"),
    };
    if (photograph_witness || visibility_witness) && to.exists() {
        assert!(
            fs::read_dir(to).expect("output folder").next().is_none(),
            "readback witness requires fresh output"
        );
    }
    if static_gi.is_some() && to.exists() {
        assert!(
            fs::read_dir(to).expect("output folder").next().is_none(),
            "static GI requires a fresh output folder; stale captures could mislead"
        );
    }
    let scene_bytes = fs::read(from).expect("a scene");
    let scene: Value = serde_json::from_slice(&scene_bytes).expect("JSON");
    let photograph_sha = photograph_witness.then(|| hex(&Sha256::digest(&scene_bytes)));
    let visibility_sha = visibility_witness.then(|| hex(&Sha256::digest(&scene_bytes)));
    if visibility_witness {
        assert!(
            (8..=64).contains(&scene["views"].as_array().expect("views").len()),
            "bounded phase7 visibility witness"
        );
    }
    if photograph_witness {
        assert!(
            scene["views"].as_array().expect("views").len() <= 64,
            "bounded photometry witness"
        );
    }
    let mut scene_builder = static_gi.map(|_| {
        require_static_scene(&scene);
        let mut receipt = SceneReceipt::new();
        receipt.add("scene", "scene.json", &scene_bytes);
        receipt
    });
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("a graphics processor");
    let info = adapter.get_info();
    let name = format!("{} ({:?})", info.name, info.backend);
    let adapter_receipt = json!({"name":info.name,"backend":format!("{:?}",info.backend),"deviceType":format!("{:?}",info.device_type),
        "vendor":info.vendor,"device":info.device,"driver":info.driver,"driverInfo":info.driver_info});
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: adapter.limits(),
        required_features: adapter.features() & wgpu::Features::TEXTURE_COMPRESSION_BC,
        ..Default::default()
    }))
    .expect("a device");
    let folder = from.parent().unwrap_or(Path::new("."));
    let surfaces: Vec<Vec<u32>> = scene["files"]
        .as_array()
        .expect("files")
        .iter()
        .map(|file| {
            let file = file.as_str().expect("a name");
            let bytes = fs::read(folder.join(file)).expect("a file of clusters");
            if let Some(receipt) = &mut scene_builder {
                assert_eq!(bytes.len() % 4, 0, "static GI CLUS is not whole words");
                receipt.add("clusters", file, &bytes);
            }
            bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b))
                .collect()
        })
        .collect();
    let list: Vec<&[u32]> = surfaces.iter().map(Vec::as_slice).collect();
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let none = Rooms::default();
    let room = |name: &str, none: u32| (scene["rooms"][name].as_u64()).map_or(none, |x| x as u32);
    // Every room a scene may size to what it holds, so that whoever draws on little memory is not held to the defaults of the rest.
    let rooms = Rooms {
        nodes: room("nodes", none.nodes),
        clusters: room("clusters", none.clusters),
        visible: room("visible", none.visible),
        triangles: room("triangles", none.triangles),
        pages: room("pages", none.pages),
        moving: room("moving", none.moving),
        casts: room("casts", none.casts),
        lamps: room("lamps", none.lamps),
        borne: room("borne", none.borne),
        near: room("near", none.near),
        leaves: room("leaves", none.leaves),
    };
    let mut drawing = Drawing::new(&device, &queue, &list, format, rooms).expect("surfaces");
    let size = |name: &str| scene[name].as_u64().expect("a size") as u32;
    let (width, height) = (size("width"), size("height"));
    let things: Vec<Thing> = scene["things"]
        .as_array()
        .expect("things")
        .iter()
        .map(|thing| Thing {
            surface: thing["surface"].as_u64().expect("a surface") as u32,
            rows: numbers(&thing["rows"]),
            before: thing.get("before").map(numbers),
            scale: thing["scale"].as_f64().unwrap_or(1.) as f32,
            matter: thing["matter"].as_u64().unwrap_or(0) as u32,
            bones: thing["bones"].as_u64().map(|k| k as u32),
        })
        .collect();
    let matters_of = |told: &Value| -> Vec<(Matter, Option<Stone>)> {
        told.as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|own| {
                let one = |name: &str, none: f32| own[name].as_f64().map_or(none, |x| x as f32);
                let none = Matter::default();
                let matter = Matter {
                    base_color: own.get("baseColor").map_or(none.base_color, numbers),
                    roughness: one("roughness", none.roughness),
                    metallic: one("metallic", none.metallic),
                    ior: one("ior", none.ior),
                    emissive: own.get("emissive").map_or(none.emissive, numbers),
                    picture: own["picture"].as_u64().map(|k| k as u32),
                };
                (matter, stone(&own["stone"]).expect("valid stone settings"))
            })
            .collect()
    };
    let matters = matters_of(&scene["matters"]);
    // A file of pictures, or several.
    let names = match &scene["pictures"] {
        Value::Array(names) => names.iter().filter_map(Value::as_str).collect(),
        own => own.as_str().into_iter().collect::<Vec<_>>(),
    };
    if !names.is_empty() {
        let open = |name: &&str| -> Box<dyn Pages> {
            if let Some(receipt) = &mut scene_builder {
                // V2 holds exactly the bytes that were hashed, not a mutable on-disk album.
                let bytes = fs::read(folder.join(name)).expect("static GI pictures");
                receipt.add("pictures", name, &bytes);
                Box::new(Album::new(Cursor::new(bytes)).expect("a file of pictures"))
            } else {
                Box::new(Album::open(folder.join(name)).expect("a file of pictures"))
            }
        };
        drawing.dress(&device, &queue, Row::new(names.iter().map(open).collect()));
    }
    let receipt = scene_builder.map(SceneReceipt::finish);
    if !matters.is_empty() {
        drawing.make_with_stone(&device, &queue, &matters);
    }
    let lamps: Vec<Lamp> = scene["lamps"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|own| {
            let one = |name: &str, none: f32| own[name].as_f64().map_or(none, |x| x as f32);
            let none = Lamp::default();
            Lamp {
                position: numbers(&own["position"]),
                color: own.get("color").map_or(none.color, numbers),
                intensity: one("intensity", none.intensity),
                distance: one("distance", none.distance),
                decay: one("decay", none.decay),
                cone: own.get("direction").map(|direction| Cone {
                    direction: numbers(direction),
                    angle: one("angle", 45.),
                    penumbra: one("penumbra", 0.),
                }),
                radius: one("radius", none.radius),
                casts_shadow: own["castsShadow"].as_bool().unwrap_or(none.casts_shadow),
            }
        })
        .collect();
    drawing.shine(&queue, &lamps);
    let screen = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("screen"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    let target = screen.create_view(&wgpu::TextureViewDescriptor::default());
    let mut told = Vec::new();
    fs::create_dir_all(to).expect("a folder");
    for (k, view) in scene["views"].as_array().expect("views").iter().enumerate() {
        let share = view.get("share").and_then(Value::as_f64).unwrap_or(1.);
        drawing.resize(&device, width, height, share);
        // What surfaces are made of may be otherwise from a view on.
        if view.get("matters").is_some() {
            drawing.make_with_stone(&device, &queue, &matters_of(&view["matters"]));
        }
        // Those that bend are held otherwise in each view.
        let bones: Vec<[f32; 12]> = (view["bones"].as_array())
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(numbers)
            .collect();
        drawing.stand_so(&device, &queue, &things, &bones);
        let clip = numbers(&view["clip"]);
        let own = View {
            clip,
            before: None,
            eye: numbers(&view["eye"]),
            focal: view["focal"].as_f64().expect("a focal") as f32,
            near: view["near"].as_f64().expect("a near") as f32,
            fast: view.get("fast").and_then(Value::as_bool).unwrap_or(true),
            fine: view.get("fine").and_then(Value::as_bool).unwrap_or(true),
            shadow: view.get("shadow").and_then(Value::as_bool).unwrap_or(true),
            steady: view.get("steady").and_then(Value::as_bool).unwrap_or(false),
            bounced: view
                .get("bounced")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            reflections: view
                .get("reflections")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            whole: view.get("whole").and_then(Value::as_bool).unwrap_or(false),
            cut: view.get("cut").and_then(Value::as_bool).unwrap_or(false),
            show: view.get("show").and_then(Value::as_u64).unwrap_or(0) as u32,
            sun: numbers(&scene["light"]["sun"]),
            sunlight: numbers(&scene["light"]["sunlight"]),
            above: numbers(&scene["light"]["above"]),
            below: numbers(&scene["light"]["below"]),
            behind: numbers(&scene["light"]["behind"]),
            environment: environment(
                view.get("environment")
                    .unwrap_or(&scene["light"]["environment"]),
            ),
        };
        let draw = |drawing: &mut Drawing, whole: bool| {
            let own = View { whole, ..own };
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            drawing.draw(&device, &queue, &mut encoder, &own, &target, |_| None);
            queue.submit([encoder.finish()]);
            drawing.tell(&device, &queue)
        };
        // Until each page of a picture hangs that it looks at: every pixel is asked, and what it says takes some frames to come back. What comes
        // after that is of no use here. How many frames that took is told: whoever draws the same after this has to draw as many, for what chance
        // has in a frame goes by its number.
        let mut frames = 0;
        let mut gi_told = None;
        let counted = if let Some(options) = static_gi {
            let (words, scene_receipt) = receipt.as_ref().expect("static scene receipt");
            let report = GiReport {
                to,
                k,
                scene: scene_receipt,
                adapter: &adapter_receipt,
                options,
            };
            let mut checkpoints = Vec::new();
            let mut calm = 0u32;
            let mut enabled = false;
            for _ in 0..options.warmup_limit {
                frames += 1;
                let now = draw(&mut drawing, true);
                calm = if now.short.is_empty() && now.pictures[1..] == [0, 0] && now.waiting == 0 {
                    calm + 1
                } else {
                    0
                };
                if frames >= 40 && calm >= 4 {
                    match drawing.enable_static_gi_v2(&device, &queue, &own, *words) {
                        Ok(()) => {
                            enabled = true;
                            break;
                        }
                        Err("static GI warmup incomplete") => {}
                        Err(e) => {
                            gi_report(&report, frames, 0, 0, "refused", e, &checkpoints);
                            panic!("{e}");
                        }
                    }
                }
                if frames % 32 == 0 {
                    checkpoints.push(json!({"phase":"warmup","frame":frames,"near":now.near,
                        "pictures":now.pictures,"shadowWaiting":now.waiting,"short":now.short}));
                }
            }
            if !enabled {
                gi_report(
                    &report,
                    frames,
                    0,
                    0,
                    "incomplete",
                    "warmup limit before sealed scene",
                    &checkpoints,
                );
                panic!("static GI warmup incomplete; see diagnostic");
            }
            let mut sampling = 0u32;
            let mut last = None;
            for _ in 0..options.sample_frames {
                last = Some(draw(&mut drawing, true));
                sampling += 1;
            }
            let mut counted = last.expect("at least two sample frames");
            let mut drained = 0u32;
            let mut current = match gi_snapshot(&device, &queue, &drawing, *words) {
                Ok(s) => s,
                Err(e) => {
                    gi_report(
                        &report,
                        frames,
                        sampling,
                        drained,
                        "refused",
                        e,
                        &checkpoints,
                    );
                    panic!("{e}");
                }
            };
            fs::write(
                to.join(format!("{k}.gi-v2-before-drain.bin")),
                &current.tail,
            )
            .expect("before-drain ledger");
            checkpoints.push(json!({"phase":"before-drain","ledger":current.summary}));
            let target: Vec<u32> = current
                .tiles
                .iter()
                .map(|t| t.n + u32::from(matches!(t.state, 4..=6)))
                .collect();
            // Always retain the final available raw state on failure, not a misleading photo.
            let failed = |detail: &str, s: &GiSnapshot, checkpoints: &[Value], drained: u32| -> ! {
                fs::write(to.join(format!("{k}.gi-v2-ledger.bin")), &s.tail).expect("final ledger");
                gi_report(
                    &report,
                    frames,
                    sampling,
                    drained,
                    "incomplete",
                    detail,
                    checkpoints,
                );
                panic!("static GI incomplete: {detail}");
            };
            if current.violations != 0 {
                failed(
                    "before-drain ledger violates token/count/source invariants",
                    &current,
                    &checkpoints,
                    drained,
                );
            }
            if let Err(e) = drawing.drain_static_gi_v2() {
                failed(e, &current, &checkpoints, drained);
            }
            while !(gi_ready(&current)
                && counted.short.is_empty()
                && counted.pictures[1..] == [0, 0]
                && counted.waiting == 0)
                && drained < options.drain_limit
            {
                for _ in 0..8.min(options.drain_limit - drained) {
                    counted = draw(&mut drawing, true);
                    drained += 1;
                }
                let next = match gi_snapshot(&device, &queue, &drawing, *words) {
                    Ok(s) => s,
                    Err(e) => failed(e, &current, &checkpoints, drained),
                };
                checkpoints.push(json!({"phase":"drain","drainFrames":drained,"ledger":next.summary,
                    "shadowWaiting":counted.waiting,"pictures":counted.pictures,"short":counted.short}));
                if let Err(e) = validate_gi_progress(&current, &next) {
                    failed(&e, &next, &checkpoints, drained);
                }
                if next.violations != 0
                    || next
                        .tiles
                        .iter()
                        .zip(&target)
                        .any(|(t, &n)| t.n > n || t.m > n)
                {
                    failed(
                        "drain ledger violates token/count bounds",
                        &next,
                        &checkpoints,
                        drained,
                    );
                }
                current = next;
            }
            if !gi_ready(&current)
                || !counted.short.is_empty()
                || counted.pictures[1..] != [0, 0]
                || counted.waiting != 0
                || current
                    .tiles
                    .iter()
                    .zip(&target)
                    .any(|(t, &n)| t.n != n || t.m != n)
            {
                failed(
                    "drain limit, unadmitted tile, missing resource, or lost sample",
                    &current,
                    &checkpoints,
                    drained,
                );
            }
            fs::write(to.join(format!("{k}.gi-v2-ledger.bin")), &current.tail)
                .expect("complete ledger");
            checkpoints.push(json!({"phase":"complete","ledger":current.summary,
                "pictures":counted.pictures,"shadowWaiting":counted.waiting,"short":counted.short}));
            gi_report(
                &report,
                frames,
                sampling,
                drained,
                "complete",
                "all admitted static paths completed and resources ready",
                &checkpoints,
            );
            gi_told = Some(
                json!({"receipt":format!("{k}.gi-v2.json"),"sceneSHA256":scene_receipt["sha256"],
                "warmupFrames":frames,"sampleFrames":sampling,"drainFrames":drained,"ledger":current.summary}),
            );
            counted
        } else {
            if view["calm"] == true {
                let asks = drawing
                    .passes()
                    .iter()
                    .position(|&own| own == "pictures, ask");
                drawing.only(1 + asks.expect("a pass that asks"));
                let mut calm = 0;
                while calm < 4 {
                    frames += 1;
                    calm = if draw(&mut drawing, true).pictures[1..] == [0, 0] {
                        calm + 1
                    } else {
                        0
                    };
                }
                drawing.only(usize::MAX);
            }
            draw(&mut drawing, own.whole)
        };
        fs::write(
            to.join(format!("{k}.rgba")),
            pixels(&device, &queue, &screen),
        )
        .expect("a place to write");
        let seen = pixels(&device, &queue, drawing.seen().expect("a screen"));
        // Who is seen: the thing, the cluster and the triangle, whatever the order in which they were chosen.
        let drawn = read(&device, &queue, drawing.buffer("drawn").expect("a list"));
        let word = |at: usize| {
            u32::from_le_bytes([drawn[at], drawn[at + 1], drawn[at + 2], drawn[at + 3]])
        };
        let named: Vec<u8> = seen
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|b| {
                let who = u32::from_le_bytes(*b);
                let name = if who == u32::MAX {
                    [u32::MAX; 3]
                } else {
                    let at = (who >> 7) as usize * 64;
                    [word(at + 24), word(at + 28), who & 127]
                };
                name.into_iter().flat_map(u32::to_le_bytes)
            })
            .collect();
        fs::write(to.join(format!("{k}.seen")), named).expect("a place to write");
        let chosen = drawing.chosen(&device, &queue, &counted);
        let chosen: Vec<u8> = chosen
            .iter()
            .flatten()
            .flat_map(|x| x.to_le_bytes())
            .collect();
        fs::write(to.join(format!("{k}.drawn")), chosen).expect("a place to write");
        let mut told_view = json!({"nodes": counted.nodes, "clusters": counted.clusters, "late": counted.late,
            "visible": counted.visible, "triangles": counted.triangles, "shadow": counted.shadow, "waiting": counted.waiting, "coarser": counted.shadow_coarser, "pictures": counted.pictures, "frames": frames, "near": counted.near, "short": counted.short});
        if let Some(sha) = &photograph_sha {
            let final_frame = k + 1 == scene["views"].as_array().expect("views").len();
            if final_frame || matches!(k, 15 | 31) {
                assert!(
                    own.whole && own.show == 0 && own.environment.tone.is_photographic(),
                    "photometry needs whole ordinary photographic frames"
                );
                told_view["photometry"] =
                    photograph_receipt(&device, &queue, &drawing, to, k, final_frame, sha);
            }
        }
        if k == 7
            && let Some(sha) = &visibility_sha
        {
            assert!(
                own.whole && own.show == 0,
                "visibility witness needs whole ordinary frames"
            );
            told_view["visibility"] = visibility_receipt(&device, &queue, &drawing, to, sha);
        }
        if let Some(gi) = gi_told {
            told_view["staticGiV2"] = gi;
        }
        told.push(told_view);
    }
    let mut told = json!({"name": name, "views": told});
    if static_gi.is_some() {
        told["adapter"] = adapter_receipt;
    }
    fs::write(to.join("told.json"), told.to_string()).expect("a place to write");
}

#[test]
fn stone_defaults_apply_only_to_missing_properties() {
    assert_eq!(stone(&Value::Null), Ok(None));
    assert_eq!(
        stone(&json!({"size": 0.3})),
        Stone::new(0.3, 0.5, false).map(Some)
    );
    assert_eq!(
        stone(&json!({"size": 2, "relief": 0, "world": true})),
        Stone::new(2., 0., true).map(Some)
    );
    for bad in [
        json!({}),
        json!({"size": 0}),
        json!({"size": "2"}),
        json!({"size": 2, "relief": null}),
        json!({"size": 2, "world": 1}),
    ] {
        assert!(stone(&bad).is_err());
    }
}

#[test]
fn static_gi_options_are_explicit_and_receipts_cover_actual_bytes() {
    assert!(static_gi_options(&[]).is_none());
    assert!(
        std::panic::catch_unwind(|| static_gi_options(&["--gi-sample-frames=8".into()])).is_err()
    );
    let o = static_gi_options(&["--static-gi-v2".into(), "--gi-sample-frames=8".into()]).unwrap();
    assert_eq!(o.sample_frames, 8);
    let digest = |data: &[u8]| {
        let mut r = SceneReceipt::new();
        r.add("scene", "scene.json", b"{}");
        r.add("clusters", "x.clus", data);
        r.finish().0
    };
    assert_ne!(digest(b"abc"), digest(b"abd"));
    assert_eq!(digest(b"abc"), digest(b"abc"));
}
#[test]
fn static_gi_snapshot_rejects_bad_token_and_incomplete() {
    // Synthetic parser control only, not a GPU fixture.
    let mut raw = vec![0u8; GI_END * 4];
    let mut view = vec![0u8; 96 * 4];
    let set =
        |a: &mut [u8], i: usize, v: u32| a[i * 4..i * 4 + 4].copy_from_slice(&v.to_le_bytes());
    for (i, v) in [0x444c4947, 2, 32, 65536, 5, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]
        .into_iter()
        .enumerate()
    {
        set(&mut raw, GI_HEADER + i, v);
    }
    for (i, v) in [(40, 1024), (92, 1), (93, 1), (94, 1), (95, 7)] {
        set(&mut view, i, v);
    }
    set(&mut raw, 11, 1f32.to_bits());
    set(&mut raw, GI_LEDGER + 3, 1);
    set(&mut raw, GI_LEDGER + 7, 5);
    set(&mut raw, GI_LEDGER + 11, 1);
    set(&mut raw, GI_LEDGER + 15, 2);
    let scene = [1, 2, 3, 4, 5, 6, 7, 8];
    let good = parse_gi_snapshot(&raw, &view, scene).unwrap();
    assert!(gi_ready(&good));
    set(&mut raw, GI_LEDGER + 11, 0);
    set(&mut raw, GI_SLOT, 5);
    set(&mut raw, GI_SLOT + 3, 1);
    let pending = parse_gi_snapshot(&raw, &view, scene).unwrap();
    assert_eq!(pending.violations, 0);
    assert!(!gi_ready(&pending));
    set(&mut raw, GI_SLOT + 1, 9);
    assert!(parse_gi_snapshot(&raw, &view, scene).unwrap().violations > 0);
    set(&mut raw, GI_HEADER + 1, 1);
    assert!(parse_gi_snapshot(&raw, &view, scene).is_err());
}
