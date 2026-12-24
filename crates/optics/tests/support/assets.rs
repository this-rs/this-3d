//! The assets of `fixtures/same-picture-scenes.json`: an ID, the digest that was approved and a GLB each, in base64.
use serde_json::Value;

fn unpack(text: &str) -> Vec<u8> {
    let digit = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    };
    let bits = |four: &[u8]| {
        let bits = four
            .iter()
            .fold(0, |sum, &c| sum << 6 | u32::from(digit(c)));
        let kept = 3 * four.len() / 4;
        let [_, bytes @ ..] = (bits << (6 * (4 - four.len()))).to_be_bytes();
        bytes.into_iter().take(kept)
    };
    let text = text.trim_end_matches('=').as_bytes();
    text.chunks(4).flat_map(bits).collect()
}

pub fn read(scenes: &Value) -> Vec<(String, [u8; 32], Vec<u8>)> {
    let rows = scenes["assets"].as_array().unwrap().iter().map(|row| {
        let hex = row["sha256"].as_str().unwrap();
        let digest = std::array::from_fn(|k| u8::from_str_radix(&hex[2 * k..2 * k + 2], 16));
        (
            row["id"].as_str().unwrap().to_owned(),
            digest.map(Result::unwrap),
            unpack(row["glb"].as_str().unwrap()),
        )
    });
    rows.collect()
}
