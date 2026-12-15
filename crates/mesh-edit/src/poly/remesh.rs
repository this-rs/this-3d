//! Remaillage et retopologie simple.
//!
//! - `voxel` : rééchantillonne un volume fermé sur une grille régulière (surface nets exact :
//!   les sommets sont placés sur les croisements réels des arêtes de grille avec la surface) et
//!   rend des quads uniformes ; un lissage de Taubin optionnel adoucit l'escalier.
//! - `isotropic` : triangles de taille voisine de `edge_length` par coupe des arêtes longues,
//!   effondrement des courtes, bascule vers la valence 6, lissage tangent et reprojection sur la
//!   surface d'origine. Les bords ouverts et les arêtes vives (marquées ou plus pliées que
//!   `sharp_angle`) restent en place.
//! - `retopo` : décimation quadrique qui protège les arêtes vives, puis regroupement en quads.

use crate::poly::geo::{self, V};
use crate::poly::shrinkwrap::{closest_on_triangle, triangles_of};
use crate::poly::{
    Arete, Code, Erreur, Face, Maillage, Plafonds, Res, arete, decimation, sculpt, surface,
};
use std::collections::{BTreeMap, BTreeSet};

const MAX_NODES: usize = 4_000_000;

fn refuse(motif: impl Into<String>) -> Erreur {
    Erreur::de(Code::Parametre, motif)
}

/// Lissage de Taubin (λ|μ) des sommets : rétrécit très peu, contrairement au laplacien seul.
pub fn taubin(m: &mut Maillage, iterations: usize) {
    for _ in 0..iterations {
        for k in [0.5, -0.53] {
            let target = sculpt::smoothed(m);
            for (p, t) in m.positions.iter_mut().zip(target) {
                *p = geo::plus(*p, geo::fois(geo::moins(t, *p), k));
            }
        }
    }
}

/// Remaillage par voxels d'un volume fermé : des quads de côté voisin de `size`.
pub fn voxel(m: &Maillage, size: f64, smooth: usize, limits: Plafonds) -> Res<Maillage> {
    if m.ouvertures()? != 0 {
        return Err(Erreur::de(
            Code::NonFerme,
            "remesh voxel : le maillage a des bords ouverts — ferme-le d'abord ({op: \"fill\"}, {op: \"solidify\"})",
        ));
    }
    let tris = triangles_of(m);
    let (min, max) = m.boite();
    let dims: [usize; 3] = std::array::from_fn(|a| ((max[a] - min[a]) / size).ceil() as usize + 4);
    let nodes = dims[0]
        .checked_mul(dims[1])
        .and_then(|x| x.checked_mul(dims[2]))
        .unwrap_or(usize::MAX);
    if nodes > MAX_NODES {
        return Err(Erreur::de(
            Code::Plafond,
            format!(
                "remesh voxel : size {size} donne une grille de {}×{}×{} = {nodes} nœuds ({MAX_NODES} au plus) — augmente size",
                dims[0], dims[1], dims[2]
            ),
        ));
    }
    let origin: V = std::array::from_fn(|a| min[a] - 1.5 * size);
    let node = |i: [usize; 3]| (i[2] * dims[1] + i[1]) * dims[0] + i[0];
    // Pour chaque axe, les croisements de chaque ligne de la grille avec la surface, triés.
    let mut hits: [BTreeMap<(usize, usize), Vec<f64>>; 3] = Default::default();
    for axis in 0..3 {
        let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
        let mut buckets: BTreeMap<(usize, usize), Vec<usize>> = BTreeMap::new();
        for (t, tri) in tris.iter().enumerate() {
            let range = |c: usize| {
                let lo = tri.iter().map(|p| p[c]).fold(f64::MAX, f64::min);
                let hi = tri.iter().map(|p| p[c]).fold(f64::MIN, f64::max);
                (
                    ((lo - origin[c]) / size).floor().max(0.0) as usize,
                    (((hi - origin[c]) / size).ceil().max(0.0) as usize).min(dims[c] - 1),
                )
            };
            let (ru, rv) = (range(u), range(v));
            for j in ru.0..=ru.1 {
                for k in rv.0..=rv.1 {
                    buckets.entry((j, k)).or_default().push(t);
                }
            }
        }
        for ((j, k), list) in buckets {
            let mut o = [0.0; 3];
            o[u] = origin[u] + j as f64 * size;
            o[v] = origin[v] + k as f64 * size;
            let mut d = [0.0; 3];
            d[axis] = 1.0;
            let mut found: Vec<f64> = list
                .iter()
                .filter_map(|t| crate::poly::shrinkwrap::ray_triangle(o, d, tris[*t]))
                .collect();
            found.sort_by(f64::total_cmp);
            // Un rayon qui passe par une arête commune compte deux fois : on fond les doublons.
            found.dedup_by(|a, b| (*a - *b).abs() < 1e-9 * size);
            hits[axis].insert((j, k), found);
        }
    }
    // L'occupation de chaque nœud : la parité des croisements derrière lui, le long de x.
    let mut inside = vec![false; nodes];
    for ((j, k), h) in &hits[0] {
        for i in 0..dims[0] {
            let x = origin[0] + i as f64 * size;
            // Les croisements sont des abscisses absolues (le rayon part de 0 sur son axe).
            let count = h.iter().filter(|t| **t < x).count();
            if count % 2 == 1 {
                inside[node([i, *j, *k])] = true;
            }
        }
    }
    // Le croisement de l'arête de grille (n, n + axe) : la première intersection dans l'intervalle.
    let crossing = |i: [usize; 3], axis: usize| -> V {
        let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
        let lo = origin[axis] + i[axis] as f64 * size;
        let t = hits[axis]
            .get(&(i[u], i[v]))
            .and_then(|h| {
                h.iter()
                    .copied()
                    .find(|t| *t >= lo - 1e-12 && *t <= lo + size + 1e-12)
            })
            .unwrap_or(lo + size * 0.5);
        let mut p = [0.0; 3];
        p[axis] = t;
        p[u] = origin[u] + i[u] as f64 * size;
        p[v] = origin[v] + i[v] as f64 * size;
        p
    };
    // Un sommet par cellule traversée : la moyenne des croisements de ses arêtes.
    let mut vertex_of: BTreeMap<[usize; 3], u32> = BTreeMap::new();
    let mut out = Maillage::default();
    let cells = [dims[0] - 1, dims[1] - 1, dims[2] - 1];
    for k in 0..cells[2] {
        for j in 0..cells[1] {
            for i in 0..cells[0] {
                let corner =
                    |c: usize| inside[node([i + (c & 1), j + (c >> 1 & 1), k + (c >> 2 & 1)])];
                if (0..8).all(|c| corner(c) == corner(0)) {
                    continue;
                }
                let (mut sum, mut n) = ([0.0; 3], 0.0);
                for axis in 0..3 {
                    let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                    for (du, dv) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                        let mut a = [i, j, k];
                        a[u] += du;
                        a[v] += dv;
                        let mut b = a;
                        b[axis] += 1;
                        if inside[node(a)] != inside[node(b)] {
                            sum = geo::plus(sum, crossing(a, axis));
                            n += 1.0;
                        }
                    }
                }
                vertex_of.insert([i, j, k], out.positions.len() as u32);
                out.positions.push(geo::fois(sum, 1.0 / n));
            }
        }
    }
    for k in 1..cells[2] {
        for j in 1..cells[1] {
            for i in 1..cells[0] {
                for axis in 0..3 {
                    let a = [i, j, k];
                    let mut b = a;
                    b[axis] += 1;
                    if b[axis] >= dims[axis] || inside[node(a)] == inside[node(b)] {
                        continue;
                    }
                    let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                    let ring: Option<Vec<u32>> = [(-1i64, -1i64), (0, -1), (0, 0), (-1, 0)]
                        .iter()
                        .map(|(du, dv)| {
                            let mut c = a;
                            c[u] = (c[u] as i64 + du) as usize;
                            c[v] = (c[v] as i64 + dv) as usize;
                            vertex_of.get(&c).copied()
                        })
                        .collect();
                    let Some(mut quad) = ring else { continue };
                    if !inside[node(a)] {
                        quad.reverse();
                    }
                    out.faces.push(Face::de(quad));
                }
            }
        }
    }
    if out.faces.is_empty() {
        return Err(Erreur::de(
            Code::Vide,
            format!(
                "remesh voxel : size {size} est trop grand pour ce volume (aucune cellule traversée) — baisse size"
            ),
        ));
    }
    out.compacter();
    taubin(&mut out, smooth);
    out.dans(limits)?;
    Ok(out)
}

type Tri = [u32; 3];

struct Soup {
    pos: Vec<V>,
    tris: Vec<Tri>,
    /// (matière, marques) de chaque triangle.
    attrs: Vec<(u16, u32)>,
    sharp: BTreeSet<Arete>,
}

fn edges_of(t: &Tri) -> [Arete; 3] {
    [arete(t[0], t[1]), arete(t[1], t[2]), arete(t[2], t[0])]
}

impl Soup {
    /// Les arêtes de bord et les arêtes vives (marquées, ou plus pliées que `angle`).
    fn feature_edges(&self, angle: Option<f64>) -> BTreeSet<Arete> {
        let mut count: BTreeMap<Arete, Vec<usize>> = BTreeMap::new();
        for (i, t) in self.tris.iter().enumerate() {
            for e in edges_of(t) {
                count.entry(e).or_default().push(i);
            }
        }
        let cos = angle.map(|a| a.to_radians().cos() - 1e-9);
        let mut set = self.sharp.clone();
        for (e, f) in &count {
            if f.len() == 1 {
                set.insert(*e);
            } else if let (Some(cos), [a, b]) = (cos, f.as_slice())
                && geo::scalaire(self.normal(*a), self.normal(*b)) < cos
            {
                set.insert(*e);
            }
        }
        set
    }

    fn normal(&self, t: usize) -> V {
        let [a, b, c] = self.tris[t].map(|i| self.pos[i as usize]);
        geo::unite(geo::vectoriel(geo::moins(b, a), geo::moins(c, a)))
    }

    fn vertex_triangles(&self) -> Vec<Vec<usize>> {
        let mut vt = vec![Vec::new(); self.pos.len()];
        for (i, t) in self.tris.iter().enumerate() {
            t.iter().for_each(|v| vt[*v as usize].push(i));
        }
        vt
    }

    /// Coupe toutes les arêtes de longueur > `max` ; rend le nombre de coupes.
    fn split(&mut self, max: f64) -> usize {
        let mut mids: BTreeMap<Arete, u32> = BTreeMap::new();
        for t in &self.tris {
            for e in edges_of(t) {
                if geo::distance(self.pos[e.0 as usize], self.pos[e.1 as usize]) > max
                    && !mids.contains_key(&e)
                {
                    mids.insert(e, 0);
                }
            }
        }
        for (e, id) in mids.iter_mut() {
            *id = self.pos.len() as u32;
            let p = geo::entre(self.pos[e.0 as usize], self.pos[e.1 as usize], 0.5);
            self.pos.push(p);
        }
        let old = std::mem::take(&mut self.tris);
        let attrs = std::mem::take(&mut self.attrs);
        let (mut tris, mut attrs_new): (Vec<Tri>, Vec<(u16, u32)>) = (Vec::new(), Vec::new());
        for (t, at) in old.into_iter().zip(attrs) {
            let e = edges_of(&t);
            let m: [Option<u32>; 3] = std::array::from_fn(|i| mids.get(&e[i]).copied());
            let push = |tri: Tri, tris: &mut Vec<Tri>, attrs: &mut Vec<(u16, u32)>| {
                tris.push(tri);
                attrs.push(at);
            };
            match m.iter().filter(|x| x.is_some()).count() {
                0 => push(t, &mut tris, &mut attrs_new),
                1 => {
                    let i = (0..3).find(|i| m[*i].is_some()).unwrap_or(0);
                    let (a, b, c, mid) = (t[i], t[(i + 1) % 3], t[(i + 2) % 3], m[i].unwrap_or(0));
                    push([a, mid, c], &mut tris, &mut attrs_new);
                    push([mid, b, c], &mut tris, &mut attrs_new);
                }
                2 => {
                    // Le sommet partagé par les deux arêtes coupées : v[i + 1] quand e[i], e[i + 1].
                    let i = (0..3)
                        .find(|i| m[*i].is_some() && m[(*i + 1) % 3].is_some())
                        .unwrap_or(0);
                    let (a, b, c) = (t[i], t[(i + 1) % 3], t[(i + 2) % 3]);
                    let (m0, m1) = (m[i].unwrap_or(0), m[(i + 1) % 3].unwrap_or(0));
                    push([m0, b, m1], &mut tris, &mut attrs_new);
                    let (d1, d2) = (
                        geo::distance(self.pos[a as usize], self.pos[m1 as usize]),
                        geo::distance(self.pos[m0 as usize], self.pos[c as usize]),
                    );
                    if d1 <= d2 {
                        push([a, m0, m1], &mut tris, &mut attrs_new);
                        push([a, m1, c], &mut tris, &mut attrs_new);
                    } else {
                        push([m0, m1, c], &mut tris, &mut attrs_new);
                        push([a, m0, c], &mut tris, &mut attrs_new);
                    }
                }
                _ => {
                    let (a, b, c) = (t[0], t[1], t[2]);
                    let (ab, bc, ca) = (m[0].unwrap_or(0), m[1].unwrap_or(0), m[2].unwrap_or(0));
                    for tri in [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]] {
                        push(tri, &mut tris, &mut attrs_new);
                    }
                }
            }
        }
        self.tris = tris;
        self.attrs = attrs_new;
        // Une arête vive coupée donne deux moitiés vives.
        let cut: Vec<Arete> = self
            .sharp
            .iter()
            .copied()
            .filter(|e| mids.contains_key(e))
            .collect();
        for e in cut {
            self.sharp.remove(&e);
            let mid = mids[&e];
            self.sharp.insert(arete(e.0, mid));
            self.sharp.insert(arete(e.1, mid));
        }
        mids.len()
    }

    /// Effondre les arêtes de longueur < `min` sans créer d'arête > `max`, sans retourner de
    /// triangle, en gardant les sommets de bord/vifs. Rend le nombre d'effondrements.
    fn collapse(&mut self, min: f64, max: f64, feature: &BTreeSet<Arete>) -> usize {
        let vt = self.vertex_triangles();
        let mut pinned = vec![false; self.pos.len()];
        for e in feature {
            pinned[e.0 as usize] = true;
            pinned[e.1 as usize] = true;
        }
        let mut edges: Vec<(f64, Arete)> = self
            .tris
            .iter()
            .flat_map(edges_of)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(|e| {
                (
                    geo::distance(self.pos[e.0 as usize], self.pos[e.1 as usize]),
                    e,
                )
            })
            .filter(|(l, e)| *l < min && !feature.contains(e))
            .collect();
        edges.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)));
        let mut locked = vec![false; self.pos.len()];
        let mut dead = vec![false; self.tris.len()];
        let mut done = 0;
        for (_, (a, b)) in edges {
            if locked[a as usize]
                || locked[b as usize]
                || (pinned[a as usize] && pinned[b as usize])
            {
                continue;
            }
            // Le survivant est le sommet épinglé, sinon a.
            let (keep, gone) = if pinned[b as usize] { (b, a) } else { (a, b) };
            let shared: Vec<usize> = vt[keep as usize]
                .iter()
                .copied()
                .filter(|t| self.tris[*t].contains(&gone))
                .collect();
            let ring = |v: u32| -> BTreeSet<u32> {
                vt[v as usize]
                    .iter()
                    .flat_map(|t| self.tris[*t])
                    .filter(|x| *x != v)
                    .collect()
            };
            let (ra, rb) = (ring(keep), ring(gone));
            if shared.len() != 2 || ra.intersection(&rb).count() != 2 {
                continue;
            }
            let target = if pinned[keep as usize] {
                self.pos[keep as usize]
            } else {
                geo::entre(self.pos[keep as usize], self.pos[gone as usize], 0.5)
            };
            let mut ok = true;
            for t in vt[gone as usize].iter().chain(&vt[keep as usize]) {
                if shared.contains(t) {
                    continue;
                }
                let tri = self.tris[*t];
                let moved = |x: u32| {
                    if x == keep || x == gone {
                        target
                    } else {
                        self.pos[x as usize]
                    }
                };
                let nn = geo::vectoriel(
                    geo::moins(moved(tri[1]), moved(tri[0])),
                    geo::moins(moved(tri[2]), moved(tri[0])),
                );
                if geo::norme(nn) < 1e-14 || geo::scalaire(geo::unite(nn), self.normal(*t)) < 0.3 {
                    ok = false;
                    break;
                }
                for x in tri {
                    if x != keep && x != gone && geo::distance(moved(x), target) > max {
                        ok = false;
                    }
                }
            }
            if !ok {
                continue;
            }
            for v in [keep, gone] {
                locked[v as usize] = true;
                for t in &vt[v as usize] {
                    self.tris[*t]
                        .iter()
                        .for_each(|x| locked[*x as usize] = true);
                }
            }
            for t in &shared {
                dead[*t] = true;
            }
            for t in &vt[gone as usize] {
                self.tris[*t]
                    .iter_mut()
                    .filter(|x| **x == gone)
                    .for_each(|x| *x = keep);
            }
            self.pos[keep as usize] = target;
            done += 1;
        }
        let mut i = 0;
        self.tris.retain(|_| {
            i += 1;
            !dead[i - 1]
        });
        i = 0;
        self.attrs.retain(|_| {
            i += 1;
            !dead[i - 1]
        });
        done
    }

    /// Bascule les arêtes intérieures qui rapprochent les valences de 6 (4 au bord).
    fn flip(&mut self, feature: &BTreeSet<Arete>) -> usize {
        let mut val = vec![0i64; self.pos.len()];
        let mut owners: BTreeMap<Arete, Vec<usize>> = BTreeMap::new();
        for (i, t) in self.tris.iter().enumerate() {
            for e in edges_of(t) {
                owners.entry(e).or_default().push(i);
            }
        }
        let mut border = vec![false; self.pos.len()];
        for (e, o) in &owners {
            val[e.0 as usize] += 1;
            val[e.1 as usize] += 1;
            if o.len() == 1 {
                border[e.0 as usize] = true;
                border[e.1 as usize] = true;
            }
        }
        let goal = |v: u32| if border[v as usize] { 4 } else { 6 };
        let mut locked = vec![false; self.pos.len()];
        let mut done = 0;
        let keys: Vec<Arete> = owners.keys().copied().collect();
        for e in keys {
            let o = &owners[&e];
            if o.len() != 2 || feature.contains(&e) {
                continue;
            }
            let (t0, t1) = (o[0], o[1]);
            let opp = |t: usize| {
                self.tris[t]
                    .iter()
                    .copied()
                    .find(|x| *x != e.0 && *x != e.1)
                    .unwrap_or(0)
            };
            let (c, d) = (opp(t0), opp(t1));
            if [e.0, e.1, c, d].iter().any(|v| locked[*v as usize])
                || owners.contains_key(&arete(c, d))
            {
                continue;
            }
            let dev = |v: u32, delta: i64| (val[v as usize] + delta - goal(v)).pow(2);
            let before = dev(e.0, 0) + dev(e.1, 0) + dev(c, 0) + dev(d, 0);
            let after = dev(e.0, -1) + dev(e.1, -1) + dev(c, 1) + dev(d, 1);
            if after >= before {
                continue;
            }
            // Orientation de t0 : (a, b, c) avec a → b dans le sens de t0.
            let tri = self.tris[t0];
            let k = (0..3)
                .find(|k| arete(tri[*k], tri[(*k + 1) % 3]) == e)
                .unwrap_or(0);
            let (a, b) = (tri[k], tri[(k + 1) % 3]);
            let (n0, n1) = (self.normal(t0), self.normal(t1));
            let (pa, pb, pc, pd) = (
                self.pos[a as usize],
                self.pos[b as usize],
                self.pos[c as usize],
                self.pos[d as usize],
            );
            // (a, d, c) et (d, b, c) : mêmes sens que (a, b, c) et (b, a, d).
            let new0 = geo::vectoriel(geo::moins(pd, pa), geo::moins(pc, pa));
            let new1 = geo::vectoriel(geo::moins(pb, pd), geo::moins(pc, pd));
            if geo::norme(new0) < 1e-14
                || geo::norme(new1) < 1e-14
                || geo::scalaire(geo::unite(new0), n0) < 0.5
                || geo::scalaire(geo::unite(new1), n1) < 0.5
                || geo::scalaire(geo::unite(new0), geo::unite(new1)) < 0.5
            {
                continue;
            }
            self.tris[t0] = [a, d, c];
            self.tris[t1] = [d, b, c];
            for v in [a, b, c, d] {
                locked[v as usize] = true;
            }
            done += 1;
        }
        done
    }

    /// Lissage tangent des sommets libres, puis reprojection sur la surface d'origine.
    fn relax(&mut self, feature: &BTreeSet<Arete>, original: &[[V; 3]], reproject: bool) {
        let mut pinned = vec![false; self.pos.len()];
        for e in feature {
            pinned[e.0 as usize] = true;
            pinned[e.1 as usize] = true;
        }
        let mut near: Vec<BTreeSet<u32>> = vec![BTreeSet::new(); self.pos.len()];
        let mut normal = vec![[0.0; 3]; self.pos.len()];
        for t in &self.tris {
            let n = geo::vectoriel(
                geo::moins(self.pos[t[1] as usize], self.pos[t[0] as usize]),
                geo::moins(self.pos[t[2] as usize], self.pos[t[0] as usize]),
            );
            for k in 0..3 {
                near[t[k] as usize].insert(t[(k + 1) % 3]);
                near[t[k] as usize].insert(t[(k + 2) % 3]);
                normal[t[k] as usize] = geo::plus(normal[t[k] as usize], n);
            }
        }
        let old = self.pos.clone();
        for v in 0..self.pos.len() {
            if pinned[v] || near[v].is_empty() {
                continue;
            }
            let avg = geo::fois(
                near[v]
                    .iter()
                    .fold([0.0; 3], |s, j| geo::plus(s, old[*j as usize])),
                1.0 / near[v].len() as f64,
            );
            let n = geo::unite(normal[v]);
            let d = geo::moins(avg, old[v]);
            let tangent = geo::moins(d, geo::fois(n, geo::scalaire(d, n)));
            let mut p = geo::plus(old[v], geo::fois(tangent, 0.5));
            if reproject
                && let Some(q) = original
                    .iter()
                    .map(|t| closest_on_triangle(p, *t))
                    .min_by(|a, b| geo::distance(*a, p).total_cmp(&geo::distance(*b, p)))
            {
                p = q;
            }
            self.pos[v] = p;
        }
    }
}

/// Remaillage isotrope. `edge_length` : la longueur d'arête visée ; `sharp_angle` : protège aussi
/// les arêtes dont le pli dépasse cet angle (degrés).
pub fn isotropic(
    m: &Maillage,
    edge_length: f64,
    iterations: usize,
    sharp_angle: Option<f64>,
    limits: Plafonds,
) -> Res<Maillage> {
    let mut work = m.clone();
    let all = vec![true; work.faces.len()];
    surface::trianguler(&mut work, &all);
    work.topo()?;
    let original = triangles_of(&work);
    let area: f64 = work
        .faces
        .iter()
        .enumerate()
        .map(|(f, _)| geo::norme(work.normale_aire(f)) * 0.5)
        .sum();
    let estimate = (area / (edge_length * edge_length * 3f64.sqrt() / 4.0)).ceil() as usize;
    if estimate > limits.max_faces {
        return Err(Erreur::de(
            Code::Plafond,
            format!(
                "remesh isotropic : edge_length {edge_length} donne environ {estimate} triangles (plafond {}) — augmente edge_length",
                limits.max_faces
            ),
        ));
    }
    let reproject =
        (original.len() as u128) * (work.positions.len().max(estimate / 2) as u128) <= 80_000_000;
    let mut soup = Soup {
        pos: work.positions.clone(),
        tris: work
            .faces
            .iter()
            .map(|f| [f.sommets[0], f.sommets[1], f.sommets[2]])
            .collect(),
        attrs: work.faces.iter().map(|f| (f.matiere, f.marques)).collect(),
        sharp: work.vives.keys().copied().collect(),
    };
    let (lo, hi) = (edge_length * 4.0 / 5.0, edge_length * 4.0 / 3.0);
    for _ in 0..iterations {
        for _ in 0..4 {
            if soup.split(hi) == 0 {
                break;
            }
            if soup.tris.len() > limits.max_faces {
                return Err(Erreur::de(
                    Code::Plafond,
                    format!(
                        "remesh isotropic : plus de {} triangles — augmente edge_length",
                        limits.max_faces
                    ),
                ));
            }
        }
        let feature = soup.feature_edges(sharp_angle);
        soup.collapse(lo, hi, &feature);
        let feature = soup.feature_edges(sharp_angle);
        soup.flip(&feature);
        let feature = soup.feature_edges(sharp_angle);
        soup.relax(&feature, &original, reproject);
    }
    let mut out = Maillage {
        positions: soup.pos,
        ..Default::default()
    };
    for (t, (matiere, marques)) in soup.tris.iter().zip(soup.attrs) {
        out.faces.push(Face {
            sommets: t.to_vec(),
            uv: None,
            matiere,
            marques,
        });
    }
    out.vives = soup
        .sharp
        .into_iter()
        .map(|e| (e, crate::poly::VIVE_INFINIE))
        .collect();
    out.compacter();
    out.dans(limits)?;
    Ok(out)
}

/// Retopologie simple : décime vers `faces` faces (en quads si `quads`) en protégeant les
/// arêtes vives (marquées ou plus pliées que `sharp_angle`), puis regroupe les triangles en
/// quads. Rend le nombre de faces final.
pub fn retopo(m: &mut Maillage, faces: usize, quads: bool, sharp_angle: f64) -> Res<usize> {
    if faces < 4 {
        return Err(refuse("retopo : faces vise au moins 4 faces"));
    }
    let target = if quads { faces * 2 } else { faces };
    let all = vec![true; m.faces.len()];
    surface::trianguler(m, &all);
    // Les arêtes vives détectées par l'angle deviennent des marques : elles survivent à l'effondrement.
    let topo = m.topo_tolerante();
    let cos = sharp_angle.to_radians().cos() - 1e-9;
    let found: Vec<Arete> = m.aretes().into_iter().filter(|e| matches!((topo.face(e.0, e.1), topo.face(e.1, e.0)), (Some(f), Some(g)) if geo::scalaire(m.normale(f), m.normale(g)) < cos)).collect();
    found.into_iter().for_each(|e| {
        m.vives.entry(e).or_insert(crate::poly::VIVE_INFINIE);
    });
    decimation::decimer_protege(m, target, Some(sharp_angle))?;
    if quads {
        surface::quadranguler(m, 35.0, false);
    }
    Ok(m.faces.len())
}
