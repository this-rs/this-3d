use std::io::{self, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    io::stdin()
        .take((this_3d_native_world::MAX_INPUT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    let trace = this_3d_native_world::run(&bytes)?;
    serde_json::to_writer(io::stdout().lock(), &trace)?;
    Ok(())
}
