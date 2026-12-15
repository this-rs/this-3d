//! Les déformations : elles déplacent des sommets, jamais la topologie. Toutes travaillent
//! dans la boîte des sommets retenus, le long d'un axe du maillage.

use crate::poly::geo::{self, V};

fn etendue(positions: &[V], sel: &[bool]) -> (V, V) {
    geo::boite(
        positions
            .iter()
            .zip(sel)
            .filter(|(_, s)| **s)
            .map(|(p, _)| *p),
    )
}

fn autres(axe: usize) -> (usize, usize) {
    ((axe + 1) % 3, (axe + 2) % 3)
}

/// Torsion : chaque sommet tourne autour de l'axe (par le centre de la boîte) d'un angle qui
/// va de 0 au bas de la boîte à `degres` en haut.
pub fn tordre(positions: &mut [V], sel: &[bool], axe: usize, degres: f64) {
    let (min, max) = etendue(positions, sel);
    let (u, v) = autres(axe);
    let (cu, cv, longueur) = (
        (min[u] + max[u]) / 2.0,
        (min[v] + max[v]) / 2.0,
        (max[axe] - min[axe]).max(1e-12),
    );
    for (p, _) in positions.iter_mut().zip(sel).filter(|(_, s)| **s) {
        let (s, c) = (degres.to_radians() * (p[axe] - min[axe]) / longueur).sin_cos();
        let (x, y) = (p[u] - cu, p[v] - cv);
        p[u] = cu + x * c - y * s;
        p[v] = cv + x * s + y * c;
    }
}

/// Effilement : l'échelle des deux autres axes va de `bas` à `haut` le long de l'axe.
pub fn effiler(positions: &mut [V], sel: &[bool], axe: usize, bas: f64, haut: f64) {
    let (min, max) = etendue(positions, sel);
    let (u, v) = autres(axe);
    let (cu, cv, longueur) = (
        (min[u] + max[u]) / 2.0,
        (min[v] + max[v]) / 2.0,
        (max[axe] - min[axe]).max(1e-12),
    );
    for (p, _) in positions.iter_mut().zip(sel).filter(|(_, s)| **s) {
        let k = bas + (haut - bas) * (p[axe] - min[axe]) / longueur;
        p[u] = cu + (p[u] - cu) * k;
        p[v] = cv + (p[v] - cv) * k;
    }
}

/// Mise en boule : chaque sommet glisse, de `part` (0 à 1), vers l'ellipsoïde inscrit dans la
/// boîte de la sélection, le long du rayon qui part du centre. La topologie ne change pas.
pub fn arrondir(positions: &mut [V], sel: &[bool], part: f64) {
    let (min, max) = etendue(positions, sel);
    let centre: V = std::array::from_fn(|k| (min[k] + max[k]) / 2.0);
    let rayons: V = std::array::from_fn(|k| ((max[k] - min[k]) / 2.0).max(1e-12));
    for (p, _) in positions.iter_mut().zip(sel).filter(|(_, s)| **s) {
        // Dans l'espace où la boîte est un cube unité, la cible est sur la sphère unité.
        let d: V = std::array::from_fn(|k| (p[k] - centre[k]) / rayons[k]);
        let longueur = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
        if longueur < 1e-9 {
            continue;
        }
        for k in 0..3 {
            p[k] += (centre[k] + d[k] / longueur * rayons[k] - p[k]) * part;
        }
    }
}

/// Courbure : la longueur le long de `axe` s'enroule en un arc de `degres`, en penchant vers
/// `vers` (un autre axe). Le bas de la boîte ne bouge pas ; la longueur de la ligne médiane
/// est conservée.
pub fn courber(positions: &mut [V], sel: &[bool], axe: usize, vers: usize, degres: f64) {
    let angle = degres.to_radians();
    if angle.abs() < 1e-9 {
        return;
    }
    let (min, max) = etendue(positions, sel);
    let longueur = (max[axe] - min[axe]).max(1e-12);
    let rayon = longueur / angle;
    let milieu = (min[vers] + max[vers]) / 2.0;
    for (p, _) in positions.iter_mut().zip(sel).filter(|(_, s)| **s) {
        let (s, d) = (p[axe] - min[axe], p[vers] - milieu);
        let (sinus, cosinus) = (s / rayon).sin_cos();
        p[vers] = milieu + rayon - (rayon - d) * cosinus;
        p[axe] = min[axe] + (rayon - d) * sinus;
    }
}

/// Treillis 2×2×2 : les huit coins de la boîte se déplacent de `coins[x + 2y + 4z]`, et chaque
/// sommet suit par interpolation trilinéaire.
pub fn treillis(positions: &mut [V], sel: &[bool], coins: &[V; 8]) {
    let (min, max) = etendue(positions, sel);
    for (p, _) in positions.iter_mut().zip(sel).filter(|(_, s)| **s) {
        let t: V = std::array::from_fn(|a| {
            if max[a] - min[a] > 1e-12 {
                (p[a] - min[a]) / (max[a] - min[a])
            } else {
                0.5
            }
        });
        let mut d = [0.0; 3];
        for (k, coin) in coins.iter().enumerate() {
            let poids = (0..3)
                .map(|a| if k >> a & 1 == 1 { t[a] } else { 1.0 - t[a] })
                .product::<f64>();
            d = geo::plus(d, geo::fois(*coin, poids));
        }
        *p = geo::plus(*p, d);
    }
}

fn hasard(x: i64, y: i64, z: i64, graine: u64) -> f64 {
    let mut h = graine
        ^ (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F)
        ^ (z as u64).wrapping_mul(0x1656_67B1_9E37_79F9);
    h = (h ^ (h >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    (h >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
}

/// Un bruit de valeur lissé, entre -1 et 1, déterministe pour une graine.
pub fn bruit(p: V, graine: u64) -> f64 {
    let base = p.map(f64::floor);
    let t = [p[0] - base[0], p[1] - base[1], p[2] - base[2]].map(|x| x * x * (3.0 - 2.0 * x));
    let c = base.map(|x| x as i64);
    let mut somme = 0.0;
    for k in 0..8 {
        let d = [k & 1, k >> 1 & 1, k >> 2 & 1];
        let poids = (0..3)
            .map(|a| if d[a] == 1 { t[a] } else { 1.0 - t[a] })
            .product::<f64>();
        somme += poids * hasard(c[0] + d[0], c[1] + d[1], c[2] + d[2], graine);
    }
    somme
}

/// Le déplacement par bruit : `amplitude` mètres au plus, des motifs de `taille` mètres,
/// `octaves` couches (chacune deux fois plus fine et deux fois plus faible). Rend un scalaire
/// par sommet ; l'appelant le porte le long de la normale ou d'une direction.
pub fn relief(p: V, amplitude: f64, taille: f64, octaves: usize, graine: u64) -> f64 {
    let (mut somme, mut poids, mut total) = (0.0, 1.0, 0.0);
    let mut q = geo::fois(p, 1.0 / taille);
    for o in 0..octaves {
        somme += poids * bruit(q, graine.wrapping_add(o as u64 * 7919));
        total += poids;
        poids *= 0.5;
        q = geo::fois(q, 2.0);
    }
    amplitude * somme / total
}
