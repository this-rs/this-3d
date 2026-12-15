mod commun;
use commun::*;
use serde_json::json;
use this_3d_mesh_edit::poly::{Code, geo};

#[test]
fn les_booleens_rendent_des_volumes_etanches() {
    let a = json!({"op": "box", "size": 2});
    let b = json!([{"op": "box", "size": 2, "at": [1, 1, 1]}]);
    // Deux cubes de 8 m³ qui se recouvrent sur 1 m³.
    for (mode, attendu) in [("union", 15.0), ("difference", 7.0), ("intersection", 1.0)] {
        let m = pile(json!([a, {"op": "boolean", "mode": mode, "tool": b}]));
        assert!(
            proche(volume_ferme(&m), attendu, 1e-6),
            "{mode} : {}",
            m.volume()
        );
        assert_eq!(euler(&m), 2, "{mode}");
    }
    // Percer une fenêtre dans un mur : un tunnel (caractéristique 0), le volume du trou en moins.
    let mur = json!({"op": "box", "size": [4, 2.5, 0.2]});
    let m = pile(
        json!([mur, {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": [1, 1, 1], "at": [0.5, 0.25, 0]}]}]),
    );
    assert!(proche(volume_ferme(&m), 4.0 * 2.5 * 0.2 - 0.2, 1e-6));
    assert_eq!(euler(&m), 0);
    assert!(
        m.faces.len() <= 12,
        "les morceaux coplanaires sont refondus : {} faces",
        m.faces.len()
    );
    // Deux fenêtres et une porte, l'une après l'autre.
    let m = pile(json!([mur,
        {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": [0.8, 0.8, 1], "at": [-1.2, 0.3, 0]}, {"op": "box", "size": [0.8, 0.8, 1], "at": [1.2, 0.3, 0]}]},
        {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": [0.9, 2, 1], "at": [0, -0.5, 0]}]}]));
    assert!(
        proche(volume_ferme(&m), 2.0 - 2.0 * 0.128 - 0.9 * 1.75 * 0.2, 1e-6),
        "{}",
        m.volume()
    );
    // Creuser : une cuvette sphérique dans un bloc, un cylindre à travers une sphère.
    let m = pile(
        json!([{"op": "box", "size": 2}, {"op": "boolean", "mode": "difference", "tool": [{"op": "sphere", "radius": 0.8, "segments": 16, "rings": 8, "at": [0, 1, 0]}]}]),
    );
    let v = volume_ferme(&m);
    assert!(
        v < 8.0 - 0.9 && v > 8.0 - 1.1,
        "une demi-sphère de 0.8 en moins : {v}"
    );
    let m = pile(
        json!([{"op": "sphere", "radius": 1, "segments": 16, "rings": 8}, {"op": "boolean", "mode": "difference", "tool": [{"op": "cylinder", "radius": 0.4, "height": 3, "segments": 12}]}]),
    );
    volume_ferme(&m);
    assert_eq!(euler(&m), 0, "une perle percée");
    // Les faces venues de l'outil se reprennent par « last » : le fond du trou s'incruste.
    let m = pile(
        json!([{"op": "box", "size": 2}, {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": 1, "at": [0, 1, 0]}]}, {"op": "tag", "select": "last", "name": "creux"}, {"op": "delete", "select": {"tag": "creux", "normal": {"direction": [0, 1, 0]}}}, {"op": "fill"}]),
    );
    assert!(proche(volume_ferme(&m), 7.5, 1e-6));
    // Un opérande ouvert est refusé net, avec le compte de ses bords et quoi faire.
    let e = refus(
        json!([{"op": "grid", "size": [2, 2]}, {"op": "boolean", "mode": "difference", "tool": b}]),
    );
    assert!(
        e.code == Code::NonFerme
            && e.motif
                .contains("le maillage n'est pas un volume fermé (4 arêtes de bord")
            && e.motif.contains("solidify"),
        "{}",
        e.motif
    );
    let e = refus(
        json!([a, {"op": "boolean", "mode": "union", "tool": [{"op": "cylinder", "cap": false}]}]),
    );
    assert!(
        e.code == Code::NonFerme && e.motif.contains("l'outil (tool)"),
        "{}",
        e.motif
    );
    // Sans recouvrement : la différence ne change rien, l'intersection est vide et le dit.
    let m = pile(
        json!([a, {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "at": [5, 0, 0]}]}]),
    );
    assert!(proche(volume_ferme(&m), 8.0, 1e-9));
    let e = refus(
        json!([a, {"op": "boolean", "mode": "intersection", "tool": [{"op": "box", "at": [5, 0, 0]}]}]),
    );
    assert!(
        e.code == Code::Vide && e.motif.contains("ne se recouvrent pas"),
        "{}",
        e.motif
    );
    // Déterministe.
    let perle = json!([{"op": "sphere", "radius": 1, "segments": 16, "rings": 8}, {"op": "boolean", "mode": "difference", "tool": [{"op": "cylinder", "radius": 0.4, "height": 3, "segments": 12, "rotate": [90, 0, 0]}]}]);
    assert_eq!(pile(perle.clone()), pile(perle));
}

#[test]
fn les_uv_se_projettent_et_se_deplient_a_densite_egale() {
    // Boîte : chaque face d'un pavé reçoit des uv à l'échelle des mètres.
    let m =
        pile(json!([{"op": "box", "size": [2, 1, 3]}, {"op": "uv", "mode": "box", "scale": 0.5}]));
    for f in &m.faces {
        let uv = f.uv.as_ref().unwrap();
        let p = m.points(f);
        for i in 0..4 {
            let (du, dp) = (
                (uv[i][0] - uv[(i + 1) % 4][0]).hypot(uv[i][1] - uv[(i + 1) % 4][1]),
                geo::distance(p[i], p[(i + 1) % 4]),
            );
            assert!(
                proche(du, dp * 0.5, 1e-12),
                "densité de texel : {du} pour {dp} m"
            );
        }
    }
    // Dépliage : six îlots pour un cube, rangés sans recouvrement, dans [0, 1] avec fit.
    let m = pile(
        json!([{"op": "box", "size": [2, 1, 3]}, {"op": "uv", "mode": "unwrap", "fit": true, "margin": 0.1}]),
    );
    let boites: Vec<([f64; 2], [f64; 2])> = m
        .faces
        .iter()
        .map(|f| {
            let uv = f.uv.as_ref().unwrap();
            (
                [
                    uv.iter().map(|x| x[0]).fold(f64::MAX, f64::min),
                    uv.iter().map(|x| x[1]).fold(f64::MAX, f64::min),
                ],
                [
                    uv.iter().map(|x| x[0]).fold(f64::MIN, f64::max),
                    uv.iter().map(|x| x[1]).fold(f64::MIN, f64::max),
                ],
            )
        })
        .collect();
    for (i, a) in boites.iter().enumerate() {
        assert!(
            a.0[0] >= -1e-12 && a.0[1] >= -1e-12 && a.1[0] <= 1.0 + 1e-12 && a.1[1] <= 1.0 + 1e-12,
            "{a:?}"
        );
        for b in &boites[i + 1..] {
            assert!(
                a.1[0] <= b.0[0] + 1e-9
                    || b.1[0] <= a.0[0] + 1e-9
                    || a.1[1] <= b.0[1] + 1e-9
                    || b.1[1] <= a.0[1] + 1e-9,
                "îlots superposés : {a:?} {b:?}"
            );
        }
    }
    // La densité est la même sur tous les îlots : aire uv / aire réelle constante.
    let rapports: Vec<f64> = m
        .faces
        .iter()
        .zip(&boites)
        .enumerate()
        .map(|(i, (_, b))| {
            (b.1[0] - b.0[0]) * (b.1[1] - b.0[1]) / (geo::norme(m.normale_aire(i)) / 2.0)
        })
        .collect();
    assert!(
        rapports.iter().all(|r| proche(*r, rapports[0], 1e-9)),
        "{rapports:?}"
    );
    // Un cylindre déplié par angle : le flanc en bandes, les deux bouchons à part.
    let journal = this_3d_mesh_edit::poly::appliquer(
        Default::default(),
        json!([{"op": "cylinder", "segments": 16}, {"op": "uv", "mode": "unwrap", "angle": 50}])
            .as_array()
            .unwrap(),
        LARGE,
    )
    .unwrap()
    .journal;
    assert!(
        journal[1].contains("îlot(s)") && !journal[1].starts_with("uv : 1 "),
        "{journal:?}"
    );
    // Cylindrique : la couture ne fait pas reculer u dans une face ; sphérique aussi.
    for mode in ["cylindrical", "spherical"] {
        let m = pile(
            json!([{"op": "sphere", "radius": 1, "segments": 16, "rings": 8}, {"op": "uv", "mode": mode}]),
        );
        for f in &m.faces {
            let uv = f.uv.as_ref().unwrap();
            let (min, max) = (
                uv.iter().map(|x| x[0]).fold(f64::MAX, f64::min),
                uv.iter().map(|x| x[0]).fold(f64::MIN, f64::max),
            );
            assert!(
                max - min < 1.0,
                "{mode} : une face s'étale sur {} en u",
                max - min
            );
        }
    }
    // Les uv suivent une subdivision ; une opération qui refait des faces les retire (uv en fin de pile).
    let m = pile(
        json!([{"op": "box"}, {"op": "uv", "mode": "box"}, {"op": "subdivide", "smooth": false}]),
    );
    assert!(m.faces.iter().all(|f| f.uv.is_some()));
    let m = pile(
        json!([{"op": "box"}, {"op": "uv", "mode": "box"}, {"op": "extrude", "select": {"face": [0, 0.5, 0]}, "distance": 1}]),
    );
    assert!(m.faces.iter().any(|f| f.uv.is_none()));
}

#[test]
fn les_deformations_deplacent_sans_changer_la_topologie() {
    let poutre = json!({"op": "box", "size": [0.4, 4, 0.4], "segments": [2, 16, 2]});
    let droite = pile(json!([poutre]));
    // Torsion : le bas ne bouge pas, le haut a tourné de 90°, le volume est conservé.
    let m = pile(json!([poutre, {"op": "twist", "axis": "y", "angle": 90}]));
    assert_eq!(m.faces, droite.faces);
    assert!(proche(volume_ferme(&m), 0.64, 0.01));
    let (bas, haut) = (
        droite
            .positions
            .iter()
            .position(|p| *p == [0.2, -2.0, 0.2])
            .unwrap(),
        droite
            .positions
            .iter()
            .position(|p| *p == [0.2, 2.0, 0.2])
            .unwrap(),
    );
    assert_eq!(m.positions[bas], [0.2, -2.0, 0.2]);
    assert!(
        geo::distance(m.positions[haut], [0.2, 2.0, -0.2]) < 1e-12,
        "{:?}",
        m.positions[haut]
    );
    // Effilement : la section du haut est réduite de moitié.
    let m = pile(json!([poutre, {"op": "taper", "axis": "y", "end": 0.5}]));
    assert!(geo::distance(m.positions[haut], [0.1, 2.0, 0.1]) < 1e-12);
    assert!(proche(
        volume_ferme(&m),
        4.0 / 3.0 * (0.16 + 0.04 + 0.08),
        1e-3
    ));
    // Courbure d'un quart de tour vers +x : le haut de la ligne médiane arrive à l'horizontale,
    // au rayon L / angle, et la longueur médiane est conservée.
    let m = pile(json!([poutre, {"op": "bend", "axis": "y", "toward": "x", "angle": 90}]));
    let rayon = 4.0 / std::f64::consts::FRAC_PI_2;
    let milieu_haut = droite
        .positions
        .iter()
        .position(|p| *p == [0.0, 2.0, 0.0])
        .unwrap();
    assert!(
        geo::distance(m.positions[milieu_haut], [rayon, -2.0 + rayon, 0.0]) < 1e-9,
        "{:?}",
        m.positions[milieu_haut]
    );
    assert!(proche(volume_ferme(&m), 0.64, 0.01));
    // Treillis : pousser les quatre coins du haut de 1 m en x cisaille la poutre.
    let m = pile(
        json!([poutre, {"op": "lattice", "offsets": [[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0], [0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0]]}]),
    );
    assert!(
        geo::distance(m.positions[haut], [1.2, 2.0, 0.2]) < 1e-12
            && m.positions[bas] == [0.2, -2.0, 0.2]
    );
    assert!(proche(volume_ferme(&m), 0.64, 1e-9));
    // Bruit : borné par l'amplitude, déterministe pour une graine, différent pour une autre.
    let boule = json!({"op": "sphere", "radius": 1, "segments": 24, "rings": 12});
    let a = pile(json!([boule, {"op": "noise", "amplitude": 0.2, "scale": 0.5, "seed": 7}]));
    let b = pile(json!([boule, {"op": "noise", "amplitude": 0.2, "scale": 0.5, "seed": 7}]));
    let c = pile(json!([boule, {"op": "noise", "amplitude": 0.2, "scale": 0.5, "seed": 8}]));
    assert_eq!(a, b);
    assert_ne!(a.positions, c.positions);
    let ecarts: Vec<f64> = a
        .positions
        .iter()
        .map(|p| (geo::norme(*p) - 1.0).abs())
        .collect();
    assert!(
        ecarts.iter().all(|e| *e <= 0.2 + 1e-9) && ecarts.iter().any(|e| *e > 0.02),
        "{:?}",
        ecarts.iter().copied().fold(0.0, f64::max)
    );
    volume_ferme(&a);
    // Une déformation sur une sélection : seul le haut bouge.
    let m = pile(
        json!([poutre, {"op": "transform", "select": {"plane": {"point": [0, 1.9, 0], "normal": [0, 1, 0]}}, "scale": [2, 1, 2]}]),
    );
    assert!(
        geo::distance(m.positions[haut], [0.4, 2.0, 0.4]) < 1e-12
            && m.positions[bas] == [0.2, -2.0, 0.2]
    );
    // La mise en boule : une boîte découpée devient une sphère (ou l'ellipsoïde de sa boîte), en quads.
    let boule = pile(json!([{"op": "box", "size": 2, "segments": 4}, {"op": "spherify"}]));
    assert!(
        boule
            .positions
            .iter()
            .all(|p| (geo::norme(*p) - 1.0).abs() < 1e-12)
            && boule.faces.iter().all(|f| f.sommets.len() == 4)
            && boule.faces.len() == 96
    );
    assert!((volume_ferme(&boule) - 4.19).abs() < 0.35);
    let oeuf = pile(
        json!([{"op": "box", "size": [2, 4, 2], "segments": 4}, {"op": "spherify", "factor": 0.5}]),
    );
    // À mi-chemin, les pôles tiennent la boîte et le coin [1, 2, 1] a fait la moitié du trajet.
    let coin = oeuf
        .positions
        .iter()
        .map(|p| p[0] + p[1] + p[2])
        .fold(0.0, f64::max);
    assert!(
        oeuf.boite() == ([-1.0, -2.0, -1.0], [1.0, 2.0, 1.0]) && (coin - 3.155).abs() < 0.01,
        "{coin}"
    );
    // Les paramètres sont bornés, et un champ inconnu est nommé avec ceux qui existent.
    let e = refus(json!([poutre, {"op": "twist", "angle": 90, "axe": "y"}]));
    assert!(
        e.code == Code::Parametre
            && e.motif.contains("« axe » inconnu")
            && e.motif.contains("select, axis, angle"),
        "{}",
        e.motif
    );
    let e = refus(json!([poutre, {"op": "noise", "amplitude": 500}]));
    assert!(
        e.motif.contains("« amplitude » vaut 500") && e.motif.contains("entre 0 et 100"),
        "{}",
        e.motif
    );
    let e = refus(json!([{"op": "twist", "angle": 90}]));
    assert!(
        e.motif.contains("le maillage est vide") && e.motif.contains("box"),
        "{}",
        e.motif
    );
    let e = refus(json!([poutre, {"op": "spin"}]));
    assert!(
        e.motif.contains("« spin » n'existe pas") && e.motif.contains("extrude"),
        "{}",
        e.motif
    );
}
