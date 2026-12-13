use crate::{Error, Interval as I, checked};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    X,
    Y,
    Z,
}
impl Axis {
    pub fn index(self) -> usize {
        match self {
            Self::X => 0,
            Self::Y => 1,
            Self::Z => 2,
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Orientation {
    LowWall,
    HighWall,
}
#[derive(Clone, Copy, Debug)]
pub struct GridSpec {
    pub shape: [usize; 3],
    pub h: f64,
    pub density: f64,
    pub geometry_epoch: u64,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FaceKind {
    Wall,
    Interior,
    Surface,
    Tangent,
}
#[derive(Clone, Copy, Debug)]
pub struct Face {
    pub component: usize,
    pub kind: FaceKind,
    pub local: [usize; 3],
    pub left: Option<usize>,
    pub right: Option<usize>,
    pub sign: f64,
    pub mass: f64,
    pub aperture: f64,
    pub mass_exact: I,
    pub aperture_exact: I,
}
#[derive(Clone, Copy, Debug)]
pub struct Cell {
    pub local: [usize; 3],
    pub volume: f64,
    pub volume_exact: I,
    pub centroid_from_wall: I,
}
#[derive(Debug)]
pub struct PlanarSlab<'a> {
    pub(crate) spec: GridSpec,
    pub(crate) axis: usize,
    pub(crate) transverse: [usize; 2],
    pub(crate) orientation: Orientation,
    pub(crate) layers: usize,
    pub(crate) full: usize,
    pub(crate) alpha: f64,
    pub(crate) nb: usize,
    pub(crate) nc: usize,
    fractions: &'a [f64],
}
impl<'a> PlanarSlab<'a> {
    pub const fn geometry_workspace_len() -> usize {
        0
    }
    pub fn from_fractions(
        spec: GridSpec,
        axis: Axis,
        orientation: Orientation,
        fractions: &'a [f64],
        workspace: &mut [f64],
    ) -> Result<Self, Error> {
        if !workspace.is_empty() {
            return Err(Error::Length);
        }
        let count = spec
            .shape
            .iter()
            .try_fold(1usize, |a, &b| a.checked_mul(b))
            .ok_or(Error::Geometry)?;
        if spec.shape.iter().any(|&n| n < 2)
            || count > 4096
            || !(1.0 / 1024.0..=1024.0).contains(&spec.h)
            || !(1.0 / 1024.0..=1048576.0).contains(&spec.density)
        {
            return Err(Error::Geometry);
        }
        if fractions.len() != count {
            return Err(Error::Length);
        }
        let a = axis.index();
        let transverse = match a {
            0 => [1, 2],
            1 => [0, 2],
            _ => [0, 1],
        };
        let mut g = Self {
            spec,
            axis: a,
            transverse,
            orientation,
            layers: 0,
            full: 0,
            alpha: 0.0,
            nb: spec.shape[transverse[0]],
            nc: spec.shape[transverse[1]],
            fractions,
        };
        let n = spec.shape[a];
        let mut dry = false;
        for i in 0..n {
            let v = fractions[g.base_index(i, 0, 0)];
            if v == 1.0 && !dry && g.alpha == 0.0 {
                g.full += 1;
                g.layers += 1;
            } else if (0.25..1.0).contains(&v) && !dry && g.alpha == 0.0 && g.full > 0 {
                g.alpha = v;
                g.layers += 1;
            } else if v == 0.0 {
                dry = true;
            } else {
                return Err(Error::Geometry);
            }
            for k in 0..g.nc {
                for j in 0..g.nb {
                    if fractions[g.base_index(i, j, k)] != v {
                        return Err(Error::Geometry);
                    }
                }
            }
        }
        if g.full == 0 || !dry {
            return Err(Error::Geometry);
        }
        for f in 0..g.face_count() {
            let x = g.face(f)?;
            checked(x.mass)?;
            checked(x.aperture)?;
            if !x.mass_exact.valid()
                || !x.aperture_exact.valid()
                || !x.mass_exact.contains(x.mass)
                || !x.aperture_exact.contains(x.aperture)
                || x.mass <= 0.0
                || x.mass_exact.lo <= 0.0
            {
                return Err(Error::Geometry);
            }
        }
        Ok(g)
    }
    fn base_index(&self, i: usize, j: usize, k: usize) -> usize {
        let mut xyz = [0; 3];
        xyz[self.axis] = match self.orientation {
            Orientation::LowWall => i,
            Orientation::HighWall => self.spec.shape[self.axis] - 1 - i,
        };
        xyz[self.transverse[0]] = j;
        xyz[self.transverse[1]] = k;
        xyz[0] + self.spec.shape[0] * (xyz[1] + self.spec.shape[1] * xyz[2])
    }
    pub fn fractions(&self) -> &[f64] {
        self.fractions
    }
    pub fn spec(&self) -> GridSpec {
        self.spec
    }
    pub fn layer_count(&self) -> usize {
        self.layers
    }
    pub fn transverse_shape(&self) -> [usize; 2] {
        [self.nb, self.nc]
    }
    pub fn sign(&self) -> f64 {
        if self.orientation == Orientation::LowWall {
            1.0
        } else {
            -1.0
        }
    }
    pub fn cell_count(&self) -> usize {
        self.layers * self.nb * self.nc
    }
    pub fn face_count(&self) -> usize {
        (3 * self.layers + 1) * self.nb * self.nc
    }
    pub fn workspace_len(&self) -> Result<usize, Error> {
        self.face_count()
            .checked_mul(8)
            .and_then(|v| {
                self.cell_count()
                    .checked_mul(11)
                    .and_then(|c| v.checked_add(c))
            })
            .ok_or(Error::Length)
    }
    pub fn cell_index(&self, i: usize, j: usize, k: usize) -> Result<usize, Error> {
        if i >= self.layers || j >= self.nb || k >= self.nc {
            Err(Error::Index)
        } else {
            Ok(i + self.layers * (j + self.nb * k))
        }
    }
    pub(crate) fn width(&self, i: usize) -> f64 {
        if i < self.full {
            self.spec.h
        } else {
            self.alpha * self.spec.h
        }
    }
    pub(crate) fn width_exact(&self, i: usize) -> I {
        if i < self.full {
            I::point(self.spec.h)
        } else {
            I::point(self.alpha) * I::point(self.spec.h)
        }
    }
    pub fn cell(&self, c: usize) -> Result<Cell, Error> {
        if c >= self.cell_count() {
            return Err(Error::Index);
        }
        let i = c % self.layers;
        let j = (c / self.layers) % self.nb;
        let k = c / self.layers / self.nb;
        let h = I::point(self.spec.h);
        let d = self.width_exact(i);
        Ok(Cell {
            local: [i, j, k],
            volume: (self.spec.h * self.spec.h) * self.width(i),
            volume_exact: (h * h) * d,
            centroid_from_wall: I::point(i as f64) * h + d / I::point(2.0),
        })
    }
    pub fn face(&self, f: usize) -> Result<Face, Error> {
        if f >= self.face_count() {
            return Err(Error::Index);
        }
        let p = self.cell_count();
        let normals = (self.layers + 1) * self.nb * self.nc;
        let h = self.spec.h;
        let hi = I::point(h);
        let rho = self.spec.density;
        let ri = I::point(rho);
        if f < normals {
            let i = f % (self.layers + 1);
            let j = (f / (self.layers + 1)) % self.nb;
            let k = f / (self.layers + 1) / self.nb;
            let left = if i > 0 {
                Some(self.cell_index(i - 1, j, k)?)
            } else {
                None
            };
            let right = if i < self.layers {
                Some(self.cell_index(i, j, k)?)
            } else {
                None
            };
            let (d, di, kind) = if i == 0 {
                (
                    self.width(0) / 2.0,
                    self.width_exact(0) / I::point(2.0),
                    FaceKind::Wall,
                )
            } else if i == self.layers {
                (
                    self.width(i - 1) / 2.0,
                    self.width_exact(i - 1) / I::point(2.0),
                    FaceKind::Surface,
                )
            } else {
                (
                    (self.width(i - 1) + self.width(i)) / 2.0,
                    (self.width_exact(i - 1) + self.width_exact(i)) / I::point(2.0),
                    FaceKind::Interior,
                )
            };
            Ok(Face {
                component: self.axis,
                kind,
                local: [i, j, k],
                left,
                right,
                sign: self.sign(),
                mass: (rho * (h * h)) * d,
                aperture: h * h,
                mass_exact: (ri * (hi * hi)) * di,
                aperture_exact: hi * hi,
            })
        } else {
            let block = (f - normals) / p;
            let c = (f - normals) % p;
            let [i, j, k] = self.cell(c)?.local;
            let next = if block == 0 {
                self.cell_index(i, (j + 1) % self.nb, k)?
            } else {
                self.cell_index(i, j, (k + 1) % self.nc)?
            };
            let di = self.width_exact(i);
            Ok(Face {
                component: self.transverse[block],
                kind: FaceKind::Tangent,
                local: [i, j, k],
                left: Some(c),
                right: Some(next),
                sign: 1.0,
                mass: (rho * self.width(i)) * (h * h),
                aperture: self.width(i) * h,
                mass_exact: (ri * di) * (hi * hi),
                aperture_exact: di * hi,
            })
        }
    }
}
