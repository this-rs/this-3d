//! Admission of a genuinely continuous producer, with no synthetic SAT model.
use crate::{Candidate, StageRefusal};

/// The exact brief, native geometry and scoped evidence stay together. This
/// does not authorize other subsystem gates, e.g. navigation or materials.
#[derive(Debug)]
pub struct ContinuousAdmitted<B, G, R> {
    brief: B,
    geometry: G,
    evidence: R,
}
impl<B, G, R> ContinuousAdmitted<B, G, R> {
    pub fn brief(&self) -> &B {
        &self.brief
    }
    pub fn geometry(&self) -> &G {
        &self.geometry
    }
    pub fn evidence(&self) -> &R {
        &self.evidence
    }
    pub fn into_parts(self) -> (B, G, R) {
        (self.brief, self.geometry, self.evidence)
    }
}

/// Keep the producer's equations/search and refusal semantics untouched.
/// Neither budget exhaustion nor a refused construction may reach measurement;
/// the caller must explicitly supply and qualify a different brief instead.
pub fn realize<B, G, R, E>(
    brief: B,
    produce: impl FnOnce(&B) -> Candidate<G, E>,
    measure: impl FnOnce(&B, &G) -> Result<R, E>,
) -> Result<ContinuousAdmitted<B, G, R>, StageRefusal<E>> {
    let geometry = match produce(&brief) {
        Candidate::Produced(g) => g,
        Candidate::Unknown => return Err(StageRefusal::Unknown),
        Candidate::Refused(e) => return Err(StageRefusal::Construction(e)),
    };
    let evidence = measure(&brief, &geometry).map_err(StageRefusal::Measurement)?;
    Ok(ContinuousAdmitted {
        brief,
        geometry,
        evidence,
    })
}
