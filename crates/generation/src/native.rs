//! Native topology and metric material admission. No substitute mesh math:
//! validate and triangulate with mesh-edit, replay its real metric chart oracle.
use this_3d_mesh_edit::{
    Limits, Mesh,
    poly::{
        Maillage,
        metric_uv::{self, FaceChart, Quality},
        surface::triangles_de,
        tri::to_mesh,
    },
};

/// Open terrain/cloth/skin patches must not be forced into artificial solids.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Topology {
    OrientableSurface,
    ClosedPositiveVolume,
}
#[derive(Clone, Debug, PartialEq)]
pub struct GeometryReceipt {
    pub edition: &'static str,
    pub vertices: usize,
    pub triangles: usize,
    pub boundary_edges: usize,
    pub signed_volume_m3: Option<f64>,
    pub metric_chart: Option<Quality>,
    pub topology: Topology,
}
/// Native topology admission at a declared granularity. This is not a
/// self-intersection, strength, collision or biological proof.
#[derive(Debug)]
pub struct PreparedMesh {
    triangles: Mesh,
    chart_tags: Option<Vec<FaceChart>>,
    receipt: GeometryReceipt,
}
impl PreparedMesh {
    pub fn triangles(&self) -> &Mesh {
        &self.triangles
    }
    pub fn chart_tags(&self) -> Option<&[FaceChart]> {
        self.chart_tags.as_deref()
    }
    pub fn receipt(&self) -> &GeometryReceipt {
        &self.receipt
    }
    pub fn into_components(self) -> (Mesh, Option<Vec<FaceChart>>, GeometryReceipt) {
        (self.triangles, self.chart_tags, self.receipt)
    }
}
fn prepare(mesh: &Maillage, topology: Topology, limits: Limits) -> Result<PreparedMesh, String> {
    mesh.valider(limits).map_err(|e| e.to_string())?;
    let boundary_edges = mesh.ouvertures().map_err(|e| e.to_string())?;
    let signed_volume_m3 = if boundary_edges == 0 {
        Some(mesh.volume())
    } else {
        None
    };
    if matches!(topology, Topology::ClosedPositiveVolume)
        && signed_volume_m3.is_none_or(|v| !v.is_finite() || v <= 0.)
    {
        return Err("unclosed or reversed native solid".into());
    }
    let triangles = to_mesh(mesh);
    this_3d_mesh_edit::validate(&triangles, limits).map_err(|e| e.to_string())?;
    let receipt = GeometryReceipt {
        edition: "native-geometry/1",
        vertices: triangles.positions.len(),
        triangles: triangles.faces.len(),
        boundary_edges,
        signed_volume_m3,
        metric_chart: None,
        topology,
    };
    Ok(PreparedMesh {
        triangles,
        chart_tags: None,
        receipt,
    })
}
/// For untextured, nonmetric or independently authored material data. Never
/// incorrectly reports metric charts merely because some UV attributes exist.
pub fn admit_mesh(
    mesh: &Maillage,
    topology: Topology,
    limits: Limits,
) -> Result<PreparedMesh, String> {
    prepare(mesh, topology, limits)
}
/// Replays native per-corner metric chart quality over actual triangulation.
/// The original face tag follows every triangle. No UVs or vertices are changed.
/// Grain physics, periodic texture content and material-layer composition are
/// separate from this metric distortion measurement.
pub fn admit_metric_mesh(
    mesh: &Maillage,
    charts: &[FaceChart],
    claimed: Quality,
    topology: Topology,
    limits: Limits,
) -> Result<PreparedMesh, String> {
    let mut admitted = prepare(mesh, topology, limits)?;
    if charts.len() != mesh.faces.len() {
        return Err("native material chart face mismatch".into());
    }
    let mut tags = Vec::new();
    for (face, &tag) in mesh.faces.iter().zip(charts) {
        if tag.wrap_m.is_some_and(|v| !v.is_finite() || v <= 0.) {
            return Err("invalid metric wrap period".into());
        }
        let count = triangles_de(&mesh.points(face)).len();
        if count != face.sommets.len() - 2 {
            return Err("incomplete charted polygon triangulation".into());
        }
        tags.extend(std::iter::repeat_n(tag, count));
    }
    if tags.len() != admitted.triangles.faces.len() {
        return Err("native material chart triangle mismatch".into());
    }
    let mut quality = Quality {
        minimum: f64::INFINITY,
        maximum: 0.,
    };
    for face in &admitted.triangles.faces {
        let uv = face.uv.ok_or("native chart was lost in triangulation")?;
        let p = face
            .vertices
            .map(|i| admitted.triangles.positions[i as usize]);
        let q = metric_uv::triangle_quality(p, uv)?;
        quality.minimum = quality.minimum.min(q.minimum);
        quality.maximum = quality.maximum.max(q.maximum);
    }
    if quality != claimed {
        return Err("metric chart receipt differs from actual native triangles".into());
    }
    admitted.receipt.metric_chart = Some(quality);
    admitted.chart_tags = Some(tags);
    Ok(admitted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use this_3d_mesh_edit::poly::primitives::{balayage, cercle};
    #[test]
    fn native_sweep_metric_receipt_replayed_and_mismatch_refused() {
        let path = [[0., 0., 0.], [0.01, 0.2, 0.], [0.04, 0.4, 0.]];
        let mut actual =
            balayage(&cercle(0.04, 16), &path, &[1., 0.95, 0.9], 0., false, true).unwrap();
        let (tags, quality) = metric_uv::sweep(&mut actual, 16).unwrap();
        let checked = admit_metric_mesh(
            &actual,
            &tags,
            quality,
            Topology::ClosedPositiveVolume,
            Limits::default(),
        )
        .unwrap();
        assert_eq!(checked.receipt().metric_chart, Some(quality));
        assert_eq!(checked.receipt().boundary_edges, 0);
        assert_eq!(
            checked.chart_tags().unwrap().len(),
            checked.triangles().faces.len()
        );
        let forged = Quality {
            minimum: quality.minimum + 0.001,
            maximum: quality.maximum,
        };
        assert!(
            admit_metric_mesh(
                &actual,
                &tags,
                forged,
                Topology::ClosedPositiveVolume,
                Limits::default()
            )
            .is_err()
        );
        let mut bad = actual.clone();
        let uv = bad.faces[0].uv.as_mut().unwrap();
        for v in uv {
            *v = [0., 0.];
        }
        assert!(
            admit_metric_mesh(
                &bad,
                &tags,
                quality,
                Topology::ClosedPositiveVolume,
                Limits::default()
            )
            .is_err()
        );
    }
}
