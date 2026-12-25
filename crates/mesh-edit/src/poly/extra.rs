//! Les opérations de pile ajoutées par le moteur à celles de `modelage` : sculpture, peinture de
//! sommets, normales, couteau, shrinkwrap, remaillage, retopologie, symétrie globale, report d'attributs.

use crate::poly::args::Args;
use crate::poly::geo;
use crate::poly::normals::{self, Target, Weighting};
use crate::poly::pile::{Contexte, jouer_la_pile};
use crate::poly::sculpt::{self, Brush, Falloff, Kind, PaintMode};
use crate::poly::selection::Vue;
use crate::poly::shrinkwrap::{self, Mode, Surface};
use crate::poly::symmetry::{self, Symmetry};
use crate::poly::transfer::Transfer;
use crate::poly::{Code, DERNIER, Erreur, Maillage, Res, knife, remesh};
use serde_json::Value;
use std::collections::BTreeMap;

pub const NEW_OPS: &[(&str, &str, &[&str], &str)] = &[
    (
        "sculpt",
        "sculpture",
        &[
            "select",
            "brush",
            "center",
            "radius",
            "strength",
            "falloff",
            "falloff_power",
            "direction",
            "normal",
            "iterations",
            "symmetry",
        ],
        "brosse de sculpture — brush: smooth | inflate | pinch | flatten | grab | crease | clay ; center, radius ; strength (fraction pour smooth/pinch/flatten, mètres pour inflate/crease/clay) ; falloff: smooth | linear | sharp | root | sphere | constant, falloff_power ; grab : direction [x, y, z] ; symmetry: [\"x\"] ou {axes, at}",
    ),
    (
        "paint",
        "sculpture",
        &[
            "select",
            "center",
            "radius",
            "falloff",
            "falloff_power",
            "color",
            "group",
            "weight",
            "strength",
            "mode",
            "symmetry",
        ],
        "peinture de sommets : color [r, g, b, a] (0 à 1) et/ou group (nom) avec weight ; par select (poids 1) ou par center + radius atténués ; mode: blend (défaut) | add | subtract | multiply ; strength 0 à 1",
    ),
    (
        "normals",
        "surface",
        &[
            "select",
            "mode",
            "angle",
            "weighting",
            "normal",
            "from",
            "toward",
            "blend",
        ],
        "normales de nuance par coin — mode: smooth (angle, défaut 30°) | recalc (lisse à 180°) | flat | custom (normal, from ou toward sur les sommets select, blend 0 à 1) | clear ; weighting: area | angle | uniform",
    ),
    (
        "knife",
        "construction",
        &["path", "direction", "select", "crease"],
        "couteau libre : path [[x, y, z], …] balayé le long de direction (défaut [0, 0, -1]) ; coupe de part en part les faces traversées ; crease: true marque la coupe vive",
    ),
    (
        "shrinkwrap",
        "deformation",
        &[
            "select",
            "target",
            "plane",
            "sphere",
            "mode",
            "direction",
            "both",
            "offset",
            "factor",
        ],
        "colle les sommets sur une cible — target: pile d'opérations d'un maillage, ou plane {point, normal}, ou sphere {center, radius} ; mode: nearest (défaut) | project (direction, both) ; offset le long de la normale ; factor 0 à 1",
    ),
    (
        "remesh",
        "surface",
        &[
            "mode",
            "size",
            "edge_length",
            "iterations",
            "smooth",
            "angle",
        ],
        "remaille — mode: voxel (volume fermé → quads de côté size ; smooth: passes de Taubin) | isotropic (triangles d'arête edge_length, bords et arêtes vives gardés ; iterations ; angle: pli protégé)",
    ),
    (
        "retopo",
        "surface",
        &["faces", "ratio", "mode", "angle"],
        "retopologie simple : décime vers faces (ou ratio × faces actuelles) en protégeant les arêtes vives (pli > angle, défaut 40°), puis regroupe en quads (mode: quad, défaut) ou garde des triangles (tri)",
    ),
    (
        "symmetry",
        "selection",
        &["axes", "at"],
        "symétrie globale de la pile : axes [\"x\", \"y\", \"z\"] (liste vide : désactive), at le plan (nombre ou [x, y, z]) — reprise par sculpt et paint",
    ),
    (
        "symmetrize",
        "surface",
        &["axis", "at", "keep", "tolerance"],
        "rend le maillage exactement symétrique sans changer la topologie : les sommets du côté keep (positive | negative) imposent leur image à leur vis-à-vis à tolerance près",
    ),
    (
        "transfer",
        "surface",
        &["max_distance"],
        "rend aux sommets ce que ceux de la surface portaient (couleurs, groupes, formes) avant que la pile ne la refasse (decimate, remesh, retopo, boolean…) : chacun d'après l'endroit le plus proche de celle d'avant, regardé du même côté ; max_distance (mètres) : refuse si un sommet en est plus loin",
    ),
];

fn refuse(op: &str, motif: impl std::fmt::Display) -> Erreur {
    Erreur::de(Code::Parametre, format!("{op} : {motif}"))
}

fn axis_index(name: &str) -> Option<usize> {
    ["x", "y", "z"].iter().position(|a| *a == name)
}

/// La symétrie d'une opération : son champ `symmetry`, sinon celle de la pile.
fn symmetry_of(a: &Args, ctx: &Contexte) -> Res<Symmetry> {
    let Some(v) = a.brut("symmetry") else {
        return Ok(ctx.symmetry);
    };
    parse_symmetry(a.op, v)
}

fn parse_symmetry(op: &str, v: &Value) -> Res<Symmetry> {
    let (list, at) = match v {
        Value::Array(_) => (v, None),
        Value::Object(o) => (o.get("axes").unwrap_or(&Value::Null), o.get("at")),
        Value::Bool(false) => return Ok(Symmetry::default()),
        _ => {
            return Err(refuse(
                op,
                format!("symmetry vaut {v} : [\"x\", …] ou {{axes: [...], at: …}}"),
            ));
        }
    };
    let mut s = Symmetry::default();
    for name in list.as_array().ok_or_else(|| {
        refuse(
            op,
            "symmetry : « axes » est une liste de \"x\", \"y\", \"z\"",
        )
    })? {
        let a = name
            .as_str()
            .and_then(axis_index)
            .ok_or_else(|| refuse(op, format!("symmetry : axe {name} inconnu (x, y, z)")))?;
        s.axes[a] = true;
    }
    s.at = match at {
        None => [0.0; 3],
        Some(Value::Number(n)) => [n.as_f64().unwrap_or(0.0); 3],
        Some(v) => crate::poly::args::vec3(v)
            .ok_or_else(|| refuse(op, "symmetry : « at » est un nombre ou [x, y, z]"))?,
    };
    Ok(s)
}

fn falloff_of(a: &Args) -> Res<(Falloff, f64)> {
    let name = a.choix(
        "falloff",
        Some("smooth"),
        &["smooth", "linear", "sharp", "root", "sphere", "constant"],
    )?;
    Ok((
        Falloff::parse(name).unwrap_or(Falloff::Smooth),
        a.nombre("falloff_power", Some(1.0), 0.1, 8.0)?,
    ))
}

fn count(sel: &[bool]) -> usize {
    sel.iter().filter(|s| **s).count()
}

pub(crate) fn jouer(
    m: &mut Maillage,
    a: &Args,
    ctx: &mut Contexte,
    etiquettes: &BTreeMap<String, u32>,
) -> Res<Option<String>> {
    let select = a.brut("select");
    let nom = a.op;
    Ok(Some(match nom {
        "sculpt" => {
            let kind = Kind::parse(a.choix("brush", None, &Kind::NAMES)?).unwrap_or(Kind::Smooth);
            let (falloff, power) = falloff_of(a)?;
            let mask = match select {
                Some(_) => Some(Vue::de(m, etiquettes).sommets(select, nom)?),
                None => None,
            };
            let brush = Brush {
                kind,
                center: a.vec3("center", None)?,
                radius: a.nombre("radius", None, 1e-6, 1000.0)?,
                strength: a.nombre(
                    "strength",
                    Some(
                        if matches!(kind, Kind::Inflate | Kind::Crease | Kind::Clay | Kind::Grab) {
                            1.0
                        } else {
                            0.5
                        },
                    ),
                    -1000.0,
                    1000.0,
                )?,
                falloff,
                power,
                direction: if a.a("direction") {
                    Some(a.vec3("direction", None)?)
                } else {
                    None
                },
                normal: if a.a("normal") {
                    Some(a.vec3("normal", None)?)
                } else {
                    None
                },
                iterations: a.entier("iterations", Some(1), 1, 50)?,
                symmetry: symmetry_of(a, ctx)?,
            };
            let touched = sculpt::apply(m, &brush, mask.as_deref())?;
            if touched == 0 {
                return Err(Erreur::de(
                    Code::Selection,
                    format!(
                        "sculpt : la brosse (center {}, radius {}) ne touche aucun sommet — {}",
                        crate::poly::dit(brush.center),
                        brush.radius,
                        Vue::de(m, etiquettes).portrait()
                    ),
                ));
            }
            format!(
                "{} : {touched} sommets",
                Kind::NAMES
                    .iter()
                    .find(|n| Kind::parse(n) == Some(kind))
                    .unwrap_or(&"?")
            )
        }
        "paint" => {
            let (falloff, power) = falloff_of(a)?;
            let symmetry = symmetry_of(a, ctx)?;
            let weights: Vec<f64> = if a.a("center") {
                let radius = a.nombre("radius", None, 1e-6, 1000.0)?;
                let mut w = sculpt::brush_weights(
                    m,
                    a.vec3("center", None)?,
                    radius,
                    falloff,
                    power,
                    &symmetry,
                );
                if select.is_some() {
                    let mask = Vue::de(m, etiquettes).sommets(select, nom)?;
                    w.iter_mut().zip(&mask).for_each(|(w, k)| {
                        if !k {
                            *w = 0.0
                        }
                    });
                }
                w
            } else {
                let sel = Vue::de(m, etiquettes).sommets(
                    Some(select.ok_or_else(|| {
                        refuse(
                            nom,
                            "« select » (sommets) ou « center » + « radius » attendu",
                        )
                    })?),
                    nom,
                )?;
                sel.iter().map(|s| if *s { 1.0 } else { 0.0 }).collect()
            };
            let strength = a.nombre("strength", Some(1.0), 0.0, 1.0)?;
            let weights: Vec<f64> = weights.iter().map(|w| w * strength).collect();
            let color = match a.brut("color") {
                None => None,
                Some(v) => Some(
                    v.as_array()
                        .filter(|l| l.len() == 4 || l.len() == 3)
                        .and_then(|l| l.iter().map(|x| x.as_f64().filter(|x| (0.0..=1.0).contains(x))).collect::<Option<Vec<f64>>>())
                        .map(|l| [l[0], l[1], l[2], l.get(3).copied().unwrap_or(1.0)])
                        .ok_or_else(|| refuse(nom, format!("color vaut {v} : [r, g, b] ou [r, g, b, a], chaque valeur de 0 à 1")))?,
                ),
            };
            let group = match a.brut("group") {
                None => None,
                Some(v) => Some(
                    v.as_str()
                        .filter(|n| !n.is_empty() && n.len() <= 32)
                        .ok_or_else(|| refuse(nom, "group : un nom de 1 à 32 caractères"))?,
                ),
            };
            if color.is_none() && group.is_none() {
                return Err(refuse(nom, "« color » et/ou « group » attendu"));
            }
            let mode = PaintMode::parse(a.choix(
                "mode",
                Some("blend"),
                &["blend", "set", "add", "subtract", "multiply"],
            )?)
            .unwrap_or(PaintMode::Blend);
            let weight = a.nombre("weight", Some(1.0), 0.0, 1.0)?;
            let touched = sculpt::paint(
                m,
                &sculpt::Paint {
                    weights: &weights,
                    mode,
                    color,
                    group: group.map(|g| (g, weight)),
                },
            )?;
            if touched == 0 {
                return Err(Erreur::de(
                    Code::Selection,
                    "paint : aucun sommet sous la peinture — élargis radius ou la sélection",
                ));
            }
            format!("{touched} sommets")
        }
        "normals" => {
            let mode = a.choix(
                "mode",
                Some("smooth"),
                &["smooth", "recalc", "flat", "custom", "clear"],
            )?;
            let weighting = Weighting::parse(a.choix(
                "weighting",
                Some("area"),
                &["area", "angle", "uniform"],
            )?)
            .unwrap_or(Weighting::Area);
            match mode {
                "clear" => {
                    m.attrs.normals = None;
                    "normales figées effacées".into()
                }
                "flat" => {
                    m.attrs.normals = Some(normals::flat(m));
                    format!("{} faces à plat", m.faces.len())
                }
                "custom" => {
                    let sel = Vue::de(m, etiquettes).sommets(select, nom)?;
                    let target = match (a.a("normal"), a.a("from"), a.a("toward")) {
                        (true, false, false) => Target::Vector(a.vec3("normal", None)?),
                        (false, true, false) => Target::From(a.vec3("from", None)?),
                        (false, false, true) => Target::Toward(a.vec3("toward", None)?),
                        _ => {
                            return Err(refuse(
                                nom,
                                "custom demande exactement un de « normal », « from », « toward »",
                            ));
                        }
                    };
                    let n = normals::set_custom(
                        m,
                        &sel,
                        &target,
                        a.nombre("blend", Some(1.0), 0.0, 1.0)?,
                    )?;
                    format!("{n} coins fixés sur {} sommets", count(&sel))
                }
                _ => {
                    let angle = if mode == "recalc" {
                        180.0
                    } else {
                        a.nombre("angle", Some(30.0), 0.0, 180.0)?
                    };
                    m.attrs.normals = Some(normals::shading(m, angle, weighting));
                    format!("lissage à {angle}° sur {} faces", m.faces.len())
                }
            }
        }
        "knife" => {
            let path = a.points::<3>("path", 2, 64)?;
            let direction = a.vec3("direction", Some([0.0, 0.0, -1.0]))?;
            let only = match select {
                Some(_) => Some(Vue::de(m, etiquettes).faces(select, nom)?),
                None => None,
            };
            m.oublier_le_dernier();
            let n = knife::knife(
                m,
                &path,
                direction,
                only.as_deref(),
                a.oui("crease", false)?,
            )?;
            format!("{n} faces coupées")
        }
        "shrinkwrap" => {
            let sel = Vue::de(m, etiquettes).sommets(select, nom)?;
            let surface = match (a.a("target"), a.a("plane"), a.a("sphere")) {
                (true, false, false) => {
                    let ops = a
                        .brut("target")
                        .and_then(Value::as_array)
                        .filter(|l| !l.is_empty())
                        .ok_or_else(|| {
                            refuse(nom, "target : la pile d'opérations qui construit la cible")
                        })?;
                    if ctx.profondeur >= 2 {
                        return Err(refuse(nom, "cibles imbriquées sur plus de deux niveaux"));
                    }
                    let target =
                        jouer_la_pile(Maillage::default(), ops, ctx.plafonds, ctx.profondeur + 1)
                            .map_err(|e| {
                                Erreur::de(e.code, format!("shrinkwrap, target : {}", e.motif))
                            })?
                            .maillage;
                    Surface::Mesh(shrinkwrap::triangles_of(&target))
                }
                (false, true, false) => {
                    let o = a.brut("plane").and_then(Value::as_object).ok_or_else(|| {
                        refuse(nom, "plane : {point: [x, y, z], normal: [x, y, z]}")
                    })?;
                    let get = |k: &str| {
                        o.get(k)
                            .and_then(crate::poly::args::vec3)
                            .ok_or_else(|| refuse(nom, format!("plane.{k} : [x, y, z] attendu")))
                    };
                    let normal = get("normal")?;
                    if geo::unite(normal) == [0.0; 3] {
                        return Err(refuse(nom, "plane.normal est nul"));
                    }
                    Surface::Plane {
                        point: get("point")?,
                        normal,
                    }
                }
                (false, false, true) => {
                    let o = a
                        .brut("sphere")
                        .and_then(Value::as_object)
                        .ok_or_else(|| refuse(nom, "sphere : {center: [x, y, z], radius}"))?;
                    let center = o
                        .get("center")
                        .and_then(crate::poly::args::vec3)
                        .ok_or_else(|| refuse(nom, "sphere.center : [x, y, z] attendu"))?;
                    let radius = o
                        .get("radius")
                        .and_then(Value::as_f64)
                        .filter(|r| *r > 0.0 && *r <= crate::poly::BORNE)
                        .ok_or_else(|| refuse(nom, "sphere.radius : un nombre > 0"))?;
                    Surface::Sphere { center, radius }
                }
                _ => {
                    return Err(refuse(
                        nom,
                        "exactement un de « target », « plane », « sphere » est attendu",
                    ));
                }
            };
            let mode = match a.choix("mode", Some("nearest"), &["nearest", "project"])? {
                "project" => Mode::Project {
                    direction: if a.a("direction") {
                        Some(a.vec3("direction", None)?)
                    } else {
                        None
                    },
                    both: a.oui("both", false)?,
                },
                _ => Mode::Nearest,
            };
            let n = shrinkwrap::apply(
                m,
                &sel,
                &surface,
                mode,
                a.nombre("offset", Some(0.0), -1000.0, 1000.0)?,
                a.nombre("factor", Some(1.0), 0.0, 1.0)?,
            )?;
            format!("{n} sommets collés")
        }
        "transfer" => {
            let before = ctx.porteur.take().ok_or_else(|| {
                refuse(
                    nom,
                    "rien à rendre : aucune opération de cette pile n'a refait une surface dont les sommets portaient quelque chose",
                )
            })?;
            let most = a.nombre(
                "max_distance",
                Some(crate::poly::BORNE),
                0.0,
                crate::poly::BORNE,
            )?;
            let rule = Transfer::between(&before, m);
            if rule.farthest > most {
                return Err(refuse(
                    nom,
                    format!(
                        "un sommet est à {} m de la surface d'avant, max_distance vaut {most}",
                        rule.farthest
                    ),
                ));
            }
            // Ce qui a été peint depuis reste.
            let mut attrs = before.attrs.carried(&rule);
            let since = std::mem::take(&mut m.attrs);
            attrs.colors = since.colors.or(attrs.colors);
            attrs.groups.extend(since.groups);
            attrs.shapes.extend(since.shapes);
            attrs.normals = since.normals;
            m.attrs = attrs;
            format!(
                "{} sommets, le plus loin à {:.3} mm de la surface d'avant",
                m.positions.len(),
                rule.farthest * 1000.0
            )
        }
        "remesh" => {
            let (before, v0) = (m.faces.len(), m.positions.len());
            match a.choix("mode", None, &["voxel", "isotropic"])? {
                "voxel" => {
                    let size = a.nombre("size", None, 1e-3, 1000.0)?;
                    *m = remesh::voxel(m, size, a.entier("smooth", Some(1), 0, 20)?, ctx.plafonds)?;
                }
                _ => {
                    let length = a.nombre("edge_length", None, 1e-3, 1000.0)?;
                    let angle = if a.a("angle") {
                        Some(a.nombre("angle", None, 1.0, 180.0)?)
                    } else {
                        None
                    };
                    *m = remesh::isotropic(
                        m,
                        length,
                        a.entier("iterations", Some(5), 1, 20)?,
                        angle,
                        ctx.plafonds,
                    )?;
                }
            }
            m.faces.iter_mut().for_each(|f| f.marques |= DERNIER);
            format!(
                "{v0} sommets, {before} faces → {} sommets, {} faces",
                m.positions.len(),
                m.faces.len()
            )
        }
        "retopo" => {
            let faces = match (a.a("faces"), a.a("ratio")) {
                (true, _) => a.entier("faces", None, 4, 5_000_000)?,
                (false, true) => ((m.faces.len() as f64) * a.nombre("ratio", None, 0.01, 1.0)?)
                    .round()
                    .max(4.0) as usize,
                _ => {
                    return Err(refuse(
                        nom,
                        "« faces » (le nombre visé) ou « ratio » (0.01 à 1) attendu",
                    ));
                }
            };
            let quads = a.choix("mode", Some("quad"), &["quad", "tri"])? == "quad";
            let before = m.faces.len();
            let after =
                remesh::retopo(m, faces, quads, a.nombre("angle", Some(40.0), 1.0, 180.0)?)?;
            format!(
                "{before} → {after} faces ({})",
                if quads {
                    "quads et triangles"
                } else {
                    "triangles"
                }
            )
        }
        "symmetry" => {
            let list = a.brut("axes").ok_or_else(|| {
                refuse(
                    nom,
                    "« axes » attendu : une liste de \"x\", \"y\", \"z\" (vide : désactive)",
                )
            })?;
            let mut value = serde_json::Map::new();
            value.insert("axes".into(), list.clone());
            if let Some(at) = a.brut("at") {
                value.insert("at".into(), at.clone());
            }
            ctx.symmetry = parse_symmetry(nom, &Value::Object(value))?;
            let s = ctx.symmetry;
            format!(
                "axes {}",
                ["x", "y", "z"]
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| s.axes[*i])
                    .map(|(_, n)| *n)
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        }
        "symmetrize" => {
            let axis = a.axe("axis", Some("x"))?;
            let positive =
                a.choix("keep", Some("positive"), &["positive", "negative"])? == "positive";
            let moved = symmetry::symmetrize(
                m,
                axis,
                a.nombre("at", Some(0.0), -1000.0, 1000.0)?,
                positive,
                a.nombre("tolerance", Some(1e-3), 1e-9, 10.0)?,
            )?;
            format!("{moved} sommets recalés")
        }
        _ => return Ok(None),
    }))
}
