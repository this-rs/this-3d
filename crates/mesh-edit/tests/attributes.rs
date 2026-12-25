//! What the points of a figure carry, the weights of its bones, the displacements of its shapes and their colours, when its
//! surface is cut finer or made again: it goes with them, or is given back from the nearest place of what there was.
mod commun;
use commun::LARGE;
use serde_json::{Value, json};
use this_3d_mesh_edit::poly::{Erreur, Maillage, appliquer};
use this_3d_mesh_edit::wire::edit_mesh_json;

/// A tube open at both ends, with a ring that is sharp, made of triangles.
fn tube() -> Maillage {
    let mut m = commun::pile(json!([
        {"op": "cylinder", "radius": 0.4, "height": 2, "segments": 14, "rings": 6, "cap": false},
        {"op": "triangulate"},
        {"op": "noise", "amplitude": 0.03, "scale": 0.7, "seed": 3}
    ]));
    let level: Vec<bool> = m
        .positions
        .iter()
        .map(|p| (p[1] - 1.0 / 3.0).abs() < 0.15)
        .collect();
    let ring: Vec<_> = m
        .aretes()
        .into_iter()
        .filter(|(a, b)| level[*a as usize] && level[*b as usize])
        .collect();
    assert_eq!(ring.len(), 14, "one ring of the tube");
    m.vives = ring.into_iter().map(|e| (e, 255)).collect();
    m
}
fn with(m: &Maillage, ops: Value) -> Result<(Maillage, Vec<String>), Erreur> {
    appliquer(m.clone(), ops.as_array().unwrap(), LARGE).map(|r| (r.maillage, r.journal))
}
fn far(a: [f64; 3], b: [f64; 3]) -> f64 {
    (0..3).map(|k| (a[k] - b[k]).abs()).fold(0.0, f64::max)
}
/// What is linear in the place, between nought and one on this tube.
fn slope([x, y, z]: [f64; 3]) -> f64 {
    0.5 + 0.1 * x + 0.2 * y - 0.15 * z
}

const SCHEMES: [&str; 3] = ["loop", "midpoint", "catmull_clark"];

#[test]
fn what_points_carry_is_cut_as_their_places_are() {
    let mut m = tube();
    // Their places themselves, carried as a shape: what the rule gives to one it gives to the other, to the last bit.
    m.attrs.shapes.insert("place".into(), m.positions.clone());
    m.attrs.groups.insert(
        "slope".into(),
        m.positions.iter().map(|p| slope(*p)).collect(),
    );
    let bone = |k: usize| move |p: &[f64; 3]| ((p[1] + 1.0) * 3.0 - k as f64).clamp(0.0, 1.0);
    for k in 0..6 {
        m.attrs.groups.insert(
            format!("part-{k}"),
            m.positions
                .iter()
                .map(|p| bone(k)(p) - bone(k + 1)(p))
                .collect(),
        );
    }
    m.attrs.groups.insert(
        "part-rest".into(),
        m.positions
            .iter()
            .map(|p| 1.0 - bone(0)(p) + bone(6)(p))
            .collect(),
    );
    m.attrs.colors = Some(
        m.positions
            .iter()
            .map(|p| [slope(*p), p[1], 0.25, 1.0])
            .collect(),
    );
    for scheme in SCHEMES {
        for levels in [1, 2] {
            let (cut, journal) = with(
                &m,
                json!([{"op": "subdivide", "scheme": scheme, "levels": levels}]),
            )
            .unwrap();
            assert!(cut.positions.len() > 3 * m.positions.len());
            assert!(!journal[0].contains("abandonn"), "{journal:?}");
            assert_eq!(
                cut.attrs.shapes["place"], cut.positions,
                "{scheme}, {levels} levels"
            );
            let colors = cut.attrs.colors.as_ref().unwrap();
            for (i, p) in cut.positions.iter().enumerate() {
                let linear = cut.attrs.groups["slope"][i];
                assert!(
                    (linear - slope(*p)).abs() < 1e-12,
                    "{scheme}: {linear} at {p:?}"
                );
                assert!(
                    (colors[i][0] - linear).abs() < 1e-12 && (colors[i][1] - p[1]).abs() < 1e-12
                );
                assert!((colors[i][2] - 0.25).abs() < 1e-15 && (colors[i][3] - 1.0).abs() < 1e-14);
                let parts: Vec<f64> = cut
                    .attrs
                    .groups
                    .iter()
                    .filter(|(name, _)| name.starts_with("part-"))
                    .map(|(_, g)| g[i])
                    .collect();
                assert!(
                    (parts.iter().sum::<f64>() - 1.0).abs() < 1e-13,
                    "{scheme}: {parts:?}"
                );
                assert!(
                    parts.iter().all(|w| (-1e-15..=1.0 + 1e-15).contains(w)),
                    "{scheme}: {parts:?}"
                );
            }
        }
    }
}

#[test]
fn a_shape_that_is_cut_is_the_cut_of_that_shape() {
    let mut m = tube();
    let bulge = |[x, y, z]: [f64; 3]| {
        let by = 0.3 * (-4.0 * y * y).exp();
        [x * by, 0.05 * by, z * by]
    };
    let shape: Vec<_> = m.positions.iter().map(|p| bulge(*p)).collect();
    m.attrs.shapes.insert("bulge".into(), shape.clone());
    let mut taken = m.clone();
    taken
        .positions
        .iter_mut()
        .zip(&shape)
        .for_each(|(p, d)| (0..3).for_each(|k| p[k] += d[k]));
    for scheme in SCHEMES {
        let ops = json!([{"op": "subdivide", "scheme": scheme, "levels": 2}]);
        let ((cut, _), (whole, _)) = (with(&m, ops.clone()).unwrap(), with(&taken, ops).unwrap());
        let worst = cut
            .positions
            .iter()
            .zip(&cut.attrs.shapes["bulge"])
            .zip(&whole.positions)
            .map(|((p, d), q)| far([p[0] + d[0], p[1] + d[1], p[2] + d[2]], *q))
            .fold(0.0, f64::max);
        assert!(worst < 1e-14, "{scheme}: {worst} m apart");
    }
}

#[test]
fn a_sharp_ring_is_as_sharp_once_it_is_cut_by_its_middles() {
    let m = tube();
    let (cut, _) = with(
        &m,
        json!([{"op": "subdivide", "scheme": "midpoint", "levels": 2}]),
    )
    .unwrap();
    assert_eq!(cut.vives.len(), 4 * m.vives.len());
    let edges = cut.aretes();
    assert!(cut.vives.keys().all(|e| edges.binary_search(e).is_ok()));
}

#[test]
fn a_surface_that_is_made_again_is_given_back_what_it_carried() {
    let mut m = tube();
    m.attrs.groups.insert(
        "slope".into(),
        m.positions.iter().map(|p| slope(*p)).collect(),
    );
    m.attrs.shapes.insert(
        "turn".into(),
        m.positions
            .iter()
            .map(|p| [p[2], 0.1 * p[1], -p[0]])
            .collect(),
    );
    let (fine, _) = with(
        &m,
        json!([{"op": "subdivide", "scheme": "midpoint", "levels": 2}]),
    )
    .unwrap();
    let (bare, said) = with(&fine, json!([{"op": "decimate", "ratio": 0.3}])).unwrap();
    assert!(bare.attrs.is_empty() && said[0].contains("abandonn"));
    let (coarse, said) = with(
        &fine,
        json!([{"op": "decimate", "ratio": 0.3}, {"op": "transfer"}]),
    )
    .unwrap();
    assert_eq!(
        (&bare.positions, &bare.faces),
        (&coarse.positions, &coarse.faces),
        "it moves no point"
    );
    assert!(said[1].contains("mm de la surface"), "{said:?}");
    // What is linear in the place is on the surface that there was what it is a hair away from it.
    let (mut worst, mut kept) = (0.0f64, 0);
    for (i, p) in coarse.positions.iter().enumerate() {
        let (group, shape) = (
            coarse.attrs.groups["slope"][i],
            coarse.attrs.shapes["turn"][i],
        );
        worst = worst
            .max((group - slope(*p)).abs())
            .max(far(shape, [p[2], 0.1 * p[1], -p[0]]));
        if let Some(j) = fine.positions.iter().position(|q| q == p) {
            kept += 1;
            assert_eq!(
                (group, shape),
                (fine.attrs.groups["slope"][j], fine.attrs.shapes["turn"][j]),
                "a point that stayed has what it had"
            );
        }
    }
    assert!(kept > 20, "{kept} points stayed");
    assert!(worst < 0.004, "{worst}");
    // It is asked for after whatever was done to the surface, once.
    let (same, _) = with(&fine, json!([{"op": "decimate", "ratio": 0.5}, {"op": "inflate", "distance": 0}, {"op": "decimate", "ratio": 0.6}, {"op": "transfer"}])).unwrap();
    assert_eq!(same.attrs.groups["slope"].len(), same.positions.len());
    // And what was painted meanwhile stays.
    let (painted, _) = with(&fine, json!([{"op": "decimate", "ratio": 0.5}, {"op": "paint", "select": "all", "group": "slope", "weight": 0.75}, {"op": "transfer"}])).unwrap();
    assert!(painted.attrs.groups["slope"].iter().all(|w| *w == 0.75));
    assert_eq!(painted.attrs.shapes["turn"].len(), painted.positions.len());
}

#[test]
fn nothing_is_taken_from_a_face_that_looks_the_other_way() {
    // A slab a millimetre above a wider one, each with a bone of its own: made again coarser, neither takes from the other.
    let mut m = commun::pile(json!([
        {"op": "box", "size": [1, 0.2, 1], "at": [0, 0.1005, 0], "segments": [8, 1, 8]},
        {"op": "box", "size": [1.4, 0.2, 1.4], "at": [0, -0.1005, 0], "segments": [8, 1, 8]},
        {"op": "triangulate"}
    ]));
    let above = |p: &[f64; 3]| f64::from(u8::from(p[1] > 0.0));
    m.attrs
        .groups
        .insert("above".into(), m.positions.iter().map(above).collect());
    m.attrs.groups.insert(
        "below".into(),
        m.positions.iter().map(|p| 1.0 - above(p)).collect(),
    );
    // What faces the other slab is moved to within a fifth of a millimetre of it, four from where it was.
    let moved = json!([
        {"op": "decimate", "ratio": 0.2},
        {"op": "transform", "select": {"plane": {"point": [0, 0.0005, 0], "normal": [0, 1, 0], "side": "on", "tolerance": 1e-5}}, "translate": [0, -0.0008, 0]},
        {"op": "transfer", "max_distance": 0.001}
    ]);
    let (now, _) = with(&m, moved).unwrap();
    assert!(now.positions.len() < m.positions.len());
    let near: Vec<_> = now
        .positions
        .iter()
        .filter(|p| p[1].abs() < 0.0004)
        .collect();
    assert!(near.len() >= 4, "{} points were moved", near.len());
    for (i, p) in now.positions.iter().enumerate() {
        let own = f64::from(u8::from(p[1] > -0.0004));
        assert_eq!(now.attrs.groups["above"][i], own, "at {p:?}");
        assert_eq!(now.attrs.groups["below"][i], 1.0 - own);
    }
}

#[test]
fn a_shape_turns_and_grows_with_what_it_moves() {
    let mut m = tube();
    m.attrs.shapes.insert(
        "out".into(),
        m.positions.iter().map(|p| [0.1 * p[0], 0.2, 0.0]).collect(),
    );
    let mut taken = m.clone();
    let shape = m.attrs.shapes["out"].clone();
    taken
        .positions
        .iter_mut()
        .zip(&shape)
        .for_each(|(p, d)| (0..3).for_each(|k| p[k] += d[k]));
    let ops = json!([{"op": "transform", "rotate": [20, -35, 50], "scale": [1.5, 0.5, 2], "translate": [1, 2, 3], "pivot": [0.1, 0.2, 0.3]}]);
    let ((a, _), (b, _)) = (with(&m, ops.clone()).unwrap(), with(&taken, ops).unwrap());
    for ((p, d), q) in a
        .positions
        .iter()
        .zip(&a.attrs.shapes["out"])
        .zip(&b.positions)
    {
        assert!(far([p[0] + d[0], p[1] + d[1], p[2] + d[2]], *q) < 1e-14);
    }
}

#[test]
fn a_request_has_them_by_name_one_value_a_point() {
    let run = |mesh: Value, ops: Value| {
        let bytes = serde_json::to_vec(
            &json!({"version": 1, "mesh": mesh, "operation": {"kind": "apply_stack", "ops": ops}}),
        )
        .unwrap();
        edit_mesh_json(&bytes).map(|answer| serde_json::from_slice::<Value>(&answer).unwrap())
    };
    let mesh = json!({"positions": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "faces": [{"vertices": [0, 1, 2]}], "groups": {"spine": [1, 0, 0.5]}, "shapes": {"smile": [[0, 0, 1], [0, 0, 0], [0, 2, 0]]}});
    let cut = run(
        mesh.clone(),
        json!([{"op": "subdivide", "scheme": "midpoint"}]),
    )
    .unwrap();
    // New points come after the old ones, one for each edge in the order of its ends.
    assert_eq!(
        cut["mesh"]["groups"],
        json!({"spine": [1.0, 0.0, 0.5, 0.5, 0.75, 0.25]})
    );
    assert_eq!(cut["mesh"]["shapes"]["smile"][4], json!([0.0, 1.0, 0.5]));
    for (field, short) in [
        ("groups", json!({"spine": [1, 0]})),
        ("shapes", json!({"smile": [[0, 0, 1]]})),
    ] {
        let mut wrong = mesh.clone();
        wrong[field] = short;
        assert!(
            run(wrong, json!([{"op": "subdivide"}]))
                .unwrap_err()
                .contains("one value per vertex")
        );
    }
    let nothing = run(mesh, json!([{"op": "transfer"}])).unwrap_err();
    assert!(nothing.contains("rien à rendre"), "{nothing}");
    // Beyond what is allowed, it is refused.
    let mut m = tube();
    m.attrs.groups.insert(
        "slope".into(),
        m.positions.iter().map(|p| slope(*p)).collect(),
    );
    let error = with(
        &m,
        json!([{"op": "decimate", "ratio": 0.4}, {"op": "transfer", "max_distance": 1e-6}]),
    )
    .unwrap_err();
    assert!(error.motif.contains("max_distance"), "{}", error.motif);
}
