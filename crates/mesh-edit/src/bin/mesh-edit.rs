use std::io::{self, Read, Write};
use this_3d_mesh_edit::wire::{MAX_REQUEST_BYTES, edit_mesh_json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = Vec::new();
    io::stdin()
        .take((MAX_REQUEST_BYTES + 1) as u64)
        .read_to_end(&mut input)?;
    let output = edit_mesh_json(&input)?;
    io::stdout().write_all(&output)?;
    Ok(())
}
