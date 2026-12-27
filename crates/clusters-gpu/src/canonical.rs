//! Checked admission for dense canonical visibility ranks. Large valid scenes use
//! the exact two-list replay rather than changing the virtual-geometry domain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Admission {
    Dense {
        size: u32,
        total: u32,
        bases: Vec<u32>,
        bytes: [u64; 3],
    },
    Replay,
}
pub(crate) fn admit(
    counts: &[u32],
    meshes: &[u32],
    max_binding: u64,
    max_buffer: u64,
) -> Result<Admission, &'static str> {
    if counts.contains(&0) || meshes.iter().any(|&mesh| mesh as usize >= counts.len()) {
        return Err("invalid source cluster count or mesh index");
    }
    let mut total = 0u32;
    let mut bases = Vec::new();
    for &mesh in meshes {
        let n = counts[mesh as usize];
        if n > 65536 - total {
            return Ok(Admission::Replay);
        }
        bases.extend([total, n]);
        total += n;
    }
    let size = total.max(256).next_power_of_two();
    let bytes = [
        20 * u64::from(size),
        4 * u64::from(size + size / 256),
        (4 * bases.len() as u64).max(8),
    ];
    if bytes.iter().any(|&n| n > max_binding.min(max_buffer)) {
        return Ok(Admission::Replay);
    }
    Ok(Admission::Dense {
        size,
        total,
        bases,
        bytes,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_and_edges() {
        let max = 1 << 27;
        assert_eq!(
            admit(&[6765], &[0], max, max),
            Ok(Admission::Dense {
                size: 8192,
                total: 6765,
                bases: vec![0, 6765],
                bytes: [163840, 32896, 8]
            })
        );
        assert_eq!(
            admit(&[10, 8], &[1, 0, 1], max, max),
            Ok(Admission::Dense {
                size: 256,
                total: 26,
                bases: vec![0, 8, 8, 10, 18, 8],
                bytes: [5120, 1028, 24]
            })
        );
        assert_eq!(admit(&[65536, 1], &[0, 1], max, max), Ok(Admission::Replay));
        assert_eq!(admit(&[u32::MAX], &[0], max, max), Ok(Admission::Replay));
        assert_eq!(admit(&[6765], &[0], 163839, max), Ok(Admission::Replay));
        assert!(admit(&[0], &[0], max, max).is_err());
        assert!(admit(&[1], &[1], max, max).is_err());
        assert!(matches!(
            admit(&[], &[], max, max),
            Ok(Admission::Dense {
                size: 256,
                total: 0,
                ..
            })
        ));
    }
}
