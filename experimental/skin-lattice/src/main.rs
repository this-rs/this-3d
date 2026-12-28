//! Une peau morte sur un support qui grossit, résolue par le treillis de this-3d.
//!
//! Rien ici ne dessine une fente. Le document dit : une peau (des nœuds, des liens qui cassent), collée à un support
//! (un lien qui la porte, un pli qui cède quand elle glisse), et un support qui s'écarte tick après tick. Le solveur
//! du moteur (`this-3d-lattice`) fait le reste. Les fentes, les plaques et leur taille en sortent.

use std::io::BufWriter;
use this_3d_lattice::{Bend, Input, Lattice, Link, Node, Spec, stable_step};

/// Ce qui change d'une matière à l'autre. Tout le reste est le même calcul.
#[derive(Clone)]
struct Peau {
    nom: String,
    colonnes: usize,
    rangs: usize,
    /// Écart entre deux nœuds quand la peau meurt, m.
    pas: f64,
    /// Épaisseur de la peau, m.
    epaisseur: f64,
    /// De combien le support grossit autour (ΔR/R) et s'allonge le long.
    tour: f64,
    long: f64,
    /// Tenue moyenne d'un lien (allongement de rupture) et son module de Weibull.
    tenue: f64,
    dispersion: f64,
    /// Le long du fil : combien de fois plus raide et plus tenace qu'en travers.
    fil: f64,
    /// Raideur des diagonales, rapportée à celle d'un lien du tour.
    cisaille: f64,
    /// Module de la peau, Pa : un lien du tour a la raideur module × épaisseur.
    module: f64,
    /// La colle : sa raideur au cisaillement, Pa par mètre de glissement, et la contrainte où elle cède sans rompre, Pa.
    colle: f64,
    seuil: f64,
    /// Allongement auquel la peau se décolle ; `None` : elle ne se décolle pas.
    decolle: Option<f64>,
    ticks: usize,
    graine: u64,
}

struct Alea(u64);
impl Alea {
    fn suivant(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
    /// Une tenue tirée d'une loi de Weibull : celle des matières qui cassent au plus faible de leurs défauts.
    fn weibull(&mut self, moyenne: f64, module: f64) -> f64 {
        let u = self.suivant().clamp(1e-9, 1. - 1e-9);
        moyenne * (-(1. - u).ln()).powf(1. / module)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Sorte {
    Tour,
    Long,
    Biais,
    Colle,
}

struct Monde {
    peau: Peau,
    pas: f64,
    treillis: Lattice,
    sortes: Vec<Sorte>,
}

const MASSE: f64 = 10.;
const LOIN: f64 = 1000.;

impl Monde {
    fn site(&self, i: usize, j: usize) -> usize {
        i + j * self.peau.colonnes
    }
    fn sites(&self) -> usize {
        self.peau.colonnes * self.peau.rangs
    }
    /// Où est le support sous le site (i, j) quand il a grossi de la fraction `f` de ce qu'il doit grossir.
    fn support(&self, i: usize, j: usize, f: f64, plus: f64) -> [f64; 3] {
        let p = &self.peau;
        let x = (i as f64 - (p.colonnes as f64 - 1.) / 2.) * self.pas * (1. + p.tour * f);
        let z = (j as f64 - (p.rangs as f64 - 1.) / 2.) * self.pas * (1. + p.long * f);
        [x, plus, z]
    }

    fn nouveau(peau: Peau) -> Monde {
        let pas = peau.pas;
        let mut monde = Monde {
            peau: peau.clone(),
            pas,
            treillis: Lattice::new(Spec {
                dt: 1e-3,
                gravity: [0.; 3],
                verlet: true,
                nodes: vec![Node { mass: 1., position: [0.; 3], velocity: [0.; 3], pinned: true }],
                links: vec![],
                bends: vec![],
                faces: vec![],
                air: None,
                contact: None,
            }),
            sortes: vec![],
        };
        let (c, r, s) = (peau.colonnes, peau.rangs, peau.colonnes * peau.rangs);
        let mut alea = Alea(peau.graine);
        let mut nodes = Vec::with_capacity(2 * s + 1);
        for j in 0..r {
            for i in 0..c {
                nodes.push(Node { mass: MASSE, position: monde.support(i, j, 0., peau.epaisseur), velocity: [0.; 3], pinned: false });
            }
        }
        for j in 0..r {
            for i in 0..c {
                nodes.push(Node { mass: MASSE, position: monde.support(i, j, 0., 0.), velocity: [0.; 3], pinned: true });
            }
        }
        // Un seul point très loin sous le support : la droite qui en part vers un point du support est sa normale.
        nodes.push(Node { mass: MASSE, position: [0., -LOIN, 0.], velocity: [0.; 3], pinned: true });
        let raideur = peau.module * peau.epaisseur;
        let amorti = |k: f64| 0.6 * (k * MASSE).sqrt();
        let mut links = Vec::new();
        let mut sortes = Vec::new();
        let ecart = |nodes: &Vec<Node>, a: usize, b: usize| {
            let (p, q) = (nodes[a].position, nodes[b].position);
            ((q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2) + (q[2] - p[2]).powi(2)).sqrt()
        };
        let mut lier = |nodes: &Vec<Node>, a: usize, b: usize, k: f64, casse: Option<f64>, sorte: Sorte| {
            links.push(Link { a, b, stiffness: k, rest: ecart(nodes, a, b), damping: amorti(k), break_strain: casse, toughness: None });
            sortes.push(sorte);
        };
        for j in 0..r {
            for i in 0..c {
                let ici = monde.site(i, j);
                if i + 1 < c {
                    lier(&nodes, ici, monde.site(i + 1, j), raideur, Some(alea.weibull(peau.tenue, peau.dispersion)), Sorte::Tour);
                }
                if j + 1 < r {
                    lier(&nodes, ici, monde.site(i, j + 1), raideur * peau.fil, Some(alea.weibull(peau.tenue * peau.fil, peau.dispersion)), Sorte::Long);
                }
                if i + 1 < c && j + 1 < r {
                    for (a, b) in [(ici, monde.site(i + 1, j + 1)), (monde.site(i + 1, j), monde.site(i, j + 1))] {
                        lier(&nodes, a, b, raideur * peau.cisaille, Some(alea.weibull(peau.tenue, peau.dispersion)), Sorte::Biais);
                    }
                }
            }
        }
        // La colle : un lien qui porte la peau, un pli qui la retient de glisser et qui cède au-delà d'un seuil.
        let retient = peau.colle * pas * pas;
        let mut bends = Vec::with_capacity(s);
        let porte: f64 = std::env::var("PORTE").ok().and_then(|v| v.parse().ok()).unwrap_or(200.);
        for j in 0..r {
            for i in 0..c {
                let ici = monde.site(i, j);
                lier(&nodes, s + ici, ici, raideur / porte, peau.decolle, Sorte::Colle);
                let k = retient * peau.epaisseur * peau.epaisseur;
                bends.push(Bend { a: 2 * s, b: s + ici, c: ici, stiffness: k, rest: 0., damping: 0.6 * (retient * MASSE).sqrt() * peau.epaisseur * peau.epaisseur, yields: Some(peau.seuil / peau.colle / peau.epaisseur) });
            }
        }
        let mut spec = Spec { dt: 1e-3, gravity: [0.; 3], verlet: true, nodes, links, bends, faces: vec![], air: None, contact: None };
        spec.dt = (0.5 * stable_step(&spec)).min(0.1);
        monde.treillis = Lattice::new(spec);
        monde.sortes = sortes;
        monde
    }

    fn grossir(&mut self) -> Result<Vec<(f64, usize, usize)>, String> {
        let (c, r, s, n) = (self.peau.colonnes, self.peau.rangs, self.sites(), self.peau.ticks);
        let mut suite = Vec::new();
        let (mut tour, mut long) = (0, 0);
        for tick in 0..n {
            let f = (tick + 1) as f64 / n as f64;
            let mut input = Input::default();
            for j in 0..r {
                for i in 0..c {
                    input.pins.push((s + self.site(i, j), self.support(i, j, f, 0.)));
                }
            }
            let casses = self.treillis.step(&input).map_err(|e| format!("tick {tick}: {}", e.0))?;
            for l in casses {
                match self.sortes[l] {
                    Sorte::Tour => tour += 1,
                    Sorte::Long => long += 1,
                    _ => {}
                }
            }
            if (tick + 1) % (n / 10) == 0 {
                suite.push((f, tour, long));
            }
        }
        Ok(suite)
    }

    /// Est-ce que la peau est ouverte entre deux nœuds voisins : le lien a cassé et les bords se sont écartés.
    fn ouvert(&self, a: usize, b: usize) -> bool {
        let x = self.treillis.positions();
        let d = ((x[3 * a] - x[3 * b]).powi(2) + (x[3 * a + 1] - x[3 * b + 1]).powi(2) + (x[3 * a + 2] - x[3 * b + 2]).powi(2)).sqrt();
        d > 1.5 * self.pas
    }

    /// Largeur des plaques, mesurée rang par rang : la longueur de peau d'une fente ouverte à la suivante,
    /// pondérée par elle-même (ce que l'œil voit). Hauteur : la même chose colonne par colonne.
    fn tailles(&self) -> (f64, f64, f64) {
        let (c, r) = (self.peau.colonnes, self.peau.rangs);
        let moyenne = |suites: &[usize]| {
            let (somme, carres): (f64, f64) = suites.iter().fold((0., 0.), |(s, q), n| (s + *n as f64, q + (*n * *n) as f64));
            carres / somme.max(1.)
        };
        let (mut larges, mut hauts) = (Vec::new(), Vec::new());
        // Les bords du morceau sont laissés de côté : une plaque coupée par le bord n'a pas sa taille.
        for j in 0..r {
            let mut suite = 1;
            let mut vue = false;
            for i in 0..c - 1 {
                if self.ouvert(self.site(i, j), self.site(i + 1, j)) {
                    if vue {
                        larges.push(suite);
                    }
                    vue = true;
                    suite = 1;
                } else {
                    suite += 1;
                }
            }
        }
        let mut entiers = 0;
        for i in 0..c {
            let mut suite = 1;
            let mut vue = false;
            for j in 0..r - 1 {
                if self.ouvert(self.site(i, j), self.site(i, j + 1)) {
                    if vue {
                        hauts.push(suite);
                    }
                    vue = true;
                    suite = 1;
                } else {
                    suite += 1;
                }
            }
            entiers += usize::from(!vue);
        }
        (moyenne(&larges) * self.pas, moyenne(&hauts) * self.pas, entiers as f64 / c as f64)
    }

    /// Une fente ouverte dans un rang se retrouve-t-elle, à une colonne près, dans le rang du dessus ?
    fn suivi(&self) -> f64 {
        let (c, r) = (self.peau.colonnes, self.peau.rangs);
        let (mut tout, mut suivies) = (0, 0);
        for j in 0..r - 1 {
            for i in 0..c - 1 {
                if self.ouvert(self.site(i, j), self.site(i + 1, j)) {
                    tout += 1;
                    let pres = (i.saturating_sub(1)..=(i + 1).min(c - 2)).any(|k| self.ouvert(self.site(k, j + 1), self.site(k + 1, j + 1)));
                    suivies += usize::from(pres);
                }
            }
        }
        suivies as f64 / tout.max(1) as f64
    }

    fn mesures(&self) -> String {
        let intact = self.treillis.intact();
        let part = |sorte: Sorte| {
            let (mut tout, mut casse) = (0, 0);
            for (l, s) in self.sortes.iter().enumerate() {
                if *s == sorte {
                    tout += 1;
                    casse += usize::from(!intact[l]);
                }
            }
            casse as f64 / tout.max(1) as f64
        };
        let (large, haut, entiers) = self.tailles();
        let e = self.treillis.energy();
        format!(
            "{:<20} plaque large de {:>4.1} cm, haute de {:>4.1} cm ({:>3.0} % des colonnes sans fente en travers) | une fente se suit d'un rang au suivant {:>3.0} % | liens cassés : tour {:>2.0} %, long {:>2.0} %, biais {:>2.0} %, colle {:>2.0} % | repos {:.0e}",
            self.peau.nom,
            large * 100.,
            haut * 100.,
            entiers * 100.,
            self.suivi() * 100.,
            part(Sorte::Tour) * 100.,
            part(Sorte::Long) * 100.,
            part(Sorte::Biais) * 100.,
            part(Sorte::Colle) * 100.,
            e.kinetic / (e.elastic + 1e-30),
        )
    }

    /// La peau à plat, comme elle est : chaque nœud porte son carré de matière ; où il n'y en a pas, le support est à nu.
    fn carte(&self, chemin: &str) {
        let (c, r, s) = (self.peau.colonnes, self.peau.rangs, self.sites());
        let x = self.treillis.positions();
        let large = (c as f64) * self.pas * (1. + self.peau.tour);
        let haut = (r as f64) * self.pas * (1. + self.peau.long);
        let echelle = 1400. / large;
        let (w, h) = (1400usize, (haut * echelle).ceil() as usize + 1);
        let mut image = vec![0u8; w * h * 3];
        for p in image.chunks_mut(3) {
            p.copy_from_slice(&[58, 30, 22]);
        }
        let intact = self.treillis.intact();
        let mut colle = vec![false; s];
        for (l, link) in self.treillis.spec().links.iter().enumerate() {
            if self.sortes[l] == Sorte::Colle && intact[l] {
                colle[link.b] = true;
            }
        }
        let mut carre = |cx: f64, cy: f64, demi: f64, teinte: [u8; 3]| {
            let (x0, x1) = (((cx - demi) * echelle).round().max(0.) as usize, (((cx + demi) * echelle).round() as usize).min(w));
            let (y0, y1) = (((cy - demi) * echelle).round().max(0.) as usize, (((cy + demi) * echelle).round() as usize).min(h));
            for py in y0..y1 {
                for px in x0..x1 {
                    let o = 3 * (px + (h - 1 - py) * w);
                    image[o..o + 3].copy_from_slice(&teinte);
                }
            }
        };
        for n in 0..s {
            let teinte = if colle[n] { [150, 140, 128] } else { [205, 190, 165] };
            carre(x[3 * n] + large / 2., x[3 * n + 2] + haut / 2., self.pas * 0.5, teinte);
        }
        // Une fente fermée : le lien a cassé, les bords se touchent encore. Un trait fin.
        for (l, link) in self.treillis.spec().links.iter().enumerate() {
            if intact[l] || !matches!(self.sortes[l], Sorte::Tour | Sorte::Long) || self.ouvert(link.a, link.b) {
                continue;
            }
            let (ax, az, bx, bz) = (x[3 * link.a], x[3 * link.a + 2], x[3 * link.b], x[3 * link.b + 2]);
            let (mx, mz) = ((ax + bx) / 2. + large / 2., (az + bz) / 2. + haut / 2.);
            let fin = 1.2 / echelle;
            let (dx, dz) = if self.sortes[l] == Sorte::Tour { (fin, self.pas * 0.5) } else { (self.pas * 0.5, fin) };
            let (x0, x1) = (((mx - dx) * echelle).round().max(0.) as usize, (((mx + dx) * echelle).round() as usize).min(w));
            let (y0, y1) = (((mz - dz) * echelle).round().max(0.) as usize, (((mz + dz) * echelle).round() as usize).min(h));
            for py in y0..y1 {
                for px in x0..x1 {
                    let o = 3 * (px + (h - 1 - py) * w);
                    image[o..o + 3].copy_from_slice(&[96, 78, 66]);
                }
            }
        }
        let fichier = std::fs::File::create(chemin).expect("fichier");
        let mut codeur = png::Encoder::new(BufWriter::new(fichier), w as u32, h as u32);
        codeur.set_color(png::ColorType::Rgb);
        codeur.set_depth(png::BitDepth::Eight);
        codeur.write_header().expect("entête").write_image_data(&image).expect("image");
    }
}

fn main() {
    let vers = std::env::args().nth(1).unwrap_or_else(|| "sortie".into());
    std::fs::create_dir_all(&vers).expect("dossier");
    let base = Peau {
        nom: String::new(),
        colonnes: 48,
        rangs: 42,
        pas: 0.010,
        epaisseur: 0.010,
        tour: 1.0,
        long: 0.0,
        tenue: 0.05,
        dispersion: 6.,
        fil: 3.,
        cisaille: 0.35,
        module: 1e8,
        colle: 2.5e9,
        seuil: 1.75e6,
        decolle: Some(1.0),
        ticks: 24_000,
        graine: 7,
    };
    let lesquels = std::env::args().nth(2).unwrap_or_else(|| "tous".into());
    let mut cas: Vec<Peau> = Vec::new();
    // Une écorce : le support grossit autour, pas le long ; le fil court le long du fût.
    cas.push(Peau { nom: "ecorce".into(), ..base.clone() });
    // La même, plus mince et plus épaisse : la loi d'une peau collée dit que la plaque est large comme
    // épaisseur × tenue / seuil de la colle. Rien dans le document ne le dit ; le calcul doit le retrouver.
    for (nom, epaisseur) in [("ecorce-mince-7mm", 0.007), ("ecorce-epaisse-20mm", 0.020)] {
        cas.push(Peau { nom: nom.into(), epaisseur, ..base.clone() });
    }
    // La même, avec une colle qui cède deux fois plus tôt : la plaque doit doubler.
    cas.push(Peau { nom: "ecorce-colle-faible".into(), seuil: 0.875e6, ..base.clone() });
    // La même, une autre graine : les plaques ne sont plus aux mêmes endroits, leurs tailles restent.
    cas.push(Peau { nom: "ecorce-autre-graine".into(), graine: 99, ..base.clone() });
    // Une boue qui sèche, un vernis qui craquelle : la même peau sans fil, tirée également dans les deux sens.
    cas.push(Peau { nom: "boue".into(), tour: 0.5, long: 0.5, fil: 1., ..base.clone() });
    let lent: usize = std::env::var("LENT").ok().and_then(|v| v.parse().ok()).unwrap_or(1);
    for mut peau in cas {
        peau.ticks *= lent;
        if lesquels != "tous" && !peau.nom.starts_with(&lesquels) {
            continue;
        }
        let debut = std::time::Instant::now();
        let mut monde = Monde::nouveau(peau.clone());
        let dt = monde.treillis.spec().dt;
        match monde.grossir() {
            Ok(suite) => {
                println!("{}  ({:.0} s, dt {:.2e} s)", monde.mesures(), debut.elapsed().as_secs_f64(), dt);
                let fil: Vec<String> = suite.iter().map(|(f, t, l)| format!("{:.0}%:{}/{}", f * 100., t, l)).collect();
                println!("    liens cassés au fil de la croissance (tour/long) : {}", fil.join("  "));
                monde.carte(&format!("{vers}/{}.png", peau.nom));
            }
            Err(e) => println!("{} : refusé — {e}", peau.nom),
        }
    }
}
