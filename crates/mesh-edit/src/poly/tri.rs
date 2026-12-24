//! Le pont entre le maillage triangulaire du moteur (`crate::Mesh`) et le maillage polygonal :
//! un seul modèle d'édition (le polygonal), le triangulaire en est le cas particulier.
//! Les uv par coin et la matière passent ; la matière absente vaut 0 (et 0 ressort absente).

use crate::poly::attrs::Attributes;
use crate::poly::geo;
use crate::poly::{Code, Erreur, Face, Maillage, Plafonds, Res};
use crate::{Mesh, Scheme};
use std::collections::BTreeSet;

pub fn from_mesh(mesh: &Mesh) -> Res<Maillage> {
    let mut m = Maillage {
        positions: mesh.positions.clone(),
        ..Default::default()
    };
    for (i, f) in mesh.faces.iter().enumerate() {
        let matiere = match f.material {
            None => 0,
            Some(x) => u16::try_from(x).map_err(|_| Erreur::de(Code::Parametre, format!("la face n° {i} a la matière {x} : un groupe de matière tient sur 16 bits (0 à 65535)")))?,
        };
        m.faces.push(Face {
            sommets: f.vertices.to_vec(),
            uv: f.uv.map(|uv| uv.to_vec()),
            matiere,
            marques: 0,
        });
    }
    Ok(m)
}

/// Les triangles du maillage (les polygones sont triangulés par oreilles).
pub fn to_mesh(m: &Maillage) -> Mesh {
    let mut faces = Vec::with_capacity(m.triangles());
    for f in &m.faces {
        let points: Vec<geo::V> = m.points(f);
        for t in crate::poly::surface::triangles_de(&points) {
            faces.push(crate::Face {
                vertices: t.map(|k| f.sommets[k]),
                uv: f.uv.as_ref().map(|uv| t.map(|k| uv[k])),
                material: (f.matiere != 0).then_some(f.matiere as u32),
            });
        }
    }
    Mesh {
        positions: m.positions.clone(),
        faces,
    }
}

/// Subdivision triangulaire du moteur appliquée au maillage polygonal : `loop_` (Loop, arêtes
/// vives respectées) ou milieu d'arête. Les polygones sont triangulés d'abord. Les arêtes vives
/// se transmettent à leurs deux moitiés, et ce que les sommets portent suit la règle de leur place.
pub fn subdivide_triangles(
    m: &Maillage,
    levels: u32,
    loop_: bool,
    limits: Plafonds,
) -> Res<Maillage> {
    let mesh = to_mesh(m);
    let mut vives: BTreeSet<_> = m.vives.keys().copied().collect();
    let scheme = if loop_ {
        Scheme::Loop
    } else {
        // Une marque sans arête ne change rien à des milieux.
        let aretes = m.aretes();
        vives.retain(|e| aretes.binary_search(e).is_ok());
        Scheme::Middle
    };
    let mut attrs = Attributes {
        normals: None,
        ..m.attrs.clone()
    };
    let (mesh, vives) = crate::refine(&mesh, levels, limits, scheme, vives, |level| {
        attrs = attrs.carried(level);
    })?;
    let mut out = from_mesh(&mesh)?;
    out.vives = vives
        .into_iter()
        .map(|e| (e, crate::poly::VIVE_INFINIE))
        .collect();
    out.attrs = attrs;
    Ok(out)
}
