//! Shared height sources for streaming, terrain probes and generation.
//! A Nadir tile keeps metre coordinates close to the observer. Its named
//! datum is the altitude at the origin on land and sea level offshore.
use crate::{
    chunks::{ChunkError, GridSpec, HeightField},
    terrain_relief::{RELIEF_VERSION, Relief, ReliefError},
};
use this_3d::planet::{self, Detail, Math};

pub trait TileField: HeightField {
    fn grid(&self, cells: u32, step: f64) -> Result<GridSpec, ChunkError>;
}

impl TileField for Relief {
    fn grid(&self, cells: u32, step: f64) -> Result<GridSpec, ChunkError> {
        GridSpec::new(cells, step, self.recipe().seed, RELIEF_VERSION)
    }
}

// Use the same scalar library on native targets and on wasm32. No JS
// callback and no platform trig approximation in a replayed height field.
struct Scalar;
impl Math for Scalar {
    fn sin(x: f64) -> f64 {
        libm::sin(x)
    }
    fn sqrt(x: f64) -> f64 {
        libm::sqrt(x)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NadirPatch {
    basis: [f64; 4],
    datum: f64,
    key: u64,
}

impl NadirPatch {
    pub fn new(latitude: f64, longitude: f64) -> Result<Self, ReliefError> {
        if !(-90.0..=90.0).contains(&latitude) {
            return Err(ReliefError::InvalidField("latitude"));
        }
        if !(-180.0..=180.0).contains(&longitude) {
            return Err(ReliefError::InvalidField("longitude"));
        }
        let (a, b) = (latitude.to_radians(), longitude.to_radians());
        let basis = [libm::cos(a), libm::sin(a), libm::sin(b), libm::cos(b)];
        let datum = planet::sample::<Scalar>(0.0, 0.0, basis, Detail::Fine).max(0.0);
        let mut key = 0xcbf2_9ce4_8422_2325_u64;
        for value in [latitude, longitude] {
            for byte in (value + 0.0).to_le_bytes() {
                key = (key ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
            }
        }
        Ok(Self {
            basis,
            datum,
            key: key.max(1),
        })
    }

    pub fn datum(&self) -> f64 {
        self.datum
    }
}

// One per worker or game, never one per sample. Keep the larger procedural
// recipe inline to preserve the tile ABI's allocation-free steady state.
#[derive(Clone, Copy, Debug, PartialEq)]
#[allow(clippy::large_enum_variant)]
pub enum TerrainField {
    Recipe(Relief),
    Nadir(NadirPatch),
}

impl TerrainField {
    pub fn nadir(latitude: f64, longitude: f64) -> Result<Self, ReliefError> {
        NadirPatch::new(latitude, longitude).map(Self::Nadir)
    }
    pub fn sample(&self, x: f64, z: f64) -> f64 {
        match self {
            Self::Recipe(r) => r.sample(x, z),
            Self::Nadir(p) => planet::sample::<Scalar>(x, z, p.basis, Detail::Fine) - p.datum,
        }
    }
}

impl HeightField for TerrainField {
    fn height(&self, x: f64, z: f64) -> f64 {
        self.sample(x, z)
    }
    fn identity(&self) -> u64 {
        match self {
            Self::Recipe(r) => r.identity(),
            Self::Nadir(p) => p.key,
        }
    }
}

impl TileField for TerrainField {
    fn grid(&self, cells: u32, step: f64) -> Result<GridSpec, ChunkError> {
        match self {
            Self::Recipe(r) => r.grid(cells, step),
            // Separate cache namespace for the planetary sampler.
            Self::Nadir(_) => GridSpec::new(cells, step, 0, 0x4e41_4401),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terrain_relief::ReliefRecipe;
    use crate::terrain_tile::{HeightOrder, TerrainTile, TileRequest};

    #[test]
    fn terrain_tiles_and_landing_site_share_the_camera_datum() {
        let custom = TerrainField::Recipe(Relief::new(ReliefRecipe::default()).unwrap());
        let request = TileRequest {
            x: 0,
            z: -1,
            cells: 32,
            cell_size: 0.5,
            lod: 0,
            height_order: HeightOrder::ColumnMajor,
            coarse_view: true,
        };
        let mut tile = TerrainTile::new();
        let authored = tile.generate(&custom, request).unwrap();
        for (lat, lon, height_at_origin, height_at_trail) in [
            (0., 0., 4.175622570341453, 2.8260527527093444),
            (31., 20., 2084.8744981879045, 2086.774199571173),
            (-50., -45., -1574.2369641843795, -1574.312103349179),
        ] {
            let field = TerrainField::nadir(lat, lon).unwrap();
            let key = tile.generate(&field, request).unwrap();
            assert_ne!(authored, key);
            let datum = f64::max(0., height_at_origin);
            assert_eq!(
                field.sample(0., 0.) as f32,
                (height_at_origin - datum) as f32
            );
            assert_eq!(tile.heights()[4], (height_at_trail - datum) as f32);
            assert_eq!(tile.chunk().vertices[33 * 4][1], tile.heights()[4]);
        }
    }
}
