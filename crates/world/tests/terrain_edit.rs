use std::cell::Cell;
use this_3d_world::chunks::{
    ChunkCoord, GRID_LIMIT, GridSpec, HeightField, MAX_HEIGHT, TerrainChunk,
};
use this_3d_world::terrain_edit::*;

fn grid() -> GridSpec {
    GridSpec::new(4, 0.1, 0, 7).unwrap()
}
fn base(x: f64, z: f64) -> f64 {
    x * 0.25 - z * 0.125
}
fn brush(x: i32, z: i32, radius: u32, delta: f64) -> TerrainEdit {
    TerrainEdit::Raise(HeightBrush {
        x,
        z,
        radius,
        delta,
    })
}

#[test]
fn shared_border_and_halo_only_neighbor_rebuild_without_touching_far_chunks() {
    let grid = grid();
    let chunk = |x, z, field: &TerrainEditor<fn(f64, f64) -> f64>| {
        TerrainChunk::generate(grid, ChunkCoord::new(x, z), field).unwrap()
    };
    // Coerce the function item so reusable generation checks can share a closure.
    let mut editor = TerrainEditor::new(grid, base as fn(f64, f64) -> f64, 128, 4).unwrap();
    let (left0, right0, far0) = (
        chunk(0, 0, &editor),
        chunk(1, 0, &editor),
        chunk(3, 0, &editor),
    );
    let regular = editor.apply(0, brush(4, 2, 2, 1.25)).unwrap();
    assert!(regular.dirty_chunks.contains(&ChunkCoord::new(0, 0)));
    assert!(regular.dirty_chunks.contains(&ChunkCoord::new(1, 0)));
    assert!(!regular.dirty_chunks.contains(&ChunkCoord::new(3, 0)));
    assert!(regular.dirty_chunks.windows(2).all(|p| p[0] < p[1]));
    let (left, right) = (chunk(0, 0, &editor), chunk(1, 0, &editor));
    for z in 0..5 {
        assert_eq!(
            left.vertices[z * 5 + 4].map(f32::to_bits),
            right.vertices[z * 5].map(f32::to_bits)
        );
        assert_eq!(
            left.normals[z * 5 + 4].map(f32::to_bits),
            right.normals[z * 5].map(f32::to_bits)
        );
    }
    assert_eq!(left.vertices[14][1], left0.vertices[14][1] + 1.25);
    let stamped = editor.generate_chunk(ChunkCoord::new(0, 0)).unwrap();
    assert_eq!((stamped.revision, stamped.chunk), (1, left.clone()));
    assert_ne!(left.normals, left0.normals);
    assert_eq!(chunk(3, 0, &editor), far0);
    assert_eq!(editor.height(0.405, 0.2), base(0.405, 0.2));
    assert_eq!(
        editor.apply(1, TerrainEdit::Undo).unwrap().dirty_chunks,
        regular.dirty_chunks
    );
    assert_eq!(
        (chunk(0, 0, &editor), chunk(1, 0, &editor)),
        (left0, right0)
    );
    let halo = editor.apply(2, brush(5, 2, 0, 1.0)).unwrap();
    assert!(halo.dirty_chunks.contains(&ChunkCoord::new(0, 0)));
    let left_without = TerrainChunk::generate(grid, ChunkCoord::new(0, 0), &base).unwrap();
    let left_with = chunk(0, 0, &editor);
    assert_eq!(left_with.vertices, left_without.vertices);
    assert_ne!(left_with.normals, left_without.normals);
    assert!(!editor.can_redo());
}

#[test]
fn stale_invalid_and_budget_refusals_do_not_advance_or_drop_history() {
    let queries = Cell::new(0);
    let mut e = TerrainEditor::new(
        grid(),
        |x, z| {
            queries.set(queries.get() + 1);
            base(x, z)
        },
        1,
        2,
    )
    .unwrap();
    assert_eq!(
        e.apply(3, brush(0, 0, 0, 1.0)),
        Err(TerrainEditError::StaleRevision)
    );
    assert_eq!(
        e.apply(0, brush(0, 0, MAX_BRUSH_RADIUS + 1, 1.0)),
        Err(TerrainEditError::InvalidBrush)
    );
    assert_eq!(
        e.apply(0, brush(GRID_LIMIT as i32, 0, 0, 1.0)),
        Err(TerrainEditError::OutOfGrid)
    );
    assert_eq!(queries.get(), 0);
    e.apply(0, brush(0, 0, 0, 1.0)).unwrap();
    assert_eq!(
        e.apply(1, brush(1, 0, 0, 1.0)),
        Err(TerrainEditError::Budget)
    );
    assert_eq!(
        (e.revision(), e.edited_samples(), e.height(0.0, 0.0)),
        (1, 1, 1.0)
    );
    e.apply(1, TerrainEdit::Undo).unwrap();
    assert_eq!((e.revision(), e.edited_samples()), (2, 0));
    e.apply(2, TerrainEdit::Redo).unwrap();
    assert_eq!(e.height(0.0, 0.0), 1.0);
    let mut high = TerrainEditor::new(grid(), |_, _| MAX_HEIGHT, 5, 2).unwrap();
    assert_eq!(
        high.apply(0, brush(0, 0, 0, 1.0)),
        Err(TerrainEditError::InvalidHeight)
    );
    assert!(!high.can_undo());
}

#[test]
fn ordered_commands_replay_and_history_is_bounded() {
    let fresh = || TerrainEditor::new(grid(), base, 64, 2).unwrap();
    let (mut a, mut b) = (fresh(), fresh());
    let edits = [
        brush(-1, -1, 2, 0.75),
        brush(-1, -1, 0, -0.25),
        brush(0, 0, 0, 2.0),
        TerrainEdit::Undo,
        TerrainEdit::Undo,
        TerrainEdit::Redo,
    ];
    for (revision, edit) in edits.into_iter().enumerate() {
        assert_eq!(
            a.apply(revision as u64, edit),
            b.apply(revision as u64, edit)
        );
        for z in -2..=0 {
            for x in -2..=0 {
                assert_eq!(
                    TerrainChunk::generate(grid(), ChunkCoord::new(x, z), &a),
                    TerrainChunk::generate(grid(), ChunkCoord::new(x, z), &b)
                );
            }
        }
    }
    a.apply(6, TerrainEdit::Undo).unwrap();
    assert_eq!(
        a.apply(7, TerrainEdit::Undo),
        Err(TerrainEditError::NoHistory)
    );
    assert_eq!(a.revision(), 7);
    assert!(a.edited_samples() > 0); // first edit fell out of undo history, not terrain
}
