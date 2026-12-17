//! Uniform-resolution terrain chunks, generated on demand into a bounded working set.
//!
//! Every vertex is derived from its *global* integer grid index, and every normal
//! from the same centred stencil over a one-cell halo, so two neighbouring chunks
//! hold bit-identical positions, normals and UVs along their shared border. That
//! holds as long as the [`HeightField`] returns the same value for the same input.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;
use core::fmt;

/// Largest global grid index magnitude, halo included. It keeps adjacent `f32`
/// positions distinct; far-from-origin rendering still needs a floating origin.
pub const GRID_LIMIT: i64 = 1 << 20;
pub const MAX_CELLS: u32 = 256;
pub const MAX_CHUNKS: usize = 4096;
pub const MAX_RADIUS: u32 = 31;
/// Maximum independent interest windows in one cache update.
pub const MAX_WINDOWS: usize = 16;
pub const MAX_HEIGHT: f64 = 1.0e12;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ChunkError {
    /// `cells`, `cell_size` or the chunk budget is outside its documented range.
    InvalidSpec,
    /// Too many windows, a non-finite centre or radius above [`MAX_RADIUS`].
    InvalidRequest,
    /// The requested square or its staging overlap exceeds a cache budget.
    Budget,
    /// A chunk coordinate leaves the supported grid.
    OutOfGrid,
    /// The height field returned a non-finite or out-of-range value.
    InvalidHeight { x: f64, z: f64 },
}

impl fmt::Display for ChunkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidSpec => f.write_str("invalid chunk grid specification"),
            Self::InvalidRequest => f.write_str("invalid chunk centre or radius"),
            Self::Budget => f.write_str("chunk budget exceeded"),
            Self::OutOfGrid => f.write_str("chunk coordinate exceeds the supported grid"),
            Self::InvalidHeight { x, z } => write!(f, "invalid terrain height at ({x}, {z})"),
        }
    }
}

impl core::error::Error for ChunkError {}

/// A deterministic height field in metres. Server and client must use the same
/// one: prefer `libm` over platform maths, and change
/// [`GridSpec::generator_version`] whenever its output changes.
pub trait HeightField {
    fn height(&self, x: f64, z: f64) -> f64;

    /// A stable identity of everything that shapes this field's output, such
    /// as a fingerprint of its settings. It is copied into [`ChunkKey::field`],
    /// so two fields that differ must not share a non-zero identity. `0`
    /// (the default) means "not identified": the host then tells fields
    /// apart with [`GridSpec::seed`] and [`GridSpec::generator_version`].
    fn identity(&self) -> u64 {
        0
    }
}

impl<F: Fn(f64, f64) -> f64> HeightField for F {
    fn height(&self, x: f64, z: f64) -> f64 {
        self(x, z)
    }
}

/// Everything that must match for two chunks to be the same data.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GridSpec {
    cells: u32,
    cell_size: f64,
    pub seed: u64,
    pub generator_version: u32,
}

impl GridSpec {
    /// `cells` per chunk side in `1..=256`, `cell_size` in metres in `0.001..=10000`.
    pub fn new(
        cells: u32,
        cell_size: f64,
        seed: u64,
        generator_version: u32,
    ) -> Result<Self, ChunkError> {
        if !(1..=MAX_CELLS).contains(&cells) || !(0.001..=10_000.0).contains(&cell_size) {
            return Err(ChunkError::InvalidSpec);
        }
        Ok(Self {
            cells,
            cell_size,
            seed,
            generator_version,
        })
    }

    pub fn cells(&self) -> u32 {
        self.cells
    }

    pub fn cell_size(&self) -> f64 {
        self.cell_size
    }

    /// Chunk side length in metres.
    pub fn width(&self) -> f64 {
        f64::from(self.cells) * self.cell_size
    }

    /// Requested payload bytes of one chunk's geometry buffers, excluding halo.
    pub fn chunk_bytes(&self) -> usize {
        let side = self.cells as usize + 1;
        let cells = self.cells as usize;
        side * side * (3 + 3 + 2) * size_of::<f32>() + cells * cells * 6 * size_of::<u32>()
    }

    /// Bytes in one temporary height stencil during chunk generation.
    /// No stencil is retained once the generated chunk has been staged.
    pub fn halo_bytes(&self) -> usize {
        let side = self.halo_side();
        side * side * size_of::<f64>()
    }

    fn halo_side(&self) -> usize {
        self.cells as usize + 3
    }

    /// Chunk containing a world-space point (floor, so negative points are right).
    pub fn chunk_at(&self, x: f64, z: f64) -> Result<ChunkCoord, ChunkError> {
        if !x.is_finite() || !z.is_finite() {
            return Err(ChunkError::InvalidRequest);
        }
        let width = self.width();
        let axis = |v: f64| {
            let index = libm::floor(v / width);
            if libm::fabs(index) > GRID_LIMIT as f64 {
                return Err(ChunkError::OutOfGrid);
            }
            Ok(index as i32)
        };
        let coord = ChunkCoord {
            x: axis(x)?,
            z: axis(z)?,
        };
        self.check(coord)?;
        Ok(coord)
    }

    pub(crate) fn check(&self, coord: ChunkCoord) -> Result<(), ChunkError> {
        let cells = i64::from(self.cells);
        for v in [coord.x, coord.z] {
            // Leaves one halo sample inside the limit.
            if (i64::from(v) * cells).abs() + cells + 1 > GRID_LIMIT {
                return Err(ChunkError::OutOfGrid);
            }
        }
        Ok(())
    }
}

/// Signed chunk coordinate; ordered by `z`, then `x` (row-major).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ChunkCoord {
    pub z: i32,
    pub x: i32,
}

impl ChunkCoord {
    pub fn new(x: i32, z: i32) -> Self {
        Self { x, z }
    }
}

/// Identity of chunk data: where it is and what generated it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChunkKey {
    pub coord: ChunkCoord,
    pub grid: GridSpec,
    /// [`HeightField::identity`] of the field that produced the heights.
    pub field: u64,
}

/// A portable text form, identical on every target:
/// `field:seed:generator_version:cells:cell_size:x:z`, where `field`, `seed`
/// and the IEEE-754 bits of `cell_size` are 16 lower-case hexadecimal digits.
/// Two keys are equal exactly when their texts are.
impl fmt::Display for ChunkKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let grid = &self.grid;
        write!(
            f,
            "{:016x}:{:016x}:{}:{}:{:016x}:{}:{}",
            self.field,
            grid.seed,
            grid.generator_version,
            grid.cells,
            grid.cell_size.to_bits(),
            self.coord.x,
            self.coord.z
        )
    }
}

/// Row-major buffers (`(cells + 1)²` vertices, upward winding), positions in
/// world metres, one UV tile per cell.
///
/// Each cell is two triangles split along the diagonal from `(i + 1, j)` to
/// `(i, j + 1)`. A Rapier or Parry height field built from the same heights
/// splits its cells the same way, so the rendered mesh and that collider are
/// the same surface inside every cell, not only at the vertices.
#[derive(Clone, Debug, PartialEq)]
pub struct TerrainChunk {
    pub key: ChunkKey,
    pub vertices: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uv: Vec<[f32; 2]>,
    pub triangles: Vec<u32>,
}

impl TerrainChunk {
    pub fn generate(
        grid: GridSpec,
        coord: ChunkCoord,
        field: &impl HeightField,
    ) -> Result<Self, ChunkError> {
        let mut chunk = Self {
            key: ChunkKey {
                coord,
                grid,
                field: 0,
            },
            vertices: Vec::new(),
            normals: Vec::new(),
            uv: Vec::new(),
            triangles: Vec::new(),
        };
        chunk.regenerate(grid, coord, field, &mut Vec::new())?;
        Ok(chunk)
    }

    /// [`Self::generate`] into this chunk's own buffers, with `halo` as the
    /// temporary height stencil. Once the buffers have grown to a grid's size,
    /// generating another chunk of that grid allocates nothing. The result is
    /// bit-identical to a fresh [`Self::generate`]. On error the key is
    /// unchanged and the four buffers are empty.
    pub fn regenerate(
        &mut self,
        grid: GridSpec,
        coord: ChunkCoord,
        field: &impl HeightField,
        halo: &mut Vec<f64>,
    ) -> Result<(), ChunkError> {
        let Self {
            key,
            vertices,
            normals,
            uv,
            triangles,
        } = self;
        vertices.clear();
        normals.clear();
        uv.clear();
        triangles.clear();
        halo.clear();
        grid.check(coord)?;
        let cells = i64::from(grid.cells);
        let size = grid.cell_size;
        let (gx, gz) = (i64::from(coord.x) * cells, i64::from(coord.z) * cells);
        let side = grid.cells as usize + 1;
        let stride = grid.halo_side();
        halo.reserve_exact(stride * stride);
        for j in -1..=cells + 1 {
            for i in -1..=cells + 1 {
                let (x, z) = ((gx + i) as f64 * size, (gz + j) as f64 * size);
                let h = field.height(x, z);
                if !h.is_finite() || libm::fabs(h) > MAX_HEIGHT {
                    return Err(ChunkError::InvalidHeight { x, z });
                }
                halo.push(h);
            }
        }
        let heights = halo.as_slice();
        vertices.reserve_exact(side * side);
        normals.reserve_exact(side * side);
        uv.reserve_exact(side * side);
        let cells = grid.cells as usize;
        triangles.reserve_exact(cells * cells * 6);
        for j in 0..side {
            for i in 0..side {
                let h = (j + 1) * stride + i + 1;
                let (wx, wz) = (gx + i as i64, gz + j as i64);
                vertices.push([
                    (wx as f64 * size) as f32,
                    heights[h] as f32,
                    (wz as f64 * size) as f32,
                ]);
                let nx = heights[h - 1] - heights[h + 1];
                let ny = 2.0 * size;
                let nz = heights[h - stride] - heights[h + stride];
                let length = libm::sqrt(nx * nx + ny * ny + nz * nz);
                normals.push([
                    (nx / length) as f32,
                    (ny / length) as f32,
                    (nz / length) as f32,
                ]);
                uv.push([wx as f32, wz as f32]);
                if i < cells && j < cells {
                    let n = (j * side + i) as u32;
                    let s = side as u32;
                    // Split along (i + 1, j)-(i, j + 1): the diagonal of a Rapier or
                    // Parry height field, so the mesh and that collider are one surface.
                    triangles.extend_from_slice(&[n, n + s, n + 1, n + 1, n + s, n + s + 1]);
                }
            }
        }
        *key = ChunkKey {
            coord,
            grid,
            field: field.identity(),
        };
        Ok(())
    }
}

/// What one [`TerrainChunks::update`] changed. Added chunks are read back with
/// [`TerrainChunks::get`]; evicted ones are handed to the caller.
#[derive(Debug, Default, PartialEq)]
pub struct ChunkDiff {
    pub added: Vec<ChunkCoord>,
    pub removed: Vec<TerrainChunk>,
}

/// Inclusive budgets for requested CPU buffer bytes, not allocator or process memory.
///
/// Chunk positions, normals, UVs and index buffers count towards both limits.
/// Staging also counts all old geometry, only the new chunks, and one temporary
/// height halo when generating. Reused chunks count once. Metadata, allocation
/// overhead, GPU buffers and evicted chunks the caller retains are not included.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TerrainByteLimits {
    pub max_resident_bytes: u64,
    pub max_staged_peak_bytes: u64,
}

/// One requested square, with a centre in metres and radius in chunks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TerrainWindow {
    pub x: f64,
    pub z: f64,
    pub radius: u32,
}

#[derive(Clone, Copy)]
struct WindowBounds {
    min: ChunkCoord,
    max: ChunkCoord,
}

impl WindowBounds {
    fn new(
        grid: GridSpec,
        TerrainWindow { x, z, radius }: TerrainWindow,
    ) -> Result<Self, ChunkError> {
        let center = grid.chunk_at(x, z)?;
        let r = radius as i32;
        let min = ChunkCoord::new(center.x - r, center.z - r);
        let max = ChunkCoord::new(center.x + r, center.z + r);
        grid.check(min)?;
        grid.check(max)?;
        Ok(Self { min, max })
    }

    fn coords(self) -> impl Iterator<Item = ChunkCoord> {
        (self.min.z..=self.max.z)
            .flat_map(move |z| (self.min.x..=self.max.x).map(move |x| ChunkCoord::new(x, z)))
    }

    fn contains(self, c: &ChunkCoord) -> bool {
        (self.min.x..=self.max.x).contains(&c.x) && (self.min.z..=self.max.z).contains(&c.z)
    }
}

/// A bounded synchronous working set around one or more points of interest.
#[derive(Debug)]
pub struct TerrainChunks {
    grid: GridSpec,
    max_chunks: usize,
    limits: Option<TerrainByteLimits>,
    resident: BTreeMap<ChunkCoord, TerrainChunk>,
}

impl TerrainChunks {
    /// `max_chunks` in `1..=4096`. It counts chunks, not bytes: see
    /// [`GridSpec::chunk_bytes`].
    pub fn new(grid: GridSpec, max_chunks: usize) -> Result<Self, ChunkError> {
        if !(1..=MAX_CHUNKS).contains(&max_chunks) {
            return Err(ChunkError::InvalidSpec);
        }
        Ok(Self {
            grid,
            max_chunks,
            limits: None,
            resident: BTreeMap::new(),
        })
    }

    /// Like the count-only constructor, with additional CPU buffer limits
    /// checked before the first height query of every update. Zero is a valid,
    /// deny-all cap.
    pub fn with_byte_limits(
        grid: GridSpec,
        max_chunks: usize,
        limits: TerrainByteLimits,
    ) -> Result<Self, ChunkError> {
        let mut chunks = Self::new(grid, max_chunks)?;
        chunks.limits = Some(limits);
        Ok(chunks)
    }

    /// CPU geometry bytes represented by the resident buffers, excluding halo.
    pub fn resident_bytes(&self) -> u64 {
        // At most MAX_CHUNKS times the fixed bounded, per-chunk byte size.
        self.resident.len() as u64 * self.grid.chunk_bytes() as u64
    }

    pub fn grid(&self) -> GridSpec {
        self.grid
    }

    pub fn len(&self) -> usize {
        self.resident.len()
    }

    pub fn is_empty(&self) -> bool {
        self.resident.is_empty()
    }

    pub fn get(&self, coord: ChunkCoord) -> Option<&TerrainChunk> {
        self.resident.get(&coord)
    }

    pub fn iter(&self) -> impl Iterator<Item = &TerrainChunk> {
        self.resident.values()
    }

    /// Keep exactly the square of chunks within `radius` of `(x, z)`.
    ///
    /// Atomic: on error nothing is added or evicted. New chunks are built before
    /// old ones are released. With byte limits, the full overlap is admitted
    /// before generation; the method never evicts first to satisfy a limit.
    /// The same field must be passed to every update of one cache.
    pub fn update(
        &mut self,
        x: f64,
        z: f64,
        radius: u32,
        field: &impl HeightField,
    ) -> Result<ChunkDiff, ChunkError> {
        if radius > MAX_RADIUS {
            return Err(ChunkError::InvalidRequest);
        }
        let side = 2 * radius as usize + 1;
        let target = side * side;
        if target > self.max_chunks {
            return Err(ChunkError::Budget);
        }
        let bounds = WindowBounds::new(self.grid, TerrainWindow { x, z, radius })?;
        self.update_selected(target, bounds.coords(), |c| bounds.contains(c), field)
    }

    /// Keep the deduplicated union of up to [`MAX_WINDOWS`] interest squares.
    ///
    /// The empty slice evicts all chunks. Input order and duplicates do not
    /// affect sample order or the diff; chunks are visited in row-major (z, x)
    /// order. Bounds and shared budgets are checked before calling the field.
    /// As with [`Self::update`], an error leaves the previous cache intact.
    pub fn update_windows(
        &mut self,
        windows: &[TerrainWindow],
        field: &impl HeightField,
    ) -> Result<ChunkDiff, ChunkError> {
        if windows.len() > MAX_WINDOWS
            || windows
                .iter()
                .any(|w| w.radius > MAX_RADIUS || !w.x.is_finite() || !w.z.is_finite())
        {
            return Err(ChunkError::InvalidRequest);
        }
        let bounds = windows
            .iter()
            .map(|w| WindowBounds::new(self.grid, *w))
            .collect::<Result<Vec<_>, _>>()?;
        let mut union = BTreeSet::new();
        for coord in bounds.into_iter().flat_map(WindowBounds::coords) {
            if union.len() == self.max_chunks && !union.contains(&coord) {
                return Err(ChunkError::Budget);
            }
            union.insert(coord);
        }
        self.update_selected(
            union.len(),
            union.iter().copied(),
            |c| union.contains(c),
            field,
        )
    }

    fn update_selected(
        &mut self,
        target: usize,
        coords: impl Iterator<Item = ChunkCoord>,
        wanted: impl Fn(&ChunkCoord) -> bool,
        field: &impl HeightField,
    ) -> Result<ChunkDiff, ChunkError> {
        if let Some(limits) = self.limits {
            let reused = self.resident.keys().filter(|c| wanted(c)).count();
            let missing = target - reused;
            // Do not multiply chunk counts at usize width: even valid grids can
            // exceed 4 GiB before the first allocation on a wasm32 target.
            let per_chunk = self.grid.chunk_bytes() as u64;
            let resident = (target as u64)
                .checked_mul(per_chunk)
                .ok_or(ChunkError::Budget)?;
            let halo = if missing == 0 {
                0
            } else {
                self.grid.halo_bytes() as u64
            };
            let staged_peak = (missing as u64)
                .checked_mul(per_chunk)
                .and_then(|bytes| bytes.checked_add(self.resident_bytes()))
                .and_then(|bytes| bytes.checked_add(halo))
                .ok_or(ChunkError::Budget)?;
            if resident > limits.max_resident_bytes || staged_peak > limits.max_staged_peak_bytes {
                return Err(ChunkError::Budget);
            }
        }
        let mut fresh = Vec::new();
        for coord in coords {
            if !self.resident.contains_key(&coord) {
                fresh.push(TerrainChunk::generate(self.grid, coord, field)?);
            }
        }
        let stale: Vec<_> = self
            .resident
            .keys()
            .filter(|c| !wanted(c))
            .copied()
            .collect();
        let mut diff = ChunkDiff::default();
        for coord in stale {
            diff.removed.extend(self.resident.remove(&coord));
        }
        for chunk in fresh {
            diff.added.push(chunk.key.coord);
            self.resident.insert(chunk.key.coord, chunk);
        }
        Ok(diff)
    }

    /// Release every resident chunk.
    pub fn clear(&mut self) -> Vec<TerrainChunk> {
        core::mem::take(&mut self.resident).into_values().collect()
    }
}
