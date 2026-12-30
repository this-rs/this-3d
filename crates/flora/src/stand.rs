//! The trees of a world: a few of each species, at the ages and in the places that a forest has. What stands there are these, turned and scaled a little.

use crate::grow::{Site, Species, Tree, grow};
use crate::species::{beech, pine, spruce};

/// One of them.
pub struct Individual {
    /// 0: spruce, 1: beech, 2: pine.
    pub family: usize,
    pub species: Species,
    pub site: Site,
    pub seed: u64,
}
impl Individual {
    pub fn grown(&self) -> Tree {
        let mut tree = grow(&self.species, self.site, self.seed);
        if tree.height() > 8.0 {
            tree.browse(BROWSED);
        }
        tree
    }
}

/// How high deer reach, in metres, and a little more: a tree may stand there a third smaller than it is here.
const BROWSED: f32 = 2.6;

/// How many there are of each species.
pub const EACH: usize = 6;

/// Family by family: a sapling, two young ones, and three that are grown: in the open, at the edge of a wood, and inside.
pub fn stand() -> Vec<Individual> {
    let mut all = vec![];
    for (family, species) in [spruce as fn(u16) -> Species, beech, pine]
        .iter()
        .enumerate()
    {
        let sites = [
            (15, Site::Among(7.0)),
            (24, Site::Among(6.0)),
            (27, Site::Edge(3.5, 0.6)),
            (42, Site::Among(8.0)),
            (45, Site::Edge(4.0, 3.9)),
            (44, Site::Among(4.2)),
        ];
        for (n, (years, site)) in sites.into_iter().enumerate() {
            let seed = (100 * family + n + 1) as u64;
            let mut species = species(years);
            if n == 0 {
                // What is short in a grown tree is a branch in a sapling.
                species.least *= 0.5;
            }
            all.push(Individual {
                family,
                species,
                site,
                seed,
            });
        }
    }
    all
}
