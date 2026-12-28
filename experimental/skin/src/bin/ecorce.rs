//! Une écorce : la peau d'un fût qui grossit. Écrit la couverture (blanc : la peau, noir : le support à nu).
use std::io::BufWriter;
use this_3d_skin_trial::{Alea, Peau, Regles};

/// Un bruit doux, qui se referme sur le tour : de combien le fil s'écarte de la droite.
struct Onde {
    valeurs: Vec<f64>,
    nx: usize,
    nz: usize,
    tour: f64,
    maille: f64,
}
impl Onde {
    fn nouvelle(graine: u64, tour: f64, haut: f64, maille: f64) -> Onde {
        let (nx, nz) = (
            (tour / maille).round().max(2.) as usize,
            (haut / maille).ceil() as usize + 2,
        );
        let mut alea = Alea(graine);
        Onde {
            valeurs: (0..nx * nz).map(|_| alea.suivant() - 0.5).collect(),
            nx,
            nz,
            tour,
            maille,
        }
    }
    fn en(&self, x: f64, z: f64) -> f64 {
        let (u, v) = (
            x.rem_euclid(self.tour) / self.tour * self.nx as f64,
            (z / self.maille).clamp(0., self.nz as f64 - 1.001),
        );
        let (i, j) = (u.floor() as usize, v.floor() as usize);
        let (fu, fv) = (u - i as f64, v - j as f64);
        let (fu, fv) = (fu * fu * (3. - 2. * fu), fv * fv * (3. - 2. * fv));
        let a = |i: usize, j: usize| self.valeurs[(i % self.nx) + j * self.nx];
        a(i, j) * (1. - fu) * (1. - fv)
            + a(i + 1, j) * fu * (1. - fv)
            + a(i, j + 1) * (1. - fu) * fv
            + a(i + 1, j + 1) * fu * fv
    }
}

fn main() {
    let lire = |nom: &str, defaut: f64| {
        std::env::var(nom)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(defaut)
    };
    let vers = std::env::args().nth(1).unwrap_or_else(|| "sortie".into());
    std::fs::create_dir_all(&vers).expect("dossier");
    let pas = lire("PAS", 0.004);
    let (tour0, haut) = (lire("TOUR", 1.45), lire("HAUT", 1.2));
    let epaisseur = lire("EPAISSEUR", 0.015);
    let regles = Regles {
        pas,
        colonnes: ((tour0 / (pas * 0.866)) as usize / 2) * 2,
        rangs: (haut / pas) as usize,
        module: 1e8,
        tenue: 0.05,
        dispersion: lire("DISPERSION", 6.),
        fil_raide: lire("FIL_RAIDE", 2.),
        fil_tenue: lire("FIL_TENUE", 2.),
        colle: lire("COLLE", 1e8 / epaisseur),
        seuil: lire("SEUIL", 2.1e6),
        entaille: lire("ENTAILLE", 2.5),
        graine: lire("GRAINE", 7.) as u64,
    };
    let tour = regles.colonnes as f64 * pas * 3f64.sqrt() / 2.;
    let onde = Onde::nouvelle(regles.graine + 1, tour, haut, lire("MAILLE", 0.12));
    let ondule = lire("ONDULE", 0.02);
    // Les nœuds : là où une branche sortait. Le fil les contourne comme un courant contourne un pieu
    // (l'écoulement autour d'un cercle), et les fentes, qui suivent le fil, se courbent avec lui.
    let mut semis = Alea(regles.graine + 77);
    let rayon_noeud = lire("RAYON_NOEUD", 0.04);
    let noeuds: Vec<[f64; 2]> = (0..lire("NOEUDS", 0.) as usize)
        .map(|_| [semis.suivant() * tour, semis.suivant() * haut])
        .collect();
    let fil = |x: f64, z: f64| -> [f64; 2] {
        let (mut vx, mut vz) = (0f64, 1f64);
        for n in &noeuds {
            let mut dx = x - n[0];
            dx -= (dx / tour).round() * tour;
            let dz = z - n[1];
            let r2 = (dx * dx + dz * dz).max(rayon_noeud * rayon_noeud);
            // 1/ζ² pour ζ = dz + i·dx : la vitesse autour du cercle est 1 − R²/ζ².
            let (re, im) = ((dz * dz - dx * dx) / (r2 * r2), -2. * dz * dx / (r2 * r2));
            vz -= rayon_noeud * rayon_noeud * re;
            vx += rayon_noeud * rayon_noeud * im;
        }
        let v = (vx * vx + vz * vz).sqrt().max(1e-9);
        [vx / v, vz / v]
    };
    let mut peau = if std::env::var("TRAME").as_deref() == Ok("reguliere") {
        Peau::nappe(&regles, &|x, z| ondule * onde.en(x, z), &|_, _| epaisseur)
    } else {
        Peau::nappe_libre(&regles, &|_, _| epaisseur, &fil)
    };
    peau.lache = lire("LACHE", f64::INFINITY);
    let croit = lire("CROIT", 0.30);
    let etapes = lire("ETAPES", 6.) as usize;
    let debut = std::time::Instant::now();
    println!(
        "{} points, {} liens ; tour {:.2} m → {:.2} m ; reprise attendue {:.1} cm",
        peau.x.len(),
        peau.liens.len(),
        tour,
        tour * (1. + croit),
        epaisseur * regles.module * regles.tenue / regles.seuil * 100.
    );
    for e in 1..=etapes {
        let cible = 1. + croit * e as f64 / etapes as f64;
        let casses = peau.grossir(
            [cible, 1. + lire("SECHE", 0.) * e as f64 / etapes as f64],
            (lire("PAS_PAR_ETAPE", 50.)) as usize,
            lire("FIN", 2e-6),
        );
        // Entre deux étapes de croissance, une peau neuve naît sous les fentes déjà ouvertes.
        let coques = lire("COQUES", 0.) as u32;
        if coques > 0 && e < etapes {
            let affaiblis = peau.naitre_sous_les_fentes(coques, lire("LIEGE", 0.35));
            println!("    peau neuve à {coques} liens des fentes : {affaiblis} liens affaiblis");
        }
        // Une feuille mince ne tient que là où sa colle tient : ce qui n'est plus collé s'effrite et tombe.
        let tombes: Vec<bool> = if peau.lache.is_finite() {
            peau.colle.iter().map(|c| !c).collect()
        } else {
            vec![]
        };
        let (w, h, image) =
            peau.couverture_sans(lire("GRAIN", 0.002), pas * lire("RAYON", 0.75), &tombes);
        if e == etapes {
            let mut texte = String::new();
            for l in peau.liens.iter().filter(|l| !l.entier) {
                let (a, b) = (peau.x[l.a as usize], peau.x[l.b as usize]);
                let bx = b[0]
                    + if l.couture {
                        peau.tour * peau.etire[0]
                    } else {
                        0.
                    };
                texte.push_str(&format!(
                    "{:.4} {:.4} {:.4}\n",
                    (a[0] + bx) / 2.,
                    (a[1] + b[1]) / 2.,
                    l.quand - 1.
                ));
            }
            std::fs::write(format!("{vers}/fentes.txt"), texte).expect("fentes");
            println!(
                "    tombés : {:.0} % des points",
                tombes.iter().filter(|t| **t).count() as f64 / peau.x.len().max(1) as f64 * 100.
            );
        }
        let (travers, long) = peau.liens.iter().fold((0, 0), |(t, l), lien| {
            if lien.entier {
                (t, l)
            } else if lien.fil {
                (t, l + 1)
            } else {
                (t + 1, l)
            }
        });
        let nu = image.iter().filter(|v| **v == 0).count() as f64 / image.len() as f64;
        println!(
            "support étiré de {:>4.0} % : {:>6} liens cassés à cette étape ; en tout {:>6} en travers du fil, {:>5} le long ; à nu {:>4.1} % ; {:.0} s",
            (cible - 1.) * 100.,
            casses,
            travers,
            long,
            nu * 100.,
            debut.elapsed().as_secs_f64()
        );
        let fichier = std::fs::File::create(format!(
            "{vers}/couverture-{:02}.png",
            (cible * 100. - 100.).round() as usize
        ))
        .expect("fichier");
        let mut codeur = png::Encoder::new(BufWriter::new(fichier), w as u32, h as u32);
        codeur.set_color(png::ColorType::Grayscale);
        codeur.set_depth(png::BitDepth::Eight);
        codeur
            .write_header()
            .expect("entête")
            .write_image_data(&image)
            .expect("image");
    }
}
