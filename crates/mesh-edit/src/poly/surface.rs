//! La surface : subdivision lissante, lissage, soudure, dissolution, triangulation, orientation.

use crate::poly::attrs::Rule;
use crate::poly::geo::{self, V};
use crate::poly::{
    Arete, Code, DERNIER, Erreur, Face, Maillage, Plafonds, Res, Topo, Uv, VIVE_INFINIE, arete,
};
use std::collections::{BTreeMap, BTreeSet};

/// Une subdivision de Catmull-Clark : chaque face à n côtés devient n quads. `lisse = false`
/// garde la forme (mêmes quads, points aux milieux). Les bords ouverts et les arêtes vives
/// suivent la règle de pli (courbe cubique le long de l'arête) ; un sommet où se rejoignent
/// trois arêtes vives ou plus ne bouge pas (un coin). La netteté d'une arête vive finie baisse
/// d'un cran par niveau : elle reste vive `n` niveaux, puis s'arrondit.
///
/// Les comptes des `niveaux` sont faits avant le premier : un plafond que le dernier dépasse est dit avant d'avoir rien coûté.
pub fn subdiviser(m: &Maillage, niveaux: usize, lisse: bool, plafonds: Plafonds) -> Res<Maillage> {
    let (mut sommets, mut aretes, mut faces) = (m.positions.len(), m.aretes().len(), m.faces.len());
    let mut coins: usize = m.faces.iter().map(|f| f.sommets.len()).sum();
    for niveau in 1..=niveaux {
        // Un sommet par sommet, par arête et par face ; un quad par coin.
        (sommets, aretes, faces, coins) = (
            sommets + aretes + faces,
            2 * aretes + coins,
            coins,
            4 * coins,
        );
        if sommets > plafonds.max_vertices || 2 * faces > plafonds.max_faces {
            return Err(Erreur::de(
                Code::Plafond,
                format!(
                    "subdivide : {niveau} niveau(x) donneraient {sommets} sommets et {} triangles, plafond {} sommets et {} triangles. Baisse levels, ou allège avant ({{op: \"decimate\"}})",
                    2 * faces,
                    plafonds.max_vertices,
                    plafonds.max_faces
                ),
            ));
        }
    }
    (0..niveaux).try_fold(m.clone(), |m, _| affiner(&m, lisse))
}

/// Un niveau de Catmull-Clark : ce que chacun de ses points prend à ceux d'avant. D'abord les sommets, puis un point par arête,
/// puis un par face.
struct Niveau<'a> {
    m: &'a Maillage,
    topo: &'a Topo,
    aretes: &'a [Arete],
    lisse: bool,
}

impl Rule for Niveau<'_> {
    fn carry<const N: usize>(&self, de: &[[f64; N]]) -> Vec<[f64; N]> {
        let Self {
            m,
            topo,
            aretes,
            lisse,
        } = *self;
        let (ns, na, nf) = (de.len(), aretes.len(), m.faces.len());
        let centres: Vec<[f64; N]> = m
            .faces
            .iter()
            .map(|f| {
                let coins: Vec<_> = f.sommets.iter().map(|s| de[*s as usize]).collect();
                geo::centre(&coins)
            })
            .collect();
        // Vive : marquée, ou de bord.
        let vive: Vec<bool> = aretes
            .iter()
            .map(|e| m.vives.contains_key(e) || topo.bord(e.0, e.1) || topo.bord(e.1, e.0))
            .collect();
        let mut points = Vec::with_capacity(ns + na + nf);
        // Les sommets d'origine.
        let mut voisins_vifs: Vec<Vec<u32>> = vec![Vec::new(); ns];
        let mut somme_milieux = vec![[0.0; N]; ns];
        let mut valence = vec![0usize; ns];
        for (i, e) in aretes.iter().enumerate() {
            let milieu = geo::entre(de[e.0 as usize], de[e.1 as usize], 0.5);
            for (x, y) in [(e.0, e.1), (e.1, e.0)] {
                somme_milieux[x as usize] = geo::plus(somme_milieux[x as usize], milieu);
                valence[x as usize] += 1;
                if vive[i] {
                    voisins_vifs[x as usize].push(y);
                }
            }
        }
        let mut somme_centres = vec![[0.0; N]; ns];
        let mut faces_de = vec![0usize; ns];
        for (f, face) in m.faces.iter().enumerate() {
            for s in &face.sommets {
                somme_centres[*s as usize] = geo::plus(somme_centres[*s as usize], centres[f]);
                faces_de[*s as usize] += 1;
            }
        }
        for s in 0..ns {
            let p = de[s];
            points.push(if !lisse || faces_de[s] == 0 {
                p
            } else {
                match voisins_vifs[s].len() {
                    0 | 1 => {
                        let n = valence[s] as f64;
                        let (q, r) = (
                            geo::fois(somme_centres[s], 1.0 / faces_de[s] as f64),
                            geo::fois(somme_milieux[s], 1.0 / n),
                        );
                        geo::fois(
                            geo::plus(geo::plus(q, geo::fois(r, 2.0)), geo::fois(p, n - 3.0)),
                            1.0 / n,
                        )
                    }
                    2 => {
                        let (a, b) = (
                            de[voisins_vifs[s][0] as usize],
                            de[voisins_vifs[s][1] as usize],
                        );
                        geo::fois(geo::plus(geo::fois(p, 6.0), geo::plus(a, b)), 0.125)
                    }
                    _ => p,
                }
            });
        }
        // Un point par arête.
        for (i, e) in aretes.iter().enumerate() {
            let (a, b) = (de[e.0 as usize], de[e.1 as usize]);
            let milieu = geo::entre(a, b, 0.5);
            points.push(
                match (lisse && !vive[i], topo.face(e.0, e.1), topo.face(e.1, e.0)) {
                    (true, Some(f), Some(g)) => geo::fois(
                        geo::plus(geo::plus(a, b), geo::plus(centres[f], centres[g])),
                        0.25,
                    ),
                    _ => milieu,
                },
            );
        }
        points.extend(&centres);
        points
    }
}

/// Un niveau de Catmull-Clark, dont les comptes ont été faits.
fn affiner(m: &Maillage, lisse: bool) -> Res<Maillage> {
    let topo = m.topo()?;
    let aretes = m.aretes();
    let (ns, na) = (m.positions.len(), aretes.len());
    let rang_d_arete = |a: u32, b: u32| aretes.binary_search(&arete(a, b)).unwrap_or(0);
    let niveau = Niveau {
        m,
        topo: &topo,
        aretes: &aretes,
        lisse,
    };
    let positions = niveau.carry(&m.positions);
    let mut faces = Vec::with_capacity(m.faces.iter().map(|f| f.sommets.len()).sum());
    for (f, face) in m.faces.iter().enumerate() {
        let n = face.sommets.len();
        let uv_centre: Option<Uv> = face.uv.as_ref().map(|uv| {
            [
                uv.iter().map(|x| x[0]).sum::<f64>() / n as f64,
                uv.iter().map(|x| x[1]).sum::<f64>() / n as f64,
            ]
        });
        for i in 0..n {
            let (avant, ici, apres) = (
                face.sommets[(i + n - 1) % n],
                face.sommets[i],
                face.sommets[(i + 1) % n],
            );
            let sommets = vec![
                ici,
                (ns + rang_d_arete(ici, apres)) as u32,
                (ns + na + f) as u32,
                (ns + rang_d_arete(avant, ici)) as u32,
            ];
            let uv = face.uv.as_ref().zip(uv_centre).map(|(uv, c)| {
                let milieu = |a: Uv, b: Uv| [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
                vec![
                    uv[i],
                    milieu(uv[i], uv[(i + 1) % n]),
                    c,
                    milieu(uv[(i + n - 1) % n], uv[i]),
                ]
            });
            faces.push(Face {
                sommets,
                uv,
                matiere: face.matiere,
                marques: face.marques,
            });
        }
    }
    // Les arêtes vives se transmettent à leurs deux moitiés, un cran moins nettes.
    let mut vives = BTreeMap::new();
    for (e, n) in &m.vives {
        let suite = if *n == VIVE_INFINIE {
            VIVE_INFINIE
        } else {
            n - 1
        };
        if suite > 0
            && let Ok(i) = aretes.binary_search(e)
        {
            vives.insert(arete(e.0, (ns + i) as u32), suite);
            vives.insert(arete(e.1, (ns + i) as u32), suite);
        }
    }
    Ok(Maillage {
        positions,
        faces,
        vives,
        attrs: m.attrs.carried(&niveau),
    })
}

/// Les voisins de chaque sommet par les arêtes, et les sommets de bord.
fn voisinage(m: &Maillage) -> (Vec<Vec<u32>>, Vec<bool>) {
    let topo = m.topo_tolerante();
    let mut voisins: Vec<Vec<u32>> = vec![Vec::new(); m.positions.len()];
    let mut bord = vec![false; m.positions.len()];
    for e in m.aretes() {
        voisins[e.0 as usize].push(e.1);
        voisins[e.1 as usize].push(e.0);
        if topo.face(e.0, e.1).is_none() || topo.face(e.1, e.0).is_none() {
            bord[e.0 as usize] = true;
            bord[e.1 as usize] = true;
        }
    }
    (voisins, bord)
}

/// Lissage laplacien : chaque sommet retenu va de `facteur` vers la moyenne de ses voisins,
/// `passes` fois. Un sommet de bord ne suit que ses voisins de bord (le bord ne rétrécit pas
/// vers l'intérieur).
pub fn lisser(m: &mut Maillage, sel: &[bool], passes: usize, facteur: f64) {
    let (voisins, bord) = voisinage(m);
    for _ in 0..passes {
        let avant = m.positions.clone();
        for s in (0..avant.len()).filter(|s| sel[*s]) {
            let retenus: Vec<V> = voisins[s]
                .iter()
                .filter(|v| !bord[s] || bord[**v as usize])
                .map(|v| avant[*v as usize])
                .collect();
            if retenus.len() >= 2 {
                m.positions[s] = geo::entre(avant[s], geo::centre(&retenus), facteur);
            }
        }
    }
}

/// Gonfle (ou creuse, distance négative) : chaque sommet retenu avance le long de sa normale.
pub fn gonfler(m: &mut Maillage, sel: &[bool], distance: f64) {
    let normales = m.normales_des_sommets(None);
    for s in (0..m.positions.len()).filter(|s| sel[*s]) {
        m.positions[s] = geo::plus(m.positions[s], geo::fois(normales[s], distance));
    }
}

/// Aplatit : projette les sommets retenus sur un plan (donné, ou le plan moyen des sommets).
pub fn aplatir(m: &mut Maillage, sel: &[bool], plan: Option<(V, V)>) -> Res<()> {
    let retenus: Vec<usize> = (0..m.positions.len()).filter(|s| sel[*s]).collect();
    let (point, normale) = match plan {
        Some((p, n)) => (p, geo::unite(n)),
        None => {
            let point = geo::centre(&retenus.iter().map(|s| m.positions[*s]).collect::<Vec<_>>());
            let normales = m.normales_des_sommets(None);
            (
                point,
                geo::unite(
                    retenus
                        .iter()
                        .fold([0.0; 3], |a, s| geo::plus(a, normales[*s])),
                ),
            )
        }
    };
    if normale == [0.0; 3] {
        return Err(Erreur::de(
            Code::Parametre,
            "flatten : pas de plan — donne point et normal (la sélection n'a pas de direction moyenne)",
        ));
    }
    for s in retenus {
        let d = geo::scalaire(geo::moins(m.positions[s], point), normale);
        m.positions[s] = geo::moins(m.positions[s], geo::fois(normale, d));
    }
    Ok(())
}

/// Recalcule les faces après une fusion de sommets (`vers[s]` : le sommet qui remplace `s`) :
/// les coins confondus sont retirés, les faces réduites à moins de trois sommets aussi, ainsi
/// que les doublons et les paires de faces dos à dos sur les mêmes sommets (une cloison interne).
pub fn fusionner(m: &mut Maillage, vers: &[u32]) -> usize {
    let avant = m.faces.len();
    let mut faces: Vec<Face> = Vec::with_capacity(avant);
    for f in &m.faces {
        let mut sommets: Vec<u32> = Vec::with_capacity(f.sommets.len());
        let mut uv: Vec<Uv> = Vec::new();
        for (i, s) in f.sommets.iter().enumerate() {
            let s = vers[*s as usize];
            if sommets.last() != Some(&s) {
                sommets.push(s);
                if let Some(u) = &f.uv {
                    uv.push(u[i]);
                }
            }
        }
        while sommets.len() > 1 && sommets.first() == sommets.last() {
            sommets.pop();
            uv.pop();
        }
        let distincts: BTreeSet<u32> = sommets.iter().copied().collect();
        if sommets.len() >= 3 && distincts.len() == sommets.len() {
            faces.push(Face {
                sommets,
                uv: f.uv.as_ref().map(|_| uv),
                ..f.clone()
            });
        }
    }
    // Les doublons : mêmes sommets, même sens (on en garde un) ou sens contraire (on retire les deux).
    let cle = |s: &[u32]| -> Vec<u32> {
        let debut = (0..s.len()).min_by_key(|i| s[*i]).unwrap_or(0);
        (0..s.len()).map(|i| s[(debut + i) % s.len()]).collect()
    };
    let mut vues: BTreeMap<Vec<u32>, usize> = BTreeMap::new();
    let mut retirees = vec![false; faces.len()];
    for (i, f) in faces.iter().enumerate() {
        let directe = cle(&f.sommets);
        let inverse = cle(&f.sommets.iter().rev().copied().collect::<Vec<_>>());
        if vues.contains_key(&directe) {
            retirees[i] = true;
        } else if let Some(j) = vues.remove(&inverse) {
            retirees[i] = true;
            retirees[j] = true;
        } else {
            vues.insert(directe, i);
        }
    }
    let mut rang = 0;
    faces.retain(|_| {
        rang += 1;
        !retirees[rang - 1]
    });
    let vives = std::mem::take(&mut m.vives);
    m.vives = vives
        .into_iter()
        .map(|((a, b), n)| (arete(vers[a as usize], vers[b as usize]), n))
        .filter(|(e, _)| e.0 != e.1)
        .collect();
    m.faces = faces;
    m.compacter();
    avant - m.faces.len()
}

/// Soude les sommets à moins de `distance` les uns des autres (le premier rencontré reste).
/// Rend le nombre de sommets fusionnés.
pub fn souder(m: &mut Maillage, distance: f64, sel: Option<&[bool]>) -> usize {
    let pas = distance.max(1e-12);
    let case = |p: V| -> [i64; 3] { p.map(|x| (x / pas).floor() as i64) };
    let mut grille: BTreeMap<[i64; 3], Vec<u32>> = BTreeMap::new();
    let mut vers: Vec<u32> = (0..m.positions.len() as u32).collect();
    let mut fusionnes = 0;
    for s in 0..m.positions.len() {
        if sel.is_some_and(|sel| !sel[s]) {
            continue;
        }
        let p = m.positions[s];
        let c = case(p);
        let mut trouve = None;
        'voisines: for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    if let Some(liste) = grille.get(&[c[0] + dx, c[1] + dy, c[2] + dz])
                        && let Some(t) = liste
                            .iter()
                            .find(|t| geo::distance(m.positions[**t as usize], p) <= distance)
                    {
                        trouve = Some(*t);
                        break 'voisines;
                    }
                }
            }
        }
        match trouve {
            Some(t) => {
                vers[s] = t;
                fusionnes += 1;
            }
            None => grille.entry(c).or_default().push(s as u32),
        }
    }
    if fusionnes > 0 {
        fusionner(m, &vers);
    }
    fusionnes
}

/// Fusionne les sommets retenus en un seul, à leur centre.
pub fn rassembler(m: &mut Maillage, sel: &[bool]) {
    let retenus: Vec<usize> = (0..m.positions.len()).filter(|s| sel[*s]).collect();
    let Some(&premier) = retenus.first() else {
        return;
    };
    m.positions[premier] =
        geo::centre(&retenus.iter().map(|s| m.positions[*s]).collect::<Vec<_>>());
    let vers: Vec<u32> = (0..m.positions.len())
        .map(|s| if sel[s] { premier as u32 } else { s as u32 })
        .collect();
    fusionner(m, &vers);
}

/// Les deux faces `f` et `g` fondues en une, si elles partagent une seule chaîne d'arêtes et
/// que le résultat reste un polygone simple.
fn fondre(a: &[u32], b: &[u32]) -> Option<Vec<u32>> {
    let (na, nb) = (a.len(), b.len());
    let dans_b = |x: u32, y: u32| (0..nb).any(|j| b[j] == y && b[(j + 1) % nb] == x);
    let partagee: Vec<bool> = (0..na).map(|i| dans_b(a[i], a[(i + 1) % na])).collect();
    let nombre = partagee.iter().filter(|p| **p).count();
    if nombre == 0 || nombre == na || nombre == nb {
        return None;
    }
    // Le début de la chaîne partagée dans a : une arête partagée précédée d'une arête qui ne l'est pas.
    let debuts: Vec<usize> = (0..na)
        .filter(|i| partagee[*i] && !partagee[(*i + na - 1) % na])
        .collect();
    if debuts.len() != 1 {
        return None;
    }
    let debut = debuts[0];
    let fin = (debut + nombre) % na;
    // a de la fin de la chaîne à son début, puis b du début de la chaîne à sa fin, par l'autre côté.
    let mut resultat = Vec::with_capacity(na + nb - 2 * nombre);
    let mut i = fin;
    loop {
        resultat.push(a[i]);
        if i == debut {
            break;
        }
        i = (i + 1) % na;
    }
    let depart = (0..nb).find(|j| b[*j] == a[debut])?;
    let mut j = (depart + 1) % nb;
    while b[j] != a[fin] {
        resultat.push(b[j]);
        j = (j + 1) % nb;
    }
    let distincts: BTreeSet<u32> = resultat.iter().copied().collect();
    (resultat.len() >= 3 && distincts.len() == resultat.len()).then_some(resultat)
}

/// Dissout des arêtes : les deux faces de chaque arête retenue n'en font plus qu'une.
/// `seuil` (cosinus) restreint aux arêtes dont les faces sont presque coplanaires. Les sommets
/// devenus inutiles (deux arêtes alignées, plus aucune autre face) sont retirés. Rend le nombre
/// de faces fondues.
pub fn dissoudre(
    m: &mut Maillage,
    aretes: Option<&BTreeSet<Arete>>,
    seuil: Option<f64>,
    memes_marques: bool,
) -> Res<usize> {
    let mut fondues = 0;
    for _ in 0..64 {
        let topo = m.topo()?;
        let mut touchee = vec![false; m.faces.len()];
        let mut morte = vec![false; m.faces.len()];
        let mut ce_tour = 0;
        for e in m.aretes() {
            if aretes.is_some_and(|a| !a.contains(&e)) {
                continue;
            }
            let (Some(f), Some(g)) = (topo.face(e.0, e.1), topo.face(e.1, e.0)) else {
                continue;
            };
            if f == g || touchee[f] || touchee[g] {
                continue;
            }
            if memes_marques
                && (m.faces[f].marques != m.faces[g].marques
                    || m.faces[f].matiere != m.faces[g].matiere)
            {
                continue;
            }
            if let Some(s) = seuil
                && geo::scalaire(m.normale(f), m.normale(g)) < s
            {
                continue;
            }
            let Some(sommets) = fondre(&m.faces[f].sommets, &m.faces[g].sommets) else {
                continue;
            };
            // Le polygone fondu doit garder une aire et le sens de la face d'origine.
            let points: Vec<V> = sommets.iter().map(|s| m.positions[*s as usize]).collect();
            if geo::scalaire(geo::newell(&points), m.normale(f)) <= 1e-14 {
                continue;
            }
            m.faces[f] = m.faces[f].comme(sommets);
            (touchee[f], touchee[g], morte[g]) = (true, true, true);
            ce_tour += 1;
        }
        if ce_tour == 0 {
            break;
        }
        fondues += ce_tour;
        let mut rang = 0;
        m.faces.retain(|_| {
            rang += 1;
            !morte[rang - 1]
        });
    }
    retirer_les_sommets_alignes(m);
    m.compacter();
    Ok(fondues)
}

/// Retire les sommets qui ne servent plus : portés par deux faces au plus, entre deux arêtes
/// alignées, et les mêmes deux voisins dans chaque face.
fn retirer_les_sommets_alignes(m: &mut Maillage) {
    let mut voisins: BTreeMap<u32, BTreeSet<u32>> = BTreeMap::new();
    let mut usages = vec![0usize; m.positions.len()];
    for f in &m.faces {
        let n = f.sommets.len();
        for i in 0..n {
            let s = f.sommets[i];
            usages[s as usize] += 1;
            let v = voisins.entry(s).or_default();
            v.insert(f.sommets[(i + n - 1) % n]);
            v.insert(f.sommets[(i + 1) % n]);
        }
    }
    let mut inutile = vec![false; m.positions.len()];
    for (s, v) in &voisins {
        if v.len() != 2 || usages[*s as usize] > 2 {
            continue;
        }
        let mut it = v.iter();
        let (a, b) = (*it.next().unwrap_or(s), *it.next().unwrap_or(s));
        let (pa, p, pb) = (
            m.positions[a as usize],
            m.positions[*s as usize],
            m.positions[b as usize],
        );
        let (d1, d2) = (geo::unite(geo::moins(p, pa)), geo::unite(geo::moins(pb, p)));
        inutile[*s as usize] = geo::scalaire(d1, d2) > 1.0 - 1e-9;
    }
    for f in &mut m.faces {
        if f.sommets.iter().filter(|s| !inutile[**s as usize]).count() >= 3 {
            let garde: Vec<bool> = f.sommets.iter().map(|s| !inutile[*s as usize]).collect();
            if garde.contains(&false) {
                let mut k = 0;
                f.sommets.retain(|_| {
                    k += 1;
                    garde[k - 1]
                });
                f.uv = None;
            }
        }
    }
}

/// Les triangles d'une face, en rangs de ses sommets. Un quad se coupe par sa diagonale la
/// plus courte qui tient (ou celle du sommet rentrant) et s'écrit `(a, b, c), (a, c, d)` : la
/// forme que la relecture reconnaît pour refaire le quad.
pub fn triangles_de(points: &[V]) -> Vec<[usize; 3]> {
    if points.len() != 4 {
        return geo::oreilles(points);
    }
    let n = geo::newell(points);
    let tient = |i: usize, j: usize, k: usize| {
        geo::scalaire(
            geo::vectoriel(
                geo::moins(points[j], points[i]),
                geo::moins(points[k], points[i]),
            ),
            n,
        ) > 1e-14
    };
    let par_0 = tient(0, 1, 2) && tient(0, 2, 3);
    let par_1 = tient(1, 2, 3) && tient(1, 3, 0);
    let plus_courte_0 =
        geo::distance(points[0], points[2]) <= geo::distance(points[1], points[3]) + 1e-12;
    if (par_0 && plus_courte_0) || !par_1 {
        vec![[0, 1, 2], [0, 2, 3]]
    } else {
        vec![[1, 2, 3], [1, 3, 0]]
    }
}

/// Triangule les faces retenues.
pub fn trianguler(m: &mut Maillage, sel: &[bool]) {
    let mut faces = Vec::with_capacity(m.triangles());
    for (i, f) in m.faces.iter().enumerate() {
        if !sel[i] || f.sommets.len() == 3 {
            faces.push(f.clone());
            continue;
        }
        for t in triangles_de(&m.points(f)) {
            faces.push(Face {
                sommets: t.map(|k| f.sommets[k]).to_vec(),
                uv: f.uv.as_ref().map(|uv| t.map(|k| uv[k]).to_vec()),
                ..f.clone()
            });
        }
    }
    m.faces = faces;
}

/// Refait des quads à partir de paires de triangles voisins dont le pli ne dépasse pas
/// `degres` et dont l'union est un quad convexe. `consecutifs` : seulement les paires écrites
/// l'une après l'autre sous la forme `(a, b, c), (a, c, d)` (ce que [`triangles_de`] écrit) ;
/// sinon toutes les paires, les plus rectangulaires d'abord. Rend le nombre de quads refaits.
pub fn quadranguler(m: &mut Maillage, degres: f64, consecutifs: bool) -> usize {
    let seuil = degres.to_radians().cos() - 1e-9;
    let convexe = |m: &Maillage, q: &[u32; 4]| -> Option<f64> {
        let p: Vec<V> = q.iter().map(|s| m.positions[*s as usize]).collect();
        let n = geo::unite(geo::newell(&p));
        let mut ecart = 0.0;
        for i in 0..4 {
            let (a, b, c) = (p[(i + 3) % 4], p[i], p[(i + 1) % 4]);
            let (d1, d2) = (geo::unite(geo::moins(b, a)), geo::unite(geo::moins(c, b)));
            if geo::scalaire(geo::vectoriel(d1, d2), n) <= 0.02 {
                return None;
            }
            ecart += geo::scalaire(d1, d2).abs();
        }
        Some(ecart)
    };
    let pli_ok =
        |m: &Maillage, f: usize, g: usize| geo::scalaire(m.normale(f), m.normale(g)) >= seuil;
    let memes = |a: &Face, b: &Face| {
        a.marques == b.marques && a.matiere == b.matiere && a.uv.is_none() && b.uv.is_none()
    };
    let mut paires: Vec<(usize, usize, [u32; 4])> = Vec::new();
    if consecutifs {
        let mut f = 0;
        while f + 1 < m.faces.len() {
            let (a, b) = (&m.faces[f].sommets, &m.faces[f + 1].sommets);
            if a.len() == 3
                && b.len() == 3
                && a[0] == b[0]
                && a[2] == b[1]
                && b[2] != a[1]
                && memes(&m.faces[f], &m.faces[f + 1])
            {
                let q = [a[0], a[1], a[2], b[2]];
                if pli_ok(m, f, f + 1) && convexe(m, &q).is_some() {
                    paires.push((f, f + 1, q));
                    f += 2;
                    continue;
                }
            }
            f += 1;
        }
    } else {
        let topo = m.topo_tolerante();
        let mut candidates: Vec<(f64, usize, usize, [u32; 4])> = Vec::new();
        for (f, face) in m.faces.iter().enumerate() {
            if face.sommets.len() != 3 {
                continue;
            }
            for i in 0..3 {
                let (a, b, c) = (
                    face.sommets[i],
                    face.sommets[(i + 1) % 3],
                    face.sommets[(i + 2) % 3],
                );
                // L'arête a → b ; la face d'en face porte b → a et un troisième sommet d.
                let Some(g) = topo.face(b, a).filter(|g| {
                    *g > f && m.faces[*g].sommets.len() == 3 && memes(face, &m.faces[*g])
                }) else {
                    continue;
                };
                let Some(d) = m.faces[g]
                    .sommets
                    .iter()
                    .copied()
                    .find(|s| *s != a && *s != b)
                else {
                    continue;
                };
                let q = [a, d, b, c];
                if pli_ok(m, f, g)
                    && let Some(ecart) = convexe(m, &q)
                {
                    candidates.push((ecart, f, g, q));
                }
            }
        }
        candidates.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)).then(x.2.cmp(&y.2)));
        let mut prise = vec![false; m.faces.len()];
        for (_, f, g, q) in candidates {
            if !prise[f] && !prise[g] {
                prise[f] = true;
                prise[g] = true;
                paires.push((f, g, q));
            }
        }
    }
    let mut morte = vec![false; m.faces.len()];
    for (f, g, q) in &paires {
        m.faces[*f] = m.faces[*f].comme(q.to_vec());
        morte[*g] = true;
    }
    let mut rang = 0;
    m.faces.retain(|_| {
        rang += 1;
        !morte[rang - 1]
    });
    paires.len()
}

/// Retourne les faces retenues.
pub fn retourner(m: &mut Maillage, sel: &[bool]) {
    for (i, f) in m.faces.iter_mut().enumerate() {
        if sel[i] {
            f.sommets.reverse();
            if let Some(uv) = &mut f.uv {
                uv.reverse();
            }
        }
    }
}

/// Rend le sens des faces cohérent, îlot par îlot, puis tourne chaque îlot vers dehors (volume
/// positif s'il est fermé ; sinon les faces regardent à l'opposé du centre de l'îlot). Refuse
/// une arête qui porte plus de deux faces. Rend le nombre de faces retournées.
pub fn orienter(m: &mut Maillage) -> Res<usize> {
    let mut par_arete: BTreeMap<Arete, Vec<(usize, bool)>> = BTreeMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        for (a, b) in f.aretes() {
            par_arete.entry(arete(a, b)).or_default().push((i, a < b));
        }
    }
    if let Some((e, l)) = par_arete.iter().find(|(_, l)| l.len() > 2) {
        return Err(Erreur::de(
            Code::NonVariete,
            format!(
                "orient : l'arête de {} à {} porte {} faces — une surface en met deux au plus. Retire les faces en trop ({{op: \"delete\"}})",
                crate::poly::dit(m.positions[e.0 as usize]),
                crate::poly::dit(m.positions[e.1 as usize]),
                l.len()
            ),
        ));
    }
    let mut retournee: Vec<Option<bool>> = vec![None; m.faces.len()];
    let mut retournees = 0;
    for depart in 0..m.faces.len() {
        if retournee[depart].is_some() {
            continue;
        }
        retournee[depart] = Some(false);
        let (mut ilot, mut pile) = (vec![depart], vec![depart]);
        while let Some(f) = pile.pop() {
            let sens_f = retournee[f].unwrap_or(false);
            for (a, b) in m.faces[f].aretes().collect::<Vec<_>>() {
                for &(g, sens_arete) in &par_arete[&arete(a, b)] {
                    if g != f && retournee[g].is_none() {
                        // Deux voisines bien orientées parcourent l'arête en sens contraires.
                        let meme_sens = sens_arete == (a < b);
                        retournee[g] = Some(sens_f ^ meme_sens);
                        ilot.push(g);
                        pile.push(g);
                    }
                }
            }
        }
        // Le signe de l'îlot une fois rendu cohérent.
        let centre = geo::centre(&ilot.iter().map(|f| m.centre(*f)).collect::<Vec<_>>());
        let mut signe = 0.0;
        for &f in &ilot {
            let n = m.normale_aire(f);
            let s = geo::scalaire(n, geo::moins(m.centre(f), centre));
            signe += if retournee[f] == Some(true) { -s } else { s };
        }
        for &f in &ilot {
            if (retournee[f] == Some(true)) != (signe < 0.0) {
                m.faces[f].sommets.reverse();
                if let Some(uv) = &mut m.faces[f].uv {
                    uv.reverse();
                }
                retournees += 1;
            }
        }
    }
    Ok(retournees)
}

/// Marque des arêtes vives (netteté 0 : les démarque).
pub fn marquer(m: &mut Maillage, aretes: &BTreeSet<Arete>, nettete: u8) {
    for e in aretes {
        if nettete == 0 {
            m.vives.remove(e);
        } else {
            m.vives.insert(*e, nettete);
        }
    }
}

/// Marque `DERNIER` sur les faces retenues.
pub fn marquer_dernier(m: &mut Maillage, sel: &[bool]) {
    m.faces
        .iter_mut()
        .zip(sel)
        .filter(|(_, s)| **s)
        .for_each(|(f, _)| f.marques |= DERNIER);
}
