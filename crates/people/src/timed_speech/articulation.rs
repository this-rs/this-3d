//! Native coarticulation before PCM exists. Keep the very same motion after
//! synthesis, when the caller can finally bind the actual bytes to the clip.

use super::{ClipClock, Error, Keys, LipContact, Motion, SampledPlay, SampledSound};
use crate::model::{LANDMARKS, Model};
use glam::Vec3;
use std::sync::OnceLock;

/// Native expression weights are dimensionless. Tongue reach can exceed one
/// because it compensates for the drop of the jaw. No clamping or visual fix.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OralFrame {
    pub jaw_open: f32,
    pub lip_close: f32,
    pub lip_pucker: f32,
    pub lip_funnel: f32,
    pub tongue_tip: f32,
    pub tongue_blade: f32,
    pub tongue_back: f32,
    pub tongue_flat: f32,
    /// Signed vertical separation of inner lip centres (62 minus 66), metres.
    /// A negative value exposes overlap in the model.
    pub lip_gap_m: f32,
    /// Horizontal inner lip width (60 to 64), metres.
    pub lip_width_m: f32,
}

// Project the sparse native shapes onto two linear measurements once. The
// solver needs neither a mesh traversal nor a vertex buffer per sample.
struct OralRig {
    names: Vec<String>,
    channels: [usize; 8],
    neutral: [f32; 2],
    deltas: Vec<[f32; 2]>,
}

impl OralRig {
    fn shipped() -> Result<&'static Self, Error> {
        static RIG: OnceLock<Option<OralRig>> = OnceLock::new();
        RIG.get_or_init(|| {
            let model = Model::shipped();
            let names = model.expressions.iter().map(|e| e.0.clone()).collect();
            let channels = [
                model.expression("jawOpen")?,
                model.expression("mouthClose")?,
                model.expression("mouthPucker")?,
                model.expression("mouthFunnel")?,
                model.expression("tongueTipUp")?,
                model.expression("tongueBlade")?,
                model.expression("tongueBack")?,
                model.expression("tongueFlat")?,
            ];
            let measure = |point: &dyn Fn(u32) -> Vec3| {
                [
                    point(LANDMARKS[62]).y - point(LANDMARKS[66]).y,
                    point(LANDMARKS[64]).x - point(LANDMARKS[60]).x,
                ]
            };
            let neutral = measure(&|i| model.neutral[i as usize]);
            let deltas = model
                .expressions
                .iter()
                .map(|(_, shape)| {
                    measure(&|i| {
                        shape
                            .at
                            .iter()
                            .position(|v| *v == i)
                            .map_or(Vec3::ZERO, |k| shape.by[k])
                    })
                })
                .collect();
            Some(Self {
                names,
                channels,
                neutral,
                deltas,
            })
        })
        .as_ref()
        .ok_or(Error::Rig)
    }

    fn key(&self, weights: &[f32]) -> [f32; 10] {
        let [mut gap, mut width] = self.neutral;
        for (w, delta) in weights.iter().zip(&self.deltas) {
            gap += w * delta[0];
            width += w * delta[1];
        }
        let mut key = [0.; 10];
        key[..8].copy_from_slice(&self.channels.map(|i| weights[i]));
        key[8] = gap;
        key[9] = width;
        key
    }
}

/// One motion on the shipped People model. The geometric measurements describe
/// its native topology, independent of any later mesh reduction or skinning.
#[derive(Debug, Clone)]
pub struct Articulation {
    rate: u32,
    samples: u32,
    motion: Motion,
    oral: Vec<[f32; 10]>,
}

impl Articulation {
    /// Input spans are absolute PCM sample positions, including any silence.
    /// Bilabial closure takes priority over overlapping mood commands on
    /// the mouth and jaw. The other expressive channels retain full control.
    /// No digest is requested until synthesis produces the actual PCM.
    pub fn new(
        rate: u32,
        samples: u32,
        phones: &[SampledSound],
        feelings: &[(&str, f32)],
        seed: u64,
    ) -> Result<Self, Error> {
        let rig = OralRig::shipped()?;
        let motion = Motion::new(
            rate,
            samples,
            phones,
            &rig.names,
            feelings,
            seed,
            LipContact::BilabialPriority,
        )?;
        let oral = motion.play.weights.iter().map(|w| rig.key(w)).collect();
        Ok(Self {
            rate,
            samples,
            motion,
            oral,
        })
    }

    /// Interpolate the native People keys. The cursor at `samples` is the end
    /// pose, without an extra sample. No allocation or mutable playhead.
    pub fn at_sample(&self, s: u32) -> Result<OralFrame, Error> {
        if s > self.samples {
            return Err(Error::OutOfClip);
        }
        let keys = Keys::at(s, self.rate, self.oral.len());
        let [
            jaw_open,
            lip_close,
            lip_pucker,
            lip_funnel,
            tongue_tip,
            tongue_blade,
            tongue_back,
            tongue_flat,
            lip_gap_m,
            width,
        ] = keys.sample(&self.oral);
        Ok(OralFrame {
            jaw_open,
            lip_close,
            lip_pucker,
            lip_funnel,
            tongue_tip,
            tongue_blade,
            tongue_back,
            tongue_flat,
            lip_gap_m,
            lip_width_m: width.abs(),
        })
    }

    /// Preserve the original speech and mood curves for playback. The caller
    /// verifies the PCM and annotation digests. This checks clock compatibility.
    /// Full weights follow `Model::shipped().expressions` in order.
    pub fn bind(self, clip: ClipClock) -> Result<SampledPlay, Error> {
        if !clip.valid() || self.rate != clip.rate || self.samples != clip.samples {
            return Err(Error::Clock);
        }
        Ok(SampledPlay {
            clip,
            motion: self.motion,
        })
    }
}
