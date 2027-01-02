//! Le noyau de modélisation polygonale (maillages à faces polygonales, pile d'opérations JSON).
//!
//! Porté tel quel (sémantiques, paramètres et formats JSON identiques) du crate `modelage` de
//! this-game (organisation this-rs, `crates/modelage`, origin/main), pour que le moteur soit
//! l'unique source d'édition de maillage. Les identifiants restent en français comme à
//! l'origine : le diff de migration côté this-game se réduit à un changement de dépendance.
//! Les plafonds sont ceux du moteur ([`crate::Limits`]) et les erreurs se convertissent en
//! [`crate::Error`] ([`Erreur::kind`]).
//!
//! Pur : aucune entrée-sortie, aucun état global, aucune horloge. Un maillage indexé à faces
//! polygonales (triangles, quads, n-gones) entre, une pile d'opérations s'applique, un maillage
//! valide sort — ou une [`Erreur`] typée dont le motif dit quoi corriger. Tout est déterministe
//! (aucune table de hachage n'est parcourue) et borné par des [`Plafonds`] reçus en paramètre.
//!
//! - [`appliquer`] joue une pile d'opérations JSON (`[{op, select?, …}, …]`) : tout ou rien.
//! - Chaque famille a son module, utilisable directement : [`primitives`], [`construction`],
//!   [`biseau`], [`surface`], [`decimation`], [`booleens`], [`uv`], [`deformations`].
//! - [`selection`] : les sélecteurs déclaratifs (boîte, sphère, plan, normale, îlot, boucle…).
//!
//! Conventions : mètres, y vers le haut, faces en sens trigonométrique vues de dehors.

pub mod args;
pub mod attrs;
pub mod biseau;
pub mod booleens;
pub mod construction;
pub mod decimation;
pub mod deformations;
pub mod extra;
pub mod geo;
pub mod knife;
pub mod metric_uv;
pub mod normals;
pub mod pile;
pub mod primitives;
pub mod remesh;
pub mod sculpt;
pub mod selection;
pub mod shrinkwrap;
pub mod surface;
pub mod symmetry;
pub mod transfer;
pub mod tri;
pub mod uv;

use geo::V;
use std::collections::{BTreeMap, HashMap};

pub use pile::{OPERATIONS, Rendu, appliquer, operations};

pub type Uv = [f64; 2];
/// Une arête non orientée : (plus petit indice, plus grand indice).
pub type Arete = (u32, u32);

/// La marque des faces produites par la dernière opération (`select: "last"`).
pub const DERNIER: u32 = 1 << 31;
/// Une arête vive à tous les niveaux de subdivision.
pub const VIVE_INFINIE: u8 = 255;
/// Les coordonnées restent dans la boîte que le document admet.
pub const BORNE: f64 = 1000.0;

#[derive(Clone, Debug, PartialEq)]
pub struct Face {
    pub sommets: Vec<u32>,
    /// Un uv par coin, ou rien.
    pub uv: Option<Vec<Uv>>,
    pub matiere: u16,
    /// Les étiquettes de la face (bits 0 à 30 : étiquettes nommées ; bit 31 : [`DERNIER`]).
    pub marques: u32,
}

impl Face {
    pub fn de(sommets: Vec<u32>) -> Self {
        Self {
            sommets,
            uv: None,
            matiere: 0,
            marques: 0,
        }
    }

    /// Une face de mêmes attributs (matière, marques) sur d'autres sommets, sans uv.
    pub fn comme(&self, sommets: Vec<u32>) -> Self {
        Self {
            sommets,
            uv: None,
            matiere: self.matiere,
            marques: self.marques,
        }
    }

    /// Les arêtes orientées de la face, dans l'ordre.
    pub fn aretes(&self) -> impl Iterator<Item = (u32, u32)> + '_ {
        let n = self.sommets.len();
        (0..n).map(move |i| (self.sommets[i], self.sommets[(i + 1) % n]))
    }
}

pub fn arete(a: u32, b: u32) -> Arete {
    (a.min(b), a.max(b))
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Maillage {
    pub positions: Vec<V>,
    pub faces: Vec<Face>,
    /// Les arêtes marquées vives : netteté de 1 à 254 (niveaux de subdivision pendant lesquels
    /// l'arête reste vive) ou [`VIVE_INFINIE`]. Elles coupent aussi le lissage des normales.
    pub vives: BTreeMap<Arete, u8>,
    /// Couleurs, groupes de sommets, formes, normales figées (voir [`attrs`]).
    pub attrs: attrs::Attributes,
}

/// Ce qu'un maillage peut peser au plus : `max_vertices` sommets, `max_faces` triangles.
/// Même type que les plafonds des opérations triangulaires du moteur (dédoublonné).
pub use crate::Limits as Plafonds;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    /// Le maillage (ou le résultat) n'a ni sommet ni face.
    Vide,
    /// Un plafond de sommets ou de triangles serait dépassé.
    Plafond,
    /// Un paramètre manque, est inconnu ou hors bornes.
    Parametre,
    /// La sélection ne désigne rien, ou pas ce que l'opération demande.
    Selection,
    /// Le maillage n'est pas une variété orientée (arête à trois faces, sens contraires).
    NonVariete,
    /// Un volume fermé était attendu.
    NonFerme,
    /// Une face dégénérée, un indice ou une coordonnée hors bornes.
    Degenere,
    /// Un booléen n'a pas pu rendre un volume étanche.
    Booleen,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Erreur {
    pub code: Code,
    /// Le motif, chiffré, en français : ce qui ne va pas et quoi changer.
    pub motif: String,
}

impl Erreur {
    pub fn de(code: Code, motif: impl Into<String>) -> Self {
        Self {
            code,
            motif: motif.into(),
        }
    }
}

impl Erreur {
    /// L'erreur équivalente du modèle d'erreurs du moteur (`crate::Error`).
    pub fn kind(&self) -> crate::Error {
        use crate::Error as E;
        match self.code {
            Code::Vide => E::Empty,
            Code::Plafond => E::Budget,
            Code::Parametre => E::Parameter,
            Code::Selection => E::Selection,
            Code::NonVariete => E::NonManifoldEdge,
            Code::NonFerme => E::NotClosed,
            Code::Degenere => E::DegenerateFace,
            Code::Booleen => E::Boolean,
        }
    }
}

impl From<crate::Error> for Erreur {
    fn from(e: crate::Error) -> Self {
        use crate::Error as E;
        let code = match e {
            E::Empty => Code::Vide,
            E::Budget => Code::Plafond,
            E::Parameter | E::InvalidBrush | E::InvalidCrease => Code::Parametre,
            E::Selection => Code::Selection,
            E::NonManifoldEdge
            | E::NonManifoldVertex
            | E::InconsistentWinding
            | E::DuplicateFace => Code::NonVariete,
            E::NotClosed => Code::NonFerme,
            E::Boolean => Code::Booleen,
            _ => Code::Degenere,
        };
        Erreur::de(code, format!("{e}"))
    }
}

impl std::error::Error for Erreur {}

impl std::fmt::Display for Erreur {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.motif)
    }
}

pub type Res<T> = Result<T, Erreur>;

/// Les demi-arêtes d'un maillage : pour chaque arête orientée, la face qui la porte. La table
/// ne sert qu'à chercher, jamais à énumérer (le déterminisme tient à l'ordre des faces).
pub struct Topo {
    demi: HashMap<(u32, u32), u32>,
}

impl Topo {
    /// La face qui porte l'arête orientée `a → b`.
    pub fn face(&self, a: u32, b: u32) -> Option<usize> {
        self.demi.get(&(a, b)).map(|f| *f as usize)
    }

    /// L'arête `a → b` (portée par une face) est-elle un bord : aucune face en face ?
    pub fn bord(&self, a: u32, b: u32) -> bool {
        !self.demi.contains_key(&(b, a))
    }
}

impl Maillage {
    pub fn points(&self, f: &Face) -> Vec<V> {
        f.sommets
            .iter()
            .map(|s| self.positions[*s as usize])
            .collect()
    }

    /// La normale unitaire d'une face (zéro si elle est dégénérée).
    pub fn normale(&self, f: usize) -> V {
        geo::unite(geo::newell(&self.points(&self.faces[f])))
    }

    /// La normale de Newell d'une face : sa direction, de longueur deux fois son aire.
    pub fn normale_aire(&self, f: usize) -> V {
        geo::newell(&self.points(&self.faces[f]))
    }

    pub fn centre(&self, f: usize) -> V {
        geo::centre(&self.points(&self.faces[f]))
    }

    pub fn triangles(&self) -> usize {
        self.faces
            .iter()
            .map(|f| f.sommets.len().saturating_sub(2))
            .sum()
    }

    /// Les demi-arêtes, ou l'arête fautive : portée deux fois dans le même sens (deux faces
    /// voisines tournent en sens contraires, ou l'arête porte plus de deux faces).
    pub fn topo(&self) -> Res<Topo> {
        let mut demi = HashMap::with_capacity(self.faces.len() * 4);
        for (i, f) in self.faces.iter().enumerate() {
            for (a, b) in f.aretes() {
                if let Some(autre) = demi.insert((a, b), i as u32) {
                    return Err(Erreur::de(
                        Code::NonVariete,
                        format!(
                            "le maillage n'est pas une variété orientée : l'arête {} → {} (de {} à {}) est parcourue dans le même sens par les faces n° {autre} et n° {i} — plus de deux faces sur une arête, ou deux faces voisines en sens contraires. Répare avec {{op: \"orient\"}} (sens des faces) ou {{op: \"weld\"}} puis retire la face en trop ({{op: \"delete\"}})",
                            a,
                            b,
                            dit(self.positions[a as usize]),
                            dit(self.positions[b as usize])
                        ),
                    ));
                }
            }
        }
        Ok(Topo { demi })
    }

    /// Les demi-arêtes sans exigence de variété : en cas de doublon, la dernière face gagne.
    pub fn topo_tolerante(&self) -> Topo {
        let mut demi = HashMap::with_capacity(self.faces.len() * 4);
        for (i, f) in self.faces.iter().enumerate() {
            for cle in f.aretes() {
                demi.insert(cle, i as u32);
            }
        }
        Topo { demi }
    }

    /// Les arêtes de bord, orientées comme la face qui les porte, dans l'ordre des faces.
    pub fn bords(&self, topo: &Topo) -> Vec<(u32, u32)> {
        self.faces
            .iter()
            .flat_map(|f| f.aretes().collect::<Vec<_>>())
            .filter(|(a, b)| topo.bord(*a, *b))
            .collect()
    }

    /// Les arêtes non orientées, triées.
    pub fn aretes(&self) -> Vec<Arete> {
        let mut liste: Vec<Arete> = self
            .faces
            .iter()
            .flat_map(|f| f.aretes().map(|(a, b)| arete(a, b)).collect::<Vec<_>>())
            .collect();
        liste.sort_unstable();
        liste.dedup();
        liste
    }

    /// Vérifie que le maillage est écrit correctement et tient dans les plafonds : indices,
    /// coordonnées finies et bornées, faces d'au moins trois sommets distincts et d'aire non
    /// nulle, variété orientée (au plus une face par arête orientée).
    pub fn valider(&self, plafonds: Plafonds) -> Res<()> {
        if self.positions.is_empty() || self.faces.is_empty() {
            return Err(Erreur::de(Code::Vide, "le maillage n'a ni sommet ni face"));
        }
        self.dans(plafonds)?;
        if let Some(i) = self
            .positions
            .iter()
            .position(|p| p.iter().any(|x| !x.is_finite() || x.abs() > BORNE))
        {
            return Err(Erreur::de(
                Code::Degenere,
                format!(
                    "le sommet n° {i} sort des bornes ({} m autour de l'origine du maillage) ou n'est pas un nombre : réduis les dimensions ou les déplacements",
                    BORNE
                ),
            ));
        }
        for (i, f) in self.faces.iter().enumerate() {
            let n = f.sommets.len();
            if n < 3
                || f.sommets
                    .iter()
                    .any(|s| *s as usize >= self.positions.len())
            {
                return Err(Erreur::de(
                    Code::Degenere,
                    format!(
                        "la face n° {i} est mal écrite ({n} sommets, indices {:?} pour {} sommets)",
                        f.sommets,
                        self.positions.len()
                    ),
                ));
            }
            if (0..n).any(|a| (a + 1..n).any(|b| f.sommets[a] == f.sommets[b])) {
                return Err(Erreur::de(
                    Code::Degenere,
                    format!(
                        "la face n° {i} repasse par le même sommet ({:?})",
                        f.sommets
                    ),
                ));
            }
            if f.uv
                .as_ref()
                .is_some_and(|uv| uv.len() != n || uv.iter().flatten().any(|x| !x.is_finite()))
            {
                return Err(Erreur::de(
                    Code::Degenere,
                    format!("la face n° {i} porte des uv mal écrits"),
                ));
            }
            if geo::norme(self.normale_aire(i)) < 1e-14 {
                return Err(Erreur::de(
                    Code::Degenere,
                    format!(
                        "la face n° {i} est d'aire nulle (sommets {:?}, autour de {}) : soude ({{op: \"weld\"}}) ou retire-la",
                        f.sommets,
                        dit(self.centre(i))
                    ),
                ));
            }
        }
        self.topo()?;
        self.sommets_pinces()
    }

    /// Refuse un sommet dont les faces ne forment pas un seul éventail (deux pointes qui se
    /// touchent par un sommet) : même règle que `NonManifoldVertex` des opérations triangulaires.
    fn sommets_pinces(&self) -> Res<()> {
        let mut autour: Vec<Vec<(usize, [u32; 2])>> = vec![Vec::new(); self.positions.len()];
        for (i, f) in self.faces.iter().enumerate() {
            let n = f.sommets.len();
            for (k, s) in f.sommets.iter().enumerate() {
                autour[*s as usize].push((i, [f.sommets[(k + n - 1) % n], f.sommets[(k + 1) % n]]));
            }
        }
        for (v, faces) in autour.iter().enumerate() {
            if faces.len() < 2 {
                continue;
            }
            let mut parent: Vec<usize> = (0..faces.len()).collect();
            fn racine(p: &mut [usize], mut x: usize) -> usize {
                while p[x] != x {
                    p[x] = p[p[x]];
                    x = p[x];
                }
                x
            }
            let mut par_voisin: HashMap<u32, usize> = HashMap::new();
            for (k, (_, voisins)) in faces.iter().enumerate() {
                for x in voisins {
                    match par_voisin.get(x) {
                        Some(&autre) => {
                            let (a, b) = (racine(&mut parent, k), racine(&mut parent, autre));
                            parent[a] = b;
                        }
                        None => {
                            par_voisin.insert(*x, k);
                        }
                    }
                }
            }
            let zones = (0..faces.len())
                .filter(|k| racine(&mut parent, *k) == *k)
                .count();
            if zones > 1 {
                return Err(Erreur::de(
                    Code::NonVariete,
                    format!(
                        "le sommet n° {v} (autour de {}) est pincé : ses {} faces forment {zones} éventails séparés — deux pointes se touchent par un sommet. Sépare-les ({{op: \"weld\"}} avec une distance plus petite) ou retire le sommet commun",
                        dit(self.positions[v]),
                        faces.len()
                    ),
                ));
            }
        }
        Ok(())
    }

    /// Le maillage tient-il dans les plafonds ?
    pub fn dans(&self, plafonds: Plafonds) -> Res<()> {
        let (s, t) = (self.positions.len(), self.triangles());
        if s > plafonds.max_vertices || t > plafonds.max_faces {
            return Err(Erreur::de(
                Code::Plafond,
                format!(
                    "le maillage pèserait {s} sommets et {t} triangles, plafond {} sommets et {} triangles",
                    plafonds.max_vertices, plafonds.max_faces
                ),
            ));
        }
        Ok(())
    }

    /// Fermé : chaque arête porte exactement deux faces. Rend le nombre d'arêtes de bord.
    pub fn ouvertures(&self) -> Res<usize> {
        let topo = self.topo()?;
        Ok(self.bords(&topo).len())
    }

    /// Retire les sommets qu'aucune face n'utilise, et les arêtes vives qui n'existent plus.
    pub fn compacter(&mut self) {
        let mut rang = vec![u32::MAX; self.positions.len()];
        let mut positions = Vec::with_capacity(self.positions.len());
        for f in &mut self.faces {
            for s in &mut f.sommets {
                if rang[*s as usize] == u32::MAX {
                    rang[*s as usize] = positions.len() as u32;
                    positions.push(self.positions[*s as usize]);
                }
                *s = rang[*s as usize];
            }
        }
        self.positions = positions;
        let existantes = self.aretes();
        let vives = std::mem::take(&mut self.vives);
        self.vives = vives
            .into_iter()
            .filter(|((a, b), _)| rang[*a as usize] != u32::MAX && rang[*b as usize] != u32::MAX)
            .map(|((a, b), n)| (arete(rang[a as usize], rang[b as usize]), n))
            .filter(|(e, _)| existantes.binary_search(e).is_ok())
            .collect();
    }

    /// Les normales par sommet, pondérées par l'aire, sur les faces retenues (toutes si `None`).
    pub fn normales_des_sommets(&self, faces: Option<&[bool]>) -> Vec<V> {
        let mut n = vec![[0.0; 3]; self.positions.len()];
        for (i, f) in self.faces.iter().enumerate() {
            if faces.is_some_and(|sel| !sel[i]) {
                continue;
            }
            let nf = self.normale_aire(i);
            for s in &f.sommets {
                n[*s as usize] = geo::plus(n[*s as usize], nf);
            }
        }
        n.into_iter().map(geo::unite).collect()
    }

    /// Le volume orienté (positif si les faces regardent dehors) ; n'a de sens que fermé.
    pub fn volume(&self) -> f64 {
        let mut v = 0.0;
        for f in &self.faces {
            let p = self.points(f);
            for i in 1..p.len() - 1 {
                v += geo::scalaire(p[0], geo::vectoriel(p[i], p[i + 1]));
            }
        }
        v / 6.0
    }

    pub fn boite(&self) -> (V, V) {
        geo::boite(self.positions.iter().copied())
    }

    /// Ajoute les sommets et les faces d'un autre maillage (un îlot de plus).
    pub fn ajouter(&mut self, autre: Maillage) {
        let base = self.positions.len() as u32;
        self.positions.extend(autre.positions);
        self.faces.extend(autre.faces.into_iter().map(|mut f| {
            f.sommets.iter_mut().for_each(|s| *s += base);
            f
        }));
        self.vives.extend(
            autre
                .vives
                .into_iter()
                .map(|((a, b), n)| ((a + base, b + base), n)),
        );
    }

    /// Retire la marque `DERNIER` de toutes les faces.
    pub fn oublier_le_dernier(&mut self) {
        self.faces.iter_mut().for_each(|f| f.marques &= !DERNIER);
    }

    pub fn sans_uv(&mut self) {
        self.faces.iter_mut().for_each(|f| f.uv = None);
    }
}

/// Un nombre dit au dixième de millimètre.
pub fn net(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0 + 0.0
}

pub fn dit(p: V) -> String {
    format!("[{}, {}, {}]", net(p[0]), net(p[1]), net(p[2]))
}
