//! La construction : extruder, incruster, couper, ponter, boucher, épaissir, refléter, répéter.

use crate::poly::geo::{self, V};
use crate::poly::{Arete, Code, DERNIER, Erreur, Face, Maillage, Res, arete};
use std::collections::{BTreeMap, BTreeSet};

/// Les groupes de faces connexes (par arête) d'une sélection, dans l'ordre des faces.
pub fn ilots(m: &Maillage, sel: &[bool]) -> Vec<Vec<usize>> {
    let topo = m.topo_tolerante();
    let mut vu = vec![false; m.faces.len()];
    let mut groupes = Vec::new();
    for depart in 0..m.faces.len() {
        if !sel[depart] || vu[depart] {
            continue;
        }
        vu[depart] = true;
        let (mut groupe, mut pile) = (vec![depart], vec![depart]);
        while let Some(f) = pile.pop() {
            for (a, b) in m.faces[f].aretes() {
                if let Some(g) = topo.face(b, a).filter(|g| sel[*g] && !vu[*g]) {
                    vu[g] = true;
                    groupe.push(g);
                    pile.push(g);
                }
            }
        }
        groupe.sort_unstable();
        groupes.push(groupe);
    }
    groupes
}

pub struct Extrusion {
    /// Le long des normales (mètres) ; ignoré si `decalage` est donné.
    pub distance: f64,
    pub decalage: Option<V>,
    /// Échelle des faces extrudées autour du centre de leur groupe.
    pub echelle: f64,
    /// Retrait du pourtour vers l'intérieur, dans le plan des faces (l'incrustation).
    pub retrait: f64,
    /// Chaque face pour elle-même, au lieu de chaque région connexe.
    pub individuel: bool,
}

/// Extrude (ou incruste) les faces retenues. Les faces déplacées portent `DERNIER` ; les
/// flancs héritent des attributs de la face qu'ils bordent. Rend le nombre de flancs créés.
pub fn extruder(m: &mut Maillage, sel: &[bool], e: &Extrusion) -> Res<usize> {
    let groupes: Vec<Vec<usize>> = if e.individuel {
        (0..m.faces.len())
            .filter(|f| sel[*f])
            .map(|f| vec![f])
            .collect()
    } else {
        ilots(m, sel)
    };
    let topo = m.topo()?;
    let mut flancs = 0;
    let mut nouvelles = Vec::new();
    for groupe in &groupes {
        let dedans: BTreeSet<usize> = groupe.iter().copied().collect();
        let mut normales: BTreeMap<u32, V> = BTreeMap::new();
        let mut vers_dedans: BTreeMap<u32, Vec<V>> = BTreeMap::new();
        let mut pourtour = Vec::new();
        let mut moyenne = [0.0; 3];
        for &f in groupe {
            let n = m.normale_aire(f);
            moyenne = geo::plus(moyenne, n);
            let unitaire = geo::unite(n);
            for (a, b) in m.faces[f].aretes() {
                let s = normales.entry(a).or_insert([0.0; 3]);
                *s = geo::plus(*s, n);
                if topo.face(b, a).is_none_or(|g| !dedans.contains(&g)) {
                    pourtour.push((a, b, f));
                    let d = geo::unite(geo::vectoriel(
                        unitaire,
                        geo::moins(m.positions[b as usize], m.positions[a as usize]),
                    ));
                    vers_dedans.entry(a).or_default().push(d);
                    vers_dedans.entry(b).or_default().push(d);
                }
            }
        }
        let moyenne = geo::unite(moyenne);
        let centre = geo::centre(
            &normales
                .keys()
                .map(|s| m.positions[*s as usize])
                .collect::<Vec<_>>(),
        );
        let avance = |n: V| e.decalage.unwrap_or(geo::fois(n, e.distance));
        let centre_apres = geo::plus(centre, avance(moyenne));
        // Un double par sommet du groupe, déplacé.
        let mut doubles: BTreeMap<u32, u32> = BTreeMap::new();
        for (&s, &n) in &normales {
            let mut p = geo::plus(m.positions[s as usize], avance(geo::unite(n)));
            if let Some(d) = vers_dedans.get(&s).filter(|_| e.retrait != 0.0) {
                let onglet = if d.len() == 2 {
                    geo::fois(
                        geo::plus(d[0], d[1]),
                        1.0 / (1.0 + geo::scalaire(d[0], d[1])).max(0.2),
                    )
                } else {
                    geo::unite(d.iter().fold([0.0; 3], |a, b| geo::plus(a, *b)))
                };
                p = geo::plus(p, geo::fois(onglet, e.retrait));
            }
            p = geo::plus(
                centre_apres,
                geo::fois(geo::moins(p, centre_apres), e.echelle),
            );
            doubles.insert(s, m.positions.len() as u32);
            m.positions.push(p);
        }
        for &(a, b, f) in &pourtour {
            nouvelles.push(m.faces[f].comme(vec![a, b, doubles[&b], doubles[&a]]));
            flancs += 1;
        }
        for &f in groupe {
            let face = &mut m.faces[f];
            // Les arêtes vives intérieures suivent les faces déplacées.
            face.sommets.iter_mut().for_each(|s| *s = doubles[s]);
            face.marques |= DERNIER;
            face.uv = None;
        }
        let vives: Vec<(Arete, u8)> = m
            .vives
            .iter()
            .filter(|((a, b), _)| doubles.contains_key(a) && doubles.contains_key(b))
            .map(|(e, n)| (*e, *n))
            .collect();
        for ((a, b), n) in vives {
            m.vives.insert(arete(doubles[&a], doubles[&b]), n);
        }
    }
    m.faces.extend(nouvelles);
    m.compacter();
    if let Some(i) = (0..m.faces.len()).find(|f| geo::norme(m.normale_aire(*f)) < 1e-14) {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "l'extrusion écrase une face (n° {i}, autour de {}) : distance, offset ou thickness nuls, ou scale = 0. Donne un déplacement non nul, ou une épaisseur plus petite que la face",
                crate::poly::dit(m.centre(i))
            ),
        ));
    }
    Ok(flancs)
}

/// Retire les faces retenues.
pub fn retirer(m: &mut Maillage, sel: &[bool]) {
    let mut rang = 0;
    m.faces.retain(|_| {
        rang += 1;
        !sel[rang - 1]
    });
    m.compacter();
}

/// Les boucles que forment des arêtes de bord orientées, dans l'ordre de leur première arête.
pub fn boucles(bords: &[(u32, u32)]) -> Vec<Vec<u32>> {
    let mut suivant: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    for (a, b) in bords {
        suivant.entry(*a).or_default().push(*b);
    }
    let mut boucles = Vec::new();
    for (depart, _) in bords {
        let mut boucle = vec![*depart];
        let mut ici = *depart;
        while let Some(prochain) = suivant.get_mut(&ici).and_then(Vec::pop) {
            if prochain == *depart {
                boucles.push(std::mem::take(&mut boucle));
                break;
            }
            boucle.push(prochain);
            ici = prochain;
        }
    }
    boucles
}

/// Les boucles de bord du maillage dont toutes les arêtes sont retenues (toutes si `None`).
fn boucles_de_bord(m: &Maillage, aretes: Option<&BTreeSet<Arete>>) -> Res<Vec<Vec<u32>>> {
    let topo = m.topo()?;
    let bords: Vec<(u32, u32)> = m
        .bords(&topo)
        .into_iter()
        .filter(|(a, b)| aretes.is_none_or(|e| e.contains(&arete(*a, *b))))
        .collect();
    Ok(boucles(&bords))
}

/// Bouche les trous : une face par boucle de bord (`eventail` : des triangles autour d'un
/// sommet central, sinon un n-gone). Rend le nombre de trous bouchés.
pub fn boucher(m: &mut Maillage, aretes: Option<&BTreeSet<Arete>>, eventail: bool) -> Res<usize> {
    let trous = boucles_de_bord(m, aretes)?;
    if trous.is_empty() {
        return Err(Erreur::de(
            Code::Selection,
            "fill : aucune boucle de bord à boucher — le maillage est déjà fermé, ou la sélection ne couvre aucun bord entier (select: {boundary: true} les prend tous)",
        ));
    }
    for trou in &trous {
        let inverse: Vec<u32> = trou.iter().rev().copied().collect();
        if eventail && inverse.len() > 3 {
            let centre = m.positions.len() as u32;
            m.positions.push(geo::centre(
                &inverse
                    .iter()
                    .map(|s| m.positions[*s as usize])
                    .collect::<Vec<_>>(),
            ));
            for i in 0..inverse.len() {
                m.faces.push(Face {
                    marques: DERNIER,
                    ..Face::de(vec![inverse[i], inverse[(i + 1) % inverse.len()], centre])
                });
            }
        } else {
            m.faces.push(Face {
                marques: DERNIER,
                ..Face::de(inverse)
            });
        }
    }
    Ok(trous.len())
}

/// Coud deux boucles de bord l'une à l'autre : des quads si elles ont le même nombre de
/// sommets, sinon des triangles posés au plus court. Rend le nombre de faces créées.
pub fn ponter(m: &mut Maillage, aretes: Option<&BTreeSet<Arete>>) -> Res<usize> {
    let trous = boucles_de_bord(m, aretes)?;
    if trous.len() != 2 {
        return Err(Erreur::de(
            Code::Selection,
            format!(
                "bridge : il faut exactement deux boucles de bord, la sélection en couvre {} ({} sommets). Retire d'abord des faces ({{op: \"delete\"}}) pour ouvrir deux bords, ou restreins select à deux boucles (any: [{{loop: point}}, {{loop: point}}])",
                trous.len(),
                trous
                    .iter()
                    .map(|t| t.len().to_string())
                    .collect::<Vec<_>>()
                    .join(" + ")
            ),
        ));
    }
    let a = &trous[0];
    // L'autre boucle se parcourt à rebours : deux bords qui se font face tournent en sens contraires.
    let b: Vec<u32> = trous[1].iter().rev().copied().collect();
    let p = |s: u32| m.positions[s as usize];
    let (na, nb) = (a.len(), b.len());
    // Le décalage qui rapproche le plus les deux boucles.
    let cout = |decalage: usize| {
        (0..na)
            .map(|i| geo::distance(p(a[i]), p(b[(i * nb / na + decalage) % nb])))
            .sum::<f64>()
    };
    let decalage = (0..nb)
        .min_by(|x, y| cout(*x).total_cmp(&cout(*y)))
        .unwrap_or(0);
    let b: Vec<u32> = (0..nb).map(|j| b[(j + decalage) % nb]).collect();
    let mut faces = Vec::new();
    if na == nb {
        for i in 0..na {
            let j = (i + 1) % na;
            faces.push(vec![a[j], a[i], b[i], b[j]]);
        }
    } else {
        // Deux curseurs : on avance sur la boucle dont la diagonale est la plus courte.
        let (mut i, mut j) = (0, 0);
        while i < na || j < nb {
            let avance_a = j >= nb
                || (i < na
                    && geo::distance(p(a[(i + 1) % na]), p(b[j % nb]))
                        <= geo::distance(p(a[i % na]), p(b[(j + 1) % nb])));
            if avance_a {
                faces.push(vec![a[(i + 1) % na], a[i % na], b[j % nb]]);
                i += 1;
            } else {
                faces.push(vec![a[i % na], b[j % nb], b[(j + 1) % nb]]);
                j += 1;
            }
        }
    }
    let n = faces.len();
    m.faces.extend(faces.into_iter().map(|s| Face {
        marques: DERNIER,
        ..Face::de(s)
    }));
    Ok(n)
}

/// Épaissit une surface : une copie décalée de `epaisseur` (vers l'intérieur, ou vers
/// l'extérieur si `dehors`), retournée, et un flanc sur chaque bord. L'épaisseur est tenue
/// perpendiculairement aux faces, même aux angles.
pub fn epaissir(m: &mut Maillage, epaisseur: f64, dehors: bool) -> Res<()> {
    let topo = m.topo()?;
    let bords = m.bords(&topo);
    let n = m.positions.len() as u32;
    // Par sommet, les directions distinctes de ses faces : le décalage tient l'épaisseur
    // perpendiculairement à chacune (exact pour deux ou trois plans, quelle que soit leur aire).
    let mut directions: Vec<Vec<V>> = vec![Vec::new(); n as usize];
    for f in 0..m.faces.len() {
        let nf = m.normale(f);
        for s in &m.faces[f].sommets {
            let d = &mut directions[*s as usize];
            if !d.iter().any(|x| geo::scalaire(*x, nf) > 0.9999) {
                d.push(nf);
            }
        }
    }
    let signe = if dehors { 1.0 } else { -1.0 };
    for s in 0..n as usize {
        let normale = geo::unite(directions[s].iter().fold([0.0; 3], |a, b| geo::plus(a, *b)));
        let k = (directions[s]
            .iter()
            .map(|d| geo::scalaire(normale, *d))
            .sum::<f64>()
            / directions[s].len().max(1) as f64)
            .max(0.25);
        m.positions.push(geo::plus(
            m.positions[s],
            geo::fois(normale, signe * epaisseur / k),
        ));
    }
    let copies: Vec<Face> = m
        .faces
        .iter()
        .map(|f| f.comme(f.sommets.iter().rev().map(|s| s + n).collect()))
        .collect();
    if dehors {
        // La copie est la face extérieure : c'est l'original qui se retourne.
        let originaux: Vec<Face> = m
            .faces
            .iter()
            .map(|f| f.comme(f.sommets.iter().rev().copied().collect()))
            .collect();
        let exterieur: Vec<Face> = m
            .faces
            .iter()
            .map(|f| Face {
                marques: f.marques | DERNIER,
                ..f.comme(f.sommets.iter().map(|s| s + n).collect())
            })
            .collect();
        m.faces = originaux;
        m.faces.extend(exterieur);
        for (a, b) in bords {
            m.faces.push(Face::de(vec![a, b, b + n, a + n]));
        }
    } else {
        m.faces.extend(copies.into_iter().map(|f| Face {
            marques: f.marques | DERNIER,
            ..f
        }));
        for (a, b) in bords {
            m.faces.push(Face::de(vec![b, a, a + n, b + n]));
        }
    }
    m.sans_uv();
    Ok(())
}

#[derive(Clone, Copy, PartialEq)]
pub enum Garder {
    Tout,
    Devant,
    Derriere,
}

/// Coupe le maillage par un plan : chaque face traversée est partagée en deux le long du plan.
/// `garder` jette un côté ; `boucher` ferme alors la section par un n-gone. Rend le nombre de
/// faces traversées.
pub fn couper(m: &mut Maillage, point: V, normale: V, garder: Garder, bouche: bool) -> Res<usize> {
    let normale = geo::unite(normale);
    let cote: Vec<i8> = m
        .positions
        .iter()
        .map(|p| {
            let d = geo::scalaire(geo::moins(*p, point), normale);
            if d.abs() <= 1e-7 {
                0
            } else if d > 0.0 {
                1
            } else {
                -1
            }
        })
        .collect();
    let mut cote = cote;
    // Les faces que le plan traverse plus de deux fois (non convexes) sont d'abord triangulées.
    let changements = |sommets: &[u32], cote: &[i8]| {
        let signes: Vec<i8> = sommets
            .iter()
            .map(|s| cote[*s as usize])
            .filter(|c| *c != 0)
            .collect();
        (0..signes.len())
            .filter(|i| signes[*i] != signes[(*i + 1) % signes.len()])
            .count()
    };
    let mut faces = Vec::with_capacity(m.faces.len());
    for f in std::mem::take(&mut m.faces) {
        if changements(&f.sommets, &cote) > 2 {
            let points: Vec<V> = f.sommets.iter().map(|s| m.positions[*s as usize]).collect();
            faces.extend(
                geo::oreilles(&points)
                    .into_iter()
                    .map(|t| f.comme(t.map(|i| f.sommets[i]).to_vec())),
            );
        } else {
            faces.push(f);
        }
    }
    // Un sommet neuf sur chaque arête traversée, partagé par les deux faces de l'arête.
    let mut neufs: BTreeMap<Arete, u32> = BTreeMap::new();
    let mut traversees = 0;
    let mut resultat = Vec::with_capacity(faces.len());
    for f in faces {
        let mut sommets = Vec::with_capacity(f.sommets.len() + 2);
        for (a, b) in f.aretes() {
            sommets.push(a);
            if cote[a as usize] * cote[b as usize] < 0 {
                let rang = *neufs.entry(arete(a, b)).or_insert_with(|| {
                    let (pa, pb) = (m.positions[a as usize], m.positions[b as usize]);
                    let (da, db) = (
                        geo::scalaire(geo::moins(pa, point), normale),
                        geo::scalaire(geo::moins(pb, point), normale),
                    );
                    m.positions.push(geo::entre(pa, pb, da / (da - db)));
                    cote.push(0);
                    m.positions.len() as u32 - 1
                });
                sommets.push(rang);
            }
        }
        let n = sommets.len();
        let a_cote = |c: i8| sommets.iter().any(|s| cote[*s as usize] == c);
        if !(a_cote(1) && a_cote(-1)) {
            resultat.push(Face {
                sommets,
                uv: if n == f.sommets.len() {
                    f.uv.clone()
                } else {
                    None
                },
                ..f
            });
            continue;
        }
        traversees += 1;
        // Les deux sommets du plan où le signe change : le dernier de chaque suite sur le plan.
        let mut pivots = Vec::new();
        let mut dernier_signe = (0..n)
            .rev()
            .map(|i| cote[sommets[i] as usize])
            .find(|c| *c != 0)
            .unwrap_or(0);
        for i in 0..n {
            let c = cote[sommets[i] as usize];
            if c != 0 {
                if c != dernier_signe {
                    pivots.push((i + n - 1) % n);
                }
                dernier_signe = c;
            }
        }
        if pivots.len() != 2 {
            resultat.push(Face {
                sommets,
                uv: None,
                ..f
            });
            continue;
        }
        let (p, q) = (pivots[0], pivots[1]);
        let morceau = |de: usize, a: usize| -> Vec<u32> {
            let mut l = vec![sommets[de]];
            let mut i = de;
            while i != a {
                i = (i + 1) % n;
                l.push(sommets[i]);
            }
            l
        };
        for l in [morceau(p, q), morceau(q, p)] {
            if l.len() >= 3 {
                resultat.push(Face {
                    marques: f.marques | DERNIER,
                    ..f.comme(l)
                });
            }
        }
    }
    m.faces = resultat;
    if garder != Garder::Tout {
        let jete = if garder == Garder::Devant { -1 } else { 1 };
        m.faces
            .retain(|f| !f.sommets.iter().any(|s| cote[*s as usize] == jete));
        if m.faces.is_empty() {
            return Err(Erreur::de(
                Code::Vide,
                "cut : tout le maillage est du côté jeté du plan — inverse keep (front/back) ou déplace le plan dans la boîte du maillage",
            ));
        }
        if bouche {
            let topo = m.topo()?;
            let bords: Vec<(u32, u32)> = m
                .bords(&topo)
                .into_iter()
                .filter(|(a, b)| cote[*a as usize] == 0 && cote[*b as usize] == 0)
                .collect();
            m.oublier_le_dernier();
            for trou in boucles(&bords) {
                if trou.len() >= 3 {
                    m.faces.push(Face {
                        marques: DERNIER,
                        ..Face::de(trou.into_iter().rev().collect())
                    });
                }
            }
        }
    }
    m.compacter();
    Ok(traversees)
}

/// Reflète le maillage par le plan `axe = c`. Les sommets à moins de `soudure` du plan y sont
/// ramenés et partagés par les deux moitiés.
pub fn refleter(m: &mut Maillage, axe: usize, c: f64, soudure: f64) {
    let n = m.positions.len();
    let mut jumeau: Vec<u32> = Vec::with_capacity(n);
    for s in 0..n {
        if (m.positions[s][axe] - c).abs() <= soudure {
            m.positions[s][axe] = c;
            jumeau.push(s as u32);
        } else {
            let mut p = m.positions[s];
            p[axe] = 2.0 * c - p[axe];
            jumeau.push(m.positions.len() as u32);
            m.positions.push(p);
        }
    }
    let reflets: Vec<Face> = m
        .faces
        .iter()
        .filter(|f| f.sommets.iter().any(|s| jumeau[*s as usize] != *s))
        .map(|f| Face {
            marques: f.marques | DERNIER,
            ..f.comme(
                f.sommets
                    .iter()
                    .rev()
                    .map(|s| jumeau[*s as usize])
                    .collect(),
            )
        })
        .collect();
    let vives: Vec<(Arete, u8)> = m
        .vives
        .iter()
        .map(|((a, b), k)| (arete(jumeau[*a as usize], jumeau[*b as usize]), *k))
        .collect();
    m.vives.extend(vives);
    m.faces.extend(reflets);
    m.sans_uv();
}

/// Répète le maillage : `copies` exemplaires en tout, le k-ième transformé k fois.
pub fn repeter(m: &mut Maillage, copies: usize, transformer: &dyn Fn(V, usize) -> V) {
    let modele = m.clone();
    for k in 1..copies {
        let mut copie = modele.clone();
        copie
            .positions
            .iter_mut()
            .for_each(|p| *p = transformer(*p, k));
        copie.faces.iter_mut().for_each(|f| f.marques |= DERNIER);
        m.ajouter(copie);
    }
}

/// Coupe en boucle : par chaque arête retenue passe un anneau de quads ; chaque arête de
/// l'anneau reçoit `coupes` sommets régulièrement espacés et chaque quad devient `coupes + 1`
/// quads. Rend le nombre de quads traversés.
pub fn couper_en_boucle(m: &mut Maillage, aretes: &BTreeSet<Arete>, coupes: usize) -> Res<usize> {
    let topo = m.topo()?;
    // Les arêtes de l'anneau : de l'arête a → b d'un quad (a, b, c, d) à celle d'en face, c–d,
    // puis dans la face voisine, qui la porte dans l'autre sens (d → c).
    let mut anneau: BTreeSet<Arete> = BTreeSet::new();
    let mut quads: BTreeMap<usize, (u32, u32)> = BTreeMap::new();
    for depart in aretes {
        anneau.insert(*depart);
        for (mut a, mut b) in [*depart, (depart.1, depart.0)] {
            while let Some(f) = topo.face(a, b) {
                let s = &m.faces[f].sommets;
                if s.len() != 4 || quads.contains_key(&f) {
                    break;
                }
                let i = s.iter().position(|x| *x == a).unwrap_or(0);
                let (c, d) = (s[(i + 2) % 4], s[(i + 3) % 4]);
                quads.insert(f, (a, b));
                anneau.insert(arete(c, d));
                (a, b) = (d, c);
            }
        }
    }
    if quads.is_empty() {
        return Err(Erreur::de(
            Code::Selection,
            "loop_cut : aucune arête retenue ne borde un quad — la coupe en boucle traverse des quads (un maillage en triangles se coupe par un plan : {op: \"cut\"}, ou se remet en quads : {op: \"quads\"})",
        ));
    }
    // Les sommets neufs de chaque arête de l'anneau, du premier sommet de l'arête vers le second.
    let mut neufs: BTreeMap<Arete, Vec<u32>> = BTreeMap::new();
    for e in &anneau {
        let (pa, pb) = (m.positions[e.0 as usize], m.positions[e.1 as usize]);
        let rangs = (1..=coupes)
            .map(|k| {
                m.positions
                    .push(geo::entre(pa, pb, k as f64 / (coupes + 1) as f64));
                m.positions.len() as u32 - 1
            })
            .collect();
        neufs.insert(*e, rangs);
    }
    // Les points d'une arête parcourue de x vers y, extrémités comprises.
    let le_long = |x: u32, y: u32| -> Vec<u32> {
        let mut l = vec![x];
        match neufs.get(&arete(x, y)) {
            Some(n) if x < y => l.extend(n),
            Some(n) => l.extend(n.iter().rev()),
            None => {}
        }
        l.push(y);
        l
    };
    let mut faces = Vec::with_capacity(m.faces.len() + quads.len() * coupes);
    for (f, face) in m.faces.iter().enumerate() {
        if let Some((a, b)) = quads.get(&f) {
            let i = face.sommets.iter().position(|x| x == a).unwrap_or(0);
            let (c, d) = (face.sommets[(i + 2) % 4], face.sommets[(i + 3) % 4]);
            let (bas, haut) = (le_long(*a, *b), le_long(d, c));
            // Seules les arêtes a–b et d–c sont coupées ; b–c et d–a restent entières.
            for k in 0..bas.len() - 1 {
                faces.push(Face {
                    marques: face.marques | DERNIER,
                    ..face.comme(vec![bas[k], bas[k + 1], haut[k + 1], haut[k]])
                });
            }
        } else {
            let mut sommets = Vec::with_capacity(face.sommets.len());
            for (x, y) in face.aretes() {
                let l = le_long(x, y);
                sommets.extend(&l[..l.len() - 1]);
            }
            let intacte = sommets.len() == face.sommets.len();
            faces.push(Face {
                sommets,
                uv: if intacte { face.uv.clone() } else { None },
                ..face.clone()
            });
        }
    }
    m.faces = faces;
    Ok(quads.len())
}
