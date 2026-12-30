//! C ABI of the terrain tile kernel, for one standalone, unshared WASM
//! instance (`wasm/build.sh --terrain`). One recipe and one tile at a time;
//! every pointer expires at the next call. `web/src/terrain.js` is the only
//! supported caller: it copies each buffer out before returning.

extern crate std;

use crate::chunks::{ChunkKey, HeightField};
use crate::terrain_relief::{RECIPE_RANGES, Relief, ReliefError, ReliefRecipe};
use crate::terrain_source::TerrainField;
use crate::terrain_tile::{HeightOrder, TerrainTile, TileError, TileRequest};
use core::fmt::Write;
use std::cell::RefCell;
use std::string::String;

/// The eleven numbers of [`RECIPE_RANGES`], in that order, then `octaves`.
const RECIPE_SLOTS: usize = RECIPE_RANGES.len() + 1;

struct State {
    input: [f64; RECIPE_SLOTS],
    relief: Option<TerrainField>,
    tile: TerrainTile,
    key: String,
    error: String,
}

std::thread_local! {
    static STATE: RefCell<State> = RefCell::new(State {
        input: [0.0; RECIPE_SLOTS],
        relief: None,
        tile: TerrainTile::new(),
        key: String::new(),
        error: String::new(),
    });
}

fn with<T>(run: impl FnOnce(&mut State) -> T) -> T {
    STATE.with(|state| run(&mut state.borrow_mut()))
}

/// Records the outcome: `1` and the key, or `0` and the reason.
fn settle(state: &mut State, result: Option<Result<ChunkKey, TileError>>) -> u32 {
    state.error.clear();
    state.key.clear();
    let _ = match result {
        Some(Ok(key)) => return write!(state.key, "{key}").is_ok() as u32,
        Some(Err(why)) => write!(state.error, "{why}"),
        None => state.error.write_str("no terrain recipe is set"),
    };
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_abi() -> u32 {
    1
}

/// Twelve `f64` slots the caller fills before [`terrain_set_recipe`].
#[unsafe(no_mangle)]
pub extern "C" fn terrain_recipe() -> *mut f64 {
    with(|state| state.input.as_mut_ptr())
}

/// Validates the slots and makes the recipe current. Returns `1`, or `0`
/// with a message that names the field.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_set_recipe(seed: u64) -> u32 {
    with(|state| {
        state.relief = None;
        state.error.clear();
        let v = state.input;
        let octaves = v[11];
        let relief = if (octaves as u32) as f64 == octaves {
            Relief::new(ReliefRecipe {
                seed,
                base: v[0],
                amplitude: v[1],
                wavelength: v[2],
                lacunarity: v[3],
                gain: v[4],
                ridge: v[5],
                terrace_step: v[6],
                terrace_strength: v[7],
                cliff_height: v[8],
                cliff_wavelength: v[9],
                cliff_sharpness: v[10],
                octaves: octaves as u32,
            })
        } else {
            Err(ReliefError::InvalidField("octaves"))
        };
        match relief {
            Ok(relief) => {
                state.relief = Some(TerrainField::Recipe(relief));
                1
            }
            Err(why) => {
                let _ = write!(state.error, "{why}");
                0
            }
        }
    })
}

/// Select the planetary sampler in the same worker. Refusal also clears
/// the previous source, so a failed relocation cannot reuse the old site.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_set_nadir(latitude: f64, longitude: f64) -> u32 {
    with(|state| {
        state.error.clear();
        match TerrainField::nadir(latitude, longitude) {
            Ok(field) => {
                state.relief = Some(field);
                1
            }
            Err(why) => {
                state.relief = None;
                let _ = write!(state.error, "{why}");
                0
            }
        }
    })
}

/// Fingerprint of the current recipe, `0` without one.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_fingerprint() -> u64 {
    with(|state| state.relief.map_or(0, |relief| relief.identity()))
}

pub fn request(x: i32, z: i32, cells: u32, cell_size: f64, lod: u32, flags: u32) -> TileRequest {
    TileRequest {
        x,
        z,
        cells,
        cell_size,
        lod,
        height_order: if flags & 1 == 0 {
            HeightOrder::RowMajor
        } else {
            HeightOrder::ColumnMajor
        },
        coarse_view: flags & 2 != 0,
    }
}

/// Validates a request and writes its key, without generating the tile.
/// `flags`: bit 0 column-major heights, bit 1 coarse view.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_tile_key(
    x: i32,
    z: i32,
    cells: u32,
    cell_size: f64,
    lod: u32,
    flags: u32,
) -> u32 {
    with(|state| {
        let relief = state.relief;
        let result = relief.map(|relief| request(x, z, cells, cell_size, lod, flags).key(&relief));
        settle(state, result)
    })
}

/// Bridge for a domain that qualifies the actual tile before exposing it
/// through this same ABI. A refusal clears the previous result, including
/// the key. Passing ownership lets the producer reuse the tile's buffers.
pub fn generate_checked<E: core::fmt::Display>(
    solve: impl FnOnce(TerrainField, TerrainTile) -> Result<(TerrainTile, ChunkKey), E>,
) -> u32 {
    with(|state| {
        let buffers = core::mem::take(&mut state.tile);
        let Some(relief) = state.relief else {
            return settle(state, None);
        };
        match solve(relief, buffers) {
            Ok((tile, key)) => {
                state.tile = tile;
                settle(state, Some(Ok(key)))
            }
            Err(why) => {
                state.key.clear();
                state.error.clear();
                let _ = write!(state.error, "{why}");
                0
            }
        }
    })
}

/// Generates the tile into the instance buffers. Returns `1`, or `0` with a
/// message; the buffers are then empty.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_generate(
    x: i32,
    z: i32,
    cells: u32,
    cell_size: f64,
    lod: u32,
    flags: u32,
) -> u32 {
    with(|state| {
        let request = request(x, z, cells, cell_size, lod, flags);
        let relief = state.relief;
        let result = relief.map(|relief| state.tile.generate(&relief, request));
        settle(state, result)
    })
}

macro_rules! text {
    ($ptr:ident, $len:ident, $field:ident) => {
        #[unsafe(no_mangle)]
        pub extern "C" fn $ptr() -> *const u8 {
            with(|state| state.$field.as_ptr())
        }
        #[unsafe(no_mangle)]
        pub extern "C" fn $len() -> usize {
            with(|state| state.$field.len())
        }
    };
}
text!(terrain_key, terrain_key_len, key);
text!(terrain_error, terrain_error_len, error);

macro_rules! buffer {
    ($ptr:ident, $len:ident, $t:ty, $slice:expr) => {
        #[unsafe(no_mangle)]
        pub extern "C" fn $ptr() -> *const $t {
            with(|state| $slice(&state.tile).as_ptr().cast())
        }
        /// Number of scalars behind the pointer.
        #[unsafe(no_mangle)]
        pub extern "C" fn $len() -> usize {
            with(|state| size_of_val($slice(&state.tile)) / size_of::<$t>())
        }
    };
}
fn positions(tile: &TerrainTile) -> &[[f32; 3]] {
    &tile.chunk().vertices
}
fn normals(tile: &TerrainTile) -> &[[f32; 3]] {
    &tile.chunk().normals
}
fn indices(tile: &TerrainTile) -> &[u32] {
    &tile.chunk().triangles
}
buffer!(terrain_positions, terrain_positions_len, f32, positions);
buffer!(terrain_normals, terrain_normals_len, f32, normals);
buffer!(terrain_indices, terrain_indices_len, u32, indices);
buffer!(
    terrain_heights,
    terrain_heights_len,
    f32,
    TerrainTile::heights
);

fn coarse(tile: &TerrainTile) -> &[u32] {
    tile.coarse_view().map_or(&[], |view| &view.triangles)
}
buffer!(
    terrain_coarse_indices,
    terrain_coarse_indices_len,
    u32,
    coarse
);

/// Conservative vertical error of the coarse view, in metres; `0` without one.
#[unsafe(no_mangle)]
pub extern "C" fn terrain_coarse_error() -> f64 {
    with(|state| {
        state
            .tile
            .coarse_view()
            .map_or(0.0, |view| view.max_vertical_error)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_min_height() -> f32 {
    with(|state| state.tile.height_range().0)
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_max_height() -> f32 {
    with(|state| state.tile.height_range().1)
}
