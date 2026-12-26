//! La pile d'opérations : `[{op, select?, …}, …]`, appliquée en entier ou pas du tout.

use crate::poly::args::Args;
use crate::poly::construction::{self, Extrusion, Garder};
use crate::poly::geo::{self, V};
use crate::poly::selection::Vue;
use crate::poly::{Code, DERNIER, Erreur, Maillage, Plafonds, Res, VIVE_INFINIE};
use crate::poly::{biseau, booleens, decimation, deformations, primitives, surface, uv};
use serde_json::Value;
use std::collections::BTreeMap;

/// Les opérations : nom, famille, champs admis, et ce qu'elle fait en une ligne.
pub const OPERATIONS: &[(&str, &str, &[&str], &str)] = &[
    (
        "box",
        "forme",
        &["size", "segments", "at", "rotate"],
        "boîte centrée ; size: nombre ou [x, y, z] ; segments: entier ou [i, j, k] (des quads à subdiviser)",
    ),
    (
        "grid",
        "forme",
        &["size", "segments", "at", "rotate"],
        "nappe horizontale tournée vers +y ; size: [x, z] ; segments: [i, j]",
    ),
    (
        "cylinder",
        "forme",
        &[
            "radius",
            "radius_top",
            "height",
            "segments",
            "rings",
            "cap",
            "at",
            "rotate",
        ],
        "cylindre d'axe y, centré ; radius_top: 0 pour un cône ; cap: false le laisse ouvert",
    ),
    (
        "sphere",
        "forme",
        &["radius", "segments", "rings", "at", "rotate"],
        "sphère en méridiens (segments) et parallèles (rings)",
    ),
    (
        "torus",
        "forme",
        &["radius", "tube", "segments", "sides", "at", "rotate"],
        "tore d'axe y : rayon de l'anneau, rayon du tube",
    ),
    (
        "lathe",
        "forme",
        &[
            "profile", "segments", "angle", "closed", "cap", "at", "rotate",
        ],
        "révolution autour de y d'un profil [[rayon, y], …] donné de bas en haut (rayon 0 = sur l'axe) ; angle < 360 : partielle ; closed: profil en boucle ; cap: bouche les bouts",
    ),
    (
        "sweep",
        "forme",
        &[
            "profile", "radius", "sides", "path", "scale", "taper", "twist", "closed", "cap", "at",
            "rotate",
        ],
        "balayage le long de path [[x, y, z], …] d'un profil fermé [[x, y], …] (ou d'un cercle : radius, sides) ; scale: une échelle par point de path, ou taper: échelle au bout ; twist: degrés de vrille ; closed: chemin en boucle",
    ),
    (
        "loft",
        "forme",
        &["profiles", "closed", "cap", "at", "rotate"],
        "peau tendue entre des profils [[[x, y, z], …], …] de même nombre de points, dans l'ordre",
    ),
    (
        "prism",
        "forme",
        &["points", "depth", "plane", "at", "rotate"],
        "contour plan [[u, v], …] épaissi de depth le long du troisième axe ; plane: xy (défaut : un pignon, un toit), xz (un plan de sol), zy",
    ),
    (
        "transform",
        "pose",
        &["select", "translate", "rotate", "scale", "pivot"],
        "déplace, tourne (degrés XYZ), met à l'échelle les sommets retenus (tous par défaut) autour de pivot (défaut : centre de leur boîte)",
    ),
    (
        "extrude",
        "construction",
        &["select", "distance", "offset", "scale", "individual"],
        "extrude les faces : distance le long des normales, ou offset [x, y, z] ; scale resserre (0.5) ou évase le bout ; individual: chaque face pour elle-même",
    ),
    (
        "inset",
        "construction",
        &["select", "thickness", "depth", "individual"],
        "incruste : une face plus petite dans chaque région (thickness = largeur du cadre), depth l'enfonce (négatif) ou la sort",
    ),
    (
        "bevel",
        "construction",
        &["select", "width", "segments"],
        "biseaute des ARÊTES (select d'arêtes : sharp, loop, edge, ou les arêtes des faces d'un critère) ; segments > 1 arrondit",
    ),
    (
        "bevel_vertices",
        "construction",
        &["select", "width"],
        "biseaute des sommets : chaque pointe devient une facette",
    ),
    (
        "loop_cut",
        "construction",
        &["select", "cuts"],
        "coupe en boucle l'anneau de quads qui traverse chaque arête retenue (select: {edge: point}) ; cuts coupes régulières",
    ),
    (
        "cut",
        "construction",
        &["point", "normal", "keep", "fill"],
        "coupe par un plan ; keep: both (défaut), front (côté de la normale) ou back ; fill: bouche la section",
    ),
    (
        "bridge",
        "construction",
        &["select"],
        "coud deux boucles de bord (les deux bords ouverts par défaut)",
    ),
    (
        "fill",
        "construction",
        &["select", "fan"],
        "bouche les trous (tous par défaut) par un n-gone, ou un éventail de triangles (fan: true)",
    ),
    (
        "solidify",
        "construction",
        &["thickness", "outward"],
        "donne une épaisseur à une surface (vers l'intérieur ; outward: true vers l'extérieur) et ferme ses bords",
    ),
    (
        "mirror",
        "construction",
        &["axis", "at", "weld", "cut", "keep"],
        "reflète par le plan axis = at et soude sur le plan (weld : distance) ; cut: true coupe d'abord et ne garde qu'un côté (keep: positive | negative)",
    ),
    (
        "array",
        "construction",
        &["count", "offset", "axis", "angle", "center"],
        "répète : count exemplaires décalés de offset [x, y, z], ou tournés autour de axis (angle par pas, défaut 360 / count) par center",
    ),
    (
        "delete",
        "construction",
        &["select"],
        "retire des faces (ouvre un trou, à ponter ou boucher)",
    ),
    (
        "subdivide",
        "surface",
        &["levels", "smooth", "scheme"],
        "subdivision — scheme: catmull_clark (défaut ; lissante, des quads) | loop (triangles, Loop) | midpoint (triangles, milieu d'arête, garde la surface) ; smooth: false garde la forme (Catmull-Clark) ; les arêtes vives (crease) et les bords restent nets",
    ),
    (
        "crease",
        "surface",
        &["select", "sharpness"],
        "marque des arêtes vives : nettes à la subdivision et au rendu ; sharpness 1 à 10 = nombre de niveaux nets (défaut : toujours), 0 démarque",
    ),
    (
        "smooth",
        "surface",
        &["select", "iterations", "factor"],
        "lissage laplacien des sommets retenus (détend, arrondit, rétrécit un peu)",
    ),
    (
        "inflate",
        "surface",
        &["select", "distance"],
        "gonfle (ou creuse : négatif) le long des normales",
    ),
    (
        "flatten",
        "surface",
        &["select", "point", "normal"],
        "aplatit les sommets retenus sur un plan (donné, ou leur plan moyen)",
    ),
    (
        "weld",
        "surface",
        &["select", "distance"],
        "soude les sommets à moins de distance ; retire les faces écrasées et les cloisons doubles",
    ),
    (
        "merge",
        "surface",
        &["select"],
        "fusionne les sommets retenus en un seul, à leur centre",
    ),
    (
        "dissolve",
        "surface",
        &["select", "angle"],
        "dissout des arêtes (select), ou toutes celles dont les faces sont coplanaires à angle degrés près : moins de faces, même forme",
    ),
    ("triangulate", "surface", &["select"], "triangule les faces"),
    (
        "quads",
        "surface",
        &["angle"],
        "refait des quads à partir de paires de triangles (pli ≤ angle)",
    ),
    (
        "flip",
        "surface",
        &["select"],
        "retourne les faces retenues",
    ),
    (
        "orient",
        "surface",
        &[],
        "rend le sens des faces cohérent et les tourne vers dehors",
    ),
    (
        "decimate",
        "surface",
        &["ratio", "triangles"],
        "simplifie par effondrement d'arêtes (erreur quadrique) jusqu'à ratio × triangles, ou triangles au plus : un niveau de détail",
    ),
    (
        "boolean",
        "booleen",
        &["mode", "tool"],
        "mode: union | difference | intersection avec le volume que construit la pile tool: [ops] ; les deux doivent être fermés",
    ),
    (
        "uv",
        "uv",
        &[
            "mode", "axis", "scale", "fit", "angle", "margin", "select", "seams",
        ],
        "pose des uv — mode: box, planar, cylindrical, spherical, unwrap (îlots par angle, rangés ; seams: arêtes de couture en plus des arêtes vives) ; scale: uv par mètre ; fit: true ramène dans [0, 1]. À placer en FIN de pile",
    ),
    (
        "twist",
        "deformation",
        &["select", "axis", "angle"],
        "torsion autour de axis : 0 en bas, angle degrés en haut",
    ),
    (
        "bend",
        "deformation",
        &["select", "axis", "toward", "angle"],
        "courbe la longueur axis en un arc de angle degrés, vers l'axe toward",
    ),
    (
        "taper",
        "deformation",
        &["select", "axis", "start", "end"],
        "effile : l'échelle des deux autres axes va de start (bas) à end (haut)",
    ),
    (
        "spherify",
        "deformation",
        &["select", "factor"],
        "ramène vers l'ellipsoïde inscrit dans la boîte de la sélection (factor 1 : tout à fait) : une boîte découpée devient une boule en quads",
    ),
    (
        "lattice",
        "deformation",
        &["select", "offsets"],
        "treillis 2×2×2 : huit déplacements de coins [dx, dy, dz], rang x + 2y + 4z, interpolés",
    ),
    (
        "noise",
        "deformation",
        &[
            "select",
            "amplitude",
            "scale",
            "octaves",
            "seed",
            "direction",
        ],
        "déplacement par bruit déterministe (seed) : amplitude en mètres, motifs de scale mètres, le long des normales (ou de direction)",
    ),
    (
        "tag",
        "selection",
        &["select", "name"],
        "étiquette les faces retenues pour les reprendre plus loin dans la pile (select: {tag: name})",
    ),
    (
        "material",
        "selection",
        &["select", "slot"],
        "range les faces retenues dans un groupe de matière (select: {material: slot})",
    ),
];

/// Les opérations qui gardent l'indexation des sommets et des faces : les attributs (couleurs,
/// groupes, formes, normales figées) leur survivent, à condition que les comptes n'aient pas changé.
/// `subdivide` donne aux sommets nouveaux ce que sa règle leur donne pour place, et n'abandonne que
/// les normales figées. Les autres abandonnent tout (le journal le dit) : `transfer` le rend à la
/// surface refaite ; fixe les normales en fin de pile.
pub const CONSERVENT: &[&str] = &[
    "transform",
    "crease",
    "smooth",
    "inflate",
    "flatten",
    "twist",
    "bend",
    "taper",
    "spherify",
    "lattice",
    "noise",
    "tag",
    "material",
    "uv",
    "sculpt",
    "paint",
    "normals",
    "shrinkwrap",
    "symmetry",
    "symmetrize",
    "transfer",
];

/// Toutes les opérations de la pile : celles de `modelage` puis celles ajoutées par le moteur.
pub fn operations() -> impl Iterator<
    Item = &'static (
        &'static str,
        &'static str,
        &'static [&'static str],
        &'static str,
    ),
> {
    OPERATIONS.iter().chain(crate::poly::extra::NEW_OPS)
}

/// Ce qu'une pile rend : le maillage, et une ligne par opération.
#[derive(Debug)]
pub struct Rendu {
    pub maillage: Maillage,
    pub journal: Vec<String>,
}

pub(crate) struct Contexte {
    pub(crate) plafonds: Plafonds,
    pub(crate) etiquettes: BTreeMap<String, u32>,
    pub(crate) profondeur: usize,
    pub(crate) symmetry: crate::poly::symmetry::Symmetry,
    /// Le maillage tel qu'il était avant la dernière opération qui a fait perdre leurs attributs à ses sommets, quand un `transfer` suit.
    pub(crate) porteur: Option<Maillage>,
}

/// Applique la pile à `depart`. Tout ou rien : la première erreur arrête et dit son rang.
pub fn appliquer(depart: Maillage, ops: &[Value], plafonds: Plafonds) -> Res<Rendu> {
    let mut budget = crate::stack::MAX_OPS;
    borner_pile(ops, 0, &mut budget)?;
    jouer_la_pile(depart, ops, plafonds, 0)
}

/// Compte toute opération que le joueur de pile peut exécuter. Ne descend pas
/// au-delà de sa borne de profondeur : jouer_la_pile en donne déjà le refus.
/// Soustraire la taille dès l'entrée évite de parcourir une liste hors budget.
fn borner_pile(ops: &[Value], profondeur: usize, restant: &mut usize) -> Res<()> {
    *restant = restant.checked_sub(ops.len()).ok_or_else(|| {
        Erreur::de(
            Code::Plafond,
            format!(
                "pile : {} opérations au plus au total, outils booléens et cibles shrinkwrap inclus",
                crate::stack::MAX_OPS
            ),
        )
    })?;
    if profondeur < 2 {
        for op in ops {
            let champ = match op.get("op").and_then(Value::as_str) {
                Some("boolean") => "tool",
                Some("shrinkwrap") => "target",
                _ => continue,
            };
            if let Some(sous_pile) = op.get(champ).and_then(Value::as_array) {
                borner_pile(sous_pile, profondeur + 1, restant)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn jouer_la_pile(
    depart: Maillage,
    ops: &[Value],
    plafonds: Plafonds,
    profondeur: usize,
) -> Res<Rendu> {
    let mut m = depart;
    let mut ctx = Contexte {
        plafonds,
        etiquettes: BTreeMap::new(),
        profondeur,
        symmetry: Default::default(),
        porteur: None,
    };
    let mut journal = Vec::with_capacity(ops.len());
    if ops.is_empty() {
        return Err(Erreur::de(
            Code::Parametre,
            "ops : la pile est vide — au moins une opération",
        ));
    }
    let dernier_report = ops
        .iter()
        .rposition(|op| op.get("op").and_then(Value::as_str) == Some("transfer"));
    for (rang, op) in ops.iter().enumerate() {
        let nom = op
            .get("op")
            .and_then(Value::as_str)
            .unwrap_or("?")
            .to_owned();
        let situer = |e: Erreur| Erreur {
            code: e.code,
            motif: format!("ops[{rang}] — {}", e.motif),
        };
        let (sommets, faces) = (m.positions.len(), m.faces.len());
        let garde = CONSERVENT.contains(&nom.as_str());
        let (figees, porte) = (m.attrs.normals.is_some(), !m.attrs.of_points_is_empty());
        let avant = (porte && !garde && nom != "subdivide" && Some(rang) < dernier_report)
            .then(|| m.clone());
        let mut fait = jouer(&mut m, op, &mut ctx).map_err(situer)?;
        if nom == "subdivide" {
            if figees {
                fait.push_str(" (normales figées abandonnées : l'indexation a changé)");
            }
        } else if !m.attrs.is_empty()
            && !(garde && (sommets, faces) == (m.positions.len(), m.faces.len()))
        {
            m.attrs = Default::default();
            if avant.is_some() {
                ctx.porteur = avant;
            }
            fait.push_str(
                " (couleurs, groupes, formes et normales figées abandonnés : l'indexation a changé)",
            );
        }
        m.dans(plafonds).map_err(|e| situer(Erreur { code: e.code, motif: format!("{nom} : {} — allège (moins de segments, moins de niveaux, {{op: \"decimate\"}})", e.motif) }))?;
        journal.push(format!("{nom} : {fait}"));
    }
    m.valider(plafonds).map_err(|e| Erreur {
        code: e.code,
        motif: format!("à la fin de la pile, {}", e.motif),
    })?;
    Ok(Rendu {
        maillage: m,
        journal,
    })
}

fn select_seams<'a>(a: &Args<'a>) -> Option<&'a Value> {
    a.brut("seams")
}

fn refus(op: &str, motif: impl std::fmt::Display) -> Erreur {
    Erreur::de(Code::Parametre, format!("{op} : {motif}"))
}

/// `segments` : un entier pour tous les axes, ou une liste de `N` entiers.
fn decoupe<const N: usize>(a: &Args, max: usize) -> Res<[usize; N]> {
    match a.brut("segments") {
        None => Ok([1; N]),
        Some(Value::Array(l)) if l.len() == N => {
            let mut s = [1; N];
            for (i, v) in l.iter().enumerate() {
                s[i] = v
                    .as_u64()
                    .and_then(|x| usize::try_from(x).ok())
                    .filter(|x| (1..=max).contains(x))
                    .ok_or_else(|| refus(a.op, format!("segments : des entiers de 1 à {max}")))?;
            }
            Ok(s)
        }
        Some(v) => v
            .as_u64()
            .and_then(|x| usize::try_from(x).ok())
            .filter(|x| (1..=max).contains(x))
            .map(|x| [x; N])
            .ok_or_else(|| {
                refus(
                    a.op,
                    format!(
                        "segments vaut {v} : un entier de 1 à {max}, ou une liste de {N} entiers"
                    ),
                )
            }),
    }
}

fn jouer(m: &mut Maillage, op: &Value, ctx: &mut Contexte) -> Res<String> {
    let noms = || {
        OPERATIONS
            .iter()
            .chain(crate::poly::extra::NEW_OPS)
            .filter(|o| o.0 != "material")
            .map(|o| o.0)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let objet = op.as_object().ok_or_else(|| Erreur::de(Code::Parametre, format!("{op} n'est pas une opération : un objet {{op: nom, …}} est attendu (opérations : {})", noms())))?;
    let nom = objet.get("op").and_then(Value::as_str).ok_or_else(|| {
        Erreur::de(
            Code::Parametre,
            format!("« op » attendu : le nom de l'opération ({})", noms()),
        )
    })?;
    let Some(&(nom, famille, champs, aide)) = OPERATIONS
        .iter()
        .chain(crate::poly::extra::NEW_OPS)
        .find(|o| o.0 == nom)
    else {
        return Err(Erreur::de(
            Code::Parametre,
            format!(
                "l'opération « {nom} » n'existe pas (opérations : {})",
                noms()
            ),
        ));
    };
    if let Some(inconnu) = objet
        .keys()
        .find(|k| *k != "op" && !champs.contains(&k.as_str()))
    {
        return Err(refus(
            nom,
            format!(
                "champ « {inconnu} » inconnu (champs : {}). {nom} — {aide}",
                champs.join(", ")
            ),
        ));
    }
    let a = Args { op: nom, o: objet };
    if famille != "forme" && nom != "symmetry" && m.faces.is_empty() {
        return Err(refus(
            nom,
            "le maillage est vide — commence la pile par une forme (box, cylinder, sphere, lathe, sweep, loft, prism, grid, torus)",
        ));
    }
    let select = a.brut("select");
    if famille == "forme" {
        let mut neuf = forme(&a)?;
        let (place, tour) = (
            a.vec3("at", Some([0.0; 3]))?,
            a.vec3("rotate", Some([0.0; 3]))?,
        );
        neuf.positions
            .iter_mut()
            .for_each(|p| *p = geo::plus(geo::tourner(*p, tour), place));
        neuf.faces.iter_mut().for_each(|f| f.marques = DERNIER);
        let fait = format!(
            "{} faces, {} sommets",
            neuf.faces.len(),
            neuf.positions.len()
        );
        m.oublier_le_dernier();
        m.ajouter(neuf);
        return Ok(fait);
    }
    let etiquettes = ctx.etiquettes.clone();
    if let Some(fait) = crate::poly::extra::jouer(m, &a, ctx, &etiquettes)? {
        return Ok(fait);
    }
    Ok(match nom {
        "transform" => {
            let sel = Vue::de(m, &etiquettes).sommets(select, nom)?;
            let (deplace, tour, echelle) = (
                a.vec3("translate", Some([0.0; 3]))?,
                a.vec3("rotate", Some([0.0; 3]))?,
                a.taille("scale", Some([1.0; 3]), -1000.0, 1000.0)?,
            );
            let (min, max) = geo::boite(
                m.positions
                    .iter()
                    .zip(&sel)
                    .filter(|(_, s)| **s)
                    .map(|(p, _)| *p),
            );
            let pivot = a.vec3("pivot", Some(geo::entre(min, max, 0.5)))?;
            let place = |d: geo::V| {
                geo::tourner(
                    [d[0] * echelle[0], d[1] * echelle[1], d[2] * echelle[2]],
                    tour,
                )
            };
            for (p, _) in m.positions.iter_mut().zip(&sel).filter(|(_, s)| **s) {
                *p = geo::plus(geo::plus(pivot, place(geo::moins(*p, pivot))), deplace);
            }
            // Un déplacement tourne et grandit avec ce qu'il déplace.
            for forme in m.attrs.shapes.values_mut() {
                for (d, _) in forme.iter_mut().zip(&sel).filter(|(_, s)| **s) {
                    *d = place(*d);
                }
            }
            if echelle.iter().filter(|x| **x < 0.0).count() % 2 == 1 {
                // Une échelle négative sur un nombre impair d'axes retourne les faces : on les remet.
                let faces = Vue::de(m, &etiquettes)
                    .juger(
                        select.unwrap_or(&Value::String("all".into())),
                        crate::poly::selection::Domaine::Faces,
                    )?
                    .faces;
                surface::retourner(m, &faces);
            }
            format!("{} sommets", sel.iter().filter(|s| **s).count())
        }
        "extrude" | "inset" => {
            let sel = Vue::de(m, &etiquettes).faces(select, nom)?;
            let e = if nom == "extrude" {
                let decalage = if a.a("offset") {
                    Some(a.vec3("offset", None)?)
                } else {
                    None
                };
                let distance = a.nombre(
                    "distance",
                    if decalage.is_some() { Some(0.0) } else { None },
                    -1000.0,
                    1000.0,
                )?;
                Extrusion {
                    distance,
                    decalage,
                    echelle: a.nombre("scale", Some(1.0), 0.001, 1000.0)?,
                    retrait: 0.0,
                    individuel: a.oui("individual", false)?,
                }
            } else {
                Extrusion {
                    distance: a.nombre("depth", Some(0.0), -1000.0, 1000.0)?,
                    decalage: None,
                    echelle: 1.0,
                    retrait: a.nombre("thickness", None, 1e-6, 1000.0)?,
                    individuel: a.oui("individual", false)?,
                }
            };
            m.oublier_le_dernier();
            let flancs = construction::extruder(m, &sel, &e)?;
            format!(
                "{} faces, {flancs} flancs",
                sel.iter().filter(|s| **s).count()
            )
        }
        "bevel" | "bevel_vertices" => {
            let largeur = a.nombre("width", None, 1e-6, 1000.0)?;
            let bilan = if nom == "bevel" {
                let aretes = Vue::de(m, &etiquettes).aretes(select, nom)?;
                m.oublier_le_dernier();
                biseau::biseauter(
                    m,
                    &aretes,
                    &[],
                    largeur,
                    a.entier("segments", Some(1), 1, 16)?,
                )?
            } else {
                let sommets = Vue::de(m, &etiquettes).sommets(Some(select.ok_or_else(|| Erreur::de(Code::Selection, "bevel_vertices : « select » attendu — les sommets à biseauter (vertex: point, box, sphere…)"))?), nom)?;
                m.oublier_le_dernier();
                biseau::biseauter(m, &Default::default(), &sommets, largeur, 1)?
            };
            format!(
                "{} arêtes, {} sommets{}",
                bilan.aretes,
                bilan.sommets,
                if bilan.laisses > 0 {
                    format!(" ; {} laissés (ils touchent un bord ouvert)", bilan.laisses)
                } else {
                    String::new()
                }
            )
        }
        "loop_cut" => {
            let aretes = Vue::de(m, &etiquettes).aretes(select, nom)?;
            m.oublier_le_dernier();
            let quads =
                construction::couper_en_boucle(m, &aretes, a.entier("cuts", Some(1), 1, 64)?)?;
            m.sans_uv();
            format!("{quads} quads traversés")
        }
        "cut" => {
            let (point, normale) = (a.vec3("point", None)?, a.vec3("normal", None)?);
            if geo::unite(normale) == [0.0; 3] {
                return Err(refus(nom, "normal est nul"));
            }
            let garder = match a.choix("keep", Some("both"), &["both", "front", "back"])? {
                "front" => Garder::Devant,
                "back" => Garder::Derriere,
                _ => Garder::Tout,
            };
            m.oublier_le_dernier();
            let n = construction::couper(m, point, normale, garder, a.oui("fill", false)?)?;
            if n == 0 && garder == Garder::Tout {
                return Err(Erreur::de(
                    Code::Selection,
                    format!(
                        "cut : le plan ne traverse aucune face ({}). Place point dans la boîte du maillage",
                        Vue::de(m, &etiquettes).portrait()
                    ),
                ));
            }
            format!("{n} faces traversées")
        }
        "bridge" | "fill" => {
            let aretes = match select {
                Some(_) => Some(Vue::de(m, &etiquettes).aretes(select, nom)?),
                None => None,
            };
            m.oublier_le_dernier();
            if nom == "bridge" {
                format!("{} faces", construction::ponter(m, aretes.as_ref())?)
            } else {
                format!(
                    "{} trous bouchés",
                    construction::boucher(m, aretes.as_ref(), a.oui("fan", false)?)?
                )
            }
        }
        "solidify" => {
            m.oublier_le_dernier();
            construction::epaissir(
                m,
                a.nombre("thickness", None, 1e-6, 1000.0)?,
                a.oui("outward", false)?,
            )?;
            format!("{} faces", m.faces.len())
        }
        "mirror" => {
            let (axe, c) = (
                a.axe("axis", Some("x"))?,
                a.nombre("at", Some(0.0), -1000.0, 1000.0)?,
            );
            let positif =
                a.choix("keep", Some("positive"), &["positive", "negative"])? == "positive";
            m.oublier_le_dernier();
            if a.oui("cut", false)? {
                let mut n = [0.0; 3];
                n[axe] = if positif { 1.0 } else { -1.0 };
                let mut point = [0.0; 3];
                point[axe] = c;
                construction::couper(m, point, n, Garder::Devant, false)?;
                m.oublier_le_dernier();
            }
            construction::refleter(m, axe, c, a.nombre("weld", Some(1e-4), 0.0, 10.0)?);
            format!("{} faces", m.faces.len())
        }
        "array" => {
            let copies = a.entier("count", None, 2, 256)?;
            m.oublier_le_dernier();
            if a.a("offset") {
                let pas = a.vec3("offset", None)?;
                construction::repeter(m, copies, &|p, k| geo::plus(p, geo::fois(pas, k as f64)));
            } else {
                let axe = a.axe("axis", Some("y"))?;
                let angle = a
                    .nombre("angle", Some(360.0 / copies as f64), -360.0, 360.0)?
                    .to_radians();
                let centre = a.vec3("center", Some([0.0; 3]))?;
                let mut direction = [0.0; 3];
                direction[axe] = 1.0;
                construction::repeter(m, copies, &|p, k| {
                    geo::plus(
                        centre,
                        geo::autour(geo::moins(p, centre), direction, angle * k as f64),
                    )
                });
            }
            format!("{copies} exemplaires, {} faces", m.faces.len())
        }
        "delete" => {
            let sel = Vue::de(m, &etiquettes).faces(select, nom)?;
            let n = sel.iter().filter(|s| **s).count();
            if n == m.faces.len() {
                return Err(Erreur::de(
                    Code::Vide,
                    "delete : la sélection retire toutes les faces — restreins-la",
                ));
            }
            construction::retirer(m, &sel);
            format!("{n} faces retirées")
        }
        "subdivide" => {
            let niveaux = a.entier("levels", Some(1), 1, 6)?;
            match a.choix(
                "scheme",
                Some("catmull_clark"),
                &["catmull_clark", "loop", "midpoint"],
            )? {
                "catmull_clark" => {
                    let lisse = a.oui("smooth", true)?;
                    *m = surface::subdiviser(m, niveaux, lisse, ctx.plafonds)?;
                }
                scheme => {
                    *m = crate::poly::tri::subdivide_triangles(
                        m,
                        niveaux as u32,
                        scheme == "loop",
                        ctx.plafonds,
                    )?
                }
            }
            format!(
                "{niveaux} niveau(x) → {} faces, {} sommets",
                m.faces.len(),
                m.positions.len()
            )
        }
        "crease" => {
            let aretes = Vue::de(m, &etiquettes).aretes(select, nom)?;
            let nettete = match a.brut("sharpness") {
                None => VIVE_INFINIE,
                Some(_) => a.entier("sharpness", None, 0, 10)? as u8,
            };
            surface::marquer(m, &aretes, nettete);
            format!("{} arêtes", aretes.len())
        }
        "smooth" => {
            let sel = Vue::de(m, &etiquettes).sommets(select, nom)?;
            surface::lisser(
                m,
                &sel,
                a.entier("iterations", Some(1), 1, 100)?,
                a.nombre("factor", Some(0.5), 0.0, 1.0)?,
            );
            format!("{} sommets", sel.iter().filter(|s| **s).count())
        }
        "inflate" => {
            let sel = Vue::de(m, &etiquettes).sommets(select, nom)?;
            surface::gonfler(m, &sel, a.nombre("distance", None, -1000.0, 1000.0)?);
            format!("{} sommets", sel.iter().filter(|s| **s).count())
        }
        "flatten" => {
            let sel = Vue::de(m, &etiquettes).sommets(select, nom)?;
            let plan = if a.a("point") || a.a("normal") {
                Some((a.vec3("point", None)?, a.vec3("normal", None)?))
            } else {
                None
            };
            surface::aplatir(m, &sel, plan)?;
            format!("{} sommets", sel.iter().filter(|s| **s).count())
        }
        "weld" => {
            let sel = match select {
                Some(_) => Some(Vue::de(m, &etiquettes).sommets(select, nom)?),
                None => None,
            };
            let n = surface::souder(
                m,
                a.nombre("distance", Some(1e-4), 0.0, 10.0)?,
                sel.as_deref(),
            );
            format!("{n} sommets fusionnés, reste {} faces", m.faces.len())
        }
        "merge" => {
            let sel = Vue::de(m, &etiquettes).sommets(
                Some(select.ok_or_else(|| {
                    Erreur::de(
                        Code::Selection,
                        "merge : « select » attendu — les sommets à fusionner",
                    )
                })?),
                nom,
            )?;
            surface::rassembler(m, &sel);
            format!("{} sommets en un", sel.iter().filter(|s| **s).count())
        }
        "dissolve" => {
            let n = if select.is_some() {
                let aretes = Vue::de(m, &etiquettes).aretes(select, nom)?;
                surface::dissoudre(m, Some(&aretes), None, false)?
            } else {
                let angle = a.nombre("angle", Some(1.0), 0.0, 180.0)?;
                surface::dissoudre(m, None, Some(angle.to_radians().cos() - 1e-12), false)?
            };
            format!("{n} faces fondues, reste {}", m.faces.len())
        }
        "triangulate" => {
            let sel = Vue::de(m, &etiquettes)
                .faces(Some(select.unwrap_or(&Value::String("all".into()))), nom)?;
            surface::trianguler(m, &sel);
            format!("{} triangles", m.faces.len())
        }
        "quads" => format!(
            "{} quads refaits",
            surface::quadranguler(m, a.nombre("angle", Some(20.0), 0.0, 180.0)?, false)
        ),
        "flip" => {
            let sel = Vue::de(m, &etiquettes)
                .faces(Some(select.unwrap_or(&Value::String("all".into()))), nom)?;
            surface::retourner(m, &sel);
            format!("{} faces", sel.iter().filter(|s| **s).count())
        }
        "orient" => format!("{} faces retournées", surface::orienter(m)?),
        "decimate" => {
            let avant = m.triangles();
            let cible = match (a.a("triangles"), a.a("ratio")) {
                (true, _) => a.entier("triangles", None, 4, 10_000_000)?,
                (false, true) => {
                    ((avant as f64) * a.nombre("ratio", None, 0.01, 1.0)?).round() as usize
                }
                _ => {
                    return Err(refus(
                        nom,
                        "« ratio » (0.01 à 1 : la part de triangles gardée) ou « triangles » (le nombre visé) attendu",
                    ));
                }
            };
            let (avant, apres) = decimation::decimer(m, cible.max(4))?;
            format!("{avant} → {apres} triangles (visé : {cible})")
        }
        "boolean" => {
            let mode = match a.choix("mode", None, &["union", "difference", "intersection"])? {
                "union" => booleens::Mode::Union,
                "difference" => booleens::Mode::Difference,
                _ => booleens::Mode::Intersection,
            };
            let outil = a.brut("tool").and_then(Value::as_array).filter(|l| !l.is_empty()).ok_or_else(|| refus(nom, "« tool » attendu : la pile d'opérations qui construit l'outil, p. ex. [{op: \"box\", size: [1, 2, 1], at: [0, 1, 0]}]"))?;
            if ctx.profondeur >= 2 {
                return Err(refus(
                    nom,
                    "un booléen dans l'outil d'un booléen dans l'outil d'un booléen : deux niveaux au plus",
                ));
            }
            let outil = jouer_la_pile(Maillage::default(), outil, ctx.plafonds, ctx.profondeur + 1)
                .map_err(|e| Erreur {
                    code: e.code,
                    motif: format!("boolean, tool : {}", e.motif),
                })?
                .maillage;
            m.oublier_le_dernier();
            *m = booleens::combiner(m, &outil, mode, ctx.plafonds)?;
            format!("{} faces, {} sommets", m.faces.len(), m.positions.len())
        }
        "uv" => {
            let sel = Vue::de(m, &etiquettes)
                .faces(Some(select.unwrap_or(&Value::String("all".into()))), nom)?;
            let projection = match a.choix(
                "mode",
                Some("box"),
                &["box", "planar", "cylindrical", "spherical", "unwrap"],
            )? {
                "planar" => uv::Projection::Plan(a.axe("axis", Some("y"))?),
                "cylindrical" => uv::Projection::Cylindre(a.axe("axis", Some("y"))?),
                "spherical" => uv::Projection::Sphere(a.axe("axis", Some("y"))?),
                "unwrap" => uv::Projection::Deplier(a.nombre("angle", Some(66.0), 1.0, 89.0)?),
                _ => uv::Projection::Boite,
            };
            let coutures = match select_seams(&a) {
                Some(s) => Vue::de(m, &etiquettes).aretes(Some(s), nom)?,
                None => Default::default(),
            };
            let bilan = uv::projeter(
                m,
                &sel,
                projection,
                a.nombre("scale", Some(1.0), 1e-4, 1000.0)?,
                a.oui("fit", false)?,
                a.nombre("margin", Some(0.02), 0.0, 10.0)?,
                &coutures,
            )?;
            format!(
                "{} îlot(s), {} uv par mètre, étendue {} × {}",
                bilan.ilots,
                crate::poly::net(bilan.densite),
                crate::poly::net(bilan.etendue[0]),
                crate::poly::net(bilan.etendue[1])
            )
        }
        "twist" | "bend" | "taper" | "spherify" | "lattice" | "noise" => {
            let sel = Vue::de(m, &etiquettes).sommets(select, nom)?;
            let axe = if matches!(nom, "lattice" | "noise" | "spherify") {
                1
            } else {
                a.axe("axis", Some("y"))?
            };
            match nom {
                "twist" => deformations::tordre(
                    &mut m.positions,
                    &sel,
                    axe,
                    a.nombre("angle", None, -3600.0, 3600.0)?,
                ),
                "taper" => deformations::effiler(
                    &mut m.positions,
                    &sel,
                    axe,
                    a.nombre("start", Some(1.0), 0.001, 100.0)?,
                    a.nombre("end", Some(1.0), 0.001, 100.0)?,
                ),
                "spherify" => deformations::arrondir(
                    &mut m.positions,
                    &sel,
                    a.nombre("factor", Some(1.0), 0.0, 1.0)?,
                ),
                "bend" => {
                    let vers = a.axe("toward", Some(if axe == 0 { "y" } else { "x" }))?;
                    if vers == axe {
                        return Err(refus(nom, "toward doit être un autre axe que axis"));
                    }
                    deformations::courber(
                        &mut m.positions,
                        &sel,
                        axe,
                        vers,
                        a.nombre("angle", None, -360.0, 360.0)?,
                    );
                }
                "lattice" => {
                    let coins: Vec<V> = a.points::<3>("offsets", 8, 8)?;
                    deformations::treillis(
                        &mut m.positions,
                        &sel,
                        &std::array::from_fn(|k| coins[k]),
                    );
                }
                _ => {
                    let (amplitude, taille) = (
                        a.nombre("amplitude", None, 0.0, 100.0)?,
                        a.nombre("scale", Some(1.0), 1e-3, 1000.0)?,
                    );
                    let (octaves, graine) = (
                        a.entier("octaves", Some(3), 1, 6)?,
                        a.entier("seed", Some(1), 0, u32::MAX as usize)? as u64,
                    );
                    let direction = if a.a("direction") {
                        Some(geo::unite(a.vec3("direction", None)?))
                    } else {
                        None
                    };
                    let normales = m.normales_des_sommets(None);
                    for s in (0..m.positions.len()).filter(|s| sel[*s]) {
                        let r = deformations::relief(
                            m.positions[s],
                            amplitude,
                            taille,
                            octaves,
                            graine,
                        );
                        m.positions[s] = geo::plus(
                            m.positions[s],
                            geo::fois(direction.unwrap_or(normales[s]), r),
                        );
                    }
                }
            }
            format!("{} sommets", sel.iter().filter(|s| **s).count())
        }
        "tag" => {
            let sel = Vue::de(m, &etiquettes).faces(select, nom)?;
            let etiquette = a
                .brut("name")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty() && n.len() <= 32)
                .ok_or_else(|| {
                    refus(
                        nom,
                        "« name » attendu : le nom de l'étiquette (32 caractères au plus)",
                    )
                })?;
            let libre = ctx.etiquettes.len() as u32;
            if libre >= 31 && !ctx.etiquettes.contains_key(etiquette) {
                return Err(refus(nom, "31 étiquettes au plus dans une pile"));
            }
            let bit = *ctx.etiquettes.entry(etiquette.to_owned()).or_insert(libre);
            m.faces.iter_mut().zip(&sel).for_each(|(f, s)| {
                if *s {
                    f.marques |= 1 << bit
                } else {
                    f.marques &= !(1 << bit)
                }
            });
            format!(
                "« {etiquette} » : {} faces",
                sel.iter().filter(|s| **s).count()
            )
        }
        "material" => {
            let sel = Vue::de(m, &etiquettes).faces(select, nom)?;
            let slot = a.entier("slot", None, 0, 255)? as u16;
            m.faces
                .iter_mut()
                .zip(&sel)
                .filter(|(_, s)| **s)
                .for_each(|(f, _)| f.matiere = slot);
            format!(
                "groupe {slot} : {} faces",
                sel.iter().filter(|s| **s).count()
            )
        }
        _ => return Err(refus(nom, "opération non jouée")),
    })
}

fn forme(a: &Args) -> Res<Maillage> {
    Ok(match a.op {
        "box" => primitives::boite(
            a.taille("size", Some([1.0; 3]), 1e-4, 1000.0)?,
            decoupe::<3>(a, 64)?,
        ),
        "grid" => {
            let t = a
                .brut("size")
                .map(|v| {
                    crate::poly::args::point::<2>(v)
                        .filter(|t| t.iter().all(|x| *x >= 1e-4))
                        .ok_or_else(|| refus(a.op, "size : [x, z] en mètres, positifs"))
                })
                .transpose()?
                .unwrap_or([1.0; 2]);
            primitives::nappe(t, decoupe::<2>(a, 128)?)
        }
        "cylinder" => {
            let bas = a.nombre("radius", Some(0.5), 0.0, 1000.0)?;
            let haut = a.nombre("radius_top", Some(bas), 0.0, 1000.0)?;
            if bas + haut < 1e-6 {
                return Err(refus(a.op, "radius et radius_top sont nuls tous les deux"));
            }
            primitives::cylindre(
                bas,
                haut,
                a.nombre("height", Some(1.0), 1e-4, 1000.0)?,
                a.entier("segments", Some(16), 3, 128)?,
                a.entier("rings", Some(1), 1, 64)?,
                a.oui("cap", true)?,
            )?
        }
        "sphere" => primitives::sphere(
            a.nombre("radius", Some(0.5), 1e-4, 1000.0)?,
            a.entier("segments", Some(16), 3, 128)?,
            a.entier("rings", Some(8), 2, 64)?,
        )?,
        "torus" => {
            let (rayon, tube) = (
                a.nombre("radius", Some(0.5), 1e-4, 1000.0)?,
                a.nombre("tube", Some(0.15), 1e-4, 1000.0)?,
            );
            if tube >= rayon {
                return Err(refus(
                    a.op,
                    format!(
                        "tube ({tube}) doit être plus petit que radius ({rayon}) : sinon le tore se recoupe"
                    ),
                ));
            }
            primitives::tore(
                rayon,
                tube,
                a.entier("segments", Some(24), 3, 128)?,
                a.entier("sides", Some(12), 3, 64)?,
            )?
        }
        "lathe" => primitives::tour(
            &a.points::<2>("profile", 2, 128)?,
            a.entier("segments", Some(16), 3, 128)?,
            a.nombre("angle", Some(360.0), 1.0, 360.0)?,
            a.oui("closed", false)?,
            a.oui("cap", false)?,
        )?,
        "sweep" => {
            let profil = if a.a("profile") {
                a.points::<2>("profile", 3, 64)?
            } else {
                primitives::cercle(
                    a.nombre("radius", Some(0.1), 1e-4, 1000.0)?,
                    a.entier("sides", Some(8), 3, 64)?,
                )
            };
            let chemin = a.points::<3>("path", 2, 256)?;
            let echelles: Vec<f64> = match a.brut("scale") {
                Some(Value::Array(l)) if l.len() == chemin.len() => l
                    .iter()
                    .map(|v| {
                        v.as_f64()
                            .filter(|x| (0.0..=1000.0).contains(x))
                            .ok_or_else(|| {
                                refus(a.op, "scale : une échelle (0 à 1000) par point de path")
                            })
                    })
                    .collect::<Res<_>>()?,
                Some(v) => {
                    return Err(refus(
                        a.op,
                        format!(
                            "scale vaut {v} : une liste de {} échelles (une par point de path) ; pour un simple effilement, taper: l'échelle au bout",
                            chemin.len()
                        ),
                    ));
                }
                None => {
                    let bout = a.nombre("taper", Some(1.0), 0.0, 1000.0)?;
                    (0..chemin.len())
                        .map(|i| 1.0 + (bout - 1.0) * i as f64 / (chemin.len() - 1) as f64)
                        .collect()
                }
            };
            let boucle = a.oui("closed", false)?;
            let mut m = primitives::balayage(
                &profil,
                &chemin,
                &echelles,
                a.nombre("twist", Some(0.0), -3600.0, 3600.0)?,
                boucle,
                a.oui("cap", true)?,
            )?;
            if echelles.iter().any(|e| *e < 1e-6) {
                // Un profil réduit à un point : ses sommets n'en font qu'un, ses faces écrasées partent.
                surface::souder(&mut m, 1e-9, None);
                m = primitives::vers_dehors(m);
            }
            m
        }
        "loft" => {
            let profils = a
                .brut("profiles")
                .and_then(Value::as_array)
                .filter(|l| (2..=128).contains(&l.len()))
                .ok_or_else(|| {
                    refus(
                        a.op,
                        "profiles : de 2 à 128 profils, chacun une liste de points [x, y, z]",
                    )
                })?;
            let anneaux: Vec<Vec<V>> = profils.iter().map(|p| p.as_array().filter(|l| (3..=128).contains(&l.len())).and_then(|l| l.iter().map(crate::poly::args::vec3).collect::<Option<Vec<V>>>()).ok_or_else(|| refus(a.op, "profiles : chaque profil est une liste de 3 à 128 points [x, y, z]"))).collect::<Res<_>>()?;
            if let Some(i) = (1..anneaux.len()).find(|i| anneaux[*i].len() != anneaux[0].len()) {
                return Err(refus(
                    a.op,
                    format!(
                        "le profil n° {i} a {} points et le premier {} : tous les profils d'une peau ont le même nombre de points",
                        anneaux[i].len(),
                        anneaux[0].len()
                    ),
                ));
            }
            primitives::coudre(&anneaux, a.oui("closed", false)?, a.oui("cap", true)?)
        }
        _ => {
            let contour = a.points::<2>("points", 3, 128)?;
            let (u, v) = match a.choix("plane", Some("xy"), &["xy", "xz", "zy"])? {
                "xy" => (0, 1),
                "xz" => (0, 2),
                _ => (2, 1),
            };
            primitives::prisme(&contour, a.nombre("depth", Some(1.0), 1e-4, 1000.0)?, u, v)
        }
    })
}
