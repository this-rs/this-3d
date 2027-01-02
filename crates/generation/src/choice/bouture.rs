//! Reuse native items and their finite constraints inside larger choices.
//! Every occurrence receives independent variables. Only the immutable
//! payload is shared. The expanded model still pays the original limits.

use super::{Budget, ChoiceModel, MAX_AXES, MAX_CLAUSES, Refusal, Resolved};
use std::ops::Range;
use std::sync::Arc;

#[derive(Debug)]
struct Slot<T> {
    path: String,
    item: Arc<T>,
    original: Arc<ChoiceModel>,
    axes: Range<usize>,
}

/// A reusable choice, including the original source objects. A leaf has
/// path "". Grouping qualifies paths with dots, as in "alcove.chair".
/// T can include the full producer, geometry, material and proof records.
/// Identity comes from that payload, never from the display name.
#[derive(Debug)]
pub struct Bouture<T> {
    model: Arc<ChoiceModel>,
    preferred: Vec<i32>,
    slots: Vec<Slot<T>>,
}

/// Borrows the exact plan that was solved. Editing the plan while using a
/// solution is impossible. A raw Resolved cannot be imported as a solution.
#[derive(Debug)]
pub struct Solution<'a, T> {
    plan: &'a Bouture<T>,
    witness: Resolved,
}

impl<T> Bouture<T> {
    pub fn leaf(item: Arc<T>, model: ChoiceModel, preferred: Vec<i32>) -> Result<Self, Refusal> {
        if preferred.len() != model.domains.len() {
            return Err(Refusal::Invalid);
        }
        let axes = 0..preferred.len();
        let model = Arc::new(model);
        Ok(Self {
            slots: vec![Slot {
                path: String::new(),
                item,
                original: Arc::clone(&model),
                axes,
            }],
            model,
            preferred,
        })
    }

    /// Compose whole models, including any previously added relations.
    /// Canonical order prevents host insertion order from affecting a replay.
    pub fn compose(children: &[(&str, &Self)]) -> Result<Self, Refusal> {
        if children.is_empty() || children.len() > MAX_AXES {
            return Err(Refusal::Invalid);
        }
        let mut children = children.to_vec();
        children.sort_unstable_by_key(|&(key, _)| key);
        if children.windows(2).any(|p| p[0].0 == p[1].0) {
            return Err(Refusal::Invalid);
        }
        let mut model = ChoiceModel {
            domains: Vec::new(),
            starts: Vec::new(),
            variables: 0,
            clauses: Vec::new(),
        };
        let mut preferred = Vec::new();
        let mut slots = Vec::new();
        for (name, child) in children {
            let m = &child.model;
            let base = model.domains.len();
            if name.is_empty()
                || name.len() > 64
                || !name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                || base + m.domains.len() > MAX_AXES
                || model.clauses.len() + m.clauses.len() > MAX_CLAUSES
            {
                return Err(Refusal::Invalid);
            }
            for s in &child.slots {
                let path = if s.path.is_empty() {
                    name.to_owned()
                } else {
                    format!("{name}.{}", s.path)
                };
                if path.len() > 64 {
                    return Err(Refusal::Invalid);
                }
                slots.push(Slot {
                    path,
                    item: Arc::clone(&s.item),
                    original: Arc::clone(&s.original),
                    axes: base + s.axes.start..base + s.axes.end,
                });
            }
            // Literals are signed, one-based indices. Domain starts and
            // witness slices are zero-based, in different index spaces.
            let shift = model.variables as i32;
            model
                .starts
                .extend(m.starts.iter().map(|n| n + model.variables));
            model.clauses.extend(m.clauses.iter().map(|clause| {
                clause
                    .iter()
                    .map(|&lit| lit + lit.signum() * shift)
                    .collect()
            }));
            model.domains.extend_from_slice(&m.domains);
            model.variables += m.variables;
            preferred.extend_from_slice(&child.preferred);
        }
        Ok(Self {
            model: Arc::new(model),
            preferred,
            slots,
        })
    }

    pub fn items(&self) -> impl Iterator<Item = (&str, &T)> {
        self.slots
            .iter()
            .map(|s| (s.path.as_str(), s.item.as_ref()))
    }

    /// Bind one relation to named occurrences and local axis indices.
    pub fn require(
        &mut self,
        ports: &[(&str, usize)],
        valid: impl Fn(&[i32]) -> bool,
    ) -> Result<(), Refusal> {
        if ports.len() > 4 {
            return Err(Refusal::Invalid);
        }
        let mut axes = Vec::with_capacity(ports.len());
        for &(name, local) in ports {
            let s = self
                .slots
                .iter()
                .find(|s| s.path == name)
                .ok_or(Refusal::Invalid)?;
            if local >= s.axes.len() {
                return Err(Refusal::Invalid);
            }
            axes.push(s.axes.start + local);
        }
        Arc::make_mut(&mut self.model).require(&axes, valid)
    }

    pub fn solve(&self, seed: u64, budget: Budget) -> Result<Solution<'_, T>, Refusal> {
        let witness = self.model.resolve(&self.preferred, seed, budget)?;
        self.model.verify(&witness)?;
        Ok(Solution {
            plan: self,
            witness,
        })
    }
}

impl<T> Solution<'_, T> {
    pub fn witness(&self) -> &Resolved {
        &self.witness
    }

    /// Recheck the local assignment against the original leaf, even when
    /// the host added further restrictions. Variables and clauses describe
    /// that leaf. Metrics belong to the joint solve and must not be summed.
    pub fn project(&self, path: &str) -> Result<crate::CheckedChoice<T>, Refusal>
    where
        T: Clone + PartialEq,
    {
        let slot = self
            .plan
            .slots
            .iter()
            .find(|s| s.path == path)
            .ok_or(Refusal::Invalid)?;
        let model = slot.original.as_ref();
        let local = Resolved {
            values: self.witness.values[slot.axes.clone()].to_vec(),
            variables: model.variables,
            clauses: model.clauses.len(),
            metrics: self.witness.metrics,
        };
        model.verify(&local)?;
        Ok(crate::CheckedChoice::from_verified(
            slot.item.as_ref().clone(),
            model.clone(),
            local,
        ))
    }

    pub fn instances(&self) -> impl Iterator<Item = (&str, &T, &[i32])> {
        self.plan.slots.iter().map(|s| {
            (
                s.path.as_str(),
                s.item.as_ref(),
                &self.witness.values[s.axes.clone()],
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const B: Budget = Budget {
        conflicts: 1000,
        decisions: 5000,
        propagations: 100000,
        steps: 100000,
    };

    #[test]
    fn nested_reuse_keeps_every_local_clause_and_solves_across_occurrences() {
        let source = Arc::new(vec![42, 18, 19]);
        let mut m = ChoiceModel::new(vec![vec![2, 4], vec![-4, -2, 1]]).unwrap();
        m.require(&[0, 1], |v| v[0] == -v[1]).unwrap();
        let leaf = Bouture::leaf(source.clone(), m, vec![2, -2]).unwrap();
        let mut pair = Bouture::compose(&[("a", &leaf), ("b", &leaf)]).unwrap();
        pair.require(&[("a", 0), ("b", 0)], |v| v[0] < v[1])
            .unwrap();
        let grouped = Bouture::compose(&[("west", &pair), ("east", &leaf)]).unwrap();
        let mut other = Bouture::compose(&[("east", &leaf), ("west", &pair)]).unwrap();
        let solution = grouped.solve(5, B).unwrap();
        assert_eq!(solution.witness(), other.solve(5, B).unwrap().witness());
        assert_eq!(solution.witness().variables, 15);
        for (name, original, v) in solution.instances() {
            assert!(std::ptr::eq(original, &*source));
            assert_eq!(v[0], -v[1]);
            if name == "west.a" {
                assert_eq!(v[0], 2);
            }
            if name == "west.b" {
                assert_eq!(v[0], 4);
            }
        }
        other
            .require(&[("east", 0), ("west.a", 0)], |v| v[0] < v[1])
            .unwrap();
        assert!(matches!(other.solve(5, B), Err(Refusal::Refuted)));
        assert!(grouped.solve(5, B).is_ok());
    }

    #[test]
    fn identity_limits_and_unresolved_choices_never_yield_partial_items() {
        let leaf = Bouture::leaf(
            Arc::new(()),
            ChoiceModel::new(vec![vec![1, 2]]).unwrap(),
            vec![1],
        )
        .unwrap();
        assert!(Bouture::compose(&[("a", &leaf), ("a", &leaf)]).is_err());
        assert!(Bouture::compose(&[("a.b", &leaf)]).is_err());
        let mut pair = Bouture::compose(&[("l", &leaf), ("r", &leaf)]).unwrap();
        assert!(pair.require(&[("l", 1)], |_| true).is_err());
        assert!(pair.require(&[("x", 0)], |_| true).is_err());
        assert!(pair.require(&[("r", 0), ("r", 0)], |_| true).is_err());
        let mut group = pair;
        for _ in 0..3 {
            group = Bouture::compose(&[("a", &group), ("b", &group)]).unwrap();
        }
        assert!(Bouture::compose(&[("a", &group), ("b", &group)]).is_err());
        let empty = Budget {
            conflicts: 0,
            decisions: 0,
            propagations: 0,
            steps: 0,
        };
        assert!(matches!(group.solve(1, empty), Err(Refusal::Unknown)));
    }
}
