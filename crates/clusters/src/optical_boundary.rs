//! Versioned, opt-in dielectric sidecar. Opaque `Matter` and the ordinary
//! virtual geometry frame ABI remain unchanged. An optical geometry provider
//! must admit the boundary region and prove the terminal ray hit; packing
//! these parameters alone NEVER admits a transmissive object to that frame.

pub const OPTICAL_BOUNDARY_VERSION: u32 = 1;
pub const OPTICAL_BOUNDARY_WORDS: u32 = 12;
pub const OPTICAL_BOUNDARY_HEADER_WORDS: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RefusalV1 {
    InvalidId,
    InvalidMaterial,
    Unrepresentable,
    Duplicate,
    InvalidSize,
    InvalidVersion,
    ReservedBits,
    UnadmittedPath,
}

/// Stable `material_id` and `region_id` are separate: two spatially distinct
/// lakes can share physical material parameters without sharing a ray region.
/// ID zero is reserved for absent/unknown, not a transmissive fallback.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OpticalBoundaryV1 {
    material_id: u32,
    region_id: u32,
    outside_ior: f32,
    inside_ior: f32,
    sigma_per_m: [f32; 3],
}
impl OpticalBoundaryV1 {
    pub fn new(
        material_id: u32,
        region_id: u32,
        outside_ior: f64,
        inside_ior: f64,
        sigma_per_m: [f64; 3],
    ) -> Result<Self, RefusalV1> {
        if material_id == 0 || region_id == 0 {
            return Err(RefusalV1::InvalidId);
        }
        if !(1. ..=10.).contains(&outside_ior)
            || !(1. ..=10.).contains(&inside_ior)
            || sigma_per_m.iter().any(|v| !v.is_finite() || *v < 0.)
        {
            return Err(RefusalV1::InvalidMaterial);
        }
        let sigma = sigma_per_m.map(|v| v as f32);
        if sigma.iter().any(|v| !v.is_finite())
            || sigma
                .iter()
                .zip(sigma_per_m)
                .any(|(a, b)| *a == 0. && b > 0.)
        {
            return Err(RefusalV1::Unrepresentable);
        }
        Ok(Self {
            material_id,
            region_id,
            outside_ior: outside_ior as f32,
            inside_ior: inside_ior as f32,
            sigma_per_m: sigma,
        })
    }
    pub fn material_id(self) -> u32 {
        self.material_id
    }
    pub fn region_id(self) -> u32 {
        self.region_id
    }
    pub fn words(self) -> [u32; 12] {
        let [r, g, b] = self.sigma_per_m;
        [
            self.material_id,
            self.region_id,
            0,
            0,
            self.outside_ior.to_bits(),
            self.inside_ior.to_bits(),
            0,
            0,
            r.to_bits(),
            g.to_bits(),
            b.to_bits(),
            0,
        ]
    }
}
/// Storage sidecar: 16-byte header, then 48-byte records. No default frame
/// buffer is replaced. Sort by identity so input arrival order is immaterial.
pub fn pack_optical_boundaries_v1(records: &[OpticalBoundaryV1]) -> Result<Vec<u32>, RefusalV1> {
    let n = u32::try_from(records.len()).map_err(|_| RefusalV1::InvalidSize)?;
    let capacity = records
        .len()
        .checked_mul(12)
        .and_then(|v| v.checked_add(4))
        .ok_or(RefusalV1::InvalidSize)?;
    let mut sorted = records.to_vec();
    sorted.sort_by_key(|r| (r.material_id, r.region_id));
    if sorted
        .windows(2)
        .any(|r| r[0].material_id == r[1].material_id && r[0].region_id == r[1].region_id)
    {
        return Err(RefusalV1::Duplicate);
    }
    let mut words = Vec::with_capacity(capacity);
    words.extend([OPTICAL_BOUNDARY_VERSION, n, OPTICAL_BOUNDARY_WORDS, 0]);
    for r in sorted {
        words.extend(r.words())
    }
    Ok(words)
}
pub fn unpack_optical_boundaries_v1(words: &[u32]) -> Result<Vec<OpticalBoundaryV1>, RefusalV1> {
    if words.len() < 4 {
        return Err(RefusalV1::InvalidSize);
    }
    if words[0] != OPTICAL_BOUNDARY_VERSION || words[2] != OPTICAL_BOUNDARY_WORDS {
        return Err(RefusalV1::InvalidVersion);
    }
    if words[3] != 0 {
        return Err(RefusalV1::ReservedBits);
    }
    if (words[1] as usize)
        .checked_mul(12)
        .and_then(|v| v.checked_add(4))
        != Some(words.len())
    {
        return Err(RefusalV1::InvalidSize);
    }
    let mut out = Vec::new();
    for r in words[4..].as_chunks::<12>().0 {
        if [r[2], r[3], r[6], r[7], r[11]].into_iter().any(|v| v != 0) {
            return Err(RefusalV1::ReservedBits);
        }
        out.push(OpticalBoundaryV1::new(
            r[0],
            r[1],
            f64::from(f32::from_bits(r[4])),
            f64::from(f32::from_bits(r[5])),
            [8, 9, 10].map(|i| f64::from(f32::from_bits(r[i]))),
        )?);
    }
    if out
        .windows(2)
        .any(|r| (r[0].material_id, r[0].region_id) >= (r[1].material_id, r[1].region_id))
    {
        return Err(RefusalV1::Duplicate);
    }
    Ok(out)
}

/// A caller of the opt-in helper has to prove an actual optical path. This
/// status is a runtime contract for the geometry provider, not a proof object.
/// The legacy opaque renderer does not supply it and cannot admit water.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum OpticalTerminalV1 {
    Unknown = 0,
    FirstOpaqueBed = 1,
    OtherInterface = 2,
    Obstructed = 3,
    OutsideAdmittedSupport = 4,
}
pub fn require_optical_terminal_v1(
    entry_region: u32,
    terminal_region: u32,
    terminal: OpticalTerminalV1,
) -> Result<(), RefusalV1> {
    if entry_region == 0
        || entry_region != terminal_region
        || terminal != OpticalTerminalV1::FirstOpaqueBed
    {
        return Err(RefusalV1::UnadmittedPath);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layout_roundtrip_and_refusals() {
        let a = OpticalBoundaryV1::new(4, 17, 1., 1.333, [0.36, 0.096, 0.112]).unwrap();
        let b = OpticalBoundaryV1::new(4, 22, 1., 1.333, [0.36, 0.096, 0.112]).unwrap();
        let w = pack_optical_boundaries_v1(&[b, a]).unwrap();
        assert_eq!(&w[..4], &[1, 2, 12, 0]);
        assert_eq!(w.len() * 4, 112);
        assert_eq!(unpack_optical_boundaries_v1(&w).unwrap(), vec![a, b]);
        assert_eq!(pack_optical_boundaries_v1(&[a, b]).unwrap(), w);
        assert_eq!(
            pack_optical_boundaries_v1(&[a, a]),
            Err(RefusalV1::Duplicate)
        );
        for k in [3, 6, 7, 10, 11, 15] {
            let mut mutant = w.clone();
            mutant[k] = 1;
            assert!(unpack_optical_boundaries_v1(&mutant).is_err());
        }
        assert!(unpack_optical_boundaries_v1(&w[..w.len() - 1]).is_err());
        assert!(OpticalBoundaryV1::new(0, 1, 1., 1.333, [0.; 3]).is_err());
        assert!(OpticalBoundaryV1::new(1, 1, 1., f64::NAN, [0.; 3]).is_err());
        assert!(OpticalBoundaryV1::new(1, 1, 1., 1.333, [f64::MAX, 0., 0.]).is_err());
    }
    #[test]
    fn unknown_regions_and_paths_are_not_opaque_fallbacks() {
        for t in [
            OpticalTerminalV1::Unknown,
            OpticalTerminalV1::OtherInterface,
            OpticalTerminalV1::Obstructed,
            OpticalTerminalV1::OutsideAdmittedSupport,
        ] {
            assert_eq!(
                require_optical_terminal_v1(17, 17, t),
                Err(RefusalV1::UnadmittedPath)
            );
        }
        assert!(require_optical_terminal_v1(17, 22, OpticalTerminalV1::FirstOpaqueBed).is_err());
        assert!(require_optical_terminal_v1(0, 0, OpticalTerminalV1::FirstOpaqueBed).is_err());
        assert_eq!(
            require_optical_terminal_v1(17, 17, OpticalTerminalV1::FirstOpaqueBed),
            Ok(())
        );
    }
}
