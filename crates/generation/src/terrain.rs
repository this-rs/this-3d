//! Native terrain's actual Relief/Tile producer through the continuous gate.
//! No new relief, no SAT model and no substitute plane on refusal.
use crate::{
    StageRefusal,
    continuous::{ContinuousAdmitted, realize},
};
use this_3d_world::{
    chunks::ChunkKey,
    terrain_relief::{Relief, ReliefError, ReliefRecipe},
    terrain_source::TileField,
    terrain_tile::{HeightOrder, TerrainTile, TileError, TileRequest},
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Brief {
    pub recipe: ReliefRecipe,
    pub tile: TileRequest,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Refusal {
    Recipe(ReliefError),
    Tile(TileError),
    Measurement,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Receipt {
    pub key: ChunkKey,
    pub samples: usize,
    pub triangles: usize,
}

pub fn generate(
    brief: Brief,
) -> Result<ContinuousAdmitted<Brief, TerrainTile, Receipt>, StageRefusal<Refusal>> {
    generate_reusing(brief, TerrainTile::new())
}

/// Keep the tile's capacity on the streaming path. A rejected candidate
/// never becomes the output of the next call.
pub fn generate_reusing(
    brief: Brief,
    mut tile: TerrainTile,
) -> Result<ContinuousAdmitted<Brief, TerrainTile, Receipt>, StageRefusal<Refusal>> {
    realize(
        brief,
        move |b| {
            let result = (|| {
                let relief = Relief::new(b.recipe).map_err(Refusal::Recipe)?;
                tile.generate(&relief, b.tile).map_err(Refusal::Tile)?;
                Ok(tile)
            })();
            result.into()
        },
        measure,
    )
}

/// Replay the source samples on the global lattice, check *every* collider
/// height and oriented triangle. Normals/UVs are not silently assumed valid.
/// This qualifies shared mesh/heightfield geometry, not material or dynamics.
pub fn measure(b: &Brief, tile: &TerrainTile) -> Result<Receipt, Refusal> {
    let relief = Relief::new(b.recipe).map_err(Refusal::Recipe)?;
    measure_field(&relief, b.tile, tile)
}

pub(crate) fn measure_field(
    relief: &impl TileField,
    request: TileRequest,
    tile: &TerrainTile,
) -> Result<Receipt, Refusal> {
    let key = request.key(relief).map_err(Refusal::Tile)?;
    let c = tile.chunk();
    let n = key.grid.cells() as usize;
    let side = n + 1;
    let samples = side * side;
    let fail = Refusal::Measurement;
    if c.key != key
        || c.vertices.len() != samples
        || c.normals.len() != samples
        || c.uv.len() != samples
        || tile.heights().len() != samples
        || c.triangles.len() != n * n * 6
        || request.coarse_view != tile.coarse_view().is_some()
    {
        return Err(fail);
    }
    let size = key.grid.cell_size();
    for j in 0..side {
        for i in 0..side {
            let k = j * side + i;
            let gx = i64::from(key.coord.x) * n as i64 + i as i64;
            let gz = i64::from(key.coord.z) * n as i64 + j as i64;
            let (x, z) = (gx as f64 * size, gz as f64 * size);
            let sample = relief.height(x, z) as f32;
            let h = match request.height_order {
                HeightOrder::RowMajor => k,
                HeightOrder::ColumnMajor => i * side + j,
            };
            if c.vertices[k] != [x as f32, sample, z as f32]
                || tile.heights()[h] != sample
                || c.uv[k] != [gx as f32, gz as f32]
            {
                return Err(fail);
            }
            let normal = c.normals[k];
            if normal.iter().any(|v| !v.is_finite())
                || normal[1] <= 0.
                || (normal.iter().map(|x| x * x).sum::<f32>() - 1.).abs() > 1e-5
            {
                return Err(fail);
            }
            if i < n && j < n {
                let q = (j * n + i) * 6;
                let k = k as u32;
                let s = side as u32;
                if c.triangles[q..q + 6] != [k, k + s, k + 1, k + 1, k + s, k + s + 1] {
                    return Err(fail);
                }
            }
        }
    }
    Ok(Receipt {
        key,
        samples,
        triangles: n * n * 2,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Candidate, StageRefusal};
    fn brief() -> Brief {
        Brief {
            recipe: ReliefRecipe::default(),
            tile: TileRequest {
                x: -3,
                z: 2,
                cells: 16,
                cell_size: 2.,
                lod: 1,
                height_order: HeightOrder::ColumnMajor,
                coarse_view: true,
            },
        }
    }
    #[test]
    fn actual_main_terrain_admission_and_source_mismatch() {
        let b = brief();
        let accepted = generate(b).unwrap();
        assert_eq!(accepted.evidence().samples, 81);
        assert_eq!(accepted.evidence().triangles, 128);
        let changed = Brief {
            recipe: ReliefRecipe {
                seed: b.recipe.seed + 1,
                ..b.recipe
            },
            ..b
        };
        assert_eq!(
            measure(&changed, accepted.geometry()),
            Err(Refusal::Measurement)
        );
        let mut next = brief();
        next.tile.x += 1;
        let adjacent = generate(next).unwrap();
        let a = accepted.geometry().chunk();
        let z = adjacent.geometry().chunk();
        for j in 0..9 {
            assert_eq!(a.vertices[j * 9 + 8], z.vertices[j * 9]);
            assert_eq!(a.normals[j * 9 + 8], z.normals[j * 9]);
        }
    }
    #[test]
    fn native_tile_refusal_and_unknown_never_construct_fallback() {
        let mut b = brief();
        b.tile.lod = 7;
        assert!(matches!(
            generate(b),
            Err(StageRefusal::Construction(Refusal::Tile(TileError::Lod)))
        ));
        let result = realize(
            brief(),
            |_| Candidate::<TerrainTile, Refusal>::Unknown,
            |_, _| -> Result<(), Refusal> { panic!("UNKNOWN cannot be measured") },
        );
        assert!(matches!(result, Err(StageRefusal::Unknown)));
    }
}
