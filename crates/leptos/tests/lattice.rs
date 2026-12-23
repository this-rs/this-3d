#![cfg(not(target_arch = "wasm32"))]

use leptos::prelude::*;
use this_3d_lattice::Surface;
use this_3d_leptos::{Eye, LatticeView};

fn seen(eye: &Eye, aspect: f64, [x, y, z]: [f64; 3]) -> [f64; 3] {
    let m = eye.clip(aspect).map(f64::from);
    let row = |k: usize| m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
    [row(0) / row(3), row(1) / row(3), row(2) / row(3)]
}

#[test]
fn what_is_looked_at_is_in_the_middle_and_the_edges_are_where_the_angle_says() {
    let near = |a: [f64; 3], b: [f64; 3]| {
        assert!((0..3).all(|k| (a[k] - b[k]).abs() < 1e-5), "{a:?} {b:?}");
    };
    // Along x, from ten metres away, a right angle from top to bottom: at five metres one sees five up and five down.
    let eye = Eye {
        position: [10., 2., 0.],
        target: [0., 2., 0.],
        fov: 90.,
        near: 1.,
        far: 100.,
    };
    let depth = |far: f64| (101. - 200. / far) / 99.;
    near(seen(&eye, 2., [5., 2., 0.]), [0., 0., depth(5.)]);
    near(seen(&eye, 2., [5., 7., 0.]), [0., 1., depth(5.)]);
    // Its right is towards −z, and twice as wide.
    near(seen(&eye, 2., [5., -3., -10.]), [1., -1., depth(5.)]);
    near(seen(&eye, 2., [9., 2., 0.]), [0., 0., -1.]);
    near(seen(&eye, 2., [-90., 2., 0.]), [0., 0., 1.]);
    // Straight down there is no up: what is seen is still made of numbers.
    let down = Eye {
        position: [0., 5., 0.],
        target: [0., 0., 0.],
        ..eye
    };
    assert!(down.clip(1.).iter().all(|v| v.is_finite()));
}

#[test]
fn a_server_tells_what_is_shown_and_draws_nothing() {
    Owner::new().with(|| {
        let surface = RwSignal::new(Surface {
            positions: vec![42.5; 9],
            ..Surface::default()
        });
        let output = view! {
            <LatticeView surface=surface eye=Eye::default() width=128u32 height=64u32 label="Flag & rope" />
        }
        .to_html();
        assert!(output.contains("Flag &amp; rope"), "{output}");
        assert!(output.contains("role=\"img\"") && !output.contains("42.5"));
    });
}
