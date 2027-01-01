//! An audio-clock-bound People utterance. This layer consumes already validated
//! phoneme sample intervals for an identified PCM clip. It does not derive
//! timings from text, synthesize voice, calibrate acoustic pressure, or verify
//! provider claims; those responsibilities belong to the caller.
use crate::{
    mood,
    speech::{self, LipContact, Play, Said, Sound},
    stage,
};
mod articulation;
pub use articulation::{Articulation, OralFrame};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClipClock {
    pub pcm_sha256: [u8; 32],
    pub annotation_sha256: [u8; 32],
    pub rate: u32,
    pub samples: u32,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SampledSound {
    pub sound: Sound,
    pub first: u32,
    pub end: u32,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Clock,
    Intervals,
    Rig,
    Feeling,
    Result,
    OutOfClip,
    Energy,
}
#[derive(Debug, Clone)]
pub struct SampledPlay {
    clip: ClipClock,
    motion: Motion,
}
#[derive(Debug, Clone)]
struct Motion {
    phones: Vec<SampledSound>,
    play: Play,
    compact: Vec<[f32; 8]>,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CompactFrame {
    pub weights: [f32; 8],
    pub gaze: [f32; 2],
    pub head: [f32; 3],
}
impl ClipClock {
    fn valid(self) -> bool {
        self.pcm_sha256 != [0; 32]
            && self.annotation_sha256 != [0; 32]
            && valid_length(self.rate, self.samples)
    }
}
fn valid_length(rate: u32, samples: u32) -> bool {
    (8000..=192000).contains(&rate) && samples > 0 && samples <= 60 * rate
}
/// The exact native eight groups and their order. A compact consumer must
/// check its actual mesh names against them before applying any weights.
pub fn compact_names() -> [&'static str; 8] {
    stage::GROUPS.each_ref().map(|g| g.name)
}
fn rig_has(names: &[String], name: &str) -> bool {
    names.iter().any(|n| n == name)
}
impl Motion {
    fn new(
        rate: u32,
        samples: u32,
        phones: &[SampledSound],
        names: &[String],
        feelings: &[(&str, f32)],
        seed: u64,
        contact: LipContact,
    ) -> Result<Self, Error> {
        if !valid_length(rate, samples) {
            return Err(Error::Clock);
        }
        if phones.is_empty() || phones.len() > 8192 {
            return Err(Error::Intervals);
        }
        let mut next = 0;
        for p in phones {
            if p.first != next || p.end <= p.first || p.end > samples {
                return Err(Error::Intervals);
            }
            next = p.end;
        }
        if next != samples {
            return Err(Error::Intervals);
        }
        if names.is_empty()
            || names.len() > 128
            || names
                .iter()
                .enumerate()
                .any(|(i, n)| n.is_empty() || names[..i].contains(n))
            || stage::GROUPS
                .iter()
                .flat_map(|g| g.from.iter())
                .any(|(n, _)| !rig_has(names, n))
            || phones.iter().any(|p| {
                let (a, b, _, _) = p.sound.shape();
                a.iter().chain(b).any(|(n, _)| !rig_has(names, n))
            })
        {
            return Err(Error::Rig);
        }
        if feelings.len() > 8
            || feelings.iter().enumerate().any(|(i, (n, w))| {
                mood::feeling(n).is_none()
                    || !w.is_finite()
                    || !(0.0..=1.0).contains(w)
                    || feelings[..i].iter().any(|(p, _)| p == n)
            })
        {
            return Err(Error::Feeling);
        }
        let spirit = mood::mixed(feelings);
        if spirit.iter().any(|(n, _)| !rig_has(names, n)) {
            return Err(Error::Rig);
        }
        let said = phones
            .iter()
            .map(|p| Said {
                sound: p.sound,
                at: p.first as f32 / rate as f32,
                lasts: (p.end - p.first) as f32 / rate as f32,
            })
            .collect::<Vec<_>>();
        let play = speech::articulate(&said, names, &spirit, seed, contact);
        let n = play.times.len();
        if n < 2
            || play.weights.len() != n
            || play.gaze.len() != n
            || play.head.len() != n
            || play
                .weights
                .iter()
                .any(|w| w.len() != names.len() || w.iter().any(|x| !x.is_finite()))
            || play
                .times
                .iter()
                .enumerate()
                .any(|(i, t)| *t != i as f32 / speech::KEY_RATE as f32)
        {
            return Err(Error::Result);
        }
        let parts = stage::parts(&play.weights, names);
        let (compact, rest) = parts.as_chunks::<8>();
        if !rest.is_empty() || compact.len() != n {
            return Err(Error::Result);
        }
        Ok(Self {
            phones: phones.to_vec(),
            play,
            compact: compact.to_vec(),
        })
    }
}

// Every view uses the same absolute key pair, including fractional frame
// boundaries at e.g. 22051 Hz. No incremental time or independent rounding.
struct Keys {
    a: usize,
    b: usize,
    fraction: f32,
}
impl Keys {
    fn at(s: u32, rate: u32, count: usize) -> Self {
        let scaled = u64::from(s) * u64::from(speech::KEY_RATE);
        let a = ((scaled / u64::from(rate)) as usize).min(count - 1);
        Self {
            a,
            b: (a + 1).min(count - 1),
            fraction: (scaled % u64::from(rate)) as f32 / rate as f32,
        }
    }

    fn mix(&self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.fraction
    }

    fn sample<const N: usize>(&self, keys: &[[f32; N]]) -> [f32; N] {
        std::array::from_fn(|i| self.mix(keys[self.a][i], keys[self.b][i]))
    }
}

impl SampledPlay {
    /// Every sample is covered exactly once. The external source must already
    /// have authenticated its PCM/annotation bytes and classified the sounds;
    /// identifiers here bind data, not an independent proof of provenance.
    pub fn new(
        clip: ClipClock,
        phones: &[SampledSound],
        names: &[String],
        feelings: &[(&str, f32)],
        seed: u64,
    ) -> Result<Self, Error> {
        if !clip.valid() {
            return Err(Error::Clock);
        }
        let motion = Motion::new(
            clip.rate,
            clip.samples,
            phones,
            names,
            feelings,
            seed,
            LipContact::Original,
        )?;
        Ok(Self { clip, motion })
    }
    pub fn clip(&self) -> ClipClock {
        self.clip
    }
    pub fn native_play(&self) -> &Play {
        &self.motion.play
    }
    pub fn compact_keys(&self) -> &[[f32; 8]] {
        &self.motion.compact
    }
    /// Exact half-open annotation. The end cursor has a pose but no sound.
    pub fn sound_at_pcm_sample(&self, s: u32) -> Result<SampledSound, Error> {
        let phones = &self.motion.phones;
        let i = phones.partition_point(|p| p.end <= s);
        phones.get(i).copied().ok_or(Error::OutOfClip)
    }
    /// Fill a full rig in the original expression order, including tongue,
    /// eyelids and mood. No allocation, no second animation clock.
    pub fn weights_at_pcm_sample(&self, s: u32, out: &mut [f32]) -> Result<(), Error> {
        if s > self.clip.samples {
            return Err(Error::OutOfClip);
        }
        let w = &self.motion.play.weights;
        if out.len() != w[0].len() {
            return Err(Error::Rig);
        }
        let keys = Keys::at(s, self.clip.rate, w.len());
        for (i, dst) in out.iter_mut().enumerate() {
            *dst = keys.mix(w[keys.a][i], w[keys.b][i]);
        }
        Ok(())
    }
    /// Sample position at the end of the actual native release. A host may
    /// append exactly this much explicitly labelled silent PCM if desired.
    /// A native release endpoint does not assert a neutral mouth; long vowels
    /// may retain nonzero weights and require further physical qualification.
    pub fn release_end_sample(&self) -> u32 {
        ((self.motion.compact.len() as u64 - 1) * u64::from(self.clip.rate))
            .div_ceil(u64::from(speech::KEY_RATE)) as u32
    }
    pub fn at_pcm_sample(&self, s: u32) -> Result<CompactFrame, Error> {
        if s > self.clip.samples {
            return Err(Error::OutOfClip);
        }
        Ok(self.interpolate(s))
    }
    /// Tail only after a host has verified and appended real zero samples.
    /// The caller attests the length and silence; no PCM is fabricated here.
    pub fn at_verified_silent_tail_sample(
        &self,
        s: u32,
        padded_samples: u32,
    ) -> Result<CompactFrame, Error> {
        if padded_samples != self.release_end_sample() || s > padded_samples {
            return Err(Error::OutOfClip);
        }
        Ok(self.interpolate(s))
    }
    fn interpolate(&self, s: u32) -> CompactFrame {
        let keys = Keys::at(s, self.clip.rate, self.motion.compact.len());
        CompactFrame {
            weights: keys.sample(&self.motion.compact),
            gaze: keys.sample(&self.motion.play.gaze),
            head: keys.sample(&self.motion.play.head),
        }
    }
}

/// Normalized digital PCM is not a calibrated sound pressure in pascals.
/// A scene-acoustic consumer must not assign the provider's arbitrary digital
/// amplitude a physical energy without a separately qualified calibration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceAmplitude {
    RelativePcm,
    CalibratedPressure { calibration_sha256: [u8; 32] },
}
/// Physical budget carried by a separately qualified vocal source; this is
/// an interface for the continuous solver, not a way to infer joules from
/// provider PCM. Radiated+returned+stored+dissipated acoustic work must close.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VocalBudget {
    pub pneumatic_j: f64,
    pub launched_j: f64,
    pub returned_j: f64,
    pub radiated_j: f64,
    pub stored_j: f64,
    pub dissipated_j: f64,
}
impl VocalBudget {
    pub fn checked(self) -> Result<Self, Error> {
        let v = [
            self.pneumatic_j,
            self.launched_j,
            self.returned_j,
            self.radiated_j,
            self.stored_j,
            self.dissipated_j,
        ];
        if v.iter().any(|x| !x.is_finite() || *x < 0.)
            || self.pneumatic_j == 0.0 && v[1..].iter().any(|x| *x != 0.0)
        {
            return Err(Error::Energy);
        }
        let out = self.returned_j + self.radiated_j + self.stored_j + self.dissipated_j;
        let tol = 1e-12 + 1e-10 * self.pneumatic_j;
        if !out.is_finite()
            || self.launched_j > self.pneumatic_j + tol
            || (self.launched_j - out).abs() > tol
        {
            return Err(Error::Energy);
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn names() -> Vec<String> {
        let mut n = Vec::<String>::new();
        for group in &stage::GROUPS {
            for (v, _) in group.from {
                if !n.iter().any(|x| x == v) {
                    n.push(v.to_string());
                }
            }
        }
        for sound in [Sound::Rest, Sound::Open] {
            let (a, b, _, _) = sound.shape();
            for (v, _) in a.iter().chain(b) {
                if !n.iter().any(|x| x == v) {
                    n.push(v.to_string());
                }
            }
        }
        n
    }
    fn clip() -> ClipClock {
        ClipClock {
            pcm_sha256: [1; 32],
            annotation_sha256: [2; 32],
            rate: 22050,
            samples: 22050,
        }
    }
    fn phones() -> [SampledSound; 3] {
        [
            SampledSound {
                sound: Sound::Rest,
                first: 0,
                end: 735,
            },
            SampledSound {
                sound: Sound::Open,
                first: 735,
                end: 2205,
            },
            SampledSound {
                sound: Sound::Rest,
                first: 2205,
                end: 22050,
            },
        ]
    }
    #[test]
    fn uses_native_compact_and_exact_clock() {
        let n = names();
        let p = SampledPlay::new(clip(), &phones(), &n, &[], 31).unwrap();
        assert_eq!(p.at_pcm_sample(735).unwrap().weights, p.compact_keys()[1]);
        assert_eq!(p.at_pcm_sample(22051), Err(Error::OutOfClip));
        assert_eq!(
            p.at_verified_silent_tail_sample(0, 12),
            Err(Error::OutOfClip)
        );
        assert_eq!(
            p.at_verified_silent_tail_sample(p.release_end_sample(), p.release_end_sample())
                .unwrap()
                .weights,
            *p.compact_keys().last().unwrap()
        );
        assert_eq!(
            p.compact_keys()
                .iter()
                .flatten()
                .copied()
                .collect::<Vec<_>>(),
            stage::parts(&p.native_play().weights, &n)
        );
    }
    #[test]
    fn refusals() {
        let n = names();
        let mut p = phones();
        p[1].first += 1;
        assert_eq!(
            SampledPlay::new(clip(), &p, &n, &[], 31).unwrap_err(),
            Error::Intervals
        );
        assert_eq!(
            SampledPlay::new(clip(), &phones(), &[], &[], 31).unwrap_err(),
            Error::Rig
        );
        assert_eq!(
            SampledPlay::new(clip(), &phones(), &n, &[("unknown", 0.5)], 31).unwrap_err(),
            Error::Feeling
        );
    }
    #[test]
    fn no_vocal_energy_creation() {
        let b = VocalBudget {
            pneumatic_j: 1.,
            launched_j: 0.1,
            returned_j: 0.02,
            radiated_j: 0.03,
            stored_j: 0.01,
            dissipated_j: 0.04,
        };
        assert!(b.checked().is_ok());
        assert!(
            VocalBudget {
                radiated_j: 0.2,
                ..b
            }
            .checked()
            .is_err()
        );
        assert!(
            VocalBudget {
                pneumatic_j: 0.,
                ..b
            }
            .checked()
            .is_err()
        );
    }
}
