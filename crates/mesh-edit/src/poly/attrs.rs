//! Attributs par sommet et par coin portés par le maillage : couleurs, groupes de sommets
//! (poids nommés) et normales de nuance figées. Ils ne survivent qu'aux opérations qui gardent
//! l'indexation des sommets et des faces ; la pile les abandonne sinon (voir `pile::CONSERVENT`).

use crate::poly::geo::V;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Attributes {
    /// Une couleur RGBA (0 à 1) par sommet.
    pub colors: Option<Vec<[f64; 4]>>,
    /// Des poids (0 à 1) par sommet, par nom de groupe.
    pub groups: BTreeMap<String, Vec<f64>>,
    /// Les normales de nuance par coin de face (une liste par face, une normale par coin).
    pub normals: Option<Vec<Vec<V>>>,
}

impl Attributes {
    pub fn is_empty(&self) -> bool {
        self.colors.is_none() && self.groups.is_empty() && self.normals.is_none()
    }
}
