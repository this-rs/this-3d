//! Ropes, sheets and cloth as lattices: the twins of `ropeLattice`,
//! `sheetLattice` and `clothLattice`.

use crate::lattice::{Air, Bend, Contact, LIMIT, Link, MAX_NODES, Node, Spec};
use crate::read::{Error, finite};

fn refuse<T>(message: impl Into<String>) -> Result<T, Error> {
    Err(Error(format!("spring lattice: {}", message.into())))
}

/// What every line or net of beads is made of.
#[derive(Clone, Debug)]
pub struct Common {
    pub dt: f64,
    pub gravity: [f64; 3],
    pub verlet: bool,
    /// Metres between neighbours.
    pub spacing: f64,
    /// Kilograms a node.
    pub mass: f64,
    /// N/m of each link.
    pub stiffness: f64,
    pub damping: f64,
    pub break_strain: Option<f64>,
    pub toughness: Option<f64>,
    /// N·m² for a rope, N·m for a sheet.
    pub bend: f64,
    pub contact: Option<Contact>,
    pub pinned: Vec<usize>,
}
impl Default for Common {
    fn default() -> Common {
        Common {
            dt: 1. / 480.,
            gravity: [0.; 3],
            verlet: true,
            spacing: 0.1,
            mass: 0.01,
            stiffness: 100.,
            damping: 0.,
            break_strain: None,
            toughness: None,
            bend: 0.,
            contact: None,
            pinned: Vec::new(),
        }
    }
}
impl Common {
    fn node(&self, i: usize, position: [f64; 3]) -> Node {
        Node {
            mass: self.mass,
            position,
            velocity: [0.; 3],
            pinned: self.pinned.contains(&i),
        }
    }
    fn link(&self, a: usize, b: usize, stiffness: f64, rest: f64) -> Link {
        Link {
            a,
            b,
            stiffness,
            rest,
            damping: self.damping,
            break_strain: self.break_strain,
            toughness: self.toughness,
        }
    }
    fn spec(&self) -> Spec {
        Spec {
            dt: self.dt,
            gravity: self.gravity,
            verlet: self.verlet,
            nodes: Vec::new(),
            links: Vec::new(),
            bends: Vec::new(),
            faces: Vec::new(),
            air: None,
            contact: self.contact,
        }
    }
}
fn far(nodes: &[Node], a: usize, b: usize) -> f64 {
    let (p, q) = (&nodes[a].position, &nodes[b].position);
    let (x, y, z) = (q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    (x * x + y * y + z * z).sqrt()
}
fn within(vector: &[f64; 3]) -> bool {
    vector.iter().all(|v| finite(*v, -LIMIT, LIMIT))
}
fn straight(a: usize, b: usize, c: usize, stiffness: f64) -> Bend {
    Bend {
        a,
        b,
        c,
        stiffness,
        rest: 0.,
        damping: 0.,
        yields: None,
    }
}

/// A straight rope of `segments` links from `from` along `direction`. What comes of it is checked when it is read.
pub fn rope(
    common: &Common,
    segments: usize,
    from: [f64; 3],
    direction: [f64; 3],
) -> Result<Spec, Error> {
    if !(1..MAX_NODES).contains(&segments) {
        return refuse("invalid segments");
    }
    if !within(&from)
        || !within(&direction)
        || !finite(common.spacing, 1e-9, LIMIT)
        || !finite(common.bend, 0., 1e12)
    {
        return refuse("invalid rope");
    }
    let [x, y, z] = direction;
    let length = (x * x + y * y + z * z).sqrt();
    if length <= 0. {
        return refuse("invalid rope direction");
    }
    let unit = direction.map(|v| v / length);
    let mut spec = common.spec();
    spec.nodes = (0..=segments)
        .map(|i| {
            let at = [0, 1, 2].map(|k| from[k] + unit[k] * common.spacing * i as f64);
            common.node(i, at)
        })
        .collect();
    spec.links = (0..segments)
        .map(|i| common.link(i, i + 1, common.stiffness, common.spacing))
        .collect();
    if common.bend > 0. {
        let stiffness = common.bend / common.spacing;
        spec.bends = (0..segments - 1)
            .map(|i| straight(i, i + 1, i + 2, stiffness))
            .collect();
    }
    Ok(spec)
}

/// Where a sheet lies: node `column + row * columns` is at `origin + spacing (across column + along row)`.
#[derive(Clone, Copy, Debug)]
pub struct Plane {
    pub columns: usize,
    pub rows: usize,
    pub origin: [f64; 3],
    pub across: [f64; 3],
    pub along: [f64; 3],
}
impl Default for Plane {
    fn default() -> Plane {
        Plane {
            columns: 2,
            rows: 2,
            origin: [0.; 3],
            across: [1., 0., 0.],
            along: [0., 0., 1.],
        }
    }
}
/// A sheet. `shear` adds both diagonals of every square; with `air`, two faces to a square.
pub fn sheet(common: &Common, plane: &Plane, shear: f64, air: Option<Air>) -> Result<Spec, Error> {
    let Plane {
        columns,
        rows,
        origin,
        across,
        along,
    } = *plane;
    if !(1..=MAX_NODES).contains(&columns) {
        return refuse("invalid columns");
    }
    if !(1..=MAX_NODES).contains(&rows) {
        return refuse("invalid rows");
    }
    if columns * rows > MAX_NODES
        || ![origin, across, along].iter().all(within)
        || !finite(common.spacing, 1e-9, LIMIT)
        || !finite(shear, 0., 1e12)
        || !finite(common.bend, 0., 1e12)
    {
        return refuse("invalid sheet");
    }
    let mut spec = common.spec();
    for row in 0..rows {
        for column in 0..columns {
            let at = [0, 1, 2].map(|k| {
                origin[k] + common.spacing * (across[k] * column as f64 + along[k] * row as f64)
            });
            spec.nodes.push(common.node(column + row * columns, at));
        }
    }
    for row in 0..rows {
        for column in 0..columns {
            let i = column + row * columns;
            let mut join = |a: usize, b: usize, stiffness: f64| {
                let rest = far(&spec.nodes, a, b);
                spec.links.push(common.link(a, b, stiffness, rest));
            };
            if column + 1 < columns {
                join(i, i + 1, common.stiffness);
            }
            if row + 1 < rows {
                join(i, i + columns, common.stiffness);
            }
            if shear > 0. && column + 1 < columns && row + 1 < rows {
                join(i, i + columns + 1, shear);
                join(i + 1, i + columns, shear);
            }
        }
    }
    if common.bend > 0. {
        spec.bends = plate_bends(columns, rows, common.bend);
    }
    if air.is_some() {
        spec.faces = sheet_faces(columns, rows)?;
        spec.air = air;
    }
    Ok(spec)
}
/// Two triangles for each square of a sheet. The diagonal turns from one to the
/// next: they lean no way more than another.
///
/// # Errors
///
/// Without a row or a column, or with more nodes than a lattice has.
pub fn sheet_faces(columns: usize, rows: usize) -> Result<Vec<[usize; 3]>, Error> {
    if !(1..=MAX_NODES).contains(&columns) {
        return refuse("invalid columns");
    }
    if !(1..=MAX_NODES / columns).contains(&rows) {
        return refuse("invalid rows");
    }
    let mut out = Vec::with_capacity(2 * (columns - 1) * (rows - 1));
    for row in 0..rows - 1 {
        for column in 0..columns - 1 {
            let a = column + row * columns;
            let (b, c, d) = (a + 1, a + columns, a + columns + 1);
            out.extend(if (row + column) % 2 == 1 {
                [[a, c, b], [b, c, d]]
            } else {
                [[a, c, d], [a, d, b]]
            });
        }
    }
    Ok(out)
}
/// Bends along the rows, the columns and both diagonals, weighed so that a plate of Poisson's ratio 1/3 comes out.
fn plate_bends(columns: usize, rows: usize, bend: f64) -> Vec<Bend> {
    let mut out = Vec::new();
    let reach = |k: usize, n: usize| {
        1. + (if k == 1 { 0.5 } else { 0. }) + (if k + 2 == n { 0.5 } else { 0. })
    };
    for row in 0..rows {
        for column in 0..columns {
            let i = column + row * columns;
            let inside = column > 0 && column + 1 < columns;
            let within = row > 0 && row + 1 < rows;
            let slant = bend / 3. * reach(column, columns) * reach(row, rows);
            if inside {
                let share = if within { 1. } else { 0.5 };
                out.push(straight(i - 1, i, i + 1, 2. * bend / 3. * share));
            }
            if within {
                let share = if inside { 1. } else { 0.5 };
                out.push(straight(
                    i - columns,
                    i,
                    i + columns,
                    2. * bend / 3. * share,
                ));
            }
            if inside && within {
                out.push(straight(i - columns - 1, i, i + columns + 1, slant));
                out.push(straight(i - columns + 1, i, i + columns - 1, slant));
            }
        }
    }
    out
}

/// A sheet of a material: Young's modulus in Pa, thickness in m, density in kg/m³. `common` says the rest; its mass, its
/// stiffness and its bend are not read.
pub fn cloth(
    common: &Common,
    plane: &Plane,
    young: f64,
    thickness: f64,
    density: f64,
    air: Option<Air>,
) -> Result<Spec, Error> {
    let spacing = common.spacing;
    if !finite(young, 1e-3, 1e13)
        || !finite(thickness, 1e-7, 10.)
        || !finite(density, 1e-3, 1e5)
        || !finite(spacing, 1e-9, LIMIT)
    {
        return refuse("invalid cloth");
    }
    let common = Common {
        mass: density * thickness * spacing * spacing,
        stiffness: 3. * young * thickness / 4.,
        bend: 3. * young * thickness * thickness * thickness / 32.,
        ..common.clone()
    };
    let mut spec = sheet(&common, plane, 3. * young * thickness / 8., air)?;
    let (columns, rows) = (plane.columns, plane.rows);
    let edge = |i: usize| {
        let column = i % columns;
        (
            column == 0 || column == columns - 1,
            i < columns || i >= columns * (rows - 1),
        )
    };
    // At the edge a node has half the material around it, a quarter at a corner; so has a link that runs along it.
    for (i, node) in spec.nodes.iter_mut().enumerate() {
        let (column, row) = edge(i);
        node.mass *= (if column { 0.5 } else { 1. }) * (if row { 0.5 } else { 1. });
    }
    for link in &mut spec.links {
        let (a, b) = (edge(link.a), edge(link.b));
        if (link.b == link.a + 1 && a.1 && b.1 && rows > 1)
            || (link.b == link.a + columns && a.0 && b.0 && columns > 1)
        {
            link.stiffness /= 2.;
        }
    }
    Ok(spec)
}
