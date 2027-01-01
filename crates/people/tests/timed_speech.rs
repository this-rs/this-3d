//! Exercise the public bridge against the full shipped face. These nonzero
//! identifiers are fixtures, not a claim about a recorded clip.
#![cfg(feature = "make")]

use this_3d_people::{
    model::{LANDMARKS, Model},
    speech::Sound,
    timed_speech::{Articulation, ClipClock, Error, SampledPlay, SampledSound},
};

fn phrase(rate: u32) -> (ClipClock, Vec<SampledSound>) {
    use Sound::*;
    let phones = [Rest, Open, Shut, Open, Tip, Back, Thin, Rest]
        .into_iter()
        .enumerate()
        .map(|(i, sound)| SampledSound {
            sound,
            first: i as u32 * 120 * rate / 1000,
            end: (i as u32 + 1) * 120 * rate / 1000,
        })
        .collect::<Vec<_>>();
    let clip = ClipClock {
        pcm_sha256: [1; 32],
        annotation_sha256: [2; 32],
        rate,
        samples: phones.last().unwrap().end,
    };
    (clip, phones)
}

#[test]
fn same_motion_before_and_after_binding_even_between_keys() {
    let m = Model::shipped();
    let names = m
        .expressions
        .iter()
        .map(|e| e.0.clone())
        .collect::<Vec<_>>();
    let feelings = [("joy", 0.8)];
    for rate in [22051, 48000] {
        let (clip, phones) = phrase(rate);
        let source = Articulation::new(rate, clip.samples, &phones, &feelings, 1).unwrap();
        let play = source.clone().bind(clip).unwrap();
        let direct = SampledPlay::new(clip, &phones, &names, &feelings, 1).unwrap();
        assert_eq!(play.compact_keys(), direct.compact_keys());
        assert_eq!(play.native_play().weights, direct.native_play().weights);
        let mut weights = vec![0.0; names.len()];
        let mut previous = source.at_sample(0).unwrap();
        for s in 0..=clip.samples {
            let frame = source.at_sample(s).unwrap();
            play.weights_at_pcm_sample(s, &mut weights).unwrap();
            assert_eq!(frame.jaw_open, weights[m.expression("jawOpen").unwrap()]);
            assert_eq!(
                frame.tongue_tip,
                weights[m.expression("tongueTipUp").unwrap()]
            );
            assert_eq!(play.at_pcm_sample(s).unwrap().weights[0], frame.jaw_open);
            assert!((frame.lip_gap_m - previous.lip_gap_m).abs() < 0.00005);
            previous = frame;
            if s % 1783 == 0 || s == clip.samples {
                // Independently deform the actual landmarks at the sample.
                let point = |k: usize| {
                    let i = LANDMARKS[k];
                    let mut p = m.neutral[i as usize];
                    for ((_, shape), w) in m.expressions.iter().zip(&weights) {
                        if let Some(j) = shape.at.iter().position(|v| *v == i) {
                            p += shape.by[j] * *w;
                        }
                    }
                    p
                };
                assert!((frame.lip_gap_m - (point(62).y - point(66).y)).abs() < 1e-7);
                assert!((frame.lip_width_m - (point(64).x - point(60).x).abs()).abs() < 1e-7);
            }
        }
        let middle = |i: usize| {
            source
                .at_sample((phones[i].first + phones[i].end) / 2)
                .unwrap()
        };
        assert!(middle(1).lip_gap_m > 0.006);
        assert!(middle(2).lip_gap_m.abs() < 0.0012);
        assert!(middle(4).tongue_tip > 0.5);
        assert!(middle(5).tongue_back > 0.5);
        assert!(middle(6).lip_pucker > 0.5);
        assert!(middle(6).tongue_blade > 0.4);
        for p in &phones {
            assert_eq!(play.sound_at_pcm_sample(p.first), Ok(*p));
            assert_eq!(play.sound_at_pcm_sample(p.end - 1), Ok(*p));
        }
        assert_eq!(
            play.sound_at_pcm_sample(clip.samples),
            Err(Error::OutOfClip)
        );
        assert_eq!(source.at_sample(clip.samples + 1), Err(Error::OutOfClip));
        assert_eq!(play.weights_at_pcm_sample(0, &mut []), Err(Error::Rig));
        assert_eq!(
            play.weights_at_pcm_sample(clip.samples + 1, &mut weights),
            Err(Error::OutOfClip)
        );
    }
}

#[test]
fn wrong_clocks_and_missing_identifiers_never_bind() {
    let (clip, phones) = phrase(44100);
    let source = Articulation::new(clip.rate, clip.samples, &phones, &[], 2).unwrap();
    for other in [
        ClipClock {
            samples: clip.samples + 1,
            ..clip
        },
        ClipClock {
            rate: clip.rate - 1,
            ..clip
        },
        ClipClock {
            pcm_sha256: [0; 32],
            ..clip
        },
        ClipClock {
            annotation_sha256: [0; 32],
            ..clip
        },
    ] {
        assert_eq!(source.clone().bind(other).unwrap_err(), Error::Clock);
    }
    assert_eq!(
        Articulation::new(0, clip.samples, &phones, &[], 2).unwrap_err(),
        Error::Clock
    );
    assert_eq!(
        Articulation::new(clip.rate, clip.samples, &phones[1..], &[], 2).unwrap_err(),
        Error::Intervals
    );
    assert_eq!(
        Articulation::new(clip.rate, clip.samples, &phones, &[("joy", f32::NAN)], 2).unwrap_err(),
        Error::Feeling
    );
}

#[test]
fn report_central_lip_contact_across_pacing_and_mood() {
    // Probe the same 1.2 mm criterion as speech::lips_meet_on_a_p_even_in_a_smile
    // at a sample cursor, including keys lying between two animation frames.
    use this_3d_people::mood::FEELINGS;
    let rate = 48000;
    let mut misses = 0;
    for ms in [40, 75, 120, 190] {
        let n = ms * 48;
        let phones = [Sound::Rest, Sound::Open, Sound::Shut, Sound::Open]
            .into_iter()
            .enumerate()
            .map(|(i, sound)| SampledSound {
                sound,
                first: i as u32 * n,
                end: (i as u32 + 1) * n,
            })
            .collect::<Vec<_>>();
        for (mood, _) in FEELINGS {
            let source = Articulation::new(rate, 4 * n, &phones, &[(mood, 1.)], 31).unwrap();
            let gap = source.at_sample(5 * n / 2).unwrap().lip_gap_m;
            let open = source.at_sample(3 * n / 2).unwrap().lip_gap_m;
            assert!(gap < open, "{ms} ms, {mood}, {gap} vs {open}");
            if gap.abs() >= 0.0012 {
                misses += 1;
                println!("contact missed: {ms} ms, {mood}, gap {:.3} mm", gap * 1000.);
            }
        }
    }
    println!(
        "central lip gap outside ±1.2 mm: {misses}/{}",
        FEELINGS.len() * 4
    );
}
