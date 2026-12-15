//! Les booléens entre deux volumes fermés : union, différence, intersection.
//!
//! Géométrie constructive par arbres BSP (la méthode de csg.js, écrite ici sans récursion) :
//! chaque opérande devient un arbre de plans ; les polygones de l'un sont découpés par l'arbre
//! de l'autre et l'on garde, selon l'opération, ceux qui sont dehors ou dedans.
//!
//! Un découpage laisse des jonctions en T (un sommet neuf sur l'arête d'un polygone voisin qui
//! n'a pas été coupé). Le résultat est donc recousu : sommets soudés, sommets posés sur une
//! arête insérés dans la face qui la porte, morceaux coplanaires d'une même face refondus. Si,
//! après cela, une arête reste ouverte, l'opération est REFUSÉE (jamais de volume percé rendu).
//!
//! Limites connues : les opérandes doivent être fermés et ne pas se recouper eux-mêmes ; des
//! faces exactement coplanaires entre les deux opérandes (un outil qui affleure une paroi) se
//! règlent selon le sens des normales et peuvent laisser une peau — fais dépasser l'outil. Le
//! coût croît avec le nombre de plans : les plafonds bornent les polygones produits.

use crate::poly::geo::{self, V};
use crate::poly::{Code, DERNIER, Erreur, Face, Maillage, Plafonds, Res, surface};
use std::collections::BTreeMap;

const EPS: f64 = 1e-6;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Union,
    Difference,
    Intersection,
}

#[derive(Clone)]
struct Poly {
    points: Vec<V>,
    n: V,
    w: f64,
    /// Les attributs de la face d'origine.
    matiere: u16,
    marques: u32,
}

impl Poly {
    fn retourner(&mut self) {
        self.points.reverse();
        self.n = geo::fois(self.n, -1.0);
        self.w = -self.w;
    }
}

#[derive(Default)]
struct Noeud {
    plan: Option<(V, f64)>,
    polys: Vec<Poly>,
    devant: Option<usize>,
    derriere: Option<usize>,
}

struct Bsp {
    noeuds: Vec<Noeud>,
    /// Polygones que la construction peut produire au plus.
    plafond: usize,
    produits: usize,
}

/// Partage `poly` par le plan : dans le plan (de même sens ou de sens contraire), devant, derrière.
fn partager(
    plan: (V, f64),
    poly: Poly,
    meme: &mut Vec<Poly>,
    contraire: &mut Vec<Poly>,
    devant: &mut Vec<Poly>,
    derriere: &mut Vec<Poly>,
) {
    let (n, w) = plan;
    let cotes: Vec<i8> = poly
        .points
        .iter()
        .map(|p| {
            let d = geo::scalaire(n, *p) - w;
            if d < -EPS {
                -1
            } else if d > EPS {
                1
            } else {
                0
            }
        })
        .collect();
    let (a_devant, a_derriere) = (cotes.contains(&1), cotes.contains(&-1));
    match (a_devant, a_derriere) {
        (false, false) => {
            if geo::scalaire(n, poly.n) > 0.0 {
                meme.push(poly)
            } else {
                contraire.push(poly)
            }
        }
        (true, false) => devant.push(poly),
        (false, true) => derriere.push(poly),
        (true, true) => {
            let (mut f, mut b) = (Vec::new(), Vec::new());
            let k = poly.points.len();
            for i in 0..k {
                let j = (i + 1) % k;
                let (ci, cj, pi, pj) = (cotes[i], cotes[j], poly.points[i], poly.points[j]);
                if ci != -1 {
                    f.push(pi);
                }
                if ci != 1 {
                    b.push(pi);
                }
                if ci * cj == -1 {
                    let t = (w - geo::scalaire(n, pi)) / geo::scalaire(n, geo::moins(pj, pi));
                    let p = geo::entre(pi, pj, t);
                    f.push(p);
                    b.push(p);
                }
            }
            for (points, vers) in [(f, devant), (b, derriere)] {
                if points.len() >= 3 && geo::norme(geo::newell(&points)) > 1e-16 {
                    vers.push(Poly {
                        points,
                        ..poly.clone()
                    });
                }
            }
        }
    }
}

impl Bsp {
    fn de(polys: Vec<Poly>, plafond: usize) -> Res<Self> {
        let mut arbre = Self {
            noeuds: vec![Noeud::default()],
            plafond,
            produits: 0,
        };
        arbre.construire(0, polys)?;
        Ok(arbre)
    }

    fn construire(&mut self, racine: usize, polys: Vec<Poly>) -> Res<()> {
        let mut pile = vec![(racine, polys)];
        while let Some((rang, polys)) = pile.pop() {
            if polys.is_empty() {
                continue;
            }
            let plan = *self.noeuds[rang]
                .plan
                .get_or_insert((polys[0].n, polys[0].w));
            let (mut meme, mut contraire, mut devant, mut derriere) =
                (Vec::new(), Vec::new(), Vec::new(), Vec::new());
            for p in polys {
                partager(
                    plan,
                    p,
                    &mut meme,
                    &mut contraire,
                    &mut devant,
                    &mut derriere,
                );
            }
            self.produits += meme.len() + contraire.len();
            if self.produits + devant.len() + derriere.len() > self.plafond {
                return Err(Erreur::de(
                    Code::Plafond,
                    format!(
                        "boolean : les opérandes sont trop complexes — le découpage dépasse {} polygones. Allège-les d'abord ({{op: \"decimate\"}}, moins de segments), ou coupe avec un outil plus simple (une boîte)",
                        self.plafond
                    ),
                ));
            }
            self.noeuds[rang].polys.extend(meme);
            self.noeuds[rang].polys.extend(contraire);
            for (liste, devant) in [(devant, true), (derriere, false)] {
                if liste.is_empty() {
                    continue;
                }
                let enfant = match if devant {
                    self.noeuds[rang].devant
                } else {
                    self.noeuds[rang].derriere
                } {
                    Some(e) => e,
                    None => {
                        self.noeuds.push(Noeud::default());
                        let e = self.noeuds.len() - 1;
                        if devant {
                            self.noeuds[rang].devant = Some(e)
                        } else {
                            self.noeuds[rang].derriere = Some(e)
                        }
                        e
                    }
                };
                pile.push((enfant, liste));
            }
        }
        Ok(())
    }

    /// Le complément : le dedans devient le dehors.
    fn inverser(&mut self) {
        for n in &mut self.noeuds {
            n.polys.iter_mut().for_each(Poly::retourner);
            if let Some((normale, w)) = &mut n.plan {
                *normale = geo::fois(*normale, -1.0);
                *w = -*w;
            }
            std::mem::swap(&mut n.devant, &mut n.derriere);
        }
    }

    /// Les polygones (ou leurs morceaux) qui ne sont pas dans le volume de cet arbre.
    fn rogner(&self, polys: Vec<Poly>) -> Vec<Poly> {
        let mut gardes = Vec::new();
        let mut pile = vec![(0usize, polys)];
        while let Some((rang, polys)) = pile.pop() {
            let noeud = &self.noeuds[rang];
            let Some(plan) = noeud.plan else {
                gardes.extend(polys);
                continue;
            };
            let (mut devant, mut derriere) = (Vec::new(), Vec::new());
            for p in polys {
                let (mut meme, mut contraire) = (Vec::new(), Vec::new());
                partager(
                    plan,
                    p,
                    &mut meme,
                    &mut contraire,
                    &mut devant,
                    &mut derriere,
                );
                devant.extend(meme);
                derriere.extend(contraire);
            }
            match noeud.devant {
                Some(e) if !devant.is_empty() => pile.push((e, devant)),
                Some(_) => {}
                None => gardes.extend(devant),
            }
            if let Some(e) = noeud.derriere.filter(|_| !derriere.is_empty()) {
                pile.push((e, derriere));
            }
        }
        gardes
    }

    /// Retire de cet arbre tout ce qui est dans le volume de `autre`.
    fn rogner_par(&mut self, autre: &Bsp) {
        for n in &mut self.noeuds {
            n.polys = autre.rogner(std::mem::take(&mut n.polys));
        }
    }

    fn tous(self) -> Vec<Poly> {
        self.noeuds.into_iter().flat_map(|n| n.polys).collect()
    }
}

/// Les polygones convexes et plans d'un maillage : la face telle quelle si elle l'est, sinon
/// ses triangles.
fn polygones(m: &Maillage, marque: u32) -> Vec<Poly> {
    let mut polys = Vec::with_capacity(m.faces.len());
    for f in &m.faces {
        let points = m.points(f);
        let n = geo::unite(geo::newell(&points));
        let w = geo::scalaire(n, geo::centre(&points));
        let k = points.len();
        let plan = points
            .iter()
            .all(|p| (geo::scalaire(n, *p) - w).abs() < 1e-7);
        let convexe = (0..k).all(|i| {
            geo::scalaire(
                geo::vectoriel(
                    geo::moins(points[(i + 1) % k], points[i]),
                    geo::moins(points[(i + 2) % k], points[(i + 1) % k]),
                ),
                n,
            ) > -1e-12
        });
        let morceaux: Vec<Vec<V>> = if k == 3 || (plan && convexe) {
            vec![points]
        } else {
            geo::oreilles(&points)
                .into_iter()
                .map(|t| t.map(|i| points[i]).to_vec())
                .collect()
        };
        for points in morceaux {
            let aire = geo::newell(&points);
            if geo::norme(aire) < 1e-16 {
                continue;
            }
            let n = geo::unite(aire);
            polys.push(Poly {
                w: geo::scalaire(n, points[0]),
                n,
                points,
                matiere: f.matiere,
                marques: (f.marques & !DERNIER) | marque,
            });
        }
    }
    polys
}

fn ferme(m: &Maillage, qui: &str) -> Res<()> {
    let bords = m.ouvertures()?;
    if bords > 0 {
        return Err(Erreur::de(
            Code::NonFerme,
            format!(
                "boolean : {qui} n'est pas un volume fermé ({bords} arêtes de bord sur {} faces) — un booléen a besoin d'un dedans et d'un dehors. Ferme-le d'abord : {{op: \"fill\"}} bouche les trous, {{op: \"solidify\"}} donne une épaisseur à une nappe, {{op: \"weld\"}} recoud des bords qui se touchent",
                m.faces.len()
            ),
        ));
    }
    Ok(())
}

/// Insère dans chaque arête ouverte les sommets qui sont posés dessus (les jonctions en T).
/// Rend le nombre d'arêtes encore ouvertes.
fn recoudre(m: &mut Maillage) -> usize {
    let mut ouvertes = usize::MAX;
    for _ in 0..12 {
        let topo = m.topo_tolerante();
        let bords: Vec<(usize, u32, u32)> = m
            .faces
            .iter()
            .enumerate()
            .flat_map(|(i, f)| f.aretes().map(move |(a, b)| (i, a, b)).collect::<Vec<_>>())
            .filter(|(_, a, b)| topo.bord(*a, *b))
            .collect();
        if bords.is_empty() || bords.len() >= ouvertes {
            return bords.len();
        }
        ouvertes = bords.len();
        let mut candidats: Vec<u32> = bords.iter().flat_map(|(_, a, b)| [*a, *b]).collect();
        candidats.sort_unstable();
        candidats.dedup();
        // Triés le long de x : chaque arête ne regarde que les sommets de sa tranche.
        candidats.sort_by(|a, b| {
            m.positions[*a as usize][0]
                .total_cmp(&m.positions[*b as usize][0])
                .then(a.cmp(b))
        });
        let xs: Vec<f64> = candidats
            .iter()
            .map(|c| m.positions[*c as usize][0])
            .collect();
        let mut insertions: BTreeMap<(usize, u32), Vec<(f64, u32)>> = BTreeMap::new();
        for &(f, a, b) in &bords {
            let (pa, pb) = (m.positions[a as usize], m.positions[b as usize]);
            let ab = geo::moins(pb, pa);
            let l2 = geo::scalaire(ab, ab);
            let (min, max) = (pa[0].min(pb[0]) - 1e-5, pa[0].max(pb[0]) + 1e-5);
            let debut = xs.partition_point(|x| *x < min);
            for (k, &c) in candidats.iter().enumerate().skip(debut) {
                if xs[k] > max {
                    break;
                }
                if c == a || c == b {
                    continue;
                }
                let pc = m.positions[c as usize];
                let t = geo::scalaire(geo::moins(pc, pa), ab) / l2;
                if t > 1e-9 && t < 1.0 - 1e-9 && geo::distance(pc, geo::entre(pa, pb, t)) < 2e-5 {
                    insertions.entry((f, a)).or_default().push((t, c));
                }
            }
        }
        if insertions.is_empty() {
            return ouvertes;
        }
        for ((f, a), mut liste) in insertions {
            liste.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)));
            let face = &mut m.faces[f];
            if liste.iter().any(|(_, c)| face.sommets.contains(c)) {
                continue;
            }
            if let Some(i) = face.sommets.iter().position(|s| *s == a) {
                face.sommets
                    .splice(i + 1..i + 1, liste.into_iter().map(|(_, c)| c));
                face.uv = None;
            }
        }
    }
    let topo = m.topo_tolerante();
    m.bords(&topo).len()
}

/// `a` et `b` combinés. Les faces venues de `b` portent la marque `DERNIER`.
pub fn combiner(a: &Maillage, b: &Maillage, mode: Mode, plafonds: Plafonds) -> Res<Maillage> {
    ferme(a, "le maillage")?;
    ferme(b, "l'outil (tool)")?;
    let plafond = plafonds.max_faces.saturating_mul(2).max(1000);
    let orienter = |m: &Maillage, marque: u32| {
        let mut polys = polygones(m, marque);
        if m.volume() < 0.0 {
            polys.iter_mut().for_each(Poly::retourner);
        }
        polys
    };
    let mut ta = Bsp::de(orienter(a, 0), plafond)?;
    let mut tb = Bsp::de(orienter(b, DERNIER), plafond)?;
    let mut polys = match mode {
        Mode::Union => {
            ta.rogner_par(&tb);
            tb.rogner_par(&ta);
            tb.inverser();
            tb.rogner_par(&ta);
            tb.inverser();
            let mut p = ta.tous();
            p.extend(tb.tous());
            p
        }
        Mode::Difference => {
            ta.inverser();
            ta.rogner_par(&tb);
            tb.rogner_par(&ta);
            tb.inverser();
            tb.rogner_par(&ta);
            tb.inverser();
            let mut p = ta.tous();
            p.extend(tb.tous());
            p.iter_mut().for_each(Poly::retourner);
            p
        }
        Mode::Intersection => {
            ta.inverser();
            tb.rogner_par(&ta);
            tb.inverser();
            ta.rogner_par(&tb);
            tb.rogner_par(&ta);
            let mut p = ta.tous();
            p.extend(tb.tous());
            p.iter_mut().for_each(Poly::retourner);
            p
        }
    };
    polys.retain(|p| p.points.len() >= 3);
    if polys.is_empty() {
        return Err(Erreur::de(
            Code::Vide,
            match mode {
                Mode::Difference => {
                    "boolean : la différence ne laisse rien — l'outil englobe tout le maillage. Réduis l'outil ou déplace-le"
                }
                Mode::Intersection => {
                    "boolean : l'intersection est vide — les deux volumes ne se recouvrent pas. Rapproche l'outil"
                }
                Mode::Union => "boolean : l'union est vide",
            },
        ));
    }
    let mut m = Maillage::default();
    for p in polys {
        let base = m.positions.len() as u32;
        let k = p.points.len() as u32;
        m.positions.extend(p.points);
        m.faces.push(Face {
            sommets: (base..base + k).collect(),
            uv: None,
            matiere: p.matiere,
            marques: p.marques,
        });
    }
    surface::souder(&mut m, 1e-5, None);
    let ouvertes = recoudre(&mut m);
    // Les éclats que la couture a aplatis (une face repliée sur une arête) s'en vont.
    let degenerees: Vec<bool> = (0..m.faces.len())
        .map(|f| geo::norme(m.normale_aire(f)) < 1e-14)
        .collect();
    if degenerees.contains(&true) {
        crate::poly::construction::retirer(&mut m, &degenerees);
    }
    let ouvertes = if degenerees.contains(&true) {
        recoudre(&mut m)
    } else {
        ouvertes
    };
    if ouvertes > 0 || m.topo().is_err() {
        return Err(Erreur::de(
            Code::Booleen,
            format!(
                "boolean : le résultat n'est pas étanche ({ouvertes} arêtes ouvertes) — le plus souvent des faces de l'outil affleurent exactement celles du maillage, ou l'un des deux se recoupe lui-même. Fais DÉPASSER l'outil de quelques centimètres de chaque côté de la paroi qu'il traverse, décale-le d'un millimètre, ou unis d'abord les parties qui se chevauchent ({{op: \"boolean\", mode: \"union\"}})"
            ),
        ));
    }
    surface::dissoudre(&mut m, None, Some((0.05f64).to_radians().cos()), true)?;
    if m.ouvertures()? > 0 {
        return Err(Erreur::de(
            Code::Booleen,
            "boolean : la refonte des morceaux coplanaires a ouvert le résultat (cas dégénéré) : décale l'outil d'un millimètre",
        ));
    }
    m.dans(plafonds)?;
    Ok(m)
}
