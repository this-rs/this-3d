use std::collections::BTreeMap;
use this_3d_world::{
    chunks::{ChunkCoord, GridSpec, TerrainChunk},
    terrain_lod::*,
};

fn tile(x: i32, cells: u32) -> TerrainChunk {
    let grid = GridSpec::new(cells, 1.0, 1, 1).unwrap();
    TerrainChunk::generate(grid, ChunkCoord::new(x, 0), &|x, z| {
        0.375 * x - 0.25 * z + 0.015625 * x * z
    })
    .unwrap()
}

fn height(chunk: &TerrainChunk, indices: &[u32], x: f64, z: f64) -> f64 {
    for tri in indices.as_chunks::<3>().0 {
        let [a, b, c] = [tri[0], tri[1], tri[2]].map(|i| chunk.vertices[i as usize].map(f64::from));
        let m = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
        let s = ((x - a[0]) * (c[2] - a[2]) - (z - a[2]) * (c[0] - a[0])) / m;
        let t = ((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])) / m;
        if s >= -1e-10 && t >= -1e-10 && s + t <= 1.0 + 1e-10 {
            return a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1]);
        }
    }
    panic!("hole at {x},{z}");
}

#[test]
fn sewn_coarse_indices_are_manifold_and_preserve_every_fine_boundary_edge() {
    let chunk = tile(0, 16);
    let coarse = build_coarse_terrain_view(&chunk).unwrap();
    assert_eq!(coarse.triangles.len() / 3, 216);
    let mut edges = BTreeMap::new();
    let mut area = 0.0;
    for t in coarse.triangles.as_chunks::<3>().0 {
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| chunk.vertices[i as usize]);
        let twice = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        assert!(twice > 0.0);
        area += twice * 0.5;
        for mut p in [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]] {
            p.sort();
            *edges.entry(p).or_insert(0) += 1;
        }
    }
    assert_eq!(area, 256.0);
    let border = edges.iter().filter(|(_, count)| **count == 1).count();
    assert_eq!(border, 64);
    assert!(edges.values().all(|count| *count <= 2));
    let fine_neighbor = tile(1, 16);
    for j in 0..16 {
        let side = j * 17 + 16;
        assert_eq!(edges[&[side, side + 17]], 1);
        assert_eq!(
            chunk.vertices[side as usize],
            fine_neighbor.vertices[(j * 17) as usize]
        );
        assert_eq!(
            chunk.normals[side as usize],
            fine_neighbor.normals[(j * 17) as usize]
        );
    }
    for j in 0..=48 {
        for i in 0..=48 {
            let (x, z) = (f64::from(i) / 3.0, f64::from(j) / 3.0);
            let measured = (height(&chunk, &chunk.triangles, x, z)
                - height(&chunk, &coarse.triangles, x, z))
            .abs();
            assert!(measured <= coarse.max_vertical_error + 1e-10);
        }
    }
    assert_eq!(chunk.triangles.len() / 3, 512); // untouched physical source
}

#[test]
fn layout_and_screen_parameters_fail_closed_and_hysteresis_does_not_flap() {
    use TerrainViewLod::*;
    assert_eq!(
        build_coarse_terrain_view(&tile(0, 3)),
        Err(TerrainLodError::UnsupportedGrid)
    );
    let mut bad = tile(0, 4);
    bad.triangles[0] = 10;
    assert_eq!(
        build_coarse_terrain_view(&bad),
        Err(TerrainLodError::UnsupportedGrid)
    );
    let mut bad = tile(0, 4);
    bad.vertices[0][0] = f32::NAN;
    assert_eq!(
        build_coarse_terrain_view(&bad),
        Err(TerrainLodError::UnsupportedGrid)
    );
    let select = |s, prior| select_terrain_view_lod(0.1, s, 1.0, 0.2, prior);
    assert_eq!(select(10.0, Fine), Ok(Fine));
    assert_eq!(select(7.0, Fine), Ok(Coarse));
    assert_eq!(select(10.0, Coarse), Ok(Coarse));
    assert_eq!(select(13.0, Coarse), Ok(Fine));
    assert_eq!(
        select(f64::NAN, Fine),
        Err(TerrainLodError::InvalidProjection)
    );
    assert_eq!(select(0.0, Fine), Err(TerrainLodError::InvalidProjection));
}
