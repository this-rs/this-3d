//! What both sides of a session hold a document to be.

use sha2::{Digest, Sha256};
use std::fmt::Write;
pub use this_3d_json::Value;

/// SHA-256 of a world document with its keys in order: both sides must hold the same one.
pub fn document_digest(text: &str) -> Result<String, serde_json::Error> {
    let document: Value = serde_json::from_str(text)?;
    let hash = Sha256::digest(document.json(true).as_bytes());
    Ok(hash
        .iter()
        .fold(String::with_capacity(64), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_digest_does_not_depend_on_the_order_of_the_keys() {
        let (a, b) = (
            r#"{"b":[1,{"d":2.50,"c":"é\n"}],"a":1e2}"#,
            r#"{"a":100,"b":[1.0,{"c":"\u00e9\u000a","d":2.5}]}"#,
        );
        assert_eq!(document_digest(a).unwrap(), document_digest(b).unwrap());
        assert_ne!(
            document_digest(a).unwrap(),
            document_digest(r#"{"a":100,"b":[1,{"c":"é","d":2.5}]}"#).unwrap()
        );
        // SHA-256 of `{}`.
        assert_eq!(
            document_digest("{ }").unwrap(),
            "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"
        );
    }
}
