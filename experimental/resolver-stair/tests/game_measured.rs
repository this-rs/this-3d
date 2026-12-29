use serde_json::Value;
use std::collections::BTreeSet;

pub const MAX_ASSEMBLIES: usize = 8;
const MAX_PARTS: usize = 4096;
const MAX_TRIANGLES: usize = 250_000;
pub struct Cell {
    pub id: String,
    pub lo: [i32; 3],
    pub hi: [i32; 3],
}
pub struct Surface {
    pub id: String,
    pub vertices: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
}
pub struct Assembly {
    pub node: String,
    pub origin: [f32; 3],
    pub cells: Vec<Cell>,
    pub surfaces: Vec<Surface>,
}
fn reject<T>(msg: &str) -> Result<T, String> {
    Err(format!("decor.measured : {msg}"))
}
fn id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 40
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
fn label(v: &Value) -> Result<String, String> {
    v.as_str()
        .filter(|s| !s.is_empty() && s.len() <= 256)
        .map(str::to_owned)
        .ok_or("invalid measured source ID".into())
}
fn mm(v: &Value) -> Result<[i32; 3], String> {
    let out: [i32; 3] =
        serde_json::from_value(v.clone()).map_err(|_| "three integer mm dimensions required")?;
    if out.iter().any(|x| x.unsigned_abs() > 1_000_000) {
        return reject("mm bounds");
    }
    Ok(out)
}
pub fn read(doc: &Value) -> Result<Vec<Assembly>, String> {
    let Some(table) = doc.pointer("/decor/measured") else {
        return Ok(vec![]);
    };
    let entries = table
        .as_object()
        .ok_or("decor.measured : object expected")?;
    if entries.len() > MAX_ASSEMBLIES {
        return reject("assembly count");
    }
    let mut out = vec![];
    let mut total = 0usize;
    let mut parts = 0usize;
    for (node, e) in entries {
        if !id(node)
            || e.as_object().is_none_or(|o| {
                o.len() != 2 || o.keys().any(|k| k != "origin_mm" && k != "receipt")
            })
        {
            return reject("invalid assembly identity or fields");
        }
        let origin = mm(&e["origin_mm"])?;
        let r = &e["receipt"];
        let rev = r["sha256"]
            .as_str()
            .filter(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|x| x.is_ascii_digit() || (b'a'..=b'f').contains(&x))
            })
            .ok_or("native GLB revision required")?;
        if r["edition"] != "measured-assembly/1"
            || r["provenance"] != "this-3d-places/native-labeled-glb"
            || r["upper_access"] != "unqualified-game"
        {
            return reject("unsupported native receipt edition or claim");
        }
        let o = &doc["objects"][node];
        if o["kind"] != "glb" || o["rev"] != rev || o["bytes"] != r["native_glb_bytes"] {
            return reject("receipt revision differs from visible object");
        }
        let ns = doc["scene"]["nodes"].as_array().ok_or("no scene nodes")?;
        let mut matches = ns.iter().filter(|n| n["id"] == node.as_str());
        let Some(n) = matches.next() else {
            return reject("missing visual node");
        };
        if matches.next().is_some()
            || n["object"] != node.as_str()
            || n.get("parent").is_some()
            || n.get("rotation").is_some()
            || n.get("quaternion").is_some()
            || n.get("scale").is_some()
            || n.get("mesh").is_some()
            || n.get("primitive").is_some()
            || n["visible"] == false
        {
            return reject("visual node is not a fixed untranslated-native asset");
        }
        let pos = n["position"]
            .as_array()
            .filter(|a| a.len() == 3)
            .ok_or("missing measured node position")?;
        if (0..3).any(|i| {
            pos[i]
                .as_f64()
                .is_none_or(|x| x != (origin[i] as f64 / 1000.))
        }) {
            return reject("visual origin differs from measured millimetres");
        }
        let entities = doc["entities"].as_array().ok_or("entities expected")?;
        let mut ent = entities.iter().filter(|n| n["node"] == node.as_str());
        let Some(role) = ent.next() else {
            return reject("missing measured decor role");
        };
        if ent.next().is_some()
            || role["role"] != "decor"
            || role
                .as_object()
                .is_none_or(|o| o.len() != 2 || o.keys().any(|k| k != "node" && k != "role"))
            || doc["player"]["node"] == node.as_str()
            || ns.iter().any(|n| n["parent"] == node.as_str())
        {
            return reject("measured assembly cannot be animated or used as an actor");
        }
        let mut seen = BTreeSet::new();
        let mut mesh_nodes = BTreeSet::new();
        let mut cells = vec![];
        let mut surfaces = vec![];
        for (is_surface, list) in [(false, &r["solids"]), (true, &r["surfaces"])] {
            let list = list.as_array().ok_or("missing physical parts")?;
            parts = parts.checked_add(list.len()).ok_or("part overflow")?;
            if parts > MAX_PARTS {
                return reject("part count");
            }
            for p in list {
                let name = label(&p["id"])?;
                if !seen.insert(name.clone())
                    || !mesh_nodes.insert(p["node"].as_u64().ok_or("mesh node index")?)
                {
                    return reject("duplicate physical or visual part");
                }
                if is_surface {
                    let v = p["vertices"].as_array().ok_or("vertices expected")?;
                    let t = p["triangles"].as_array().ok_or("triangles expected")?;
                    if v.len() > 250_000 || t.is_empty() {
                        return reject("surface count");
                    }
                    total = total.checked_add(t.len()).ok_or("surface count overflow")?;
                    if total > MAX_TRIANGLES {
                        return reject("triangle budget");
                    }
                    let vertices: Vec<[f32; 3]> = serde_json::from_value(p["vertices"].clone())
                        .map_err(|_| "invalid surface vertices")?;
                    let triangles: Vec<[u32; 3]> = serde_json::from_value(p["triangles"].clone())
                        .map_err(|_| "invalid surface triangles")?;
                    if vertices
                        .iter()
                        .flatten()
                        .any(|f| !f.is_finite() || f.abs() > 1000.)
                        || triangles.iter().any(|t| {
                            t.iter().any(|i| *i as usize >= vertices.len())
                                || t[0] == t[1]
                                || t[1] == t[2]
                                || t[0] == t[2]
                        })
                    {
                        return reject("invalid fixed triangle surface");
                    }
                    surfaces.push(Surface {
                        id: name,
                        vertices,
                        triangles,
                    });
                } else {
                    let lo = mm(&p["min_mm"])?;
                    let hi = mm(&p["max_mm"])?;
                    if (0..3).any(|i| hi[i] <= lo[i] || hi[i] - lo[i] > 128_000) {
                        return reject("nonpositive or oversized measured cell");
                    }
                    cells.push(Cell { id: name, lo, hi });
                }
            }
        }
        if cells.is_empty() || surfaces.is_empty() {
            return reject("incomplete measured source assembly");
        }
        out.push(Assembly {
            node: node.clone(),
            origin: origin.map(|x| x as f32 * 0.001),
            cells,
            surfaces,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn unchanged_document_and_no_duplicate_physical_identity() {
        assert!(read(&json!({})).unwrap().is_empty());
        // This is a structure mutation test, not the native geometry proof.
        let rev = "a".repeat(64);
        let mut d = json!({"scene":{"nodes":[{"id":"stair","object":"stair","position":[1.25,0.,0.]}]},
            "entities":[{"node":"stair","role":"decor"}],
            "objects":{"stair":{"kind":"glb","rev":rev,"bytes":700}},
            "decor":{"measured":{"stair":{"origin_mm":[1250,0,0],"receipt":{
              "edition":"measured-assembly/1","sha256":rev,"native_glb_bytes":700,
              "provenance":"this-3d-places/native-labeled-glb","upper_access":"unqualified-game",
              "solids":[{"id":"source/slab","node":0,"min_mm":[0,-100,0],"max_mm":[1000,0,1000]}],
              "surfaces":[{"id":"source/rail","node":1,"vertices":[[0.,0.,0.],[1.,0.,0.],[0.,1.,0.]],"triangles":[[0,1,2]]}]
        }}}}});
        assert_eq!(read(&d).unwrap()[0].origin, [1.25, 0., 0.]);
        let original = d.clone();
        let mut dup = d
            .pointer("/decor/measured/stair/receipt/solids/0")
            .unwrap()
            .clone();
        dup["node"] = json!(2);
        d.pointer_mut("/decor/measured/stair/receipt/solids")
            .unwrap()
            .as_array_mut()
            .unwrap()
            .push(dup);
        assert!(read(&d).is_err());
        let mut d = original.clone();
        d["scene"]["nodes"][0]["position"][0] = json!(1.251);
        assert!(read(&d).is_err());
        let mut d = original.clone();
        d["scene"]["nodes"][0]["scale"] = json!(1.01);
        assert!(read(&d).is_err());
        let mut d = original.clone();
        d["entities"][0]["role"] = json!("solid");
        assert!(read(&d).is_err());
        let mut d = original;
        d["decor"]["measured"]["stair"]["receipt"]["surfaces"][0]["triangles"][0][1] = json!(7);
        assert!(read(&d).is_err());
    }
}

mod real_receipt {
    use super::*;
    use resolver_stair_witness::{Layout, Rect, Request, Style, decorate, transport};
    use serde_json::json;
    use std::collections::BTreeMap;

    fn request() -> Request {
        Request {
            room: Rect {
                x: [0, 5200],
                z: [0, 5200],
            },
            rise: 2800,
            slab: 200,
            upper_headroom: 2700,
            style: Style::Wood,
            options: vec![
                Layout {
                    turn: 0,
                    rotation: 0,
                    origin: [0, 0],
                    width: 1200,
                    landing: 1200,
                    run1: 5000,
                    run2: 0,
                },
                Layout {
                    turn: 1,
                    rotation: 0,
                    origin: [0, 0],
                    width: 1200,
                    landing: 1200,
                    run1: 2400,
                    run2: 2400,
                },
            ],
            blocked: vec![],
            seed: 17,
        }
    }
    const ORIGIN: [i32; 3] = [1250, 10000, -2500];
    fn metres(a: [i32; 3]) -> [f64; 3] {
        a.map(|x| f64::from(x) * 0.001)
    }
    fn doc(asset: &transport::Asset) -> Value {
        // Actual native content digest, geometry, byte length; not the
        // synthetic structure unit test from the Game validator above.
        let r = &asset.receipt;
        json!({"format":"this-game/1","scene":{"nodes":[{"id":"stair","object":"stair","position":metres(ORIGIN)}]},
            "entities":[{"node":"stair","role":"decor"}],
            "objects":{"stair":{"kind":"glb","rev":r["sha256"],"bytes":asset.glb.len()}},
            "decor":{"measured":{"stair":{"origin_mm":ORIGIN,"receipt":r}}}})
    }

    /// The two actual admission layers: structural Game doc (native GLB
    /// immutable node, origin, role, identities, bounds) then serialize/reload
    /// native source verification against actual GLB bytes.
    fn admit(d: &Value, glb: &[u8]) -> Result<Vec<Assembly>, String> {
        let a = read(d)?;
        for assembly in &a {
            let r = &d["decor"]["measured"][&assembly.node]["receipt"];
            transport::verify_receipt(glb, r)?;
        }
        Ok(a)
    }

    type P = [f64; 3];
    struct Bank {
        vertices: Vec<f64>,
        triangles: Vec<usize>,
    }
    struct WorldParts {
        nodes: Vec<Value>,
        bodies: Vec<Value>,
        surfaces: Vec<Value>,
        banks: BTreeMap<String, Bank>,
    }
    /// Actual instance collision data from the admitted Game document, not a
    /// fresh call to decorate() and not the original geometry arrays from the
    /// solver. Exact decoded guard triangles survive world surface grouping.
    fn assemble(a: &Assembly, guarded: bool) -> WorldParts {
        let origin = a.origin.map(f64::from);
        let mut w = WorldParts {
            nodes: vec![],
            bodies: vec![],
            surfaces: vec![],
            banks: BTreeMap::new(),
        };
        for (i, c) in a.cells.iter().enumerate() {
            let id = format!("cell-{i:04}");
            let center = std::array::from_fn::<_, 3, _>(|k| {
                origin[k] + (f64::from(c.lo[k]) + f64::from(c.hi[k])) * 0.0005
            });
            let extent = std::array::from_fn::<_, 3, _>(|k| f64::from(c.hi[k] - c.lo[k]) * 0.001);
            w.nodes.push(json!({"id":id,"position":center,
                "primitive":{"kind":"box","width":extent[0],"height":extent[1],"depth":extent[2]}}));
            w.bodies.push(json!({"id":id,"mode":"fixed","shape":{"kind":"box","halfExtents":extent.map(|x|x*0.5)}}));
        }
        if guarded {
            for s in &a.surfaces {
                let (key, _) = s.id.rsplit_once('/').expect("guard bank source label");
                let bank = w.banks.entry(key.to_owned()).or_insert_with(|| Bank {
                    vertices: vec![],
                    triangles: vec![],
                });
                let base = bank.vertices.len() / 3;
                bank.vertices
                    .extend(s.vertices.iter().flatten().map(|&v| f64::from(v)));
                bank.triangles.extend(
                    s.triangles
                        .iter()
                        .flat_map(|t| t.map(|i| base + i as usize)),
                );
            }
            assert!(w.banks.len() <= 64);
            for (i, (_key, bank)) in w.banks.iter().enumerate() {
                let id = format!("bank-{i:02}");
                let surface = format!("surface-{i:02}");
                w.nodes.push(json!({"id":id,"position":origin,
                    "primitive":{"kind":"box","width":0.01,"height":0.01,"depth":0.01}}));
                w.bodies.push(
                    json!({"id":id,"mode":"fixed","shape":{"kind":"surface","surface":surface}}),
                );
                w.surfaces.push(json!({"id":surface,"kind":"mesh","vertices":bank.vertices,"triangles":bank.triangles}));
            }
        }
        w
    }
    fn fixture(
        w: &WorldParts,
        rays: Vec<Value>,
        start: Option<P>,
        origin: P,
        intents: Vec<Value>,
        ticks: u32,
    ) -> Value {
        let mut nodes = w.nodes.clone();
        let mut actors = vec![];
        if let Some(start) = start {
            let p = std::array::from_fn::<_, 3, _>(|k| {
                start[k] + origin[k] + if k == 1 { 0.05 } else { 0. }
            });
            nodes.push(
                json!({"id":"actor","position":p,"primitive":{"kind":"sphere","radius":0.35}}),
            );
            actors.push(json!({"id":"actor","radius":0.35,"halfHeight":0.2,"speed":2.0}));
        }
        json!({"format":"this-3d.native-conformance/1","ticks":ticks,"intents":intents,"rays":rays,
            "world":{"format":"this.world/1","seed":17,"scene":{"version":"2","nodes":nodes},
                "simulation":{"gravity":[0,-22,0],"actors":actors,"bodies":w.bodies,"surfaces":w.surfaces}}})
    }
    fn trace(d: &Value) -> Value {
        serde_json::to_value(this_3d_native_world::run(&serde_json::to_vec(d).unwrap()).unwrap())
            .unwrap()
    }
    /// Independent ray-triangle intersection along +X in source local chart.
    /// No reliance on native engine broadphase or solver's geometry.
    fn cut(bank: &Bank, y: f64, z: f64, x: f64, limit: f64) -> Option<f64> {
        let point = |i: usize| -> P { bank.vertices[i * 3..i * 3 + 3].try_into().unwrap() };
        let mut best = f64::INFINITY;
        for face in bank.triangles.chunks_exact(3) {
            let [a, b, c] = [point(face[0]), point(face[1]), point(face[2])];
            let u = [b[1] - a[1], b[2] - a[2]];
            let v = [c[1] - a[1], c[2] - a[2]];
            let q = [y - a[1], z - a[2]];
            let det = |r: [f64; 2], s: [f64; 2]| r[0] * s[1] - r[1] * s[0];
            let den = det(u, v);
            if den.abs() < 1e-12 {
                continue;
            }
            let s = det(q, v) / den;
            let t = det(u, q) / den;
            if s < 0. || t < 0. || s + t > 1. {
                continue;
            }
            let d = a[0] + s * (b[0] - a[0]) + t * (c[0] - a[0]) - x;
            if d >= 0. && d <= limit {
                best = best.min(d);
            }
        }
        best.is_finite().then_some(best)
    }
    #[test]
    fn actual_receipt_game_admission_then_rapier_rays_on_real_guard_not_aabb() {
        let req = request();
        let (p, a) = transport::stair(&req, "stair", 64).unwrap();
        assert_eq!(p.layout.turn, 1);
        let d = doc(&a);
        let original = serde_json::to_vec(&d).unwrap();
        let accepted = admit(&d, &a.glb).unwrap();
        assert_eq!(serde_json::to_vec(&d).unwrap(), original);
        // Re-load the actual JSON receipt. Source hash still matches serialised
        // geometry and fixed collision coordinates.
        let loaded: Value = serde_json::from_slice(&original).unwrap();
        let a0 = admit(&loaded, &a.glb).unwrap();
        assert_eq!(a0[0].cells.len(), accepted[0].cells.len());
        let w = assemble(&a0[0], true);
        let origin = a0[0].origin.map(f64::from);
        let (rank, (_, bank)) = w
            .banks
            .iter()
            .enumerate()
            .find(|(_, (k, _))| k.ends_with("rail-a/west"))
            .expect("actual source west rail");
        let body = format!("bank-{rank:02}");
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for p in bank.vertices.chunks_exact(3) {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        let x = lo[0] - 0.03;
        let limit = hi[0] - lo[0] + 0.06;
        let exclude = w
            .bodies
            .iter()
            .filter_map(|b| b["id"].as_str())
            .filter(|id| *id != body)
            .collect::<Vec<_>>();
        let mut rays = vec![];
        let mut answers = vec![];
        let (mut solid, mut gap) = (0, 0);
        // Deliberately sample inside the rail bank AABB. Pick robust hit/miss
        // pairs away from geometric edges using independent ±1mm probes.
        for iy in 1..40 {
            for iz in 1..50 {
                let y = lo[1] + (hi[1] - lo[1]) * iy as f64 / 40.;
                let z = lo[2] + (hi[2] - lo[2]) * iz as f64 / 50.;
                let hit = cut(bank, y, z, x, limit);
                if hit.is_some() && solid >= 8 || hit.is_none() && gap >= 8 {
                    continue;
                }
                if [-0.001, 0.001].into_iter().any(|e| {
                    cut(bank, y + e, z, x, limit).is_some() != hit.is_some()
                        || cut(bank, y, z + e, x, limit).is_some() != hit.is_some()
                }) {
                    continue;
                }
                if hit.is_some() {
                    solid += 1;
                } else {
                    gap += 1;
                }
                rays.push(json!({"id":format!("probe-{:02}",answers.len()),"tick":0,
                "origin":[x+origin[0],y+origin[1],z+origin[2]],"direction":[1,0,0],
                "maxDistance":limit,"excludeBodyIds":exclude}));
                answers.push(hit);
            }
        }
        assert_eq!(
            (solid, gap),
            (8, 8),
            "need actual material and actual apertures"
        );
        let t = trace(&fixture(&w, rays, None, origin, vec![], 1));
        for (sample, expect) in t["rays"].as_array().unwrap().iter().zip(&answers) {
            let hit = &sample["hit"];
            match expect {
                None => assert!(
                    hit.is_null(),
                    "native guard gap was filled by a proxy: {sample}"
                ),
                Some(distance) => {
                    assert_eq!(hit["id"], body);
                    assert!(
                        (hit["distance"].as_f64().unwrap() - distance).abs() < 0.0001,
                        "{sample} expected {distance}"
                    );
                }
            }
        }
        assert_eq!(t["rays"].as_array().unwrap().len(), 16);
        // All mutants must fail before any candidate World is constructed.
        // The original immutable project document and asset are unchanged.
        let mut changed = d.clone();
        changed["scene"]["nodes"][0]["position"][0] = json!(1.251);
        assert!(admit(&changed, &a.glb).is_err());
        let mut changed = d.clone();
        changed["objects"]["stair"]["rev"] = json!("0".repeat(64));
        assert!(admit(&changed, &a.glb).is_err());
        let mut changed = d.clone();
        let v =
            &mut changed["decor"]["measured"]["stair"]["receipt"]["surfaces"][0]["vertices"][0][0];
        *v = json!(v.as_f64().unwrap() + 0.005);
        assert!(admit(&changed, &a.glb).is_err());
        assert_eq!(serde_json::to_vec(&d).unwrap(), original);
        eprintln!(
            "actual native GLB/receipt, {} cells / {} source meshes, {} surface banks, 8 material hits + 8 real clear rays, 3 atomic admission refusals",
            a0[0].cells.len(),
            a0[0].surfaces.len(),
            w.banks.len()
        );
    }

    #[test]
    fn actual_decoded_guard_mesh_blocks_native_actor_without_aabb() {
        let req = request();
        let (p, a) = transport::stair(&req, "stair", 64).unwrap();
        let doc = doc(&a);
        let admitted = admit(&doc, &a.glb).unwrap();
        let origin = admitted[0].origin.map(f64::from);
        // Only use the solved landing/tread source support coordinate for
        // starting point. ALL fixed collision data comes from admitted receipt.
        let d = decorate(&req, &p, "stair").unwrap();
        let start = metres(d.structure.support[2]);
        let cmds = vec![json!({"actor":"actor","tick":30,"ticks":48,"move":[-1,0]})];
        let guarded = trace(&fixture(
            &assemble(&admitted[0], true),
            vec![],
            Some(start),
            origin,
            cmds.clone(),
            78,
        ));
        let unguarded = trace(&fixture(
            &assemble(&admitted[0], false),
            vec![],
            Some(start),
            origin,
            cmds,
            78,
        ));
        let pos = |v: &Value| -> P {
            let q = &v["frames"].as_array().unwrap().last().unwrap()["events"][0]["position"];
            std::array::from_fn(|i| q[i].as_f64().unwrap() - origin[i])
        };
        let g = pos(&guarded);
        let u = pos(&unguarded);
        assert!(
            g[0] >= 0.20 && u[0] < 0.0,
            "guard did not physically block lateral motion ({g:?} vs {u:?})"
        );
        assert!((g[2] - start[2]).abs() < 0.05);
        assert!(
            guarded["frames"]
                .as_array()
                .unwrap()
                .iter()
                .skip(30)
                .any(|f| f["events"][0]["blocked"] == true),
            "no physical blocking receipt"
        );
        assert!(
            guarded["frames"]
                .as_array()
                .unwrap()
                .iter()
                .all(|f| f["events"][0].get("jump").is_none())
        );
        eprintln!(
            "native actor lateral guard contact from real decoded receipt: start {start:?}, guarded {g:?}, removed {u:?}"
        );
    }
}
