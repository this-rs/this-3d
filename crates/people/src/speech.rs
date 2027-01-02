//! What a face does when it speaks: a text, letter by letter, becomes the shapes a mouth goes through — it closes on a p, rounds on an o, shows its teeth on an i —, each
//! already leaning towards the next. And what it does when it does not: it blinks, its gaze wanders, its brows live.

use crate::genes::{Dice, lisse};
use crate::tongue;
use std::f32::consts::TAU;

/// The shapes of a mouth that speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Sound {
    /// Between two breaths.
    Rest,
    /// The lips closed: p, b, m.
    Shut,
    /// The lower lip under the teeth: f, v.
    Bite,
    /// The tip of the tongue on the ridge behind the teeth: t, d, n, l.
    Tip,
    /// The tongue between the teeth: the th of English.
    Between,
    /// s, z.
    Hiss,
    /// The ch and the j of French, the sh of English.
    Hush,
    /// The back of the tongue against the soft palate: k, g, r.
    Back,
    /// a.
    Open,
    /// é, è.
    Half,
    /// i.
    Wide,
    /// o.
    Round,
    /// ou, eu.
    Pout,
    /// The u of French: the lips of « ou », the tongue of « i ».
    Thin,
    /// on.
    Nasal,
}

/// Some expressions, each by so much.
pub type Pose = &'static [(&'static str, f32)];

impl Sound {
    /// What it does to the lips and the jaw, then to the tongue (nothing: the tongue is free, and already goes to its next place); how long it lasts (seconds); how much it
    /// holds to its own shape against its neighbours (a p always closes).
    pub fn shape(self) -> (Pose, Pose, f32, f32) {
        match self {
            Self::Rest => (&[], &[("tongueBlade", 0.2)], 0.16, 0.6),
            Self::Shut => (
                &[
                    ("mouthClose", 0.03),
                    ("jawOpen", 0.03),
                    ("mouthPress_L", 0.35),
                    ("mouthPress_R", 0.35),
                    ("mouthRollLower", 0.18),
                    ("mouthRollUpper", 0.15),
                ],
                &[],
                0.085,
                1.6,
            ),
            Self::Bite => (
                &[
                    ("jawOpen", 0.05),
                    ("mouthRollLower", 0.62),
                    ("mouthUpperUp_L", 0.28),
                    ("mouthUpperUp_R", 0.28),
                    ("mouthShrugLower", 0.25),
                ],
                &[],
                0.095,
                1.35,
            ),
            Self::Tip => (
                &[
                    ("jawOpen", 0.13),
                    ("mouthLowerDown_L", 0.28),
                    ("mouthLowerDown_R", 0.28),
                    ("mouthUpperUp_L", 0.16),
                    ("mouthUpperUp_R", 0.16),
                    ("mouthStretch_L", 0.1),
                    ("mouthStretch_R", 0.1),
                ],
                &[("tongueTipUp", 1.0)],
                0.075,
                0.75,
            ),
            Self::Between => (
                &[
                    ("jawOpen", 0.14),
                    ("mouthLowerDown_L", 0.32),
                    ("mouthLowerDown_R", 0.32),
                    ("mouthUpperUp_L", 0.18),
                    ("mouthUpperUp_R", 0.18),
                ],
                &[("tongueOut", 0.85)],
                0.095,
                1.0,
            ),
            Self::Hiss => (
                &[
                    ("jawOpen", 0.05),
                    ("mouthLowerDown_L", 0.42),
                    ("mouthLowerDown_R", 0.42),
                    ("mouthUpperUp_L", 0.24),
                    ("mouthUpperUp_R", 0.24),
                    ("mouthStretch_L", 0.25),
                    ("mouthStretch_R", 0.25),
                    ("mouthSmile_L", 0.12),
                    ("mouthSmile_R", 0.12),
                ],
                &[("tongueBlade", 0.55), ("tongueTipUp", 0.2)],
                0.1,
                1.0,
            ),
            Self::Hush => (
                &[
                    ("jawOpen", 0.08),
                    ("mouthFunnel", 0.6),
                    ("mouthPucker", 0.18),
                    ("mouthLowerDown_L", 0.15),
                    ("mouthLowerDown_R", 0.15),
                ],
                &[("tongueBlade", 0.6), ("tongueBack", 0.15)],
                0.105,
                1.0,
            ),
            Self::Back => (
                &[
                    ("jawOpen", 0.17),
                    ("mouthLowerDown_L", 0.18),
                    ("mouthLowerDown_R", 0.18),
                    ("mouthUpperUp_L", 0.1),
                    ("mouthUpperUp_R", 0.1),
                ],
                &[("tongueBack", 1.0)],
                0.08,
                0.5,
            ),
            Self::Open => (
                &[
                    ("jawOpen", 0.36),
                    ("mouthLowerDown_L", 0.3),
                    ("mouthLowerDown_R", 0.3),
                    ("mouthUpperUp_L", 0.2),
                    ("mouthUpperUp_R", 0.2),
                    ("mouthStretch_L", 0.08),
                    ("mouthStretch_R", 0.08),
                ],
                &[("tongueFlat", 1.0)],
                0.135,
                1.1,
            ),
            Self::Half => (
                &[
                    ("jawOpen", 0.21),
                    ("mouthLowerDown_L", 0.28),
                    ("mouthLowerDown_R", 0.28),
                    ("mouthUpperUp_L", 0.2),
                    ("mouthUpperUp_R", 0.2),
                    ("mouthStretch_L", 0.15),
                    ("mouthStretch_R", 0.15),
                ],
                &[("tongueBlade", 0.35)],
                0.115,
                0.9,
            ),
            Self::Wide => (
                &[
                    ("jawOpen", 0.08),
                    ("mouthSmile_L", 0.32),
                    ("mouthSmile_R", 0.32),
                    ("mouthStretch_L", 0.25),
                    ("mouthStretch_R", 0.25),
                    ("mouthLowerDown_L", 0.3),
                    ("mouthLowerDown_R", 0.3),
                    ("mouthUpperUp_L", 0.18),
                    ("mouthUpperUp_R", 0.18),
                ],
                &[("tongueBlade", 0.8)],
                0.105,
                1.0,
            ),
            Self::Round => (
                &[
                    ("jawOpen", 0.2),
                    ("mouthFunnel", 0.55),
                    ("mouthPucker", 0.4),
                ],
                &[("tongueBack", 0.35)],
                0.13,
                1.3,
            ),
            Self::Pout => (
                &[
                    ("jawOpen", 0.09),
                    ("mouthPucker", 0.95),
                    ("mouthFunnel", 0.3),
                ],
                &[("tongueBack", 0.5)],
                0.12,
                1.5,
            ),
            Self::Thin => (
                &[
                    ("jawOpen", 0.07),
                    ("mouthPucker", 1.0),
                    ("mouthFunnel", 0.2),
                ],
                &[("tongueBlade", 0.75)],
                0.115,
                1.5,
            ),
            Self::Nasal => (
                &[
                    ("jawOpen", 0.27),
                    ("mouthFunnel", 0.28),
                    ("mouthLowerDown_L", 0.15),
                    ("mouthLowerDown_R", 0.15),
                ],
                &[("tongueBack", 0.4), ("tongueFlat", 0.3)],
                0.14,
                1.0,
            ),
        }
    }
}

/// The language a text is read in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Reads {
    #[default]
    French,
    English,
}

type Letters = &'static [(&'static str, &'static [Sound])];
/// Groups of letters and their sounds, the longest first.
const FRENCH: Letters = {
    use Sound::*;
    &[
        ("aient", &[Half]),
        ("ouill", &[Pout, Wide]),
        ("eaux", &[Round]),
        ("ille", &[Wide, Half]),
        ("eau", &[Round]),
        ("oin", &[Pout, Half]),
        ("ain", &[Half]),
        ("ein", &[Half]),
        ("ien", &[Wide, Half]),
        ("ion", &[Wide, Nasal]),
        ("oui", &[Pout, Wide]),
        ("oi", &[Pout, Open]),
        ("ou", &[Pout]),
        ("où", &[Pout]),
        ("ui", &[Thin, Wide]),
        ("au", &[Round]),
        ("ai", &[Half]),
        ("ei", &[Half]),
        ("eu", &[Pout]),
        ("œu", &[Pout]),
        ("on", &[Nasal]),
        ("om", &[Nasal]),
        ("an", &[Open]),
        ("am", &[Open, Shut]),
        ("en", &[Open]),
        ("em", &[Open]),
        ("in", &[Half]),
        ("un", &[Half]),
        ("ch", &[Hush]),
        ("ph", &[Bite]),
        ("qu", &[Back]),
        ("gn", &[Tip, Wide]),
        ("ss", &[Hiss]),
        ("ll", &[Tip]),
        ("tt", &[Tip]),
        ("nn", &[Tip]),
        ("mm", &[Shut]),
        ("pp", &[Shut]),
        ("rr", &[Back]),
        ("ff", &[Bite]),
        ("cc", &[Back]),
        ("a", &[Open]),
        ("à", &[Open]),
        ("â", &[Open]),
        ("é", &[Half]),
        ("è", &[Half]),
        ("ê", &[Half]),
        ("ë", &[Half]),
        ("e", &[Pout]),
        ("i", &[Wide]),
        ("î", &[Wide]),
        ("ï", &[Wide]),
        ("y", &[Wide]),
        ("o", &[Round]),
        ("ô", &[Round]),
        ("u", &[Thin]),
        ("û", &[Thin]),
        ("ù", &[Thin]),
        ("b", &[Shut]),
        ("p", &[Shut]),
        ("m", &[Shut]),
        ("f", &[Bite]),
        ("v", &[Bite]),
        ("w", &[Pout]),
        ("j", &[Hush]),
        ("s", &[Hiss]),
        ("z", &[Hiss]),
        ("x", &[Back, Hiss]),
        ("ç", &[Hiss]),
        ("r", &[Back]),
        ("k", &[Back]),
        ("q", &[Back]),
        ("t", &[Tip]),
        ("d", &[Tip]),
        ("n", &[Tip]),
        ("l", &[Tip]),
        ("h", &[]),
    ]
};
const ENGLISH: Letters = {
    use Sound::*;
    &[
        ("ought", &[Round, Tip]),
        ("tion", &[Hush, Tip]),
        ("igh", &[Open, Wide]),
        ("tch", &[Tip, Hush]),
        ("you", &[Wide, Pout]),
        ("are", &[Open, Back]),
        ("our", &[Open, Pout]),
        ("th", &[Between]),
        ("sh", &[Hush]),
        ("ch", &[Tip, Hush]),
        ("ph", &[Bite]),
        ("ck", &[Back]),
        ("ng", &[Back]),
        ("wh", &[Pout]),
        ("wr", &[Pout]),
        ("kn", &[Tip]),
        ("qu", &[Back, Pout]),
        ("oo", &[Pout]),
        ("ee", &[Wide]),
        ("ea", &[Wide]),
        ("ou", &[Open, Pout]),
        ("ow", &[Open, Pout]),
        ("oa", &[Round]),
        ("oy", &[Round, Wide]),
        ("oi", &[Round, Wide]),
        ("ai", &[Half, Wide]),
        ("ay", &[Half, Wide]),
        ("ey", &[Half, Wide]),
        ("aw", &[Round]),
        ("au", &[Round]),
        ("er", &[Half, Back]),
        ("ir", &[Half, Back]),
        ("ur", &[Half, Back]),
        ("ss", &[Hiss]),
        ("ll", &[Tip]),
        ("tt", &[Tip]),
        ("dd", &[Tip]),
        ("nn", &[Tip]),
        ("mm", &[Shut]),
        ("pp", &[Shut]),
        ("bb", &[Shut]),
        ("rr", &[Pout, Back]),
        ("ff", &[Bite]),
        ("gg", &[Back]),
        ("a", &[Open]),
        ("e", &[Half]),
        ("i", &[Wide]),
        ("o", &[Round]),
        ("u", &[Half]),
        ("y", &[Wide]),
        ("b", &[Shut]),
        ("p", &[Shut]),
        ("m", &[Shut]),
        ("f", &[Bite]),
        ("v", &[Bite]),
        ("w", &[Pout]),
        ("j", &[Tip, Hush]),
        ("s", &[Hiss]),
        ("z", &[Hiss]),
        ("x", &[Back, Hiss]),
        ("r", &[Back]),
        ("k", &[Back]),
        ("q", &[Back]),
        ("t", &[Tip]),
        ("d", &[Tip]),
        ("n", &[Tip]),
        ("l", &[Tip]),
        ("h", &[]),
    ]
};

/// The sounds of a text, as this language reads it (its rules, not its exceptions: what a face shows, not what an ear would judge).
pub fn sounds(text: &str, reads: Reads) -> Vec<Sound> {
    use Sound::*;
    let table = match reads {
        Reads::French => FRENCH,
        Reads::English => ENGLISH,
    };
    let mut out = Vec::new();
    for word in text
        .to_lowercase()
        .split_inclusive(|c: char| c.is_whitespace() || ",;:.!?…".contains(c))
    {
        let mut letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
        // (The end of a word is often silent; an e that is not said still frees the n before it.)
        let freed = reads == Reads::French
            && letters.len() > 3
            && (letters.ends_with(&['e']) || letters.ends_with(&['e', 's']));
        match reads {
            Reads::French if letters.len() > 3 => {
                if letters.ends_with(&['e', 's'])
                    || letters.ends_with(&['e', 'n', 't'])
                        && !letters.ends_with(&['m', 'e', 'n', 't'])
                {
                    let n = if letters.ends_with(&['e', 's']) { 2 } else { 3 };
                    letters.truncate(letters.len() - n);
                } else if matches!(
                    letters.last(),
                    Some('e' | 's' | 't' | 'd' | 'x' | 'p' | 'z')
                ) {
                    letters.pop();
                }
            }
            Reads::English
                if letters.len() > 3
                    && letters.last() == Some(&'e')
                    && letters[letters.len() - 2] != 'e' =>
            {
                letters.pop();
            }
            _ => {}
        }
        let mut i = 0;
        while i < letters.len() {
            let rest: String = letters[i..].iter().collect();
            // (In French, a vowel after « on », « an »… takes its n back.)
            let found = table.iter().find(|(k, _)| {
                let n = k.chars().count();
                rest.starts_with(k)
                    && !(reads == Reads::French
                        && n > 1
                        && (k.ends_with('n') || k.ends_with('m'))
                        && letters
                            .get(i + n)
                            .map_or(freed, |c| "aeiouyéèêàâîôûnm".contains(*c))
                        && k.chars().next().is_some_and(|c| "aeiou".contains(c)))
            });
            match found {
                Some((k, s)) => {
                    out.extend_from_slice(s);
                    i += k.chars().count();
                }
                None => {
                    let soft = letters.get(i + 1).is_some_and(|c| "eiyéèê".contains(*c));
                    match letters[i] {
                        'c' => out.push(if soft { Hiss } else { Back }),
                        'g' => out.push(if soft && reads == Reads::French {
                            Hush
                        } else {
                            Back
                        }),
                        _ => {}
                    }
                    i += 1;
                }
            }
        }
        if word.ends_with(|c: char| ",;:.!?…".contains(c)) {
            out.extend([Rest, Rest]);
        }
    }
    out.dedup_by(|a, b| a == b && *a != Rest);
    out
}

/// A sound in time: when it begins and how long it lasts (seconds).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Said {
    pub sound: Sound,
    pub at: f32,
    pub lasts: f32,
}

/// A text, at the pace of someone who speaks. (Who has a voice already, recorded or synthesized, writes the times of that voice instead.)
pub fn paced(text: &str, reads: Reads, seed: u64) -> Vec<Said> {
    let mut d = Dice(seed ^ 0x5A1D);
    let mut at = 0.3f32;
    sounds(text, reads)
        .into_iter()
        .map(|sound| {
            let lasts = sound.shape().2 * d.within(0.85, 1.2);
            at += lasts;
            Said {
                sound,
                at: at - lasts,
                lasts,
            }
        })
        .collect()
}

/// Curves: for each instant, how much of each expression (in the order of `names`), where the eyes turn in the head (radians: to their left, up), and how the head turns (to its
/// left, up, leaning to its right).
#[derive(Debug, Clone, Default)]
pub struct Play {
    pub times: Vec<f32>,
    pub weights: Vec<Vec<f32>>,
    pub gaze: Vec<[f32; 2]>,
    pub head: Vec<[f32; 3]>,
}

pub(crate) const KEY_RATE: u32 = 30;
const RATE: f32 = KEY_RATE as f32;
/// How long before the middle of a p the lips begin to close, and how long before it they have met (seconds).
const LEAVES: f32 = 0.1;
const MEETS: f32 = 0.02;

/// A face that says this. `spirit`: what it feels while it speaks, as expressions that stay.
pub fn speak(
    text: &str,
    reads: Reads,
    names: &[String],
    spirit: &[(&str, f32)],
    seed: u64,
) -> Play {
    say(&paced(text, reads, seed), names, spirit, seed)
}

/// A face that says these sounds, each at its time.
pub fn say(said: &[Said], names: &[String], spirit: &[(&str, f32)], seed: u64) -> Play {
    articulate(said, names, spirit, seed, LipContact::Original)
}

pub(crate) enum LipContact {
    Original,
    BilabialPriority,
}

pub(crate) fn articulate(
    said: &[Said],
    names: &[String],
    spirit: &[(&str, f32)],
    seed: u64,
    contact: LipContact,
) -> Play {
    let mut d = Dice(seed ^ 0x5A1E);
    let find = |n: &str| names.iter().position(|x| x == n);
    // The lips and the jaw on one side, the tongue on the other: each leans towards the next sound that asks something of it. (While lips close on a p, the tongue is
    // already where the vowel wants it.)
    struct Pull {
        middle: f32,
        reach: f32,
        holds: f32,
        what: Vec<(usize, f32)>,
        shuts: bool,
    }
    let (mut lips, mut tongue) = (Vec::new(), Vec::new());
    for s in said {
        let (shape, of_tongue, _, holds) = s.sound.shape();
        let force = d.within(0.85, 1.15);
        let pull = |pose: Pose, force: f32, wide: f32| Pull {
            middle: s.at + s.lasts * 0.5,
            reach: s.lasts * wide,
            holds,
            what: pose
                .iter()
                .filter_map(|(n, w)| Some((find(n)?, w * force)))
                .collect(),
            shuts: s.sound == Sound::Shut,
        };
        lips.push(pull(shape, force, 0.62));
        // (What must touch touches, however loud.)
        if !of_tongue.is_empty() {
            tongue.push(pull(of_tongue, 1.0, 0.55));
        }
    }
    let end = said.last().map_or(0.3, |s| s.at + s.lasts);
    let mut p = live(end + 0.5, names, spirit, seed);
    // It marks what it says: a small nod on the vowels that carry the voice, one in two or three.
    let mut beats: Vec<(f32, f32)> = Vec::new();
    for s in said {
        if matches!(
            s.sound,
            Sound::Open | Sound::Nasal | Sound::Round | Sound::Half
        ) && beats.last().is_none_or(|b| s.at - b.0 > 0.38)
        {
            beats.push((s.at, d.within(0.018, 0.05)));
        }
    }
    for (t, (head, gaze)) in p.times.iter().zip(p.head.iter_mut().zip(&mut p.gaze)) {
        let nod: f32 = beats
            .iter()
            .map(|(at, deep)| deep * lisse(-0.12, 0.06, t - at) * lisse(0.42, 0.08, t - at))
            .sum();
        head[1] -= nod;
        gaze[1] += 0.85 * nod;
    }
    let (jaw, closes) = (find("jawOpen"), find("mouthClose"));
    let reaches: Vec<(usize, &str)> = tongue::NAMES
        .iter()
        .filter_map(|n| Some((find(n)?, *n)))
        .collect();
    // What parts the lips, and what a rounded mouth does not do.
    let sides = |n: &[&str]| -> Vec<usize> {
        n.iter()
            .flat_map(|n| [find(&format!("{n}_L")), find(&format!("{n}_R"))])
            .flatten()
            .collect()
    };
    let (parts, pulls, puckers) = (
        sides(&["mouthUpperUp", "mouthLowerDown", "noseSneer"]),
        sides(&["mouthSmile", "mouthStretch", "mouthDimple"]),
        [find("mouthPucker"), find("mouthFunnel")],
    );
    // A held expression can press the lips through each other or keep the
    // jaw open against a bilabial. Yield only its competing motor commands
    // before applying speech, with the same approach and release as closure.
    let competing: Vec<_> = match contact {
        LipContact::Original => Vec::new(),
        LipContact::BilabialPriority => spirit
            .iter()
            .filter(|(name, _)| name.starts_with("mouth") || *name == "jawOpen")
            .filter_map(|(name, amount)| Some((find(name)?, *amount)))
            .collect(),
    };
    for (t, w) in p.times.iter().zip(&mut p.weights) {
        let shut = lips
            .iter()
            .filter(|g| g.shuts)
            .map(|g| lisse(LEAVES, MEETS, (t - g.middle).abs()))
            .fold(0.0f32, f32::max);
        for &(i, amount) in &competing {
            w[i] -= amount * shut;
        }
        for (group, floor) in [(&lips, 0.35f32), (&tongue, 0.12)] {
            let (mut sum, mut shape) = (floor, vec![0.0f32; names.len()]);
            for g in group {
                let k = g.holds * (-((t - g.middle) / g.reach).powi(2)).exp();
                if k < 1e-3 {
                    continue;
                }
                sum += k;
                for (i, v) in &g.what {
                    shape[*i] += k * v;
                }
            }
            for (a, b) in w.iter_mut().zip(shape) {
                *a += b / sum;
            }
        }
        // (On a p, lips meet, whatever the face feels; and a mouth that rounds lets go of its smile.)
        for k in &parts {
            w[*k] *= 1.0 - shut;
        }
        if let Some(k) = jaw {
            w[k] *= 1.0 - 0.6 * shut;
            if let Some(c) = closes {
                w[c] += 0.85 * w[k] * shut;
            }
        }
        let round = puckers
            .iter()
            .flatten()
            .map(|k| w[*k])
            .sum::<f32>()
            .clamp(0.0, 1.0);
        for k in &pulls {
            w[*k] *= 1.0 - 0.75 * round;
        }
        // (The jaw takes the tongue down with it: to touch, it goes further.)
        let open = jaw.map_or(0.0, |k| w[k]);
        for (k, n) in &reaches {
            w[*k] *= tongue::reach(n, open);
        }
    }
    p
}

/// A face that waits: it blinks, looks about, breathes.
pub fn live(lasts: f32, names: &[String], spirit: &[(&str, f32)], seed: u64) -> Play {
    let mut d = Dice(seed ^ 0x11FE);
    let find = |n: &str| names.iter().position(|x| x == n);
    let n = (lasts * RATE).ceil() as usize + 1;
    let mut p = Play {
        times: (0..n).map(|i| i as f32 / RATE).collect(),
        weights: vec![vec![0.0; names.len()]; n],
        gaze: vec![[0.0; 2]; n],
        head: vec![[0.0; 3]; n],
    };
    // Its head is never quite still: it settles one way, then another, slowly.
    let mut turns = Dice(seed ^ 0x4EAD);
    let (mut leaves, mut lasting, mut was, mut goes) = (0.0f32, 1.0f32, [0.0f32; 3], [0.0f32; 3]);
    let mut then = turns.within(0.2, 0.9);
    // Its gaze jumps, holds, and jumps again; its lids go with it.
    let (mut next, mut from, mut to) = (d.within(0.6, 1.6), [0.0f32; 2], [0.0f32; 2]);
    let mut left = 0.0f32;
    for (i, t) in p.times.iter().enumerate() {
        if *t >= next {
            from = to;
            left = *t;
            to = if d.one() < 0.45 {
                [0.0, 0.0]
            } else {
                [0.14 * d.both(), 0.07 * d.both()]
            };
            next = t + d.within(0.5, 2.4);
        }
        let k = lisse(0.0, 0.05, t - left);
        p.gaze[i] = [
            from[0] + (to[0] - from[0]) * k,
            from[1] + (to[1] - from[1]) * k,
        ];
        if *t >= then {
            was = goes;
            leaves = *t;
            lasting = turns.within(0.45, 1.1);
            goes = [
                0.55 * to[0] + 0.07 * turns.both(),
                0.5 * to[1] + 0.03 * turns.both() - 0.01,
                0.035 * turns.both(),
            ];
            then = t + lasting + turns.within(0.3, 1.8);
        }
        let k = lisse(leaves, leaves + lasting, *t);
        // (It must come back to where it began: it is played in a loop. And it breathes.)
        let calm = lisse(0.0, 0.3, *t) * lisse(lasts, lasts - 0.45, *t);
        p.head[i] = std::array::from_fn(|a| {
            (was[a]
                + (goes[a] - was[a]) * k
                + [0.0, 0.006 * (t * 1.55).sin(), 0.004 * (t * 0.9).sin()][a])
                * calm
        });
        // (What it looks at does not turn with it.)
        for a in 0..2 {
            p.gaze[i][a] -= 0.85 * p.head[i][a];
        }
    }
    let mut blinks = Vec::new();
    let mut t = d.within(0.7, 2.2);
    while t < lasts - 0.3 {
        blinks.push(t);
        t += if d.one() < 0.12 {
            0.32
        } else {
            d.within(1.6, 4.6)
        };
    }
    let phases: Vec<f32> = (0..8).map(|_| d.one() * TAU).collect();
    for i in 0..n {
        let t = p.times[i];
        // (It must come back to where it began: it is played in a loop.)
        let calm = lisse(0.0, 0.25, t) * lisse(lasts, lasts - 0.25, t);
        let wave = |k: usize, f: f32| (t * f * TAU + phases[k]).sin();
        let mut set = |name: &str, v: f32| {
            if let Some(k) = find(name) {
                p.weights[i][k] += v;
            }
        };
        for (name, v) in spirit {
            set(name, *v);
        }
        // A blink: down in eight hundredths of a second, up in fifteen.
        let shut = blinks
            .iter()
            .map(|b| lisse(-0.08, 0.0, t - b) * lisse(0.17, 0.035, t - b))
            .fold(0.0, f32::max);
        for s in ["_L", "_R"] {
            set(&format!("eyeBlink{s}"), shut);
            set(
                &format!("eyeLookDown{s}"),
                (-p.gaze[i][1] * 2.2).max(0.0) * (1.0 - shut),
            );
            set(
                &format!("eyeLookUp{s}"),
                (p.gaze[i][1] * 2.2).max(0.0) * (1.0 - shut),
            );
            set(
                &format!("cheekSquint{s}"),
                0.05 * (1.0 + wave(0, 0.13)) * calm,
            );
            set(
                &format!("browInnerUp{s}"),
                0.08 * wave(1, 0.21).max(0.0) * calm,
            );
            set(
                &format!("browOuterUp{s}"),
                0.09 * wave(2, 0.17).max(0.0) * calm,
            );
            set(
                &format!("mouthPress{s}"),
                0.06 * wave(3, 0.11).max(0.0) * calm,
            );
        }
        set("mouthSmile_L", 0.05 * wave(4, 0.09).max(0.0) * calm);
        set("mouthSmile_R", 0.04 * wave(4, 0.09).max(0.0) * calm);
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_becomes_shapes_and_a_p_shuts_the_lips() {
        use Sound::*;
        let fr = |t: &str| sounds(t, Reads::French);
        assert_eq!(fr("papa"), [Shut, Open, Shut, Open]);
        assert_eq!(fr("bonjour"), [Shut, Nasal, Hush, Pout, Back]);
        assert_eq!(fr("chaud."), [Hush, Round, Rest, Rest]);
        assert_eq!(fr("lune"), [Tip, Thin, Tip]);
        assert_eq!(fr("animal")[..2], [Open, Tip]);
        assert_eq!(fr("carte"), [Back, Open, Back, Tip]);
        assert!(fr("Il fait beau, aujourd'hui !").len() > 10);
        assert_eq!(
            sounds("the ship", Reads::English),
            [Between, Half, Hush, Wide, Shut]
        );
        let names: Vec<String> = [
            "jawOpen",
            "mouthPress_L",
            "eyeBlink_L",
            "tongueTipUp",
            "tongueBack",
        ]
        .map(String::from)
        .to_vec();
        // The tip of the tongue goes up on an l, its back on a k; and it is up while the lips say something else.
        let at = |text: &str, k: usize| {
            speak(text, Reads::French, &names, &[], 3)
                .weights
                .iter()
                .map(|w| w[k])
                .fold(0.0f32, f32::max)
        };
        assert!(at("la la la", 3) > 0.7 && at("la la la", 4) < 0.05 && at("coco", 4) > 0.6);
        let p = speak("papa papa", Reads::French, &names, &[], 3);
        let jaw: Vec<f32> = p.weights.iter().map(|w| w[0]).collect();
        let (most, least) = (
            jaw.iter().fold(0.0f32, |a, b| a.max(*b)),
            jaw[jaw.len() / 2 - 12..jaw.len() / 2 + 12]
                .iter()
                .fold(9.0f32, |a, b| a.min(*b)),
        );
        assert!(
            most > 0.2 && least < 0.6 * most,
            "the jaw opens and closes: {most} {least}"
        );
        assert!(
            jaw.windows(2).all(|w| (w[0] - w[1]).abs() < 0.13),
            "without a jerk"
        );
        assert!(
            live(12.0, &names, &[], 5)
                .weights
                .iter()
                .any(|w| w[2] > 0.9),
            "it blinks"
        );
    }

    #[test]
    fn lips_meet_on_a_p_even_in_a_smile() {
        let m = crate::model::Model::shipped();
        let names: Vec<String> = m.expressions.iter().map(|e| e.0.clone()).collect();
        let spirit = crate::mood::mixed(&[("joy", 0.8)]);
        let said = [Sound::Open, Sound::Shut, Sound::Open]
            .iter()
            .enumerate()
            .map(|(i, s)| Said {
                sound: *s,
                at: 0.4 + 0.12 * i as f32,
                lasts: 0.12,
            })
            .collect::<Vec<_>>();
        let p = say(&said, &names, &spirit, 1);
        // How far apart the lips are, inside, at this instant.
        let apart = |t: f32| -> f32 {
            let w = &p.weights[(t * RATE).round() as usize];
            let y = |i: u32| {
                m.neutral[i as usize].y
                    + m.expressions
                        .iter()
                        .zip(w)
                        .filter(|(_, w)| **w != 0.0)
                        .filter_map(|((_, s), w)| {
                            s.at.iter().position(|a| *a == i).map(|k| s.by[k].y * w)
                        })
                        .sum::<f32>()
            };
            [(61, 67), (62, 66), (63, 65)]
                .iter()
                .map(|(a, b)| y(crate::model::LANDMARKS[*a]) - y(crate::model::LANDMARKS[*b]))
                .fold(f32::MIN, f32::max)
        };
        assert!(apart(0.46) > 0.006, "open on the a: {}", apart(0.46));
        assert!(apart(0.58).abs() < 0.0012, "shut on the p: {}", apart(0.58));
    }
}
