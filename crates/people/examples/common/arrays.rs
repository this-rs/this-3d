//! Reads the arrays of numpy that the packers are given.
use std::path::Path;

/// An array of numpy, as numbers; names, as text.
pub fn array(p: &Path) -> (Vec<usize>, Vec<f64>, Vec<String>) {
    let b = std::fs::read(p).unwrap_or_else(|e| panic!("{}: {e}", p.display()));
    let n = u16::from_le_bytes([b[8], b[9]]) as usize;
    let (head, body) = (
        String::from_utf8_lossy(&b[10..10 + n]).into_owned(),
        &b[10 + n..],
    );
    let kind = head
        .split("'descr': '")
        .nth(1)
        .and_then(|s| s.split('\'').next())
        .unwrap()
        .to_owned();
    let shape: Vec<usize> = head
        .split("'shape': (")
        .nth(1)
        .and_then(|s| s.split(')').next())
        .unwrap()
        .split(',')
        .filter_map(|x| x.trim().parse().ok())
        .collect();
    let numbers = match kind.as_str() {
        "<f4" => body
            .chunks_exact(4)
            .map(|c| f64::from(f32::from_le_bytes([c[0], c[1], c[2], c[3]])))
            .collect(),
        "<i4" => body
            .chunks_exact(4)
            .map(|c| f64::from(i32::from_le_bytes([c[0], c[1], c[2], c[3]])))
            .collect(),
        "<i8" => body
            .chunks_exact(8)
            .map(|c| i64::from_le_bytes(c.try_into().unwrap()) as f64)
            .collect(),
        _ => Vec::new(),
    };
    let texts = kind.strip_prefix("<U").map_or(Vec::new(), |k| {
        body.chunks_exact(4 * k.parse::<usize>().unwrap())
            .map(|c| {
                c.chunks_exact(4)
                    .filter_map(|x| char::from_u32(u32::from_le_bytes([x[0], x[1], x[2], x[3]])))
                    .filter(|c| *c != '\0')
                    .collect()
            })
            .collect()
    });
    (shape, numbers, texts)
}
