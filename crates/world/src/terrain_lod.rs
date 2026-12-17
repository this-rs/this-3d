//! View-only, boundary-preserving 2:1 decimation of regular terrain chunks.
use crate::chunks::TerrainChunk;
use alloc::vec::Vec;
use core::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TerrainViewLod {
    Fine,
    Coarse,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TerrainLodError {
    UnsupportedGrid,
    InvalidProjection,
}

impl fmt::Display for TerrainLodError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::UnsupportedGrid => "expected canonical even regular terrain grid",
            Self::InvalidProjection => "invalid terrain screen error parameters",
        })
    }
}
impl core::error::Error for TerrainLodError {}

#[derive(Clone, Debug, PartialEq)]
pub struct CoarseTerrainView {
    /// Alternate triangles into the exact original vertex buffers.
    pub triangles: Vec<u32>,
    /// Conservative vertical difference from the original fine surface, in metres.
    pub max_vertical_error: f64,
}

/// Choose from two renderer-neutral index buffers. For an orthographic camera,
/// viewport CSS pixels divided by visible vertical span is a usable screen
/// scale; perspective hosts must supply their own conservative scale.
/// A fractional hysteresis band is applied on both sides of the target.
pub fn select_terrain_view_lod(
    coarse_error_metres: f64,
    pixels_per_metre: f64,
    target_pixels: f64,
    hysteresis: f64,
    previous: TerrainViewLod,
) -> Result<TerrainViewLod, TerrainLodError> {
    let error = coarse_error_metres * pixels_per_metre;
    let band = target_pixels * (1.0 + hysteresis);
    if ![error, band].into_iter().all(f64::is_finite)
        || coarse_error_metres < 0.0
        || pixels_per_metre <= 0.0
        || target_pixels <= 0.0
        || !(0.0..=0.5).contains(&hysteresis)
    {
        return Err(TerrainLodError::InvalidProjection);
    }
    let threshold = match previous {
        TerrainViewLod::Fine => target_pixels * (1.0 - hysteresis),
        TerrainViewLod::Coarse => band,
    };
    Ok(if error <= threshold {
        TerrainViewLod::Coarse
    } else {
        TerrainViewLod::Fine
    })
}

/// Build a coarse view with every original boundary segment retained. The
/// adjacent chunk can independently choose fine or coarse; neither selection
/// alters the authoritative terrain mesh or collider.
pub fn build_coarse_terrain_view(
    chunk: &TerrainChunk,
) -> Result<CoarseTerrainView, TerrainLodError> {
    use TerrainLodError::UnsupportedGrid;
    let grid = chunk.key.grid;
    let n = grid.cells() as usize;
    let stride = n + 1;
    let vertices = stride * stride;
    let point = |x: usize, z: usize| (z * stride + x) as u32;
    if n < 4
        || n & 1 != 0
        || grid.check(chunk.key.coord).is_err()
        || chunk.vertices.len() != vertices
        || chunk.normals.len() != vertices
        || chunk.uv.len() != vertices
        || chunk.triangles.len() != n * n * 6
        || chunk
            .normals
            .iter()
            .flatten()
            .chain(chunk.uv.iter().flatten())
            .any(|x| !x.is_finite())
    {
        return Err(UnsupportedGrid);
    }
    let world = |tile: i32, k: usize| {
        ((i64::from(tile) * n as i64 + k as i64) as f64 * grid.cell_size()) as f32
    };
    let [tx, tz] = [chunk.key.coord.x, chunk.key.coord.z];
    for z in 0..=n {
        for x in 0..=n {
            let [px, y, pz] = chunk.vertices[point(x, z) as usize];
            if px != world(tx, x)
                || pz != world(tz, z)
                || !y.is_finite()
                || (x > 0 && px <= world(tx, x - 1))
                || (z > 0 && pz <= world(tz, z - 1))
            {
                return Err(UnsupportedGrid);
            }
            if x < n && z < n {
                let t = (z * n + x) * 6;
                let [a, b, c, d] = [
                    point(x, z),
                    point(x, z + 1),
                    point(x + 1, z + 1),
                    point(x + 1, z),
                ];
                if chunk.triangles[t..t + 6] != [a, b, d, d, b, c] {
                    return Err(UnsupportedGrid);
                }
            }
        }
    }

    let triangles_per_side = n / 2;
    let mut triangles = Vec::with_capacity(
        (2 * triangles_per_side * triangles_per_side + 12 * triangles_per_side - 8) * 3,
    );
    let mut max_vertical_error = 0.0_f64;
    let vertex = |x, z| chunk.vertices[point(x, z) as usize].map(f64::from);
    for z in (0..n).step_by(2) {
        for x in (0..n).step_by(2) {
            let a = point(x, z);
            let b = point(x, z + 2);
            let c = point(x + 2, z + 2);
            let d = point(x + 2, z);
            if x == 0 || z == 0 || x + 2 == n || z + 2 == n {
                // A centre fan sews the original single-cell exterior edges
                // to the two-cell interior edges without adding vertices.
                let mut rim = [0; 8];
                let mut count = 0;
                let mut push = |id| {
                    rim[count] = id;
                    count += 1;
                };
                push(a);
                if x == 0 {
                    push(point(x, z + 1));
                }
                push(b);
                if z + 2 == n {
                    push(point(x + 1, z + 2));
                }
                push(c);
                if x + 2 == n {
                    push(point(x + 2, z + 1));
                }
                push(d);
                if z == 0 {
                    push(point(x + 1, z));
                }
                let centre = point(x + 1, z + 1);
                for i in 0..count {
                    triangles.extend_from_slice(&[centre, rim[i], rim[(i + 1) % count]]);
                }
            } else {
                triangles.extend_from_slice(&[a, b, d, d, b, c]);
            }
            // Both triangulations interpolate the same affine reference plane.
            // Their residuals are convex combinations of residuals at the 3x3
            // points, hence the residual range bounds their vertical difference,
            // even where a fine triangle and the sewn fan intersect differently.
            let [x0, h0, z0] = vertex(x, z);
            let [x2, hx, _] = vertex(x + 2, z);
            let [_, hz, z2] = vertex(x, z + 2);
            let (mut low, mut high, mut scale) = (0.0_f64, 0.0_f64, 1.0_f64);
            for j in z..=z + 2 {
                for i in x..=x + 2 {
                    let [px, h, pz] = vertex(i, j);
                    let plane = h0
                        + (hx - h0) * ((px - x0) / (x2 - x0))
                        + (hz - h0) * ((pz - z0) / (z2 - z0));
                    let residual = h - plane;
                    low = low.min(residual);
                    high = high.max(residual);
                    scale = scale.max(h.abs()).max(plane.abs());
                }
            }
            max_vertical_error = max_vertical_error.max(high - low + 32.0 * f64::EPSILON * scale);
        }
    }
    Ok(CoarseTerrainView {
        triangles,
        max_vertical_error,
    })
}
