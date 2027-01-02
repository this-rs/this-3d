//! Small reusable discrete design model. Variables are dimensions/options, not
//! pre-enumerated objects. Local geometric relations compile to finite-domain
//! clauses; actual choice is made by the common this-inert-generator CDCL.
//! A checked SAT model is a permission to construct geometry, not a physical
//! certification. A refutation must replay; UNKNOWN never constructs anything.

use this_inert_generator::cdcl_open::{Budget, Metrics, Options, Solver, Witness, rup_refutes};

pub mod bouture;

const MAX_AXES: usize = 24;
const MAX_CLAUSES: usize = 262_144;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChoiceModel {
    domains: Vec<Vec<i32>>,
    starts: Vec<usize>,
    variables: usize,
    clauses: Vec<Vec<i32>>,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resolved {
    pub values: Vec<i32>,
    pub metrics: Metrics,
    pub variables: usize,
    pub clauses: usize,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    Invalid,
    Refuted,
    Unverified,
    Unknown,
    Engine(String),
}
impl ChoiceModel {
    pub fn new(domains: Vec<Vec<i32>>) -> Result<Self, Refusal> {
        if domains.is_empty()
            || domains.len() > MAX_AXES
            || domains
                .iter()
                .any(|d| d.is_empty() || d.len() > 32 || d.windows(2).any(|p| p[0] >= p[1]))
        {
            return Err(Refusal::Invalid);
        }
        let mut starts = Vec::new();
        let mut variables = 0;
        for d in &domains {
            starts.push(variables);
            variables += d.len();
        }
        let mut out = Self {
            domains,
            starts,
            variables,
            clauses: Vec::new(),
        };
        for i in 0..out.domains.len() {
            let lits: Vec<_> = (0..out.domains[i].len()).map(|j| out.lit(i, j)).collect();
            out.clauses.push(lits.clone());
            for (j, &a) in lits.iter().enumerate() {
                for &b in &lits[j + 1..] {
                    out.clauses.push(vec![-a, -b]);
                }
            }
        }
        Ok(out)
    }
    fn lit(&self, i: usize, j: usize) -> i32 {
        (self.starts[i] + j + 1) as i32
    }
    /// Add a local relation. Only this relation's small tuple space is visited,
    /// never the Cartesian product of complete designs. No solver substitutes.
    pub fn require(
        &mut self,
        axes: &[usize],
        valid: impl Fn(&[i32]) -> bool,
    ) -> Result<(), Refusal> {
        if axes.is_empty()
            || axes.len() > 4
            || axes.iter().any(|&a| a >= self.domains.len())
            || axes.iter().enumerate().any(|(i, a)| axes[..i].contains(a))
        {
            return Err(Refusal::Invalid);
        }
        let count = axes
            .iter()
            .map(|&a| self.domains[a].len())
            .product::<usize>();
        if count > 65_536 || self.clauses.len() + count > MAX_CLAUSES {
            return Err(Refusal::Invalid);
        }
        for mut k in 0..count {
            let mut values = Vec::with_capacity(axes.len());
            let mut clause = Vec::with_capacity(axes.len());
            for &a in axes {
                let j = k % self.domains[a].len();
                k /= self.domains[a].len();
                values.push(self.domains[a][j]);
                clause.push(-self.lit(a, j));
            }
            if !valid(&values) {
                self.clauses.push(clause);
            }
        }
        Ok(())
    }
    /// Re-evaluate the exact domains and clauses using only the reported
    /// values. Counts are structural; metrics do not certify a witness.
    pub fn verify(&self, witness: &Resolved) -> Result<(), Refusal> {
        if witness.values.len() != self.domains.len()
            || witness.variables != self.variables
            || witness.clauses != self.clauses.len()
        {
            return Err(Refusal::Unverified);
        }
        let mut assignment = vec![false; self.variables];
        for (i, domain) in self.domains.iter().enumerate() {
            let j = domain
                .binary_search(&witness.values[i])
                .map_err(|_| Refusal::Unverified)?;
            assignment[self.starts[i] + j] = true;
        }
        if self.clauses.iter().all(|c| {
            c.iter()
                .any(|&lit| assignment[lit.unsigned_abs() as usize - 1] == (lit > 0))
        }) {
            Ok(())
        } else {
            Err(Refusal::Unverified)
        }
    }

    /// Bind one actual verified solver result to this exact finite model and
    /// the caller's typed immutable source brief. No second solve or search.
    pub fn resolve_for<B: PartialEq>(
        self,
        brief: B,
        preferred: &[i32],
        seed: u64,
        budget: Budget,
    ) -> Result<crate::CheckedChoice<B>, Refusal> {
        let resolved = self.resolve(preferred, seed, budget)?;
        self.verify(&resolved)?;
        Ok(crate::CheckedChoice::from_verified(brief, self, resolved))
    }

    pub fn resolve(
        &self,
        preferred: &[i32],
        seed: u64,
        budget: Budget,
    ) -> Result<Resolved, Refusal> {
        if preferred.len() != self.domains.len() {
            return Err(Refusal::Invalid);
        }
        let map_err = |e| Refusal::Engine(format!("{e:?}"));
        let mut solver = Solver::new(Options {
            seed,
            proof_literals: 2_000_000,
            ..Options::default()
        });
        solver.reserve(self.variables).map_err(map_err)?;
        for c in &self.clauses {
            solver.add_clause(c).map_err(map_err)?;
        }
        for (i, d) in self.domains.iter().enumerate() {
            let choose = d
                .iter()
                .enumerate()
                .min_by_key(|(_, v)| v.abs_diff(preferred[i]))
                .unwrap()
                .0;
            for j in 0..d.len() {
                let l = self.lit(i, j);
                solver
                    .prefer(if j == choose { l } else { -l })
                    .map_err(map_err)?;
            }
        }
        let attempt = solver.solve(&[], budget).map_err(map_err)?;
        match attempt.witness {
            Witness::Model(assignment) => {
                if assignment.len() != self.variables
                    || !self.clauses.iter().all(|clause| {
                        clause
                            .iter()
                            .any(|&x| assignment[x.unsigned_abs() as usize - 1] == (x > 0))
                    })
                {
                    return Err(Refusal::Unverified);
                }
                let mut values = Vec::with_capacity(self.domains.len());
                for (i, d) in self.domains.iter().enumerate() {
                    let chosen: Vec<_> = d
                        .iter()
                        .enumerate()
                        .filter(|(j, _)| assignment[self.starts[i] + *j])
                        .map(|(_, x)| *x)
                        .collect();
                    if chosen.len() != 1 {
                        return Err(Refusal::Unverified);
                    }
                    values.push(chosen[0]);
                }
                Ok(Resolved {
                    values,
                    metrics: attempt.metrics,
                    variables: self.variables,
                    clauses: self.clauses.len(),
                })
            }
            Witness::Refuted {
                core,
                lemmas: Some(lemmas),
            } if core.is_empty()
                && rup_refutes(self.variables, &self.clauses, &core, &lemmas, 30_000_000)
                    == Some(true) =>
            {
                Err(Refusal::Refuted)
            }
            Witness::Refuted { .. } => Err(Refusal::Unverified),
            Witness::Unknown => Err(Refusal::Unknown),
        }
    }
}
