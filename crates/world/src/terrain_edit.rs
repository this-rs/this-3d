//! Deterministic edits to height samples on a chunk grid. No cache or collider is
//! mutated: a host can stage regenerated chunks before replacing geometry.
use crate::chunks::{
    ChunkCoord, ChunkError, GRID_LIMIT, GridSpec, HeightField, MAX_HEIGHT, TerrainChunk,
};
use alloc::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    vec::Vec,
};
use core::fmt;

pub const MAX_BRUSH_RADIUS: u32 = 16;
pub const MAX_EDITED_SAMPLES: usize = 16_384;
pub const MAX_EDIT_HISTORY: usize = 16;
const MAX_DELTA: f64 = 10_000.0;
type Sample = (i64, i64);

/// Add height in metres at integer grid coordinates (not world metres).
/// Radius zero edits one sample. Otherwise the weight is 1 − distance²/radius²
/// inside the circle, with zero weight at its boundary.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HeightBrush {
    pub x: i32,
    pub z: i32,
    pub radius: u32,
    pub delta: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TerrainEdit {
    Raise(HeightBrush),
    Undo,
    Redo,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerrainEditReceipt {
    pub revision: u64,
    /// Row-major invalidation including chunks whose normal stencil reads a
    /// changed sample, even if none of their own vertex heights changed.
    pub dirty_chunks: Vec<ChunkCoord>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TerrainEditError {
    InvalidLimits,
    StaleRevision,
    RevisionExhausted,
    InvalidBrush,
    OutOfGrid,
    InvalidHeight,
    Budget,
    NoChange,
    NoHistory,
}

impl fmt::Display for TerrainEditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidLimits => "invalid terrain edit limits",
            Self::StaleRevision => "stale terrain edit revision",
            Self::RevisionExhausted => "terrain edit revision exhausted",
            Self::InvalidBrush => "invalid terrain brush",
            Self::OutOfGrid => "terrain brush outside grid",
            Self::InvalidHeight => "invalid resulting terrain height",
            Self::Budget => "terrain edit budget exceeded",
            Self::NoChange => "terrain edit changes no samples",
            Self::NoHistory => "no terrain edit history in that direction",
        })
    }
}
impl core::error::Error for TerrainEditError {}

/// A generated payload tagged with the revision of this editor instance.
#[derive(Clone, Debug, PartialEq)]
pub struct EditedTerrainChunk {
    pub revision: u64,
    pub chunk: TerrainChunk,
}

struct Change {
    key: Sample,
    before: Option<f64>,
    after: Option<f64>,
}
struct Stroke {
    changes: Vec<Change>,
    dirty: Vec<ChunkCoord>,
}

/// Sparse edited lattice over an owned deterministic height field. Use the same
/// grid when regenerating chunks. Persist the grid, base identity, limits and
/// ordered accepted commands in the host if replay is needed.
pub struct TerrainEditor<F> {
    grid: GridSpec,
    base: F,
    samples: BTreeMap<Sample, f64>,
    undo: VecDeque<Stroke>,
    redo: Vec<Stroke>,
    max_samples: usize,
    history: usize,
    revision: u64,
}

impl<F: HeightField> TerrainEditor<F> {
    pub fn new(
        grid: GridSpec,
        base: F,
        max_samples: usize,
        history: usize,
    ) -> Result<Self, TerrainEditError> {
        if !(1..=MAX_EDITED_SAMPLES).contains(&max_samples)
            || !(1..=MAX_EDIT_HISTORY).contains(&history)
        {
            return Err(TerrainEditError::InvalidLimits);
        }
        Ok(Self {
            grid,
            base,
            samples: BTreeMap::new(),
            undo: VecDeque::new(),
            redo: Vec::new(),
            max_samples,
            history,
            revision: 0,
        })
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn grid(&self) -> GridSpec {
        self.grid
    }
    /// Rebuild one chunk without modifying a running cache. A host should key
    /// its staged output by the editor/base identity and this revision as well
    /// as the ordinary ChunkKey; that key alone does not include edits.
    pub fn generate_chunk(&self, coord: ChunkCoord) -> Result<EditedTerrainChunk, ChunkError> {
        Ok(EditedTerrainChunk {
            revision: self.revision,
            chunk: TerrainChunk::generate(self.grid, coord, self)?,
        })
    }

    pub fn edited_samples(&self) -> usize {
        self.samples.len()
    }
    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }
    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    /// All changes, including undo/redo, advance the revision monotonically.
    /// Errors leave samples, revision and both histories untouched.
    pub fn apply(
        &mut self,
        expected_revision: u64,
        edit: TerrainEdit,
    ) -> Result<TerrainEditReceipt, TerrainEditError> {
        use TerrainEditError::*;
        if expected_revision != self.revision {
            return Err(StaleRevision);
        }
        let revision = self.revision.checked_add(1).ok_or(RevisionExhausted)?;
        let dirty_chunks = match edit {
            TerrainEdit::Raise(brush) => {
                let stroke = self.prepare(brush)?;
                self.write(&stroke, true);
                let dirty = stroke.dirty.clone();
                if self.undo.len() == self.history {
                    self.undo.pop_front();
                }
                self.undo.push_back(stroke);
                self.redo.clear();
                dirty
            }
            TerrainEdit::Undo => {
                let stroke = self.undo.pop_back().ok_or(NoHistory)?;
                self.write(&stroke, false);
                let dirty = stroke.dirty.clone();
                self.redo.push(stroke);
                dirty
            }
            TerrainEdit::Redo => {
                let stroke = self.redo.pop().ok_or(NoHistory)?;
                self.write(&stroke, true);
                let dirty = stroke.dirty.clone();
                self.undo.push_back(stroke);
                dirty
            }
        };
        self.revision = revision;
        Ok(TerrainEditReceipt {
            revision,
            dirty_chunks,
        })
    }

    fn write(&mut self, stroke: &Stroke, forward: bool) {
        let value = |c: &Change| if forward { c.after } else { c.before };
        for c in &stroke.changes {
            if value(c).is_none() {
                self.samples.remove(&c.key);
            }
        }
        for c in &stroke.changes {
            if let Some(v) = value(c) {
                self.samples.insert(c.key, v);
            }
        }
    }

    fn prepare(&self, brush: HeightBrush) -> Result<Stroke, TerrainEditError> {
        use TerrainEditError::*;
        if brush.radius > MAX_BRUSH_RADIUS
            || !brush.delta.is_finite()
            || brush.delta == 0.0
            || libm::fabs(brush.delta) > MAX_DELTA
        {
            return Err(InvalidBrush);
        }
        let (cx, cz, r) = (
            i64::from(brush.x),
            i64::from(brush.z),
            i64::from(brush.radius),
        );
        if cx.abs() + r >= GRID_LIMIT || cz.abs() + r >= GRID_LIMIT {
            return Err(OutOfGrid);
        }
        let mut changes = Vec::new();
        let mut dirty = BTreeSet::new();
        let mut count = self.samples.len();
        let cell = self.grid.cell_size();
        let cells = i64::from(self.grid.cells());
        for dz in -r..=r {
            for dx in -r..=r {
                let d2 = dx * dx + dz * dz;
                if r > 0 && d2 >= r * r {
                    continue;
                }
                let (x, z) = (cx + dx, cz + dz);
                let baseline = self.base.height(x as f64 * cell, z as f64 * cell);
                let before = self.samples.get(&(x, z)).copied();
                let weight = if r == 0 {
                    1.0
                } else {
                    (r * r - d2) as f64 / (r * r) as f64
                };
                let result = before.unwrap_or(baseline) + brush.delta * weight;
                if !valid_height(baseline) || !valid_height(result) {
                    return Err(InvalidHeight);
                }
                if result == before.unwrap_or(baseline) {
                    continue;
                }
                let after = (result != baseline).then_some(result);
                count = count - usize::from(before.is_some()) + usize::from(after.is_some());
                let (qx, qz) = (x.div_euclid(cells), z.div_euclid(cells));
                let mut covered = false;
                for c_z in qz - 2..=qz + 1 {
                    for c_x in qx - 2..=qx + 1 {
                        let reads =
                            |c: i64, v: i64| (c * cells - 1..=c * cells + cells + 1).contains(&v);
                        if !reads(c_x, x) || !reads(c_z, z) {
                            continue;
                        }
                        let coord = ChunkCoord::new(c_x as i32, c_z as i32);
                        if self.grid.check(coord).is_ok() {
                            covered = true;
                            dirty.insert(coord);
                        }
                    }
                }
                if !covered {
                    return Err(OutOfGrid);
                }
                changes.push(Change {
                    key: (x, z),
                    before,
                    after,
                });
            }
        }
        if count > self.max_samples {
            return Err(Budget);
        }
        if changes.is_empty() {
            return Err(NoChange);
        }
        Ok(Stroke {
            changes,
            dirty: dirty.into_iter().collect(),
        })
    }
}

fn valid_height(y: f64) -> bool {
    y.is_finite() && libm::fabs(y) <= MAX_HEIGHT
}

impl<F: HeightField> HeightField for TerrainEditor<F> {
    fn height(&self, x: f64, z: f64) -> f64 {
        // TerrainChunk::generate evaluates global-index times cell-size exactly.
        // Leave off-lattice probes to the underlying continuous field.
        let cell = self.grid.cell_size();
        let lattice = |v: f64| {
            let i = libm::round(v / cell);
            (i.abs() <= GRID_LIMIT as f64 && i * cell == v).then_some(i as i64)
        };
        lattice(x)
            .zip(lattice(z))
            .and_then(|key| self.samples.get(&key))
            .copied()
            .unwrap_or_else(|| self.base.height(x, z))
    }

    /// The base field's identity: edits are identified by the revision.
    fn identity(&self) -> u64 {
        self.base.identity()
    }
}
