use std::io::{self, Read};

/// A fixture comes in on the standard input and its trace goes out on the
/// standard output. `--cells <directory>` is where the tiles of its `streams` are.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut words = std::env::args_os().skip(1);
    let cells = match (words.next(), words.next(), words.next()) {
        (None, ..) => None,
        (Some(flag), Some(dir), None) if flag == "--cells" => Some(std::path::PathBuf::from(dir)),
        _ => return Err("usage: this-3d-native-world [--cells <directory>] < fixture".into()),
    };
    let mut bytes = Vec::new();
    io::stdin()
        .take((this_3d_native_world::MAX_INPUT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    let trace = this_3d_native_world::run_with_cells(&bytes, cells.as_deref())?;
    serde_json::to_writer(io::stdout().lock(), &trace)?;
    Ok(())
}
