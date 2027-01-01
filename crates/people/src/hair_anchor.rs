//! Source-ground root provenance. Ground rank is NOT an exported skin triangle.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RootAnchor {
    /// 0=Face, 1=Scalp; no unrecognized source part can be admitted.
    pub part: u32,
    pub triangle: u32,
    pub vertices: [u32; 3],
    pub seed: u64,
    pub ordinal: u32,
    pub bary: [f32; 3],
    pub normal: [f32; 3],
    /// Mask evaluated at original source triangle centre, not at a relocated root.
    pub scalp_mask: f32,
    /// Continuous anatomical mask (zones::root_scalp) at the exact root, not centroid.
    pub root_mask: f32,
}
impl RootAnchor {
    pub fn valid(&self) -> bool {
        self.part <= 1
            && self.vertices[0] != self.vertices[1]
            && self.vertices[1] != self.vertices[2]
            && self.vertices[2] != self.vertices[0]
            && self.bary.iter().all(|x| (0.0..=1.0).contains(x))
            && (self.bary.iter().sum::<f32>() - 1.0).abs() <= 2e-6
            && self.normal.iter().all(|x| x.is_finite())
            && (self.normal.iter().map(|x| x * x).sum::<f32>() - 1.0).abs() <= 2e-4
            && (0.03..=1.0).contains(&self.scalp_mask)
            && (0.0..=1.0).contains(&self.root_mask)
    }
    /// A valid record can still describe a source root outside the local mask.
    pub fn locally_eligible(&self) -> bool {
        self.valid() && self.root_mask >= 0.03
    }
}
// The two scalar accessors are row-major, little endian, 8 u32 and 8 f32.
pub fn encode(anchors: &[RootAnchor], expected: usize) -> Option<(Vec<u8>, Vec<u8>)> {
    if anchors.len() != expected || expected == 0 {
        return None;
    }
    let mut ids = std::collections::BTreeSet::new();
    let mut ints = Vec::with_capacity(expected.checked_mul(32)?);
    let mut floats = Vec::with_capacity(expected.checked_mul(32)?);
    for a in anchors {
        if !a.valid() || !ids.insert((a.seed, a.part, a.ordinal)) {
            return None;
        }
        for v in [
            a.part,
            a.triangle,
            a.vertices[0],
            a.vertices[1],
            a.vertices[2],
            a.seed as u32,
            (a.seed >> 32) as u32,
            a.ordinal,
        ] {
            ints.extend(v.to_le_bytes());
        }
        for v in [
            a.bary[0],
            a.bary[1],
            a.bary[2],
            a.normal[0],
            a.normal[1],
            a.normal[2],
            a.scalp_mask,
            a.root_mask,
        ] {
            floats.extend(v.to_le_bytes());
        }
    }
    Some((ints, floats))
}
/// Exact selected order; unknown indices fail instead of substituting a root.
pub fn selected<T: Copy>(source: &[T], kept: &[usize]) -> Option<Vec<T>> {
    kept.iter().map(|&i| source.get(i).copied()).collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    fn a(part: u32, ordinal: u32) -> RootAnchor {
        RootAnchor {
            part,
            triangle: 19,
            vertices: [8, 2, 7],
            seed: 0x12_3456_78ab_cdef,
            ordinal,
            bary: [0.5, 0.2, 0.3],
            normal: [0., 1., 0.],
            scalp_mask: 0.36,
            root_mask: 0.24,
        }
    }
    #[test]
    fn exact_selected_order_and_identity() {
        let s = [a(0, 0), a(0, 1), a(1, 0)];
        let p = selected(&s, &[2, 0]).unwrap();
        let (i, f) = encode(&p, 2).unwrap();
        assert_eq!(i.len(), 64);
        assert_eq!(f.len(), 64);
        let id = i
            .as_chunks::<4>()
            .0
            .iter()
            .copied()
            .map(u32::from_le_bytes)
            .collect::<Vec<_>>();
        assert_eq!(&id[..8], &[1, 19, 8, 2, 7, 0x78abcdef, 0x123456, 0]);
        assert_eq!(&id[8..16], &[0, 19, 8, 2, 7, 0x78abcdef, 0x123456, 0]);
        assert!(selected(&s, &[3]).is_none());
    }
    #[test]
    fn no_invented_or_duplicate_anchor() {
        let x = a(0, 0);
        assert!(encode(&[x, x], 2).is_none());
        assert!(encode(&[x], 2).is_none());
        for v in [
            RootAnchor { part: 2, ..x },
            RootAnchor {
                bary: [0.7, 0.7, 0.1],
                ..x
            },
            RootAnchor {
                normal: [0., 0., 0.],
                ..x
            },
            RootAnchor {
                scalp_mask: 0.,
                ..x
            },
            RootAnchor {
                scalp_mask: f32::NAN,
                ..x
            },
            RootAnchor {
                vertices: [8, 8, 2],
                ..x
            },
        ] {
            assert!(encode(&[v], 1).is_none())
        }
    }
    #[test]
    fn centroid_does_not_authorize_local_root() {
        let x = a(0, 0);
        let y = RootAnchor {
            root_mask: 0.02,
            ..x
        };
        assert!(x.locally_eligible());
        assert!(y.valid() && !y.locally_eligible());
        assert!(encode(&[y], 1).is_some()); // preserve actual rejected source record
        assert!(
            encode(
                &[RootAnchor {
                    root_mask: f32::NAN,
                    ..x
                }],
                1
            )
            .is_none()
        );
    }
    #[test]
    fn physical_source_anchor_offset() {
        let x = a(0, 0);
        let v = [[0., 0., 0.], [0.02, 0., 0.], [0., 0., 0.04]];
        let surface: [f32; 3] = std::array::from_fn(|i| {
            v[0][i] * x.bary[0] + v[1][i] * x.bary[1] + v[2][i] * x.bary[2]
        });
        let root: [f32; 3] = std::array::from_fn(|i| surface[i] - x.normal[i] * 0.0004);
        assert!(
            (root[0] - 0.004).abs() < 1e-8
                && (root[1] + 0.0004).abs() < 1e-8
                && (root[2] - 0.012).abs() < 1e-8
        );
    }
}
