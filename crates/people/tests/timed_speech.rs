//! Exercise the public bridge against the full shipped face. Nonzero
//! identifiers here stand for synthetic test fixtures.
#![cfg(feature = "make")]

use this_3d_people::{
    model::{LANDMARKS, Model},
    speech::Sound,
    timed_speech::{Articulation, ClipClock, Error, SampledPlay, SampledSound},
};

// Independently deform a landmark on the actual model.
fn point(m: &Model, weights: &[f32], k: usize) -> glam::Vec3 {
    let i = LANDMARKS[k];
    let mut p = m.neutral[i as usize];
    for ((_, shape), w) in m.expressions.iter().zip(weights) {
        if let Some(j) = shape.at.iter().position(|v| *v == i) {
            p += shape.by[j] * *w;
        }
    }
    p
}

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
    let feelings = [];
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
                let point = |k| point(m, &weights, k);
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
    // Apply the 1.2 mm tolerance from lips_meet_on_a_p_even_in_a_smile
    // to the centre, at a sample cursor including fractional key positions.
    use this_3d_people::mood::FEELINGS;
    let model = Model::shipped();
    let names = model
        .expressions
        .iter()
        .map(|e| e.0.clone())
        .collect::<Vec<_>>();
    let mut weights = vec![0.; names.len()];
    let rate = 48000;
    let mut misses = [0; 2];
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
            let clip = ClipClock {
                rate,
                samples: 4 * n,
                pcm_sha256: [1; 32],
                annotation_sha256: [2; 32],
            };
            let feelings = [(mood, 1.)];
            let original = SampledPlay::new(clip, &phones, &names, &feelings, 31).unwrap();
            let source = Articulation::new(rate, clip.samples, &phones, &feelings, 31).unwrap();
            let s = 5 * n / 2;
            let gap = source.at_sample(s).unwrap().lip_gap_m;
            let open = source.at_sample(3 * n / 2).unwrap().lip_gap_m;
            assert!(gap < open, "{ms} ms, {mood}, {gap} vs {open}");
            let play = source.bind(clip).unwrap();
            assert_eq!(play.native_play().head, original.native_play().head);
            assert_eq!(play.native_play().gaze, original.native_play().gaze);
            for (i, p) in [&original, &play].into_iter().enumerate() {
                p.weights_at_pcm_sample(s, &mut weights).unwrap();
                let measured = point(model, &weights, 62).y - point(model, &weights, 66).y;
                if i == 1 {
                    assert!((measured - gap).abs() < 1e-7);
                }
                if measured.abs() >= 0.0012 {
                    misses[i] += 1;
                    println!(
                        "contact missed in condition {i}: {ms} ms, {mood}, gap {:.3} mm",
                        measured * 1000.
                    );
                }
            }
        }
    }
    println!(
        "central lip gap outside ±1.2 mm (original, bilabial priority): {misses:?}/{}",
        FEELINGS.len() * 4
    );
    assert_eq!(misses[1], 0);
}

#[test]
fn held_out_mixtures_and_neighbours_at_three_lip_landmarks() {
    use Sound::*;
    let m = Model::shipped();
    let names = m
        .expressions
        .iter()
        .map(|e| e.0.clone())
        .collect::<Vec<_>>();
    let mut weights = vec![0.; names.len()];
    let rate = 22051;
    let mut misses = [0; 2];
    let mut peak = [0f32; 2];
    let mut cases = 0;
    for (before, after) in [(Round, Thin), (Wide, Open), (Back, Hush), (Bite, Round)] {
        for (ms, offset) in [(33, 6), (89, 19), (154, 11)] {
            let at = |i| (offset + ms * i) * rate / 1000;
            let phones = [Rest, before, Shut, after]
                .into_iter()
                .enumerate()
                .map(|(i, sound)| SampledSound {
                    sound,
                    first: if i == 0 { 0 } else { at(i as u32) },
                    end: at(i as u32 + 1),
                })
                .collect::<Vec<_>>();
            let clip = ClipClock {
                rate,
                samples: at(4),
                pcm_sha256: [1; 32],
                annotation_sha256: [2; 32],
            };
            let s = (at(2) + at(3)) / 2;
            for feelings in [
                [("joy", 0.4), ("surprise", 0.7)],
                [("anger", 0.7), ("tenderness", 0.6)],
            ] {
                cases += 1;
                let old = SampledPlay::new(clip, &phones, &names, &feelings, 907).unwrap();
                let new = Articulation::new(rate, clip.samples, &phones, &feelings, 907)
                    .unwrap()
                    .bind(clip)
                    .unwrap();
                for (i, p) in [old, new].iter().enumerate() {
                    p.weights_at_pcm_sample(s, &mut weights).unwrap();
                    let gap = [(61, 67), (62, 66), (63, 65)]
                        .into_iter()
                        .map(|(a, b)| (point(m, &weights, a).y - point(m, &weights, b).y).abs())
                        .fold(0., f32::max);
                    misses[i] += usize::from(gap >= 0.0012);
                    if i == 1 && gap >= 0.0012 {
                        println!(
                            "residual contact error {before:?}/Shut/{after:?}, {ms} ms, {feelings:?}, {:.3} mm",
                            gap * 1000.
                        );
                    }
                    peak[i] = peak[i].max(gap);
                }
            }
        }
    }
    println!(
        "held-out three-point misses {misses:?}/{cases}, worst absolute mm {:?}",
        peak.map(|x| x * 1000.)
    );
    assert!(misses[1] <= misses[0] && peak[1] <= peak[0]);
    // Regression ceiling from the held-out sweep. Two cases still exceed
    // the contact tolerance, so this is not a universal closure guarantee.
    assert!(misses[1] <= 2 && peak[1] <= 0.00157);
}
