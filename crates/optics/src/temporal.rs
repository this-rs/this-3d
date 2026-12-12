//! Deterministic, same-resolution temporal filtering of linear scene colour.
//! This reference uses no learned weights and generates no additional frames.

use crate::Frame;

const PIXEL_LIMIT: u64 = 1_048_576;

/// One frame of resolved colour and surface evidence for one continuous view.
/// Keep independent histories for independent cameras. IDs must remain stable.
#[derive(Default)]
pub struct History {
    width: u32,
    height: u32,
    color: Vec<[f32; 3]>,
    depth: Vec<f32>,
    ids: Vec<u32>,
}

fn validate(frame: &Frame, weight: f32, mask: Option<&[f32]>) -> Result<(), String> {
    let count = u64::from(frame.width) * u64::from(frame.height);
    if !(1..=PIXEL_LIMIT).contains(&count) {
        return Err("temporal frame exceeds pixel budget or has a zero dimension".into());
    }
    let n = count as usize;
    if frame.color.len() != n
        || frame.ids.len() != n
        || frame.depth.len() != n
        || frame.motion.len() != n
        || frame.previous_depth.len() != n
        || mask.is_some_and(|m| m.len() != n)
    {
        return Err("temporal input lengths do not match dimensions".into());
    }
    let unit = |v: &f32| (0.0..=1.0).contains(v);
    if !unit(&weight) || mask.is_some_and(|m| !m.iter().all(unit)) {
        return Err("temporal weight and mask must be in [0,1]".into());
    }
    for i in 0..n {
        let z = frame.depth[i];
        let previous_z = frame.previous_depth[i];
        if !frame.color[i].iter().all(|c| c.is_finite() && *c >= 0.0)
            || !frame.motion[i].iter().all(|d| d.is_finite())
            || !z.is_finite()
            || z < 0.0
            || (z == 0.0) != (frame.ids[i] == 0)
            || !previous_z.is_finite()
            || previous_z < 0.0
        {
            return Err(format!(
                "invalid temporal colour, depth, ID or motion at pixel {i}"
            ));
        }
    }
    Ok(())
}

// Camera-space Z in metres. Require agreement within 1% with a 0.5 mm floor.
fn near_depth(measured: f32, expected: f32) -> bool {
    (measured - expected).abs() <= (0.01 * expected).max(0.0005)
}

impl History {
    /// Discard the prior view on cuts, teleports or ID remapping.
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// Resolve a row-major, top-to-bottom frame of at most 1,048,576 pixels.
    /// Motion is current-to-previous in pixels (+X right, +Y down). Predicted
    /// previous depth is the current hit's Z in the previous camera. Zero
    /// disables reprojection. Background (ID and depth zero) always passes through.
    ///
    /// The history fraction is `history_weight * mask[i]`, both in [0,1].
    /// With no artist mask the factor is one. A zero mask preserves the current
    /// pixel exactly and excludes it as historical evidence on the next step.
    /// Resizing starts fresh. Invalid inputs leave the prior history intact.
    pub fn resolve(
        &mut self,
        frame: &Frame,
        history_weight: f32,
        mask: Option<&[f32]>,
    ) -> Result<Vec<[f32; 3]>, String> {
        validate(frame, history_weight, mask)?;
        let mut output = frame.color.clone();
        if self.width == frame.width && self.height == frame.height && history_weight > 0.0 {
            for (i, dst) in output.iter_mut().enumerate() {
                let fraction = history_weight * mask.map_or(1.0, |m| m[i]);
                if fraction == 0.0 || frame.ids[i] == 0 || frame.previous_depth[i] == 0.0 {
                    continue;
                }
                let x = i % self.width as usize;
                let y = i / self.width as usize;
                let Some(prior) = self.reproject(frame, i, x, y) else {
                    continue;
                };
                let (low, high) = self.local_range(frame, i, x, y);
                for k in 0..3 {
                    let clipped = prior[k].clamp(f64::from(low[k]), f64::from(high[k]));
                    let mix = f64::from(fraction);
                    dst[k] = (f64::from(dst[k]) * (1.0 - mix) + clipped * mix) as f32;
                }
            }
        }
        self.width = frame.width;
        self.height = frame.height;
        self.color.clone_from(&output);
        self.depth.clone_from(&frame.depth);
        self.ids.clone_from(&frame.ids);
        if let Some(mask) = mask {
            for (id, &factor) in self.ids.iter_mut().zip(mask) {
                if factor == 0.0 {
                    *id = 0;
                }
            }
        }
        Ok(output)
    }

    // Reject if the nearest previous centre was occluded. Interpolate only
    // taps on the predicted surface, renormalizing after discarded taps.
    fn reproject(&self, frame: &Frame, i: usize, x: usize, y: usize) -> Option<[f64; 3]> {
        let [dx, dy] = frame.motion[i];
        let u = x as f64 + f64::from(dx);
        let v = y as f64 + f64::from(dy);
        let w = self.width as usize;
        let h = self.height as usize;
        if u < 0.0 || v < 0.0 || u > (w - 1) as f64 || v > (h - 1) as f64 {
            return None;
        }
        let same = |j: usize| {
            self.ids[j] == frame.ids[i] && near_depth(self.depth[j], frame.previous_depth[i])
        };
        if !same(v.round() as usize * w + u.round() as usize) {
            return None;
        }
        let (left, top) = (u as usize, v as usize);
        let (fx, fy) = (u - left as f64, v - top as f64);
        let mut color = [0.0; 3];
        let mut total = 0.0;
        for (row, wy) in [(top, 1.0 - fy), (top + 1, fy)] {
            for (column, wx) in [(left, 1.0 - fx), (left + 1, fx)] {
                let weight = wx * wy;
                if weight == 0.0 || column >= w || row >= h {
                    continue;
                }
                let j = row * w + column;
                if same(j) {
                    for (dst, src) in color.iter_mut().zip(self.color[j]) {
                        *dst += weight * f64::from(src);
                    }
                    total += weight;
                }
            }
        }
        // The accepted nearest centre has weight >= 1/4.
        Some(color.map(|c| c / total))
    }

    // Only current neighbours from the same surface may widen the clamp.
    // Always read the unfiltered input so traversal order cannot change it.
    fn local_range(&self, frame: &Frame, i: usize, x: usize, y: usize) -> ([f32; 3], [f32; 3]) {
        let w = self.width as usize;
        let h = self.height as usize;
        let mut low = frame.color[i];
        let mut high = low;
        for row in y.saturating_sub(1)..=(y + 1).min(h - 1) {
            for column in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                let j = row * w + column;
                if frame.ids[j] == frame.ids[i] && near_depth(frame.depth[j], frame.depth[i]) {
                    for k in 0..3 {
                        low[k] = low[k].min(frame.color[j][k]);
                        high[k] = high[k].max(frame.color[j][k]);
                    }
                }
            }
        }
        (low, high)
    }
}
