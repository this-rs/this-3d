//! Narrow host-selected accounting for static PNG texture preparation.
//! This is an allocation envelope for a single catalogue, not total process RSS.
use crate::texture::{MAX_BITMAP_PIXELS, MAX_BITMAP_SIDE};

pub(super) const PNG_WORK_BYTES: usize = 32 * 1024 * 1024;
#[cfg(not(target_arch = "wasm32"))]
const HIGH_PIXELS: usize = 3 * MAX_BITMAP_SIDE * MAX_BITMAP_SIDE;
// 48 MiB retained RGBA8, 16 MiB raw output, 32 MiB PNG decoder allowance.
#[cfg(not(target_arch = "wasm32"))]
const HIGH_PEAK_MAX: usize = 96 * 1024 * 1024;

#[derive(Clone, Copy)]
pub(super) struct DecodeBudget {
    max_pixels: usize,
    peak_envelope_bytes: Option<usize>,
    primary_mip: bool,
}
impl DecodeBudget {
    pub(super) fn standard() -> Self {
        Self {
            max_pixels: MAX_BITMAP_PIXELS,
            peak_envelope_bytes: None,
            primary_mip: false,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(super) fn native_three_2048(peak_envelope_bytes: usize) -> Result<Self, String> {
        if !(1..=HIGH_PEAK_MAX).contains(&peak_envelope_bytes) {
            return Err("unsupported CPU high-detail texture envelope".into());
        }
        Ok(Self {
            max_pixels: HIGH_PIXELS,
            peak_envelope_bytes: Some(peak_envelope_bytes),
            primary_mip: false,
        })
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(super) fn native_primary_mip(peak_envelope_bytes: usize) -> Result<Self, String> {
        // one native 2048² map, raw RGBA and 32 MiB decoder allowance.
        if !(1..=64 * 1024 * 1024).contains(&peak_envelope_bytes) {
            return Err("unsupported CPU mip PNG envelope".into());
        }
        Ok(Self {
            max_pixels: MAX_BITMAP_SIDE * MAX_BITMAP_SIDE,
            peak_envelope_bytes: Some(peak_envelope_bytes),
            primary_mip: true,
        })
    }

    pub(super) fn primary_mip(self) -> bool {
        self.primary_mip
    }

    pub(super) fn max_pixels(self) -> usize {
        self.max_pixels
    }

    pub(super) fn has_peak_envelope(self) -> bool {
        self.peak_envelope_bytes.is_some()
    }

    pub(super) fn admit_dimensions(
        self,
        w: usize,
        h: usize,
        remaining_pixels: usize,
    ) -> Result<usize, String> {
        if !(1..=MAX_BITMAP_SIDE).contains(&w) || !(1..=MAX_BITMAP_SIDE).contains(&h) {
            return Err("image dimensions exceed budget".into());
        }
        let pixels = w.checked_mul(h).ok_or("bitmap pixel budget overflow")?;
        if pixels > self.max_pixels || pixels > remaining_pixels {
            return Err("bitmap pixel budget".into());
        }
        Ok(pixels)
    }

    pub(super) fn admit_peak(
        self,
        remaining_pixels: usize,
        pixels: usize,
        channels: usize,
    ) -> Result<(), String> {
        let Some(limit) = self.peak_envelope_bytes else {
            // Preserve the established standard-profile decoder contract.
            return Ok(());
        };
        if !matches!(channels, 3 | 4) || pixels == 0 || pixels > remaining_pixels {
            return Err("invalid bitmap envelope".into());
        }
        let before = self
            .max_pixels
            .checked_sub(remaining_pixels)
            .ok_or("invalid bitmap remaining budget")?;
        let rgba = pixels.checked_mul(4).ok_or("bitmap byte budget overflow")?;
        let raw = pixels
            .checked_mul(channels)
            .ok_or("bitmap byte budget overflow")?;
        let peak = before
            .checked_mul(4)
            .and_then(|n| n.checked_add(rgba))
            .and_then(|n| n.checked_add(raw))
            .and_then(|n| n.checked_add(PNG_WORK_BYTES))
            .ok_or("bitmap byte budget overflow")?;
        if peak > limit {
            return Err(if self.primary_mip {
                "CPU mip PNG peak envelope exceeded"
            } else {
                "CPU high-detail texture peak envelope exceeded"
            }
            .into());
        }
        Ok(())
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn native_high_detail_quantity_and_peak_are_separate_checked_limits() {
        let p = 2048 * 2048;
        let standard = DecodeBudget::standard();
        assert_eq!(standard.max_pixels(), 2 * p);
        assert!(standard.admit_dimensions(2048, 2048, 0).is_err());
        assert!(!standard.has_peak_envelope());
        let high = DecodeBudget::native_three_2048(HIGH_PEAK_MAX).unwrap();
        assert_eq!(high.max_pixels(), 3 * p);
        assert!(high.admit_dimensions(2049, 2048, 3 * p).is_err());
        for left in [3 * p, 2 * p, p] {
            assert_eq!(high.admit_dimensions(2048, 2048, left).unwrap(), p);
            assert!(high.admit_peak(left, p, 4).is_ok());
        }
        assert!(high.admit_dimensions(1, 1, 0).is_err());
        assert!(high.admit_peak(3 * p + 1, p, 4).is_err());
        assert!(high.admit_peak(usize::MAX, usize::MAX, 4).is_err());
        assert!(high.admit_peak(p, p, 5).is_err());
        let lower = DecodeBudget::native_three_2048(HIGH_PEAK_MAX - 1).unwrap();
        assert!(lower.admit_peak(p, p, 4).is_err());
        assert!(lower.admit_peak(p, p, 3).is_ok());
        assert!(DecodeBudget::native_three_2048(HIGH_PEAK_MAX + 1).is_err());
        assert!(DecodeBudget::native_three_2048(0).is_err());
    }
}
