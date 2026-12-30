//! One instance per worker. Reuse the terrain ABI's single set of buffers,
//! including its input validation, column-major heights and stitched LOD.
use crate::{
    StageRefusal,
    continuous::realize,
    terrain::{self, Refusal},
};
use std::cell::Cell;
use this_3d_world::{
    terrain_lod::{TerrainViewLod, select_terrain_view_lod},
    web,
};

thread_local! {
    static RECEIPT: Cell<Option<terrain::Receipt>> = const { Cell::new(None) };
}

#[unsafe(no_mangle)]
pub extern "C" fn generation_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn generation_generate(
    x: i32,
    z: i32,
    cells: u32,
    cell_size: f64,
    lod: u32,
    flags: u32,
) -> u32 {
    RECEIPT.set(None);
    let tile = web::request(x, z, cells, cell_size, lod, flags);
    web::generate_checked(|field, mut buffers| {
        let output = realize(
            (field, tile),
            |(field, request)| {
                buffers
                    .generate(field, *request)
                    .map(|_| buffers)
                    .map_err(Refusal::Tile)
                    .into()
            },
            |(field, request), geometry| terrain::measure_field(field, *request, geometry),
        )
        .map_err(|why| match why {
            StageRefusal::Construction(Refusal::Tile(e)) => e.to_string(),
            StageRefusal::Construction(Refusal::Recipe(e)) => e.to_string(),
            _ => format!("terrain generation refused: {why:?}"),
        })?;
        let (_, geometry, receipt) = output.into_parts();
        RECEIPT.set(Some(receipt));
        Ok::<_, String>((geometry, receipt.key))
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn generation_samples() -> usize {
    RECEIPT.get().map_or(0, |r| r.samples)
}
#[unsafe(no_mangle)]
pub extern "C" fn generation_triangles() -> usize {
    RECEIPT.get().map_or(0, |r| r.triangles)
}

#[unsafe(no_mangle)]
pub extern "C" fn generation_view(
    error: f64,
    scale: f64,
    target: f64,
    band: f64,
    coarse: bool,
) -> i32 {
    use TerrainViewLod::{Coarse, Fine};
    match select_terrain_view_lod(
        error,
        scale,
        target,
        band,
        if coarse { Coarse } else { Fine },
    ) {
        Ok(Fine) => 0,
        Ok(Coarse) => 1,
        Err(_) => -1,
    }
}
