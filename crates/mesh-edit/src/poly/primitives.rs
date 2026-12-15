//! Les générateurs : chacun rend un îlot neuf, en quads autant que possible, faces vers dehors.
//!
//! Tous sont centrés sur l'origine (sauf `lathe`, `sweep`, `loft`, qui suivent leurs points) ;
//! la pile les pose ensuite avec `at` et `rotate`.

use crate::poly::geo::{self, V};
use crate::poly::{Code, Erreur, Face, Maillage, Res};
use std::collections::BTreeMap;

/// Retourne toutes les faces si le volume est négatif : un îlot fermé regarde dehors.
pub fn vers_dehors(mut m: Maillage) -> Maillage {
    if m.volume() < 0.0 {
        m.faces.iter_mut().for_each(|f| f.sommets.reverse());
    }
    m
}

/// Une boîte de dimensions `taille`, découpée en `segments` par axe : des quads, sommets partagés.
pub fn boite(taille: V, segments: [usize; 3]) -> Maillage {
    let mut m = Maillage::default();
    let mut rangs: BTreeMap<[usize; 3], u32> = BTreeMap::new();
    let mut sommet = |m: &mut Maillage, g: [usize; 3]| -> u32 {
        *rangs.entry(g).or_insert_with(|| {
            m.positions.push(std::array::from_fn(|a| {
                taille[a] * (g[a] as f64 / segments[a] as f64 - 0.5)
            }));
            m.positions.len() as u32 - 1
        })
    };
    for a in 0..3 {
        let (u, v) = ((a + 1) % 3, (a + 2) % 3);
        for haut in [false, true] {
            for i in 0..segments[u] {
                for j in 0..segments[v] {
                    let coin = |di: usize, dj: usize| {
                        let mut g = [0; 3];
                        g[a] = if haut { segments[a] } else { 0 };
                        g[u] = i + di;
                        g[v] = j + dj;
                        g
                    };
                    let mut quad = vec![
                        sommet(&mut m, coin(0, 0)),
                        sommet(&mut m, coin(1, 0)),
                        sommet(&mut m, coin(1, 1)),
                        sommet(&mut m, coin(0, 1)),
                    ];
                    if !haut {
                        quad.reverse();
                    }
                    m.faces.push(Face::de(quad));
                }
            }
        }
    }
    m
}

/// Une nappe horizontale (dans le plan xz, tournée vers +y), `segments` quads par côté.
pub fn nappe(taille: [f64; 2], segments: [usize; 2]) -> Maillage {
    let mut m = Maillage::default();
    for i in 0..=segments[0] {
        for j in 0..=segments[1] {
            m.positions.push([
                taille[0] * (i as f64 / segments[0] as f64 - 0.5),
                0.0,
                taille[1] * (j as f64 / segments[1] as f64 - 0.5),
            ]);
        }
    }
    let rang = |i: usize, j: usize| (i * (segments[1] + 1) + j) as u32;
    for i in 0..segments[0] {
        for j in 0..segments[1] {
            m.faces.push(Face::de(vec![
                rang(i, j),
                rang(i, j + 1),
                rang(i + 1, j + 1),
                rang(i + 1, j),
            ]));
        }
    }
    m
}

/// La révolution d'un profil `[rayon, y]` autour de l'axe y. Un point de rayon nul est sur
/// l'axe (un seul sommet). `degres < 360` laisse la révolution ouverte ; `boucle` referme le
/// profil sur lui-même (un tore) ; `bouchons` ferme les bouts (les cercles d'un tour complet,
/// ou les deux sections d'un tour partiel quand le profil part de l'axe et y revient).
pub fn tour(
    profil: &[[f64; 2]],
    segments: usize,
    degres: f64,
    boucle: bool,
    bouchons: bool,
) -> Res<Maillage> {
    if let Some(p) = profil.iter().find(|p| p[0] < 0.0) {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "lathe : le point de profil [{}, {}] a un rayon négatif — un profil est [rayon ≥ 0, y]",
                p[0], p[1]
            ),
        ));
    }
    let complet = degres >= 360.0 - 1e-9;
    let colonnes = if complet { segments } else { segments + 1 };
    let mut m = Maillage::default();
    let mut rangs: Vec<Vec<u32>> = Vec::new();
    for p in profil {
        let sur_l_axe = p[0] < 1e-9;
        let premier = m.positions.len() as u32;
        if sur_l_axe {
            m.positions.push([0.0, p[1], 0.0]);
            rangs.push(vec![premier; colonnes]);
        } else {
            for j in 0..colonnes {
                let t = (degres.min(360.0) * j as f64 / segments as f64).to_radians();
                m.positions.push([p[0] * t.cos(), p[1], p[0] * t.sin()]);
            }
            rangs.push((0..colonnes as u32).map(|j| premier + j).collect());
        }
    }
    let n = profil.len();
    let pousser = |m: &mut Maillage, coins: Vec<u32>| {
        let mut distincts: Vec<u32> = Vec::with_capacity(coins.len());
        for c in coins {
            if distincts.last() != Some(&c) && distincts.first() != Some(&c) {
                distincts.push(c);
            }
        }
        if distincts.len() >= 3 {
            m.faces.push(Face::de(distincts));
        }
    };
    for i in 0..if boucle { n } else { n - 1 } {
        let k = (i + 1) % n;
        for j in 0..segments {
            let l = if complet { (j + 1) % segments } else { j + 1 };
            pousser(
                &mut m,
                vec![rangs[i][j], rangs[k][j], rangs[k][l], rangs[i][l]],
            );
        }
    }
    if bouchons && !boucle {
        if complet {
            if profil[0][0] >= 1e-9 {
                pousser(&mut m, rangs[0].clone());
            }
            if profil[n - 1][0] >= 1e-9 {
                pousser(&mut m, rangs[n - 1].iter().rev().copied().collect());
            }
        } else if profil[0][0] < 1e-9 && profil[n - 1][0] < 1e-9 {
            pousser(&mut m, (0..n).rev().map(|i| rangs[i][0]).collect());
            pousser(&mut m, (0..n).map(|i| rangs[i][colonnes - 1]).collect());
        }
    }
    if m.faces.is_empty() {
        return Err(Erreur::de(
            Code::Parametre,
            "lathe : le profil ne produit aucune face (tous ses points sont sur l'axe)",
        ));
    }
    m.compacter();
    Ok(m)
}

/// Un cylindre ou un cône (rayons bas et haut), centré, d'axe y.
pub fn cylindre(
    bas: f64,
    haut: f64,
    hauteur: f64,
    segments: usize,
    anneaux: usize,
    bouchons: bool,
) -> Res<Maillage> {
    let profil: Vec<[f64; 2]> = (0..=anneaux)
        .map(|i| {
            let t = i as f64 / anneaux as f64;
            [bas + (haut - bas) * t, hauteur * (t - 0.5)]
        })
        .collect();
    tour(&profil, segments, 360.0, false, bouchons)
}

/// Une sphère en méridiens et parallèles : des quads, un éventail de triangles à chaque pôle.
pub fn sphere(rayon: f64, segments: usize, anneaux: usize) -> Res<Maillage> {
    let profil: Vec<[f64; 2]> = (0..=anneaux)
        .map(|i| {
            let phi = std::f64::consts::PI * i as f64 / anneaux as f64;
            [
                if i == 0 || i == anneaux {
                    0.0
                } else {
                    rayon * phi.sin()
                },
                -rayon * phi.cos(),
            ]
        })
        .collect();
    tour(&profil, segments, 360.0, false, false)
}

pub fn tore(rayon: f64, tube: f64, segments: usize, cotes: usize) -> Res<Maillage> {
    let profil: Vec<[f64; 2]> = (0..cotes)
        .map(|i| {
            let t = std::f64::consts::TAU * i as f64 / cotes as f64;
            [rayon + tube * t.cos(), tube * t.sin()]
        })
        .collect();
    tour(&profil, segments, 360.0, true, false)
}

/// Un contour plan (dans le plan des deux axes `u`, `v`) épaissi de `profondeur` le long du
/// troisième axe, centré sur lui : un prisme fermé, deux n-gones et un quad par côté.
pub fn prisme(contour: &[[f64; 2]], profondeur: f64, u: usize, v: usize) -> Maillage {
    let w = 3 - u - v;
    let n = contour.len() as u32;
    let mut m = Maillage::default();
    for cote in [-0.5, 0.5] {
        for p in contour {
            let mut q = [0.0; 3];
            q[u] = p[0];
            q[v] = p[1];
            q[w] = cote * profondeur;
            m.positions.push(q);
        }
    }
    m.faces.push(Face::de((0..n).rev().collect()));
    m.faces.push(Face::de((n..2 * n).collect()));
    for i in 0..n {
        let j = (i + 1) % n;
        m.faces.push(Face::de(vec![i, j, n + j, n + i]));
    }
    vers_dehors(m)
}

/// Les anneaux d'un balayage ou d'une peau, cousus : `anneaux[i][k]` est le k-ième point du
/// i-ième profil. `boucle` recoud le dernier au premier ; sinon `bouchons` ferme les deux bouts.
pub fn coudre(anneaux: &[Vec<V>], boucle: bool, bouchons: bool) -> Maillage {
    let k = anneaux[0].len() as u32;
    let n = anneaux.len() as u32;
    let mut m = Maillage {
        positions: anneaux.iter().flatten().copied().collect(),
        ..Default::default()
    };
    for i in 0..if boucle { n } else { n - 1 } {
        let j = (i + 1) % n;
        for a in 0..k {
            let b = (a + 1) % k;
            m.faces
                .push(Face::de(vec![i * k + a, i * k + b, j * k + b, j * k + a]));
        }
    }
    if !boucle && bouchons {
        m.faces.push(Face::de((0..k).rev().collect()));
        m.faces.push(Face::de(((n - 1) * k..n * k).collect()));
        return vers_dehors(m);
    }
    if boucle {
        return vers_dehors(m);
    }
    m
}

/// Le balayage d'un profil plan `[x, y]` le long d'un chemin : le profil est posé
/// perpendiculairement au chemin à chaque point (repère transporté sans vrille), mis à
/// l'échelle `echelles[i]` et tourné progressivement de `vrille` degrés au total.
pub fn balayage(
    profil: &[[f64; 2]],
    chemin: &[V],
    echelles: &[f64],
    vrille: f64,
    boucle: bool,
    bouchons: bool,
) -> Res<Maillage> {
    let n = chemin.len();
    for i in 0..if boucle { n } else { n - 1 } {
        if geo::distance(chemin[i], chemin[(i + 1) % n]) < 1e-9 {
            return Err(Erreur::de(
                Code::Parametre,
                format!(
                    "sweep : les points n° {i} et n° {} du chemin sont confondus ({}) : retire le doublon",
                    (i + 1) % n,
                    crate::poly::dit(chemin[i])
                ),
            ));
        }
    }
    let direction = |i: usize, j: usize| geo::unite(geo::moins(chemin[j], chemin[i]));
    let tangentes: Vec<V> = (0..n)
        .map(|i| {
            let avant = if i > 0 || boucle {
                Some(direction((i + n - 1) % n, i))
            } else {
                None
            };
            let apres = if i + 1 < n || boucle {
                Some(direction(i, (i + 1) % n))
            } else {
                None
            };
            match (avant, apres) {
                (Some(a), Some(b)) => {
                    let t = geo::unite(geo::plus(a, b));
                    if t == [0.0; 3] { b } else { t }
                }
                (Some(t), None) | (None, Some(t)) => t,
                (None, None) => [0.0, 1.0, 0.0],
            }
        })
        .collect();
    // Le premier repère : x du profil vers l'axe du monde le plus perpendiculaire au départ.
    let t0 = tangentes[0];
    let aide = if t0[1].abs() < 0.9 {
        [0.0, 1.0, 0.0]
    } else {
        [0.0, 0.0, 1.0]
    };
    // y du profil vers le haut du monde quand le chemin est horizontal.
    let mut y = geo::unite(geo::moins(aide, geo::fois(t0, geo::scalaire(aide, t0))));
    let mut anneaux = Vec::with_capacity(n);
    for i in 0..n {
        let t = tangentes[i];
        if i > 0 {
            let axe = geo::vectoriel(tangentes[i - 1], t);
            let sinus = geo::norme(axe);
            if sinus > 1e-12 {
                y = geo::autour(
                    y,
                    geo::fois(axe, 1.0 / sinus),
                    sinus.atan2(geo::scalaire(tangentes[i - 1], t)),
                );
            }
            y = geo::unite(geo::moins(y, geo::fois(t, geo::scalaire(y, t))));
        }
        let x = geo::vectoriel(y, t);
        let angle = (vrille * i as f64 / (n - 1).max(1) as f64).to_radians();
        let (s, c) = angle.sin_cos();
        let e = echelles[i];
        anneaux.push(
            profil
                .iter()
                .map(|p| {
                    let (px, py) = ((p[0] * c - p[1] * s) * e, (p[0] * s + p[1] * c) * e);
                    geo::plus(chemin[i], geo::plus(geo::fois(x, px), geo::fois(y, py)))
                })
                .collect::<Vec<V>>(),
        );
    }
    Ok(coudre(&anneaux, boucle, bouchons))
}

/// Un cercle de `cotes` points, pour un tube.
pub fn cercle(rayon: f64, cotes: usize) -> Vec<[f64; 2]> {
    (0..cotes)
        .map(|i| {
            let t = std::f64::consts::TAU * i as f64 / cotes as f64;
            [rayon * t.cos(), rayon * t.sin()]
        })
        .collect()
}
