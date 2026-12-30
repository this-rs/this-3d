//! Common generation stages, not an object catalog or another solver.
//! Finite discrete relations are solved by the existing common CDCL engine.
//! Actual continuous geometry is supplied by a native domain producer and is
//! measured independently before admission. A receipt is scoped evidence,
//! not a certificate of navigation, mechanics, anatomy, or photorealism.

pub mod choice;
pub mod continuous;
#[cfg(feature = "native-cook")]
pub mod cook;
pub mod descent;
pub mod native;
#[cfg(all(feature = "web", target_arch = "wasm32"))]
mod stand;
#[cfg(feature = "terrain")]
pub mod terrain;
#[cfg(all(feature = "web", target_arch = "wasm32"))]
mod web;
use choice::{ChoiceModel, Refusal, Resolved};
/// Runtime consumers may depend on this sibling directly without a solver or authoring dependencies.
pub use this_3d_measured_asset as measured_asset;
pub use this_inert_generator::cdcl_open;
pub use this_inert_generator::cdcl_open::Budget;

/// The exact finite problem, source context and independently checked witness
/// are immutable. Public compatibility `Resolved` values alone are not permissions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CheckedChoice<B> {
    brief: B,
    model: ChoiceModel,
    resolved: Resolved,
}
impl<B: PartialEq> CheckedChoice<B> {
    pub(crate) fn from_verified(brief: B, model: ChoiceModel, resolved: Resolved) -> Self {
        Self {
            brief,
            model,
            resolved,
        }
    }
    pub fn brief(&self) -> &B {
        &self.brief
    }
    pub fn resolved(&self) -> &Resolved {
        &self.resolved
    }
    pub fn verify_context(&self, expected: &B) -> Result<(), Refusal> {
        if &self.brief != expected {
            return Err(Refusal::Unverified);
        }
        self.model.verify(&self.resolved)
    }
    /// A finite-model receipt is not interchangeable just because it has the
    /// same variable count or happens to satisfy another compatible brief.
    pub fn verify_for(&self, expected: &B, model: &ChoiceModel) -> Result<(), Refusal> {
        if &self.model != model {
            return Err(Refusal::Unverified);
        }
        self.verify_context(expected)
    }
    /// Discrete→continuous boundary. The producer makes actual continuous
    /// geometry; the independent measurement must run on that exact output.
    /// UNKNOWN or a refused candidate never reaches the measurement or admission.
    pub fn realize<G, R, E>(
        &self,
        expected: &B,
        produce: impl FnOnce(&Resolved) -> Candidate<G, E>,
        measure: impl FnOnce(&B, &Resolved, &G) -> Result<R, E>,
    ) -> Result<Admitted<'_, B, G, R>, StageRefusal<E>> {
        self.verify_context(expected)
            .map_err(StageRefusal::Choice)?;
        let geometry = match produce(&self.resolved) {
            Candidate::Produced(g) => g,
            Candidate::Unknown => return Err(StageRefusal::Unknown),
            Candidate::Refused(e) => return Err(StageRefusal::Construction(e)),
        };
        let evidence =
            measure(&self.brief, &self.resolved, &geometry).map_err(StageRefusal::Measurement)?;
        Ok(Admitted {
            choice: self,
            geometry,
            evidence,
        })
    }
}
/// A continuous producer (native authoring, dynamics or another existing
/// algorithm) returns an actual candidate; search exhaustion is not a proof.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Candidate<G, E> {
    Produced(G),
    Unknown,
    Refused(E),
}
impl<G, E> From<Result<G, E>> for Candidate<G, E> {
    fn from(r: Result<G, E>) -> Self {
        match r {
            Ok(g) => Self::Produced(g),
            Err(e) => Self::Refused(e),
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StageRefusal<E> {
    Choice(Refusal),
    Unknown,
    Construction(E),
    Measurement(E),
}
/// Scoped admission, not universal physical validation. Geometry and evidence
/// remain paired in this type; dismantling it drops that type-level admission.
#[derive(Debug)]
pub struct Admitted<'a, B, G, R> {
    choice: &'a CheckedChoice<B>,
    geometry: G,
    evidence: R,
}
impl<'a, B, G, R> Admitted<'a, B, G, R> {
    pub fn choice(&self) -> &'a CheckedChoice<B> {
        self.choice
    }
    pub fn geometry(&self) -> &G {
        &self.geometry
    }
    pub fn evidence(&self) -> &R {
        &self.evidence
    }
    pub fn into_parts(self) -> (G, R) {
        (self.geometry, self.evidence)
    }
}
/// A native geometry receipt can qualify geometry, but material and physics are
/// independent obligations. `Unqualified` and `NotRequested` never satisfy a required gate.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Evidence<T> {
    Qualified(T),
    Unqualified,
    NotRequested,
}
impl<T> Evidence<T> {
    pub fn require(&self) -> Result<&T, Refusal> {
        match self {
            Self::Qualified(v) => Ok(v),
            _ => Err(Refusal::Unverified),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use this_3d_mesh_edit::{Limits, poly::primitives::nappe};
    const BUDGET: Budget = Budget {
        conflicts: 1000,
        decisions: 1000,
        propagations: 10000,
        steps: 10000,
    };
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    struct TerrainBrief {
        revision: u32,
        width_mm: i32,
        max_rise_mm: i32,
    }
    fn problem() -> ChoiceModel {
        let mut m = ChoiceModel::new(vec![vec![1000, 2000], vec![100, 300]]).unwrap();
        m.require(&[0, 1], |v| v[1] * 10 <= v[0]).unwrap();
        m
    }
    #[test]
    fn generic_open_terrain_candidate_and_wrong_context_are_checked() {
        let b = TerrainBrief {
            revision: 3,
            width_mm: 2000,
            max_rise_mm: 100,
        };
        let mut m = problem();
        m.require(&[0], |v| v[0] == b.width_mm).unwrap();
        m.require(&[1], |v| v[0] <= b.max_rise_mm).unwrap();
        let checked = m.clone().resolve_for(b, &[2000, 100], 11, BUDGET).unwrap();
        assert_eq!(checked.resolved().values, [2000, 100]);
        checked.verify_for(&b, &m).unwrap();
        assert_eq!(checked.verify_for(&b, &problem()), Err(Refusal::Unverified));
        assert_eq!(
            checked.verify_context(&TerrainBrief { revision: 4, ..b }),
            Err(Refusal::Unverified)
        );
        let mut false_values = checked.resolved().clone();
        false_values.values[1] = 300;
        assert_eq!(m.verify(&false_values), Err(Refusal::Unverified));
        let actual = checked
            .realize(
                &b,
                |v| {
                    let w = f64::from(v.values[0]) / 1000.;
                    let rise = f64::from(v.values[1]) / 1000.;
                    let mut plane = nappe([w, 1.], [2, 2]);
                    for p in &mut plane.positions {
                        p[1] = rise * (p[0] / w + 0.5);
                    }
                    Candidate::<_, String>::Produced(plane)
                },
                |brief, _, mesh| {
                    let lo = mesh
                        .positions
                        .iter()
                        .map(|p| p[1])
                        .fold(f64::INFINITY, f64::min);
                    let hi = mesh
                        .positions
                        .iter()
                        .map(|p| p[1])
                        .fold(f64::NEG_INFINITY, f64::max);
                    if (hi - lo) * 1000. > f64::from(brief.max_rise_mm) + 1e-8 {
                        return Err("terrain rise exceeds brief".into());
                    }
                    native::admit_mesh(mesh, native::Topology::OrientableSurface, Limits::default())
                },
            )
            .unwrap();
        assert!(actual.evidence().receipt().boundary_edges > 0);
        assert!(actual.evidence().receipt().signed_volume_m3.is_none());
        assert!(actual.evidence().receipt().metric_chart.is_none());
        assert!(
            native::admit_mesh(
                actual.geometry(),
                native::Topology::ClosedPositiveVolume,
                Limits::default()
            )
            .is_err()
        );
        // A geometry produced with an incompatible slope never receives admission.
        let bad = checked.realize(
            &b,
            |_| Candidate::<_, String>::Produced(300),
            |_, _, actual| {
                if *actual <= 100 {
                    Ok(())
                } else {
                    Err("independent slope refusal".into())
                }
            },
        );
        assert!(matches!(bad, Err(StageRefusal::Measurement(_))));
    }
    #[test]
    fn unknown_and_unqualified_evidence_cannot_enter_generation() {
        let m = problem();
        let checked = m.resolve_for(0u8, &[1000, 100], 9, BUDGET).unwrap();
        let called = Cell::new(false);
        let r = checked.realize(
            &0u8,
            |_| Candidate::<usize, &str>::Unknown,
            |_, _, _| {
                called.set(true);
                Ok(())
            },
        );
        assert!(matches!(r, Err(StageRefusal::Unknown)));
        assert!(!called.get());
        let r = checked.realize(
            &1u8,
            |_| {
                called.set(true);
                Candidate::<usize, &str>::Produced(0)
            },
            |_, _, _| Ok(()),
        );
        assert!(matches!(r, Err(StageRefusal::Choice(Refusal::Unverified))));
        assert!(!called.get());
        assert!(Evidence::<()>::Unqualified.require().is_err());
        assert!(Evidence::<()>::NotRequested.require().is_err());
        let m = ChoiceModel::new(vec![vec![1, 2], vec![1, 2]]).unwrap();
        let zero = Budget {
            conflicts: 0,
            decisions: 0,
            propagations: 0,
            steps: 0,
        };
        assert!(matches!(
            m.resolve_for(0u8, &[1, 1], 9, zero),
            Err(Refusal::Unknown)
        ));
    }
}
