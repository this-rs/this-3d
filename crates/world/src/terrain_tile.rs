//! One tile of a procedural relief, in buffers a renderer and a physics
//! engine can take as they are.
//!
//! A tile is a [`TerrainChunk`] of a [`Relief`]: same lattice, same bits. This
//! module adds what a streaming host needs around it: a level of detail, the
//! heights alone for a height-field collider, validation that names the
//! offending input, and buffers that are reused from one tile to the next.

use crate::chunks::{ChunkCoord, ChunkError, ChunkKey, GridSpec, MAX_CELLS, TerrainChunk};
use crate::terrain_lod::{CoarseTerrainView, build_coarse_terrain_view};
use crate::terrain_relief::{MAX_COORDINATE, RELIEF_VERSION, Relief};
use alloc::vec::Vec;
use core::fmt;

/// Coarsest level of detail: one sample kept out of `2^8` along each axis.
pub const MAX_LOD: u32 = 8;

/// Which tile to generate. `cells` and `cell_size` describe level 0; every
/// level covers the same square of `cells × cell_size` metres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TileRequest {
    /// Tile coordinate: the tile spans `x × width .. (x + 1) × width` metres.
    pub x: i32,
    pub z: i32,
    /// Cells per side at level 0, `1..=256`, a multiple of `2^lod`.
    pub cells: u32,
    /// Cell side at level 0, in metres, `0.001..=10000`.
    pub cell_size: f64,
    /// `0` is full detail; level `n` keeps one sample out of `2^n` per axis,
    /// `0..=`[`MAX_LOD`].
    pub lod: u32,
    /// Order of [`TerrainTile::heights`].
    pub height_order: HeightOrder,
    /// Also build the seam-preserving 2:1 index buffer of
    /// [`terrain_lod`](crate::terrain_lod).
    pub coarse_view: bool,
}

/// Memory order of the heights handed to a collider.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum HeightOrder {
    /// Index `j × side + i` for the sample `i` steps along `+x` and `j` along
    /// `+z`: the order of the vertices.
    #[default]
    RowMajor,
    /// Index `i × side + j`: a column-major matrix whose rows run along `+z`,
    /// as Rapier and Parry height fields expect.
    ColumnMajor,
}

/// Why a tile was refused. Every message names the input to correct.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TileError {
    /// `cells` is outside `1..=256`.
    Cells,
    /// `cell_size` is not finite or outside `0.001..=10000` metres.
    CellSize,
    /// `lod` is above [`MAX_LOD`], `cells` is not a multiple of `2^lod`, or
    /// the cell side of that level exceeds 10,000 metres.
    Lod,
    /// The tile coordinate leaves the supported lattice, or the tile reaches
    /// beyond the ±1e9 m a relief accepts.
    Coordinate,
    /// A coarse view needs an even number of at least four cells at this level.
    CoarseView,
    /// The kernel refused the chunk; not reachable with a valid [`Relief`].
    Chunk(ChunkError),
}

impl fmt::Display for TileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cells => f.write_str("tile `cells` must be an integer in 1..=256"),
            Self::CellSize => f.write_str("tile `cellSize` must be in 0.001..=10000 metres"),
            Self::Lod => f.write_str(
                "tile `lod` must be in 0..=8, `cells` a multiple of 2^lod, and cellSize × 2^lod at most 10000 metres",
            ),
            Self::Coordinate => f.write_str(
                "tile `x`/`z` out of range: |coordinate| × cells + cells + 1 must not exceed 1048576, and the tile must stay within ±1e9 metres",
            ),
            Self::CoarseView => f.write_str(
                "tile `coarseView` needs an even number of at least 4 cells at the requested lod",
            ),
            Self::Chunk(error) => write!(f, "terrain kernel: {error}"),
        }
    }
}

impl core::error::Error for TileError {}

impl TileRequest {
    /// The key the generated tile will carry, without generating it. Two
    /// requests name the same data exactly when their keys are equal: level
    /// `n` of a `cells`/`cell_size` tile is the level 0 of a
    /// `cells / 2^n`, `cell_size × 2^n` tile and shares its key.
    pub fn key(&self, relief: &Relief) -> Result<ChunkKey, TileError> {
        if !(1..=MAX_CELLS).contains(&self.cells) {
            return Err(TileError::Cells);
        }
        let base =
            GridSpec::new(self.cells, self.cell_size, 0, 0).map_err(|_| TileError::CellSize)?;
        if self.lod > MAX_LOD || !self.cells.is_multiple_of(1 << self.lod) {
            return Err(TileError::Lod);
        }
        // A power-of-two factor is exact: level samples are level-0 samples.
        let size = self.cell_size * f64::from(1u32 << self.lod);
        let recipe = relief.recipe();
        let grid = GridSpec::new(self.cells >> self.lod, size, recipe.seed, RELIEF_VERSION)
            .map_err(|_| TileError::Lod)?;
        let coord = ChunkCoord::new(self.x, self.z);
        let reach = |v: i32| (f64::from(v).abs() + 1.0) * base.width() + size;
        if base.check(coord).is_err()
            || reach(self.x) > MAX_COORDINATE
            || reach(self.z) > MAX_COORDINATE
        {
            return Err(TileError::Coordinate);
        }
        let cells = grid.cells();
        if self.coarse_view && (cells < 4 || !cells.is_multiple_of(2)) {
            return Err(TileError::CoarseView);
        }
        Ok(ChunkKey {
            coord,
            grid,
            field: recipe.fingerprint(),
        })
    }
}

/// The buffers of one tile. Keep one per thread and call
/// [`Self::generate`] for every tile: once grown to a tile size, generating
/// another tile of that size allocates nothing (a coarse view allocates its
/// own index buffer).
#[derive(Clone, Debug)]
pub struct TerrainTile {
    chunk: TerrainChunk,
    heights: Vec<f32>,
    halo: Vec<f64>,
    coarse: Option<CoarseTerrainView>,
    range: (f32, f32),
}

impl Default for TerrainTile {
    fn default() -> Self {
        Self::new()
    }
}

impl TerrainTile {
    /// An empty tile; it allocates on the first [`Self::generate`].
    pub fn new() -> Self {
        Self {
            chunk: TerrainChunk {
                key: ChunkKey {
                    coord: ChunkCoord::default(),
                    grid: GridSpec::new(1, 1.0, 0, 0).expect("valid placeholder grid"),
                    field: 0,
                },
                vertices: Vec::new(),
                normals: Vec::new(),
                uv: Vec::new(),
                triangles: Vec::new(),
            },
            heights: Vec::new(),
            halo: Vec::new(),
            coarse: None,
            range: (0.0, 0.0),
        }
    }

    /// Replaces the content with the requested tile. On error every buffer is
    /// empty.
    pub fn generate(
        &mut self,
        relief: &Relief,
        request: TileRequest,
    ) -> Result<ChunkKey, TileError> {
        self.heights.clear();
        self.coarse = None;
        let key = match request.key(relief) {
            Ok(key) => key,
            Err(error) => {
                self.clear();
                return Err(error);
            }
        };
        self.chunk
            .regenerate(key.grid, key.coord, relief, &mut self.halo)
            .map_err(|error| {
                self.range = (0.0, 0.0);
                TileError::Chunk(error)
            })?;
        debug_assert!(self.chunk.key == key);
        let side = key.grid.cells() as usize + 1;
        let vertices = &self.chunk.vertices;
        self.heights.reserve_exact(side * side);
        let (mut low, mut high) = (f32::INFINITY, f32::NEG_INFINITY);
        for n in 0..side * side {
            let index = match request.height_order {
                HeightOrder::RowMajor => n,
                HeightOrder::ColumnMajor => (n % side) * side + n / side,
            };
            let h = vertices[index][1];
            (low, high) = (low.min(h), high.max(h));
            self.heights.push(h);
        }
        self.range = (low, high);
        if request.coarse_view {
            match build_coarse_terrain_view(&self.chunk) {
                Ok(view) => self.coarse = Some(view),
                Err(_) => {
                    self.clear();
                    return Err(TileError::CoarseView);
                }
            }
        }
        Ok(key)
    }

    fn clear(&mut self) {
        self.chunk.vertices.clear();
        self.chunk.normals.clear();
        self.chunk.uv.clear();
        self.chunk.triangles.clear();
        self.heights.clear();
        self.coarse = None;
        self.range = (0.0, 0.0);
    }

    /// The underlying chunk: key, world-space positions, unit normals, UVs
    /// and upward-wound triangles, row-major.
    pub fn chunk(&self) -> &TerrainChunk {
        &self.chunk
    }

    /// The `y` of every vertex, `(cells + 1)²` values in the requested order.
    pub fn heights(&self) -> &[f32] {
        &self.heights
    }

    /// Lowest and highest height of the tile, in metres.
    pub fn height_range(&self) -> (f32, f32) {
        self.range
    }

    /// The seam-preserving coarse index buffer, when it was requested.
    pub fn coarse_view(&self) -> Option<&CoarseTerrainView> {
        self.coarse.as_ref()
    }

    /// FNV-1a over the little-endian bytes of the positions, the normals, the
    /// triangle indices and the heights, in that order. A host can compare it
    /// across targets or machines; the web test suite pins the same value as
    /// the native one.
    pub fn digest(&self) -> u64 {
        let mut hash = 0xCBF2_9CE4_8422_2325_u64;
        let mut feed = |word: u32| {
            for byte in word.to_le_bytes() {
                hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01B3);
            }
        };
        let floats = self.chunk.vertices.iter().chain(&self.chunk.normals);
        floats.flatten().for_each(|v| feed(v.to_bits()));
        self.chunk.triangles.iter().for_each(|i| feed(*i));
        self.heights.iter().for_each(|h| feed(h.to_bits()));
        hash
    }
}
