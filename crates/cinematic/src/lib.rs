//! Version 1 of the this-3d cinematic document, shared with the web package.
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;
use std::fmt;

mod track_validation;
mod tracks;
pub use track_validation::{check_cinematic, validate_cinematic};
pub use tracks::CinematicSequence;

const MAX_TICK: f64 = 1_000_000.0;
type Vec3 = [f64; 3];
type Quat = [f64; 4];

#[derive(Debug)]
pub struct CinematicError(String);
impl fmt::Display for CinematicError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Cinematic: {}", self.0)
    }
}
impl std::error::Error for CinematicError {}

fn require(ok: bool, why: &'static str) -> Result<(), CinematicError> {
    if ok {
        Ok(())
    } else {
        Err(CinematicError(why.into()))
    }
}

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    version: f64,
    duration: f64,
    shots: Vec<ShotDoc>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ShotDoc {
    id: String,
    end: f64,
    #[serde(rename = "fadeIn", default, deserialize_with = "present")]
    fade_in: Option<f64>,
    #[serde(rename = "fadeOut", default, deserialize_with = "present")]
    fade_out: Option<f64>,
    keys: Vec<KeyDoc>,
}
#[derive(Clone, Copy, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum Ease {
    #[default]
    Linear,
    Smooth,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyDoc {
    at: f64,
    position: Vec3,
    target: Vec3,
    #[serde(default, deserialize_with = "present")]
    up: Option<Vec3>,
    fov: f64,
    #[serde(default)]
    ease: Ease,
}
#[derive(Debug)]
pub struct Cinematic {
    duration: f64,
    shots: Vec<Shot>,
}
#[derive(Debug)]
struct Shot {
    id: String,
    start: f64,
    length: f64,
    fade_in: f64,
    fade_out: f64,
    keys: Vec<Key>,
}
#[derive(Debug)]
struct Key {
    at: f64,
    position: Vec3,
    rotation: Quat,
    fov: f64,
    smooth: bool,
}

/// Owned frame; quaternion [x,y,z,w] maps local -Z to camera forward.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CinematicFrame {
    pub shot: String,
    pub position: [f64; 3],
    pub rotation: [f64; 4],
    pub fov: f64,
    pub blackout: f64,
}

fn tick(t: f64) -> bool {
    (0.0..=MAX_TICK).contains(&t) && t == t.trunc()
}

fn length<const N: usize>(v: [f64; N]) -> f64 {
    v.iter().map(|x| x * x).sum::<f64>().sqrt()
}
fn normal<const N: usize>(v: [f64; N]) -> [f64; N] {
    let n = length(v);
    v.map(|x| x / n)
}
fn cross([x, y, z]: Vec3, [a, b, c]: Vec3) -> Vec3 {
    [y * c - z * b, z * a - x * c, x * b - y * a]
}
fn look_rotation(position: Vec3, target: Vec3, up: Vec3) -> Result<Quat, CinematicError> {
    let back = std::array::from_fn(|i| position[i] - target[i]);
    require(
        length(back) > 1e-8 && length(up) > 1e-8,
        "degenerate camera",
    )?;
    let z = normal(back);
    let side = cross(normal(up), z);
    require(length(side) > 1e-8, "degenerate camera")?;
    let x = normal(side);
    let y = cross(z, x);
    let [a, d, g] = x;
    let [b, e, h] = y;
    let [c, f, i] = z;
    let tr = a + e + i;
    let q = if tr > 0.0 {
        let s = 2.0 * (1.0 + tr).sqrt();
        [(h - f) / s, (c - g) / s, (d - b) / s, s / 4.0]
    } else if a >= e && a >= i {
        let s = 2.0 * (1.0 + a - e - i).sqrt();
        [s / 4.0, (b + d) / s, (c + g) / s, (h - f) / s]
    } else if e >= i {
        let s = 2.0 * (1.0 + e - a - i).sqrt();
        [(b + d) / s, s / 4.0, (f + h) / s, (c - g) / s]
    } else {
        let s = 2.0 * (1.0 + i - a - e).sqrt();
        [(c + g) / s, (f + h) / s, s / 4.0, (d - b) / s]
    };
    Ok(normal(q))
}
fn slerp(a: Quat, mut b: Quat, t: f64) -> Quat {
    let mut dot = a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    // The dot sign alone is unstable at a half-turn, where the arcs tie.
    let mut flip = dot < 0.0;
    if dot.abs() <= 1e-12 {
        let c = cross([a[0], a[1], a[2]], [b[0], b[1], b[2]]);
        let axis = (0..3).map(|i| a[3] * b[i] - b[3] * a[i] - c[i]);
        flip = axis
            .into_iter()
            .find(|x| x.abs() > 1e-8)
            .is_some_and(|x| x < 0.0);
    }
    if flip {
        dot = -dot;
        b = b.map(|x| -x);
    }
    if dot > 0.9995 {
        return normal(std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t));
    }
    let ang = dot.acos();
    let d = ang.sin();
    let l = ((1.0 - t) * ang).sin() / d;
    let r = (t * ang).sin() / d;
    normal(std::array::from_fn(|i| a[i] * l + b[i] * r))
}

impl Cinematic {
    /// Parse and validate a JSON camera document. No file or network access.
    pub fn from_json(json: &str) -> Result<Self, CinematicError> {
        let doc = serde_json::from_str(json).map_err(|e| CinematicError(e.to_string()))?;
        Self::compile(doc)
    }

    fn compile(doc: Document) -> Result<Self, CinematicError> {
        require(
            doc.version == 1.0
                && tick(doc.duration)
                && doc.duration > 0.0
                && (1..=128).contains(&doc.shots.len()),
            "document",
        )?;
        let mut ids = HashSet::new();
        let mut start = 0.0;
        let mut key_count = 0;
        let mut shots = Vec::with_capacity(doc.shots.len());
        for s in doc.shots {
            require(
                (1..=48).contains(&s.id.len())
                    && s.id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                    && ids.insert(s.id.clone())
                    && tick(s.end)
                    && s.end > start
                    && s.end <= doc.duration
                    && (1..=128).contains(&s.keys.len()),
                "shot or cut",
            )?;
            let length = s.end - start;
            let fade_in = s.fade_in.unwrap_or(0.0);
            let fade_out = s.fade_out.unwrap_or(0.0);
            require(
                tick(fade_in) && tick(fade_out) && fade_in + fade_out <= length,
                "fade length",
            )?;
            key_count += s.keys.len();
            require(key_count <= 2048, "key budget")?;
            let mut keys = Vec::with_capacity(s.keys.len());
            let mut prev = -1.0;
            for k in s.keys {
                require(
                    tick(k.at)
                        && k.at > prev
                        && k.at <= length
                        && (prev != -1.0 || k.at == 0.0)
                        && (5.0..=170.0).contains(&k.fov),
                    "key or lens",
                )?;
                let up = k.up.unwrap_or([0.0, 1.0, 0.0]);
                require(
                    k.position
                        .into_iter()
                        .chain(k.target)
                        .chain(up)
                        .all(|v| (-10000.0..=10000.0).contains(&v)),
                    "vector bounds",
                )?;
                let rotation = look_rotation(k.position, k.target, up)?;
                keys.push(Key {
                    at: k.at,
                    position: k.position,
                    rotation,
                    fov: k.fov,
                    smooth: matches!(k.ease, Ease::Smooth),
                });
                prev = k.at;
            }
            shots.push(Shot {
                id: s.id,
                start,
                length,
                fade_in,
                fade_out,
                keys,
            });
            start = s.end;
        }
        require(start == doc.duration, "shots must cover duration")?;
        Ok(Self {
            duration: doc.duration,
            shots,
        })
    }

    pub fn duration(&self) -> f64 {
        self.duration
    }

    /// Sample directly at any finite tick in [0,duration], including fractional ticks.
    pub fn sample(&self, tick: f64) -> Result<CinematicFrame, CinematicError> {
        require(
            (0.0..=self.duration).contains(&tick),
            "sample tick outside duration",
        )?;
        let shot = &self.shots[self.shots.partition_point(|s| s.start <= tick) - 1];
        let t = tick - shot.start;
        let i = shot.keys.partition_point(|k| k.at <= t) - 1;
        let a = &shot.keys[i];
        let (position, rotation, fov) = if let Some(b) = shot.keys.get(i + 1) {
            let mut u = (t - a.at) / (b.at - a.at);
            if a.smooth {
                u = u * u * (3.0 - 2.0 * u);
            }
            (
                std::array::from_fn(|i| a.position[i] + (b.position[i] - a.position[i]) * u),
                slerp(a.rotation, b.rotation, u),
                a.fov + (b.fov - a.fov) * u,
            )
        } else {
            (a.position, a.rotation, a.fov)
        };
        let fade_in = if shot.fade_in > 0.0 {
            1.0 - t / shot.fade_in
        } else {
            0.0
        };
        let fade_out = if shot.fade_out > 0.0 {
            1.0 - (shot.length - t) / shot.fade_out
        } else {
            0.0
        };
        Ok(CinematicFrame {
            shot: shot.id.clone(),
            position,
            rotation,
            fov,
            blackout: 0.0_f64.max(fade_in).max(fade_out),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO_SHOTS: &str = r#"{"version":1,"duration":2,"shots":[
      {"id":"wide","end":1,"fadeOut":1,"keys":[{"at":0,"position":[0,0,4],"target":[0,0,0],"fov":60}]},
      {"id":"close","end":2,"fadeIn":1,"keys":[{"at":0,"position":[0,0,-2],"target":[0,0,0],"fov":35}]}
    ]}"#;

    #[test]
    fn exact_cut_fade_and_random_access() {
        let seq = Cinematic::from_json(TWO_SHOTS).unwrap();
        assert_eq!(seq.duration(), 2.0);
        let before = seq.sample(0.5).unwrap();
        assert_eq!(before.shot, "wide");
        assert_eq!(before.blackout, 0.5);
        let cut = seq.sample(1.0).unwrap();
        assert_eq!(cut.shot, "close");
        assert_eq!(cut.blackout, 1.0);
        assert_eq!(cut.rotation, [0.0, 1.0, 0.0, 0.0]);
        assert_eq!(seq.sample(2.0).unwrap().blackout, 0.0);
        assert_eq!(seq.sample(0.5).unwrap(), before);
        assert!(seq.sample(f64::NAN).is_err());
    }

    #[test]
    fn null_optional_is_not_absent_and_unknown_fields_are_rejected() {
        for input in [
            TWO_SHOTS.replace("\"fadeOut\":1", "\"fadeOut\":null"),
            TWO_SHOTS.replace("\"fadeOut\":1", "\" script\":\"no\""),
            TWO_SHOTS.replace("\"fov\":60", "\"fov\":60,\"up\":null"),
        ] {
            assert!(Cinematic::from_json(&input).is_err());
        }
    }
}
