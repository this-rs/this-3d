//! Attributs par sommet et par coin portés par le maillage : couleurs, groupes de sommets
//! (poids nommés), formes (déplacements nommés) et normales de nuance figées. Une opération qui
//! garde l'indexation des sommets et des faces les laisse où ils sont (`pile::CONSERVENT`) ; une
//! subdivision donne aux nouveaux sommets ce que sa règle leur donne pour place ; `transfer` les
//! rend à une surface refaite d'après l'endroit le plus proche de celle d'avant. Sinon la pile les
//! abandonne, et le dit.
//!
//! Le squelette d'une figure tient dans les groupes, un par os et de son nom, et ses cibles de
//! morphisme dans les formes.

use crate::poly::geo::V;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Attributes {
    /// Une couleur RGBA (0 à 1) par sommet.
    pub colors: Option<Vec<[f64; 4]>>,
    /// Des poids (0 à 1) par sommet, par nom de groupe.
    pub groups: BTreeMap<String, Vec<f64>>,
    /// Le déplacement de chaque sommet quand une forme pèse un, par nom de forme.
    pub shapes: BTreeMap<String, Vec<V>>,
    /// Les normales de nuance par coin de face (une liste par face, une normale par coin).
    pub normals: Option<Vec<Vec<V>>>,
}

/// Ce que valent de nouveaux sommets d'après ceux d'avant : une règle pour tout ce qu'un sommet porte, sa place comprise. Une
/// règle ne prend que des moyennes : ce qui est linéaire en la place l'est encore, et des poids dont la somme fait un aussi.
pub trait Rule {
    fn carry<const N: usize>(&self, values: &[[f64; N]]) -> Vec<[f64; N]>;
}

impl Attributes {
    pub fn is_empty(&self) -> bool {
        self.of_points_is_empty() && self.normals.is_none()
    }

    /// Rien que les sommets portent. Les normales figées sont aux coins.
    pub fn of_points_is_empty(&self) -> bool {
        self.colors.is_none() && self.groups.is_empty() && self.shapes.is_empty()
    }

    /// Ce que les sommets portent, sur ceux d'une règle. Les normales figées, elles, ne suivent pas : elles sont de l'ancienne surface.
    pub fn carried(&self, rule: &impl Rule) -> Self {
        let weights = |group: &Vec<f64>| {
            let values: Vec<[f64; 1]> = group.iter().map(|w| [*w]).collect();
            rule.carry(&values).into_iter().map(|[w]| w).collect()
        };
        Self {
            colors: self.colors.as_ref().map(|colors| rule.carry(colors)),
            groups: self
                .groups
                .iter()
                .map(|(name, group)| (name.clone(), weights(group)))
                .collect(),
            shapes: self
                .shapes
                .iter()
                .map(|(name, shape)| (name.clone(), rule.carry(shape)))
                .collect(),
            normals: None,
        }
    }
}
