mod commun;
use commun::*;
use serde_json::json;
use this_3d_mesh_edit::poly::{Code, Maillage, Plafonds, appliquer};

#[test]
fn les_formes_sont_des_volumes_fermes_tournes_vers_dehors() {
    let cas = [
        (json!([{"op": "box", "size": [2, 1, 3]}]), 6.0, 2),
        (json!([{"op": "box", "size": 1, "segments": 3}]), 1.0, 2),
        (
            json!([{"op": "cylinder", "radius": 1, "height": 2, "segments": 64}]),
            std::f64::consts::PI * 2.0,
            2,
        ),
        (
            json!([{"op": "cylinder", "radius": 1, "radius_top": 0, "height": 3, "segments": 64}]),
            std::f64::consts::PI,
            2,
        ),
        (
            json!([{"op": "sphere", "radius": 1, "segments": 48, "rings": 24}]),
            4.0 / 3.0 * std::f64::consts::PI,
            2,
        ),
        (
            json!([{"op": "torus", "radius": 1, "tube": 0.25, "segments": 64, "sides": 32}]),
            2.0 * std::f64::consts::PI.powi(2) * 0.0625,
            0,
        ),
        (
            json!([{"op": "prism", "points": [[-1, 0], [1, 0], [0, 1]], "depth": 4}]),
            4.0,
            2,
        ),
        (
            json!([{"op": "lathe", "profile": [[0, 0], [1, 0], [1, 2], [0, 2]], "segments": 64}]),
            std::f64::consts::PI * 2.0,
            2,
        ),
        (
            json!([{"op": "lathe", "profile": [[0, 0], [1, 0], [1, 2], [0, 2]], "segments": 32, "angle": 180, "cap": true}]),
            std::f64::consts::PI,
            2,
        ),
        (
            json!([{"op": "sweep", "radius": 0.5, "sides": 64, "path": [[0, 0, 0], [0, 2, 0]]}]),
            std::f64::consts::PI * 0.5,
            2,
        ),
        (
            json!([{"op": "sweep", "profile": [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], "path": [[0, 0, 0], [3, 0, 0]], "taper": 0}]),
            1.0,
            2,
        ),
        (
            json!([{"op": "loft", "profiles": [[[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]], [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]], [[-0.5, 2, -0.5], [0.5, 2, -0.5], [0.5, 2, 0.5], [-0.5, 2, 0.5]]]}]),
            4.0 + 7.0 / 3.0,
            2,
        ),
    ];
    for (ops, attendu, caracteristique) in cas {
        let m = pile(ops.clone());
        let v = volume_ferme(&m);
        assert!(
            proche(v, attendu, attendu * 0.01),
            "{ops} : volume {v}, attendu {attendu}"
        );
        assert_eq!(euler(&m), caracteristique, "{ops}");
    }
}

#[test]
fn les_selecteurs_designent_sans_souris() {
    let cube = json!({"op": "box", "size": 2, "segments": 2});
    let compte = |sel: serde_json::Value| {
        let m = pile(
            json!([cube, {"op": "tag", "select": sel, "name": "t"}, {"op": "delete", "select": {"tag": "t"}}]),
        );
        24 - m.faces.len()
    };
    assert_eq!(compte(json!({"normal": {"direction": [0, 1, 0]}})), 4);
    assert_eq!(
        compte(json!({"box": {"min": [-2, 0.75, -2], "max": [2, 2, 2]}})),
        4,
        "les centres des faces du dessus"
    );
    assert_eq!(
        compte(json!({"plane": {"point": [0, 0, 0], "normal": [1, 0, 0]}})),
        12,
        "du côté +x, centres sur le plan compris"
    );
    assert_eq!(
        compte(json!({"sphere": {"center": [1, 1, 1], "radius": 0.9}})),
        3,
        "les trois faces du coin"
    );
    assert_eq!(compte(json!({"face": [0.5, 1, 0.5]})), 1);
    assert_eq!(
        compte(json!({"face": [0.5, 1, 0.5], "grow": 1})),
        8,
        "la face et celles qui la touchent"
    );
    assert_eq!(
        compte(json!({"normal": {"direction": [0, 1, 0]}, "grow": 1, "shrink": 1})),
        4,
        "agrandir puis réduire revient au dessus"
    );
    assert_eq!(
        compte(
            json!({"any": [{"normal": {"direction": [0, 1, 0]}}, {"normal": {"direction": [0, -1, 0]}}]})
        ),
        8
    );
    assert_eq!(
        compte(
            json!({"not": {"normal": {"direction": [0, 1, 0]}}, "plane": {"point": [0, 0.4, 0], "normal": [0, 1, 0]}})
        ),
        8,
        "le haut des flancs, sans le dessus"
    );
    // Une sélection vide est un refus chiffré, pas un silence.
    let e = refus(
        json!([cube, {"op": "extrude", "select": {"box": {"min": [5, 5, 5], "max": [6, 6, 6]}}, "distance": 1}]),
    );
    assert_eq!(e.code, Code::Selection);
    assert!(
        e.motif.contains("ops[1]")
            && e.motif.contains("24 faces")
            && e.motif.contains("[-1, -1, -1]"),
        "{}",
        e.motif
    );
    // Les boucles d'arêtes : l'équateur d'un cube 2×2×2 fait huit arêtes ; biseautées, huit quads.
    let m = pile(json!([cube, {"op": "bevel", "select": {"loop": [1, 0, 0.5]}, "width": 0.1}]));
    assert_eq!(m.faces.len(), 32);
    volume_ferme(&m);
    // Deux îlots : `island` n'en prend qu'un ; `last` désigne ce que la dernière opération a produit.
    let m = pile(
        json!([cube, {"op": "box", "size": 1, "at": [5, 0, 0]}, {"op": "delete", "select": {"island": [5, 0, 0]}}]),
    );
    assert_eq!(m.faces.len(), 24);
    let m = pile(
        json!([cube, {"op": "box", "size": 1, "at": [5, 0, 0]}, {"op": "transform", "select": "last", "translate": [0, 3, 0]}]),
    );
    assert_eq!(m.boite().1, [5.5, 3.5, 1.0]);
}

#[test]
fn extruder_et_incruster_gardent_un_volume() {
    // Extruder le dessus d'un cube de 1 m : + 1 × 1 × 0.5.
    let m = pile(
        json!([{"op": "box"}, {"op": "extrude", "select": {"normal": {"direction": [0, 1, 0]}}, "distance": 0.5}]),
    );
    assert!(proche(volume_ferme(&m), 1.5, 1e-9));
    assert_eq!((m.faces.len(), m.positions.len()), (10, 12));
    // Avec une échelle : un tronc de pyramide de 0.5 de haut, bases 1 et 0.25.
    let m = pile(
        json!([{"op": "box"}, {"op": "extrude", "select": {"normal": {"direction": [0, 1, 0]}}, "distance": 0.5, "scale": 0.5}]),
    );
    assert!(proche(
        volume_ferme(&m),
        1.0 + 0.5 / 3.0 * (1.0 + 0.25 + 0.5),
        1e-9
    ));
    // Par un vecteur, et « last » reprend les faces extrudées.
    let m = pile(
        json!([{"op": "box"}, {"op": "extrude", "select": {"normal": {"direction": [1, 0, 0]}}, "offset": [1, 0.5, 0]}, {"op": "extrude", "select": "last", "distance": 1}]),
    );
    assert!(proche(volume_ferme(&m), 3.0, 1e-9));
    // Une région de quatre faces s'extrude d'un bloc ; face par face, quatre plots séparés par des flancs.
    let region = pile(
        json!([{"op": "box", "size": 2, "segments": 2}, {"op": "extrude", "select": {"normal": {"direction": [0, 1, 0]}}, "distance": 1}]),
    );
    assert_eq!(region.faces.len(), 24 + 8);
    let plots = pile(
        json!([{"op": "box", "size": 2, "segments": 2}, {"op": "extrude", "select": {"normal": {"direction": [0, 1, 0]}}, "distance": 1, "scale": 0.5, "individual": true}]),
    );
    assert_eq!(plots.faces.len(), 24 + 16);
    volume_ferme(&plots);
    // Incruster puis enfoncer : une cuvette. Le cadre fait 0.1 de large.
    let m = pile(
        json!([{"op": "box"}, {"op": "inset", "select": {"normal": {"direction": [0, 1, 0]}}, "thickness": 0.1}, {"op": "extrude", "select": "last", "distance": -0.4}]),
    );
    assert!(proche(volume_ferme(&m), 1.0 - 0.8 * 0.8 * 0.4, 1e-9));
    let m = pile(
        json!([{"op": "box"}, {"op": "inset", "select": {"normal": {"direction": [0, 1, 0]}}, "thickness": 0.1, "depth": -0.4}]),
    );
    assert!(proche(
        volume_ferme(&m),
        1.0 - 0.4 / 3.0 * (1.0 + 0.64 + 0.8),
        1e-9
    ));
    // Une extrusion nulle est refusée avec son motif.
    let e = refus(
        json!([{"op": "box"}, {"op": "extrude", "select": {"face": [0, 0.5, 0]}, "distance": 0}]),
    );
    assert!(e.motif.contains("écrase une face"), "{}", e.motif);
}

#[test]
fn biseauter_des_aretes_et_des_sommets() {
    // Toutes les arêtes d'un cube : 6 faces + 12 bandes + 8 coins, et le volume perdu se calcule.
    let m = pile(json!([{"op": "box"}, {"op": "bevel", "select": "all", "width": 0.1}]));
    assert_eq!(m.faces.len(), 26);
    let v = volume_ferme(&m);
    // 12 prismes triangulaires (w²/2 × longueur) moins les recouvrements aux 8 coins.
    assert!(v < 1.0 && v > 1.0 - 12.0 * 0.005, "{v}");
    assert_eq!(euler(&m), 2);
    // Arrondi : quatre segments par arête.
    let rond =
        pile(json!([{"op": "box"}, {"op": "bevel", "select": "all", "width": 0.2, "segments": 4}]));
    assert_eq!(rond.faces.len(), 6 + 12 * 4 + 8);
    assert!(
        volume_ferme(&rond)
            > volume_ferme(&pile(
                json!([{"op": "box"}, {"op": "bevel", "select": "all", "width": 0.2}])
            )),
        "l'arc garde plus de matière que le chanfrein"
    );
    // Seulement le pourtour du dessus : 4 bandes, et les 4 coins deviennent des triangles.
    let m = pile(
        json!([{"op": "box"}, {"op": "bevel", "select": {"normal": {"direction": [0, 1, 0]}, "rim": true}, "width": 0.1}]),
    );
    assert_eq!(
        m.faces.len(),
        6 + 4,
        "aux coins, les bandes se rejoignent le long d'une arête : pas de facette"
    );
    let v = volume_ferme(&m);
    assert!(v < 1.0 - 0.015 && v > 1.0 - 0.02, "{v}");
    // Une seule arête : une bande, et un triangle à chaque bout.
    let m = pile(
        json!([{"op": "box"}, {"op": "bevel", "select": {"edge": [0.5, 0.5, 0]}, "width": 0.1}]),
    );
    assert_eq!(
        m.faces.len(),
        6 + 1,
        "la bande s'appuie à chaque bout sur la face d'en face, qui gagne un côté"
    );
    assert!(proche(volume_ferme(&m), 1.0 - 0.005, 1e-9));
    // Les sommets : chaque coin devient un triangle.
    let m = pile(json!([{"op": "box"}, {"op": "bevel_vertices", "select": "all", "width": 0.2}]));
    assert_eq!(m.faces.len(), 14);
    assert!(proche(volume_ferme(&m), 1.0 - 8.0 * 0.008 / 6.0, 1e-9));
    // Trop large : le refus dit la largeur qui passerait.
    let e = refus(json!([{"op": "box"}, {"op": "bevel", "select": "all", "width": 0.6}]));
    assert!(
        e.code == Code::Parametre && e.motif.contains("au plus 0.4"),
        "{}",
        e.motif
    );
    // Sur une nappe ouverte, un biseau dit pourquoi il ne peut rien.
    let e = refus(
        json!([{"op": "grid", "size": [1, 1]}, {"op": "bevel", "select": "all", "width": 0.1}]),
    );
    assert!(
        e.motif.contains("bord ouvert") && e.motif.contains("solidify"),
        "{}",
        e.motif
    );
}

#[test]
fn couper_ponter_boucher_epaissir() {
    // Une coupe en boucle au milieu d'un cube : 4 quads de plus, même volume.
    let m = pile(
        json!([{"op": "box"}, {"op": "loop_cut", "select": {"edge": [0.5, 0, 0.5]}, "cuts": 1}]),
    );
    assert_eq!((m.faces.len(), m.positions.len()), (10, 12));
    assert!(proche(volume_ferme(&m), 1.0, 1e-12));
    let m = pile(
        json!([{"op": "box"}, {"op": "loop_cut", "select": {"edge": [0.5, 0, 0.5]}, "cuts": 3}, {"op": "extrude", "select": {"face": [0.5, 0.25, 0]}, "distance": 0.5}]),
    );
    assert!(
        proche(volume_ferme(&m), 1.0 + 0.25 * 0.5, 1e-12),
        "une des quatre tranches de la face +x s'extrude seule"
    );
    // Par un plan : en gardant un côté et en bouchant, un demi-cube ; sans boucher, il est ouvert.
    let m = pile(
        json!([{"op": "box"}, {"op": "cut", "point": [0, 0.25, 0], "normal": [0, 1, 0], "keep": "back", "fill": true}]),
    );
    assert!(proche(volume_ferme(&m), 0.75, 1e-12));
    let ouvert = pile(
        json!([{"op": "box"}, {"op": "cut", "point": [0, 0, 0], "normal": [1, 1, 0], "keep": "front"}]),
    );
    assert_eq!(
        ouvert.ouvertures().unwrap(),
        4,
        "la section par deux arêtes opposées est un rectangle"
    );
    let m = pile(
        json!([{"op": "box"}, {"op": "cut", "point": [0, 0, 0], "normal": [1, 1, 0], "keep": "front"}, {"op": "fill"}]),
    );
    assert!(proche(volume_ferme(&m), 0.5, 1e-12));
    // Une sphère coupée en deux garde tout, avec un équateur de plus.
    let m = pile(
        json!([{"op": "sphere", "segments": 12, "rings": 7}, {"op": "cut", "point": [0, 0, 0], "normal": [0, 1, 0]}]),
    );
    volume_ferme(&m);
    assert_eq!(euler(&m), 2);
    // Ponter : deux faces retirées d'un cube, le pont refait un tunnel (un tore : caractéristique 0).
    let m = pile(
        json!([{"op": "box", "segments": 3}, {"op": "delete", "select": {"any": [{"face": [0, 0.5, 0]}, {"face": [0, -0.5, 0]}]}}, {"op": "bridge"}]),
    );
    volume_ferme(&m);
    assert_eq!(euler(&m), 0);
    assert!(proche(m.volume(), 1.0 - 1.0 / 9.0, 1e-9));
    // Deux bords de tailles différentes se cousent en triangles.
    let m = pile(
        json!([{"op": "cylinder", "radius": 1, "height": 1, "segments": 8, "cap": false}, {"op": "cylinder", "radius": 0.5, "height": 1, "segments": 5, "cap": false, "at": [0, 2, 0]}, {"op": "bridge", "select": {"plane": {"point": [0, 1, 0], "normal": [0, 1, 0], "side": "on", "tolerance": 0.6}, "boundary": true}}]),
    );
    assert_eq!(m.ouvertures().unwrap(), 8 + 5);
    m.valider(LARGE).unwrap();
    let e = refus(json!([{"op": "box"}, {"op": "bridge"}]));
    assert!(
        e.motif.contains("deux boucles de bord") && e.motif.contains("en couvre 0"),
        "{}",
        e.motif
    );
    // Boucher en éventail.
    let m = pile(
        json!([{"op": "cylinder", "segments": 12, "cap": false}, {"op": "fill", "fan": true}]),
    );
    assert_eq!(m.faces.len(), 12 + 24);
    volume_ferme(&m);
    // Épaissir une nappe : une dalle fermée, d'épaisseur tenue.
    let m = pile(
        json!([{"op": "grid", "size": [2, 3], "segments": [2, 2]}, {"op": "solidify", "thickness": 0.1}]),
    );
    assert!(proche(volume_ferme(&m), 0.6, 1e-12));
    // Des murs : un cube sans dessus ni dessous, épaissi vers l'intérieur — l'épaisseur est tenue aux angles.
    let m = pile(
        json!([{"op": "box", "size": [4, 2, 3]}, {"op": "delete", "select": {"any": [{"normal": {"direction": [0, 1, 0]}}, {"normal": {"direction": [0, -1, 0]}}]}}, {"op": "solidify", "thickness": 0.2}]),
    );
    assert!(
        proche(volume_ferme(&m), (12.0 - 3.6 * 2.6) * 2.0, 1e-9),
        "{}",
        m.volume()
    );
}

#[test]
fn refleter_et_repeter() {
    // Un demi-objet reflété et soudé sur le plan : un seul volume fermé.
    let m = pile(
        json!([{"op": "box", "at": [0.5, 0, 0]}, {"op": "delete", "select": {"normal": {"direction": [-1, 0, 0]}}}, {"op": "mirror", "axis": "x"}]),
    );
    assert!(proche(volume_ferme(&m), 2.0, 1e-12));
    assert_eq!(m.positions.len(), 12);
    // Couper puis refléter : la moitié +x d'une sphère déplacée refait une forme symétrique.
    let m = pile(
        json!([{"op": "sphere", "segments": 12, "rings": 6, "at": [0.2, 0, 0]}, {"op": "mirror", "axis": "x", "cut": true}]),
    );
    volume_ferme(&m);
    let (min, max) = m.boite();
    assert!(proche(min[0], -max[0], 1e-12));
    // Répéter en ligne puis souder des boîtes jointives : un seul volume, les cloisons disparaissent.
    let m = pile(
        json!([{"op": "box"}, {"op": "array", "count": 4, "offset": [1, 0, 0]}, {"op": "weld"}]),
    );
    assert!(proche(volume_ferme(&m), 4.0, 1e-12));
    assert_eq!(m.faces.len(), 4 * 4 + 2);
    // En rond : six piliers autour de y.
    let m = pile(
        json!([{"op": "box", "size": [0.2, 1, 0.2], "at": [2, 0, 0]}, {"op": "array", "count": 6, "axis": "y"}]),
    );
    assert!(proche(volume_ferme(&m), 6.0 * 0.04, 1e-9));
    assert_eq!(euler(&m), 12);
}

#[test]
fn la_subdivision_lissante_arrondit_et_les_aretes_vives_tiennent() {
    // Un cube tend vers une forme ronde : chaque face à n côtés devient n quads.
    let m = pile(json!([{"op": "box", "size": 2}, {"op": "subdivide", "levels": 3}]));
    assert_eq!((m.faces.len(), m.positions.len()), (384, 386));
    let v = volume_ferme(&m);
    assert!(v > 2.3 && v < 3.2, "{v}");
    assert!(m.faces.iter().all(|f| f.sommets.len() == 4));
    // La surface limite d'un cube est lisse : aucun pli de plus de 25° après trois niveaux.
    let etiquettes = Default::default();
    let vue = this_3d_mesh_edit::poly::selection::Vue::de(&m, &etiquettes);
    let pire = m.aretes().iter().map(|e| vue.pli(*e)).fold(0.0, f64::max);
    assert!(pire < 25.0, "{pire}");
    // smooth: false garde la forme au chiffre près.
    let m =
        pile(json!([{"op": "box", "size": 2}, {"op": "subdivide", "levels": 2, "smooth": false}]));
    assert!(proche(volume_ferme(&m), 8.0, 1e-12));
    // Toutes les arêtes vives : le cube reste un cube.
    let m = pile(
        json!([{"op": "box", "size": 2}, {"op": "crease", "select": "all"}, {"op": "subdivide", "levels": 2}]),
    );
    assert!(proche(volume_ferme(&m), 8.0, 1e-12));
    // Le pourtour du dessus vif : le dessus reste plat et carré, le dessous s'arrondit.
    let m = pile(
        json!([{"op": "box", "size": 2}, {"op": "crease", "select": {"normal": {"direction": [0, 1, 0]}, "rim": true}}, {"op": "subdivide", "levels": 3}]),
    );
    let v = volume_ferme(&m);
    let (min, max) = m.boite();
    eprintln!("dessus vif : {v} {min:?} {max:?}");
    assert!(
        proche(max[1], 1.0, 1e-12) && max[0] < 1.0 && min[1] > -1.0 && v > 3.0 && v < 8.0,
        "{v} {min:?} {max:?}"
    );
    // Une netteté finie tient ses niveaux puis s'arrondit : entre le cube lisse et le cube vif.
    let doux = volume_ferme(&pile(
        json!([{"op": "box", "size": 2}, {"op": "crease", "select": "all", "sharpness": 1}, {"op": "subdivide", "levels": 3}]),
    ));
    eprintln!("doux : {doux}");
    assert!(doux > 3.2 && doux < 7.9, "{doux}");
    // Une nappe ouverte garde son bord (règle de pli) : les coins s'arrondissent, le plan reste plan.
    let m = pile(
        json!([{"op": "grid", "size": [2, 2], "segments": [2, 2]}, {"op": "subdivide", "levels": 2}]),
    );
    assert!(m.positions.iter().all(|p| p[1].abs() < 1e-12));
    assert_eq!(m.ouvertures().unwrap(), 32);
    // Triangles et n-gones se subdivisent aussi : tout devient quads.
    let m = pile(json!([{"op": "cylinder", "segments": 7, "radius_top": 0}, {"op": "subdivide"}]));
    assert!(m.faces.iter().all(|f| f.sommets.len() == 4));
    volume_ferme(&m);
    // Le plafond est celui de l'appelant, et le refus est chiffré avant tout travail.
    let e = appliquer(
        Maillage::default(),
        json!([{"op": "box"}, {"op": "subdivide", "levels": 5}])
            .as_array()
            .unwrap(),
        Plafonds {
            max_vertices: 1000,
            max_faces: 2000,
        },
    )
    .unwrap_err();
    assert!(
        e.code == Code::Plafond
            && e.motif.contains("ops[1]")
            && e.motif.contains("plafond 1000 sommets"),
        "{}",
        e.motif
    );
}

#[test]
fn lisser_gonfler_aplatir_souder_dissoudre() {
    let bosse = json!([{"op": "box", "segments": 4}, {"op": "noise", "amplitude": 0.05, "scale": 0.3, "seed": 3}]);
    let avant = pile(bosse.clone());
    // Le lissage rapproche chaque sommet de ses voisins : la surface totale baisse.
    let aire = |m: &Maillage| {
        (0..m.faces.len())
            .map(|f| this_3d_mesh_edit::poly::geo::norme(m.normale_aire(f)) / 2.0)
            .sum::<f64>()
    };
    let mut ops = bosse.as_array().unwrap().clone();
    ops.push(json!({"op": "smooth", "iterations": 5}));
    let lisse = pile(json!(ops));
    assert!(
        aire(&lisse) < aire(&avant) * 0.98,
        "{} / {}",
        aire(&lisse),
        aire(&avant)
    );
    volume_ferme(&lisse);
    // Gonfler une sphère de 0.1 : le rayon passe de 1 à 1.1.
    let m = pile(
        json!([{"op": "sphere", "radius": 1, "segments": 24, "rings": 12}, {"op": "inflate", "distance": 0.1}]),
    );
    assert!(
        m.positions
            .iter()
            .all(|p| proche(this_3d_mesh_edit::poly::geo::norme(*p), 1.1, 1e-3))
    );
    // Aplatir le haut d'une sphère sur un plan.
    let m = pile(
        json!([{"op": "sphere", "radius": 1, "segments": 16, "rings": 8}, {"op": "flatten", "select": {"plane": {"point": [0, 0.5, 0], "normal": [0, 1, 0]}}, "point": [0, 0.5, 0], "normal": [0, 1, 0]}]),
    );
    assert!(proche(m.boite().1[1], 0.5, 1e-12));
    volume_ferme(&m);
    // Fusionner le dessus d'un cube en un point : une pyramide.
    let m = pile(
        json!([{"op": "box"}, {"op": "merge", "select": {"normal": {"direction": [0, 1, 0]}}}]),
    );
    assert_eq!((m.faces.len(), m.positions.len()), (5, 5));
    assert!(proche(volume_ferme(&m), 1.0 / 3.0, 1e-12));
    // Dissoudre les arêtes coplanaires d'un cube découpé le ramène à six faces et huit sommets.
    let m = pile(
        json!([{"op": "box", "segments": 3}, {"op": "triangulate"}, {"op": "dissolve", "angle": 1}]),
    );
    assert_eq!((m.faces.len(), m.positions.len()), (6, 8));
    assert!(proche(volume_ferme(&m), 1.0, 1e-12));
    // Trianguler puis refaire des quads retrouve les quads.
    let m = pile(json!([{"op": "box", "segments": 2}, {"op": "triangulate"}, {"op": "quads"}]));
    assert_eq!(m.faces.len(), 24);
    assert!(m.faces.iter().all(|f| f.sommets.len() == 4));
    // Retourner puis orienter remet tout dehors ; quelques faces retournées seules aussi.
    let m = pile(
        json!([{"op": "box", "segments": 2}, {"op": "flip", "select": {"normal": {"direction": [0, 1, 0]}}}, {"op": "orient"}]),
    );
    assert!(proche(volume_ferme(&m), 1.0, 1e-12));
    let m = pile(json!([{"op": "torus"}, {"op": "flip"}, {"op": "orient"}]));
    volume_ferme(&m);
    // Un maillage mal orienté rendu tel quel est refusé avec l'arête fautive.
    let e = refus(
        json!([{"op": "box", "segments": 2}, {"op": "flip", "select": {"face": [0.25, 0.5, 0.25]}}]),
    );
    assert!(
        e.code == Code::NonVariete && e.motif.contains("orient"),
        "{}",
        e.motif
    );
}

#[test]
fn decimer_produit_des_niveaux_de_detail() {
    let dense = json!({"op": "sphere", "radius": 1, "segments": 48, "rings": 24});
    let source = pile(json!([dense]));
    let v0 = volume_ferme(&source);
    for (ratio, tolerance) in [(0.5, 0.01), (0.25, 0.03), (0.1, 0.08)] {
        let m = pile(json!([dense, {"op": "decimate", "ratio": ratio}]));
        let v = volume_ferme(&m);
        let visé = (source.triangles() as f64 * ratio).round() as usize;
        assert!(
            m.faces.len() <= visé && m.faces.len() + 2 >= visé,
            "{} triangles pour {visé} visés",
            m.faces.len()
        );
        assert!(
            (v - v0).abs() < v0 * tolerance,
            "ratio {ratio} : volume {v} / {v0}"
        );
        assert_eq!(euler(&m), 2);
    }
    // Un cube finement découpé retombe à ses douze triangles sans changer de forme.
    let m =
        pile(json!([{"op": "box", "size": 2, "segments": 6}, {"op": "decimate", "triangles": 12}]));
    assert_eq!(m.faces.len(), 12);
    assert!(proche(volume_ferme(&m), 8.0, 1e-9));
    // Une nappe ouverte garde son contour.
    let m = pile(
        json!([{"op": "grid", "size": [4, 2], "segments": [16, 8]}, {"op": "decimate", "ratio": 0.1}]),
    );
    let (min, max) = m.boite();
    assert_eq!((min, max), ([-2.0, 0.0, -1.0], [2.0, 0.0, 1.0]));
    let aire: f64 = (0..m.faces.len())
        .map(|f| this_3d_mesh_edit::poly::geo::norme(m.normale_aire(f)) / 2.0)
        .sum();
    assert!(proche(aire, 8.0, 1e-9), "{aire}");
    // Deux fois la même pile : le même maillage, au bit près.
    assert_eq!(
        pile(json!([dense, {"op": "decimate", "ratio": 0.2}])),
        pile(json!([dense, {"op": "decimate", "ratio": 0.2}]))
    );
}
