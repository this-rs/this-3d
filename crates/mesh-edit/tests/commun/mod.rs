#![allow(dead_code)]
use serde_json::Value;
use this_3d_mesh_edit::poly::{Erreur, Maillage, Plafonds, appliquer};

pub const LARGE: Plafonds = Plafonds {
    max_vertices: 200_000,
    max_faces: 400_000,
};

pub fn pile(ops: Value) -> Maillage {
    match appliquer(Maillage::default(), ops.as_array().unwrap(), LARGE) {
        Ok(r) => r.maillage,
        Err(e) => panic!("pile refusée : {}", e.motif),
    }
}

pub fn refus(ops: Value) -> Erreur {
    appliquer(Maillage::default(), ops.as_array().unwrap(), LARGE)
        .expect_err("la pile aurait dû être refusée")
}

/// Un volume : valide, fermé, tourné vers dehors.
pub fn volume_ferme(m: &Maillage) -> f64 {
    m.valider(LARGE).unwrap_or_else(|e| panic!("{}", e.motif));
    assert_eq!(m.ouvertures().unwrap(), 0, "le maillage devrait être fermé");
    let v = m.volume();
    assert!(v > 0.0, "volume {v} : les faces devraient regarder dehors");
    v
}

/// Sommets − arêtes + faces.
pub fn euler(m: &Maillage) -> i64 {
    m.positions.len() as i64 - m.aretes().len() as i64 + m.faces.len() as i64
}

pub fn proche(a: f64, b: f64, tol: f64) -> bool {
    (a - b).abs() <= tol
}
