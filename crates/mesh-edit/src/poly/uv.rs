//! Les coordonnées de texture : projections (boîte, plan, cylindre, sphère) et dépliage par
//! îlots. Les uv sont par coin de face : une couture ne demande aucun sommet de plus ici.
//!
//! L'échelle de texel est homogène : `echelle` unités d'uv par mètre, la même partout ; avec
//! `ajuster`, le tout est ramené dans le carré [0, 1] par UN facteur (la densité reste égale
//! d'un îlot à l'autre).

use crate::poly::geo::{self, V};
use crate::poly::{Code, Erreur, Maillage, Res, Uv};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Projection {
    /// Chaque face projetée le long de l'axe dominant de sa normale.
    Boite,
    /// Tout projeté le long d'un axe.
    Plan(usize),
    Cylindre(usize),
    Sphere(usize),
    /// Îlots de faces dont la normale s'écarte de moins de `degres` de celle de la première,
    /// chacun projeté à plat, puis rangés côte à côte.
    Deplier(f64),
}

/// Les uv des coins de chaque face d'un îlot.
type Coins = Vec<(usize, Vec<Uv>)>;

pub struct Bilan {
    pub ilots: usize,
    /// Unités d'uv par mètre, après ajustement.
    pub densite: f64,
    pub etendue: [f64; 2],
}

/// Pose des uv sur les faces retenues.
/// `coutures` : des arêtes supplémentaires que les îlots du dépliage ne franchissent pas (en plus
/// des arêtes vives).
pub fn projeter(
    m: &mut Maillage,
    sel: &[bool],
    projection: Projection,
    echelle: f64,
    ajuster: bool,
    marge: f64,
    coutures: &std::collections::BTreeSet<crate::poly::Arete>,
) -> Res<Bilan> {
    let faces: Vec<usize> = (0..m.faces.len()).filter(|f| sel[*f]).collect();
    let (min, max) = geo::boite(faces.iter().flat_map(|f| m.points(&m.faces[*f])));
    let centre = geo::entre(min, max, 0.5);
    let mut uvs: Vec<Vec<Uv>> = Vec::with_capacity(faces.len());
    let mut ilots = 1;
    let autres = |a: usize| ((a + 1) % 3, (a + 2) % 3);
    match projection {
        Projection::Plan(a) => {
            let (u, v) = autres(a);
            uvs.extend(faces.iter().map(|f| {
                m.points(&m.faces[*f])
                    .iter()
                    .map(|p| [p[u], p[v]])
                    .collect()
            }));
        }
        Projection::Boite => {
            ilots = 6;
            for f in &faces {
                let n = m.normale(*f);
                let a = (0..3)
                    .max_by(|x, y| n[*x].abs().total_cmp(&n[*y].abs()))
                    .unwrap_or(1);
                let (u, v) = autres(a);
                // Du côté négatif, u s'inverse : la texture ne se lit pas en miroir.
                let sens = if n[a] < 0.0 { -1.0 } else { 1.0 };
                uvs.push(
                    m.points(&m.faces[*f])
                        .iter()
                        .map(|p| [sens * p[u], p[v]])
                        .collect(),
                );
            }
        }
        Projection::Cylindre(a) | Projection::Sphere(a) => {
            let (u, v) = autres(a);
            let rayon = faces
                .iter()
                .flat_map(|f| m.points(&m.faces[*f]))
                .map(|p| {
                    if matches!(projection, Projection::Sphere(_)) {
                        geo::distance(p, centre)
                    } else {
                        (p[u] - centre[u]).hypot(p[v] - centre[v])
                    }
                })
                .fold(0.0, f64::max)
                .max(1e-9);
            for f in &faces {
                let points = m.points(&m.faces[*f]);
                let mut angles: Vec<Option<f64>> = points
                    .iter()
                    .map(|p| {
                        let (x, y) = (p[u] - centre[u], p[v] - centre[v]);
                        (x.hypot(y) > 1e-9).then(|| y.atan2(x))
                    })
                    .collect();
                // La couture : une face à cheval sur ±π est ramenée d'un seul côté.
                let connus: Vec<f64> = angles.iter().flatten().copied().collect();
                let etale = connus.iter().copied().fold(f64::MIN, f64::max)
                    - connus.iter().copied().fold(f64::MAX, f64::min)
                    > std::f64::consts::PI;
                if etale {
                    angles
                        .iter_mut()
                        .flatten()
                        .filter(|t| **t < 0.0)
                        .for_each(|t| *t += std::f64::consts::TAU);
                }
                let connus: Vec<f64> = angles.iter().flatten().copied().collect();
                let moyen = if connus.is_empty() {
                    0.0
                } else {
                    connus.iter().sum::<f64>() / connus.len() as f64
                };
                uvs.push(
                    points
                        .iter()
                        .zip(&angles)
                        .map(|(p, t)| {
                            let t = t.unwrap_or(moyen);
                            let hauteur = if matches!(projection, Projection::Sphere(_)) {
                                let d = geo::moins(*p, centre);
                                let r = geo::norme(d).max(1e-12);
                                (d[a] / r).clamp(-1.0, 1.0).asin() * rayon
                            } else {
                                p[a] - min[a]
                            };
                            [(t + std::f64::consts::PI) * rayon, hauteur]
                        })
                        .collect(),
                );
            }
        }
        Projection::Deplier(degres) => {
            let topo = m.topo()?;
            let seuil = degres.to_radians().cos() - 1e-9;
            let mut ilot_de = vec![usize::MAX; m.faces.len()];
            let mut groupes: Vec<(V, Vec<usize>)> = Vec::new();
            for &depart in &faces {
                if ilot_de[depart] != usize::MAX {
                    continue;
                }
                let n0 = m.normale(depart);
                let rang = groupes.len();
                ilot_de[depart] = rang;
                let (mut groupe, mut file) =
                    (vec![depart], std::collections::VecDeque::from([depart]));
                while let Some(f) = file.pop_front() {
                    for (a, b) in m.faces[f].aretes() {
                        if m.vives.contains_key(&crate::poly::arete(a, b))
                            || coutures.contains(&crate::poly::arete(a, b))
                        {
                            continue;
                        }
                        if let Some(g) = topo.face(b, a).filter(|g| {
                            sel[*g]
                                && ilot_de[*g] == usize::MAX
                                && geo::scalaire(m.normale(*g), n0) >= seuil
                        }) {
                            ilot_de[g] = rang;
                            groupe.push(g);
                            file.push_back(g);
                        }
                    }
                }
                groupes.push((n0, groupe));
            }
            ilots = groupes.len();
            // Chaque îlot à plat, ramené à l'origine ; puis des étagères, les plus hauts d'abord.
            let mut plats: Vec<(Coins, [f64; 2])> = Vec::new();
            for (n, groupe) in &groupes {
                let (u, v) = geo::base(*n);
                let mut coins: Coins = groupe
                    .iter()
                    .map(|f| {
                        (
                            *f,
                            m.points(&m.faces[*f])
                                .iter()
                                .map(|p| [geo::scalaire(*p, u), geo::scalaire(*p, v)])
                                .collect(),
                        )
                    })
                    .collect();
                let (mut bas, mut haut) = ([f64::MAX; 2], [f64::MIN; 2]);
                for uv in coins.iter().flat_map(|(_, l)| l) {
                    for k in 0..2 {
                        bas[k] = bas[k].min(uv[k]);
                        haut[k] = haut[k].max(uv[k]);
                    }
                }
                coins
                    .iter_mut()
                    .flat_map(|(_, l)| l)
                    .for_each(|uv| *uv = [uv[0] - bas[0], uv[1] - bas[1]]);
                plats.push((coins, [haut[0] - bas[0], haut[1] - bas[1]]));
            }
            let mut ordre: Vec<usize> = (0..plats.len()).collect();
            ordre.sort_by(|a, b| plats[*b].1[1].total_cmp(&plats[*a].1[1]).then(a.cmp(b)));
            let aire: f64 = plats
                .iter()
                .map(|p| (p.1[0] + marge) * (p.1[1] + marge))
                .sum();
            let largeur =
                (aire.sqrt() * 1.15).max(plats.iter().map(|p| p.1[0]).fold(0.0, f64::max));
            let (mut x, mut y, mut rangee) = (0.0, 0.0, 0.0f64);
            let mut par_face: Vec<Option<Vec<Uv>>> = vec![None; m.faces.len()];
            for i in ordre {
                let taille = plats[i].1;
                if x > 0.0 && x + taille[0] > largeur + 1e-12 {
                    x = 0.0;
                    y += rangee + marge;
                    rangee = 0.0;
                }
                for (f, coins) in &plats[i].0 {
                    par_face[*f] = Some(coins.iter().map(|uv| [uv[0] + x, uv[1] + y]).collect());
                }
                x += taille[0] + marge;
                rangee = rangee.max(taille[1]);
            }
            uvs.extend(
                faces
                    .iter()
                    .map(|f| par_face[*f].take().unwrap_or_default()),
            );
        }
    }
    // L'origine au coin bas, puis l'échelle — la même pour tout.
    let (mut bas, mut haut) = ([f64::MAX; 2], [f64::MIN; 2]);
    for uv in uvs.iter().flatten() {
        for k in 0..2 {
            bas[k] = bas[k].min(uv[k]);
            haut[k] = haut[k].max(uv[k]);
        }
    }
    let etendue = [haut[0] - bas[0], haut[1] - bas[1]];
    let densite = if ajuster {
        1.0 / etendue[0].max(etendue[1]).max(1e-12)
    } else {
        echelle
    };
    if !ajuster && (etendue[0] * densite > 64.0 || etendue[1] * densite > 64.0) {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "uv : à scale {echelle}, les uv s'étendraient sur {} × {} (64 au plus) — baisse scale ou passe fit: true",
                crate::poly::net(etendue[0] * densite),
                crate::poly::net(etendue[1] * densite)
            ),
        ));
    }
    for (f, coins) in faces.iter().zip(uvs) {
        m.faces[*f].uv = Some(
            coins
                .into_iter()
                .map(|uv| [(uv[0] - bas[0]) * densite, (uv[1] - bas[1]) * densite])
                .collect(),
        );
    }
    Ok(Bilan {
        ilots,
        densite,
        etendue: [etendue[0] * densite, etendue[1] * densite],
    })
}
