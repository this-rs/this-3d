//! Les recettes des guides de this-game (`src-tauri/savoir/modelage-recettes-*.md`, copiés dans `tests/fixtures`) : chaque bloc
//! `json` est un appel complet, et sa pile doit rendre un maillage valide.
mod commun;
use commun::*;
use serde_json::Value;
use this_3d_mesh_edit::poly::{Maillage, appliquer};

const GUIDES: [&str; 2] = [
    include_str!("fixtures/modelage-recettes-construit.md"),
    include_str!("fixtures/modelage-recettes-organique.md"),
];

fn recettes() -> Vec<(String, Vec<Value>)> {
    let mut liste = Vec::new();
    for guide in GUIDES {
        for bloc in guide.split("```json").skip(1) {
            let appel: Value = serde_json::from_str(bloc.split("```").next().unwrap())
                .expect("une recette est du JSON valide");
            liste.push((
                appel["id"].as_str().unwrap().to_owned(),
                appel["ops"].as_array().unwrap().clone(),
            ));
        }
    }
    liste
}

#[test]
fn chaque_recette_rend_un_maillage_valide_et_ferme() {
    let recettes = recettes();
    let ids: Vec<&str> = recettes.iter().map(|r| r.0.as_str()).collect();
    assert_eq!(
        ids,
        [
            "maison-murs",
            "maison-toit",
            "maison-cheminee",
            "table",
            "epee-lame",
            "epee-garde",
            "vase",
            "arbre-tronc",
            "arbre-houppier",
            "tete"
        ]
    );
    for (id, ops) in &recettes {
        let rendu = appliquer(Maillage::default(), ops, LARGE)
            .unwrap_or_else(|e| panic!("{id} : {}", e.motif));
        let m = &rendu.maillage;
        let v = volume_ferme(m);
        let (min, max) = m.boite();
        eprintln!(
            "{id} : {} faces, {} sommets, {} triangles, volume {v:.4}, boîte {min:?} → {max:?}",
            m.faces.len(),
            m.positions.len(),
            m.triangles()
        );
        // Rejouée, la même pile rend le même maillage.
        assert_eq!(
            &appliquer(Maillage::default(), ops, LARGE).unwrap().maillage,
            m,
            "{id}"
        );
    }
}

#[test]
fn les_recettes_ont_la_forme_annoncee() {
    let recettes = recettes();
    let de = |id: &str| {
        appliquer(
            Maillage::default(),
            &recettes.iter().find(|r| r.0 == id).unwrap().1,
            LARGE,
        )
        .unwrap()
        .maillage
    };
    // Les murs : quatre parois de 0,25, moins une porte et trois fenêtres.
    let murs = de("maison-murs");
    let parois = (6.0 * 4.0 - 5.5 * 3.5) * 2.6;
    let trous = 0.25 * (1.0 * 2.1 + 2.0 * 1.0 + 1.2);
    assert!(
        proche(murs.volume(), parois - trous, 1e-6),
        "{} / {}",
        murs.volume(),
        parois - trous
    );
    assert_eq!(
        euler(&murs),
        2 - 2 * 4,
        "un anneau de murs (un tunnel) et trois fenêtres de plus ; la porte, ouverte jusqu'au sol, n'est qu'une encoche"
    );
    // Le toit : un prisme triangulaire.
    assert!(proche(
        de("maison-toit").volume(),
        7.0 * 1.9 / 2.0 * 4.8,
        1e-9
    ));
    // La table : quatre pieds et un plateau, cinq îlots fermés.
    let table = de("table");
    assert_eq!(euler(&table), 10);
    let (min, max) = table.boite();
    assert!(
        proche(min[1], 0.0, 1e-9) && proche(max[1], 0.8, 1e-9) && proche(min[0], -max[0], 1e-9)
    );
    // La lame finit en pointe : un seul sommet tout en haut.
    let lame = de("epee-lame");
    let haut = lame.boite().1[1];
    assert_eq!(
        lame.positions
            .iter()
            .filter(|p| proche(p[1], haut, 1e-9))
            .count(),
        1
    );
    // Le vase est creux : bien moins de matière que son enveloppe ; son dessous est resté plat.
    let vase = de("vase");
    assert!(
        vase.volume() < 0.012 && vase.volume() > 0.002,
        "{}",
        vase.volume()
    );
    assert!(proche(vase.boite().0[1], 0.0, 1e-9));
    assert_eq!(euler(&vase), 2);
    // La tête : tout en quads après subdivision, symétrique en x.
    let tete = de("tete");
    assert!(tete.faces.iter().all(|f| f.sommets.len() == 4));
    let (min, max) = tete.boite();
    assert!(proche(min[0], -max[0], 1e-9), "{min:?} {max:?}");
    assert_eq!(euler(&tete), 2);
}
