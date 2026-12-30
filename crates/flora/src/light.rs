//! What is left of the sky at a place: the leaves are a cloud in cells, and each ray loses in it what Beer and Lambert say.

use glam::{IVec3, Vec3};

/// Directions that share the sphere evenly (a spiral by the golden angle), from the highest to the lowest.
pub fn directions(many: usize) -> Vec<Vec3> {
    (0..many)
        .map(|k| {
            let y = 1.0 - (2 * k + 1) as f32 / many as f32;
            let (s, c) = (k as f32 * 2.399_963).sin_cos();
            let r = (1.0 - y * y).sqrt();
            Vec3::new(r * c, y, r * s)
        })
        .collect()
}

/// The leaves of a tree, in cells: how much area of them there is in each cubic metre.
pub struct Canopy {
    cell: f32,
    low: Vec3,
    size: IVec3,
    area: Vec<f32>,
}
impl Canopy {
    /// `leaves`: where, and how many square metres.
    pub fn new(cell: f32, leaves: impl Iterator<Item = (Vec3, f32)> + Clone) -> Self {
        let (low, high) = (leaves.clone()).fold((Vec3::splat(-0.5), Vec3::splat(0.5)), |b, l| {
            (b.0.min(l.0), b.1.max(l.0))
        });
        let low = low - 2.0 * cell;
        let size = ((high - low) / cell).ceil().as_ivec3() + 3;
        let mut c = Canopy {
            cell,
            low,
            size,
            area: vec![0.0; (size.x * size.y * size.z) as usize],
        };
        // Each leaf counts for the eight cells around it: a cloud that jumps from cell to cell would tell a branch to turn for nothing.
        for (p, a) in leaves {
            let q = (p - low) / cell - 0.5;
            let (first, t) = (q.floor(), q - q.floor());
            for k in 0..8 {
                let o = Vec3::new((k & 1) as f32, (k >> 1 & 1) as f32, (k >> 2) as f32);
                let by = (o * t + (1.0 - o) * (1.0 - t)).element_product();
                if let Some(at) = c.at((first + o).as_ivec3()) {
                    c.area[at] += by * a / cell.powi(3);
                }
            }
        }
        c
    }
    fn at(&self, i: IVec3) -> Option<usize> {
        (i.cmpge(IVec3::ZERO).all() && i.cmplt(self.size).all())
            .then(|| ((i.y * self.size.z + i.z) * self.size.x + i.x) as usize)
    }
    /// How much of the light that comes from there gets to `p`. (Leaves that are turned any way stop half of what their area would.)
    pub fn through(&self, p: Vec3, from: Vec3) -> f32 {
        let step = 0.9 * self.cell;
        let mut q = (p + from * 0.8 * self.cell - self.low) / self.cell;
        let along = from * 0.9;
        let mut thick = 0.0;
        for _ in 0..200 {
            match self.at(q.floor().as_ivec3()) {
                Some(k) => thick += self.area[k],
                None => break,
            }
            if thick * step > 12.0 {
                break;
            }
            q += along;
        }
        (-0.5 * thick * step).exp()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A layer of leaves of which there are `n` square metres above each square metre of ground lets through `exp(−n/2)` straight down, and `exp(−n/2 sin h)`
    /// from `h` above the horizon (Beer and Lambert).
    #[test]
    fn a_layer_of_leaves_takes_what_beer_and_lambert_say() {
        let step = 0.1;
        let n = 2.4;
        let leaves: Vec<(Vec3, f32)> = (0..80 * 80 * 40)
            .map(|k| {
                let (x, z, y) = (k % 80, k / 80 % 80, k / 6400);
                let p = Vec3::new(x as f32 - 40.0, y as f32 + 8.0, z as f32 - 40.0) * step;
                (p, n * step * step / 40.0)
            })
            .collect();
        let canopy = Canopy::new(0.2, leaves.iter().copied());
        for high in [1.0f32, 0.9, 0.8] {
            let d = Vec3::new((1.0 - high * high).sqrt(), high, 0.0);
            let (got, told) = (canopy.through(Vec3::ZERO, d), (-0.5 * n / high).exp());
            assert!(
                (got / told - 1.0).abs() < 0.06,
                "{got}, and {told} by the book"
            );
        }
        assert!(canopy.through(Vec3::new(0.0, 6.5, 0.0), Vec3::Y) > 0.99);
    }

    #[test]
    fn directions_share_the_sphere() {
        let all = directions(400);
        let sum: Vec3 = all.iter().sum();
        assert!(sum.length() < 1.0);
        let up = all.iter().filter(|d| d.y > 0.5).count();
        assert!(
            (98..=102).contains(&up),
            "a quarter of it is higher than 30°: {up}"
        );
    }
}
