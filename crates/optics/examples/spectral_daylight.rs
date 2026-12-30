//! Visible-band D65 quadrature witness. Data inputs are the official CIE
//! 1931 2° (MD5 17cca777db64b17170f06f67ce9d3ab7) and D65 1 nm
//! (MD5 03d4eb9b837c60671627c946fb534deb) datasets. This sample integrates
//! 380–780nm on a 20nm trapezoidal grid. Not a full 1nm integral.
use std::{
    collections::BTreeMap,
    io::{BufWriter, Write},
};
use this_3d_optics::spectral::{
    image::{LineSurface, SpectralNode, SpectralQuality, render_sampled_quality},
    *,
};

// Rakić, Applied Optics 34, 4755–4767 (1995), DOI 10.1364/AO.34.004755,
// Table 2, energy (eV) and intrinsic n,k determined by self-consistent
// analysis of Al film observations. Interpolation in *energy*, not the
// printed wavelength column (the 1.9eV wavelength has a typo).
const AL: &[(f64, f64, f64)] = &[
    (1.56, 2.7675, 8.3866),
    (1.60, 2.6154, 8.4914),
    (1.70, 2.1606, 8.3565),
    (1.80, 1.8301, 8.0601),
    (1.90, 1.5724, 7.7354),
    (2.00, 1.3660, 7.4052),
    (2.20, 1.0728, 6.7839),
    (2.40, 0.87340, 6.2418),
    (2.60, 0.72780, 5.7781),
    (2.80, 0.60790, 5.3676),
    (3.00, 0.52135, 5.0008),
    (3.40, 0.39877, 4.3957),
];
fn al(w: f64) -> Result<(f64, f64), String> {
    let e = 1239.841984 / w;
    let p = AL
        .windows(2)
        .find(|s| s[0].0 <= e && e <= s[1].0)
        .ok_or("Al wavelength outside source")?;
    let t = (e - p[0].0) / (p[1].0 - p[0].0);
    Ok((
        p[0].1 + (p[1].1 - p[0].1) * t,
        p[0].2 + (p[1].2 - p[0].2) * t,
    ))
}
fn bk7(w: f64) -> f64 {
    let x = (w * 0.001).powi(2);
    let b = [1.039612120, 0.231792344, 1.010469450];
    let c = [0.00600069867, 0.0200179144, 103.560653];
    (1. + (0..3).map(|i| b[i] * x / (x - c[i])).sum::<f64>()).sqrt()
}
fn table(path: &str) -> Result<BTreeMap<u32, Vec<f64>>, Box<dyn std::error::Error>> {
    let mut out = BTreeMap::new();
    for line in std::fs::read_to_string(path)?.lines() {
        let mut row = line.trim().split(',');
        let w = row.next().ok_or("missing wavelength")?.parse::<u32>()?;
        let values = row.map(str::parse::<f64>).collect::<Result<Vec<_>, _>>()?;
        if out.insert(w, values).is_some() {
            return Err("duplicate wavelength".into());
        }
    }
    Ok(out)
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (scene,cmf,d65,width,height,out,quality,spatial,step)=match args.as_slice(){
        [scene,cmf,d65,width,height,out] => (scene,cmf,d65,width,height,out,SpectralQuality::default(),1,20usize),
        [scene,cmf,d65,width,height,out,area,facets,spatial,step] => (scene,cmf,d65,width,height,out,SpectralQuality{area_samples:area.parse()?,facets:facets.parse()?,area_cache_entries:4194304},spatial.parse()?,step.parse::<usize>()?),
        _=>return Err("spectral_daylight scene.json cie.csv d65.csv width height output.ppm [area facets spatial step]".into())
    };
    if !matches!(step, 1 | 5 | 10 | 20) {
        return Err("visible quadrature step must be 1,5,10,20nm".into());
    }
    let cmf = table(cmf)?;
    let d65 = table(d65)?;
    let waves: Vec<_> = (380..=780).step_by(step).collect();
    let grid = waves
        .iter()
        .map(|w| {
            Ok(SpectralNode {
                wavelength: WavelengthNm::new(f64::from(*w)).map_err(|e| format!("{e:?}"))?,
                observer_xyz: cmf
                    .get(w)
                    .ok_or("missing CIE node")?
                    .as_slice()
                    .try_into()
                    .map_err(|_| "invalid observer row")?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let weights: Vec<_> = waves
        .iter()
        .map(|w| {
            d65.get(w)
                .filter(|r| r.len() == 1)
                .map(|r| {
                    r[0] * if *w == 380 || *w == 780 {
                        step as f64 / 2.
                    } else {
                        step as f64
                    }
                })
                .ok_or("missing D65 node")
        })
        .collect::<Result<Vec<_>, _>>()?;
    let white_y: f64 = weights
        .iter()
        .zip(&grid)
        .map(|(v, n)| v * n.observer_xyz[1])
        .sum();
    if !white_y.is_finite() || white_y <= 0. {
        return Err("invalid D65 integral".into());
    }
    let white: Vec<_> = weights.iter().map(|v| v / white_y).collect();
    let n = |v| RefractiveIndex::new(v).unwrap();
    let glass = SpectralMedium::new(
        1,
        SourceRef::new(1, SourceKind::Hypothesis).unwrap(),
        grid.iter()
            .map(|g| {
                BandSample::dielectric(
                    g.wavelength,
                    n(bk7(g.wavelength.value())),
                    Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
                )
            })
            .collect(),
    )
    .unwrap();
    let metal_samples = grid
        .iter()
        .map(|g| {
            let (nr, k) = al(g.wavelength.value())?;
            BandSample::opaque_conductor(g.wavelength, n(nr), k).map_err(|e| format!("{e:?}"))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let metal = SpectralMedium::new(
        2,
        SourceRef::new(2, SourceKind::Hypothesis).unwrap(),
        metal_samples,
    )
    .unwrap();
    let source = SourceRef::new(3, SourceKind::Hypothesis).unwrap();
    let text = std::fs::read_to_string(scene)?;
    let doc: serde_json::Value = serde_json::from_str(&text)?;
    let mut bindings = BTreeMap::new();
    for obj in doc["nodes"].as_array().ok_or("nodes")? {
        let id = obj["id"].as_str().ok_or("id")?;
        let m = obj["material"].as_str().ok_or("material")?;
        let binding = match m {
            "glass" => LineSurface::SmoothDielectric(glass.clone()),
            "polished" => LineSurface::SmoothOpaqueConductor(metal.clone()),
            "satin" => LineSurface::SingleScatterRoughConductor(metal.clone()),
            "black" => LineSurface::Black,
            // Explicit hypothetical diffuse reflectance, not measured materials.
            "wall-matte" | "table-matte" | "plinth-matte" => LineSurface::Lambertian {
                source,
                reflectance: vec![
                    match m {
                        "wall-matte" => 0.65,
                        "table-matte" => 0.35,
                        _ => 0.12,
                    };
                    grid.len()
                ],
            },
            "key" | "rim" | "fill-rect" => LineSurface::SampledEmitter {
                source,
                radiance: white
                    .iter()
                    .map(|v| {
                        v * match m {
                            "key" => 3.5,
                            "rim" => 2.0,
                            _ => 1.5,
                        }
                    })
                    .collect(),
            },
            // These are prescribed radiance panels, not calculated diffuse reflection.
            "softbox" | "fill" | "backdrop" | "ground" => {
                let scale = match m {
                    "softbox" => 0.9,
                    "fill" => 0.45,
                    "backdrop" => 0.12,
                    _ => 0.045,
                };
                LineSurface::SampledEmitter {
                    source,
                    radiance: white.iter().map(|v| v * scale).collect(),
                }
            }
            _ => return Err("unknown D65 binding".into()),
        };
        bindings.insert(id.into(), binding);
    }
    let (w, h) = (width.parse()?, height.parse()?);
    // Test-only export of the actual public native typed packet. No host parsing.
    if std::env::var_os("THIS_TYPED_CAPTURE_EXPORT").is_some() {
        let c = this_3d_optics::spectral::image::capture::prepare_analytic_gpu(
            &text,
            &bindings,
            &grid,
            [w, h],
            spatial,
            quality,
        )?;
        let value = serde_json::json!({"sourceSHA256":c.source_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>(),
            "extent":c.extent,"quality":{"areaSamples":c.quality.area_samples,"facets":c.quality.facets},
            "names":c.object_names,"objects":c.objects,"bands":c.bands,"materials":c.materials,"camera":c.camera});
        std::fs::write(out, serde_json::to_vec(&value)?)?;
        return Ok(());
    }
    let frame = render_sampled_quality(&text, &bindings, &grid, w, h, spatial, quality)?;
    let mut output = BufWriter::new(std::fs::File::create_new(out)?);
    write!(output, "P6\n{w} {h}\n255\n")?;
    for p in frame.rgba.as_chunks::<4>().0 {
        output.write_all(&p[..3])?;
    }
    output.flush()?;
    let xyz: [f64; 3] = [0, 1, 2].map(|i| {
        white
            .iter()
            .zip(&grid)
            .map(|(v, s)| v * s.observer_xyz[i])
            .sum()
    });
    println!(
        "{} quadrature nodes; white XYZ {:?}; {} pixels; {} clipped",
        grid.len(),
        xyz,
        frame.xyz.len(),
        frame.clipped_pixels
    );
    println!(
        "exact area cache: {} hits, {} misses",
        frame.area_cache_hits, frame.area_cache_misses
    );
    Ok(())
}
