//! La pile d'opérations du moteur : `apply_stack` joue une liste JSON de 64 opérations au plus
//! sur un maillage polygonal, tout ou rien, et rend le maillage et un journal (une ligne par
//! opération). `dry_run` rejoue la pile entière pour la valider et la chiffrer sans rendre le
//! maillage. Équivalent de `appliquer` de `modelage` (this-game), dont elle reprend le format.

use crate::poly::{self, Code, Erreur, Maillage, Plafonds};
use serde_json::Value;

/// Au plus 64 opérations par pile (boolean/shrinkwrap : leurs sous-piles comptent à part).
pub const MAX_OPS: usize = 64;

#[derive(Debug)]
pub struct StackResult {
    pub mesh: Maillage,
    pub journal: Vec<String>,
    pub dry_run: bool,
}

/// Joue la pile sur `start` (vide pour partir d'une forme). Refuse plus de [`MAX_OPS`]
/// opérations, un maillage de départ invalide, ou la première opération qui échoue (« ops[i] »).
pub fn apply_stack(
    start: Maillage,
    ops: &[Value],
    limits: Plafonds,
    dry_run: bool,
) -> Result<StackResult, Erreur> {
    if ops.len() > MAX_OPS {
        return Err(Erreur::de(
            Code::Plafond,
            format!(
                "apply_stack : {} opérations, {MAX_OPS} au plus — découpe la pile",
                ops.len()
            ),
        ));
    }
    if !start.faces.is_empty() {
        start.valider(limits)?;
    }
    let r = poly::appliquer(start, ops, limits)?;
    Ok(StackResult {
        mesh: r.maillage,
        journal: r.journal,
        dry_run,
    })
}
