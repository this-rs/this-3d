//! Places that need room, where the best answer is known.
use glam::Vec3;
use this_3d_surface::strew;

#[test]
fn as_many_are_taken_as_there_is_room_for() {
    // A line of places a millimetre apart, each needing ten: one in ten, and the last.
    let p: Vec<Vec3> = (0..101).map(|i| Vec3::X * 0.001 * i as f32).collect();
    let s = strew(&p, &[1.0; 101], &[0.009_9; 101], 3).unwrap();
    assert!((10..=11).contains(&s.taken.len()), "{:?}", s.taken);
    for w in s.taken.windows(2) {
        assert!(p[w[1]].distance(p[w[0]]) >= 0.009_8);
    }
}

#[test]
fn what_is_wanted_more_is_taken_first_and_what_is_not_never() {
    let p = [Vec3::ZERO, Vec3::X * 0.004, Vec3::X * 0.008, Vec3::X * 0.05];
    // The middle one is worth more than the two it keeps away.
    let one = strew(&p, &[1.0, 2.5, 1.0, 0.0], &[0.006; 4], 1).unwrap();
    assert_eq!(one.taken, [1]);
    let two = strew(&p, &[1.0, 1.5, 1.0, 0.0], &[0.006; 4], 1).unwrap();
    assert_eq!(two.taken, [0, 2]);
}

#[test]
fn over_a_ball_they_are_close_to_as_close_as_can_be() {
    // Strewn by chance on a ball of ten centimetres; each needs two and a half.
    let mut x = 7u64;
    let mut dice = || {
        x = x
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((x >> 33) as f32 / (1u64 << 31) as f32) * 2.0 - 1.0
    };
    let p: Vec<Vec3> = (0..5000)
        .map(|_| Vec3::new(dice(), dice(), dice()))
        .filter(|v| (0.1..1.0).contains(&v.length()))
        .map(|v| v.normalize() * 0.1)
        .collect();
    let room = 0.025;
    let s = strew(&p, &vec![1.0; p.len()], &vec![room; p.len()], 5).unwrap();
    let n = s.taken.len() as f32;
    // As circles that touch: 0.907 of a plane at the very best; put one after the other by chance, 0.55.
    let cover = n * (room / 2.0).powi(2) / (4.0 * 0.1f32.powi(2));
    assert!((0.58..0.907).contains(&cover), "{n} places cover {cover}");
    for (i, a) in s.taken.iter().enumerate() {
        for b in &s.taken[..i] {
            assert!(p[*a].distance(p[*b]) >= room);
        }
    }
    // The same places, the same seed: the same answer.
    assert_eq!(
        strew(&p, &vec![1.0; p.len()], &vec![room; p.len()], 5)
            .unwrap()
            .taken,
        s.taken
    );
}
