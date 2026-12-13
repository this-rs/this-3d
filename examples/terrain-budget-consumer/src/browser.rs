//! Test-consumer ABI. The browser copies a chunk immediately; pointers expire
//! on any operation that could mutate the cache. Nothing here is an engine ABI.

use std::{cell::Cell, cell::RefCell};
use this_3d_world::chunks::{
    ChunkError, GridSpec, TerrainByteLimits, TerrainChunk, TerrainChunks, TerrainWindow,
};

use this_3d_world::{
    chunks::ChunkCoord,
    terrain_edit::{HeightBrush, TerrainEdit, TerrainEditor},
};

use this_3d_world::terrain_lod::{
    CoarseTerrainView, TerrainViewLod, build_coarse_terrain_view, select_terrain_view_lod,
};

struct Viewport {
    alternate: Vec<CoarseTerrainView>,
    authored: Vec<TerrainChunk>,
    cache: TerrainChunks,
    samples: usize,
    added: usize,
    removed: usize,
}
impl Viewport {
    fn new() -> Self {
        let grid = GridSpec::new(16, 1.0, 7, 1).unwrap();
        let geometry = 15 * grid.chunk_bytes() as u64;
        let cache = TerrainChunks::with_byte_limits(
            grid,
            15,
            TerrainByteLimits {
                max_resident_bytes: geometry,
                max_staged_peak_bytes: geometry + grid.halo_bytes() as u64,
            },
        )
        .unwrap();
        Self {
            alternate: Vec::new(),
            authored: Vec::new(),
            cache,
            samples: 0,
            added: 0,
            removed: 0,
        }
    }

    fn update(&mut self, windows: &[TerrainWindow]) -> u32 {
        self.added = 0;
        self.removed = 0;
        let calls = Cell::new(0);
        let sample = |x: f64, z: f64| {
            calls.set(calls.get() + 1);
            // Sloped, curved deterministic field with matching global stencils.
            0.125 * x + 0.25 * z + 0.0078125 * x * z
        };
        let diff = self.cache.update_windows(windows, &sample);
        self.samples += calls.get();
        match diff {
            Ok(diff) => {
                self.added = diff.added.len();
                self.removed = diff.removed.len();
                0 // Diff drops here, releasing evicted Rust buffers.
            }
            Err(ChunkError::Budget) => 1,
            Err(_) => 2,
        }
    }
}

thread_local! {
    static VIEW: RefCell<Viewport> = RefCell::new(Viewport::new());
}

fn read(value: impl FnOnce(&Viewport) -> usize) -> u32 {
    VIEW.with(|view| value(&view.borrow()) as u32)
}
fn chunk(index: u32, read: impl FnOnce(&TerrainChunk) -> u32) -> u32 {
    VIEW.with(|view| {
        let view = view.borrow();
        if view.authored.is_empty() {
            view.cache.iter().nth(index as usize).map(read).unwrap_or(0)
        } else {
            view.authored.get(index as usize).map(read).unwrap_or(0)
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_apply(phase: u32) -> u32 {
    let win = |x| TerrainWindow {
        x,
        z: 0.25,
        radius: 1,
    };
    VIEW.with(|view| {
        let mut view = view.borrow_mut();
        match phase {
            0 => {
                *view = Viewport::new();
                view.update(&[win(-0.25), win(0.25)])
            }
            1 => view.update(&[win(16.25), win(-0.25)]),
            2 => view.update(&[win(528.25), win(512.25)]),
            3 => view.update(&[win(0.25), win(16.25)]),
            4 => {
                view.authored.clear();
                view.alternate.clear();
                view.update(&[])
            }
            5 => {
                *view = Viewport::new();
                let grid = view.cache.grid();
                let mut editor = TerrainEditor::new(
                    grid,
                    |x, z| 0.125 * x + 0.25 * z + 0.0078125 * x * z,
                    16,
                    2,
                )
                .unwrap();
                let edit = TerrainEdit::Raise(HeightBrush {
                    x: 16,
                    z: 2,
                    radius: 2,
                    delta: 1.25,
                });
                let receipt = editor.apply(0, edit).unwrap();
                for coord in [ChunkCoord::new(0, 0), ChunkCoord::new(1, 0)] {
                    assert!(receipt.dirty_chunks.contains(&coord));
                    view.authored
                        .push(editor.generate_chunk(coord).unwrap().chunk);
                }
                0
            }
            6 => {
                *view = Viewport::new();
                let grid = view.cache.grid();
                let mut editor = TerrainEditor::new(
                    grid,
                    |x, z| 0.125 * x + 0.25 * z + 0.0078125 * x * z + 0.0009765625 * z * z,
                    16,
                    2,
                )
                .unwrap();
                editor
                    .apply(
                        0,
                        TerrainEdit::Raise(HeightBrush {
                            x: 9,
                            z: 9,
                            radius: 2,
                            delta: 1.25,
                        }),
                    )
                    .unwrap();
                for coord in [ChunkCoord::new(0, 0), ChunkCoord::new(1, 0)] {
                    let chunk = editor.generate_chunk(coord).unwrap().chunk;
                    view.alternate
                        .push(build_coarse_terrain_view(&chunk).unwrap());
                    view.authored.push(chunk);
                }
                0
            }
            _ => 2,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_count() -> u32 {
    read(|v| v.cache.len() + v.authored.len())
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_samples() -> u32 {
    read(|v| v.samples)
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_resident_bytes() -> u32 {
    read(|v| v.cache.resident_bytes() as usize + v.authored.len() * v.cache.grid().chunk_bytes())
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_added() -> u32 {
    read(|v| v.added)
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_removed() -> u32 {
    read(|v| v.removed)
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_coord(index: u32, axis: u32) -> i32 {
    chunk(index, |c| {
        if axis == 0 {
            c.key.coord.x as u32
        } else {
            c.key.coord.z as u32
        }
    }) as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_ptr(index: u32, channel: u32) -> u32 {
    chunk(index, |c| match channel {
        0 => c.vertices.as_ptr() as usize as u32,
        1 => c.normals.as_ptr() as usize as u32,
        2 => c.uv.as_ptr() as usize as u32,
        3 => c.triangles.as_ptr() as usize as u32,
        _ => 0,
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_items(index: u32, channel: u32) -> u32 {
    chunk(index, |c| match channel {
        0 => c.vertices.len() as u32 * 3,
        1 => c.normals.len() as u32 * 3,
        2 => c.uv.len() as u32 * 2,
        3 => c.triangles.len() as u32,
        _ => 0,
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_lod_count(i: u32) -> u32 {
    read(|v| v.alternate[i as usize].triangles.len())
}
#[unsafe(no_mangle)]
pub extern "C" fn terrain_lod_indices(i: u32) -> u32 {
    read(|v| v.alternate[i as usize].triangles.as_ptr() as usize)
}
#[unsafe(no_mangle)]
pub extern "C" fn terrain_lod_error(i: u32) -> f64 {
    VIEW.with(|v| v.borrow().alternate[i as usize].max_vertical_error)
}
#[unsafe(no_mangle)]
pub extern "C" fn terrain_lod_select(i: u32, pixels_per_metre: f64, prior: u32) -> u32 {
    let previous = if prior == 0 {
        TerrainViewLod::Fine
    } else {
        TerrainViewLod::Coarse
    };
    match select_terrain_view_lod(terrain_lod_error(i), pixels_per_metre, 0.70, 0.10, previous) {
        Ok(TerrainViewLod::Fine) => 0,
        Ok(TerrainViewLod::Coarse) => 1,
        Err(_) => 2,
    }
}
