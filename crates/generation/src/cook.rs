//! Explicit exact-input-triangle native cooker policy; ordinary LOD workflows
//! may continue to use clusters directly. Counts cover finest admitted input
//! triangles, not equality of quantized positions or every coarse LOD.
use sha2::{Digest, Sha256};
use this_3d_clusters::{CLUSTER, Options, Packed, Source, cook};
use this_3d_measured_asset::digest;
#[derive(Clone, Debug, PartialEq)]
pub struct CookReceipt {
    pub edition: &'static str,
    pub source_sha256: [u8; 32],
    pub cooked_sha256: [u8; 32],
    pub input_triangles: usize,
    pub admitted_triangles: usize,
    pub grid_m: f32,
}
#[derive(Debug)]
pub struct ExactCook {
    bytes: Vec<u8>,
    receipt: CookReceipt,
}
impl ExactCook {
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    pub fn receipt(&self) -> &CookReceipt {
        &self.receipt
    }
    pub fn verify_for(&self, source: &Source<'_>, options: Options) -> Result<(), String> {
        if self.receipt.source_sha256 != source_digest(source, options)
            || self.receipt.cooked_sha256 != digest(&self.bytes)
            || self.receipt.input_triangles != source.triangles.len()
            || self.receipt.admitted_triangles != source.triangles.len()
        {
            return Err("native cook does not match exact source/option receipt".into());
        }
        Ok(())
    }
}
fn source_digest(s: &Source<'_>, o: Options) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"this-3d/generation/exact-cook/1\0");
    fn len(h: &mut Sha256, n: usize) {
        h.update((n as u64).to_le_bytes());
    }
    fn float_arrays<const N: usize>(h: &mut Sha256, values: &[[f32; N]]) {
        len(h, values.len());
        for v in values {
            for x in v {
                h.update(x.to_le_bytes());
            }
        }
    }
    for v in [o.step.to_bits(), o.group] {
        h.update(v.to_le_bytes());
    }
    h.update((o.threads as u64).to_le_bytes());
    float_arrays(&mut h, s.positions);
    float_arrays(&mut h, s.normals);
    float_arrays(&mut h, s.uvs);
    float_arrays(&mut h, s.tangents);
    float_arrays(&mut h, s.tints);
    len(&mut h, s.triangles.len());
    for t in s.triangles {
        for v in t {
            h.update(v.to_le_bytes());
        }
    }
    len(&mut h, s.materials.len());
    for m in s.materials {
        h.update(m.to_le_bytes());
    }
    len(&mut h, s.skins.len());
    for s in s.skins {
        for b in s.bones {
            h.update(b.to_le_bytes());
        }
        h.update(s.weights);
    }
    len(&mut h, s.poses.len());
    for p in s.poses {
        float_arrays(&mut h, p);
    }
    h.finalize().into()
}
/// Explicit exact-policy input admission. The general native cooker may drop
/// collapsed/degenerate faces through welding and remains unchanged.
fn preflight(source: &Source<'_>) -> Result<(), String> {
    if source.positions.is_empty() || source.triangles.is_empty() {
        return Err("empty exact native source".into());
    }
    if source.positions.iter().flatten().any(|v| !v.is_finite()) {
        return Err("nonfinite exact native position".into());
    }
    for (i, t) in source.triangles.iter().enumerate() {
        if t[0] == t[1] || t[0] == t[2] || t[1] == t[2] {
            return Err(format!("repeated vertex index in source triangle {i}"));
        }
        let p = t.map(|k| source.positions.get(k as usize).map(|p| p.map(f64::from)));
        let [Some(a), Some(b), Some(c)] = p else {
            return Err(format!("invalid index in source triangle {i}"));
        };
        let u: [f64; 3] = std::array::from_fn(|j| b[j] - a[j]);
        let v: [f64; 3] = std::array::from_fn(|j| c[j] - a[j]);
        let cross = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        if cross.iter().any(|v| !v.is_finite()) || cross.iter().all(|v| *v == 0.) {
            return Err(format!("zero-area source triangle {i}"));
        }
    }
    Ok(())
}
/// CLUS v3 header word 13 is `given` (input count), NOT an output
/// preservation receipt. Independently count the actual finest clusters.
fn finest_triangles(packed: &Packed) -> Result<usize, String> {
    let words = packed
        .words
        .get(packed.parts().clusters)
        .ok_or("invalid native cluster table")?;
    if words.len() % CLUSTER != 0 {
        return Err("incomplete native cluster record".into());
    }
    let mut count = 0usize;
    for c in words.as_chunks::<CLUSTER>().0 {
        if (c[14] >> 16) & 31 == 0 {
            count = count
                .checked_add(((c[12] & 127) + 1) as usize)
                .ok_or("native triangle count overflow")?;
        }
    }
    Ok(count)
}
pub fn cook_exact(source: &Source<'_>, options: Options) -> Result<ExactCook, String> {
    preflight(source)?;
    let packed = cook(source, options).map_err(|e| e.to_string())?;
    let count = finest_triangles(&packed)?;
    if count != source.triangles.len() {
        return Err("native cooker changed finest input triangle count".into());
    }
    let grid_m = f32::from_bits(packed.words[8]);
    if !grid_m.is_finite() || grid_m <= 0. {
        return Err("invalid native quantization grid".into());
    }
    let bytes = packed.bytes();
    let receipt = CookReceipt {
        edition: "exact-native-cook/1",
        source_sha256: source_digest(source, options),
        cooked_sha256: digest(&bytes),
        input_triangles: source.triangles.len(),
        admitted_triangles: count,
        grid_m,
    };
    Ok(ExactCook { bytes, receipt })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_cook_is_bound_to_actual_source_not_triangle_count() {
        let p = [[0., 0., 0.], [1., 0., 0.], [0., 0., 1.], [1., 0.1, 1.]];
        let triangles = [[0, 2, 1], [1, 2, 3]];
        let o = Options {
            threads: 1,
            ..Default::default()
        };
        let s = Source {
            positions: &p,
            triangles: &triangles,
            ..Source::default()
        };
        let result = cook_exact(&s, o).unwrap();
        result.verify_for(&s, o).unwrap();
        assert_eq!(result.receipt().admitted_triangles, 2);
        let mut changed = p;
        changed[3][1] += 0.01;
        let other = Source {
            positions: &changed,
            triangles: &triangles,
            ..Source::default()
        };
        assert!(result.verify_for(&other, o).is_err());
        assert!(result.verify_for(&s, Options { threads: 2, ..o }).is_err());
        let degenerate = [[0, 1, 1], [1, 2, 3]];
        let bad = Source {
            positions: &p,
            triangles: &degenerate,
            ..Source::default()
        };
        assert!(cook_exact(&bad, o).is_err());
        let invalid = [[0, 1, 99], [1, 2, 3]];
        assert!(
            cook_exact(
                &Source {
                    positions: &p,
                    triangles: &invalid,
                    ..Source::default()
                },
                o
            )
            .is_err()
        );
        let collinear = [[0., 0., 0.], [1., 0., 0.], [2., 0., 0.], [0., 0., 1.]];
        let co_tri = [[0, 1, 2], [0, 2, 3]];
        assert!(
            cook_exact(
                &Source {
                    positions: &collinear,
                    triangles: &co_tri,
                    ..Source::default()
                },
                o
            )
            .is_err()
        );
        let mut nan = p;
        nan[1][0] = f32::NAN;
        assert!(
            cook_exact(
                &Source {
                    positions: &nan,
                    triangles: &triangles,
                    ..Source::default()
                },
                o
            )
            .is_err()
        );
    }
    #[test]
    fn exact_policy_rejects_quantization_triangle_loss() {
        // Both actual source triangles are geometrically valid before cooking.
        // A 1m grid collapses the first 10mm triangle but not the second.
        let p = [
            [0., 0., 0.],
            [0.01, 0., 0.],
            [0., 0., 0.01],
            [2., 0., 0.],
            [0., 0., 2.],
        ];
        let triangles = [[0, 2, 1], [0, 4, 3]];
        let s = Source {
            positions: &p,
            triangles: &triangles,
            ..Source::default()
        };
        preflight(&s).unwrap();
        let o = Options {
            step: 1.,
            threads: 1,
            ..Default::default()
        };
        let ordinary = cook(&s, o).unwrap();
        assert_eq!(ordinary.words[13], 2); // header records input count
        assert_eq!(finest_triangles(&ordinary).unwrap(), 1);
        assert!(cook_exact(&s, o).is_err());
    }
}
