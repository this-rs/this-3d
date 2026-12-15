//! Les opérations ajoutées par le moteur à la pile de `modelage` : sculpture, peinture, normales,
//! couteau, shrinkwrap, remaillage, retopologie, symétrie. Chaque opération : un cas nominal, un
//! cas limite, un refus.
mod commun;
use commun::*;
use serde_json::{Value, json};
use this_3d_mesh_edit::poly::sculpt::Falloff;
use this_3d_mesh_edit::poly::{Code, Maillage, appliquer, geo};

fn area(m: &Maillage) -> f64 {
    (0..m.faces.len())
        .map(|f| geo::norme(m.normale_aire(f)) * 0.5)
        .sum()
}
fn run(ops: Value) -> Maillage {
    pile(ops)
}
fn sphere() -> Value {
    json!({"op": "sphere", "radius": 0.5, "segments": 16, "rings": 8})
}
fn same_set(a: &[[f64; 3]], b: &[[f64; 3]], tol: f64) -> bool {
    a.iter()
        .all(|p| b.iter().any(|q| geo::distance(*p, *q) < tol))
}
fn mirrored_x(m: &Maillage) -> Vec<[f64; 3]> {
    m.positions.iter().map(|p| [-p[0], p[1], p[2]]).collect()
}
fn nearest(m: &Maillage, to: [f64; 3]) -> usize {
    (0..m.positions.len())
        .min_by(|a, b| {
            geo::distance(m.positions[*a], to).total_cmp(&geo::distance(m.positions[*b], to))
        })
        .unwrap()
}

#[test]
fn falloff_curves_go_from_one_to_zero_monotonically() {
    for f in [
        Falloff::Smooth,
        Falloff::Linear,
        Falloff::Sharp,
        Falloff::Root,
        Falloff::Sphere,
    ] {
        assert!((f.weight(0.0, 1.0) - 1.0).abs() < 1e-12, "{f:?}");
        assert_eq!(f.weight(1.0, 1.0), 0.0);
        assert_eq!(f.weight(2.0, 1.0), 0.0);
        let w: Vec<f64> = (0..=20).map(|i| f.weight(i as f64 / 20.0, 1.0)).collect();
        assert!(w.windows(2).all(|p| p[0] >= p[1] - 1e-12), "{f:?} {w:?}");
        assert!(
            f.weight(0.5, 2.0) < f.weight(0.5, 1.0),
            "power durcit {f:?}"
        );
    }
    assert_eq!(Falloff::Constant.weight(0.9, 1.0), 1.0);
}

#[test]
fn every_brush_edits_a_sphere_and_keeps_it_a_valid_closed_volume() {
    let base = run(json!([sphere()]));
    let top = json!([0.0, 0.5, 0.0]);
    for brush in [
        "smooth", "inflate", "pinch", "flatten", "grab", "crease", "clay",
    ] {
        let m = run(
            json!([sphere(), {"op": "sculpt", "brush": brush, "center": top, "radius": 0.3, "strength": 0.05, "direction": [0.0, 0.05, 0.0]}]),
        );
        volume_ferme(&m);
        assert_ne!(m.positions, base.positions, "{brush} n'a rien déplacé");
        assert_eq!(euler(&m), 2);
    }
}

#[test]
fn brush_semantics() {
    let up = [0.0, 0.5, 0.0];
    let base = run(json!([sphere()]));
    let top = nearest(&base, up);
    let at = |ops: Value| run(ops).positions[top];
    // grab suit la direction, au poids 1 au centre.
    let g = at(
        json!([sphere(), {"op": "sculpt", "brush": "grab", "center": up, "radius": 0.2, "strength": 1.0, "direction": [0.0, 0.1, 0.0]}]),
    );
    assert!(proche(g[1], base.positions[top][1] + 0.1, 1e-9));
    // inflate sort le pôle le long de sa normale ; strength négative creuse.
    let out = at(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": up, "radius": 0.2, "strength": 0.1}]),
    );
    let inn = at(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": up, "radius": 0.2, "strength": -0.1}]),
    );
    assert!(out[1] > 0.5 + 0.09 && inn[1] < 0.5 - 0.09);
    // clay monte jusqu'au plan visé, une seconde passe ne bouge plus (idempotent à ras du plan).
    let c1 = at(
        json!([sphere(), {"op": "sculpt", "brush": "clay", "center": up, "radius": 0.3, "strength": 0.05, "falloff": "constant"}]),
    );
    let under: Vec<f64> = base
        .positions
        .iter()
        .filter(|p| geo::distance(**p, up) < 0.3)
        .map(|p| p[1])
        .collect();
    let plane = under.iter().sum::<f64>() / under.len() as f64;
    assert!(
        proche(c1[1], plane + 0.05, 1e-6),
        "{c1:?} contre un plan à {}",
        plane + 0.05
    );
    // crease creuse et pince : le sommet voisin se rapproche du centre.
    let neighbor = (0..base.positions.len())
        .filter(|i| *i != top)
        .min_by(|a, b| {
            geo::distance(base.positions[*a], up).total_cmp(&geo::distance(base.positions[*b], up))
        })
        .unwrap();
    let pinched = run(
        json!([sphere(), {"op": "sculpt", "brush": "pinch", "center": up, "radius": 0.4, "strength": 0.5, "falloff": "linear"}]),
    );
    assert!(
        geo::distance(pinched.positions[neighbor], up)
            < geo::distance(base.positions[neighbor], up)
    );
    // smooth reduit l'aire d'une bosse ; flatten reduit l'ecart au plan.
    let bump = json!({"op": "sculpt", "brush": "grab", "center": up, "radius": 0.3, "strength": 1.0, "direction": [0.0, 0.2, 0.0]});
    let bumped = run(json!([sphere(), bump]));
    let smoothed = run(
        json!([sphere(), bump, {"op": "sculpt", "brush": "smooth", "center": up, "radius": 0.45, "strength": 1.0, "iterations": 5}]),
    );
    assert!(area(&smoothed) < area(&bumped));
    let flat = run(
        json!([sphere(), {"op": "sculpt", "brush": "flatten", "center": up, "radius": 0.3, "strength": 1.0, "normal": [0.0, 1.0, 0.0]}]),
    );
    let spread = |m: &Maillage| {
        let ys: Vec<f64> = m
            .positions
            .iter()
            .filter(|p| geo::distance(**p, up) < 0.25)
            .map(|p| p[1])
            .collect();
        ys.iter().cloned().fold(f64::MIN, f64::max) - ys.iter().cloned().fold(f64::MAX, f64::min)
    };
    assert!(spread(&flat) < spread(&base));
}

#[test]
fn brush_symmetry_mirrors_the_stroke_exactly() {
    let m = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.3, 0.3, 0.2], "radius": 0.25, "strength": 0.08, "symmetry": ["x"]}]),
    );
    assert!(
        same_set(&m.positions, &mirrored_x(&m), 1e-9),
        "le résultat doit rester symétrique en x"
    );
    let one_sided = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.3, 0.3, 0.2], "radius": 0.25, "strength": 0.08}]),
    );
    assert!(!same_set(
        &one_sided.positions,
        &mirrored_x(&one_sided),
        1e-9
    ));
    // La symétrie globale de pile s'applique sans être répétée ; une symétrie locale la remplace.
    let global = run(
        json!([{"op": "symmetry", "axes": ["x"]}, sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.3, 0.3, 0.2], "radius": 0.25, "strength": 0.08}]),
    );
    assert_eq!(global.positions, m.positions);
    let local_off = run(
        json!([{"op": "symmetry", "axes": ["x"]}, sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.3, 0.3, 0.2], "radius": 0.25, "strength": 0.08, "symmetry": []}]),
    );
    assert_eq!(local_off.positions, one_sided.positions);
    // Un coup sur le plan n'est pas doublé.
    let on_plane = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.0, 0.5, 0.0], "radius": 0.25, "strength": 0.08}]),
    );
    let on_plane_sym = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.0, 0.5, 0.0], "radius": 0.25, "strength": 0.08, "symmetry": ["x"]}]),
    );
    assert_eq!(on_plane.positions, on_plane_sym.positions);
    // Deux plans : quatre exemplaires.
    let four = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.3, 0.3, 0.2], "radius": 0.2, "strength": 0.05, "symmetry": ["x", "z"]}]),
    );
    assert!(same_set(&four.positions, &mirrored_x(&four), 1e-9));
    assert!(same_set(
        &four.positions,
        &four
            .positions
            .iter()
            .map(|p| [p[0], p[1], -p[2]])
            .collect::<Vec<_>>(),
        1e-9
    ));
}

#[test]
fn brush_masks_and_refusals() {
    let masked = run(
        json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0.0, 0.0, 0.5], "radius": 2.0, "strength": 0.05, "select": {"box": {"min": [-1, 0.01, -1], "max": [1, 1, 1]}}}]),
    );
    let base = run(json!([sphere()]));
    assert!(
        masked
            .positions
            .iter()
            .zip(&base.positions)
            .all(|(a, b)| b[1] > 0.01 || a == b),
        "le masque protège le bas"
    );
    assert_eq!(
        refus(
            json!([sphere(), {"op": "sculpt", "brush": "melt", "center": [0, 0, 0], "radius": 1}])
        )
        .code,
        Code::Parametre
    );
    assert_eq!(
        refus(
            json!([sphere(), {"op": "sculpt", "brush": "grab", "center": [0, 0, 0], "radius": 1}])
        )
        .code,
        Code::Parametre
    );
    assert_eq!(
        refus(
            json!([sphere(), {"op": "sculpt", "brush": "smooth", "center": [0, 0, 0], "radius": 0}])
        )
        .code,
        Code::Parametre
    );
    assert_eq!(refus(json!([sphere(), {"op": "sculpt", "brush": "smooth", "center": [9, 9, 9], "radius": 0.1}])).code, Code::Selection);
    assert!(refus(json!([sphere(), {"op": "sculpt", "brush": "inflate", "center": [0, 0, 0], "radius": 5, "strength": 5000.0}])).motif.contains("sculpt"));
}

#[test]
fn smoothing_keeps_open_borders_and_creases_in_place() {
    let g = run(
        json!([{"op": "grid", "size": [2, 2], "segments": [6, 6]}, {"op": "noise", "amplitude": 0.05, "seed": 3, "select": {"box": {"min": [-0.9, -1, -0.9], "max": [0.9, 1, 0.9]}}}, {"op": "sculpt", "brush": "smooth", "center": [0, 0, 0], "radius": 5, "strength": 1.0, "iterations": 10}]),
    );
    let (min, max) = g.boite();
    assert!(
        proche(min[0], -1.0, 1e-9) && proche(max[2], 1.0, 1e-9),
        "le bord ne rétrécit pas"
    );
    let b = run(
        json!([{"op": "box", "size": 1, "segments": 4}, {"op": "crease", "select": {"sharp": 60}}, {"op": "sculpt", "brush": "smooth", "center": [0, 0, 0], "radius": 5, "strength": 1.0, "iterations": 10}]),
    );
    assert!(
        b.positions
            .iter()
            .any(|p| p.iter().all(|x| proche(x.abs(), 0.5, 1e-9))),
        "les coins vifs restent"
    );
}

#[test]
fn paint_colors_and_groups_survive_deformations_but_not_topology_changes() {
    let r = appliquer(Maillage::default(), json!([sphere(), {"op": "paint", "center": [0, 0.5, 0], "radius": 0.3, "color": [1, 0, 0, 1], "group": "head", "weight": 0.8, "falloff": "constant"}, {"op": "transform", "translate": [1, 0, 0]}]).as_array().unwrap(), LARGE).unwrap();
    let m = &r.maillage;
    let colors = m.attrs.colors.as_ref().expect("couleurs");
    let head = &m.attrs.groups["head"];
    let top = nearest(m, [1.0, 0.5, 0.0]);
    let bottom = nearest(m, [1.0, -0.5, 0.0]);
    assert_eq!(colors[top], [1.0, 0.0, 0.0, 1.0]);
    assert_eq!(colors[bottom], [1.0; 4], "blanc hors brosse");
    assert!(proche(head[top], 0.8, 1e-12) && head[bottom] == 0.0);
    // Une opération qui change l'indexation abandonne les attributs et le dit.
    let r = appliquer(Maillage::default(), json!([sphere(), {"op": "paint", "select": "all" , "color": [0, 1, 0]}, {"op": "extrude", "select": {"box": {"min": [-1, 0.4, -1], "max": [1, 1, 1]}}, "distance": 0.1}]).as_array().unwrap(), LARGE).unwrap();
    assert!(r.maillage.attrs.is_empty());
    assert!(r.journal[2].contains("abandonnés"), "{:?}", r.journal);
}

#[test]
fn paint_modes_and_refusals() {
    let paint = |extra: Value| {
        let mut op = json!({"op": "paint", "select": "all", "color": [0.5, 0.5, 0.5, 1.0]});
        op.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        run(json!([{"op": "box"}, op])).attrs.colors.unwrap()[0]
    };
    assert_eq!(
        paint(json!({"mode": "blend", "strength": 0.5})),
        [0.75, 0.75, 0.75, 1.0]
    );
    assert_eq!(paint(json!({"mode": "multiply"}))[0], 0.5);
    assert_eq!(paint(json!({"mode": "add"}))[0], 1.0);
    assert_eq!(paint(json!({"mode": "subtract"}))[0], 0.5);
    assert_eq!(
        refus(json!([{"op": "box"}, {"op": "paint", "select": "all"}])).code,
        Code::Parametre
    );
    assert_eq!(
        refus(json!([{"op": "box"}, {"op": "paint", "color": [2, 0, 0]}])).code,
        Code::Parametre
    );
    assert_eq!(refus(json!([{"op": "box"}, {"op": "paint", "center": [9, 9, 9], "radius": 0.1, "color": [1, 0, 0]}])).code, Code::Selection);
    let many: Vec<Value> = std::iter::once(json!({"op": "box"}))
        .chain((0..17).map(|i| json!({"op": "paint", "select": "all", "group": format!("g{i}")})))
        .collect();
    assert!(refus(json!(many)).motif.contains("16 groupes"));
}

#[test]
fn normals_modes() {
    let cube = |op: Value| run(json!([{"op": "box"}, op])).attrs.normals.unwrap();
    // 30 degrés : un coin de cube garde la normale de sa face (90 degrés > seuil).
    let smooth = cube(json!({"op": "normals", "mode": "smooth"}));
    assert!(
        smooth
            .iter()
            .flatten()
            .all(|n| n.iter().filter(|x| x.abs() > 0.99).count() == 1)
    );
    // 180 degrés : normale de sommet, diagonale.
    let recalc = cube(json!({"op": "normals", "mode": "recalc"}));
    assert!(recalc.iter().flatten().all(|n| n.iter().all(|x| proche(
        x.abs(),
        1.0 / 3f64.sqrt(),
        1e-9
    ))));
    // Une arête vive coupe le lissage même à 180 degrés.
    let creased = run(json!([{"op": "box"}, {"op": "crease", "select": {"sharp": 60}}, {"op": "normals", "mode": "recalc"}])).attrs.normals.unwrap();
    assert!(
        creased
            .iter()
            .flatten()
            .all(|n| n.iter().filter(|x| x.abs() > 0.99).count() == 1)
    );
    let flat = cube(json!({"op": "normals", "mode": "flat"}));
    assert!(flat.iter().all(|f| f.iter().all(|n| *n == f[0])));
    // Custom radial : les normales d'une boîte pointent du centre.
    let radial =
        run(json!([{"op": "box"}, {"op": "normals", "mode": "custom", "from": [0, 0, 0]}]));
    for (f, face) in radial.faces.iter().enumerate() {
        for (k, s) in face.sommets.iter().enumerate() {
            let want = geo::unite(radial.positions[*s as usize]);
            assert!(geo::distance(radial.attrs.normals.as_ref().unwrap()[f][k], want) < 1e-9);
        }
    }
    // Mélange partiel, et effacement.
    let half = run(
        json!([{"op": "box"}, {"op": "normals", "mode": "custom", "normal": [0, 1, 0], "blend": 0.5, "select": {"vertex": [0.5, 0.5, 0.5]}}]),
    );
    assert!(half.attrs.normals.is_some());
    let cleared = run(
        json!([{"op": "box"}, {"op": "normals", "mode": "flat"}, {"op": "normals", "mode": "clear"}]),
    );
    assert!(cleared.attrs.normals.is_none());
    // Refus : custom sans cible, avec deux cibles, avec un point confondu.
    assert_eq!(
        refus(json!([{"op": "box"}, {"op": "normals", "mode": "custom"}])).code,
        Code::Parametre
    );
    assert_eq!(refus(json!([{"op": "box"}, {"op": "normals", "mode": "custom", "normal": [0, 1, 0], "from": [0, 0, 0]}])).code, Code::Parametre);
    assert_eq!(refus(json!([{"op": "box"}, {"op": "normals", "mode": "custom", "toward": [0.5, 0.5, 0.5], "select": {"vertex": [0.5, 0.5, 0.5]}}])).code, Code::Parametre);
    assert_eq!(
        refus(json!([{"op": "box"}, {"op": "normals", "mode": "wavy"}])).code,
        Code::Parametre
    );
}

#[test]
fn knife_cuts_through_and_keeps_the_surface_watertight() {
    let g = json!({"op": "grid", "size": [2, 2], "segments": [4, 4]});
    let base = run(json!([g]));
    let full = run(
        json!([g, {"op": "knife", "path": [[-1.2, 0, 0.1], [1.2, 0, 0.1]], "direction": [0, 1, 0]}]),
    );
    assert_eq!(full.faces.len(), base.faces.len() + 4);
    assert!(proche(area(&full), area(&base), 1e-9));
    assert!(full.positions.len() == base.positions.len() + 5);
    // Une coupe partielle : les faces voisines reçoivent le même sommet, aucune fissure.
    let part = run(
        json!([g, {"op": "knife", "path": [[-1.2, 0, 0.1], [0.1, 0, 0.1]], "direction": [0, 1, 0]}]),
    );
    assert!(proche(area(&part), 4.0, 1e-9));
    assert!(part.faces.len() > base.faces.len() && part.faces.len() < full.faces.len());
    // Sur un volume : la coupe traverse de part en part et le volume est inchangé.
    let cube = run(
        json!([{"op": "box", "size": 1, "segments": 2}, {"op": "knife", "path": [[-1, 0.2, 0], [1, 0.2, 0]], "direction": [0, 0, 1], "crease": true}]),
    );
    assert!(proche(volume_ferme(&cube), 1.0, 1e-9));
    assert!(!cube.vives.is_empty());
    // uv conservés par interpolation.
    let uv = run(
        json!([g, {"op": "uv", "mode": "planar", "axis": "y"}, {"op": "knife", "path": [[-1.2, 0, 0.1], [1.2, 0, 0.1]], "direction": [0, 1, 0]}]),
    );
    assert!(
        uv.faces
            .iter()
            .all(|f| f.uv.as_ref().is_some_and(|u| u.len() == f.sommets.len()))
    );
    // Refus.
    assert_eq!(
        refus(json!([g, {"op": "knife", "path": [[-1, 0, 0], [1, 0, 0]], "direction": [1, 0, 0]}]))
            .code,
        Code::Parametre
    );
    assert_eq!(
        refus(json!([g, {"op": "knife", "path": [[-1, 0, 5], [1, 0, 5]], "direction": [0, 1, 0]}]))
            .code,
        Code::Selection
    );
    assert_eq!(
        refus(json!([g, {"op": "knife", "path": [[1, 0, 0], [1, 0, 0]], "direction": [0, 1, 0]}]))
            .code,
        Code::Parametre
    );
}

#[test]
fn shrinkwrap_onto_sphere_plane_mesh_and_projection() {
    let tess = json!({"op": "box", "size": 1, "segments": 4});
    let ball =
        run(json!([tess, {"op": "shrinkwrap", "sphere": {"center": [0, 0, 0], "radius": 1.0}}]));
    assert!(
        ball.positions
            .iter()
            .all(|p| proche(geo::norme(*p), 1.0, 1e-9))
    );
    volume_ferme(&ball);
    let offset = run(
        json!([tess, {"op": "shrinkwrap", "sphere": {"center": [0, 0, 0], "radius": 1.0}, "offset": 0.25, "factor": 0.5}]),
    );
    assert!(offset.positions.iter().all(|p| geo::norme(*p) > 0.7));
    let rough = json!([{"op": "grid", "size": [2, 2], "segments": [4, 4]}, {"op": "noise", "amplitude": 0.1, "seed": 2}]);
    let mut ops = rough.as_array().unwrap().clone();
    ops.push(json!({"op": "shrinkwrap", "plane": {"point": [0, 0.3, 0], "normal": [0, 1, 0]}, "mode": "project", "direction": [0, 1, 0], "both": true}));
    let flat = run(json!(ops));
    assert!(flat.positions.iter().all(|p| proche(p[1], 0.3, 1e-12)));
    // Sur un autre maillage : la boîte colle sur une sphère construite par une sous-pile.
    let wrapped = run(
        json!([tess, {"op": "shrinkwrap", "target": [{"op": "sphere", "radius": 1, "segments": 24, "rings": 12}]}]),
    );
    let r: Vec<f64> = wrapped.positions.iter().map(|p| geo::norme(*p)).collect();
    assert!(r.iter().all(|r| *r > 0.9 && *r < 1.01), "{r:?}");
    // Projection le long des normales : un sommet sans rien devant reste en place.
    let miss = run(
        json!([{"op": "grid", "size": [1, 1]}, {"op": "shrinkwrap", "mode": "project", "direction": [1, 0, 0], "plane": {"point": [0, 0, 0], "normal": [0, 1, 0]}}]),
    );
    assert_eq!(
        miss.positions,
        run(json!([{"op": "grid", "size": [1, 1]}])).positions
    );
    // Refus.
    assert_eq!(
        refus(json!([tess, {"op": "shrinkwrap"}])).code,
        Code::Parametre
    );
    assert_eq!(
        refus(
            json!([tess, {"op": "shrinkwrap", "plane": {"point": [0, 0, 0], "normal": [0, 0, 0]}}])
        )
        .code,
        Code::Parametre
    );
    assert_eq!(
        refus(json!([tess, {"op": "shrinkwrap", "sphere": {"center": [0, 0, 0], "radius": 0}}]))
            .code,
        Code::Parametre
    );
    assert_eq!(refus(json!([tess, {"op": "shrinkwrap", "plane": {"point": [0, 0, 0], "normal": [0, 1, 0]}, "sphere": {"center": [0, 0, 0], "radius": 1}}])).code, Code::Parametre);
    let heavy = refus(
        json!([{"op": "sphere", "radius": 1, "segments": 128, "rings": 64}, {"op": "shrinkwrap", "target": [{"op": "sphere", "radius": 2, "segments": 128, "rings": 64}]}]),
    );
    assert_eq!(heavy.code, Code::Plafond);
}

#[test]
fn voxel_remesh_rebuilds_a_closed_quad_volume() {
    let original = run(json!([sphere()]));
    let v0 = volume_ferme(&original);
    let m = run(json!([sphere(), {"op": "remesh", "mode": "voxel", "size": 0.08, "smooth": 2}]));
    let v = volume_ferme(&m);
    assert!(v / v0 > 0.85 && v / v0 < 1.1, "volume {v} contre {v0}");
    assert_eq!(euler(&m), 2);
    assert!(m.faces.iter().all(|f| f.sommets.len() == 4));
    let radii: Vec<f64> = m.positions.iter().map(|p| geo::norme(*p)).collect();
    assert!(
        radii.iter().all(|r| *r > 0.42 && *r < 0.55),
        "sommets près de la sphère"
    );
    // Plusieurs volumes disjoints restent plusieurs coques.
    let two = run(
        json!([{"op": "box", "size": 0.4, "at": [-0.5, 0, 0]}, {"op": "box", "size": 0.4, "at": [0.5, 0, 0]}, {"op": "remesh", "mode": "voxel", "size": 0.1}]),
    );
    assert_eq!(euler(&two), 4);
    // Refus : bords ouverts, grille trop fine, taille trop grande.
    assert_eq!(
        refus(json!([{"op": "grid"}, {"op": "remesh", "mode": "voxel", "size": 0.1}])).code,
        Code::NonFerme
    );
    assert_eq!(
        refus(json!([{"op": "box", "size": 100}, {"op": "remesh", "mode": "voxel", "size": 0.01}]))
            .code,
        Code::Plafond
    );
    assert_eq!(
        refus(json!([{"op": "box", "size": 0.05}, {"op": "remesh", "mode": "voxel", "size": 100}]))
            .code,
        Code::Vide
    );
    assert_eq!(
        refus(json!([sphere(), {"op": "remesh", "mode": "voxel"}])).code,
        Code::Parametre
    );
}

#[test]
fn isotropic_remesh_evens_out_edges_and_keeps_the_shape() {
    let original = run(json!([{"op": "sphere", "radius": 0.5, "segments": 12, "rings": 6}]));
    let v0 = volume_ferme(&original);
    let m = run(
        json!([{"op": "sphere", "radius": 0.5, "segments": 12, "rings": 6}, {"op": "remesh", "mode": "isotropic", "edge_length": 0.12, "iterations": 6}]),
    );
    let v = volume_ferme(&m);
    assert_eq!(euler(&m), 2);
    assert!(m.faces.iter().all(|f| f.sommets.len() == 3));
    assert!(m.faces.len() > original.faces.len());
    assert!(v / v0 > 0.9 && v / v0 < 1.1, "{v} / {v0}");
    let lengths: Vec<f64> = m
        .aretes()
        .iter()
        .map(|e| geo::distance(m.positions[e.0 as usize], m.positions[e.1 as usize]))
        .collect();
    let mean = lengths.iter().sum::<f64>() / lengths.len() as f64;
    assert!(mean > 0.08 && mean < 0.16, "arête moyenne {mean}");
    let within = lengths
        .iter()
        .filter(|l| **l > 0.06 && **l < 0.12 * 1.6)
        .count();
    assert!(
        within * 10 >= lengths.len() * 9,
        "{within} arêtes sur {} entre 0,5 et 1,6 fois la cible",
        lengths.len()
    );
    // Coarsening : une sphère fine perd des triangles.
    let fine = run(
        json!([{"op": "sphere", "radius": 0.5, "segments": 48, "rings": 24}, {"op": "remesh", "mode": "isotropic", "edge_length": 0.2, "iterations": 5}]),
    );
    assert!(fine.faces.len() < 48 * 24 * 2 / 2);
    volume_ferme(&fine);
    // Un bord ouvert reste exactement où il est ; un pli marqué aussi.
    let g = run(
        json!([{"op": "grid", "size": [2, 2], "segments": [3, 3]}, {"op": "remesh", "mode": "isotropic", "edge_length": 0.3, "iterations": 4}]),
    );
    let (min, max) = g.boite();
    assert!(
        proche(min[0], -1.0, 1e-9)
            && proche(max[0], 1.0, 1e-9)
            && proche(min[2], -1.0, 1e-9)
            && proche(max[2], 1.0, 1e-9)
    );
    assert!(g.positions.iter().all(|p| p[1].abs() < 1e-9), "reste plan");
    assert!(proche(area(&g), 4.0, 1e-9));
    let b = run(
        json!([{"op": "box", "size": 1, "segments": 3}, {"op": "remesh", "mode": "isotropic", "edge_length": 0.25, "iterations": 4, "angle": 40}]),
    );
    assert!(
        proche(volume_ferme(&b), 1.0, 1e-6),
        "les arêtes vives gardent le volume du cube"
    );
    let (min, max) = b.boite();
    assert!((0..3).all(|a| proche(min[a], -0.5, 1e-9) && proche(max[a], 0.5, 1e-9)));
    // Refus.
    assert_eq!(
        refus(json!([sphere(), {"op": "remesh", "mode": "isotropic", "edge_length": 0.0001}])).code,
        Code::Parametre
    );
    assert_eq!(refus(json!([{"op": "sphere", "radius": 100}, {"op": "remesh", "mode": "isotropic", "edge_length": 0.01}])).code, Code::Plafond);
    assert_eq!(
        refus(json!([sphere(), {"op": "remesh", "mode": "isotropic"}])).code,
        Code::Parametre
    );
}

#[test]
fn retopo_decimates_into_quads_and_keeps_sharp_features() {
    let fine = json!({"op": "box", "size": 1, "segments": 8});
    let m = run(json!([fine, {"op": "retopo", "faces": 80, "angle": 40}]));
    assert!(
        m.faces.len() < 8 * 8 * 6 / 2 && m.faces.len() >= 20,
        "{}",
        m.faces.len()
    );
    assert!(proche(volume_ferme(&m), 1.0, 1e-6));
    let (min, max) = m.boite();
    assert!((0..3).all(|a| proche(min[a], -0.5, 1e-9) && proche(max[a], 0.5, 1e-9)));
    assert_eq!(
        m.positions
            .iter()
            .filter(|p| p.iter().all(|x| proche(x.abs(), 0.5, 1e-9)))
            .count(),
        8,
        "les huit coins sont gardés"
    );
    let quads = m.faces.iter().filter(|f| f.sommets.len() == 4).count();
    assert!(
        quads * 3 >= m.faces.len(),
        "{quads} quads sur {}",
        m.faces.len()
    );
    let tris = run(
        json!([{"op": "sphere", "radius": 0.5, "segments": 32, "rings": 16}, {"op": "retopo", "ratio": 0.25, "mode": "tri"}]),
    );
    assert!(tris.faces.iter().all(|f| f.sommets.len() == 3));
    assert!(tris.faces.len() <= 32 * 16 * 2 / 4 + 4);
    volume_ferme(&tris);
    assert_eq!(
        refus(json!([sphere(), {"op": "retopo"}])).code,
        Code::Parametre
    );
    assert_eq!(
        refus(json!([sphere(), {"op": "retopo", "faces": 2}])).code,
        Code::Parametre
    );
}

#[test]
fn symmetrize_makes_the_mesh_exactly_symmetric_without_changing_topology() {
    let skew = json!([sphere(), {"op": "noise", "amplitude": 0.03, "seed": 5}]);
    let base = run(skew.clone());
    assert!(!same_set(&base.positions, &mirrored_x(&base), 1e-9));
    for keep in ["positive", "negative"] {
        let mut ops = skew.as_array().unwrap().clone();
        ops.push(json!({"op": "symmetrize", "axis": "x", "keep": keep, "tolerance": 0.2}));
        let m = run(json!(ops));
        assert_eq!(m.faces.len(), base.faces.len());
        assert_eq!(m.positions.len(), base.positions.len());
        assert!(same_set(&m.positions, &mirrored_x(&m), 1e-9), "{keep}");
    }
    assert_eq!(
        refus(json!([sphere(), {"op": "symmetrize", "axis": "x", "at": 5.0}])).code,
        Code::Selection
    );
    assert_eq!(
        refus(json!([sphere(), {"op": "symmetry", "axes": ["w"]}])).code,
        Code::Parametre
    );
}

#[test]
fn uv_seams_split_islands() {
    let two = |seams: Value| {
        let mut op = json!({"op": "uv", "mode": "unwrap", "angle": 80});
        if !seams.is_null() {
            op["seams"] = seams;
        }
        appliquer(
            Maillage::default(),
            json!([{"op": "grid", "size": [2, 1], "segments": [2, 1]}, op])
                .as_array()
                .unwrap(),
            LARGE,
        )
        .unwrap()
        .journal[1]
            .clone()
    };
    assert!(two(Value::Null).contains("1 îlot"));
    assert!(
        two(json!({"edge": [0, 0, 0]})).contains("2 îlot"),
        "{}",
        two(json!({"edge": [0, 0, 0]}))
    );
}

#[test]
fn subdivision_schemes_share_one_entry_point() {
    let cube = json!({"op": "box", "size": 1});
    let cc = run(json!([cube, {"op": "subdivide"}]));
    assert!(cc.faces.iter().all(|f| f.sommets.len() == 4));
    let mid = run(json!([cube, {"op": "subdivide", "scheme": "midpoint", "levels": 2}]));
    assert_eq!(mid.faces.len(), 6 * 2 * 16);
    assert!(
        proche(volume_ferme(&mid), 1.0, 1e-9),
        "milieu d'arête : la surface est gardée"
    );
    let lp = run(json!([cube, {"op": "subdivide", "scheme": "loop", "levels": 2}]));
    assert!(volume_ferme(&lp) < 1.0);
    let sharp = run(
        json!([cube, {"op": "crease", "select": {"sharp": 60}}, {"op": "subdivide", "scheme": "loop", "levels": 2}]),
    );
    assert!(
        volume_ferme(&sharp) > volume_ferme(&lp),
        "arêtes vives : moins de retrait"
    );
    assert!(!sharp.vives.is_empty());
    assert_eq!(
        refus(json!([cube, {"op": "subdivide", "scheme": "butterfly"}])).code,
        Code::Parametre
    );
}

/// Un petit générateur déterministe (xorshift) : les tests de propriété sont reproductibles.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn unit(&mut self) -> f64 {
        (self.next() % 10_000) as f64 / 10_000.0
    }
    fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.unit()
    }
}

#[test]
fn property_random_stacks_keep_a_valid_manifold_with_plausible_measures() {
    let kinds = [
        "smooth", "inflate", "pinch", "flatten", "grab", "crease", "clay",
    ];
    for seed in 1..=40u64 {
        let mut rng = Rng(seed * 7919 + 13);
        let mut ops = vec![sphere()];
        let mut deforming_only = true;
        for _ in 0..(1 + rng.next() % 4) {
            let center = [
                rng.range(-0.5, 0.5),
                rng.range(-0.5, 0.5),
                rng.range(-0.5, 0.5),
            ];
            let op = match rng.next() % 6 {
                0..=2 => {
                    json!({"op": "sculpt", "brush": kinds[(rng.next() % 7) as usize], "center": center, "radius": rng.range(0.1, 0.6), "strength": rng.range(-0.04, 0.04), "direction": [rng.range(-0.05, 0.05), rng.range(-0.05, 0.05), rng.range(-0.05, 0.05)], "symmetry": if rng.next().is_multiple_of(2) { json!(["x"]) } else { json!([]) }})
                }
                3 => {
                    json!({"op": "noise", "amplitude": rng.range(0.0, 0.03), "seed": rng.next() % 100})
                }
                4 => {
                    deforming_only = false;
                    let scheme = ["catmull_clark", "loop", "midpoint"][(rng.next() % 3) as usize];
                    json!({"op": "subdivide", "scheme": scheme})
                }
                _ => {
                    json!({"op": "transform", "scale": [rng.range(0.5, 2.0), rng.range(0.5, 2.0), rng.range(0.5, 2.0)], "rotate": [rng.range(0.0, 90.0), 0, rng.range(0.0, 90.0)]})
                }
            };
            ops.push(op);
        }
        let r = appliquer(Maillage::default(), &ops, LARGE);
        let Ok(r) = r else { continue };
        let m = r.maillage;
        m.valider(LARGE)
            .unwrap_or_else(|e| panic!("seed {seed} : {}", e.motif));
        assert_eq!(m.ouvertures().unwrap(), 0, "seed {seed} : reste fermé");
        assert_eq!(euler(&m), 2, "seed {seed} : reste une sphère topologique");
        assert!(
            m.volume() > 0.0 && m.volume() < 50.0,
            "seed {seed} : volume {}",
            m.volume()
        );
        assert!(area(&m) > 0.0 && area(&m) < 100.0, "seed {seed}");
        let again = appliquer(Maillage::default(), &ops, LARGE)
            .unwrap()
            .maillage;
        assert_eq!(again, m, "seed {seed} : déterministe");
        if deforming_only {
            assert_eq!(
                m.positions.len(),
                16 * 7 + 2,
                "seed {seed} : topologie inchangée"
            );
        }
    }
}

#[test]
fn property_smoothing_never_grows_a_closed_surface_and_remesh_stays_closed() {
    for seed in 1..=10u64 {
        let mut rng = Rng(seed * 104729);
        let noisy = json!([{"op": "sphere", "radius": 0.5, "segments": 16, "rings": 8}, {"op": "noise", "amplitude": 0.04, "seed": seed}]);
        let a0 = area(&run(noisy.clone()));
        let mut ops = noisy.as_array().unwrap().clone();
        ops.push(json!({"op": "sculpt", "brush": "smooth", "center": [0, 0, 0], "radius": 5, "strength": rng.range(0.3, 1.0), "iterations": 3}));
        let m = run(json!(ops));
        assert!(area(&m) <= a0 + 1e-9, "seed {seed}");
        let mut ops = noisy.as_array().unwrap().clone();
        ops.push(json!({"op": "remesh", "mode": "isotropic", "edge_length": rng.range(0.1, 0.25), "iterations": 3}));
        let r = run(json!(ops));
        volume_ferme(&r);
        assert_eq!(euler(&r), 2, "seed {seed}");
        assert!(
            area(&r) > a0 * 0.7 && area(&r) < a0 * 1.2,
            "seed {seed} : aire {} contre {a0}",
            area(&r)
        );
    }
}

#[test]
fn a_vertex_shared_by_two_separate_fans_is_refused_like_the_triangle_editor_does() {
    // Deux cubes qui ne se touchent que par un coin : une fois soudés, le coin est pincé.
    let two = |weld: bool| {
        let mut ops = vec![
            json!({"op": "box", "size": 1}),
            json!({"op": "box", "size": 1, "at": [1, 1, 1]}),
        ];
        if weld {
            ops.push(json!({"op": "weld", "distance": 1e-4}));
        }
        appliquer(Maillage::default(), &ops, LARGE)
    };
    assert!(two(false).is_ok());
    let e = two(true).unwrap_err();
    assert_eq!(e.code, Code::NonVariete);
    assert!(e.motif.contains("pincé"), "{}", e.motif);
    assert_eq!(e.kind(), this_3d_mesh_edit::Error::NonManifoldEdge);
    // Même verdict que le validateur triangulaire sur le même objet.
    let mut m = pile(
        json!([{"op": "box", "size": 1}, {"op": "box", "size": 1, "at": [1, 1, 1]}, {"op": "triangulate"}]),
    );
    this_3d_mesh_edit::validate(
        &this_3d_mesh_edit::poly::tri::to_mesh(&m),
        this_3d_mesh_edit::Limits::default(),
    )
    .unwrap();
    let corner = nearest(&m, [0.5, 0.5, 0.5]);
    let other = (0..m.positions.len())
        .find(|i| *i != corner && geo::distance(m.positions[*i], [0.5, 0.5, 0.5]) < 1e-9)
        .unwrap();
    m.faces
        .iter_mut()
        .flat_map(|f| f.sommets.iter_mut())
        .filter(|s| **s == other as u32)
        .for_each(|s| *s = corner as u32);
    let tri = this_3d_mesh_edit::poly::tri::to_mesh(&m);
    assert_eq!(
        this_3d_mesh_edit::validate(&tri, this_3d_mesh_edit::Limits::default()).unwrap_err(),
        this_3d_mesh_edit::Error::NonManifoldVertex
    );
}

#[test]
fn triangle_meshes_round_trip_through_the_polygon_model() {
    use this_3d_mesh_edit::{Face, Mesh, poly::tri};
    let mesh = Mesh {
        positions: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        faces: vec![Face {
            vertices: [0, 1, 2],
            uv: Some([[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]]),
            material: Some(7),
        }],
    };
    assert_eq!(tri::to_mesh(&tri::from_mesh(&mesh).unwrap()), mesh);
    let too_big = Mesh {
        faces: vec![Face {
            vertices: [0, 1, 2],
            uv: None,
            material: Some(70_000),
        }],
        ..mesh
    };
    assert_eq!(tri::from_mesh(&too_big).unwrap_err().code, Code::Parametre);
}
