//! Les vecteurs du noyau : trois `f64`, des fonctions libres, rien d'autre. Ce qui se fait nombre à nombre vaut pour toute
//! longueur : un poids suit la règle d'un point.

use std::array::from_fn;

pub type V = [f64; 3];

pub fn plus<const N: usize>(a: [f64; N], b: [f64; N]) -> [f64; N] {
    from_fn(|i| a[i] + b[i])
}

pub fn moins(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub fn fois<const N: usize>(a: [f64; N], k: f64) -> [f64; N] {
    a.map(|x| x * k)
}

pub fn scalaire(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn vectoriel(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub fn norme(a: V) -> f64 {
    scalaire(a, a).sqrt()
}

pub fn distance(a: V, b: V) -> f64 {
    norme(moins(a, b))
}

/// Le vecteur unitaire, ou zéro si `a` est (presque) nul.
pub fn unite(a: V) -> V {
    let n = norme(a);
    if n > 1e-12 {
        fois(a, 1.0 / n)
    } else {
        [0.0; 3]
    }
}

pub fn entre<const N: usize>(a: [f64; N], b: [f64; N], t: f64) -> [f64; N] {
    plus(fois(a, 1.0 - t), fois(b, t))
}

/// La normale de Newell d'un polygone (non normalisée : deux fois son aire orientée).
pub fn newell(points: &[V]) -> V {
    let mut n = [0.0; 3];
    for (i, p) in points.iter().enumerate() {
        let q = points[(i + 1) % points.len()];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]);
        n[1] += (p[2] - q[2]) * (p[0] + q[0]);
        n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    n
}

pub fn centre<const N: usize>(points: &[[f64; N]]) -> [f64; N] {
    let mut c = [0.0; N];
    for p in points {
        c = plus(c, *p);
    }
    fois(c, 1.0 / points.len().max(1) as f64)
}

/// Deux vecteurs unitaires perpendiculaires à `n` (unitaire), tels que `u × v = n`.
pub fn base(n: V) -> (V, V) {
    let aide = if n[0].abs() < 0.9 {
        [1.0, 0.0, 0.0]
    } else {
        [0.0, 1.0, 0.0]
    };
    let u = unite(vectoriel(aide, n));
    (u, vectoriel(n, u))
}

/// Rotation d'angles d'Euler XYZ en degrés, comme le moteur : `R = Rx · Ry · Rz`.
pub fn tourner(p: V, degres: V) -> V {
    let [x, y, z] = degres.map(f64::to_radians);
    let (sz, cz) = z.sin_cos();
    let p = [p[0] * cz - p[1] * sz, p[0] * sz + p[1] * cz, p[2]];
    let (sy, cy) = y.sin_cos();
    let p = [p[0] * cy + p[2] * sy, p[1], -p[0] * sy + p[2] * cy];
    let (sx, cx) = x.sin_cos();
    [p[0], p[1] * cx - p[2] * sx, p[1] * sx + p[2] * cx]
}

/// Rotation de `p` autour de l'axe unitaire `axe` passant par l'origine (Rodrigues).
pub fn autour(p: V, axe: V, radians: f64) -> V {
    let (s, c) = radians.sin_cos();
    plus(
        plus(fois(p, c), fois(vectoriel(axe, p), s)),
        fois(axe, scalaire(axe, p) * (1.0 - c)),
    )
}

pub fn boite(points: impl Iterator<Item = V>) -> (V, V) {
    let (mut min, mut max) = ([f64::MAX; 3], [f64::MIN; 3]);
    for p in points {
        for a in 0..3 {
            min[a] = min[a].min(p[a]);
            max[a] = max[a].max(p[a]);
        }
    }
    (min, max)
}

/// La triangulation d'un polygone simple (convexe ou non, sommets alignés admis) par oreilles :
/// à chaque pas, l'oreille la mieux formée. Rend des triplets de rangs dans `points`.
pub fn oreilles(points: &[V]) -> Vec<[usize; 3]> {
    let n = points.len();
    if n < 3 {
        return Vec::new();
    }
    if n == 3 {
        return vec![[0, 1, 2]];
    }
    let normale = unite(newell(points));
    if normale == [0.0; 3] {
        return (1..n - 1).map(|i| [0, i, i + 1]).collect();
    }
    let (u, v) = base(normale);
    let plan: Vec<[f64; 2]> = points
        .iter()
        .map(|p| [scalaire(*p, u), scalaire(*p, v)])
        .collect();
    let croix = |a: usize, b: usize, c: usize| {
        (plan[b][0] - plan[a][0]) * (plan[c][1] - plan[a][1])
            - (plan[b][1] - plan[a][1]) * (plan[c][0] - plan[a][0])
    };
    let carre =
        |a: usize, b: usize| (plan[a][0] - plan[b][0]).powi(2) + (plan[a][1] - plan[b][1]).powi(2);
    let mut reste: Vec<usize> = (0..n).collect();
    let mut triangles = Vec::with_capacity(n - 2);
    while reste.len() > 3 {
        let k = reste.len();
        let mut meilleur: Option<(f64, usize)> = None;
        let mut secours = (f64::MIN, 0);
        for i in 0..k {
            let (a, b, c) = (reste[(i + k - 1) % k], reste[i], reste[(i + 1) % k]);
            let aire = croix(a, b, c);
            if aire > secours.0 {
                secours = (aire, i);
            }
            if aire <= 1e-14 {
                continue;
            }
            // Aucun autre sommet dans l'oreille (bord compris, sauf aux coins).
            let dedans = reste.iter().any(|&p| {
                p != a
                    && p != b
                    && p != c
                    && plan[p] != plan[a]
                    && plan[p] != plan[b]
                    && plan[p] != plan[c]
                    && croix(a, b, p) >= -1e-12
                    && croix(b, c, p) >= -1e-12
                    && croix(c, a, p) >= -1e-12
            });
            if dedans {
                continue;
            }
            let qualite = aire / (carre(a, b) + carre(b, c) + carre(c, a)).max(1e-300);
            if meilleur.is_none_or(|(q, _)| qualite > q) {
                meilleur = Some((qualite, i));
            }
        }
        let i = meilleur.map_or(secours.1, |(_, i)| i);
        triangles.push([reste[(i + k - 1) % k], reste[i], reste[(i + 1) % k]]);
        reste.remove(i);
    }
    triangles.push([reste[0], reste[1], reste[2]]);
    triangles
}
