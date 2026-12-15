//! Le biseau d'arêtes et de sommets.
//!
//! Chaque arête retenue devient une bande de `segments` quads (un arc de cercle si
//! `segments > 1`) ; chaque sommet touché, un n-gone. Autour d'un sommet, chaque coin de face
//! est remplacé : entre deux arêtes biseautées par un sommet « d'onglet » rentré dans la face ;
//! à côté d'une seule arête biseautée par un sommet « glissé » le long de l'autre arête du
//! coin. Le biseau de sommets est le même geste où tous les coins glissent.
//!
//! Seuls les sommets intérieurs (éventail de faces fermé) se biseautent : une arête qui touche
//! un bord ouvert est laissée, et comptée.

use crate::poly::geo::{self, V};
use crate::poly::{Arete, Code, DERNIER, Erreur, Face, Maillage, Res, Topo, arete};
use std::collections::{BTreeMap, BTreeSet};

/// Un coin de face autour d'un sommet : la face, le sommet d'avant, le sommet d'après.
type Coin = (usize, u32, u32);

/// Les coins autour de `v`, en tournant dans le sens trigonométrique vu de dehors ; `None` si
/// l'éventail est ouvert (bord) ou double (sommet non variété).
fn eventail(m: &Maillage, topo: &Topo, faces_de: &[Vec<u32>], v: u32) -> Option<Vec<Coin>> {
    let attendu = faces_de[v as usize].len();
    let depart = *faces_de[v as usize].first()? as usize;
    let mut coins = Vec::with_capacity(attendu);
    let mut f = depart;
    loop {
        let s = &m.faces[f].sommets;
        let i = s.iter().position(|x| *x == v)?;
        let (u, w) = (s[(i + s.len() - 1) % s.len()], s[(i + 1) % s.len()]);
        coins.push((f, u, w));
        if coins.len() > attendu {
            return None;
        }
        f = topo.face(v, u)?;
        if f == depart {
            break;
        }
    }
    (coins.len() == attendu).then_some(coins)
}

pub struct Bilan {
    pub aretes: usize,
    pub sommets: usize,
    /// Arêtes ou sommets laissés parce qu'ils touchent un bord ouvert.
    pub laisses: usize,
}

/// Biseaute les arêtes `aretes` et les sommets `sommets` (ceux qui ne touchent aucune arête
/// biseautée), de `largeur` mètres, en `segments` bandes.
pub fn biseauter(
    m: &mut Maillage,
    aretes: &BTreeSet<Arete>,
    sommets: &[bool],
    largeur: f64,
    segments: usize,
) -> Res<Bilan> {
    let topo = m.topo()?;
    let mut faces_de: Vec<Vec<u32>> = vec![Vec::new(); m.positions.len()];
    for (i, f) in m.faces.iter().enumerate() {
        f.sommets
            .iter()
            .for_each(|s| faces_de[*s as usize].push(i as u32));
    }
    let mut eventails: BTreeMap<u32, Vec<Coin>> = BTreeMap::new();
    let mut eligible = |v: u32, m: &Maillage| -> bool {
        if let std::collections::btree_map::Entry::Vacant(e) = eventails.entry(v) {
            match eventail(m, &topo, &faces_de, v) {
                Some(coins) => {
                    e.insert(coins);
                }
                None => return false,
            }
        }
        true
    };
    let mut laisses = 0;
    let mut choisies: BTreeSet<Arete> = BTreeSet::new();
    for e in aretes {
        if eligible(e.0, m) && eligible(e.1, m) {
            choisies.insert(*e);
        } else {
            laisses += 1;
        }
    }
    let touches_par_arete: BTreeSet<u32> = choisies.iter().flat_map(|e| [e.0, e.1]).collect();
    let mut pointes: BTreeSet<u32> = BTreeSet::new();
    for v in (0..m.positions.len() as u32)
        .filter(|v| sommets.get(*v as usize) == Some(&true) && !touches_par_arete.contains(v))
    {
        if !faces_de[v as usize].is_empty() && eligible(v, m) {
            pointes.insert(v);
        } else if !faces_de[v as usize].is_empty() {
            laisses += 1;
        }
    }
    if choisies.is_empty() && pointes.is_empty() {
        return Err(Erreur::de(
            Code::Selection,
            format!(
                "bevel : rien à biseauter — les {laisses} éléments retenus touchent un bord ouvert (un biseau demande des faces tout autour). Bouche le bord ({{op: \"fill\"}}) ou épaissis la surface ({{op: \"solidify\"}}) d'abord"
            ),
        ));
    }
    eventails.retain(|v, _| touches_par_arete.contains(v) || pointes.contains(v));
    let p = |s: u32| m.positions[s as usize];
    let choisie = |a: u32, b: u32| choisies.contains(&arete(a, b));

    // Les glissements demandés : (sommet, voisin) → distances le long de l'arête.
    let mut demandes: BTreeMap<(u32, u32), Vec<f64>> = BTreeMap::new();
    for (&v, coins) in &eventails {
        for &(_, u, w) in coins {
            if pointes.contains(&v) {
                demandes.entry((v, u)).or_default().push(largeur);
                demandes.entry((v, w)).or_default().push(largeur);
                continue;
            }
            let (avant, apres) = (choisie(u, v), choisie(v, w));
            if avant != apres {
                // Le coin glisse le long de son arête non biseautée, assez pour s'écarter de
                // `largeur` de l'arête biseautée.
                let (le_long, de) = if avant { (w, u) } else { (u, w) };
                let (d1, d2) = (
                    geo::unite(geo::moins(p(le_long), p(v))),
                    geo::unite(geo::moins(p(de), p(v))),
                );
                let sinus = geo::norme(geo::vectoriel(d1, d2)).max(0.05);
                demandes
                    .entry((v, le_long))
                    .or_default()
                    .push(largeur / sinus);
            }
        }
    }
    // La largeur doit tenir sur chaque arête : la moitié si les deux bouts glissent.
    let mut limite: Option<(f64, V)> = None;
    let mut glisses: BTreeMap<(u32, u32), u32> = BTreeMap::new();
    let mut neuves: Vec<V> = Vec::new();
    let base = m.positions.len() as u32;
    for (&(v, x), distances) in &demandes {
        let d = distances.iter().sum::<f64>() / distances.len() as f64;
        let longueur = geo::distance(p(v), p(x));
        let permis = longueur
            * if demandes.contains_key(&(x, v)) {
                0.49
            } else {
                0.98
            };
        if d > permis && limite.is_none_or(|(k, _)| permis / d < k) {
            limite = Some((permis / d, geo::entre(p(v), p(x), 0.5)));
        }
        glisses.insert((v, x), base + neuves.len() as u32);
        neuves.push(geo::plus(
            p(v),
            geo::fois(geo::unite(geo::moins(p(x), p(v))), d),
        ));
    }
    if let Some((k, ou)) = limite {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "bevel : width {largeur} est trop large pour l'arête autour de {} — au plus {} ici. Réduis width, ou biseaute moins d'arêtes voisines",
                crate::poly::dit(ou),
                crate::poly::net(largeur * k * 0.999)
            ),
        ));
    }
    // Les onglets : un par coin pris entre deux arêtes biseautées.
    let mut onglets: BTreeMap<(u32, usize), u32> = BTreeMap::new();
    for (&v, coins) in &eventails {
        for &(f, u, w) in coins {
            if choisie(u, v) && choisie(v, w) {
                let n = m.normale(f);
                let (d1, d2) = (
                    geo::unite(geo::vectoriel(n, geo::moins(p(v), p(u)))),
                    geo::unite(geo::vectoriel(n, geo::moins(p(w), p(v)))),
                );
                let onglet = geo::fois(
                    geo::plus(d1, d2),
                    largeur / (1.0 + geo::scalaire(d1, d2)).max(0.2),
                );
                onglets.insert((v, f), base + neuves.len() as u32);
                neuves.push(geo::plus(p(v), onglet));
            }
        }
    }
    // Ce qui remplace le coin (v dans f), dans l'ordre de la face.
    let remplace = |v: u32, f: usize, u: u32, w: u32| -> Vec<u32> {
        if !eventails.contains_key(&v) {
            return vec![v];
        }
        let (avant, apres) = (choisie(u, v), choisie(v, w));
        match (avant, apres) {
            (true, true) => vec![onglets[&(v, f)]],
            (true, false) => vec![glisses[&(v, w)]],
            (false, true) => vec![glisses[&(v, u)]],
            (false, false) => {
                let (gu, gw) = (glisses.get(&(v, u)), glisses.get(&(v, w)));
                let mut l: Vec<u32> = gu.into_iter().copied().collect();
                if gu.is_none() || gw.is_none() {
                    l.push(v);
                }
                l.extend(gw);
                l
            }
        }
    };
    // Les arcs : pour chaque arête biseautée et chaque bout, la chaîne de ses points du côté
    // gauche (la face qui porte v → x) au côté droit. Deux arêtes en ligne partagent leur arc.
    let positions_de = |s: u32, neuves: &[V]| {
        if s >= base {
            neuves[(s - base) as usize]
        } else {
            p(s)
        }
    };
    let mut arcs: BTreeMap<(u32, u32), Vec<u32>> = BTreeMap::new();
    let mut chaines: BTreeMap<(Arete, u32), Vec<u32>> = BTreeMap::new();
    for e in &choisies {
        for (v, x) in [(e.0, e.1), (e.1, e.0)] {
            let coins = &eventails[&v];
            let gauche = coins
                .iter()
                .find(|c| c.2 == x)
                .map(|c| remplace(v, c.0, c.1, c.2)[0]);
            let droite = coins
                .iter()
                .find(|c| c.1 == x)
                .map(|c| *remplace(v, c.0, c.1, c.2).last().unwrap_or(&v));
            let (Some(g), Some(d)) = (gauche, droite) else {
                continue;
            };
            let cle = (g.min(d), g.max(d));
            #[allow(clippy::map_entry)]
            if !arcs.contains_key(&cle) {
                let (a, b) = (positions_de(cle.0, &neuves), positions_de(cle.1, &neuves));
                let (da, db) = (
                    geo::unite(geo::moins(a, p(v))),
                    geo::unite(geo::moins(b, p(v))),
                );
                let poids = ((1.0 - geo::scalaire(da, db).clamp(-1.0, 1.0)) / 2.0).sqrt();
                let mut points = Vec::new();
                for k in 1..segments {
                    let t = k as f64 / segments as f64;
                    let (ka, kc, kb) = ((1.0 - t) * (1.0 - t), 2.0 * t * (1.0 - t) * poids, t * t);
                    let q = geo::fois(
                        geo::plus(
                            geo::plus(geo::fois(a, ka), geo::fois(p(v), kc)),
                            geo::fois(b, kb),
                        ),
                        1.0 / (ka + kc + kb),
                    );
                    points.push(base + neuves.len() as u32);
                    neuves.push(q);
                }
                arcs.insert(cle, points);
            }
            let milieu = &arcs[&cle];
            let mut chaine = vec![g];
            if g == cle.0 {
                chaine.extend(milieu);
            } else {
                chaine.extend(milieu.iter().rev());
            }
            chaine.push(d);
            chaines.insert((*e, v), chaine);
        }
    }
    // Les faces existantes, coin par coin.
    let mut faces: Vec<Face> =
        Vec::with_capacity(m.faces.len() + choisies.len() * segments + eventails.len());
    for (f, face) in m.faces.iter().enumerate() {
        let n = face.sommets.len();
        let coins: Vec<Vec<u32>> = (0..n)
            .map(|i| {
                remplace(
                    face.sommets[i],
                    f,
                    face.sommets[(i + n - 1) % n],
                    face.sommets[(i + 1) % n],
                )
            })
            .collect();
        // Chaque arête de la face doit garder son sens : sinon le biseau est plus large que la face.
        for i in 0..n {
            let (a, b) = (face.sommets[i], face.sommets[(i + 1) % n]);
            let (a2, b2) = (*coins[i].last().unwrap_or(&a), coins[(i + 1) % n][0]);
            let ancienne = geo::moins(p(b), p(a));
            let longueur = geo::norme(ancienne);
            let reste = geo::scalaire(
                geo::moins(positions_de(b2, &neuves), positions_de(a2, &neuves)),
                ancienne,
            ) / longueur.max(1e-12);
            if reste < longueur * 0.02 {
                let permis = largeur * longueur / (longueur - reste).max(1e-12) * 0.98;
                return Err(Erreur::de(
                    Code::Parametre,
                    format!(
                        "bevel : width {largeur} est trop large pour l'arête autour de {} (longueur {}) — au plus {} ici. Réduis width",
                        crate::poly::dit(geo::entre(p(a), p(b), 0.5)),
                        crate::poly::net(longueur),
                        crate::poly::net(permis)
                    ),
                ));
            }
        }
        let sommets: Vec<u32> = coins.into_iter().flatten().collect();
        let intacte = sommets == face.sommets;
        faces.push(Face {
            sommets,
            uv: if intacte { face.uv.clone() } else { None },
            ..face.clone()
        });
    }
    // Les bandes.
    for e in &choisies {
        let (v, x) = *e;
        let (Some(cv), Some(cx), Some(f)) = (
            chaines.get(&(*e, v)),
            chaines.get(&(*e, x)),
            topo.face(v, x),
        ) else {
            continue;
        };
        let s = segments;
        for k in 0..s {
            faces.push(Face {
                marques: m.faces[f].marques | DERNIER,
                ..m.faces[f].comme(vec![cx[s - k], cv[k], cv[k + 1], cx[s - k - 1]])
            });
        }
    }
    // Les n-gones des sommets : ce qui remplace chaque coin, en tournant, arcs compris.
    for (&v, coins) in &eventails {
        let mut tour: Vec<u32> = Vec::new();
        let pousser = |tour: &mut Vec<u32>, s: u32| {
            if tour.last() != Some(&s) {
                tour.push(s);
            }
        };
        for &(f, u, w) in coins {
            // Dans le sens du tour : le côté de w d'abord, puis le côté de u.
            for s in remplace(v, f, u, w).into_iter().rev() {
                pousser(&mut tour, s);
            }
            // Après ce coin vient l'arête v–u : si elle est biseautée, son arc (de droite à gauche).
            if let Some(chaine) = chaines.get(&(arete(v, u), v)) {
                for s in chaine.iter().rev() {
                    pousser(&mut tour, *s);
                }
            }
        }
        while tour.len() > 1 && tour.first() == tour.last() {
            tour.pop();
        }
        let distincts: BTreeSet<u32> = tour.iter().copied().collect();
        if tour.len() >= 3 && distincts.len() == tour.len() {
            let modele = &m.faces[coins[0].0];
            faces.push(Face {
                marques: modele.marques | DERNIER,
                ..modele.comme(tour)
            });
        }
    }
    m.positions.extend(neuves);
    m.faces = faces;
    for e in &choisies {
        m.vives.remove(e);
    }
    m.compacter();
    if let Some(i) = (0..m.faces.len()).find(|f| geo::norme(m.normale_aire(*f)) < 1e-14) {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "bevel : width {largeur} écrase une face (autour de {}) : réduis width",
                crate::poly::dit(m.centre(i))
            ),
        ));
    }
    Ok(Bilan {
        aretes: choisies.len(),
        sommets: pointes.len(),
        laisses,
    })
}
