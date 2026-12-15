//! La lecture des paramètres d'une opération : chaque refus dit le champ, la valeur et la borne.

use crate::poly::geo::V;
use crate::poly::{Code, Erreur, Res};
use serde_json::{Map, Value};

pub struct Args<'a> {
    pub op: &'a str,
    pub o: &'a Map<String, Value>,
}

impl<'a> Args<'a> {
    pub(crate) fn refus(&self, motif: String) -> Erreur {
        Erreur::de(Code::Parametre, format!("{} : {motif}", self.op))
    }

    pub fn a(&self, cle: &str) -> bool {
        self.o.get(cle).is_some_and(|v| !v.is_null())
    }

    pub fn brut(&self, cle: &str) -> Option<&'a Value> {
        self.o.get(cle).filter(|v| !v.is_null())
    }

    /// Un nombre entre `min` et `max` ; `defaut` s'il est absent, refus s'il manque sans défaut.
    pub fn nombre(&self, cle: &str, defaut: Option<f64>, min: f64, max: f64) -> Res<f64> {
        match self.brut(cle) {
            None => defaut.ok_or_else(|| {
                self.refus(format!(
                    "« {cle} » attendu (un nombre entre {min} et {max})"
                ))
            }),
            Some(v) => v
                .as_f64()
                .filter(|x| x.is_finite() && (min..=max).contains(x))
                .ok_or_else(|| {
                    self.refus(format!(
                        "« {cle} » vaut {v} : un nombre entre {min} et {max} est attendu"
                    ))
                }),
        }
    }

    pub fn entier(&self, cle: &str, defaut: Option<usize>, min: usize, max: usize) -> Res<usize> {
        match self.brut(cle) {
            None => defaut.ok_or_else(|| {
                self.refus(format!("« {cle} » attendu (un entier de {min} à {max})"))
            }),
            Some(v) => v
                .as_u64()
                .and_then(|x| usize::try_from(x).ok())
                .filter(|x| (min..=max).contains(x))
                .ok_or_else(|| {
                    self.refus(format!(
                        "« {cle} » vaut {v} : un entier de {min} à {max} est attendu"
                    ))
                }),
        }
    }

    pub fn oui(&self, cle: &str, defaut: bool) -> Res<bool> {
        match self.brut(cle) {
            None => Ok(defaut),
            Some(v) => v
                .as_bool()
                .ok_or_else(|| self.refus(format!("« {cle} » vaut {v} : true ou false attendu"))),
        }
    }

    pub fn choix(
        &self,
        cle: &str,
        defaut: Option<&'static str>,
        permis: &[&'static str],
    ) -> Res<&'static str> {
        match self.brut(cle) {
            None => defaut
                .ok_or_else(|| self.refus(format!("« {cle} » attendu ({})", permis.join(", ")))),
            Some(v) => permis
                .iter()
                .find(|p| v.as_str() == Some(p))
                .copied()
                .ok_or_else(|| {
                    self.refus(format!(
                        "« {cle} » vaut {v} : {} attendu",
                        permis.join(", ")
                    ))
                }),
        }
    }

    pub fn vec3(&self, cle: &str, defaut: Option<V>) -> Res<V> {
        match self.brut(cle) {
            None => {
                defaut.ok_or_else(|| self.refus(format!("« {cle} » attendu ([x, y, z] en mètres)")))
            }
            Some(v) => vec3(v).ok_or_else(|| {
                self.refus(format!(
                    "« {cle} » vaut {v} : [x, y, z] attendu, trois nombres entre -1000 et 1000"
                ))
            }),
        }
    }

    /// Une taille : un nombre (les trois axes) ou `[x, y, z]`, chaque composante dans `min..=max`.
    pub fn taille(&self, cle: &str, defaut: Option<V>, min: f64, max: f64) -> Res<V> {
        let v = match self.brut(cle) {
            None => {
                return defaut.ok_or_else(|| {
                    self.refus(format!("« {cle} » attendu (un nombre ou [x, y, z])"))
                });
            }
            Some(Value::Number(n)) => n.as_f64().map(|x| [x; 3]),
            Some(v) => vec3(v),
        };
        v.filter(|v| v.iter().all(|x| (min..=max).contains(x))).ok_or_else(|| self.refus(format!("« {cle} » vaut {} : un nombre ou [x, y, z], chaque valeur entre {min} et {max}", self.o[cle])))
    }

    /// L'axe `x`, `y` ou `z` : son rang.
    pub fn axe(&self, cle: &str, defaut: Option<&'static str>) -> Res<usize> {
        Ok(match self.choix(cle, defaut, &["x", "y", "z"])? {
            "x" => 0,
            "y" => 1,
            _ => 2,
        })
    }

    /// Une liste de points à `n` coordonnées, de `min` à `max` points.
    pub fn points<const N: usize>(&self, cle: &str, min: usize, max: usize) -> Res<Vec<[f64; N]>> {
        let refus = || {
            self.refus(format!("« {cle} » : une liste de {min} à {max} points de {N} nombres (entre -1000 et 1000) est attendue"))
        };
        let liste = self
            .brut(cle)
            .and_then(Value::as_array)
            .filter(|l| (min..=max).contains(&l.len()))
            .ok_or_else(refus)?;
        liste
            .iter()
            .map(|p| point::<N>(p).ok_or_else(refus))
            .collect()
    }
}

pub fn point<const N: usize>(v: &Value) -> Option<[f64; N]> {
    let l = v.as_array().filter(|l| l.len() == N)?;
    let mut p = [0.0; N];
    for (i, x) in l.iter().enumerate() {
        p[i] = x
            .as_f64()
            .filter(|x| x.is_finite() && x.abs() <= crate::poly::BORNE)?;
    }
    Some(p)
}

pub fn vec3(v: &Value) -> Option<V> {
    point::<3>(v)
}
