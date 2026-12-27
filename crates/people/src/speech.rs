//! What a face does when it speaks: a text, letter by letter, becomes the shapes a mouth goes through — it closes on a p, rounds on an o, shows its teeth on an i —, each
//! already leaning towards the next. And what it does when it does not: it blinks, its gaze wanders, its brows live.

use crate::genes::{Dice, lisse};

/// The shapes of a mouth that speaks: which expressions make each, and how far the jaw is (0 to 1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sound { Rest, Shut, Bite, Tongue, Hiss, Hush, Back, Open, Half, Wide, Round, Pout, Nasal }

impl Sound {
    /// Its expressions; how long it lasts (seconds); how much it holds to its own shape against its neighbours (a p always closes).
    fn shape(self) -> (&'static [(&'static str, f32)], f32, f32) {
        match self {
            Self::Rest => (&[], 0.16, 0.6),
            Self::Shut => (&[("mouthClose", 0.03), ("jawOpen", 0.03), ("mouthPress_L", 0.35), ("mouthPress_R", 0.35), ("mouthRollLower", 0.18), ("mouthRollUpper", 0.15)], 0.085, 1.6),
            Self::Bite => (&[("jawOpen", 0.05), ("mouthRollLower", 0.62), ("mouthUpperUp_L", 0.28), ("mouthUpperUp_R", 0.28), ("mouthShrugLower", 0.25)], 0.095, 1.35),
            Self::Tongue => (&[("jawOpen", 0.13), ("mouthLowerDown_L", 0.28), ("mouthLowerDown_R", 0.28), ("mouthUpperUp_L", 0.16), ("mouthUpperUp_R", 0.16), ("mouthStretch_L", 0.1), ("mouthStretch_R", 0.1)], 0.075, 0.75),
            Self::Hiss => (&[("jawOpen", 0.05), ("mouthLowerDown_L", 0.42), ("mouthLowerDown_R", 0.42), ("mouthUpperUp_L", 0.24), ("mouthUpperUp_R", 0.24), ("mouthStretch_L", 0.25), ("mouthStretch_R", 0.25), ("mouthSmile_L", 0.12), ("mouthSmile_R", 0.12)], 0.1, 1.0),
            Self::Hush => (&[("jawOpen", 0.08), ("mouthFunnel", 0.6), ("mouthPucker", 0.18), ("mouthLowerDown_L", 0.15), ("mouthLowerDown_R", 0.15)], 0.105, 1.0),
            Self::Back => (&[("jawOpen", 0.17), ("mouthLowerDown_L", 0.18), ("mouthLowerDown_R", 0.18), ("mouthUpperUp_L", 0.1), ("mouthUpperUp_R", 0.1)], 0.08, 0.5),
            Self::Open => (&[("jawOpen", 0.36), ("mouthLowerDown_L", 0.3), ("mouthLowerDown_R", 0.3), ("mouthUpperUp_L", 0.2), ("mouthUpperUp_R", 0.2), ("mouthStretch_L", 0.08), ("mouthStretch_R", 0.08)], 0.135, 1.1),
            Self::Half => (&[("jawOpen", 0.21), ("mouthLowerDown_L", 0.28), ("mouthLowerDown_R", 0.28), ("mouthUpperUp_L", 0.2), ("mouthUpperUp_R", 0.2), ("mouthStretch_L", 0.15), ("mouthStretch_R", 0.15)], 0.115, 0.9),
            Self::Wide => (&[("jawOpen", 0.08), ("mouthSmile_L", 0.32), ("mouthSmile_R", 0.32), ("mouthStretch_L", 0.25), ("mouthStretch_R", 0.25), ("mouthLowerDown_L", 0.3), ("mouthLowerDown_R", 0.3), ("mouthUpperUp_L", 0.18), ("mouthUpperUp_R", 0.18)], 0.105, 1.0),
            Self::Round => (&[("jawOpen", 0.2), ("mouthFunnel", 0.5), ("mouthPucker", 0.3)], 0.125, 1.1),
            Self::Pout => (&[("jawOpen", 0.09), ("mouthPucker", 0.78), ("mouthFunnel", 0.25)], 0.115, 1.15),
            Self::Nasal => (&[("jawOpen", 0.27), ("mouthFunnel", 0.28), ("mouthLowerDown_L", 0.15), ("mouthLowerDown_R", 0.15)], 0.14, 1.0),
        }
    }
}

/// The sounds of a text, as French is read (and near enough for its neighbours): the longest group of letters first.
pub fn sounds(text: &str) -> Vec<Sound> {
    use Sound::*;
    const READ: [(&str, &[Sound]); 66] = [
        ("eaux", &[Round]), ("eau", &[Round]), ("ille", &[Wide, Half]), ("aient", &[Half]), ("oin", &[Pout, Half]), ("ain", &[Half]), ("ein", &[Half]), ("ien", &[Wide, Half]), ("ion", &[Wide, Nasal]), ("oui", &[Pout, Wide]), ("ouill", &[Pout, Wide]),
        ("oi", &[Pout, Open]), ("ou", &[Pout]), ("où", &[Pout]), ("au", &[Round]), ("ai", &[Half]), ("ei", &[Half]), ("eu", &[Pout]), ("œu", &[Pout]), ("on", &[Nasal]), ("om", &[Nasal]), ("an", &[Open]), ("am", &[Open, Shut]), ("en", &[Open]), ("em", &[Open]), ("in", &[Half]), ("un", &[Half]),
        ("ch", &[Hush]), ("ph", &[Bite]), ("qu", &[Back]), ("gn", &[Tongue, Wide]), ("ss", &[Hiss]), ("ll", &[Tongue]), ("tt", &[Tongue]), ("nn", &[Tongue]), ("mm", &[Shut]), ("pp", &[Shut]), ("rr", &[Back]), ("ff", &[Bite]),
        ("a", &[Open]), ("à", &[Open]), ("â", &[Open]), ("é", &[Half]), ("è", &[Half]), ("ê", &[Half]), ("e", &[Pout]), ("i", &[Wide]), ("î", &[Wide]), ("y", &[Wide]), ("o", &[Round]), ("ô", &[Round]), ("u", &[Pout]), ("û", &[Pout]),
        ("b", &[Shut]), ("p", &[Shut]), ("m", &[Shut]), ("f", &[Bite]), ("v", &[Bite]), ("w", &[Pout]), ("j", &[Hush]), ("s", &[Hiss]), ("z", &[Hiss]), ("x", &[Back, Hiss]), ("ç", &[Hiss]), ("r", &[Back]), ("h", &[]),
    ];
    let mut out = Vec::new();
    for word in text.to_lowercase().split_inclusive(|c: char| c.is_whitespace() || ",;:.!?…".contains(c)) {
        let mut letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
        // (The end of a word is often silent.)
        if letters.len() > 3 { if letters.ends_with(&['e', 's']) || letters.ends_with(&['e', 'n', 't']) { let n = if letters.ends_with(&['e', 's']) { 2 } else { 3 }; letters.truncate(letters.len() - n); } else if matches!(letters.last(), Some('e' | 's' | 't' | 'd' | 'x' | 'p' | 'z')) { letters.pop(); } }
        let mut i = 0;
        while i < letters.len() {
            let rest: String = letters[i..].iter().collect();
            // (A vowel after « on », « an »… takes its n back.)
            let found = READ.iter().find(|(k, _)| { let n = k.chars().count(); rest.starts_with(k) && !(n > 1 && (k.ends_with('n') || k.ends_with('m')) && letters.get(i + n).is_some_and(|c| "aeiouyéèêàâîôûn".contains(*c))) });
            match found {
                Some((k, s)) => { out.extend_from_slice(s); i += k.chars().count(); }
                None => { let next = letters.get(i + 1).copied().unwrap_or(' '); match letters[i] { 'c' => out.push(if "eiyéè".contains(next) { Hiss } else { Back }), 'g' => out.push(if "eiyéè".contains(next) { Hush } else { Back }), 'k' | 'q' => out.push(Back), 't' | 'd' | 'n' | 'l' => out.push(Tongue), _ => {} } i += 1; }
            }
        }
        if word.ends_with(|c: char| ",;:.!?…".contains(c)) { out.extend([Rest, Rest]); }
    }
    out.dedup_by(|a, b| a == b && *a != Rest);
    out
}

/// Curves: for each instant, how much of each expression (in the order of `names`), and where the eyes turn (radians: to their left, up).
#[derive(Debug, Clone, Default)]
pub struct Play { pub times: Vec<f32>, pub weights: Vec<Vec<f32>>, pub gaze: Vec<[f32; 2]> }

const RATE: f32 = 30.0;

/// A face that says this. `spirit`: what it feels while it speaks, as expressions that stay.
pub fn speak(text: &str, names: &[String], spirit: &[(&str, f32)], seed: u64) -> Play {
    let mut d = Dice(seed ^ 0x5A1D);
    let mut at = 0.3f32;
    // Each sound: its middle, how long it reaches on both sides, its shape.
    let mut said: Vec<(f32, f32, f32, Vec<(usize, f32)>)> = Vec::new();
    for s in sounds(text) {
        let (shape, lasts, holds) = s.shape();
        let lasts = lasts * d.within(0.85, 1.2);
        let force = d.within(0.85, 1.15);
        said.push((at + lasts * 0.5, lasts * 0.62, holds, shape.iter().filter_map(|(n, w)| Some((names.iter().position(|x| x == n)?, w * force))).collect()));
        at += lasts;
    }
    let mut p = live(at + 0.5, names, spirit, seed);
    for (t, w) in p.times.iter().zip(&mut p.weights) {
        let (mut sum, mut shape) = (0.35f32, vec![0.0f32; names.len()]);
        for (middle, reach, holds, what) in &said {
            let k = holds * (-((t - middle) / reach).powi(2)).exp();
            if k < 1e-3 { continue; }
            sum += k;
            for (i, v) in what { shape[*i] += k * v; }
        }
        for (a, b) in w.iter_mut().zip(shape) { *a += b / sum; }
    }
    p
}

/// A face that waits: it blinks, looks about, breathes.
pub fn live(lasts: f32, names: &[String], spirit: &[(&str, f32)], seed: u64) -> Play {
    let mut d = Dice(seed ^ 0x11FE);
    let find = |n: &str| names.iter().position(|x| x == n);
    let n = (lasts * RATE).ceil() as usize + 1;
    let mut p = Play { times: (0..n).map(|i| i as f32 / RATE).collect(), weights: vec![vec![0.0; names.len()]; n], gaze: vec![[0.0; 2]; n] };
    // Its gaze jumps, holds, and jumps again; its lids go with it.
    let (mut next, mut from, mut to) = (d.within(0.6, 1.6), [0.0f32; 2], [0.0f32; 2]);
    let mut left = 0.0f32;
    for (i, t) in p.times.iter().enumerate() {
        if *t >= next { from = to; left = *t; to = if d.one() < 0.45 { [0.0, 0.0] } else { [0.14 * d.both(), 0.07 * d.both()] }; next = t + d.within(0.5, 2.4); }
        let k = lisse(0.0, 0.05, t - left);
        p.gaze[i] = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
    }
    let mut blinks = Vec::new();
    let mut t = d.within(0.7, 2.2);
    while t < lasts - 0.3 { blinks.push(t); t += if d.one() < 0.12 { 0.32 } else { d.within(1.6, 4.6) }; }
    let phases: Vec<f32> = (0..8).map(|_| d.one() * 6.28).collect();
    for i in 0..n {
        let t = p.times[i];
        // (It must come back to where it began: it is played in a loop.)
        let calm = lisse(0.0, 0.25, t) * lisse(lasts, lasts - 0.25, t);
        let wave = |k: usize, f: f32| (t * f * 6.28 + phases[k]).sin();
        let mut set = |name: &str, v: f32| if let Some(k) = find(name) { p.weights[i][k] += v; };
        for (name, v) in spirit { set(name, *v); }
        // A blink: down in eight hundredths of a second, up in fifteen.
        let shut = blinks.iter().map(|b| lisse(-0.08, 0.0, t - b) * lisse(0.17, 0.035, t - b)).fold(0.0, f32::max);
        for s in ["_L", "_R"] {
            set(&format!("eyeBlink{s}"), shut);
            set(&format!("eyeLookDown{s}"), (-p.gaze[i][1] * 2.2).max(0.0) * (1.0 - shut));
            set(&format!("eyeLookUp{s}"), (p.gaze[i][1] * 2.2).max(0.0) * (1.0 - shut));
            set(&format!("cheekSquint{s}"), 0.05 * (1.0 + wave(0, 0.13)) * calm);
            set(&format!("browInnerUp{s}"), 0.08 * wave(1, 0.21).max(0.0) * calm);
            set(&format!("browOuterUp{s}"), 0.09 * wave(2, 0.17).max(0.0) * calm);
            set(&format!("mouthPress{s}"), 0.06 * wave(3, 0.11).max(0.0) * calm);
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
        assert_eq!(sounds("papa"), [Shut, Open, Shut, Open]);
        assert_eq!(sounds("bonjour"), [Shut, Nasal, Hush, Pout, Back]);
        assert_eq!(sounds("chaud."), [Hush, Round, Rest, Rest]);
        assert_eq!(sounds("animal")[0], Open);
        assert!(sounds("Il fait beau, aujourd'hui !").len() > 10);
        let names: Vec<String> = ["jawOpen", "mouthPress_L", "eyeBlink_L"].map(String::from).to_vec();
        let p = speak("papa papa", &names, &[], 3);
        let jaw: Vec<f32> = p.weights.iter().map(|w| w[0]).collect();
        let (most, least) = (jaw.iter().fold(0.0f32, |a, b| a.max(*b)), jaw[jaw.len() / 2 - 12..jaw.len() / 2 + 12].iter().fold(9.0f32, |a, b| a.min(*b)));
        assert!(most > 0.2 && least < 0.6 * most, "the jaw opens and closes: {most} {least}");
        assert!(jaw.windows(2).all(|w| (w[0] - w[1]).abs() < 0.12), "without a jerk");
        assert!(live(12.0, &names, &[], 5).weights.iter().any(|w| w[2] > 0.9), "it blinks");
    }
}
