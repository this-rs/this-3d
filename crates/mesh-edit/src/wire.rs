//! Bounded JSON wire format for trusted host tools and WebAssembly consumers.
//! These commands own no scene and publish nothing; a failed edit has no effect.
//!
//! One request, one operation: `{version: 1, mesh, operation: {kind, …}, limits?}`.
//! - Historical triangle operations keep their exact shape: `inspect`, `subdivide {levels}`,
//!   `subdivide_loop {levels, creases}`, `sculpt {center, radius, displacement}`.
//! - `apply_stack {ops: [...], dry_run?}` plays up to 64 operations including nested tools and targets (the `modelage`
//!   format of this-game: `{op, select?, …}`) and answers `{mesh, journal, stats}`; `mesh` may be
//!   omitted to start from a shape.
//! - `{kind: "operations"}` lists every stack operation (name, family, fields, help).
//! - `{kind: "measure"}` inspects the supplied polygonal surface without editing it.
//! - `{kind: "section", axis: "x"|"y"|"z", at_m}` computes bounded closed contours.
//! - `{kind: "surface_clearance", other, max_face_pairs?}` reads two triangle meshes in the
//!   same metre frame and returns unsigned closest surface points; it never certifies solid fit.
//! - `{kind: "measure_parallel_pin", spec: {…}, radial_min_m, axial_min_m}` measures
//!   an ideal static cylindrical fit and checks explicitly supplied acceptance margins.
//! - Any other `kind` is one stack operation (`{kind: "extrude", select: "all", distance: 1}`),
//!   answered with the polygonal mesh document.
use crate::poly::{self, Maillage};
use crate::{Brush, Face, Limits, Mesh, sculpt, subdivide, subdivide_loop, validate};
use serde::Deserialize;
use serde_json::{Map, Value, json};

mod operations;

pub const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    version: u8,
    mesh: Option<MeshDocument>,
    operation: Map<String, Value>,
    limits: Option<Budget>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Budget {
    max_vertices: usize,
    max_faces: usize,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Legacy {
    Inspect,
    Subdivide {
        levels: u32,
    },
    SubdivideLoop {
        levels: u32,
        #[serde(default)]
        creases: Vec<[u32; 2]>,
    },
    Sculpt {
        center: [f64; 3],
        radius: f64,
        displacement: [f64; 3],
    },
}
#[derive(Deserialize, serde::Serialize, Default)]
#[serde(deny_unknown_fields)]
struct MeshDocument {
    positions: Vec<[f64; 3]>,
    faces: Vec<FaceDocument>,
    /// Sharp edges `[a, b, sharpness]` (1..254 levels, 255 always).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sharp_edges: Vec<[u32; 3]>,
    /// One RGBA colour per vertex.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    colors: Option<Vec<[f64; 4]>>,
    /// Named per-vertex weights: those of a skeleton have the names of its bones.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    groups: std::collections::BTreeMap<String, Vec<f64>>,
    /// Named shapes: how far each vertex goes when one weighs one.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    shapes: std::collections::BTreeMap<String, Vec<[f64; 3]>>,
    /// Frozen shading normals, one per face corner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    normals: Option<Vec<Vec<[f64; 3]>>>,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct FaceDocument {
    vertices: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    uv: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    material: Option<u32>,
    /// Named-tag bits of the stack (bit 31, the transient "last" mark, is never exchanged).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    marks: Option<u32>,
}

fn limits_of(req: &Request) -> Result<Limits, String> {
    let mut limits = Limits::default();
    if let Some(budget) = &req.limits {
        if budget.max_vertices > limits.max_vertices || budget.max_faces > limits.max_faces {
            return Err("mesh request cannot raise host limits".into());
        }
        limits.max_vertices = budget.max_vertices;
        limits.max_faces = budget.max_faces;
    }
    Ok(limits)
}

fn to_poly(doc: MeshDocument) -> Result<Maillage, String> {
    let mut m = Maillage {
        positions: doc.positions,
        ..Default::default()
    };
    for (i, f) in doc.faces.into_iter().enumerate() {
        if f.uv.as_ref().is_some_and(|uv| uv.len() != f.vertices.len()) {
            return Err(format!("face {i}: one uv per corner expected"));
        }
        let matiere = match f.material {
            None => 0,
            Some(x) => {
                u16::try_from(x).map_err(|_| format!("face {i}: material {x} exceeds 65535"))?
            }
        };
        m.faces.push(poly::Face {
            sommets: f.vertices,
            uv: f.uv,
            matiere,
            marques: f.marks.unwrap_or(0) & !poly::DERNIER,
        });
    }
    for [a, b, n] in doc.sharp_edges {
        let n = u8::try_from(n).map_err(|_| "sharp edge sharpness is 1..255".to_string())?;
        if n > 0 {
            m.vives.insert(poly::arete(a, b), n);
        }
    }
    let (v, f) = (m.positions.len(), m.faces.len());
    if doc.colors.as_ref().is_some_and(|c| c.len() != v)
        || doc.groups.values().any(|g| g.len() != v)
        || doc.shapes.values().any(|s| s.len() != v)
    {
        return Err("colors, groups and shapes need one value per vertex".into());
    }
    if doc.normals.as_ref().is_some_and(|n| {
        n.len() != f
            || n.iter()
                .zip(&m.faces)
                .any(|(n, face)| n.len() != face.sommets.len())
    }) {
        return Err("normals need one normal per face corner".into());
    }
    m.attrs = poly::attrs::Attributes {
        colors: doc.colors,
        groups: doc.groups,
        shapes: doc.shapes,
        normals: doc.normals,
    };
    Ok(m)
}

fn from_poly(m: Maillage) -> MeshDocument {
    MeshDocument {
        positions: m.positions,
        faces: m
            .faces
            .into_iter()
            .map(|f| FaceDocument {
                vertices: f.sommets,
                uv: f.uv,
                material: (f.matiere != 0).then_some(f.matiere as u32),
                marks: ((f.marques & !poly::DERNIER) != 0).then_some(f.marques & !poly::DERNIER),
            })
            .collect(),
        sharp_edges: m
            .vives
            .into_iter()
            .map(|((a, b), n)| [a, b, n as u32])
            .collect(),
        colors: m.attrs.colors,
        groups: m.attrs.groups,
        shapes: m.attrs.shapes,
        normals: m.attrs.normals,
    }
}

fn to_triangles(doc: MeshDocument) -> Result<Mesh, String> {
    let mut faces = Vec::with_capacity(doc.faces.len());
    for (i, f) in doc.faces.into_iter().enumerate() {
        let vertices: [u32; 3] = f.vertices.try_into().map_err(|_| format!("face {i}: this operation edits triangles only (use apply_stack to triangulate first)"))?;
        let uv = match f.uv {
            None => None,
            Some(uv) => Some(
                <[[f64; 2]; 3]>::try_from(uv)
                    .map_err(|_| format!("face {i}: one uv per corner expected"))?,
            ),
        };
        faces.push(Face {
            vertices,
            uv,
            material: f.material,
        });
    }
    Ok(Mesh {
        positions: doc.positions,
        faces,
    })
}

fn from_triangles(mesh: Mesh) -> MeshDocument {
    MeshDocument {
        positions: mesh.positions,
        faces: mesh
            .faces
            .into_iter()
            .map(|f| FaceDocument {
                vertices: f.vertices.to_vec(),
                uv: f.uv.map(|u| u.to_vec()),
                material: f.material,
                marks: None,
            })
            .collect(),
        ..Default::default()
    }
}

fn is_legacy(op: &Map<String, Value>) -> bool {
    match op.get("kind").and_then(Value::as_str) {
        Some("inspect" | "subdivide_loop") => true,
        Some("subdivide") => op.keys().all(|k| k == "kind" || k == "levels"),
        Some("sculpt") => op.contains_key("displacement"),
        _ => false,
    }
}

/// Executes one pure operation against a caller-owned document. Host budgets
/// can tighten the default caps; increasing them requires a native caller.
pub fn edit_mesh_json(input: &[u8]) -> Result<Vec<u8>, String> {
    if input.len() > MAX_REQUEST_BYTES {
        return Err("mesh request byte budget exceeded".into());
    }
    let req: Request = serde_json::from_slice(input).map_err(|e| e.to_string())?;
    if req.version != 1 {
        return Err("unsupported mesh request version".into());
    }
    let limits = limits_of(&req)?;
    let (document, mut operation) = (req.mesh, req.operation);
    if operation.get("kind").and_then(Value::as_str) == Some("operations") {
        return operations::describe(operation);
    }
    if operation.get("kind").and_then(Value::as_str) == Some("measure") {
        if operation.len() != 1 {
            return Err("measure takes no additional fields".into());
        }
        let doc = document.ok_or("measure needs a mesh")?;
        // Bound ear clipping and per-face validation; triangle budget bounds total work.
        if doc.faces.iter().any(|f| f.vertices.len() > 256) {
            return Err("measure accepts at most 256 corners per face".into());
        }
        let polygon = to_poly(doc)?;
        polygon.valider(limits).map_err(|e| e.to_string())?;
        let mesh = poly::tri::to_mesh(&polygon);
        if mesh.faces.len() != polygon.triangles() {
            return Err("measure could not triangulate the entire surface".into());
        }
        return serde_json::to_vec(
            &crate::measure::measure(&mesh, limits).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string());
    }
    if operation.get("kind").and_then(Value::as_str) == Some("section") {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Plane {
            axis: String,
            at_m: f64,
        }
        operation.remove("kind");
        let p: Plane = serde_json::from_value(Value::Object(operation))
            .map_err(|e| format!("section: {e}"))?;
        let axis = match p.axis.as_str() {
            "x" => 0,
            "y" => 1,
            "z" => 2,
            _ => return Err("section axis must be x, y or z".into()),
        };
        let doc = document.ok_or("section needs a mesh")?;
        if doc.faces.iter().any(|f| f.vertices.len() > 256) {
            return Err("section accepts at most 256 corners per face".into());
        }
        let polygon = to_poly(doc)?;
        polygon.valider(limits).map_err(|e| e.to_string())?;
        let mesh = poly::tri::to_mesh(&polygon);
        if mesh.faces.len() != polygon.triangles() {
            return Err("section could not triangulate the entire surface".into());
        }
        let section = crate::section::section(&mesh, limits, axis, p.at_m)?;
        return serde_json::to_vec(&section).map_err(|e| e.to_string());
    }
    if operation.get("kind").and_then(Value::as_str) == Some("surface_clearance") {
        use crate::surface_clearance::{MAX_FACE_PAIRS, measure_surface_clearance};
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Parameters {
            other: MeshDocument,
            max_face_pairs: Option<u32>,
        }
        operation.remove("kind");
        let p: Parameters = serde_json::from_value(Value::Object(operation))
            .map_err(|_| "surface_clearance: expected other and optional integer max_face_pairs")?;
        let a = document.ok_or("surface_clearance needs mesh and other")?;
        let b = p.other;
        let pairs = p.max_face_pairs.map_or(MAX_FACE_PAIRS, |n| n as usize);
        if !(1..=MAX_FACE_PAIRS).contains(&pairs) {
            return Err("surface_clearance max_face_pairs must be 1..=65536".into());
        }
        if [&a, &b].into_iter().any(|doc| {
            doc.positions.len() > limits.max_vertices || doc.faces.len() > limits.max_faces
        }) || a.faces.len().saturating_mul(b.faces.len()) > pairs
        {
            return Err("surface_clearance budget exceeded".into());
        }
        if [&a, &b]
            .into_iter()
            .any(|doc| doc.faces.iter().any(|f| f.vertices.len() != 3))
        {
            return Err("surface_clearance needs indexed triangles in both surfaces".into());
        }
        let result = measure_surface_clearance(&to_triangles(a)?, &to_triangles(b)?, pairs)
            .map_err(|e| format!("surface_clearance: {e:?}"))?;
        return serde_json::to_vec(&json!({
            "semantics": "unsigned_static_triangle_surface",
            "distance_m": result.distance_m,
            "face_a": result.face_a,
            "face_b": result.face_b,
            "point_a_m": result.point_a_m,
            "point_b_m": result.point_b_m,
        }))
        .map_err(|e| e.to_string());
    }
    if operation.get("kind").and_then(Value::as_str) == Some("measure_parallel_pin") {
        if document.is_some() {
            return Err("measure_parallel_pin takes analytic dimensions, not a mesh".into());
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct PinCheck {
            spec: crate::mechanical_fit::ParallelPinFit,
            radial_min_m: f64,
            axial_min_m: f64,
        }
        operation.remove("kind");
        let req: PinCheck = serde_json::from_value(Value::Object(operation))
            .map_err(|e| format!("measure_parallel_pin: {e}"))?;
        let margins = crate::mechanical_fit::measure_parallel_pin(req.spec)
            .map_err(|e| format!("measure_parallel_pin: {e:?}"))?;
        let meets = margins
            .meets(req.radial_min_m, req.axial_min_m)
            .map_err(|e| format!("measure_parallel_pin: {e:?}"))?;
        return serde_json::to_vec(&json!({"margins": margins, "meets": meets}))
            .map_err(|e| e.to_string());
    }
    let out = if is_legacy(&operation) {
        let mesh = to_triangles(document.ok_or("this operation needs a mesh")?)?;
        let legacy: Legacy =
            serde_json::from_value(Value::Object(operation)).map_err(|e| e.to_string())?;
        match legacy {
            Legacy::Inspect => {
                validate(&mesh, limits).map_err(|e| e.to_string())?;
                return serde_json::to_vec(
                    &json!({"vertices": mesh.positions.len(), "triangles": mesh.faces.len()}),
                )
                .map_err(|e| e.to_string());
            }
            Legacy::Subdivide { levels } => {
                from_triangles(subdivide(&mesh, levels, limits).map_err(|e| e.to_string())?)
            }
            Legacy::SubdivideLoop { levels, creases } => {
                let result =
                    subdivide_loop(&mesh, levels, &creases, limits).map_err(|e| e.to_string())?;
                return serde_json::to_vec(&LoopDocument {
                    mesh: from_triangles(result.mesh),
                    creases: result.creases,
                })
                .map_err(|e| e.to_string());
            }
            Legacy::Sculpt {
                center,
                radius,
                displacement,
            } => from_triangles(
                sculpt(
                    &mesh,
                    Brush {
                        center,
                        radius,
                        displacement,
                    },
                    limits,
                )
                .map_err(|e| e.to_string())?,
            ),
        }
    } else {
        let start = document.map(to_poly).transpose()?.unwrap_or_default();
        let kind = operation
            .remove("kind")
            .and_then(|k| k.as_str().map(str::to_owned))
            .ok_or("operation.kind is required")?;
        if kind == "apply_stack" {
            return apply_stack_json(start, operation, limits);
        }
        operation.insert("op".into(), Value::String(kind));
        let ops = [Value::Object(operation)];
        let result = crate::stack::apply_stack(start, &ops, limits, false).map_err(|e| e.motif)?;
        from_poly(result.mesh)
    };
    serde_json::to_vec(&out).map_err(|e| e.to_string())
}

fn apply_stack_json(
    start: Maillage,
    mut operation: Map<String, Value>,
    limits: Limits,
) -> Result<Vec<u8>, String> {
    let ops = match operation.remove("ops") {
        Some(Value::Array(ops)) => ops,
        _ => return Err("apply_stack: \"ops\" must be an array of operations".into()),
    };
    let dry_run = match operation.remove("dry_run") {
        None => false,
        Some(Value::Bool(b)) => b,
        Some(_) => return Err("apply_stack: \"dry_run\" must be a boolean".into()),
    };
    if let Some(unknown) = operation.keys().next() {
        return Err(format!(
            "apply_stack: unknown field \"{unknown}\" (ops, dry_run)"
        ));
    }
    let result = crate::stack::apply_stack(start, &ops, limits, dry_run).map_err(|e| e.motif)?;
    let stats = {
        let m = &result.mesh;
        json!({"vertices": m.positions.len(), "faces": m.faces.len(), "triangles": m.triangles(), "open_edges": m.ouvertures().ok(), "volume": m.volume()})
    };
    let value = if result.dry_run {
        json!({"dry_run": true, "journal": result.journal, "stats": stats})
    } else {
        json!({"dry_run": false, "mesh": from_poly(result.mesh), "journal": result.journal, "stats": stats})
    };
    serde_json::to_vec(&value).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct LoopDocument {
    mesh: MeshDocument,
    creases: Vec<[u32; 2]>,
}

#[cfg(all(feature = "web", target_arch = "wasm32"))]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = editMesh)]
pub fn edit_mesh_wasm(input: &[u8]) -> Result<Vec<u8>, wasm_bindgen::JsError> {
    edit_mesh_json(input).map_err(|e| wasm_bindgen::JsError::new(&e))
}
