//! Bounded JSON wire format for trusted host tools and WebAssembly consumers.
//! These commands own no scene and publish nothing; a failed edit has no effect.
use crate::{Brush, Face, Limits, Mesh, sculpt, subdivide, subdivide_loop, validate};
use serde::Deserialize;

pub const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    version: u8,
    mesh: MeshDocument,
    operation: Operation,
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
enum Operation {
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
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct MeshDocument {
    positions: Vec<[f64; 3]>,
    faces: Vec<FaceDocument>,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct FaceDocument {
    vertices: [u32; 3],
    #[serde(skip_serializing_if = "Option::is_none")]
    uv: Option<[[f64; 2]; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    material: Option<u32>,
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
    let mut limits = Limits::default();
    if let Some(budget) = req.limits {
        if budget.max_vertices > limits.max_vertices || budget.max_faces > limits.max_faces {
            return Err("mesh request cannot raise host limits".into());
        }
        limits.max_vertices = budget.max_vertices;
        limits.max_faces = budget.max_faces;
    }
    let mesh = Mesh {
        positions: req.mesh.positions,
        faces: req
            .mesh
            .faces
            .into_iter()
            .map(|face| Face {
                vertices: face.vertices,
                uv: face.uv,
                material: face.material,
            })
            .collect(),
    };
    let edited = match req.operation {
        Operation::Inspect => {
            validate(&mesh, limits).map_err(|e| e.to_string())?;
            return serde_json::to_vec(&serde_json::json!({
                "vertices": mesh.positions.len(), "triangles": mesh.faces.len(),
            }))
            .map_err(|e| e.to_string());
        }
        Operation::Subdivide { levels } => subdivide(&mesh, levels, limits),
        Operation::SubdivideLoop { levels, creases } => {
            let result =
                subdivide_loop(&mesh, levels, &creases, limits).map_err(|e| e.to_string())?;
            return serde_json::to_vec(&LoopDocument {
                mesh: mesh_document(result.mesh),
                creases: result.creases,
            })
            .map_err(|e| e.to_string());
        }
        Operation::Sculpt {
            center,
            radius,
            displacement,
        } => sculpt(
            &mesh,
            Brush {
                center,
                radius,
                displacement,
            },
            limits,
        ),
    }
    .map_err(|e| e.to_string())?;
    serde_json::to_vec(&mesh_document(edited)).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct LoopDocument {
    mesh: MeshDocument,
    creases: Vec<[u32; 2]>,
}

fn mesh_document(edited: Mesh) -> MeshDocument {
    MeshDocument {
        positions: edited.positions,
        faces: edited
            .faces
            .into_iter()
            .map(|face| FaceDocument {
                vertices: face.vertices,
                uv: face.uv,
                material: face.material,
            })
            .collect(),
    }
}

#[cfg(all(feature = "web", target_arch = "wasm32"))]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = editMesh)]
pub fn edit_mesh_wasm(input: &[u8]) -> Result<Vec<u8>, wasm_bindgen::JsError> {
    edit_mesh_json(input).map_err(|e| wasm_bindgen::JsError::new(&e))
}
