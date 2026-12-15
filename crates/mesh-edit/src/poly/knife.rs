//! Couteau libre : un tracé de points dans l'espace et une direction de coupe définissent un
//! ruban (chaque segment balayé le long de `direction`). Chaque face que le ruban traverse de
//! part en part est coupée en deux le long de la corde ; les arêtes voisines reçoivent le même
//! sommet pour qu'aucune fissure ne s'ouvre. Les uv sont interpolés ; les faces que le ruban ne
//! traverse que partiellement (ou en plusieurs cordes, polygones concaves) sont laissées.

use crate::poly::geo::{self, V};
use crate::poly::{Arete, Code, DERNIER, Erreur, Face, Maillage, Res, Uv, VIVE_INFINIE, arete};
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
enum Feature {
    Vertex(usize),
    Edge(usize),
}

/// Coupe le long du tracé. `only` limite aux faces retenues. `crease` marque la corde comme
/// arête vive. Rend le nombre de faces coupées.
pub fn knife(
    m: &mut Maillage,
    path: &[V],
    direction: V,
    only: Option<&[bool]>,
    crease: bool,
) -> Res<usize> {
    let mut total = 0;
    for w in path.windows(2) {
        let seg = geo::moins(w[1], w[0]);
        let len2 = geo::scalaire(seg, seg);
        let normal = geo::unite(geo::vectoriel(seg, direction));
        if len2 < 1e-18 {
            return Err(Erreur::de(
                Code::Parametre,
                format!(
                    "knife : deux points consécutifs du tracé sont confondus ({})",
                    crate::poly::dit(w[0])
                ),
            ));
        }
        if normal == [0.0; 3] {
            return Err(Erreur::de(
                Code::Parametre,
                "knife : direction est parallèle à un segment du tracé — le ruban n'a pas de surface; choisis une direction qui le croise",
            ));
        }
        total += cut_segment(m, w[0], seg, len2, normal, only, crease)?;
    }
    if total == 0 {
        return Err(Erreur::de(
            Code::Selection,
            format!(
                "knife : le tracé ne traverse de part en part aucune face ({}). Fais déborder le tracé du maillage, ou vérifie direction",
                Vue_portrait(m)
            ),
        ));
    }
    Ok(total)
}

#[allow(non_snake_case)]
fn Vue_portrait(m: &Maillage) -> String {
    let (min, max) = m.boite();
    format!(
        "boîte de {} à {}",
        crate::poly::dit(min),
        crate::poly::dit(max)
    )
}

fn cut_segment(
    m: &mut Maillage,
    origin: V,
    seg: V,
    len2: f64,
    normal: V,
    only: Option<&[bool]>,
    crease: bool,
) -> Res<usize> {
    let scale = m
        .positions
        .iter()
        .flatten()
        .fold(1.0f64, |a, x| a.max(x.abs()));
    let eps = 1e-9 * scale;
    let side: Vec<f64> = m
        .positions
        .iter()
        .map(|p| geo::scalaire(geo::moins(*p, origin), normal))
        .collect();
    let sign = |d: f64| {
        if d > eps {
            1
        } else if d < -eps {
            -1
        } else {
            0
        }
    };
    let along = |p: V| geo::scalaire(geo::moins(p, origin), seg) / len2;
    // La corde de chaque face coupée : (face, début, fin).
    let mut cuts: Vec<(usize, Feature, Feature)> = Vec::new();
    let mut split: BTreeMap<Arete, u32> = BTreeMap::new();
    let mut next = m.positions.len() as u32;
    let mut new_points: Vec<V> = Vec::new();
    let mut edge_vertex = |a: u32,
                           b: u32,
                           split: &mut BTreeMap<Arete, u32>,
                           new_points: &mut Vec<V>,
                           side: &[f64],
                           pos: &[V]|
     -> u32 {
        let key = arete(a, b);
        *split.entry(key).or_insert_with(|| {
            let (da, db) = (side[key.0 as usize], side[key.1 as usize]);
            let t = da / (da - db);
            new_points.push(geo::entre(pos[key.0 as usize], pos[key.1 as usize], t));
            next += 1;
            next - 1
        })
    };
    let positions = m.positions.clone();
    for (f, face) in m.faces.iter().enumerate() {
        if only.is_some_and(|o| !o[f]) {
            continue;
        }
        let n = face.sommets.len();
        let signs: Vec<i32> = face
            .sommets
            .iter()
            .map(|v| sign(side[*v as usize]))
            .collect();
        if !(signs.contains(&1) && signs.contains(&-1)) {
            continue;
        }
        let mut features: Vec<(Feature, V)> = Vec::new();
        for i in 0..n {
            let j = (i + 1) % n;
            if signs[i] == 0 {
                features.push((Feature::Vertex(i), positions[face.sommets[i] as usize]));
            } else if signs[i] * signs[j] < 0 {
                let (a, b) = (face.sommets[i], face.sommets[j]);
                let key = arete(a, b);
                let (da, db) = (side[key.0 as usize], side[key.1 as usize]);
                features.push((
                    Feature::Edge(i),
                    geo::entre(
                        positions[key.0 as usize],
                        positions[key.1 as usize],
                        da / (da - db),
                    ),
                ));
            }
        }
        if features.len() != 2 {
            continue;
        }
        let ((fa, pa), (fb, pb)) = (features[0], features[1]);
        if let (Feature::Vertex(i), Feature::Vertex(j)) = (fa, fb)
            && ((i + 1) % n == j || (j + 1) % n == i)
        {
            continue;
        }
        if !(-1e-9..=1.0 + 1e-9).contains(&along(pa)) || !(-1e-9..=1.0 + 1e-9).contains(&along(pb))
        {
            continue;
        }
        cuts.push((f, fa, fb));
        for feat in [fa, fb] {
            if let Feature::Edge(i) = feat {
                edge_vertex(
                    face.sommets[i],
                    face.sommets[(i + 1) % n],
                    &mut split,
                    &mut new_points,
                    &side,
                    &positions,
                );
            }
        }
    }
    if cuts.is_empty() {
        return Ok(0);
    }
    m.positions.extend(new_points);
    let cut_of: BTreeMap<usize, (Feature, Feature)> =
        cuts.iter().map(|c| (c.0, (c.1, c.2))).collect();
    let mut faces: Vec<Face> = Vec::with_capacity(m.faces.len() + cuts.len());
    let mut chords: Vec<Arete> = Vec::new();
    for (f, face) in m.faces.iter().enumerate() {
        let n = face.sommets.len();
        // L'anneau de la face, les arêtes coupées garnies de leur nouveau sommet.
        let mut ring: Vec<(u32, Option<Uv>)> = Vec::new();
        let mut index_of_edge: BTreeMap<usize, usize> = BTreeMap::new();
        for i in 0..n {
            let (a, b) = (face.sommets[i], face.sommets[(i + 1) % n]);
            ring.push((a, face.uv.as_ref().map(|uv| uv[i])));
            if let Some(&mid) = split.get(&arete(a, b)) {
                let t = geo::distance(m.positions[a as usize], m.positions[mid as usize])
                    / geo::distance(m.positions[a as usize], m.positions[b as usize]).max(1e-300);
                let uv = face.uv.as_ref().map(|uv| {
                    let (u, v) = (uv[i], uv[(i + 1) % n]);
                    [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t]
                });
                index_of_edge.insert(i, ring.len());
                ring.push((mid, uv));
            }
        }
        let Some((fa, fb)) = cut_of.get(&f).copied() else {
            let mut kept = face.clone();
            if ring.len() != n {
                kept.sommets = ring.iter().map(|r| r.0).collect();
                kept.uv = face
                    .uv
                    .as_ref()
                    .map(|_| ring.iter().map(|r| r.1.unwrap_or([0.0; 2])).collect());
            }
            faces.push(kept);
            continue;
        };
        let locate = |feat: Feature| -> usize {
            match feat {
                Feature::Edge(i) => index_of_edge[&i],
                Feature::Vertex(i) => ring
                    .iter()
                    .position(|r| r.0 == face.sommets[i])
                    .unwrap_or(0),
            }
        };
        let (ia, ib) = (locate(fa), locate(fb));
        let (lo, hi) = (ia.min(ib), ia.max(ib));
        let first: Vec<_> = ring[lo..=hi].to_vec();
        let second: Vec<_> = ring[hi..]
            .iter()
            .chain(ring[..=lo].iter())
            .copied()
            .collect();
        chords.push(arete(ring[lo].0, ring[hi].0));
        for part in [first, second] {
            let mut g = face.comme(part.iter().map(|r| r.0).collect());
            g.uv = part
                .iter()
                .all(|r| r.1.is_some())
                .then(|| part.iter().map(|r| r.1.unwrap_or([0.0; 2])).collect());
            g.marques |= DERNIER;
            faces.push(g);
        }
    }
    m.faces = faces;
    // Les arêtes vives coupées donnent deux moitiés vives.
    let sharp: Vec<(Arete, u8)> = m
        .vives
        .iter()
        .filter(|(e, _)| split.contains_key(*e))
        .map(|(e, n)| (*e, *n))
        .collect();
    for (e, n) in sharp {
        m.vives.remove(&e);
        let mid = split[&e];
        m.vives.insert(arete(e.0, mid), n);
        m.vives.insert(arete(e.1, mid), n);
    }
    if crease {
        chords.into_iter().for_each(|c| {
            m.vives.insert(c, VIVE_INFINIE);
        });
    }
    Ok(cuts.len())
}
