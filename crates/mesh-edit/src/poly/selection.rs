//! Les sélecteurs déclaratifs : le modèle n'a pas de souris, il décrit ce qu'il vise.
//!
//! Un sélecteur est `"all"`, `"last"` (les faces produites par l'opération précédente), ou un
//! objet dont TOUS les critères doivent tenir :
//!
//! - de lieu, jugés sur le centre de la face, le milieu de l'arête ou le sommet :
//!   `box {min, max}`, `sphere {center, radius}`, `plane {point, normal, side: front|back|on, tolerance}` ;
//! - de face : `normal {direction, angle}`, `material`, `tag`, `island` (point : l'îlot connexe
//!   de la face la plus proche), `face` (point : la face la plus proche), `last: true` ;
//! - d'arête : `sharp` (angle en degrés : arêtes plus pliées, ou marquées vives), `boundary: true`
//!   (bords ouverts), `edge` (point : l'arête la plus proche), `loop` (point : la boucle d'arêtes
//!   qui passe par l'arête la plus proche) ;
//! - de sommet : `vertex` (point : le sommet le plus proche) ;
//! - de composition : `any: [sélecteurs]` (union), `not: sélecteur` ;
//! - puis, sur le résultat : `rim: true` (arêtes : seulement le pourtour de la région de faces),
//!   `grow: n`, `shrink: n`.
//!
//! Chaque opération lit la sélection dans son domaine (faces, arêtes ou sommets) ; un critère
//! d'un autre domaine se convertit : les arêtes et sommets d'une face, les faces qui portent une
//! arête, les arêtes entre deux sommets retenus.

use crate::poly::args::vec3;
use crate::poly::geo::{self, V};
use crate::poly::{Arete, Code, DERNIER, Erreur, Maillage, Res, Topo, arete};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub const CRITERES: [&str; 20] = [
    "box", "sphere", "plane", "normal", "material", "tag", "island", "face", "last", "sharp",
    "boundary", "edge", "loop", "vertex", "any", "not", "rim", "grow", "shrink", "all",
];

#[derive(Clone, Copy, PartialEq)]
pub enum Domaine {
    Faces,
    Aretes,
    Sommets,
}

/// Ce qu'il faut pour juger une sélection sur un maillage.
pub struct Vue<'a> {
    pub m: &'a Maillage,
    pub topo: Topo,
    /// Les étiquettes nommées de la pile : nom → bit de `Face::marques`.
    pub etiquettes: &'a BTreeMap<String, u32>,
    aretes: Vec<Arete>,
}

/// Les éléments retenus, dans un domaine : faces et sommets par drapeau, arêtes par ensemble.
pub struct Choix {
    pub faces: Vec<bool>,
    pub sommets: Vec<bool>,
    pub aretes: BTreeSet<Arete>,
}

/// Un critère de lieu : le point est-il dedans ?
type Dedans = Box<dyn Fn(V) -> bool>;

fn refus(motif: String) -> Erreur {
    Erreur::de(Code::Selection, format!("select : {motif}"))
}

impl<'a> Vue<'a> {
    pub fn de(m: &'a Maillage, etiquettes: &'a BTreeMap<String, u32>) -> Self {
        Self {
            m,
            topo: m.topo_tolerante(),
            etiquettes,
            aretes: m.aretes(),
        }
    }

    fn faces_d_une_arete(&self, e: Arete) -> [Option<usize>; 2] {
        [self.topo.face(e.0, e.1), self.topo.face(e.1, e.0)]
    }

    /// L'angle (degrés) entre les deux faces d'une arête ; 180 pour un bord.
    pub fn pli(&self, e: Arete) -> f64 {
        match self.faces_d_une_arete(e) {
            [Some(f), Some(g)] => geo::scalaire(self.m.normale(f), self.m.normale(g))
                .clamp(-1.0, 1.0)
                .acos()
                .to_degrees(),
            _ => 180.0,
        }
    }

    fn milieu(&self, e: Arete) -> V {
        geo::entre(
            self.m.positions[e.0 as usize],
            self.m.positions[e.1 as usize],
            0.5,
        )
    }

    fn plus_proche<T: Copy>(
        &self,
        quoi: &str,
        candidats: impl Iterator<Item = (T, V)>,
        v: &Value,
    ) -> Res<T> {
        let p = vec3(v).ok_or_else(|| refus(format!("« {quoi} » attend un point [x, y, z]")))?;
        let mut meilleur: Option<(f64, T)> = None;
        for (c, q) in candidats {
            let d = geo::distance(p, q);
            if meilleur.as_ref().is_none_or(|(m, _)| d < *m) {
                meilleur = Some((d, c));
            }
        }
        meilleur
            .map(|(_, c)| c)
            .ok_or_else(|| refus(format!("« {quoi} » : le maillage est vide")))
    }

    /// Les faces d'un critère de face, ou `None` si le critère n'en est pas un.
    fn critere_de_face(&self, cle: &str, v: &Value) -> Res<Option<Vec<bool>>> {
        let m = self.m;
        let n = m.faces.len();
        Ok(Some(match cle {
            "normal" => {
                let direction = geo::unite(v.get("direction").and_then(vec3).ok_or_else(|| {
                    refus("« normal » attend {direction: [x, y, z], angle?: degrés}".into())
                })?);
                let angle = match v.get("angle") {
                    None => 30.0,
                    Some(a) => a
                        .as_f64()
                        .filter(|a| (0.0..=180.0).contains(a))
                        .ok_or_else(|| refus("normal.angle est en degrés, de 0 à 180".into()))?,
                };
                if direction == [0.0; 3] {
                    return Err(refus("normal.direction est nul".into()));
                }
                let seuil = angle.to_radians().cos() - 1e-9;
                (0..n)
                    .map(|f| geo::scalaire(m.normale(f), direction) >= seuil)
                    .collect()
            }
            "material" => {
                let slot = v
                    .as_u64()
                    .ok_or_else(|| refus("« material » attend un numéro de matière".into()))?;
                m.faces
                    .iter()
                    .map(|f| u64::from(f.matiere) == slot)
                    .collect()
            }
            "tag" => {
                let nom = v.as_str().unwrap_or_default();
                let bit = self.etiquettes.get(nom).ok_or_else(|| {
                    refus(format!("l'étiquette « {nom} » n'existe pas dans cette pile (étiquettes : {}). Pose-la d'abord avec {{op: \"tag\", select, name}}", if self.etiquettes.is_empty() { "aucune".to_owned() } else { self.etiquettes.keys().cloned().collect::<Vec<_>>().join(", ") }))
                })?;
                m.faces
                    .iter()
                    .map(|f| f.marques & (1 << bit) != 0)
                    .collect()
            }
            "last" => m
                .faces
                .iter()
                .map(|f| v.as_bool() == Some(f.marques & DERNIER != 0))
                .collect(),
            "face" => {
                let f = self.plus_proche("face", (0..n).map(|f| (f, m.centre(f))), v)?;
                (0..n).map(|g| g == f).collect()
            }
            "island" => {
                let depart = self.plus_proche("island", (0..n).map(|f| (f, m.centre(f))), v)?;
                let mut pris = vec![false; n];
                pris[depart] = true;
                let mut pile = vec![depart];
                while let Some(f) = pile.pop() {
                    for (a, b) in m.faces[f].aretes() {
                        if let Some(g) = self.topo.face(b, a).filter(|g| !pris[*g]) {
                            pris[g] = true;
                            pile.push(g);
                        }
                    }
                }
                pris
            }
            _ => return Ok(None),
        }))
    }

    fn critere_d_arete(&self, cle: &str, v: &Value) -> Res<Option<BTreeSet<Arete>>> {
        Ok(Some(match cle {
            "sharp" => {
                let angle = v
                    .as_f64()
                    .filter(|a| (0.0..=180.0).contains(a))
                    .ok_or_else(|| {
                        refus("« sharp » attend un angle en degrés, de 0 à 180".into())
                    })?;
                self.aretes
                    .iter()
                    .copied()
                    .filter(|e| {
                        self.m.vives.contains_key(e)
                            || (self.pli(*e) > angle && self.pli(*e) < 180.0)
                    })
                    .collect()
            }
            "boundary" => self
                .aretes
                .iter()
                .copied()
                .filter(|e| {
                    v.as_bool() == Some(self.faces_d_une_arete(*e).iter().flatten().count() == 1)
                })
                .collect(),
            "edge" => BTreeSet::from([self.plus_proche(
                "edge",
                self.aretes.iter().map(|e| (*e, self.milieu(*e))),
                v,
            )?]),
            "loop" => {
                let depart =
                    self.plus_proche("loop", self.aretes.iter().map(|e| (*e, self.milieu(*e))), v)?;
                self.boucle(depart)
            }
            _ => return Ok(None),
        }))
    }

    /// La boucle d'arêtes par `depart` : elle traverse tout droit les sommets à quatre arêtes ;
    /// partie d'un bord, elle suit le bord.
    pub fn boucle(&self, depart: Arete) -> BTreeSet<Arete> {
        let mut autour: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
        for (a, b) in &self.aretes {
            autour.entry(*a).or_default().push(*b);
            autour.entry(*b).or_default().push(*a);
        }
        let est_bord = |e: Arete| self.faces_d_une_arete(e).iter().flatten().count() == 1;
        let du_bord = est_bord(depart);
        let mut boucle = BTreeSet::from([depart]);
        for (mut de, mut vers) in [(depart.0, depart.1), (depart.1, depart.0)] {
            loop {
                let voisins = &autour[&vers];
                let suite = if du_bord {
                    voisins
                        .iter()
                        .copied()
                        .find(|w| *w != de && est_bord(arete(vers, *w)))
                } else if voisins.len() == 4 {
                    // L'arête d'en face : celle qui ne partage aucune face avec celle d'où l'on vient.
                    let ici: Vec<usize> = self
                        .faces_d_une_arete(arete(de, vers))
                        .into_iter()
                        .flatten()
                        .collect();
                    voisins.iter().copied().find(|w| {
                        *w != de
                            && !self
                                .faces_d_une_arete(arete(vers, *w))
                                .into_iter()
                                .flatten()
                                .any(|f| ici.contains(&f))
                    })
                } else {
                    None
                };
                match suite {
                    Some(w) if boucle.insert(arete(vers, w)) => (de, vers) = (vers, w),
                    _ => break,
                }
            }
        }
        boucle
    }

    fn lieu(&self, cle: &str, v: &Value) -> Res<Option<Dedans>> {
        Ok(Some(match cle {
            "box" => {
                let (min, max) = v
                    .get("min")
                    .and_then(vec3)
                    .zip(v.get("max").and_then(vec3))
                    .ok_or_else(|| {
                        refus("« box » attend {min: [x, y, z], max: [x, y, z]}".into())
                    })?;
                Box::new(move |p| {
                    (0..3).all(|a| {
                        p[a] >= min[a].min(max[a]) - 1e-9 && p[a] <= max[a].max(min[a]) + 1e-9
                    })
                })
            }
            "sphere" => {
                let (c, r) = v
                    .get("center")
                    .and_then(vec3)
                    .zip(v.get("radius").and_then(Value::as_f64).filter(|r| *r > 0.0))
                    .ok_or_else(|| {
                        refus("« sphere » attend {center: [x, y, z], radius > 0}".into())
                    })?;
                Box::new(move |p| geo::distance(p, c) <= r + 1e-9)
            }
            "plane" => {
                let (point, n) = v.get("point").and_then(vec3).zip(v.get("normal").and_then(vec3)).ok_or_else(|| refus("« plane » attend {point: [x, y, z], normal: [x, y, z], side?: front|back|on, tolerance?}".into()))?;
                let n = geo::unite(n);
                if n == [0.0; 3] {
                    return Err(refus("plane.normal est nul".into()));
                }
                let tol = v
                    .get("tolerance")
                    .and_then(Value::as_f64)
                    .unwrap_or(1e-4)
                    .abs();
                let cote = match v.get("side").map(|s| s.as_str().unwrap_or("?")) {
                    None | Some("front") => 1,
                    Some("back") => -1,
                    Some("on") => 0,
                    Some(autre) => {
                        return Err(refus(format!(
                            "plane.side vaut « {autre} » : front (du côté de la normale), back ou on"
                        )));
                    }
                };
                Box::new(move |p| {
                    let d = geo::scalaire(geo::moins(p, point), n);
                    match cote {
                        1 => d >= -tol,
                        -1 => d <= tol,
                        _ => d.abs() <= tol,
                    }
                })
            }
            _ => return Ok(None),
        }))
    }

    fn faces_des_aretes(&self, aretes: &BTreeSet<Arete>) -> Vec<bool> {
        self.m
            .faces
            .iter()
            .map(|f| f.aretes().any(|(a, b)| aretes.contains(&arete(a, b))))
            .collect()
    }

    fn aretes_des_faces(&self, faces: &[bool]) -> BTreeSet<Arete> {
        self.m
            .faces
            .iter()
            .enumerate()
            .filter(|(i, _)| faces[*i])
            .flat_map(|(_, f)| f.aretes().map(|(a, b)| arete(a, b)).collect::<Vec<_>>())
            .collect()
    }

    fn sommets_des_faces(&self, faces: &[bool]) -> Vec<bool> {
        let mut s = vec![false; self.m.positions.len()];
        self.m
            .faces
            .iter()
            .enumerate()
            .filter(|(i, _)| faces[*i])
            .for_each(|(_, f)| f.sommets.iter().for_each(|v| s[*v as usize] = true));
        s
    }

    fn sommets_des_aretes(&self, aretes: &BTreeSet<Arete>) -> Vec<bool> {
        let mut s = vec![false; self.m.positions.len()];
        aretes.iter().for_each(|(a, b)| {
            s[*a as usize] = true;
            s[*b as usize] = true;
        });
        s
    }

    /// Juge un sélecteur dans un domaine. Les deux autres domaines du `Choix` restent vides.
    pub fn juger(&self, sel: &Value, domaine: Domaine) -> Res<Choix> {
        let m = self.m;
        let (nf, ns) = (m.faces.len(), m.positions.len());
        let mut faces = vec![domaine == Domaine::Faces; nf];
        let mut sommets = vec![domaine == Domaine::Sommets; ns];
        let mut aretes: BTreeSet<Arete> = if domaine == Domaine::Aretes {
            self.aretes.iter().copied().collect()
        } else {
            BTreeSet::new()
        };
        let objet = match sel {
            Value::String(s) if s == "all" => {
                return Ok(Choix {
                    faces,
                    sommets,
                    aretes,
                });
            }
            Value::String(s) if s == "last" => &serde_json::json!({"last": true}),
            Value::Object(_) => sel,
            autre => {
                return Err(refus(format!(
                    "{autre} n'est pas un sélecteur : \"all\", \"last\", ou un objet de critères ({})",
                    CRITERES.join(", ")
                )));
            }
        };
        let retenir_faces = |faces: &mut Vec<bool>,
                             sommets: &mut Vec<bool>,
                             aretes: &mut BTreeSet<Arete>,
                             f: &[bool]| match domaine {
            Domaine::Faces => faces.iter_mut().zip(f).for_each(|(a, b)| *a &= *b),
            Domaine::Aretes => {
                let e = self.aretes_des_faces(f);
                aretes.retain(|x| e.contains(x));
            }
            Domaine::Sommets => sommets
                .iter_mut()
                .zip(self.sommets_des_faces(f))
                .for_each(|(a, b)| *a &= b),
        };
        let retenir_aretes = |faces: &mut Vec<bool>,
                              sommets: &mut Vec<bool>,
                              aretes: &mut BTreeSet<Arete>,
                              e: &BTreeSet<Arete>| match domaine {
            Domaine::Faces => faces
                .iter_mut()
                .zip(self.faces_des_aretes(e))
                .for_each(|(a, b)| *a &= b),
            Domaine::Aretes => aretes.retain(|x| e.contains(x)),
            Domaine::Sommets => sommets
                .iter_mut()
                .zip(self.sommets_des_aretes(e))
                .for_each(|(a, b)| *a &= b),
        };
        let mut pourtour: Option<Vec<bool>> = None;
        for (cle, v) in objet.as_object().into_iter().flatten() {
            if let Some(dedans) = self.lieu(cle, v)? {
                match domaine {
                    Domaine::Faces => (0..nf).for_each(|f| faces[f] &= dedans(m.centre(f))),
                    Domaine::Aretes => aretes.retain(|e| dedans(self.milieu(*e))),
                    Domaine::Sommets => (0..ns).for_each(|s| sommets[s] &= dedans(m.positions[s])),
                }
            } else if let Some(f) = self.critere_de_face(cle, v)? {
                pourtour = Some(match pourtour {
                    None => f.clone(),
                    Some(p) => p.iter().zip(&f).map(|(a, b)| *a && *b).collect(),
                });
                retenir_faces(&mut faces, &mut sommets, &mut aretes, &f);
            } else if let Some(e) = self.critere_d_arete(cle, v)? {
                retenir_aretes(&mut faces, &mut sommets, &mut aretes, &e);
            } else {
                match cle.as_str() {
                    "vertex" => {
                        let s =
                            self.plus_proche("vertex", (0..ns).map(|s| (s, m.positions[s])), v)?;
                        match domaine {
                            Domaine::Faces => (0..nf)
                                .for_each(|f| faces[f] &= m.faces[f].sommets.contains(&(s as u32))),
                            Domaine::Aretes => {
                                aretes.retain(|e| e.0 as usize == s || e.1 as usize == s)
                            }
                            Domaine::Sommets => (0..ns).for_each(|x| sommets[x] &= x == s),
                        }
                    }
                    "all" => {}
                    "any" => {
                        let liste = v.as_array().filter(|l| !l.is_empty()).ok_or_else(|| {
                            refus("« any » attend une liste de sélecteurs".into())
                        })?;
                        let mut union = Choix {
                            faces: vec![false; nf],
                            sommets: vec![false; ns],
                            aretes: BTreeSet::new(),
                        };
                        for s in liste {
                            let c = self.juger(s, domaine)?;
                            union
                                .faces
                                .iter_mut()
                                .zip(c.faces)
                                .for_each(|(a, b)| *a |= b);
                            union
                                .sommets
                                .iter_mut()
                                .zip(c.sommets)
                                .for_each(|(a, b)| *a |= b);
                            union.aretes.extend(c.aretes);
                        }
                        faces.iter_mut().zip(union.faces).for_each(|(a, b)| *a &= b);
                        sommets
                            .iter_mut()
                            .zip(union.sommets)
                            .for_each(|(a, b)| *a &= b);
                        aretes.retain(|e| union.aretes.contains(e));
                    }
                    "not" => {
                        let c = self.juger(v, domaine)?;
                        faces.iter_mut().zip(c.faces).for_each(|(a, b)| *a &= !b);
                        sommets
                            .iter_mut()
                            .zip(c.sommets)
                            .for_each(|(a, b)| *a &= !b);
                        aretes.retain(|e| !c.aretes.contains(e));
                    }
                    "rim" | "grow" | "shrink" => {}
                    autre => {
                        return Err(refus(format!(
                            "critère « {autre} » inconnu (critères : {})",
                            CRITERES.join(", ")
                        )));
                    }
                }
            }
        }
        if objet.get("rim").and_then(Value::as_bool) == Some(true) && domaine == Domaine::Aretes {
            // Le pourtour de la région de faces : les arêtes qui n'ont qu'une face retenue.
            let region = match pourtour {
                Some(p) => p,
                None => return Err(refus("« rim » demande un critère de face (normal, tag, island, last…) : il garde le pourtour de cette région".into())),
            };
            aretes.retain(|e| {
                self.faces_d_une_arete(*e)
                    .iter()
                    .flatten()
                    .filter(|f| region[**f])
                    .count()
                    == 1
            });
        }
        let entier = |cle: &str| -> Res<usize> {
            match objet.get(cle) {
                None => Ok(0),
                Some(v) => v
                    .as_u64()
                    .filter(|n| *n <= 64)
                    .map(|n| n as usize)
                    .ok_or_else(|| refus(format!("« {cle} » attend un entier de 0 à 64"))),
            }
        };
        let (grandir, reduire) = (entier("grow")?, entier("shrink")?);
        let mut choix = Choix {
            faces,
            sommets,
            aretes,
        };
        for (fois, inverse) in [(grandir, false), (reduire, true)] {
            for _ in 0..fois {
                self.etendre(&mut choix, domaine, inverse);
            }
        }
        Ok(choix)
    }

    /// Agrandit d'un cran (ou réduit, si `inverse` : agrandit le complément).
    fn etendre(&self, c: &mut Choix, domaine: Domaine, inverse: bool) {
        let m = self.m;
        match domaine {
            Domaine::Faces => {
                let mut touche = vec![false; m.positions.len()];
                m.faces
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| c.faces[*i] != inverse)
                    .for_each(|(_, f)| f.sommets.iter().for_each(|s| touche[*s as usize] = true));
                for (i, f) in m.faces.iter().enumerate() {
                    if f.sommets.iter().any(|s| touche[*s as usize]) {
                        c.faces[i] = !inverse;
                    }
                }
            }
            Domaine::Sommets => {
                let avant = c.sommets.clone();
                for (a, b) in &self.aretes {
                    for (x, y) in [(*a as usize, *b as usize), (*b as usize, *a as usize)] {
                        if avant[x] != inverse {
                            c.sommets[y] = !inverse;
                        }
                    }
                }
            }
            Domaine::Aretes => {
                let mut touche = vec![false; m.positions.len()];
                for e in &self.aretes {
                    if c.aretes.contains(e) != inverse {
                        touche[e.0 as usize] = true;
                        touche[e.1 as usize] = true;
                    }
                }
                for e in &self.aretes {
                    if touche[e.0 as usize] || touche[e.1 as usize] {
                        if inverse {
                            c.aretes.remove(e);
                        } else {
                            c.aretes.insert(*e);
                        }
                    }
                }
            }
        }
    }

    /// Ce que le maillage est, pour un refus qui aide : comptes et boîte.
    pub fn portrait(&self) -> String {
        let (min, max) = self.m.boite();
        format!(
            "le maillage a {} faces, {} arêtes, {} sommets, boîte de {} à {}",
            self.m.faces.len(),
            self.aretes.len(),
            self.m.positions.len(),
            crate::poly::dit(min),
            crate::poly::dit(max)
        )
    }

    /// Les faces retenues, au moins une ; `defaut` si l'opération n'a pas de `select`.
    pub fn faces(&self, sel: Option<&Value>, op: &str) -> Res<Vec<bool>> {
        let sel = sel.ok_or_else(|| Erreur::de(Code::Selection, format!("{op} : « select » attendu — les faces visées (\"all\", \"last\", ou des critères : {})", CRITERES.join(", "))))?;
        let c = self.juger(sel, Domaine::Faces)?;
        if !c.faces.contains(&true) {
            return Err(Erreur::de(
                Code::Selection,
                format!(
                    "{op} : la sélection {sel} ne retient aucune face ({}). Élargis le critère, ou vérifie le repère : les coordonnées sont celles du maillage (local)",
                    self.portrait()
                ),
            ));
        }
        Ok(c.faces)
    }

    pub fn aretes(&self, sel: Option<&Value>, op: &str) -> Res<BTreeSet<Arete>> {
        let sel = sel.ok_or_else(|| Erreur::de(Code::Selection, format!("{op} : « select » attendu — les arêtes visées (sharp, boundary, edge, loop, ou les arêtes des faces d'un critère de face ; rim: true pour leur pourtour)")))?;
        let c = self.juger(sel, Domaine::Aretes)?;
        if c.aretes.is_empty() {
            return Err(Erreur::de(
                Code::Selection,
                format!(
                    "{op} : la sélection {sel} ne retient aucune arête ({}). Élargis le critère",
                    self.portrait()
                ),
            ));
        }
        Ok(c.aretes)
    }

    /// Les sommets retenus ; sans `select`, tous.
    pub fn sommets(&self, sel: Option<&Value>, op: &str) -> Res<Vec<bool>> {
        let Some(sel) = sel else {
            return Ok(vec![true; self.m.positions.len()]);
        };
        let c = self.juger(sel, Domaine::Sommets)?;
        if !c.sommets.contains(&true) {
            return Err(Erreur::de(
                Code::Selection,
                format!(
                    "{op} : la sélection {sel} ne retient aucun sommet ({}). Élargis le critère",
                    self.portrait()
                ),
            ));
        }
        Ok(c.sommets)
    }
}
