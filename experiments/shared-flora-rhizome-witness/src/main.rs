//! Two independent synthetic participants, one public tree and shared world store,
//! separate private stores. Real Flora geometry, real This proofs and Obrain WAL.
//! Not a GPU render, network simulation, ACL certificate or game integration.
use glam::Vec3;
use obrain_cognitive::persona::{CognitivePersona, PersonaId};
use obrain_common::types::{NodeId, Value};
use obrain_engine::{ObrainDB, Session};
use serde::Serialize;
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Barrier};
use this_3d_flora::{
    Tree, grow,
    model::{DETAILS, Mesh},
    stand::stand,
    twig,
};
use this_inert_generator::resolve::{self, Theory};

const FLORA: &str = "e83de63117d3949bf02a92d9b9497b233a92ecab";
const RESOLVER: &str = "0b4055e74e9425b2e986f4c369c59912f26b5b73";
const PLAYER_A: i64 = 101;
const PLAYER_B: i64 = 102;
const STAND_INDEX: usize = 0;
const CHUNK: usize = 8192;
const MAX_STATE: usize = 8_000_000;
type R<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn digest(bytes: impl AsRef<[u8]>) -> String {
    Sha256::digest(bytes.as_ref())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn i(x: &Value) -> R<i64> {
    if let Value::Int64(n) = x {
        Ok(*n)
    } else {
        Err(format!("expected integer: {x:?}"))
    }
}
fn s(x: &Value) -> R<String> {
    if let Value::String(n) = x {
        Ok(n.to_string())
    } else {
        Err(format!("expected string: {x:?}"))
    }
}
fn vec_bits(x: Vec3) -> [u32; 3] {
    x.to_array().map(f32::to_bits)
}
fn identity() -> String {
    let trees = stand();
    let one = &trees[STAND_INDEX];
    digest(serde_json::to_string(&json!({"origin":"synthetic-world/1","flora":FLORA,"stand_slot":STAND_INDEX,"family":one.family,"seed":one.seed,"site":format!("{:?}",one.site)})).unwrap())
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Recipe {
    growth: u16,
    browse_mm: u32,
}
fn realize(r: Recipe) -> R<Tree> {
    if r.growth > 1 || r.browse_mm > 10_000 {
        return Err("unsupported bounded recipe".into());
    }
    let trees = stand();
    let one = &trees[STAND_INDEX];
    let mut species = one.species.clone();
    species.years = species.years.checked_add(r.growth).ok_or("age overflow")?;
    let mut tree = grow(&species, one.site, one.seed);
    if r.browse_mm > 0 {
        tree.browse(r.browse_mm as f32 / 1000.)
    }
    if tree.axes.is_empty() || !tree.height().is_finite() {
        return Err("empty/nonfinite Flora tree".into());
    }
    Ok(tree)
}
#[derive(Clone, Debug, Serialize, PartialEq)]
struct State {
    digest: String,
    bytes: String,
    axes: usize,
    present: usize,
    height_bits: u32,
    points: usize,
}
fn snapshot(tree: &Tree) -> R<State> {
    // Canonical exposed physical state: exact IEEE bits, branch topology, shoots,
    // wood sections and life/gone flags. Private integrator internals are not exposed.
    let mut axes = Vec::new();
    let mut points = 0;
    for a in &tree.axes {
        if a.points.iter().any(|p| !p.is_finite())
            || a.wood.iter().any(|w| !w.is_finite() || *w < 0.)
            || a.shoots
                .iter()
                .any(|(d, l, _)| !d.is_finite() || !l.is_finite() || *l < 0.)
            || !a.light.is_finite()
        {
            return Err("invalid axis state".into());
        }
        points += a.points.len();
        axes.push(json!({"order":a.order,"on":a.on.map(|(b,q,t)|(b,q,t.to_bits())),"born":a.born,"died":a.died,"gone":a.gone,
   "shoots":a.shoots.iter().map(|(d,l,y)|(vec_bits(*d),l.to_bits(),*y)).collect::<Vec<_>>(),
   "points":a.points.iter().copied().map(vec_bits).collect::<Vec<_>>(),"wood":a.wood.iter().map(|w|w.to_bits()).collect::<Vec<_>>(),"light":a.light.to_bits()}));
    }
    let bytes=serde_json::to_string(&json!({"years":tree.years,"height_bits":tree.height().to_bits(),"species":format!("{:?}",tree.species),"axes":axes})).map_err(err)?;
    if bytes.len() > MAX_STATE || !bytes.is_ascii() {
        return Err("bounded canonical state exceeded".into());
    }
    Ok(State {
        digest: digest(&bytes),
        bytes,
        axes: tree.axes.len(),
        present: tree.axes.iter().filter(|a| !a.gone).count(),
        height_bits: tree.height().to_bits(),
        points,
    })
}
#[derive(Clone, Debug)]
struct Proof {
    theory: String,
    receipt: String,
    digest: String,
    verdict: i64,
}
fn prove(checks: &[(&str, bool)], target: &str) -> R<Proof> {
    let known = checks
        .iter()
        .map(|(n, b)| if *b { n.to_string() } else { format!("!{n}") })
        .collect::<Vec<_>>();
    let mut rules =
        vec![json!({"if":checks.iter().map(|(n,_)|*n).collect::<Vec<_>>(),"then":[target]})];
    for (n, _) in checks {
        rules.push(json!({"if":[format!("!{n}")],"then":[format!("!{target}")]}))
    }
    let t = json!({"known":known,"rules":rules,"why":[target]});
    replay(&t)
}
fn replay(t: &Json) -> R<Proof> {
    let (theory, query) = Theory::parse(t).map_err(err)?;
    let result = theory
        .resolve(&query, resolve::Limits::DEFAULT)
        .json(&theory);
    let why = &result["why"][0];
    if why["proved"] != true || why["level"] != "certain" || result["known_holds"] != true {
        return Err(format!("unproved {result}"));
    }
    let verdict = match why["verdict"].as_str() {
        Some("follows") => 1,
        Some("ruled_out") => -1,
        _ => return Err("open proof".into()),
    };
    let theory = serde_json::to_string(t).map_err(err)?;
    let receipt = serde_json::to_string(&result).map_err(err)?;
    let d = digest(format!("{theory}\n{receipt}"));
    Ok(Proof {
        theory,
        receipt,
        digest: d,
        verdict,
    })
}
fn store_proof(db: &Session, proof: Proof, context: &str) -> NodeId {
    db.create_node_with_props(
        &["Replay"],
        [
            ("theory", Value::from(proof.theory)),
            ("receipt", Value::from(proof.receipt)),
            ("digest", Value::from(proof.digest)),
            ("verdict", Value::Int64(proof.verdict)),
            ("context", Value::from(context.to_string())),
        ],
    )
}
fn verify_proof(row: &[Value], at: usize, context: &str, expected: Proof) -> R<()> {
    if row.len() != at + 5 {
        return Err("proof row arity".into());
    }
    let t = s(&row[at])?;
    let r = s(&row[at + 1])?;
    let d = s(&row[at + 2])?;
    if i(&row[at + 3])? != expected.verdict || s(&row[at + 4])? != context {
        return Err("proof context mismatch".into());
    }
    let parsed: Json = serde_json::from_str(&t).map_err(err)?;
    let p = replay(&parsed)?;
    if p.theory != expected.theory
        || p.receipt != r
        || p.digest != d
        || p.receipt != expected.receipt
        || p.verdict != expected.verdict
    {
        return Err("replay mismatch".into());
    }
    Ok(())
}
fn store_version(db: &Session, tree: NodeId, rev: i64, recipe: Recipe, state: &State) -> NodeId {
    let v = db.create_node_with_props(
        &["TreeVersion"],
        [
            ("rev", Value::Int64(rev)),
            ("active", Value::Int64(1)),
            ("growth", Value::Int64(recipe.growth as i64)),
            ("browse_mm", Value::Int64(recipe.browse_mm as i64)),
            ("state_digest", Value::from(state.digest.clone())),
            ("bytes", Value::Int64(state.bytes.len() as i64)),
        ],
    );
    db.create_edge(tree, v, "HAS_VERSION");
    for (seq, chunk) in state.bytes.as_bytes().chunks(CHUNK).enumerate() {
        let c = db.create_node_with_props(
            &["PhysicalChunk"],
            [
                ("seq", Value::Int64(seq as i64)),
                (
                    "data",
                    Value::from(String::from_utf8(chunk.to_vec()).expect("ASCII canonical state")),
                ),
                ("digest", Value::from(digest(chunk))),
            ],
        );
        db.create_edge(v, c, "HAS_STATE");
    }
    v
}
fn load_version(db: &ObrainDB, rev: i64) -> R<(String, Recipe, State, i64)> {
    let sess = db.session();
    let q = format!(
        "MATCH (t:WorldTree)-[:HAS_VERSION]->(v:TreeVersion {{rev: {rev}}}) RETURN t.id,v.growth,v.browse_mm,v.state_digest,v.bytes,v.active"
    );
    let rows = sess.execute(&q).map_err(err)?.rows;
    if rows.len() != 1 || rows[0].len() != 6 {
        return Err("version uniqueness".into());
    }
    let row = &rows[0];
    let id = s(&row[0])?;
    let recipe = Recipe {
        growth: u16::try_from(i(&row[1])?).map_err(err)?,
        browse_mm: u32::try_from(i(&row[2])?).map_err(err)?,
    };
    let q = format!(
        "MATCH (v:TreeVersion {{rev: {rev}}})-[:HAS_STATE]->(c:PhysicalChunk) RETURN c.seq,c.data,c.digest"
    );
    let mut chunks = Vec::new();
    for row in sess.execute(&q).map_err(err)?.rows {
        if row.len() != 3 {
            return Err("state chunk arity".into());
        }
        let seq = i(&row[0])?;
        let data = s(&row[1])?;
        if digest(&data) != s(&row[2])? {
            return Err("state chunk digest".into());
        }
        chunks.push((seq, data))
    }
    chunks.sort_by_key(|x| x.0);
    if chunks.is_empty() || chunks.iter().enumerate().any(|(k, x)| x.0 != k as i64) {
        return Err("state chunk sequence".into());
    }
    let bytes = chunks.into_iter().map(|x| x.1).collect::<String>();
    let actual = snapshot(&realize(recipe)?)?;
    if bytes != actual.bytes
        || s(&row[3])? != actual.digest
        || i(&row[4])? != bytes.len() as i64
        || id != identity()
    {
        return Err("persisted physical tree differs from generator or identity".into());
    }
    Ok((id, recipe, actual, i(&row[5])?))
}
#[derive(Clone)]
struct Contribution {
    player: i64,
    kind: i64,
    value: i64,
    base: String,
    candidate: String,
    proof: Proof,
}
fn contribution(player: i64, base: &State, threshold: u32, persisted_id: &str) -> R<Contribution> {
    let identity_matches = persisted_id == identity();
    let base_matches = snapshot(&realize(Recipe {
        growth: 0,
        browse_mm: 0,
    })?)?
        == *base;

    let (kind, value, recipe) = match player {
        PLAYER_A => (
            1,
            1,
            Recipe {
                growth: 1,
                browse_mm: 0,
            },
        ),
        PLAYER_B => (
            2,
            threshold as i64,
            Recipe {
                growth: 0,
                browse_mm: threshold,
            },
        ),
        _ => return Err("unknown participant".into()),
    };
    let candidate = snapshot(&realize(recipe)?)?;
    let effect = if kind == 1 {
        candidate.digest != base.digest
    } else {
        candidate.present < base.present
    };
    let proof = prove(
        &[
            ("identity", identity_matches),
            ("base_version", base_matches),
            (
                "domain",
                (kind == 1 && value == 1) || (kind == 2 && (1..=10000).contains(&value)),
            ),
            ("effect_measured", effect),
        ],
        "admitted",
    )?;
    if proof.verdict != 1 {
        return Err("contribution not physically effective on base".into());
    }
    Ok(Contribution {
        player,
        kind,
        value,
        base: base.digest.clone(),
        candidate: candidate.digest,
        proof,
    })
}
fn context(c: &Contribution) -> String {
    serde_json::to_string(&json!({"tree":identity(),"player":c.player,"kind":c.kind,"value":c.value,"base":c.base,"candidate":c.candidate})).unwrap()
}
fn write_contribution(
    s: &mut Session,
    tree: NodeId,
    player_node: NodeId,
    c: Contribution,
) -> R<NodeId> {
    if c.proof.verdict != 1 {
        return Err("unadmitted contribution".into());
    }
    let ctx = context(&c);
    s.begin_transaction().map_err(err)?;
    let n = s.create_node_with_props(
        &["Contribution"],
        [
            ("player", Value::Int64(c.player)),
            ("kind", Value::Int64(c.kind)),
            ("value", Value::Int64(c.value)),
            ("base", Value::from(c.base)),
            ("candidate", Value::from(c.candidate)),
        ],
    );
    let p = store_proof(s, c.proof, &ctx);
    s.create_edge(tree, n, "HAS_CONTRIBUTION");
    s.create_edge(player_node, n, "AUTHORED");
    s.create_edge(n, p, "HAS_REPLAY");
    s.commit().map_err(err)?;
    Ok(n)
}
fn validate_contributions(db: &ObrainDB, base: &State, threshold: u32) -> R<Vec<Contribution>> {
    let rows=db.session().execute("MATCH (t:WorldTree)-[:HAS_CONTRIBUTION]->(c:Contribution)-[:HAS_REPLAY]->(p:Replay) MATCH (a:Player)-[:AUTHORED]->(c) RETURN t.id,a.id,c.player,c.kind,c.value,c.base,c.candidate,p.theory,p.receipt,p.digest,p.verdict,p.context").map_err(err)?.rows;
    if rows.len() != 2 {
        return Err("two unique authored contributions required".into());
    }
    let mut verified = Vec::new();
    let mut owners = Vec::new();
    for row in rows {
        if row.len() != 12 {
            return Err("contribution row arity".into());
        }
        let owner = i(&row[1])?;
        let expected = contribution(owner, base, threshold, &s(&row[0])?)?;
        if s(&row[0])? != identity()
            || i(&row[2])? != owner
            || i(&row[3])? != expected.kind
            || i(&row[4])? != expected.value
            || s(&row[5])? != expected.base
            || s(&row[6])? != expected.candidate
        {
            return Err("authorship/base/candidate mismatch".into());
        }
        verify_proof(&row, 7, &context(&expected), expected.proof.clone())?;
        verified.push(expected);
        owners.push(owner);
    }
    owners.sort();
    if owners != [PLAYER_A, PLAYER_B] {
        return Err("wrong author identities".into());
    }
    Ok(verified)
}
fn radial_error(tree: &Tree, cards: &Mesh) -> R<f64> {
    let points = &tree.axes[0].points;
    let half = cards.at.len() / 2;
    if half < 4
        || half % 2 != 0
        || cards.at.len() != 2 * half
        || !points.windows(2).all(|p| p[0].y <= p[1].y)
    {
        return Err("unqualified/nonascending stem".into());
    }
    // Independent interpolation at every source vertex; affine between adjacent
    // vertices, with all retained rows originating from the source stem.
    let rows: Vec<_> = (0..half)
        .step_by(2)
        .map(|k| Vec3::new(cards.at[half + k].x, cards.at[k].y, cards.at[k].z).as_dvec3())
        .collect();
    if !rows.windows(2).all(|p| p[0].y < p[1].y) {
        return Err("nonascending card rows".into());
    }
    let mut worst = 0f64;
    for p in points.iter().map(|p| p.as_dvec3()) {
        let k = rows
            .partition_point(|r| r.y <= p.y)
            .clamp(1, rows.len() - 1);
        let (a, b) = (rows[k - 1], rows[k]);
        let q = a.lerp(b, ((p.y - a.y) / (b.y - a.y)).clamp(0., 1.));
        worst = worst.max((q.x - p.x).hypot(q.z - p.z));
    }
    if worst > 0.10 {
        return Err(format!("radial bound failed: {worst}"));
    }
    Ok(worst)
}
fn mesh_bytes(m: &Mesh) -> R<Vec<u8>> {
    if m.index.len() % 3 != 0
        || m.index.iter().any(|&v| v as usize >= m.at.len())
        || m.at.iter().any(|x| !x.is_finite())
    {
        return Err("invalid actual LOD mesh".into());
    }
    let mut out = Vec::new();
    for p in &m.at {
        for x in p.to_array() {
            out.extend(x.to_bits().to_le_bytes())
        }
    }
    for &k in &m.index {
        out.extend(k.to_le_bytes())
    }
    Ok(out)
}
#[derive(Serialize)]
struct Device {
    player: i64,
    lod: usize,
    tree_id: String,
    state_digest: String,
    triangles: usize,
    mesh_digest: String,
    radial_m: Option<f64>,
}
fn device(path: &std::path::Path, player: i64, lod: usize) -> R<Device> {
    let db = ObrainDB::open_read_only(path).map_err(err)?;
    let (id, recipe, state, active) = load_version(&db, 2)?;
    if active != 1 {
        return Err("inactive version presented".into());
    }
    let tree = realize(recipe)?;
    let members = stand();
    let one = &members[STAND_INDEX];
    let model = tree.model(one.family, one.seed, &DETAILS[lod]);
    let mut bytes = mesh_bytes(&model.wood)?;
    bytes.extend(mesh_bytes(&model.leaves)?);
    let mut tris = model.triangles();
    let mut radial = None;
    if DETAILS[lod].sprays == 0 {
        let small = twig::leaves().map(|l| l.picture(64, 96));
        let tw = twig::twig(one.family).picture(&small);
        let (pic, cards) = tree.portrait(one.family, &tw);
        radial = Some(radial_error(&tree, &cards)?);
        bytes.extend(mesh_bytes(&cards)?);
        bytes.extend(pic.texels);
        tris += cards.index.len() / 3;
    }
    if tris == 0 || snapshot(&tree)?.digest != state.digest {
        return Err("LOD changed actual tree state".into());
    }
    Ok(Device {
        player,
        lod,
        tree_id: id,
        state_digest: state.digest,
        triangles: tris,
        mesh_digest: digest(bytes),
        radial_m: radial,
    })
}
fn private_seed(path: &std::path::Path, owner: i64) -> R<()> {
    let db = ObrainDB::open_substrate(path).map_err(err)?;
    let session = db.session();
    let marker = format!("synthetic-private-{owner}");
    let node = session.create_node_with_props(
        &["PrivateMemory"],
        [
            ("owner", Value::Int64(owner)),
            ("marker", Value::from(marker.clone())),
        ],
    );
    if session.get_node_property(node, "marker") != Some(Value::from(marker)) {
        return Err("missing private memory".into());
    }
    let mut persona = CognitivePersona::new(
        PersonaId(owner as u64),
        "synthetic persona",
        "isolated test store",
    );
    persona.on_reward(&[node]); // actual Obrain update only after own retrieval
    let weight = (persona.knows_weight(node) * 100.).round() as i64;
    session.set_node_property(node, "knows", Value::Int64(weight));
    db.flush_wal().map_err(err)?;
    Ok(())
}
fn private_verify(path: &std::path::Path, owner: i64) -> R<()> {
    let db = ObrainDB::open_read_only(path).map_err(err)?;
    let sess = db.session();
    let rows = sess
        .execute("MATCH (m:PrivateMemory) RETURN m.owner,m.marker,m.knows")
        .map_err(err)?
        .rows;
    if rows
        != vec![vec![
            Value::Int64(owner),
            Value::from(format!("synthetic-private-{owner}")),
            Value::Int64(20),
        ]]
    {
        return Err("private graph mismatch/cross-persona retrieval".into());
    }
    let other = if owner == PLAYER_A {
        PLAYER_B
    } else {
        PLAYER_A
    };
    let q = format!("MATCH (m:PrivateMemory {{owner: {other}}}) RETURN m.marker");
    if !sess.execute(&q).map_err(err)?.rows.is_empty() {
        return Err("cross-persona retrieval".into());
    }
    Ok(())
}
fn run() -> R<Json> {
    let dir = tempfile::tempdir().map_err(err)?;
    let world = dir.path().join("world");
    let priv_a = dir.path().join("private-a");
    let priv_b = dir.path().join("private-b");
    private_seed(&priv_a, PLAYER_A)?;
    private_seed(&priv_b, PLAYER_B)?;
    let db = Arc::new(ObrainDB::open_substrate(&world).map_err(err)?);
    let base_recipe = Recipe {
        growth: 0,
        browse_mm: 0,
    };
    let base_tree = realize(base_recipe)?;
    let base = snapshot(&base_tree)?;
    // Proposed threshold anchored to actual branch terminals, not invented geometry.
    let low = base_tree
        .axes
        .iter()
        .filter(|a| a.order > 0 && !a.gone && a.alive())
        .filter_map(|a| a.points.last())
        .map(|p| p.y)
        .filter(|y| *y > 0.)
        .fold(f32::INFINITY, f32::min);
    if !low.is_finite() {
        return Err("tree lacks measured low branches".into());
    }
    let threshold = ((base_tree.height() * 0.55).max(low + 0.15) * 1000.).ceil() as u32;
    if !(1..=10_000).contains(&threshold) {
        return Err("pruning threshold out of scope".into());
    }
    let (tree_node, old, pa, pb) = {
        let s = db.session();
        let world_node =
            s.create_node_with_props(&["World"], [("id", Value::from("synthetic-world/1"))]);
        let tree_node = s.create_node_with_props(
            &["WorldTree"],
            [
                ("id", Value::from(identity())),
                ("flora", Value::from(FLORA)),
                ("resolver", Value::from(RESOLVER)),
            ],
        );
        s.create_edge(world_node, tree_node, "HAS_TREE");
        let pa = s.create_node_with_props(&["Player"], [("id", Value::Int64(PLAYER_A))]);
        let pb = s.create_node_with_props(&["Player"], [("id", Value::Int64(PLAYER_B))]);
        let old = store_version(&s, tree_node, 1, base_recipe, &base);
        (tree_node, old, pa, pb)
    };
    if contribution(PLAYER_A, &base, threshold, "foreign-tree").is_ok() {
        return Err("foreign identity admitted".into());
    }
    let mut stale = base.clone();
    stale.digest = "stale-revision".into();
    if contribution(PLAYER_A, &stale, threshold, &identity()).is_ok() {
        return Err("stale revision admitted".into());
    }
    let gate = Barrier::new(2);
    let (ca, cb) = std::thread::scope(|q| -> R<(NodeId, NodeId)> {
        let a = q.spawn(|| {
            gate.wait();
            let (id, _, observed, active) = load_version(&db, 1)?;
            if active != 1 || observed != base {
                return Err("player A stale base".into());
            }
            let c = contribution(PLAYER_A, &observed, threshold, &id)?;
            write_contribution(&mut db.session(), tree_node, pa, c)
        });
        let b = q.spawn(|| {
            gate.wait();
            let (id, _, observed, active) = load_version(&db, 1)?;
            if active != 1 || observed != base {
                return Err("player B stale base".into());
            }
            let c = contribution(PLAYER_B, &observed, threshold, &id)?;
            write_contribution(&mut db.session(), tree_node, pb, c)
        });
        Ok((
            a.join().map_err(|_| "player A panic".to_string())??,
            b.join().map_err(|_| "player B panic".to_string())??,
        ))
    })?;
    let verified = validate_contributions(&db, &base, threshold)?;
    let (persisted_id, _, persisted, active) = load_version(&db, 1)?;
    if persisted != base || active != 1 {
        return Err("base changed before merge".into());
    }
    let growth = verified
        .iter()
        .find(|c| c.kind == 1)
        .ok_or("missing growth")?
        .value;
    let browse = verified
        .iter()
        .find(|c| c.kind == 2)
        .ok_or("missing browse")?
        .value;
    let recipe = Recipe {
        growth: u16::try_from(growth).map_err(err)?,
        browse_mm: u32::try_from(browse).map_err(err)?,
    };
    let merged = snapshot(&realize(recipe)?)?;
    let grown = snapshot(&realize(Recipe {
        growth: recipe.growth,
        browse_mm: 0,
    })?)?;
    let proof = prove(
        &[
            (
                "two_players",
                verified.len() == 2 && verified[0].player != verified[1].player,
            ),
            ("same_base", verified.iter().all(|c| c.base == base.digest)),
            ("growth_effect", grown.digest != base.digest),
            ("browse_effect", merged.present < grown.present),
            ("identity", persisted_id == identity()),
        ],
        "merged",
    )?;
    if proof.verdict != 1 {
        return Err("merge proof refused (no fallback)".into());
    }
    let merge_context=serde_json::to_string(&json!({"tree":identity(),"base":base.digest,"merged":merged.digest,"growth":growth,"browse":browse})).map_err(err)?;
    {
        let mut s = db.session();
        s.begin_transaction().map_err(err)?;
        s.set_node_property(old, "active", Value::Int64(0));
        let v = store_version(&s, tree_node, 2, recipe, &merged);
        s.create_edge(v, old, "REPLACES");
        s.create_edge(v, ca, "INCORPORATES");
        s.create_edge(v, cb, "INCORPORATES");
        let p = store_proof(&s, proof.clone(), &merge_context);
        s.create_edge(v, p, "HAS_MERGE_REPLAY");
        s.commit().map_err(err)?;
    }
    let (_, _, history, old_active) = load_version(&db, 1)?;
    let (_, _, current, new_active) = load_version(&db, 2)?;
    if history != base || current != merged || old_active != 0 || new_active != 1 {
        return Err("revision invalidation mismatch".into());
    }
    let q = "MATCH (v:TreeVersion {rev: 2})-[:HAS_MERGE_REPLAY]->(p:Replay) RETURN p.theory,p.receipt,p.digest,p.verdict,p.context";
    let rows = db.session().execute(q).map_err(err)?.rows;
    if rows.len() != 1 {
        return Err("merge replay uniqueness".into());
    }
    verify_proof(&rows[0], 0, &merge_context, proof.clone())?;
    let q = "MATCH (v:TreeVersion {rev: 2})-[:INCORPORATES]->(c:Contribution) RETURN c.player";
    let mut owners = db
        .session()
        .execute(q)
        .map_err(err)?
        .rows
        .iter()
        .map(|r| i(&r[0]))
        .collect::<R<Vec<_>>>()?;
    owners.sort();
    if owners != [PLAYER_A, PLAYER_B] {
        return Err("merge contribution linkage".into());
    }
    if !db
        .session()
        .execute("MATCH (m:PrivateMemory) RETURN m.owner")
        .map_err(err)?
        .rows
        .is_empty()
    {
        return Err("private leak into world".into());
    }
    db.flush_wal().map_err(err)?;
    drop(db);
    private_verify(&priv_a, PLAYER_A)?;
    private_verify(&priv_b, PLAYER_B)?;
    let (near, far) = std::thread::scope(|q| -> R<(Device, Device)> {
        let near = q.spawn(|| device(&world, PLAYER_A, 0));
        let far = q.spawn(|| device(&world, PLAYER_B, 3));
        Ok((
            near.join().map_err(|_| "near device panic".to_string())??,
            far.join().map_err(|_| "far device panic".to_string())??,
        ))
    })?;
    if near.tree_id != far.tree_id
        || near.state_digest != far.state_digest
        || near.state_digest != merged.digest
        || near.mesh_digest == far.mesh_digest
        || near.triangles <= far.triangles
    {
        return Err("LOD comparison failed".into());
    }
    let reopened = ObrainDB::open_read_only(&world).map_err(err)?;
    let (_, _, again, active) = load_version(&reopened, 2)?;
    if again != merged || active != 1 {
        return Err("world reopen escaped merge state".into());
    }
    let (_, _, hist, h) = load_version(&reopened, 1)?;
    if hist != base || h != 0 {
        return Err("history lost".into());
    }
    validate_contributions(&reopened, &base, threshold)?;
    let link = reopened
        .session()
        .execute("MATCH (v:TreeVersion)-[:REPLACES]->(p:TreeVersion) RETURN v.rev,p.rev")
        .map_err(err)?
        .rows;
    if link != vec![vec![Value::Int64(2), Value::Int64(1)]] {
        return Err("replacement link lost after reopen".into());
    }
    let mut linked = reopened
        .session()
        .execute("MATCH (v:TreeVersion {rev: 2})-[:INCORPORATES]->(c:Contribution) RETURN c.player")
        .map_err(err)?
        .rows
        .iter()
        .map(|r| i(&r[0]))
        .collect::<R<Vec<_>>>()?;
    linked.sort();
    if linked != [PLAYER_A, PLAYER_B] {
        return Err("author links lost after reopen".into());
    }

    let rows=reopened.session().execute("MATCH (v:TreeVersion {rev: 2})-[:HAS_MERGE_REPLAY]->(p:Replay) RETURN p.theory,p.receipt,p.digest,p.verdict,p.context").map_err(err)?.rows;
    if rows.len() != 1 {
        return Err("reopen merge replay mismatch".into());
    }
    verify_proof(&rows[0], 0, &merge_context, proof)?;
    if !reopened
        .session()
        .execute("MATCH (m:PrivateMemory) RETURN m.owner")
        .map_err(err)?
        .rows
        .is_empty()
    {
        return Err("private graph leak on reopen".into());
    }
    Ok(
        json!({"scope":"actual Flora public physical state + CPU LOD, Obrain shared world + separate synthetic private stores; not GPU, network, ACL or whole game","flora":FLORA,"resolver":RESOLVER,"tree_id":identity(),"base_digest":base.digest,"merged_digest":merged.digest,"base_present_axes":base.present,"grown_present_axes":grown.present,"merged_present_axes":merged.present,"base_points":base.points,"merged_points":merged.points,"base_state_bytes":base.bytes.len(),"merged_state_bytes":merged.bytes.len(),"growth_years":growth,"browse_mm":browse,"authors":owners,"near":near,"far":far,"private_isolated":true,"reopen_verified":true,"foreign_identity_refused":true,"stale_revision_refused":true}),
    )
}
fn main() -> R<()> {
    println!("{}", serde_json::to_string_pretty(&run()?).map_err(err)?);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn collective_tree() {
        let r = run().unwrap();
        assert_eq!(r["authors"], json!([101, 102]));
        assert_eq!(r["private_isolated"], true);
        assert_eq!(r["reopen_verified"], true);
        println!("WORLD_WITNESS_TEST={}", serde_json::to_string(&r).unwrap());
    }
}
