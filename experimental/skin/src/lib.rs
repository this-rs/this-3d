//! Une peau qui ne s'étire pas, collée à un support qui grossit.
//!
//! La peau est une nappe de points joints par des liens qui cassent. Chaque point est collé au support : la colle
//! le retient en proportion de ce qu'il a glissé, jusqu'à un seuil ; au-delà elle cède sans rompre, et le point
//! glisse en gardant cette retenue. Le support s'étire ; la peau, non. Le calcul cherche à chaque pas l'équilibre
//! lent (les forces s'annulent), casse ce qui dépasse sa tenue, et recommence tant que quelque chose casse.
//!
//! Tout est dans le plan de la peau, en mètres, newtons et pascals.

pub struct Lien {
    pub a: u32,
    pub b: u32,
    /// N/m.
    pub raide: f64,
    pub repos: f64,
    /// Allongement de rupture.
    pub casse: f64,
    pub entier: bool,
    /// Le lien franchit la couture d'une nappe refermée sur elle-même : `b` est un tour plus loin.
    pub couture: bool,
    /// Le lien suit le fil.
    pub fil: bool,
    /// De combien le support s'était étiré en travers quand le lien a cassé (0 : il tient).
    pub quand: f64,
}

/// De quoi une nappe est faite.
pub struct Regles {
    /// Écart entre deux points le long du fil, m.
    pub pas: f64,
    pub colonnes: usize,
    pub rangs: usize,
    /// Module de la peau, Pa.
    pub module: f64,
    /// Allongement de rupture en travers du fil, et son module de Weibull.
    pub tenue: f64,
    pub dispersion: f64,
    /// Le long du fil : combien de fois plus raide, combien de fois plus tenace.
    pub fil_raide: f64,
    pub fil_tenue: f64,
    /// La colle : Pa par mètre de glissement tant qu'elle tient, et la contrainte où elle cède, Pa.
    pub colle: f64,
    pub seuil: f64,
    /// Combien de fois il est plus facile de prolonger une fente que d'en ouvrir une.
    pub entaille: f64,
    pub graine: u64,
}

pub struct Peau {
    /// Où est chaque point, aujourd'hui.
    pub x: Vec<[f64; 2]>,
    /// Où il était quand la peau est née.
    pub origine: Vec<[f64; 2]>,
    /// Le point du support auquel il est collé, dans les mesures du support avant qu'il grossisse.
    pub ancre: Vec<[f64; 2]>,
    pub colle: Vec<bool>,
    /// Raideur de la colle sous ce point, N/m, et force à laquelle elle cède, N.
    pub ks: Vec<f64>,
    pub fy: Vec<f64>,
    /// De combien chaque point a glissé depuis le début, m.
    pub glisse: Vec<f64>,
    /// Glissement au-delà duquel la colle lâche ; infini : elle ne lâche pas.
    pub lache: f64,
    pub liens: Vec<Lien>,
    /// De combien le support s'est étiré, en travers et le long (1 : pas du tout).
    pub etire: [f64; 2],
    /// Tour de la nappe avant que le support grossisse, m ; 0 : elle n'est pas refermée.
    pub tour: f64,
    /// Deux liens ne cassent pas dans le même souffle s'ils sont à moins de tant de liens l'un de l'autre :
    /// le premier qui cède soulage ses voisins, et il faut retrouver l'équilibre pour savoir lesquels tiennent.
    pub ecart: usize,
    /// Combien de fois il est plus facile de prolonger une fente que d'en ouvrir une : un lien au bout d'une
    /// fente porte une charge que la nappe, trop grosse, ne voit pas se concentrer. 1 : aucune différence.
    pub entaille: f64,
    liens_de: Vec<u32>,
    avant: Vec<[f64; 2]>,
    f: Vec<[f64; 2]>,
    k: Vec<f64>,
    debut: Vec<u32>,
    voisins: Vec<u32>,
    vu: Vec<u32>,
    souffle: u32,
}

const ELAN: f64 = 0.6;
const PAS: f64 = 1.2;

pub struct Alea(pub u64);
impl Alea {
    pub fn suivant(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
    /// Une tenue tirée d'une loi de Weibull : celle des matières qui cassent au plus faible de leurs défauts.
    pub fn weibull(&mut self, echelle: f64, module: f64) -> f64 {
        let u = self.suivant().clamp(1e-12, 1. - 1e-12);
        echelle * (-(1. - u).ln()).powf(1. / module)
    }
}

/// Sème des points sur une bande refermée sur elle-même, sans alignement et jamais à moins de `r` l'un de
/// l'autre : chaque nouveau point est tiré autour d'un point déjà posé, et gardé s'il ne gêne personne.
pub fn semer(tour: f64, haut: f64, r: f64, alea: &mut Alea) -> Vec<[f64; 2]> {
    let (gw, gh) = (
        (tour / (r / 2f64.sqrt())).floor() as i64,
        (haut / (r / 2f64.sqrt())).ceil() as i64,
    );
    let (cx, cz) = (tour / gw as f64, haut / gh as f64);
    let mut grille = vec![u32::MAX; (gw * gh) as usize];
    let mut points: Vec<[f64; 2]> = vec![[alea.suivant() * tour, alea.suivant() * haut]];
    let case = |p: [f64; 2]| {
        (
            ((p[0] / cx) as i64).min(gw - 1),
            ((p[1] / cz) as i64).min(gh - 1),
        )
    };
    let (i0, j0) = case(points[0]);
    grille[(j0 * gw + i0) as usize] = 0;
    let mut actifs: Vec<u32> = vec![0];
    while !actifs.is_empty() {
        let quel = (alea.suivant() * actifs.len() as f64) as usize % actifs.len();
        let autour = points[actifs[quel] as usize];
        let mut pose = false;
        for _ in 0..24 {
            let (d, angle) = (
                r * (1. + alea.suivant()),
                std::f64::consts::TAU * alea.suivant(),
            );
            let p = [
                (autour[0] + d * angle.cos()).rem_euclid(tour),
                autour[1] + d * angle.sin(),
            ];
            if p[1] < 0. || p[1] >= haut {
                continue;
            }
            let (i, j) = case(p);
            let mut libre = true;
            'voisins: for dj in -2..=2 {
                let jj = j + dj;
                if jj < 0 || jj >= gh {
                    continue;
                }
                for di in -2..=2 {
                    let q = grille[(jj * gw + (i + di).rem_euclid(gw)) as usize];
                    if q != u32::MAX {
                        let mut dx = (points[q as usize][0] - p[0]).abs();
                        dx = dx.min(tour - dx);
                        let dz = points[q as usize][1] - p[1];
                        if dx * dx + dz * dz < r * r {
                            libre = false;
                            break 'voisins;
                        }
                    }
                }
            }
            if libre {
                grille[(j * gw + i) as usize] = points.len() as u32;
                actifs.push(points.len() as u32);
                points.push(p);
                pose = true;
                break;
            }
        }
        if !pose {
            actifs.swap_remove(quel);
        }
    }
    points
}

impl Peau {
    pub fn nouvelle(
        points: Vec<[f64; 2]>,
        ks: Vec<f64>,
        fy: Vec<f64>,
        liens: Vec<Lien>,
        tour: f64,
    ) -> Peau {
        let n = points.len();
        // Qui touche qui : pour chaque point, ses voisins par un lien.
        let mut debut = vec![0u32; n + 1];
        for l in &liens {
            debut[l.a as usize + 1] += 1;
            debut[l.b as usize + 1] += 1;
        }
        for i in 0..n {
            debut[i + 1] += debut[i];
        }
        let mut place = debut.clone();
        let mut voisins = vec![0u32; 2 * liens.len()];
        let mut liens_de = vec![0u32; 2 * liens.len()];
        for (m, l) in liens.iter().enumerate() {
            voisins[place[l.a as usize] as usize] = l.b;
            liens_de[place[l.a as usize] as usize] = m as u32;
            place[l.a as usize] += 1;
            voisins[place[l.b as usize] as usize] = l.a;
            liens_de[place[l.b as usize] as usize] = m as u32;
            place[l.b as usize] += 1;
        }
        // La portée d'une rupture : la longueur sur laquelle la colle encore ferme reprend la peau.
        let portee = liens
            .iter()
            .zip(0..64)
            .map(|(l, _)| (l.raide / ks[l.a as usize]).sqrt())
            .fold(1., f64::max);
        Peau {
            ecart: (2. * portee).ceil() as usize + 1,
            entaille: 1.,
            liens_de,
            debut,
            voisins,
            vu: vec![0; n],
            souffle: 0,
            origine: points.clone(),
            ancre: points.clone(),
            avant: points.clone(),
            x: points,
            colle: vec![true; n],
            ks,
            fy,
            glisse: vec![0.; n],
            lache: f64::INFINITY,
            liens,
            etire: [1., 1.],
            tour,
            f: vec![[0.; 2]; n],
            k: vec![0.; n],
        }
    }

    /// Une file de `n` points le long de x, écartés de `pas`.
    pub fn file(
        n: usize,
        pas: f64,
        raide: f64,
        casse: impl Fn(usize) -> f64,
        ks: f64,
        fy: f64,
    ) -> Peau {
        let points: Vec<[f64; 2]> = (0..n).map(|i| [i as f64 * pas, 0.]).collect();
        let liens = (0..n - 1)
            .map(|i| Lien {
                a: i as u32,
                b: i as u32 + 1,
                raide,
                repos: pas,
                casse: casse(i),
                entier: true,
                couture: false,
                fil: false,
                quand: 0.,
            })
            .collect();
        Peau::nouvelle(points, vec![ks; n], vec![fy; n], liens, 0.)
    }

    /// Une nappe refermée sur elle-même (le tour d'un fût), dont le fil court le long de z.
    ///
    /// Les points sont en quinconce : chacun tient ses deux voisins du fil et quatre voisins de biais. `fil(x, z)`
    /// dit de combien le fil s'écarte de la droite à cet endroit ; `epais(x, z)` l'épaisseur de la peau.
    pub fn nappe(
        r: &Regles,
        fil: &dyn Fn(f64, f64) -> f64,
        epais: &dyn Fn(f64, f64) -> f64,
    ) -> Peau {
        let (c, n) = (r.colonnes, r.rangs);
        assert!(
            c % 2 == 0,
            "une nappe refermée a un nombre pair de colonnes"
        );
        let large = r.pas * 3f64.sqrt() / 2.;
        let tour = c as f64 * large;
        let mut alea = Alea(r.graine);
        let mut points = Vec::with_capacity(c * n);
        let mut epaisseurs = Vec::with_capacity(c * n);
        for j in 0..n {
            for i in 0..c {
                let (x0, z0) = (i as f64 * large, (j as f64 + 0.5 * (i & 1) as f64) * r.pas);
                let (jx, jz) = (
                    (alea.suivant() - 0.5) * 0.24 * r.pas,
                    (alea.suivant() - 0.5) * 0.24 * r.pas,
                );
                points.push([x0 + fil(x0, z0) + jx, z0 + jz]);
                epaisseurs.push(epais(x0, z0));
            }
        }
        let aire = r.pas * large;
        let ks = vec![r.colle * aire; c * n];
        let fy = vec![r.seuil * aire; c * n];
        let mut liens = Vec::with_capacity(3 * c * n);
        let mut lier = |a: usize, b: usize, couture: bool, du_fil: bool, alea: &mut Alea| {
            let dx = points[b][0] - points[a][0] + if couture { tour } else { 0. };
            let dz = points[b][1] - points[a][1];
            let t = 0.5 * (epaisseurs[a] + epaisseurs[b]);
            let (raide, tenue) = if du_fil {
                (r.fil_raide, r.fil_tenue)
            } else {
                (1., 1.)
            };
            liens.push(Lien {
                a: a as u32,
                b: b as u32,
                raide: 3f64.sqrt() / 2. * r.module * t * raide,
                repos: (dx * dx + dz * dz).sqrt(),
                casse: alea.weibull(r.tenue * tenue, r.dispersion),
                entier: true,
                couture,
                fil: du_fil,
                quand: 0.,
            });
        };
        for j in 0..n {
            for i in 0..c {
                let ici = j * c + i;
                if j + 1 < n {
                    lier(ici, ici + c, false, true, &mut alea);
                }
                let (a_cote, couture) = ((i + 1) % c, i + 1 == c);
                let autre = if i & 1 == 0 {
                    j.checked_sub(1)
                } else {
                    (j + 1 < n).then_some(j + 1)
                };
                lier(ici, j * c + a_cote, couture, false, &mut alea);
                if let Some(k) = autre {
                    lier(ici, k * c + a_cote, couture, false, &mut alea);
                }
            }
        }
        let mut peau = Peau::nouvelle(points, ks, fy, liens, tour);
        peau.entaille = r.entaille;
        peau
    }

    /// Une nappe refermée sur elle-même dont la trame n'a aucune direction : des points semés sans alignement,
    /// joints en triangles par leurs plus proches voisins. Une fente n'y trouve aucune ligne toute tracée.
    ///
    /// La raideur d'un lien vient des deux triangles qu'il borde (les cotangentes des angles qui lui font face) :
    /// c'est ce qui rend la nappe aussi raide dans tous les sens qu'une peau continue de même épaisseur.
    /// `fil(x, z)` rend la direction du fil à cet endroit (un vecteur de longueur 1) : `fil_raide` et `fil_tenue`
    /// renforcent les liens selon qu'ils le suivent. Le fil n'est pas droit dans un vrai tronc : il contourne les nœuds.
    pub fn nappe_libre(
        r: &Regles,
        epais: &dyn Fn(f64, f64) -> f64,
        fil: &dyn Fn(f64, f64) -> [f64; 2],
    ) -> Peau {
        use spade::{DelaunayTriangulation, Point2, Triangulation};
        let (c, n) = (r.colonnes, r.rangs);
        let large = r.pas * 3f64.sqrt() / 2.;
        let tour = c as f64 * large;
        let mut alea = Alea(r.graine);
        let points = semer(tour, n as f64 * r.pas, 0.78 * r.pas, &mut alea);
        // La nappe se referme : on recopie une marge de chaque bord de l'autre côté, le temps de trianguler.
        let marge = 4. * r.pas;
        let mut tous: Vec<(f64, f64, u32)> = points
            .iter()
            .enumerate()
            .map(|(i, p)| (p[0], p[1], i as u32))
            .collect();
        for (i, p) in points.iter().enumerate() {
            if p[0] < marge {
                tous.push((p[0] + tour, p[1], i as u32));
            }
            if p[0] > tour - marge {
                tous.push((p[0] - tour, p[1], i as u32));
            }
        }
        let triangles = DelaunayTriangulation::<Point2<f64>>::bulk_load_stable(
            tous.iter().map(|p| Point2::new(p.0, p.1)).collect(),
        )
        .expect("triangulation");
        let mut aire = vec![0.; points.len()];
        let mut cotes: std::collections::HashMap<(u32, u32), f64> =
            std::collections::HashMap::new();
        for face in triangles.inner_faces() {
            let s: Vec<usize> = face.vertices().iter().map(|v| v.index()).collect();
            let p: Vec<[f64; 2]> = s.iter().map(|k| [tous[*k].0, tous[*k].1]).collect();
            let centre = (p[0][0] + p[1][0] + p[2][0]) / 3.;
            let long = (0..3)
                .map(|k| {
                    ((p[k][0] - p[(k + 1) % 3][0]).powi(2) + (p[k][1] - p[(k + 1) % 3][1]).powi(2))
                        .sqrt()
                })
                .fold(0., f64::max);
            if !(0. ..tour).contains(&centre) || long > 2.5 * r.pas {
                continue;
            }
            let double = ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
                - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]))
                .abs();
            for k in 0..3 {
                let (u, v, w) = (s[(k + 1) % 3], s[(k + 2) % 3], s[k]);
                aire[tous[w].2 as usize] += double / 6.;
                let (pu, pv, pw) = (p[(k + 1) % 3], p[(k + 2) % 3], p[k]);
                let cot = ((pu[0] - pw[0]) * (pv[0] - pw[0]) + (pu[1] - pw[1]) * (pv[1] - pw[1]))
                    / double;
                // Le lien va du point réel `a` vers `b`, qui peut être un tour plus loin.
                let (mut a, mut b) = (tous[u].2, tous[v].2);
                let saut =
                    ((tous[v].0 - tous[u].0 - (points[b as usize][0] - points[a as usize][0]))
                        / tour)
                        .round();
                if saut < 0. || (saut == 0. && a > b) {
                    std::mem::swap(&mut a, &mut b);
                }
                *cotes.entry((a, b)).or_insert(0.) += cot;
            }
        }
        let mut cles: Vec<(u32, u32)> = cotes.keys().copied().collect();
        cles.sort_unstable();
        let mut liens = Vec::with_capacity(cles.len());
        for (a, b) in cles {
            let (pa, pb) = (points[a as usize], points[b as usize]);
            let direct = ((pb[0] - pa[0]).powi(2) + (pb[1] - pa[1]).powi(2)).sqrt();
            let couture = direct > 3. * r.pas;
            let (dx, dz) = (
                pb[0] - pa[0] + if couture { tour } else { 0. },
                pb[1] - pa[1],
            );
            let repos = (dx * dx + dz * dz).sqrt();
            let sens = fil(pa[0] + 0.5 * dx, pa[1] + 0.5 * dz);
            let le_long = (dx * sens[0] + dz * sens[1]).powi(2) / (repos * repos);
            let t = 0.5 * (epais(pa[0], pa[1]) + epais(pb[0], pb[1]));
            liens.push(Lien {
                a,
                b,
                raide: 0.75
                    * r.module
                    * t
                    * cotes[&(a, b)].max(0.15)
                    * (1. + (r.fil_raide - 1.) * le_long),
                repos,
                casse: alea.weibull(r.tenue * (1. + (r.fil_tenue - 1.) * le_long), r.dispersion),
                entier: true,
                couture,
                fil: le_long > 0.5,
                quand: 0.,
            });
        }
        let ks: Vec<f64> = aire
            .iter()
            .map(|a| r.colle * a.max(0.2 * r.pas * large))
            .collect();
        let fy: Vec<f64> = aire
            .iter()
            .map(|a| r.seuil * a.max(0.2 * r.pas * large))
            .collect();
        let mut peau = Peau::nouvelle(points, ks, fy, liens, tour);
        peau.entaille = r.entaille;
        peau
    }

    /// D'où viennent les fentes : la direction de chaque lien cassé, résumée par deux nombres entre 0 et 1.
    /// Le premier dit si les fentes préfèrent un sens (1 : toutes parallèles) ; le second si elles suivent les
    /// six directions d'une trame en triangles réguliers (1 : toutes alignées sur la trame).
    pub fn directions(&self) -> (f64, f64) {
        let (mut n, mut deux, mut six) = (0., [0f64; 2], [0f64; 2]);
        for l in &self.liens {
            if l.entier {
                continue;
            }
            // La direction du lien quand la peau est née : la fente passe en travers.
            let (pa, pb) = (self.origine[l.a as usize], self.origine[l.b as usize]);
            let angle =
                (pb[1] - pa[1]).atan2(pb[0] - pa[0] + if l.couture { self.tour } else { 0. });
            n += 1.;
            deux = [deux[0] + (2. * angle).cos(), deux[1] + (2. * angle).sin()];
            six = [six[0] + (6. * angle).cos(), six[1] + (6. * angle).sin()];
        }
        (
            (deux[0] * deux[0] + deux[1] * deux[1]).sqrt() / f64::max(n, 1.),
            (six[0] * six[0] + six[1] * six[1]).sqrt() / f64::max(n, 1.),
        )
    }

    /// Les morceaux : ce que les liens encore entiers tiennent ensemble. Rend, pour chaque point, son morceau.
    pub fn morceaux_de(&self) -> Vec<u32> {
        let mut chef: Vec<u32> = (0..self.x.len() as u32).collect();
        fn trouve(chef: &mut [u32], mut x: u32) -> u32 {
            while chef[x as usize] != x {
                chef[x as usize] = chef[chef[x as usize] as usize];
                x = chef[x as usize];
            }
            x
        }
        for l in &self.liens {
            if l.entier {
                let (a, b) = (trouve(&mut chef, l.a), trouve(&mut chef, l.b));
                chef[a as usize] = b;
            }
        }
        (0..self.x.len() as u32)
            .map(|i| trouve(&mut chef, i))
            .collect()
    }

    /// Les points des morceaux qui sont tombés : ceux dont moins de `part` des points sont encore collés.
    pub fn tombes(&self, part: f64) -> Vec<bool> {
        let de = self.morceaux_de();
        let mut compte = std::collections::HashMap::<u32, (u32, u32)>::new();
        for (i, m) in de.iter().enumerate() {
            let c = compte.entry(*m).or_insert((0, 0));
            c.0 += 1;
            c.1 += u32::from(self.colle[i]);
        }
        de.iter()
            .map(|m| (compte[m].1 as f64) < part * compte[m].0 as f64)
            .collect()
    }

    /// La peau vue de face, un pixel par `grain` mètres : blanc où elle couvre, noir où le support est à nu.
    pub fn couverture(&self, grain: f64, rayon: f64) -> (usize, usize, Vec<u8>) {
        self.couverture_sans(grain, rayon, &[])
    }

    /// La même, sans les points marqués dans `sans`.
    pub fn couverture_sans(
        &self,
        grain: f64,
        rayon: f64,
        sans: &[bool],
    ) -> (usize, usize, Vec<u8>) {
        let tour = self.tour * self.etire[0];
        let haut = self.x.iter().map(|p| p[1]).fold(0., f64::max);
        let (w, h) = (
            (tour / grain).round() as usize,
            (haut / grain).ceil() as usize + 1,
        );
        let mut image = vec![0u8; w * h];
        let r = (rayon / grain).ceil() as i64;
        for (i, p) in self.x.iter().enumerate() {
            if sans.get(i).copied().unwrap_or(false) {
                continue;
            }
            let (cx, cz) = (p[0] / grain, p[1] / grain);
            for dz in -r..=r {
                let z = cz.round() as i64 + dz;
                if z < 0 || z >= h as i64 {
                    continue;
                }
                for dx in -r..=r {
                    let x = cx.round() as i64 + dx;
                    let (ex, ez) = (x as f64 - cx, z as f64 - cz);
                    if (ex * ex + ez * ez).sqrt() * grain <= rayon {
                        image[(h - 1 - z as usize) * w + x.rem_euclid(w as i64) as usize] = 255;
                    }
                }
            }
        }
        (w, h, image)
    }

    fn ecart(&self, l: &Lien) -> (f64, f64, f64) {
        let (a, b) = (l.a as usize, l.b as usize);
        let mut dx = self.x[b][0] - self.x[a][0];
        if l.couture {
            dx += self.tour * self.etire[0];
        }
        let dz = self.x[b][1] - self.x[a][1];
        (dx, dz, (dx * dx + dz * dz).sqrt())
    }

    /// La traction d'un lien, N.
    pub fn traction(&self, l: usize) -> f64 {
        let lien = &self.liens[l];
        if !lien.entier {
            return 0.;
        }
        lien.raide * (self.ecart(lien).2 - lien.repos)
    }

    /// Rapproche la peau de son équilibre, `tours` fois. Rend ce qui reste de déséquilibre, en mètres.
    pub fn detendre(&mut self, tours: usize) -> f64 {
        let n = self.x.len();
        let mut reste = 0.;
        for _ in 0..tours {
            self.f.iter_mut().for_each(|f| *f = [0.; 2]);
            self.k.iter_mut().for_each(|k| *k = 0.);
            for l in 0..self.liens.len() {
                let lien = &self.liens[l];
                if !lien.entier {
                    continue;
                }
                let (dx, dz, d) = self.ecart(lien);
                let t = lien.raide * (d - lien.repos) / d;
                let (a, b, raide) = (lien.a as usize, lien.b as usize, lien.raide);
                self.f[a][0] += t * dx;
                self.f[a][1] += t * dz;
                self.f[b][0] -= t * dx;
                self.f[b][1] -= t * dz;
                self.k[a] += raide;
                self.k[b] += raide;
            }
            reste = 0.;
            for i in 0..n {
                if self.colle[i] {
                    let (mut gx, mut gz) = (
                        self.ancre[i][0] * self.etire[0] - self.x[i][0],
                        self.ancre[i][1] * self.etire[1] - self.x[i][1],
                    );
                    let g = (gx * gx + gz * gz).sqrt();
                    let cede = self.fy[i] / self.ks[i];
                    if g > cede {
                        // Au-delà du seuil la colle ne retient que son seuil. Le point d'attache ne bouge qu'une
                        // fois l'équilibre trouvé (`fixer`) : un calcul qui tâtonne ne doit pas laisser de trace.
                        gx *= cede / g;
                        gz *= cede / g;
                    }
                    self.f[i][0] += self.ks[i] * gx;
                    self.f[i][1] += self.ks[i] * gz;
                    self.k[i] += self.ks[i];
                }
                let k = self.k[i];
                if k <= 0. {
                    continue;
                }
                let [px, pz] = self.x[i];
                let (ux, uz) = (self.f[i][0] / k, self.f[i][1] / k);
                self.x[i] = [
                    px + PAS * ux + ELAN * (px - self.avant[i][0]),
                    pz + PAS * uz + ELAN * (pz - self.avant[i][1]),
                ];
                self.avant[i] = [px, pz];
                reste = f64::max(reste, ux.abs().max(uz.abs()));
            }
        }
        reste
    }

    /// L'équilibre est trouvé : où la colle a cédé, le point d'attache a suivi, et garde sa retenue.
    pub fn fixer(&mut self) {
        for i in 0..self.x.len() {
            if !self.colle[i] {
                continue;
            }
            let (gx, gz) = (
                self.ancre[i][0] * self.etire[0] - self.x[i][0],
                self.ancre[i][1] * self.etire[1] - self.x[i][1],
            );
            let g = (gx * gx + gz * gz).sqrt();
            let cede = self.fy[i] / self.ks[i];
            if g > cede {
                let r = cede / g;
                self.ancre[i] = [
                    (self.x[i][0] + gx * r) / self.etire[0],
                    (self.x[i][1] + gz * r) / self.etire[1],
                ];
                self.glisse[i] += g - cede;
                if self.glisse[i] > self.lache {
                    self.colle[i] = false;
                }
            }
        }
    }

    /// Cherche l'équilibre jusqu'à ce que le déséquilibre passe sous `fin` mètres, en `tours` tours au plus.
    pub fn equilibrer(&mut self, fin: f64, tours: usize) -> f64 {
        let mut reste = f64::INFINITY;
        let mut faits = 0;
        while reste > fin && faits < tours {
            reste = self.detendre(8);
            faits += 8;
        }
        reste
    }

    /// Ce lien est-il au bout d'une fente : dans un des deux triangles qu'il borde, un seul des deux autres
    /// côtés a cassé. La fente s'arrête là, et c'est là que la charge se concentre.
    ///
    /// Si les deux autres côtés ont cassé, la fente est déjà passée : le lien longe son bord, où rien ne se
    /// concentre. Le compter comme un bout ferait bourgeonner des fentes tout le long des anciennes.
    fn au_bout(&self, l: usize) -> bool {
        let lien = &self.liens[l];
        let (a, b) = (lien.a, lien.b);
        for v in self.debut[a as usize]..self.debut[a as usize + 1] {
            let tiers = self.voisins[v as usize];
            if tiers == b {
                continue;
            }
            let (d, f) = (
                self.debut[b as usize] as usize,
                self.debut[b as usize + 1] as usize,
            );
            if let Some(w) = self.voisins[d..f].iter().position(|x| *x == tiers) {
                let cote_a = self.liens[self.liens_de[v as usize] as usize].entier;
                let cote_b = self.liens[self.liens_de[d + w] as usize].entier;
                if cote_a != cote_b {
                    return true;
                }
            }
        }
        false
    }

    /// Une peau neuve naît à profondeur constante sous tout ce qui est à l'air, donc autour de chaque fente. Vue
    /// de face, sa limite est la ligne des points à `sauts` liens d'une fente : une courbe arrondie qui en fait le
    /// tour. Cette limite est une couche de liège, qui se déchire facilement : les liens qui la traversent ne
    /// gardent que `part` de leur tenue. Rend combien de liens ont été affaiblis.
    pub fn naitre_sous_les_fentes(&mut self, sauts: u32, part: f64) -> usize {
        let n = self.x.len();
        let mut loin = vec![u32::MAX; n];
        let mut front: Vec<u32> = Vec::new();
        for l in &self.liens {
            if !l.entier {
                for i in [l.a, l.b] {
                    if loin[i as usize] != 0 {
                        loin[i as usize] = 0;
                        front.push(i);
                    }
                }
            }
        }
        let mut suivant: Vec<u32> = Vec::new();
        for pas in 1..=sauts + 1 {
            suivant.clear();
            for &i in &front {
                for v in self.debut[i as usize]..self.debut[i as usize + 1] {
                    let j = self.voisins[v as usize];
                    if loin[j as usize] == u32::MAX {
                        loin[j as usize] = pas;
                        suivant.push(j);
                    }
                }
            }
            std::mem::swap(&mut front, &mut suivant);
        }
        let mut combien = 0;
        for l in self.liens.iter_mut().filter(|l| l.entier) {
            let (a, b) = (loin[l.a as usize], loin[l.b as usize]);
            if a.min(b) == sauts && a.max(b) > sauts {
                l.casse *= part;
                combien += 1;
            }
        }
        combien
    }

    /// Casse les liens tirés au-delà de leur tenue, le plus surchargé d'abord, et jamais deux dans le même
    /// voisinage : les autres attendent que l'équilibre dise s'ils tiennent encore. Rend combien.
    pub fn casser(&mut self) -> usize {
        let mut trop: Vec<(f64, u32)> = Vec::new();
        for l in 0..self.liens.len() {
            let lien = &self.liens[l];
            if lien.entier {
                let mut charge = (self.ecart(lien).2 - lien.repos) / lien.repos / lien.casse;
                if self.entaille > 1. && charge * self.entaille > 1. && self.au_bout(l) {
                    charge *= self.entaille;
                }
                if charge > 1. {
                    trop.push((charge, l as u32));
                }
            }
        }
        trop.sort_by(|p, q| q.0.total_cmp(&p.0));
        self.souffle += 1;
        let mut combien = 0;
        let mut front: Vec<u32> = Vec::new();
        let mut suivant: Vec<u32> = Vec::new();
        for (_, l) in trop {
            let (a, b) = (self.liens[l as usize].a, self.liens[l as usize].b);
            if self.vu[a as usize] == self.souffle || self.vu[b as usize] == self.souffle {
                continue;
            }
            self.liens[l as usize].entier = false;
            self.liens[l as usize].quand = self.etire[0];
            combien += 1;
            front.clear();
            front.extend([a, b]);
            self.vu[a as usize] = self.souffle;
            self.vu[b as usize] = self.souffle;
            for _ in 0..self.ecart {
                suivant.clear();
                for &i in &front {
                    for v in self.debut[i as usize]..self.debut[i as usize + 1] {
                        let j = self.voisins[v as usize];
                        if self.vu[j as usize] != self.souffle {
                            self.vu[j as usize] = self.souffle;
                            suivant.push(j);
                        }
                    }
                }
                std::mem::swap(&mut front, &mut suivant);
            }
        }
        combien
    }

    /// Le support s'étire jusqu'à `vers`, en `pas` fois. À chaque pas : la peau suit d'abord le support, puis
    /// l'équilibre, ce qui casse, et de nouveau l'équilibre tant que quelque chose casse.
    pub fn grossir(&mut self, vers: [f64; 2], pas: usize, fin: f64) -> usize {
        let de = self.etire;
        let mut casses = 0;
        for p in 1..=pas {
            let f = p as f64 / pas as f64;
            let etire = [de[0] + (vers[0] - de[0]) * f, de[1] + (vers[1] - de[1]) * f];
            let suit = [etire[0] / self.etire[0], etire[1] / self.etire[1]];
            for i in 0..self.x.len() {
                self.x[i] = [self.x[i][0] * suit[0], self.x[i][1] * suit[1]];
                self.avant[i] = self.x[i];
            }
            self.etire = etire;
            for _ in 0..20_000 {
                self.equilibrer(fin, 400);
                let c = self.casser();
                casses += c;
                if c == 0 {
                    break;
                }
            }
            self.fixer();
        }
        casses
    }

    /// Les longueurs, en nombre de points, des morceaux d'une file.
    pub fn morceaux(&self) -> Vec<usize> {
        let mut out = vec![1];
        for l in &self.liens {
            if l.entier {
                *out.last_mut().unwrap() += 1;
            } else {
                out.push(1);
            }
        }
        out
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Tant que la colle tient, une file tirée par son support a une solution exacte (un système tridiagonal).
    #[test]
    fn colle_qui_tient_retrouve_la_solution_exacte() {
        let (n, pas, raide, ks, tire) = (41, 0.01, 1e6, 2.5e5, 1.01);
        let mut peau = Peau::file(n, pas, raide, |_| f64::INFINITY, ks, f64::INFINITY);
        peau.etire = [tire, 1.];
        let mut reste = 1.;
        let mut tours = 0;
        while reste > 1e-13 && tours < 20_000 {
            reste = peau.detendre(10);
            tours += 10;
        }
        // k(x[i+1] − x[i] − pas) − k(x[i] − x[i−1] − pas) + ks(A[i] − x[i]) = 0, résolu par élimination.
        let mut diag = vec![0.; n];
        let mut droite = vec![0.; n];
        for i in 0..n {
            let voisins = if i == 0 || i == n - 1 { 1. } else { 2. };
            diag[i] = voisins * raide + ks;
            droite[i] = ks * tire * i as f64 * pas
                + if i == 0 {
                    -raide * pas
                } else if i == n - 1 {
                    raide * pas
                } else {
                    0.
                };
        }
        for i in 1..n {
            let m = -raide / diag[i - 1];
            diag[i] -= m * -raide;
            droite[i] -= m * droite[i - 1];
        }
        let mut exact = vec![0.; n];
        exact[n - 1] = droite[n - 1] / diag[n - 1];
        for i in (0..n - 1).rev() {
            exact[i] = (droite[i] + raide * exact[i + 1]) / diag[i];
        }
        let pire = (0..n)
            .map(|i| (peau.x[i][0] - exact[i]).abs())
            .fold(0., f64::max);
        assert!(
            pire < 1e-10,
            "écart à la solution exacte : {pire:e} m après {tours} tours"
        );
        // Loin des bords, la peau suit le support ; au bord, rien ne la tire.
        let milieu = peau.traction(n / 2) / (raide * pas);
        assert!(
            (milieu - 0.01).abs() < 2e-4,
            "allongement au milieu : {milieu}"
        );
    }

    /// Quand la colle a cédé partout, chaque point retient juste son seuil : la traction au milieu d'un morceau
    /// de n points est n/2 fois ce seuil, quoi que fasse ensuite le support.
    #[test]
    fn colle_qui_cede_ne_retient_que_son_seuil() {
        // Un seuil assez bas pour que la file, tirée par toute sa colle, s'allonge bien moins que son support.
        let (n, fy) = (40, 17.5);
        for tire in [1.3, 2.0, 4.0] {
            let mut peau = Peau::file(n, 0.01, 1e6, |_| f64::INFINITY, 2.5e5, fy);
            peau.grossir([tire, 1.], 300, 1e-12);
            peau.equilibrer(1e-13, 40_000);
            let milieu = peau.traction(n / 2 - 1);
            assert!(
                (milieu / (fy * n as f64 / 2.) - 1.).abs() < 1e-6,
                "support étiré de {tire} : traction {milieu} N, attendu {}",
                fy * n as f64 / 2.
            );
        }
    }

    /// La loi d'une peau collée : un morceau ne peut pas être plus large que deux fois, ni rester entier plus large
    /// qu'une fois, la longueur sur laquelle la colle rattrape la tenue de la peau — épaisseur × tenue ÷ seuil.
    /// Doubler l'épaisseur double donc la largeur des morceaux. Rien ne le dit au calcul.
    #[test]
    fn la_largeur_des_morceaux_suit_l_epaisseur() {
        let (pas, module, tenue, colle, seuil) = (0.002, 1e8, 0.05, 2.5e9, 1.75e6);
        let mut largeurs = Vec::new();
        for epaisseur in [0.005, 0.010, 0.020] {
            // Une file large d'un pas : raideur E·t, colle sur un carré d'un pas de côté.
            let attendue = epaisseur * module * tenue / seuil;
            let mut alea = Alea(11);
            let tenues: Vec<f64> = (0..3000).map(|_| alea.weibull(tenue, 40.)).collect();
            let mut peau = Peau::file(
                3000,
                pas,
                module * epaisseur,
                |i| tenues[i],
                colle * pas * pas,
                seuil * pas * pas,
            );
            peau.grossir([1.6, 1.], 1200, 1e-9);
            let morceaux = peau.morceaux();
            let dedans = &morceaux[1..morceaux.len() - 1];
            let moyenne = dedans.iter().sum::<usize>() as f64 / dedans.len() as f64 * pas;
            let (min, max) = (
                *dedans.iter().min().unwrap() as f64 * pas,
                *dedans.iter().max().unwrap() as f64 * pas,
            );
            println!(
                "épaisseur {:>4.0} mm : longueur de reprise {:>5.1} mm ; morceaux de {:>5.1} à {:>5.1} mm, moyenne {:>5.1} mm ({} morceaux)",
                epaisseur * 1e3,
                attendue * 1e3,
                min * 1e3,
                max * 1e3,
                moyenne * 1e3,
                dedans.len()
            );
            assert!(
                min > 0.75 * attendue && max < 2.2 * attendue,
                "hors des bornes de la loi"
            );
            largeurs.push(moyenne);
        }
        for paire in largeurs.windows(2) {
            let rapport = paire[1] / paire[0];
            assert!(
                (rapport - 2.).abs() < 0.2,
                "doubler l'épaisseur multiplie la largeur par {rapport}"
            );
        }
    }

    /// Tirée également dans les deux sens, une peau sans fil ne doit préférer aucun sens. Une trame régulière
    /// impose les siens aux fentes ; une trame semée sans alignement, non.
    #[test]
    fn une_trame_sans_direction_ne_donne_pas_de_sens_aux_fentes() {
        let regles = Regles {
            pas: 0.004,
            colonnes: 80,
            rangs: 70,
            module: 1e8,
            tenue: 0.05,
            dispersion: 12.,
            fil_raide: 1.,
            fil_tenue: 1.,
            colle: 1e8 / 0.012,
            seuil: 1.5e6,
            entaille: 2.5,
            graine: 3,
        };
        let mut reguliere = Peau::nappe(&regles, &|_, _| 0., &|_, _| 0.012);
        let mut libre = Peau::nappe_libre(&regles, &|_, _| 0.012, &|_, _| [0., 1.]);
        for peau in [&mut reguliere, &mut libre] {
            peau.grossir([1.12, 1.12], 60, 2e-6);
        }
        let (r, l) = (reguliere.directions(), libre.directions());
        println!(
            "trame régulière : sens préféré {:.2}, alignement sur la trame {:.2} ; trame libre : {:.2} et {:.2}",
            r.0, r.1, l.0, l.1
        );
        assert!(
            r.1 > 0.5,
            "la trame régulière devrait marquer ses directions"
        );
        assert!(l.0 < 0.15 && l.1 < 0.15, "la trame libre garde un sens");
    }

    /// Près d'une fente ancienne, la peau n'est plus tirée qu'en long de cette fente : une fente neuve ne peut
    /// donc y arriver qu'en travers, et fait un T. On ouvre une fente droite, on laisse sécher, et on regarde
    /// dans quel sens courent les fentes neuves à son voisinage.
    #[test]
    fn une_fente_neuve_arrive_en_travers_d_une_ancienne() {
        let regles = Regles {
            pas: 0.003,
            colonnes: 150,
            rangs: 130,
            module: 1e8,
            tenue: 0.05,
            dispersion: 12.,
            fil_raide: 1.,
            fil_tenue: 1.,
            colle: 1e8 / (16. * 0.008),
            seuil: 5.3e5,
            entaille: 2.5,
            graine: 9,
        };
        let mut peau = Peau::nappe_libre(&regles, &|_, _| 0.008, &|_, _| [0., 1.]);
        // La fente ancienne : tout lien qui traverse la droite z = milieu est cassé d'avance.
        let milieu = 0.5 * 130. * 0.003;
        for l in 0..peau.liens.len() {
            let (za, zb) = (
                peau.origine[peau.liens[l].a as usize][1],
                peau.origine[peau.liens[l].b as usize][1],
            );
            if (za - milieu) * (zb - milieu) < 0. {
                peau.liens[l].entier = false;
                peau.liens[l].quand = -1.;
            }
        }
        peau.grossir([1.06, 1.06], 60, 2e-6);
        // Les liens cassés ensuite, à moins de 2,5 cm de l'ancienne fente sans la toucher. Une fente court en
        // travers des liens qu'elle casse : si elle arrive en travers de l'ancienne (qui suit x), les liens
        // qu'elle casse suivent x.
        let (mut n, mut le_long) = (0., 0.);
        for l in peau.liens.iter().filter(|l| !l.entier && l.quand > 0.) {
            let (pa, pb) = (peau.origine[l.a as usize], peau.origine[l.b as usize]);
            let ecart = (0.5 * (pa[1] + pb[1]) - milieu).abs();
            if ecart > 0.004 && ecart < 0.025 {
                let dx = pb[0] - pa[0] + if l.couture { peau.tour } else { 0. };
                let dz = pb[1] - pa[1];
                n += 1.;
                le_long += dx * dx / (dx * dx + dz * dz);
            }
        }
        println!(
            "près de l'ancienne fente : {n} liens cassés, part qui la longe {:.2} (0,50 : aucun sens préféré ; 1 : toutes les fentes neuves arrivent en travers)",
            le_long / n
        );
        assert!(
            n > 40. && le_long / n > 0.65,
            "les fentes neuves n'arrivent pas en travers"
        );
    }

    /// Deux fois plus de pas pour la même croissance : les mêmes morceaux, à très peu près.
    #[test]
    fn le_resultat_ne_depend_pas_de_la_vitesse() {
        let largeur = |pas_de: usize| {
            let mut alea = Alea(5);
            let tenues: Vec<f64> = (0..2000).map(|_| alea.weibull(0.05, 8.)).collect();
            let mut peau = Peau::file(2000, 0.002, 1e6, |i| tenues[i], 2.5e9 * 4e-6, 1.75e6 * 4e-6);
            peau.grossir([1.5, 1.], pas_de, 1e-9);
            let m = peau.morceaux();
            m.iter().sum::<usize>() as f64 / m.len() as f64
        };
        let (vite, lent) = (largeur(600), largeur(2400));
        println!("morceaux moyens : {vite:.2} points en 600 pas, {lent:.2} points en 2 400 pas");
        assert!((vite / lent - 1.).abs() < 0.05);
    }
}
