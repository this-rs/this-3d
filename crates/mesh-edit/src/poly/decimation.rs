//! La décimation : simplifier un maillage par effondrement d'arêtes, l'erreur de chaque
//! effondrement mesurée par quadriques (Garland et Heckbert). Sert aux niveaux de détail.
//!
//! Le maillage est d'abord triangulé. Un effondrement est refusé s'il casserait la variété
//! (condition du lien), s'il retournerait une face ou s'il pincerait un bord ; les bords
//! ouverts sont tenus par des plans de contrainte.

use crate::poly::geo::{self, V};
use crate::poly::{Code, Erreur, Face, Maillage, Res, surface};
use std::cmp::Ordering;
use std::collections::{BTreeSet, BinaryHeap};

type Quadrique = [f64; 10];

fn du_plan(n: V, d: f64, poids: f64) -> Quadrique {
    let [a, b, c] = n;
    [
        a * a,
        a * b,
        a * c,
        a * d,
        b * b,
        b * c,
        b * d,
        c * c,
        c * d,
        d * d,
    ]
    .map(|x| x * poids)
}

fn somme(a: &Quadrique, b: &Quadrique) -> Quadrique {
    std::array::from_fn(|i| a[i] + b[i])
}

fn erreur(q: &Quadrique, p: V) -> f64 {
    let [x, y, z] = p;
    q[0] * x * x
        + 2.0 * q[1] * x * y
        + 2.0 * q[2] * x * z
        + 2.0 * q[3] * x
        + q[4] * y * y
        + 2.0 * q[5] * y * z
        + 2.0 * q[6] * y
        + q[7] * z * z
        + 2.0 * q[8] * z
        + q[9]
}

/// Le point qui minimise la quadrique, s'il est bien défini.
fn optimum(q: &Quadrique) -> Option<V> {
    let m = [[q[0], q[1], q[2]], [q[1], q[4], q[5]], [q[2], q[5], q[7]]];
    let b = [-q[3], -q[6], -q[8]];
    let det = |m: [[f64; 3]; 3]| {
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    };
    let d = det(m);
    let echelle = (q[0] + q[4] + q[7]).abs().max(1e-300);
    if d.abs() < 1e-9 * echelle * echelle * echelle {
        return None;
    }
    Some(std::array::from_fn(|k| {
        let mut mk = m;
        for (ligne, valeur) in mk.iter_mut().zip(b) {
            ligne[k] = valeur;
        }
        det(mk) / d
    }))
}

#[derive(PartialEq)]
struct Candidat {
    cout: f64,
    a: u32,
    b: u32,
    versions: (u32, u32),
    ou: V,
}

impl Eq for Candidat {}

impl Ord for Candidat {
    fn cmp(&self, autre: &Self) -> Ordering {
        // Le tas rend le plus grand : on inverse pour sortir le moins coûteux, puis le plus petit rang.
        autre
            .cout
            .total_cmp(&self.cout)
            .then(autre.a.cmp(&self.a))
            .then(autre.b.cmp(&self.b))
    }
}

impl PartialOrd for Candidat {
    fn partial_cmp(&self, autre: &Self) -> Option<Ordering> {
        Some(self.cmp(autre))
    }
}

fn voisins(de: &[Vec<u32>], tris: &[[u32; 3]], s: u32) -> BTreeSet<u32> {
    de[s as usize]
        .iter()
        .flat_map(|t| tris[*t as usize])
        .filter(|x| *x != s)
        .collect()
}

/// Simplifie jusqu'à `cible` triangles au plus (ou tant qu'un effondrement reste permis).
/// Rend le nombre de triangles avant et après.
pub fn decimer(m: &mut Maillage, cible: usize) -> Res<(usize, usize)> {
    decimer_protege(m, cible, None)
}

/// Comme [`decimer`], mais avec `Some(degres)` les arêtes vives (marquées, ou dont le pli dépasse
/// `degres`) sont protégées comme des bords : elles ne reculent pas, et les marques survivent.
pub fn decimer_protege(
    m: &mut Maillage,
    cible: usize,
    protege: Option<f64>,
) -> Res<(usize, usize)> {
    surface::trianguler(m, &vec![true; m.faces.len()]);
    m.topo()?;
    let avant = m.faces.len();
    let mut positions = m.positions.clone();
    let mut tris: Vec<[u32; 3]> = m
        .faces
        .iter()
        .map(|f| [f.sommets[0], f.sommets[1], f.sommets[2]])
        .collect();
    let mut vivant = vec![true; tris.len()];
    let mut de: Vec<Vec<u32>> = vec![Vec::new(); positions.len()];
    for (i, t) in tris.iter().enumerate() {
        t.iter().for_each(|s| de[*s as usize].push(i as u32));
    }
    let normale = |p: &[V], t: &[u32; 3]| {
        geo::vectoriel(
            geo::moins(p[t[1] as usize], p[t[0] as usize]),
            geo::moins(p[t[2] as usize], p[t[0] as usize]),
        )
    };
    let mut q: Vec<Quadrique> = vec![[0.0; 10]; positions.len()];
    let topo = m.topo_tolerante();
    let seuil = protege.map(|d| d.to_radians().cos() - 1e-9);
    let vive = |a: u32, b: u32| -> bool {
        let Some(seuil) = seuil else { return false };
        if m.vives.contains_key(&crate::poly::arete(a, b)) {
            return true;
        }
        match (topo.face(a, b), topo.face(b, a)) {
            (Some(f), Some(g)) => geo::scalaire(m.normale(f), m.normale(g)) < seuil,
            _ => false,
        }
    };
    let mut bord = vec![false; positions.len()];
    for t in &tris {
        let n = normale(&positions, t);
        let aire = geo::norme(n);
        let u = geo::unite(n);
        let plan = du_plan(u, -geo::scalaire(u, positions[t[0] as usize]), aire);
        for s in t {
            q[*s as usize] = somme(&q[*s as usize], &plan);
        }
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            if topo.bord(a, b) || vive(a, b) {
                // Un plan perpendiculaire à la face, par l'arête de bord : le bord ne recule pas.
                let (pa, pb) = (positions[a as usize], positions[b as usize]);
                let mur = geo::unite(geo::vectoriel(geo::moins(pb, pa), u));
                let contrainte = du_plan(
                    mur,
                    -geo::scalaire(mur, pa),
                    100.0 * geo::scalaire(geo::moins(pb, pa), geo::moins(pb, pa)),
                );
                for s in [a, b] {
                    q[s as usize] = somme(&q[s as usize], &contrainte);
                    bord[s as usize] = true;
                }
            }
        }
    }
    let candidat =
        |a: u32, b: u32, positions: &[V], q: &[Quadrique], versions: &[u32]| -> Candidat {
            let (a, b) = (a.min(b), a.max(b));
            let total = somme(&q[a as usize], &q[b as usize]);
            let (pa, pb) = (positions[a as usize], positions[b as usize]);
            let mut choix = vec![geo::entre(pa, pb, 0.5), pa, pb];
            // L'optimum n'est retenu que près de l'arête : loin, c'est une quadrique mal posée.
            if let Some(o) = optimum(&total).filter(|o| {
                geo::distance(*o, geo::entre(pa, pb, 0.5)) <= 2.0 * geo::distance(pa, pb)
            }) {
                choix.insert(0, o);
            }
            let (mut cout, mut ou) = (f64::MAX, pa);
            for c in choix {
                let e = erreur(&total, c);
                if e < cout {
                    (cout, ou) = (e, c);
                }
            }
            Candidat {
                cout,
                a,
                b,
                versions: (versions[a as usize], versions[b as usize]),
                ou,
            }
        };
    let mut versions = vec![0u32; positions.len()];
    let mut tas = BinaryHeap::new();
    for e in m.aretes() {
        tas.push(candidat(e.0, e.1, &positions, &q, &versions));
    }
    let mut restants = avant;
    while restants > cible {
        let Some(c) = tas.pop() else { break };
        let (a, b) = (c.a, c.b);
        if versions[a as usize] != c.versions.0
            || versions[b as usize] != c.versions.1
            || de[a as usize].is_empty()
            || de[b as usize].is_empty()
        {
            continue;
        }
        let (va, vb) = (voisins(&de, &tris, a), voisins(&de, &tris, b));
        let partages: Vec<u32> = de[a as usize]
            .iter()
            .copied()
            .filter(|t| tris[*t as usize].contains(&b))
            .collect();
        // La condition du lien : les seuls voisins communs sont les sommets opposés à l'arête.
        if partages.is_empty()
            || partages.len() > 2
            || va.intersection(&vb).count() != partages.len()
        {
            continue;
        }
        // Deux sommets de bord reliés par une arête intérieure : l'effondrer pincerait la surface.
        if bord[a as usize] && bord[b as usize] && partages.len() == 2 {
            continue;
        }
        // Un sommet de bord ne quitte pas le bord.
        let ou = if bord[a as usize] && !bord[b as usize] {
            positions[a as usize]
        } else if bord[b as usize] && !bord[a as usize] {
            positions[b as usize]
        } else {
            c.ou
        };
        let mut retourne = false;
        for s in [a, b] {
            for t in &de[s as usize] {
                let tri = tris[*t as usize];
                if tri.contains(&a) && tri.contains(&b) {
                    continue;
                }
                let ancienne = normale(&positions, &tri);
                let deplace = |x: u32| {
                    if x == a || x == b {
                        ou
                    } else {
                        positions[x as usize]
                    }
                };
                let nouvelle = geo::vectoriel(
                    geo::moins(deplace(tri[1]), deplace(tri[0])),
                    geo::moins(deplace(tri[2]), deplace(tri[0])),
                );
                if geo::scalaire(geo::unite(ancienne), geo::unite(nouvelle)) < 0.2
                    || geo::norme(nouvelle) < 1e-14
                {
                    retourne = true;
                }
            }
        }
        if retourne {
            continue;
        }
        // L'effondrement : b rejoint a.
        for t in &partages {
            vivant[*t as usize] = false;
            for s in tris[*t as usize] {
                de[s as usize].retain(|x| x != t);
            }
            restants -= 1;
        }
        let de_b = std::mem::take(&mut de[b as usize]);
        for t in de_b {
            tris[t as usize]
                .iter_mut()
                .filter(|s| **s == b)
                .for_each(|s| *s = a);
            de[a as usize].push(t);
        }
        positions[a as usize] = ou;
        q[a as usize] = somme(&q[a as usize], &q[b as usize]);
        bord[a as usize] |= bord[b as usize];
        versions[a as usize] += 1;
        versions[b as usize] += 1;
        for v in voisins(&de, &tris, a) {
            tas.push(candidat(a, v, &positions, &q, &versions));
        }
    }
    let mut faces: Vec<Face> = Vec::with_capacity(restants);
    for (i, t) in tris.iter().enumerate() {
        if vivant[i] {
            faces.push(m.faces[i].comme(t.to_vec()));
        }
    }
    if faces.len() < 2 {
        return Err(Erreur::de(
            Code::Vide,
            "decimate : il ne resterait rien — vise plus de triangles",
        ));
    }
    m.positions = positions;
    m.faces = faces;
    if protege.is_none() {
        m.vives.clear();
    }
    m.compacter();
    Ok((avant, m.faces.len()))
}
