//! Test-only provenance witness; USGS reflectance observation is not a measured
//! hemispherical BRDF. This module is deliberately not exported.
use super::*;
use std::collections::BTreeMap;

const TABLE_SHA: &str = "5280d46c5774db1d51dda56d9db7ece3756550a6e25bcf2801dbe494bd9eee8e";
#[derive(Clone, Copy, Debug)]
struct Endpoint {
    line: usize,
    nm: f64,
    rho: f64,
    sigma: Option<f64>,
}
#[derive(Clone, Copy, Debug)]
struct Band {
    wave: f64,
    rho: f64,
    weight_hi: f64,
    lo: Endpoint,
    hi: Endpoint,
}
const LIMESTONE: [Band; 21] = [
    Band {
        wave: 380.,
        rho: 0.125822,
        weight_hi: 0.,
        lo: Endpoint {
            line: 47,
            nm: 380.,
            rho: 0.125822,
            sigma: None,
        },
        hi: Endpoint {
            line: 47,
            nm: 380.,
            rho: 0.125822,
            sigma: None,
        },
    },
    Band {
        wave: 400.,
        rho: 0.135954,
        weight_hi: 0.,
        lo: Endpoint {
            line: 67,
            nm: 400.,
            rho: 0.135954,
            sigma: None,
        },
        hi: Endpoint {
            line: 67,
            nm: 400.,
            rho: 0.135954,
            sigma: None,
        },
    },
    Band {
        wave: 420.,
        rho: 0.144468,
        weight_hi: 0.,
        lo: Endpoint {
            line: 87,
            nm: 420.,
            rho: 0.144468,
            sigma: None,
        },
        hi: Endpoint {
            line: 87,
            nm: 420.,
            rho: 0.144468,
            sigma: None,
        },
    },
    Band {
        wave: 440.,
        rho: 0.153529,
        weight_hi: 0.,
        lo: Endpoint {
            line: 107,
            nm: 440.,
            rho: 0.153529,
            sigma: None,
        },
        hi: Endpoint {
            line: 107,
            nm: 440.,
            rho: 0.153529,
            sigma: None,
        },
    },
    Band {
        wave: 460.,
        rho: 0.160895,
        weight_hi: 0.,
        lo: Endpoint {
            line: 127,
            nm: 460.,
            rho: 0.160895,
            sigma: None,
        },
        hi: Endpoint {
            line: 127,
            nm: 460.,
            rho: 0.160895,
            sigma: None,
        },
    },
    Band {
        wave: 480.,
        rho: 0.16609,
        weight_hi: 0.,
        lo: Endpoint {
            line: 147,
            nm: 480.,
            rho: 0.16609,
            sigma: None,
        },
        hi: Endpoint {
            line: 147,
            nm: 480.,
            rho: 0.16609,
            sigma: None,
        },
    },
    Band {
        wave: 500.,
        rho: 0.172561,
        weight_hi: 0.,
        lo: Endpoint {
            line: 167,
            nm: 500.,
            rho: 0.172561,
            sigma: None,
        },
        hi: Endpoint {
            line: 167,
            nm: 500.,
            rho: 0.172561,
            sigma: None,
        },
    },
    Band {
        wave: 520.,
        rho: 0.179957,
        weight_hi: 0.,
        lo: Endpoint {
            line: 187,
            nm: 520.,
            rho: 0.179957,
            sigma: None,
        },
        hi: Endpoint {
            line: 187,
            nm: 520.,
            rho: 0.179957,
            sigma: None,
        },
    },
    Band {
        wave: 540.,
        rho: 0.187371,
        weight_hi: 0.,
        lo: Endpoint {
            line: 207,
            nm: 540.,
            rho: 0.187371,
            sigma: None,
        },
        hi: Endpoint {
            line: 207,
            nm: 540.,
            rho: 0.187371,
            sigma: None,
        },
    },
    Band {
        wave: 560.,
        rho: 0.194294,
        weight_hi: 0.,
        lo: Endpoint {
            line: 227,
            nm: 560.,
            rho: 0.194294,
            sigma: None,
        },
        hi: Endpoint {
            line: 227,
            nm: 560.,
            rho: 0.194294,
            sigma: None,
        },
    },
    Band {
        wave: 580.,
        rho: 0.200218,
        weight_hi: 0.,
        lo: Endpoint {
            line: 247,
            nm: 580.,
            rho: 0.200218,
            sigma: None,
        },
        hi: Endpoint {
            line: 247,
            nm: 580.,
            rho: 0.200218,
            sigma: None,
        },
    },
    Band {
        wave: 600.,
        rho: 0.204728,
        weight_hi: 0.,
        lo: Endpoint {
            line: 267,
            nm: 600.,
            rho: 0.204728,
            sigma: None,
        },
        hi: Endpoint {
            line: 267,
            nm: 600.,
            rho: 0.204728,
            sigma: None,
        },
    },
    Band {
        wave: 620.,
        rho: 0.208342,
        weight_hi: 0.,
        lo: Endpoint {
            line: 287,
            nm: 620.,
            rho: 0.208342,
            sigma: None,
        },
        hi: Endpoint {
            line: 287,
            nm: 620.,
            rho: 0.208342,
            sigma: None,
        },
    },
    Band {
        wave: 640.,
        rho: 0.211794,
        weight_hi: 0.,
        lo: Endpoint {
            line: 307,
            nm: 640.,
            rho: 0.211794,
            sigma: None,
        },
        hi: Endpoint {
            line: 307,
            nm: 640.,
            rho: 0.211794,
            sigma: None,
        },
    },
    Band {
        wave: 660.,
        rho: 0.215255,
        weight_hi: 0.,
        lo: Endpoint {
            line: 327,
            nm: 660.,
            rho: 0.215255,
            sigma: None,
        },
        hi: Endpoint {
            line: 327,
            nm: 660.,
            rho: 0.215255,
            sigma: None,
        },
    },
    Band {
        wave: 680.,
        rho: 0.218693,
        weight_hi: 0.,
        lo: Endpoint {
            line: 347,
            nm: 680.,
            rho: 0.218693,
            sigma: None,
        },
        hi: Endpoint {
            line: 347,
            nm: 680.,
            rho: 0.218693,
            sigma: None,
        },
    },
    Band {
        wave: 700.,
        rho: 0.222265,
        weight_hi: 0.,
        lo: Endpoint {
            line: 367,
            nm: 700.,
            rho: 0.222265,
            sigma: None,
        },
        hi: Endpoint {
            line: 367,
            nm: 700.,
            rho: 0.222265,
            sigma: None,
        },
    },
    Band {
        wave: 720.,
        rho: 0.22597,
        weight_hi: 0.,
        lo: Endpoint {
            line: 387,
            nm: 720.,
            rho: 0.22597,
            sigma: None,
        },
        hi: Endpoint {
            line: 387,
            nm: 720.,
            rho: 0.22597,
            sigma: None,
        },
    },
    Band {
        wave: 740.,
        rho: 0.229554,
        weight_hi: 0.,
        lo: Endpoint {
            line: 407,
            nm: 740.,
            rho: 0.229554,
            sigma: None,
        },
        hi: Endpoint {
            line: 407,
            nm: 740.,
            rho: 0.229554,
            sigma: None,
        },
    },
    Band {
        wave: 760.,
        rho: 0.232977,
        weight_hi: 0.,
        lo: Endpoint {
            line: 427,
            nm: 760.,
            rho: 0.232977,
            sigma: None,
        },
        hi: Endpoint {
            line: 427,
            nm: 760.,
            rho: 0.232977,
            sigma: None,
        },
    },
    Band {
        wave: 780.,
        rho: 0.236162,
        weight_hi: 0.,
        lo: Endpoint {
            line: 447,
            nm: 780.,
            rho: 0.236162,
            sigma: None,
        },
        hi: Endpoint {
            line: 447,
            nm: 780.,
            rho: 0.236162,
            sigma: None,
        },
    },
];
const MARBLE: [Band; 21] = [
    Band {
        wave: 380.,
        rho: 0.6804108,
        weight_hi: 0.56,
        lo: Endpoint {
            line: 56,
            nm: 378.6,
            rho: 0.679204,
            sigma: Some(0.00035),
        },
        hi: Endpoint {
            line: 57,
            nm: 381.1,
            rho: 0.681359,
            sigma: Some(0.000611),
        },
    },
    Band {
        wave: 400.,
        rho: 0.6882298,
        weight_hi: 0.45,
        lo: Endpoint {
            line: 66,
            nm: 399.1,
            rho: 0.688741,
            sigma: Some(0.000511),
        },
        hi: Endpoint {
            line: 67,
            nm: 401.1,
            rho: 0.687605,
            sigma: Some(0.001074),
        },
    },
    Band {
        wave: 420.,
        rho: 0.6927944,
        weight_hi: 0.4,
        lo: Endpoint {
            line: 75,
            nm: 418.8,
            rho: 0.693094,
            sigma: Some(0.000475),
        },
        hi: Endpoint {
            line: 76,
            nm: 421.8,
            rho: 0.692345,
            sigma: Some(0.001735),
        },
    },
    Band {
        wave: 440.,
        rho: 0.6947492,
        weight_hi: 0.06666666666666667,
        lo: Endpoint {
            line: 82,
            nm: 439.8,
            rho: 0.69462,
            sigma: Some(0.001679),
        },
        hi: Endpoint {
            line: 83,
            nm: 442.8,
            rho: 0.696558,
            sigma: Some(0.000464),
        },
    },
    Band {
        wave: 460.,
        rho: 0.69715675,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 90,
            nm: 459.3,
            rho: 0.696728,
            sigma: Some(0.001782),
        },
        hi: Endpoint {
            line: 91,
            nm: 461.3,
            rho: 0.697953,
            sigma: Some(0.001759),
        },
    },
    Band {
        wave: 480.,
        rho: 0.6992603,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 100,
            nm: 479.3,
            rho: 0.699345,
            sigma: Some(0.000551),
        },
        hi: Endpoint {
            line: 101,
            nm: 481.3,
            rho: 0.699103,
            sigma: Some(0.00035),
        },
    },
    Band {
        wave: 500.,
        rho: 0.70169025,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 110,
            nm: 499.3,
            rho: 0.700922,
            sigma: Some(0.000492),
        },
        hi: Endpoint {
            line: 111,
            nm: 501.3,
            rho: 0.703117,
            sigma: Some(0.001779),
        },
    },
    Band {
        wave: 520.,
        rho: 0.7046459,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 120,
            nm: 519.3,
            rho: 0.704704,
            sigma: Some(0.000563),
        },
        hi: Endpoint {
            line: 121,
            nm: 521.3,
            rho: 0.704538,
            sigma: Some(0.000827),
        },
    },
    Band {
        wave: 540.,
        rho: 0.7064659,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 130,
            nm: 539.3,
            rho: 0.706881,
            sigma: Some(0.000582),
        },
        hi: Endpoint {
            line: 131,
            nm: 541.3,
            rho: 0.705695,
            sigma: Some(0.001718),
        },
    },
    Band {
        wave: 560.,
        rho: 0.7058354,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 140,
            nm: 559.3,
            rho: 0.705743,
            sigma: Some(0.000648),
        },
        hi: Endpoint {
            line: 141,
            nm: 561.3,
            rho: 0.706007,
            sigma: Some(0.001743),
        },
    },
    Band {
        wave: 580.,
        rho: 0.7072866,
        weight_hi: 0.35,
        lo: Endpoint {
            line: 150,
            nm: 579.3,
            rho: 0.70747,
            sigma: Some(0.00078),
        },
        hi: Endpoint {
            line: 151,
            nm: 581.3,
            rho: 0.706946,
            sigma: Some(0.000538),
        },
    },
    Band {
        wave: 600.,
        rho: 0.7079204444444445,
        weight_hi: 0.3888888888888889,
        lo: Endpoint {
            line: 160,
            nm: 599.3,
            rho: 0.707432,
            sigma: Some(0.000538),
        },
        hi: Endpoint {
            line: 161,
            nm: 601.1,
            rho: 0.708688,
            sigma: Some(0.001747),
        },
    },
    Band {
        wave: 620.,
        rho: 0.7076394375,
        weight_hi: 0.8125,
        lo: Endpoint {
            line: 172,
            nm: 618.7,
            rho: 0.708755,
            sigma: Some(0.000496),
        },
        hi: Endpoint {
            line: 173,
            nm: 620.3,
            rho: 0.707382,
            sigma: Some(0.00044),
        },
    },
    Band {
        wave: 640.,
        rho: 0.70864695,
        weight_hi: 0.15,
        lo: Endpoint {
            line: 184,
            nm: 639.7,
            rho: 0.708606,
            sigma: Some(0.000432),
        },
        hi: Endpoint {
            line: 185,
            nm: 641.7,
            rho: 0.708879,
            sigma: Some(0.000594),
        },
    },
    Band {
        wave: 660.,
        rho: 0.70923015,
        weight_hi: 0.15,
        lo: Endpoint {
            line: 194,
            nm: 659.7,
            rho: 0.709233,
            sigma: Some(0.000659),
        },
        hi: Endpoint {
            line: 195,
            nm: 661.7,
            rho: 0.709214,
            sigma: Some(0.000593),
        },
    },
    Band {
        wave: 680.,
        rho: 0.7105374,
        weight_hi: 0.26666666666666666,
        lo: Endpoint {
            line: 202,
            nm: 679.2,
            rho: 0.709115,
            sigma: Some(0.001617),
        },
        hi: Endpoint {
            line: 203,
            nm: 682.2,
            rho: 0.714449,
            sigma: Some(0.000755),
        },
    },
    Band {
        wave: 700.,
        rho: 0.71249,
        weight_hi: 0.9333333333333333,
        lo: Endpoint {
            line: 208,
            nm: 697.2,
            rho: 0.71326,
            sigma: Some(0.001749),
        },
        hi: Endpoint {
            line: 209,
            nm: 700.2,
            rho: 0.712435,
            sigma: Some(0.001489),
        },
    },
    Band {
        wave: 720.,
        rho: 0.713724,
        weight_hi: 0.,
        lo: Endpoint {
            line: 219,
            nm: 720.,
            rho: 0.713724,
            sigma: Some(0.001762),
        },
        hi: Endpoint {
            line: 219,
            nm: 720.,
            rho: 0.713724,
            sigma: Some(0.001762),
        },
    },
    Band {
        wave: 740.,
        rho: 0.711688,
        weight_hi: 0.,
        lo: Endpoint {
            line: 229,
            nm: 740.,
            rho: 0.711688,
            sigma: Some(0.000887),
        },
        hi: Endpoint {
            line: 229,
            nm: 740.,
            rho: 0.711688,
            sigma: Some(0.000887),
        },
    },
    Band {
        wave: 760.,
        rho: 0.7145858333333334,
        weight_hi: 0.16666666666666666,
        lo: Endpoint {
            line: 237,
            nm: 759.5,
            rho: 0.71453,
            sigma: Some(0.001772),
        },
        hi: Endpoint {
            line: 238,
            nm: 762.5,
            rho: 0.714865,
            sigma: Some(0.001806),
        },
    },
    Band {
        wave: 780.,
        rho: 0.7163915714285715,
        weight_hi: 0.7142857142857143,
        lo: Endpoint {
            line: 243,
            nm: 777.5,
            rho: 0.715983,
            sigma: Some(0.00071),
        },
        hi: Endpoint {
            line: 244,
            nm: 781.,
            rho: 0.716555,
            sigma: Some(0.000562),
        },
    },
];
// CIE 1931 2° observer and normalized D65 integrated weights from the
// existing qualified spectral-gpu-oracle fixture, not USGS measurement data.
const OBSERVER: [(f64, [f64; 3], f64); 21] = [
    (380., [0.001368, 0.000039, 0.006450001], 0.04718030421969569),
    (400., [0.01431, 0.000396, 0.06785001], 0.15625261808968377),
    (420., [0.13438, 0.004, 0.6456], 0.17641207182694577),
    (440., [0.34828, 0.023, 1.74706], 0.19799952384662037),
    (460., [0.2908, 0.06, 1.6692], 0.22244523819594755),
    (480., [0.09564, 0.13902, 0.8129501], 0.2188785467302892),
    (500., [0.0049, 0.323, 0.272], 0.20647537243811878),
    (520., [0.06327, 0.71, 0.07824999], 0.19785791354491347),
    (540., [0.2904, 0.954, 0.0203], 0.19713098066281792),
    (560., [0.5945, 0.995, 0.0039], 0.1888137356092313),
    (580., [0.9163, 0.87, 0.001650001], 0.18086090106537048),
    (600., [1.0622, 0.631, 0.0008], 0.16994406849991595),
    (620., [0.8544499, 0.381, 0.00019], 0.16558719155073293),
    (640., [0.4479, 0.175, 0.00002], 0.15803558619504174),
    (660., [0.1649, 0.061, 0.], 0.15145618276400247),
    (680., [0.04677, 0.017, 0.], 0.14781132241180184),
    (700., [0.01135916, 0.004102, 0.], 0.13520781674615004),
    (720., [0.002899327, 0.001047, 0.], 0.11631681368471083),
    (740., [0.0006900786, 0.0002492, 0.], 0.1417745696569035),
    (760., [0.0001661505, 0.00006, 0.], 0.0876439374225642),
    (780., [0.00004150994, 0.00001499, 0.], 0.05983771620686392),
];

#[derive(Clone, Copy)]
struct Specimen {
    id: &'static str,
    scene_material_id: &'static str,
    data_url: &'static str,
    data_sha: &'static str,
    metadata_url: &'static str,
    metadata_sha: &'static str,
    source_id: u64,
    assumption_id: u64,
    bands: &'static [Band; 21],
}
const SPECIMENS: [Specimen; 2] = [
    Specimen {
        id: "limestone_CU02_11A_weathered",
        scene_material_id: "usgs-limestone-cu02-11a-weathered",
        data_url: "https://pubs.usgs.gov/of/2003/ofr-03-395/ASCII/S/limestone_cu02-11a.8575.asc",
        data_sha: "fe7819982008f441bfb26f3c11f07025eda70f3dc18662f5c93bf17822e623b1",
        metadata_url: "https://pubs.usgs.gov/of/2003/ofr-03-395/DESCRIPT/S/limestone_cu02-11a.html",
        metadata_sha: "bed721a84837f2684e7052cc3d3e728aded40038ce6df45a56731779807a70cf",
        source_id: 0xfe7819982008f441,
        assumption_id: 1,
        bands: &LIMESTONE,
    },
    Specimen {
        id: "marble_HS102_dolomitic",
        scene_material_id: "usgs-marble-hs102-3b-dolomitic",
        data_url: "https://pubs.usgs.gov/of/2003/ofr-03-395/ASCII/M/dolomite_hs102.2464.asc",
        data_sha: "bbb7d14c1fe081f7e31806e5f66cb9a99b6cd2fafc134270272ac18f2357140f",
        metadata_url: "https://pubs.usgs.gov/of/2003/ofr-03-395/DESCRIPT/M/dolomite_hs102.html",
        metadata_sha: "cf92211dcd1ea8d483d8b7396e674fb833ed0ed1b9a68bf0d1901ea33a9106f1",
        source_id: 0xbbb7d14c1fe081f7,
        assumption_id: 2,
        bands: &MARBLE,
    },
];

#[derive(Clone, Copy, Eq, PartialEq)]
enum AngularModel {
    None,
    LambertianHypothesis,
}

fn validate_band(b: &Band) -> Result<(), &'static str> {
    let valid_endpoint = |e: Endpoint| {
        e.line > 0
            && e.nm.is_finite()
            && e.nm > 0.
            && e.rho.is_finite()
            && (0.0..=1.0).contains(&e.rho)
            && e.sigma.is_none_or(|v| v.is_finite() && v > 0.)
    };
    if !valid_endpoint(b.lo)
        || !valid_endpoint(b.hi)
        || !b.rho.is_finite()
        || !(0.0..=1.0).contains(&b.rho)
        || !b.wave.is_finite()
        || !(b.lo.nm..=b.hi.nm).contains(&b.wave)
        || !b.weight_hi.is_finite()
        || !(0.0..=1.0).contains(&b.weight_hi)
    {
        return Err("invalid measurement");
    }
    if b.lo.line == b.hi.line {
        if b.lo.nm.to_bits() != b.wave.to_bits()
            || b.hi.nm.to_bits() != b.wave.to_bits()
            || b.lo.rho.to_bits() != b.rho.to_bits()
            || b.hi.rho.to_bits() != b.rho.to_bits()
            || b.weight_hi != 0.
            || b.lo.sigma != b.hi.sigma
        {
            return Err("invalid exact source row");
        }
    } else {
        if b.hi.line != b.lo.line + 1 || b.lo.nm >= b.hi.nm {
            return Err("not adjacent source rows");
        }
        let t = (b.wave - b.lo.nm) / (b.hi.nm - b.lo.nm);
        let reconstructed = b.lo.rho + (b.hi.rho - b.lo.rho) * t;
        // Decimal original extraction vs binary-f64 independent reconstruction.
        // This is a validation tolerance, not a resampling or binding tolerance.
        if (b.weight_hi - t).abs() > 1e-12 || (b.rho - reconstructed).abs() > 1e-12 {
            return Err("interpolation mismatch");
        }
    }
    Ok(())
}

#[derive(Clone)]
struct BindingReceipt {
    measured: SourceRef,
    angular_assumption: SourceRef,
    specimen_id: &'static str,
    table_sha: &'static str,
    data_sha: &'static str,
    metadata_sha: &'static str,
}

// Test-local registry handles, full hashes retained in the receipt. The measured
// observation does not imply a measured diffuse angular law. The renderer must
// receive the Hypothesis id, not a mislabelled MeasuredCatalog BRDF.
fn bind(
    specimen_id: &str,
    material_id: &str,
    grid: &[SpectralNode],
    model: AngularModel,
) -> Result<(LineSurface, BindingReceipt), &'static str> {
    let specimen = SPECIMENS
        .iter()
        .find(|s| s.id == specimen_id)
        .ok_or("unknown specimen")?;
    if material_id != specimen.scene_material_id {
        return Err("specimen/material mismatch");
    }
    if model != AngularModel::LambertianHypothesis {
        return Err("explicit angular hypothesis required");
    }
    if grid.len() != specimen.bands.len() {
        return Err("grid mismatch");
    }
    for (node, band) in grid.iter().zip(specimen.bands) {
        if node.wavelength.value().to_bits() != band.wave.to_bits() {
            return Err("grid mismatch");
        }
        validate_band(band)?;
    }
    let measured = SourceRef::new(specimen.source_id, SourceKind::MeasuredCatalog).unwrap();
    let angular_assumption =
        SourceRef::new(specimen.assumption_id, SourceKind::Hypothesis).unwrap();
    let surface = LineSurface::Lambertian {
        source: angular_assumption,
        reflectance: specimen.bands.iter().map(|b| b.rho).collect(),
    };
    Ok((
        surface,
        BindingReceipt {
            measured,
            angular_assumption,
            specimen_id: specimen.id,
            table_sha: TABLE_SHA,
            data_sha: specimen.data_sha,
            metadata_sha: specimen.metadata_sha,
        },
    ))
}
fn grid() -> Vec<SpectralNode> {
    OBSERVER
        .iter()
        .map(|(w, c, _)| SpectralNode {
            wavelength: WavelengthNm::new(*w).unwrap(),
            observer_xyz: *c,
        })
        .collect()
}

#[test]
fn usgs_source_provenance_exact_grid_and_explicit_angular_assumptions() {
    let grid = grid();
    for (i, s) in SPECIMENS.iter().enumerate() {
        let (surface, receipt) = bind(
            s.id,
            s.scene_material_id,
            &grid,
            AngularModel::LambertianHypothesis,
        )
        .unwrap();
        assert_eq!(receipt.measured.kind(), SourceKind::MeasuredCatalog);
        assert_eq!(receipt.angular_assumption.kind(), SourceKind::Hypothesis);
        assert_ne!(receipt.measured.id(), receipt.angular_assumption.id());
        assert_eq!(receipt.specimen_id, s.id);
        assert_eq!(receipt.table_sha, TABLE_SHA);
        assert_eq!(receipt.data_sha, s.data_sha);
        assert_eq!(receipt.metadata_sha, s.metadata_sha);
        assert!(
            s.data_url
                .starts_with("https://pubs.usgs.gov/of/2003/ofr-03-395/ASCII/")
        );
        assert!(
            s.metadata_url
                .starts_with("https://pubs.usgs.gov/of/2003/ofr-03-395/DESCRIPT/")
        );
        let LineSurface::Lambertian {
            source,
            reflectance,
        } = surface
        else {
            panic!("wrong law")
        };
        assert_eq!(source, receipt.angular_assumption);
        assert_eq!(reflectance.len(), 21);
        for (r, b) in reflectance.iter().zip(s.bands) {
            assert_eq!(r.to_bits(), b.rho.to_bits());
            assert_eq!(b.lo.sigma.is_some(), i == 1);
            assert_eq!(b.hi.sigma.is_some(), i == 1);
        }
        assert!(bind(s.id, s.scene_material_id, &grid, AngularModel::None).is_err());
        assert!(
            bind(
                s.id,
                SPECIMENS[1 - i].scene_material_id,
                &grid,
                AngularModel::LambertianHypothesis
            )
            .is_err()
        );
        let mut changed = grid.clone();
        let w = changed[4].wavelength.value();
        changed[4].wavelength = WavelengthNm::new(f64::from_bits(w.to_bits() + 1)).unwrap();
        assert!(
            bind(
                s.id,
                s.scene_material_id,
                &changed,
                AngularModel::LambertianHypothesis
            )
            .is_err()
        );
        changed = grid.clone();
        changed.swap(2, 3);
        assert!(
            bind(
                s.id,
                s.scene_material_id,
                &changed,
                AngularModel::LambertianHypothesis
            )
            .is_err()
        );
        assert!(
            bind(
                s.id,
                s.scene_material_id,
                &grid[..20],
                AngularModel::LambertianHypothesis
            )
            .is_err()
        );
        let mut bad = s.bands[1];
        bad.rho += 0.01;
        assert!(validate_band(&bad).is_err());
        let mut bad = s
            .bands
            .iter()
            .find(|b| b.lo.line != b.hi.line)
            .copied()
            .unwrap_or(s.bands[0]);
        bad.hi.line += 2;
        assert!(validate_band(&bad).is_err());
        let mut bad = s.bands[0];
        bad.rho = f64::NAN;
        assert!(validate_band(&bad).is_err());
    }
    for bad in [
        "polished_marble",
        "dark_flint",
        "chalk",
        "skin",
        "wood",
        "generic_limestone",
    ] {
        assert!(bind(bad, bad, &grid, AngularModel::LambertianHypothesis).is_err());
    }
}

#[test]
fn usgs_two_native_receiver_spectra_match_independent_lambertian_assumption() {
    // Same exact measured observation is mapped through the explicitly assumed
    // Lambertian angular model, not presented as a measured BRDF validation.
    let grid = grid();
    let quality = SpectralQuality {
        area_samples: 1024,
        facets: 16,
        area_cache_entries: 64,
    };
    let mut collected = Vec::new();
    for rock in SPECIMENS {
        let doc = serde_json::json!({"version":"2",
            "camera":{"kind":"orthographic","position":[0,1,0],"target":[0,0,0],"up":[0,0,1],"near":0.1,"far":10,"left":-0.1,"right":0.1,"bottom":-0.1,"top":0.1},
            "lights":[],
            "materials":[{"id":rock.scene_material_id,"baseColor":[1,1,1],"roughness":1},{"id":"source","emissive":[1,1,1],"roughness":1}],
            "nodes":[{"id":"receiver","material":rock.scene_material_id,"primitive":{"kind":"plane","width":4,"depth":4}},
                {"id":"source","material":"source","position":[0,2.5,0],"rotation":[180,0,0],"primitive":{"kind":"plane","width":2,"depth":2}}]
        });
        let (surface, _) = bind(
            rock.id,
            doc["nodes"][0]["material"].as_str().unwrap(),
            &grid,
            AngularModel::LambertianHypothesis,
        )
        .unwrap();
        let bindings = BTreeMap::from([
            ("receiver".to_string(), surface),
            (
                "source".to_string(),
                LineSurface::SampledEmitter {
                    source: SourceRef::new(999, SourceKind::Hypothesis).unwrap(),
                    radiance: OBSERVER.iter().map(|(_, _, weight)| *weight).collect(),
                },
            ),
        ]);
        let frame =
            render_sampled_quality(&doc.to_string(), &bindings, &grid, 1, 1, 1, quality).unwrap();
        // Direct rectangle projected solid-angle integral. Independent
        // high-resolution numerical midpoint oracle (native quality=1024).
        let n = 512;
        let mut projected = 0.;
        for i in 0..n {
            for j in 0..n {
                let x = (f64::from(i) + 0.5) * 2. / f64::from(n) - 1.;
                let z = (f64::from(j) + 0.5) * 2. / f64::from(n) - 1.;
                projected += 6.25 / (6.25 + x * x + z * z).powi(2) * 4. / f64::from(n * n);
            }
        }
        let mut expected = [0.; 3];
        for (band, (_, cmf, power)) in rock.bands.iter().zip(OBSERVER) {
            for k in 0..3 {
                expected[k] += band.rho * power * cmf[k] * projected / std::f64::consts::PI;
            }
        }
        for (a, b) in frame.xyz[0].into_iter().zip(expected) {
            assert!((a - b).abs() < 0.0001, "{a} vs {b}");
        }
        println!(
            "{} USGS observation + assumed Lambertian native XYZ {:?}, independent {:?}",
            rock.id, frame.xyz[0], expected
        );
        collected.push(frame.xyz[0]);
    }
    assert!(collected[1][1] > 3. * collected[0][1]);
}

// Actual heterogeneous source phase-aware test-only native rendering.
fn glb_parts(bytes: &[u8]) -> Result<(serde_json::Value, &[u8]), String> {
    let get = |i: usize| -> Result<u32, String> {
        Ok(u32::from_le_bytes(
            bytes
                .get(i..i + 4)
                .ok_or("short GLB header")?
                .try_into()
                .unwrap(),
        ))
    };
    if bytes.get(..4) != Some(b"glTF")
        || get(4)? != 2
        || get(8)? as usize != bytes.len()
        || get(16)? != 0x4e4f534a
    {
        return Err("unsupported GLB header".into());
    }
    let end = 20usize
        .checked_add(get(12)? as usize)
        .ok_or("GLB JSON range")?;
    let doc: serde_json::Value =
        serde_json::from_slice(bytes.get(20..end).ok_or("short GLB JSON")?)
            .map_err(|e| e.to_string())?;
    if get(end + 4)? != 0x004e4942 {
        return Err("expected GLB BIN".into());
    }
    let bin = bytes.get(end + 8..).ok_or("short GLB BIN")?;
    if get(end)? as usize != bin.len() {
        return Err("unexpected GLB trailing bytes".into());
    }
    Ok((doc, bin))
}

fn raw_mesh_triangles(doc: &serde_json::Value, bin: &[u8]) -> Result<(usize, Vec<[V; 3]>), String> {
    let number = |x: &serde_json::Value| {
        x.as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .ok_or_else(|| "invalid accessor".to_string())
    };
    let offset = |x: &serde_json::Value| if x.is_null() { Ok(0usize) } else { number(x) };
    let accessor =
        |ix: usize, expected: &str, components: usize| -> Result<(usize, &[u8]), String> {
            let a = doc["accessors"].get(ix).ok_or("accessor index")?;
            if a["type"].as_str() != Some(expected) {
                return Err("accessor shape".into());
            }
            let ct = number(&a["componentType"])?;
            let width = match (expected, ct) {
                ("VEC3", 5126) | ("SCALAR", 5125) => 4,
                ("SCALAR", 5123) => 2,
                _ => return Err("accessor type".into()),
            };
            let view = doc["bufferViews"]
                .get(number(&a["bufferView"])?)
                .ok_or("view")?;
            let start = offset(&view["byteOffset"])?
                .checked_add(offset(&a["byteOffset"])?)
                .ok_or("accessor offset overflow")?;
            let length = number(&a["count"])?
                .checked_mul(components)
                .and_then(|v| v.checked_mul(width))
                .ok_or("accessor length overflow")?;
            let end = start.checked_add(length).ok_or("accessor end overflow")?;
            let bytes = bin.get(start..end).ok_or("accessor outside GLB")?;
            Ok((ct, bytes))
        };
    let mut total_vertices = 0;
    let mut triangles = Vec::new();
    for p in doc["meshes"][0]["primitives"]
        .as_array()
        .ok_or("primitives")?
    {
        let (_, pos) = accessor(number(&p["attributes"]["POSITION"])?, "VEC3", 3)?;
        let floats: Vec<f64> = pos
            .as_chunks::<4>()
            .0
            .iter()
            .map(|a| f64::from(f32::from_le_bytes(*a)))
            .collect();
        if floats.iter().any(|v| !v.is_finite()) {
            return Err("nonfinite positions".into());
        }
        let points: Vec<V> = floats
            .as_chunks::<3>()
            .0
            .iter()
            .map(|a| V::from_array(*a))
            .collect();
        total_vertices += points.len();
        let (ct, ind) = accessor(number(&p["indices"])?, "SCALAR", 1)?;
        let indices: Vec<usize> = if ct == 5123 {
            ind.as_chunks::<2>()
                .0
                .iter()
                .map(|a| u16::from_le_bytes(*a) as usize)
                .collect()
        } else {
            ind.as_chunks::<4>()
                .0
                .iter()
                .map(|a| u32::from_le_bytes(*a) as usize)
                .collect()
        };
        if !indices.len().is_multiple_of(3) || indices.iter().any(|&i| i >= points.len()) {
            return Err("bad triangle indices".into());
        }
        for t in indices.as_chunks::<3>().0 {
            let face = [points[t[0]], points[t[1]], points[t[2]]];
            if (face[1] - face[0])
                .cross(face[2] - face[0])
                .length_squared()
                <= 0.
            {
                return Err("degenerate raw face".into());
            }
            triangles.push(face);
        }
    }
    Ok((total_vertices, triangles))
}

fn independent_triangle(
    ray: crate::trace::Ray,
    tmin: f64,
    tmax: f64,
    tri: [V; 3],
    two_sided: bool,
) -> Option<(f64, V)> {
    let e = tri[1] - tri[0];
    let f = tri[2] - tri[0];
    let p = ray.direction.cross(f);
    let det = e.dot(p);
    if det.abs() <= 1e-14 || (!two_sided && det <= 0.) {
        return None;
    }
    let tvec = ray.origin - tri[0];
    let u = tvec.dot(p) / det;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = tvec.cross(e);
    let v = ray.direction.dot(q) / det;
    if v < 0. || u + v > 1. {
        return None;
    }
    let t = f.dot(q) / det;
    if t < tmin || t >= tmax {
        return None;
    }
    Some((t, e.cross(f).normalize()))
}

fn independent_object(
    obj: &crate::scene::Object,
    raw: Option<&[[V; 3]]>,
    ray: crate::trace::Ray,
    min: f64,
    max: f64,
) -> Option<(f64, V)> {
    if let Some(triangles) = raw {
        let mut nearest = None;
        let mut limit = max;
        for &face in triangles {
            if let Some((t, n)) = independent_triangle(ray, min, limit, face, obj.surface.two_sided)
            {
                limit = t;
                nearest = Some((t, n));
            }
        }
        return nearest;
    }
    // Remaining original studio geometry is only analytic box/plane.
    let origin = obj.local(ray.origin);
    let d = obj.to_local(ray.direction);
    if obj.shape == Shape::Plane {
        if d.y == 0. || (d.y > 0. && !obj.surface.two_sided) {
            return None;
        }
        let t = -origin.y / d.y;
        let p = origin + d * t;
        return (t >= min && t < max && p.x.abs() <= 1. && p.z.abs() <= 1.)
            .then(|| (t, obj.rotate(V::Y)));
    }
    assert_eq!(obj.shape, Shape::Box, "studio analytic fixture");
    let (mut enter, mut exit, mut nenter, mut nexit) =
        (f64::NEG_INFINITY, f64::INFINITY, V::ZERO, V::ZERO);
    for k in 0..3 {
        if d[k] == 0. {
            if origin[k].abs() > 1. {
                return None;
            }
            continue;
        }
        let a = (-1. - origin[k]) / d[k];
        let b = (1. - origin[k]) / d[k];
        let axis = match k {
            0 => V::X,
            1 => V::Y,
            _ => V::Z,
        };
        let n = if a < b { -axis } else { axis };
        if a.min(b) > enter {
            enter = a.min(b);
            nenter = n;
        }
        if a.max(b) < exit {
            exit = a.max(b);
            nexit = -n;
        }
    }
    if enter > exit {
        return None;
    }
    let (t, n) = if enter >= min {
        (enter, nenter)
    } else {
        (exit, nexit)
    };
    (t >= min && t < max).then(|| (t, obj.rotate(n)))
}
fn independent_scene(
    scene: &Scene,
    faces: &BTreeMap<usize, Vec<[V; 3]>>,
    ray: crate::trace::Ray,
    min: f64,
    max: f64,
) -> Option<(usize, f64, V)> {
    let mut nearest = None;
    let mut limit = max;
    for (i, obj) in scene.objects.iter().enumerate() {
        if let Some((t, n)) =
            independent_object(obj, faces.get(&i).map(Vec::as_slice), ray, min, limit)
        {
            limit = t;
            nearest = Some((i, t, n));
        }
    }
    nearest
}

fn sha_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
const PHASE_IDS: [&str; 4] = [
    "marble_HS102_dolomitic",
    "calcite_HS48_mineral",
    "calcite_dolomite_AMX8",
    "ferroan_dolomite_ML97_3",
];
fn exact_measured_phases(
    prior: &[u8],
    newer: &[u8],
) -> Result<(Vec<Vec<f64>>, Vec<serde_json::Value>), String> {
    let a = "5280d46c5774db1d51dda56d9db7ece3756550a6e25bcf2801dbe494bd9eee8e";
    let b = "7f2ed19f303e6e0ca8c99b11852abdacaf5b9adcf9a17fd16f7cbe4417f7273d";
    if sha_hex(prior) != a || sha_hex(newer) != b {
        return Err("measured table digest mismatch".into());
    }
    let prior: serde_json::Value = serde_json::from_slice(prior).map_err(|e| e.to_string())?;
    let newer: serde_json::Value = serde_json::from_slice(newer).map_err(|e| e.to_string())?;
    let mut spectra = Vec::new();
    let mut receipts = Vec::new();
    for (slot, id) in PHASE_IDS.iter().enumerate() {
        let pool = if slot < 2 { &prior } else { &newer };
        let sample = pool["samples"]
            .as_array()
            .ok_or("source samples")?
            .iter()
            .find(|s| s["id"].as_str() == Some(id))
            .ok_or("source sample missing")?;
        let rho = sample["rho"].as_array().ok_or("rho table")?;
        let bands = sample["bands"].as_array().ok_or("source row provenance")?;
        let wave = pool["grid_nm"].as_array().ok_or("source grid")?;
        if rho.len() != 21 || bands.len() != 21 || wave.len() != 21 {
            return Err("21 source bands required".into());
        }
        let mut values = Vec::new();
        for (i, band) in bands.iter().enumerate() {
            let w = OBSERVER[i].0;
            let number = |x: &serde_json::Value| {
                x.as_f64()
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| "invalid source reflectance value".to_string())
            };
            if number(&wave[i])?.to_bits() != w.to_bits()
                || number(&band["wavelength_nm"])?.to_bits() != w.to_bits()
            {
                return Err("spectral grid mismatch".into());
            }
            let r = number(&rho[i])?;
            if !((0.0..=1.0).contains(&r)) || number(&band["rho"])?.to_bits() != r.to_bits() {
                return Err("source rho mismatch".into());
            }
            let endpoint = |v: &serde_json::Value| -> Result<(u64, f64, f64, Option<f64>), String> {
                let line = v
                    .get("source_line")
                    .or_else(|| v.get("line"))
                    .and_then(serde_json::Value::as_u64)
                    .ok_or("source line")?;
                let w = number(&v["wavelength_nm"])?;
                let r = number(&v["rho"])?;
                let sig = v
                    .get("standard_deviation")
                    .or_else(|| v.get("stddev"))
                    .ok_or("missing endpoint uncertainty")?;
                let sig = if sig.is_null() {
                    None
                } else {
                    Some(number(sig)?)
                };
                if line == 0 || !(0.0..=1.0).contains(&r) || sig.is_some_and(|v| v <= 0.) {
                    return Err("bad source endpoint".into());
                }
                Ok((line, w, r, sig))
            };
            let lo = endpoint(&band["lo"])?;
            let hi = endpoint(&band["hi"])?;
            let t = number(
                band.get("interpolation_weight_hi")
                    .or_else(|| band.get("weight_hi"))
                    .ok_or("source interpolation")?,
            )?;
            if lo.0 == hi.0 {
                if lo != hi || lo.1 != w || lo.2.to_bits() != r.to_bits() || t != 0. {
                    return Err("invalid exact source sample".into());
                }
            } else {
                if hi.0 != lo.0 + 1 || !(lo.1 < w && w < hi.1) {
                    return Err("nonadjacent or unbracketed source rows".into());
                }
                let u = (w - lo.1) / (hi.1 - lo.1);
                if (u - t).abs() > 1e-12 || (lo.2 + (hi.2 - lo.2) * u - r).abs() > 1e-12 {
                    return Err("source interpolation mismatch".into());
                }
            }
            values.push(r);
        }
        let measured = SourceRef::new(
            u64::from_str_radix(
                &sample["data_sha256"].as_str().ok_or("source digest")?[..16],
                16,
            )
            .map_err(|e| e.to_string())?,
            SourceKind::MeasuredCatalog,
        )
        .unwrap();
        let hypothesis = SourceRef::new(0x100 + slot as u64, SourceKind::Hypothesis).unwrap();
        receipts.push(serde_json::json!({
            "slot":slot,"sampleID":id,"rhoBands":values,"observationKind":"MeasuredCatalog",
            "observationRegistryID":measured.id(),"angularModelKind":"Hypothesis","angularModelRegistryID":hypothesis.id(),
            "angularModel":"Lambertian assumed rho=measured source-reflectance observation, not measured BRDF",
            "sourceURL":sample["data_url"],"sourceSHA256":sample["data_sha256"],"metadataURL":sample["metadata_url"],"metadataSHA256":sample["metadata_sha256"],
            "tableSHA256":if slot<2{a}else{b}
        }));
        spectra.push(values);
    }
    Ok((spectra, receipts))
}

#[test]
#[ignore = "external exact asset fixtures required; see spectral witness instructions"]
fn export_native_heterogeneous_measured_phase_studio() {
    use serde_json::{Value, json};
    use sha2::Digest;
    let read = |name: &str| std::fs::read(std::env::var(name).unwrap()).unwrap();
    let text = String::from_utf8(read("HETERO_PHASE_SCENE")).unwrap();
    assert_eq!(
        sha_hex(text.as_bytes()),
        "915d8c01300cc8b0d14a4f25b3cbd098060905046a032db831400724c2de9856"
    );
    let carrier = read("HETERO_CANONICAL_GLB");
    let actual_map = read("HETERO_NATIVE_ORDINAL_RECEIPT");
    assert_eq!(
        sha_hex(&carrier),
        "eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec"
    );
    assert_eq!(
        sha_hex(&actual_map),
        "ce156b75de02f895572968f7341ff271d6238c86afdab636d00bcf8b14eb351e"
    );
    let receipt: Value = serde_json::from_slice(&actual_map).unwrap();
    let canonical_bytes = read("HETERO_CANONICAL_RECEIPT");
    assert_eq!(
        sha_hex(&canonical_bytes),
        "7060f6f27d539cfd11c7592cef98ab4fc05c270629cf440aeb6792b412829c74"
    );
    let canonical_receipt: Value = serde_json::from_slice(&canonical_bytes).unwrap();
    let canonical_map = canonical_receipt["canonicalOrdinalToSourceAndSlot"]
        .as_array()
        .unwrap();
    assert_eq!(canonical_map.len(), 52192);
    let canonical_slots: Vec<usize> = canonical_map
        .iter()
        .map(|r| r[1].as_u64().unwrap() as usize)
        .collect();
    assert_eq!(receipt["canonicalGLBSHA256"], sha_hex(&carrier));
    assert_eq!(receipt["nativeClosed"], true);
    assert_eq!(receipt["nativeSkipped"], 0);
    let rows = receipt["leafToCanonicalSourceSlot"].as_array().unwrap();
    assert_eq!(rows.len(), 52192);
    let mut slots = Vec::with_capacity(rows.len());
    let mut source_ordinals = Vec::with_capacity(rows.len());
    for (leaf, row) in rows.iter().enumerate() {
        assert_eq!(row[0].as_u64(), Some(leaf as u64));
        let canonical = row[1].as_u64().unwrap() as u32;
        let ordinal = row[2].as_u64().unwrap() as u32;
        let slot = row[3].as_u64().unwrap() as usize;
        assert_eq!(row[4].as_str(), Some(PHASE_IDS[slot]));
        assert_eq!(
            canonical_map[canonical as usize][0].as_u64(),
            Some(ordinal as u64)
        );
        assert_eq!(canonical_slots[canonical as usize], slot);
        slots.push((canonical, slot));
        source_ordinals.push(ordinal);
    }
    let prior = read("HETERO_PRIOR_SPECTRA");
    let newer = read("HETERO_NEW_SPECTRA");
    let (rho, phase_receipts) = exact_measured_phases(&prior, &newer).unwrap();
    let mut bad = prior.clone();
    bad[0] ^= 1;
    assert!(exact_measured_phases(&bad, &newer).is_err());
    let owner_name = "usgs-heterogeneous-dolomitic-marble";
    let phase = TestPhaseTable {
        name: owner_name.into(),
        rows: slots,
        canonical_slots,
        rho,
        layered: None,
    };
    // Only the exact canonical carrier, explicit geometry-only import.
    let digest = sha2::Sha256::digest(&carrier).into();
    let assets = crate::PreparedStaticAssets::new(&[crate::StaticAsset {
        id: "heterogeneous-marble-geometry-carrier",
        sha256: digest,
        glb: &carrier,
    }])
    .unwrap();
    let scope = TestSpecimenMeshScope {
        assets: &assets,
        names: [owner_name.into()].into_iter().collect(),
        phase: Some(&phase),
    };
    let grid = grid();
    let white: Vec<_> = OBSERVER.iter().map(|(_, _, weight)| *weight).collect();
    let hypothesis = SourceRef::new(999, SourceKind::Hypothesis).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    let mut bindings = BTreeMap::new();
    for node in doc["nodes"].as_array().unwrap() {
        let id = node["id"].as_str().unwrap();
        let m = node["material"].as_str().unwrap();
        let v = if id == owner_name {
            assert_eq!(m, owner_name);
            assert_eq!(node["asset"], "heterogeneous-marble-geometry-carrier");
            // Zero placeholder for the legacy per-object map, not a fallback.
            // configure_admitted requires a full leaf phase table and clears
            // this per-object value; actual radiance reads the hit leaf.
            LineSurface::Lambertian {
                source: hypothesis,
                reflectance: vec![0.; grid.len()],
            }
        } else {
            assert!(node.get("mesh").is_none() && node.get("asset").is_none());
            match m {
                "wall-matte" | "table-matte" | "plinth-matte" => LineSurface::Lambertian {
                    source: hypothesis,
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
                    source: hypothesis,
                    radiance: white
                        .iter()
                        .map(|v| {
                            v * match m {
                                "key" => 3.5,
                                "rim" => 2.,
                                _ => 1.5,
                            }
                        })
                        .collect(),
                },
                _ => panic!("unsupported authored material {m}"),
            }
        };
        assert!(bindings.insert(id.to_owned(), v).is_none());
    }
    assert_eq!(bindings.len(), 9);
    let quality = SpectralQuality {
        area_samples: 32,
        facets: 32,
        area_cache_entries: 4194304,
    };
    let load = || {
        Scene::parse_with_assets(
            &text,
            &mut crate::scene::MeshCache::default(),
            Some(&assets),
        )
        .unwrap()
    };
    let mut default = load();
    assert!(
        configure(
            &mut default,
            &bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality
        )
        .is_err()
    );
    // Dropping the required measured phase table cannot turn the heterogeneous
    // body into a uniform specimen, even in this test-only path.
    let missing_phase = TestSpecimenMeshScope {
        assets: &assets,
        names: [owner_name.into()].into_iter().collect(),
        phase: None,
    };
    assert!(
        configure_admitted(
            &mut load(),
            &bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality,
            Some(&missing_phase)
        )
        .is_err()
    );
    let try_table = |rows: Vec<(u32, usize)>, rho: Vec<Vec<f64>>| {
        let p = TestPhaseTable {
            name: owner_name.into(),
            rows,
            canonical_slots: phase.canonical_slots.clone(),
            rho,
            layered: None,
        };
        let s = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&p),
        };
        configure_admitted(
            &mut load(),
            &bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality,
            Some(&s),
        )
    };
    let mut bad = phase.rows.clone();
    bad.pop();
    assert!(try_table(bad, phase.rho.clone()).is_err());
    let mut bad = phase.rows.clone();
    bad[0].0 ^= 1;
    assert!(try_table(bad, phase.rho.clone()).is_err());
    let mut bad = phase.rows.clone();
    bad[0].1 = 4;
    assert!(try_table(bad, phase.rho.clone()).is_err());
    let mut bad = phase.rows.clone();
    bad[0].1 = (bad[0].1 + 1) % 4;
    assert!(try_table(bad, phase.rho.clone()).is_err());
    let mut bad = phase.rho.clone();
    bad.pop();
    assert!(try_table(phase.rows.clone(), bad).is_err());
    let mut bad = phase.rho.clone();
    bad[0][4] = f64::NAN;
    assert!(try_table(phase.rows.clone(), bad).is_err());
    let mut wrong = bindings.clone();
    wrong.insert(
        owner_name.into(),
        LineSurface::Lambertian {
            source: hypothesis,
            reflectance: vec![0.4; 21],
        },
    );
    assert!(
        configure_admitted(
            &mut load(),
            &wrong,
            0,
            grid[0].wavelength,
            grid.len(),
            quality,
            Some(&scope)
        )
        .is_err()
    );

    let (w, h) = (64, 36);
    let started = std::time::Instant::now();
    let image =
        render_sampled_quality_admitted(&text, &bindings, &grid, [w, h], 1, quality, Some(&scope))
            .unwrap();
    let elapsed = started.elapsed().as_nanos() as u64;
    let mut scene = load();
    configure_admitted(
        &mut scene,
        &bindings,
        0,
        grid[0].wavelength,
        grid.len(),
        quality,
        Some(&scope),
    )
    .unwrap();
    let owner = scene.spectral_test_phase_required.unwrap();
    assert_eq!(scene.objects[owner].name, owner_name);
    assert!(scene.spectral_diffuse[owner].is_none());
    let (first, _) = scene.trace(w, h, None, 1, None, None).unwrap();
    // Wrong/missing runtime phase must poison the affected native pixel, never
    // silently shade as the placeholder object rho or black.
    let mut poisoned = load();
    configure_admitted(
        &mut poisoned,
        &bindings,
        0,
        grid[0].wavelength,
        grid.len(),
        quality,
        Some(&scope),
    )
    .unwrap();
    poisoned.spectral_test_phase_rho = None;
    let (bad, _) = poisoned.trace(w, h, None, 1, None, None).unwrap();
    assert!(
        bad.color
            .iter()
            .zip(&first.ids)
            .any(|(c, id)| *id == owner as u32 + 1 && c.iter().any(|v| !v.is_finite()))
    );

    let view = scene.view(w, h);
    let mut pixel_slot = vec![-1i32; (w * h) as usize];
    let mut pixel_leaf = pixel_slot.clone();
    let mut pixel_source = pixel_slot.clone();
    let mut pixel_canonical = pixel_slot.clone();
    let mut counts = [0usize; 4];
    for i in 0..pixel_slot.len() {
        if first.ids[i] != owner as u32 + 1 {
            continue;
        }
        let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
        let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
        let (_, _, hit) = scene.primary(x, y, view);
        let hit = hit.unwrap();
        assert_eq!(hit.object, owner);
        let leaf = hit.test_leaf() as usize;
        let (canonical, slot) = phase.rows[leaf];
        pixel_slot[i] = slot as i32;
        pixel_leaf[i] = leaf as i32;
        pixel_source[i] = source_ordinals[leaf] as i32;
        pixel_canonical[i] = canonical as i32;
        counts[slot] += 1;
    }
    assert!(
        counts.iter().all(|n| *n > 0),
        "all four real source phases must be visible {counts:?}"
    );
    // Independent raw source triangle oracle, actual native object transform.
    let (raw_doc, raw_bin) = glb_parts(&carrier).unwrap();
    let (_, triangles) = raw_mesh_triangles(&raw_doc, raw_bin).unwrap();
    let obj = &scene.objects[owner];
    let g = obj.mesh.as_ref().unwrap();
    assert!(g.closed() && g.skipped == 0 && g.triangles() == 52192);
    let faces = BTreeMap::from([(
        owner,
        triangles
            .iter()
            .map(|f| f.map(|p| obj.world((p - g.centre) / g.half)))
            .collect::<Vec<_>>(),
    )]);
    let emitters = scene.direct_emissive_planes.as_ref().unwrap();
    let n = quality.area_samples;
    let nx = 1u32 << n.ilog2().div_ceil(2);
    let ny = n / nx;
    let (mut vis_count, mut self_shadow, mut primary_probes) = (0usize, 0usize, 0usize);
    let (mut max_depth, mut max_band0) = (0.0f64, 0.0f64);
    for slot in 0..4 {
        let eligible: Vec<_> = pixel_slot
            .iter()
            .enumerate()
            .filter(|(_, s)| **s == slot as i32)
            .map(|(i, _)| i)
            .collect();
        let i = eligible[eligible.len() / 2];
        let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
        let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
        let (ray, cosine, hit) = scene.primary(x, y, view);
        let hit = hit.unwrap();
        let mut nearest = None;
        let mut limit = scene.camera.far / cosine;
        for (canonical, &tri) in faces[&owner].iter().enumerate() {
            if let Some((t, n)) = independent_triangle(
                ray,
                scene.camera.near / cosine,
                limit,
                tri,
                obj.surface.two_sided,
            ) {
                limit = t;
                nearest = Some((canonical, t, n));
            }
        }
        let (canonical, t, normal) = nearest.unwrap();
        assert_eq!(canonical, pixel_canonical[i] as usize);
        assert_eq!(phase.rows[hit.test_leaf() as usize].1, slot);
        assert_eq!(
            independent_scene(
                &scene,
                &faces,
                ray,
                scene.camera.near / cosine,
                scene.camera.far / cosine
            )
            .unwrap()
            .0,
            owner
        );
        let delta = (t - hit.t).abs();
        max_depth = max_depth.max(delta);
        assert!(delta < 1e-9);
        primary_probes += 1;
        let normal = if ray.direction.dot(normal) < 0. {
            normal
        } else {
            -normal
        };
        let origin = hit.point + normal * crate::trace::BIAS;
        let mut total = 0.0;
        for &idx in emitters {
            let lamp = &scene.objects[idx];
            let outward = lamp.rotate(V::Y);
            let cell = 4. * lamp.half.x * lamp.half.z / f64::from(n);
            let mut sum = 0.;
            for row in 0..ny {
                for col in 0..nx {
                    let u = 2. * (f64::from(col) + 0.5) / f64::from(nx) - 1.;
                    let v = 2. * (f64::from(row) + 0.5) / f64::from(ny) - 1.;
                    let p = lamp.world(V::new(u, 0., v));
                    let to = p - hit.point;
                    let r2 = to.length_squared();
                    if r2 <= (2. * crate::trace::BIAS).powi(2) {
                        continue;
                    }
                    let direction = to / r2.sqrt();
                    let a = normal.dot(direction);
                    let b = -outward.dot(direction);
                    let b = if lamp.surface.two_sided { b.abs() } else { b };
                    if a <= 0. || b <= 0. {
                        continue;
                    }
                    let visibility = crate::trace::Ray {
                        origin,
                        direction: (p - origin).normalize(),
                    };
                    let independent = independent_scene(
                        &scene,
                        &faces,
                        visibility,
                        crate::trace::BIAS,
                        f64::INFINITY,
                    )
                    .map(|v| v.0);
                    let native = scene
                        .hit(visibility, crate::trace::BIAS, f64::INFINITY)
                        .map(|v| v.object);
                    assert_eq!(native, independent);
                    vis_count += 1;
                    self_shadow += usize::from(independent == Some(owner));
                    if independent == Some(idx) {
                        sum += cell * a * b / r2;
                    }
                }
            }
            total += lamp.surface.emission.x * sum;
        }
        let independent = total * (phase.rho[slot][0] / std::f64::consts::PI);
        let err = (f64::from(first.color[i][0]) - independent).abs();
        max_band0 = max_band0.max(err);
        assert!(
            err < 1e-6,
            "native measured phase {slot} band0 vs independent {err}"
        );
    }
    assert_eq!(primary_probes, 4);
    assert!(vis_count > 0);
    let objects=scene.objects.iter().map(|o|{
        let node=doc["nodes"].as_array().unwrap().iter().find(|n|n["id"].as_str()==Some(&o.name)).unwrap();let m=node["material"].as_str().unwrap();
        let (law,rho,source_bands,scale)=if o.name==owner_name{
            ("lambertian",None,None,0.)
        }else{match &bindings[&o.name]{
            LineSurface::Lambertian{reflectance,..}=>("lambertian",Some(reflectance.clone()),None,0.),
            LineSurface::SampledEmitter{radiance,..}=>("emitter",None,Some(radiance.clone()),match m{"key"=>3.5,"rim"=>2.,"fill-rect"=>1.5,_=>0.}),
            _=>unreachable!()
        }};
        json!({"name":o.name,"shape":match o.shape{Shape::Box=>"box",Shape::Plane=>"plane",Shape::Mesh=>"mesh",_=>panic!("shape")},
            "position":o.position.to_array(),"half":o.half.to_array(),"rotation":o.rotation.to_array(),
            "twoSided":o.surface.two_sided,"law":law,"material":m,"roughness":o.surface.roughness,"absorption":o.surface.absorption.to_array(),
            "emissionScale":scale,"rhoBands":rho,"emissionBands":source_bands,"assetID":node["asset"],"heterogeneousPhaseOwner":o.name==owner_name})
    }).collect::<Vec<_>>();
    let c = &scene.camera;
    let out = json!({
        "sourceSHA256":sha_hex(text.as_bytes()),"width":w,"height":h,"bands":21,"spatialSamples":1,"facets":32,"areaSamples":32,"hitCacheDisabled":true,
        "camera":{"eye":c.eye.to_array(),"forward":c.forward.to_array(),"right":c.right.to_array(),"up":c.up.to_array(),"tan":c.tan,"near":c.near,"far":c.far,"orthographic":c.ortho},
        "objects":objects,"xyz":image.xyz,"primaryDepth":first.depth,"primaryIds":first.ids,
        "primaryPhaseSlots":pixel_slot,"primarySourceTriangleOrdinals":pixel_source,"primaryNativeLeafIds":pixel_leaf,"primaryCanonicalOrdinals":pixel_canonical,
        "phaseTable":phase_receipts,"phaseOwners":[{"objectIndex":owner,"primaryID":owner+1,"localSlotBase":0,"slotCount":4}],
        "phaseSlotPixelCounts":counts,"nativeLeafMapSHA256":sha_hex(&actual_map),
        "emitterSlots":emitters,"spectralGrid":grid.iter().zip(white).map(|(n,weight)|json!({"wavelength":n.wavelength.value(),"observerXYZ":n.observer_xyz,"weight":weight})).collect::<Vec<_>>(),
        "timingNs":elapsed,"clippedPixels":image.clipped_pixels,"areaCacheHits":image.area_cache_hits,"areaCacheMisses":image.area_cache_misses,
        "rawTriangleOracle":{"primaryProbes":primary_probes,"actualSourceVisibilityRays":vis_count,"sourceSelfShadowRays":self_shadow,"maxDepthErrorMetres":max_depth,"maxBand0RadianceError":max_band0},
        "materialWarning":"Synthetic source spatial veins, four measured source reflectance observations, Lambertian angular model explicitly hypothetical, original authored roughness0.24 separate not polished or measured BRDF."
    });
    let output = std::env::var("HETERO_PHASE_RAW_OUTPUT").unwrap();
    std::fs::write(output, serde_json::to_string_pretty(&out).unwrap()).unwrap();
    println!(
        "Actual heterogeneous native 64x36, phase counts {counts:?}, {elapsed} ns, independent visibility {vis_count}, same body blockers {self_shadow}; depth {max_depth}, band0 {max_band0}"
    );
}

// Exact reciprocal, energy-bounded, *hypothetical* dielectric layer on the
// existing measured source-reflectance table. No RGB inference or measured
// polish claim. Same source mesh and scene; two authored slope hypotheses.
fn independent_layer_components(
    eta: f64,
    alpha: f64,
    rho: f64,
    view: V,
    normal: V,
    light: V,
) -> (f64, f64) {
    let pi = std::f64::consts::PI;
    let mi = light.dot(normal);
    let mo = view.dot(normal);
    if mi <= 0. || mo <= 0. {
        return (0., 0.);
    }
    let h = (light + view).normalize();
    let f = |cos: f64| {
        let c = cos.clamp(0., 1.);
        let ct = (1. - (1. - c * c) / (eta * eta)).max(0.).sqrt();
        (
            ((c - eta * ct) / (c + eta * ct)).powi(2),
            ((eta * c - ct) / (eta * c + ct)).powi(2),
        )
    };
    let b = |mu: f64| {
        let mu = mu.clamp(0., 1.);
        let c0 = mu / (2. * (1. + (1. - mu * mu).max(0.).sqrt())).sqrt();
        let (s, p) = f(c0);
        0.5 * (s + p.max(f(1.).1))
    };
    let g = |mu: f64| 2. * mu / (mu + (alpha * alpha + (1. - alpha * alpha) * mu * mu).sqrt());
    let a2 = alpha * alpha;
    let nh = h.dot(normal).clamp(0., 1.);
    let d = a2 / (pi * (1. + (a2 - 1.) * nh * nh).powi(2));
    let (s, p) = f(h.dot(view));
    (
        rho / pi * (1. - b(mi)) * (1. - b(mo)),
        d * g(mi) * g(mo) * ((s + p) * 0.5) / (4. * mi * mo),
    )
}

#[test]
#[ignore = "external exact asset fixtures required; see spectral witness instructions"]
fn export_native_heterogeneous_layered_studio() {
    use serde_json::{Value, json};
    use sha2::Digest;
    let read = |name: &str| std::fs::read(std::env::var(name).unwrap()).unwrap();
    let text = String::from_utf8(read("HETERO_PHASE_SCENE")).unwrap();
    assert_eq!(
        sha_hex(text.as_bytes()),
        "6a7d97fee5bfc5afc706fc4bb48270efb818d117af5dd93d28e542737c842ae4"
    );
    let prior_source = read("HETERO_ORIGINAL_PHASE_SCENE");
    assert_eq!(
        sha_hex(&prior_source),
        "915d8c01300cc8b0d14a4f25b3cbd098060905046a032db831400724c2de9856"
    );
    let prior_doc: Value = serde_json::from_slice(&prior_source).unwrap();
    let mut same_doc: Value = serde_json::from_str(&text).unwrap();
    same_doc["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|n| n["id"] != "specular-softbox");
    same_doc["materials"]
        .as_array_mut()
        .unwrap()
        .retain(|m| m["id"] != "specular-softbox");
    assert_eq!(
        same_doc, prior_doc,
        "only the explicit finite source was added"
    );
    let carrier = read("HETERO_CANONICAL_GLB");
    let actual_map = read("HETERO_NATIVE_ORDINAL_RECEIPT");
    let canonical_bytes = read("HETERO_CANONICAL_RECEIPT");
    assert_eq!(
        sha_hex(&carrier),
        "eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec"
    );
    assert_eq!(
        sha_hex(&actual_map),
        "ce156b75de02f895572968f7341ff271d6238c86afdab636d00bcf8b14eb351e"
    );
    assert_eq!(
        sha_hex(&canonical_bytes),
        "7060f6f27d539cfd11c7592cef98ab4fc05c270629cf440aeb6792b412829c74"
    );
    let receipt: Value = serde_json::from_slice(&actual_map).unwrap();
    let canonical_receipt: Value = serde_json::from_slice(&canonical_bytes).unwrap();
    let native_rows = receipt["leafToCanonicalSourceSlot"].as_array().unwrap();
    let canonical_rows = canonical_receipt["canonicalOrdinalToSourceAndSlot"]
        .as_array()
        .unwrap();
    assert_eq!(native_rows.len(), 52192);
    assert_eq!(canonical_rows.len(), 52192);
    let canonical_slots: Vec<usize> = canonical_rows
        .iter()
        .map(|r| r[1].as_u64().unwrap() as usize)
        .collect();
    let mut rows = Vec::new();
    let mut ordinals = Vec::new();
    for (leaf, row) in native_rows.iter().enumerate() {
        assert_eq!(row[0].as_u64(), Some(leaf as u64));
        let c = row[1].as_u64().unwrap() as u32;
        let ord = row[2].as_u64().unwrap() as u32;
        let slot = row[3].as_u64().unwrap() as usize;
        assert_eq!(row[4].as_str(), Some(PHASE_IDS[slot]));
        assert_eq!(canonical_slots[c as usize], slot);
        assert_eq!(canonical_rows[c as usize][0], ord);
        rows.push((c, slot));
        ordinals.push(ord);
    }
    let (rho, mut phase_receipts) =
        exact_measured_phases(&read("HETERO_PRIOR_SPECTRA"), &read("HETERO_NEW_SPECTRA")).unwrap();
    let layer_bytes = read("HETERO_LAYER_MODEL_RECEIPT");
    assert_eq!(
        sha_hex(&layer_bytes),
        "ba849cae34a18da5d1a4aba8d6705da92bd7ecccc5055d6f34a244d017a3a69a"
    );
    let layer_ref: Value = serde_json::from_slice(&layer_bytes).unwrap();
    assert_eq!(layer_ref["cases"], 40);
    assert!(layer_ref["largestTotal"].as_f64().unwrap() < 1.);
    let bands = layer_ref["bands"].as_array().unwrap();
    assert_eq!(bands.len(), 21);
    let mut eta = vec![Vec::<f64>::new(); 4];
    for (i, b) in bands.iter().enumerate() {
        let w = OBSERVER[i].0;
        assert_eq!(b["nm"].as_f64(), Some(w));
        let l = (w / 1000.).powi(2);
        let no =
            (1. + 0.73358749 + 0.96464345 * l / (l - 0.0194325203) + 1.82831454 * l / (l - 120.))
                .sqrt();
        let ne =
            (1. + 0.35859695 + 0.82427830 * l / (l - 0.0106689543) + 0.14429128 * l / (l - 120.))
                .sqrt();
        let calc = (2. * no + ne) / 3.;
        let dolo = (2. * 1.679 + 1.5) / 3.;
        let mix = (calc + dolo) / 2.;
        for (k, v) in [
            ("nEffectiveCalcite", calc),
            ("nHypothesisDolomite", dolo),
            ("nHypothesisMix", mix),
        ] {
            assert!((b[k].as_f64().unwrap() - v).abs() < 2e-15);
        }
        for (s, k) in [
            "nHypothesisDolomite",
            "nEffectiveCalcite",
            "nHypothesisMix",
            "nHypothesisDolomite",
        ]
        .iter()
        .enumerate()
        {
            eta[s].push(b[*k].as_f64().unwrap());
        }
    }
    for i in 0..4 {
        phase_receipts[i]["etaBands"] = json!(eta[i]);
        phase_receipts[i]["etaStatus"] = json!(
            "scalar isotropic effective IOR hypothesis; no measured birefringence or actual polished BRDF"
        );
    }
    for alpha in [0.06, 0.35] {
        for slot in 0..4 {
            for band in [0, 9, 20] {
                let sample = TestLayeredSample {
                    rho: rho[slot][band],
                    eta: eta[slot][band],
                    alpha,
                };
                for mu in [0.1_f64, 0.25, 0.5, 0.75, 1.] {
                    let v = V::new((1. - mu * mu).sqrt(), mu, 0.);
                    let l = V::new(0., 0.37, (1. - 0.37_f64.powi(2)).sqrt());
                    let (a, b) = sample.components(v, V::Y, l);
                    let (c, d) =
                        independent_layer_components(sample.eta, alpha, sample.rho, v, V::Y, l);
                    assert!((a - c).abs() < 1e-12 && (b - d).abs() < 1e-12 && a >= 0. && b >= 0.);
                    let (ar, br) = sample.components(l, V::Y, v);
                    assert!((ar - a).abs() < 1e-12 && (br - b).abs() < 1e-12);
                }
            }
        }
    }
    let invalid = TestLayeredSample {
        rho: 1.1,
        eta: 1.6,
        alpha: 0.06,
    };
    assert!(!invalid.valid());
    assert!(invalid.components(V::Y, V::Y, V::Y).0.is_nan());

    let owner_name = "usgs-heterogeneous-dolomitic-marble";
    let digest = sha2::Sha256::digest(&carrier).into();
    let assets = crate::PreparedStaticAssets::new(&[crate::StaticAsset {
        id: "heterogeneous-marble-geometry-carrier",
        sha256: digest,
        glb: &carrier,
    }])
    .unwrap();
    let grid = grid();
    let white: Vec<_> = OBSERVER.iter().map(|(_, _, weight)| *weight).collect();
    let hypothesis = SourceRef::new(999, SourceKind::Hypothesis).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    let mut bindings = BTreeMap::new();
    for node in doc["nodes"].as_array().unwrap() {
        let id = node["id"].as_str().unwrap();
        let m = node["material"].as_str().unwrap();
        let v = if id == owner_name {
            assert_eq!(m, owner_name);
            assert_eq!(node["asset"], "heterogeneous-marble-geometry-carrier");
            LineSurface::Lambertian {
                source: hypothesis,
                reflectance: vec![0.; 21],
            }
        } else {
            match m {
                "wall-matte" | "table-matte" | "plinth-matte" => LineSurface::Lambertian {
                    source: hypothesis,
                    reflectance: vec![
                        match m {
                            "wall-matte" => 0.65,
                            "table-matte" => 0.35,
                            _ => 0.12,
                        };
                        21
                    ],
                },
                "key" | "rim" | "fill-rect" | "specular-softbox" => LineSurface::SampledEmitter {
                    source: hypothesis,
                    radiance: white
                        .iter()
                        .map(|v| {
                            v * match m {
                                "key" => 3.5,
                                "rim" | "specular-softbox" => 2.,
                                _ => 1.5,
                            }
                        })
                        .collect(),
                },
                _ => panic!("unsupported authored material {m}"),
            }
        };
        assert!(bindings.insert(id.to_owned(), v).is_none());
    }
    let quality = SpectralQuality {
        area_samples: 32,
        facets: 32,
        area_cache_entries: 4194304,
    };
    let (w, h) = (64, 36);
    let make_phase = |alpha| TestPhaseTable {
        name: owner_name.into(),
        rows: rows.clone(),
        canonical_slots: canonical_slots.clone(),
        rho: rho.clone(),
        layered: Some(TestLayeredTable {
            eta: eta.clone(),
            alpha,
        }),
    };
    let load = || {
        Scene::parse_with_assets(
            &text,
            &mut crate::scene::MeshCache::default(),
            Some(&assets),
        )
        .unwrap()
    };
    let matte_phase = TestPhaseTable {
        name: owner_name.into(),
        rows: rows.clone(),
        canonical_slots: canonical_slots.clone(),
        rho: rho.clone(),
        layered: None,
    };
    let matte_scope = TestSpecimenMeshScope {
        assets: &assets,
        names: [owner_name.into()].into_iter().collect(),
        phase: Some(&matte_phase),
    };
    // Bounded exact typed mesh packet fixture: the same admitted native
    // scene, immutable source/ordinal receipts and measured phase rows.
    if let Some(output) = std::env::var_os("HETERO_TYPED_CAPTURE_ONLY") {
        let phase = make_phase(0.06);
        let scope = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&phase),
        };
        let asset_id = "heterogeneous-marble-geometry-carrier";
        let canonical_sources: Vec<u32> = canonical_rows
            .iter()
            .map(|r| r[0].as_u64().unwrap() as u32)
            .collect();
        let pack = |p: &TestSpecimenMeshScope<'_>, d, o: &[u32]| {
            capture::prepare_test_measured_gpu(
                &text,
                &bindings,
                &grid,
                [w, h],
                quality,
                p,
                capture::MeasuredGeometryIdentity {
                    asset_id,
                    expected_digest: d,
                    source_ordinals: o,
                    canonical_sources: &canonical_sources,
                },
            )
        };
        let mut packet = pack(&scope, digest, &ordinals).unwrap();
        packet["nativeLeafMapSHA256"] = json!(sha_hex(&actual_map));
        packet["canonicalReceiptSHA256"] = json!(sha_hex(&canonical_bytes));
        packet["phaseTable"] = json!(phase_receipts);
        packet["layerModelReceiptSHA256"] = json!(sha_hex(&layer_bytes));
        let bad_digest = [0u8; 32];
        assert!(pack(&scope, bad_digest, &ordinals).is_err());
        assert!(pack(&scope, digest, &ordinals[..ordinals.len() - 1]).is_err());
        let mut duplicate = ordinals.clone();
        duplicate[1] = duplicate[0];
        assert!(pack(&scope, digest, &duplicate).is_err());
        let mut swapped = ordinals.clone();
        swapped.swap(0, 1);
        assert!(pack(&scope, digest, &swapped).is_err());
        let mut bad = make_phase(0.06);
        bad.rows[0].1 = (bad.rows[0].1 + 1) % 4;
        let bad_scope = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&bad),
        };
        assert!(pack(&bad_scope, digest, &ordinals).is_err());
        assert!(
            capture::prepare_analytic_gpu(&text, &bindings, &grid, [w, h], 1, quality).is_err()
        );
        std::fs::write(output, serde_json::to_vec(&packet).unwrap()).unwrap();
        println!(
            "native typed measured specimen admitted {} source leaf rows, 6 refusal controls",
            ordinals.len()
        );
        return;
    }
    let t0 = std::time::Instant::now();
    let matte = render_sampled_quality_admitted(
        &text,
        &bindings,
        &grid,
        [w, h],
        1,
        quality,
        Some(&matte_scope),
    )
    .unwrap();
    let matte_elapsed = t0.elapsed().as_nanos() as u64;
    let mut matte_scene = load();
    configure_admitted(
        &mut matte_scene,
        &bindings,
        9,
        grid[9].wavelength,
        grid.len(),
        quality,
        Some(&matte_scope),
    )
    .unwrap();
    let owner = matte_scene.spectral_test_phase_required.unwrap();
    let (matte_first, _) = matte_scene.trace(w, h, None, 1, None, None).unwrap();
    let view = matte_scene.view(w, h);
    let mut pixel_slot = vec![-1i32; (w * h) as usize];
    let mut pixel_leaf = pixel_slot.clone();
    let mut pixel_source = pixel_slot.clone();
    let mut pixel_canonical = pixel_slot.clone();
    let mut matte_counts = [0usize; 4];
    for i in 0..pixel_slot.len() {
        if matte_first.ids[i] != owner as u32 + 1 {
            continue;
        }
        let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
        let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
        let (_, _, hit) = matte_scene.primary(x, y, view);
        let hit = hit.unwrap();
        assert_eq!(hit.object, owner);
        let leaf = hit.test_leaf() as usize;
        let (canonical, slot) = rows[leaf];
        pixel_slot[i] = slot as i32;
        pixel_leaf[i] = leaf as i32;
        pixel_source[i] = ordinals[leaf] as i32;
        pixel_canonical[i] = canonical as i32;
        matte_counts[slot] += 1;
    }
    assert!(matte_counts.iter().all(|n| *n > 0));
    let objects=matte_scene.objects.iter().map(|o|{
        let node=doc["nodes"].as_array().unwrap().iter().find(|n|n["id"].as_str()==Some(&o.name)).unwrap();let m=node["material"].as_str().unwrap();
        let(law,rho,source_bands,scale)=if o.name==owner_name{("lambertian",None,None,0.)}else{
            match &bindings[&o.name]{
                LineSurface::Lambertian{reflectance,..}=>("lambertian",Some(reflectance.clone()),None,0.),
                LineSurface::SampledEmitter{radiance,..}=>("emitter",None,Some(radiance.clone()),match m{"key"=>3.5,"rim"|"specular-softbox"=>2.,"fill-rect"=>1.5,_=>0.}),
                _=>unreachable!()
            }
        };
        json!({"name":o.name,"shape":match o.shape{Shape::Box=>"box",Shape::Plane=>"plane",Shape::Mesh=>"mesh",_=>panic!("shape")},
            "position":o.position.to_array(),"half":o.half.to_array(),"rotation":o.rotation.to_array(),
            "twoSided":o.surface.two_sided,"law":law,"material":m,"roughness":o.surface.roughness,"absorption":o.surface.absorption.to_array(),
            "emissionScale":scale,"rhoBands":rho,"emissionBands":source_bands,"assetID":node["asset"],"heterogeneousPhaseOwner":o.name==owner_name})
    }).collect::<Vec<_>>();
    let c = &matte_scene.camera;
    let baseline = json!({
        "sourceSHA256":sha_hex(text.as_bytes()),"priorSourceSHA256":sha_hex(&prior_source),"width":w,"height":h,"bands":21,"spatialSamples":1,"facets":32,"areaSamples":32,"hitCacheDisabled":true,
        "camera":{"eye":c.eye.to_array(),"forward":c.forward.to_array(),"right":c.right.to_array(),"up":c.up.to_array(),"tan":c.tan,"near":c.near,"far":c.far,"orthographic":c.ortho},
        "objects":objects,"xyz":matte.xyz,"primaryDepth":matte_first.depth,"primaryIds":matte_first.ids,
        "primaryPhaseSlots":pixel_slot,"primarySourceTriangleOrdinals":pixel_source,"primaryNativeLeafIds":pixel_leaf,"primaryCanonicalOrdinals":pixel_canonical,
        "phaseTable":phase_receipts,"phaseOwners":[{"objectIndex":owner,"primaryID":owner+1,"localSlotBase":0,"slotCount":4}],
        "phaseSlotPixelCounts":matte_counts,"nativeLeafMapSHA256":sha_hex(&actual_map),
        "emitterSlots":matte_scene.direct_emissive_planes.unwrap(),"spectralGrid":grid.iter().zip(white).map(|(n,weight)|json!({"wavelength":n.wavelength.value(),"observerXYZ":n.observer_xyz,"weight":weight})).collect::<Vec<_>>(),
        "timingNs":matte_elapsed,"clippedPixels":matte.clipped_pixels,"areaCacheHits":matte.area_cache_hits,"areaCacheMisses":matte.area_cache_misses,
        "layered":false,"materialWarning":"Matte control: four source reflectance observations reused as Lambertian assumptions; exact separate studio finite source fixture, not natural interior."
    });
    std::fs::write(
        std::env::var("HETERO_LAYER_MATTE_OUTPUT").unwrap(),
        serde_json::to_string_pretty(&baseline).unwrap(),
    )
    .unwrap();
    println!("Actual matte same-source control {matte_elapsed} ns, phase counts {matte_counts:?}");
    let mut variants = Vec::new();
    for alpha in [0.06, 0.35] {
        let phase = make_phase(alpha);
        let scope = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&phase),
        };
        let started = std::time::Instant::now();
        let image = render_sampled_quality_admitted(
            &text,
            &bindings,
            &grid,
            [w, h],
            1,
            quality,
            Some(&scope),
        )
        .unwrap();
        let elapsed = started.elapsed().as_nanos() as u64;
        let mut scene = load();
        configure_admitted(
            &mut scene,
            &bindings,
            9,
            grid[9].wavelength,
            grid.len(),
            quality,
            Some(&scope),
        )
        .unwrap();
        let owner = scene.spectral_test_phase_required.unwrap();
        assert!(
            scene.spectral_test_layered_required
                && scene.spectral_test_phase_rho.is_none()
                && scene.spectral_diffuse[owner].is_none()
        );
        let (first, _) = scene.trace(w, h, None, 1, None, None).unwrap();
        assert_eq!(json!(first.ids), baseline["primaryIds"]);
        // serde JSON round-trip old f32 depth; compare bitwise after f32 cast.
        for (a, b) in first
            .depth
            .iter()
            .zip(baseline["primaryDepth"].as_array().unwrap())
        {
            assert_eq!(a.to_bits(), (b.as_f64().unwrap() as f32).to_bits());
        }
        // No object-material fallback when layer table is missing or malformed.
        let mut invalid = load();
        configure_admitted(
            &mut invalid,
            &bindings,
            9,
            grid[9].wavelength,
            grid.len(),
            quality,
            Some(&scope),
        )
        .unwrap();
        invalid.spectral_test_layered = None;
        let (bad, _) = invalid.trace(w, h, None, 1, None, None).unwrap();
        assert!(
            bad.color
                .iter()
                .zip(&first.ids)
                .any(|(c, id)| *id == owner as u32 + 1 && c.iter().any(|v| !v.is_finite()))
        );
        let mut invalid = make_phase(alpha);
        invalid.layered.as_mut().unwrap().eta[0][9] = f64::NAN;
        let bad_scope = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&invalid),
        };
        assert!(
            configure_admitted(
                &mut load(),
                &bindings,
                9,
                grid[9].wavelength,
                grid.len(),
                quality,
                Some(&bad_scope)
            )
            .is_err()
        );

        let (raw_doc, raw_bin) = glb_parts(&carrier).unwrap();
        let (_, raw) = raw_mesh_triangles(&raw_doc, raw_bin).unwrap();
        let obj = &scene.objects[owner];
        let g = obj.mesh.as_ref().unwrap();
        let faces = BTreeMap::from([(
            owner,
            raw.iter()
                .map(|f| f.map(|p| obj.world((p - g.centre) / g.half)))
                .collect::<Vec<_>>(),
        )]);
        let view = scene.view(w, h);
        let old_phase = baseline["primaryPhaseSlots"].as_array().unwrap();
        let old_leaf = baseline["primaryNativeLeafIds"].as_array().unwrap();
        let mut counts = [0usize; 4];
        let mut max_y_delta = 0.0f64;
        let mut mirror_hits = [0usize; 4];
        let mut selected = Vec::new();
        let mut candidates = [
            Vec::<(usize, f64, bool)>::new(),
            Vec::new(),
            Vec::new(),
            Vec::new(),
        ];
        for i in 0..first.ids.len() {
            if first.ids[i] != owner as u32 + 1 {
                continue;
            }
            let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
            let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
            let (ray, _, hit) = scene.primary(x, y, view);
            let hit = hit.unwrap();
            let leaf = hit.test_leaf() as usize;
            let (_, slot) = rows[leaf];
            assert_eq!(old_phase[i].as_i64(), Some(slot as i64));
            assert_eq!(old_leaf[i].as_i64(), Some(leaf as i64));
            counts[slot] += 1;
            let y_delta = (image.xyz[i][1] - baseline["xyz"][i][1].as_f64().unwrap()).abs();
            max_y_delta = max_y_delta.max(y_delta);
            let normal = hit.geometric_normal();
            let normal = if ray.direction.dot(normal) < 0. {
                normal
            } else {
                -normal
            };
            let v = -ray.direction;
            let reflected = 2. * v.dot(normal) * normal - v;
            let mirror_ray = crate::trace::Ray {
                origin: hit.point + normal * crate::trace::BIAS,
                direction: reflected,
            };
            let mirror_visible = scene
                .hit(mirror_ray, crate::trace::BIAS, f64::INFINITY)
                .is_some_and(|h| {
                    scene
                        .direct_emissive_planes
                        .as_ref()
                        .unwrap()
                        .contains(&h.object)
                });
            mirror_hits[slot] += usize::from(mirror_visible);
            candidates[slot].push((i, image.xyz[i][1], mirror_visible));
        }
        assert!(counts.iter().all(|n| *n > 0));
        let emitters = scene.direct_emissive_planes.as_ref().unwrap();
        let n = quality.area_samples;
        let nx = 1u32 << n.ilog2().div_ceil(2);
        let ny = n / nx;
        let (mut vis_count, mut same_body) = (0usize, 0usize);
        let mut max_native_reference_error = 0.0f64;
        for slot in 0..4 {
            // Prefer a real mirror-visible point if present, otherwise the
            // brightest actual phase pixel. No camera/source manipulation.
            let i = candidates[slot]
                .iter()
                .max_by(|a, b| a.2.cmp(&b.2).then_with(|| a.1.total_cmp(&b.1)))
                .unwrap()
                .0;
            let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
            let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
            let (ray, cosine, hit) = scene.primary(x, y, view);
            let hit = hit.unwrap();
            let leaf = hit.test_leaf() as usize;
            let mut nearest = None;
            let mut limit = scene.camera.far / cosine;
            for (canonical, &tri) in faces[&owner].iter().enumerate() {
                if let Some((t, n)) = independent_triangle(
                    ray,
                    scene.camera.near / cosine,
                    limit,
                    tri,
                    obj.surface.two_sided,
                ) {
                    limit = t;
                    nearest = Some((canonical, t, n));
                }
            }
            let (canonical, t, normal) = nearest.unwrap();
            assert_eq!(canonical, rows[leaf].0 as usize);
            assert_eq!(rows[leaf].1, slot);
            assert!((t - hit.t).abs() < 1e-9);
            assert_eq!(
                independent_scene(
                    &scene,
                    &faces,
                    ray,
                    scene.camera.near / cosine,
                    scene.camera.far / cosine
                )
                .unwrap()
                .0,
                owner
            );
            let normal = if ray.direction.dot(normal) < 0. {
                normal
            } else {
                -normal
            };
            let origin = hit.point + normal * crate::trace::BIAS;
            let v = -ray.direction;
            let mut diff = 0.0;
            let mut spec = 0.0;
            let mut visible = 0usize;
            for &idx in emitters {
                let lamp = &scene.objects[idx];
                let outward = lamp.rotate(V::Y);
                let cell = 4. * lamp.half.x * lamp.half.z / f64::from(n);
                for row in 0..ny {
                    for col in 0..nx {
                        let u = 2. * (f64::from(col) + 0.5) / f64::from(nx) - 1.;
                        let vcoord = 2. * (f64::from(row) + 0.5) / f64::from(ny) - 1.;
                        let p = lamp.world(V::new(u, 0., vcoord));
                        let to = p - hit.point;
                        let r2 = to.length_squared();
                        if r2 <= (2. * crate::trace::BIAS).powi(2) {
                            continue;
                        }
                        let l = to / r2.sqrt();
                        let a = normal.dot(l);
                        let b = -outward.dot(l);
                        let b = if lamp.surface.two_sided { b.abs() } else { b };
                        if a <= 0. || b <= 0. {
                            continue;
                        }
                        let visibility = crate::trace::Ray {
                            origin,
                            direction: (p - origin).normalize(),
                        };
                        let independent = independent_scene(
                            &scene,
                            &faces,
                            visibility,
                            crate::trace::BIAS,
                            f64::INFINITY,
                        )
                        .map(|v| v.0);
                        let native = scene
                            .hit(visibility, crate::trace::BIAS, f64::INFINITY)
                            .map(|v| v.object);
                        assert_eq!(native, independent);
                        vis_count += 1;
                        same_body += usize::from(independent == Some(owner));
                        if independent == Some(idx) {
                            visible += 1;
                            let (fd, fs) = independent_layer_components(
                                eta[slot][9],
                                alpha,
                                rho[slot][9],
                                v,
                                normal,
                                l,
                            );
                            let weight = cell * a * b / r2 * lamp.surface.emission.x;
                            diff += fd * weight;
                            spec += fs * weight;
                        }
                    }
                }
            }
            let actual = f64::from(first.color[i][0]);
            let err = (actual - (diff + spec)).abs();
            max_native_reference_error = max_native_reference_error.max(err);
            assert!(err < 1e-6 && visible > 0 && spec > 0. && diff > 0.);
            let mirror = 2. * v.dot(normal) * normal - v;
            let mirror_hit = scene
                .hit(
                    crate::trace::Ray {
                        origin,
                        direction: mirror,
                    },
                    crate::trace::BIAS,
                    f64::INFINITY,
                )
                .map(|h| scene.objects[h.object].name.clone());
            selected.push(json!({"pixelIndex":i,"phaseSlot":slot,"nativeLeaf":leaf,"sourceOrdinal":ordinals[leaf],"point":hit.point.to_array(),"normal":normal.to_array(),"view":v.to_array(),"mirror":mirror.to_array(),"mirrorFirstObject":mirror_hit,"visibleAreaSamples":visible,"bandNm":grid[9].wavelength.value(),"diffuse":diff,"specular":spec,"ratio":spec/diff,"native":actual}));
        }
        variants.push(image.xyz.clone());
        let mut raw = baseline.clone();
        raw["xyz"] = json!(image.xyz);
        raw["timingNs"] = json!(elapsed);
        raw["clippedPixels"] = json!(image.clipped_pixels);
        raw["areaCacheHits"] = json!(image.area_cache_hits);
        raw["areaCacheMisses"] = json!(image.area_cache_misses);
        let mut table = phase_receipts.clone();
        for row in &mut table {
            row["alphaSlope"] = json!(alpha);
            row["angularModel"] = json!(
                "conservative reciprocal single-scatter GGX exact dielectric Fresnel + two-sided B-bound substrate, all assumptions"
            );
        }
        raw["phaseTable"] = json!(table);
        raw["layerModelReceiptSHA256"] = json!(sha_hex(&layer_bytes));
        raw["layered"] = json!(true);
        raw["alphaSlope"] = json!(alpha);
        raw["selectedLayeredOracle"] = json!({"actualSourceVisibilityRays":vis_count,"sourceSelfShadowRays":same_body,"maxBandRadianceError":max_native_reference_error,"mirrorVisiblePixelCounts":mirror_hits,"sourcePhasePixelCounts":counts,"maxYDeltaFromPureDiffuse":max_y_delta,"selected":selected});
        raw["materialWarning"] = json!(
            "Four source reflectance observations, conservative reciprocal dielectric layer is hypothetical. Scalar n_eff is explicitly assumed; slope alpha0.06/0.35 is authored, not measured finish/Ra/BRDF."
        );
        let output = if alpha == 0.06 {
            "HETERO_LAYER_POLISHED_OUTPUT"
        } else {
            "HETERO_LAYER_SAWN_OUTPUT"
        };
        std::fs::write(
            std::env::var(output).unwrap(),
            serde_json::to_string_pretty(&raw).unwrap(),
        )
        .unwrap();
        println!(
            "actual layered alpha {alpha}, elapsed {elapsed} ns, mirror visible {mirror_hits:?}, phases {counts:?}, selected spec/diff {:?}, actual visibility {vis_count}, same body {same_body}, native ref error {max_native_reference_error}, max Y delta from diffuse {max_y_delta}",
            selected
                .iter()
                .map(|r| r["ratio"].as_f64().unwrap())
                .collect::<Vec<_>>()
        );
    }
    let mut max_delta = 0.0f64;
    let mut over = 0usize;
    for (i, (a, b)) in variants[0].iter().zip(&variants[1]).enumerate() {
        if baseline["primaryIds"][i].as_u64() != Some(owner as u64 + 1) {
            continue;
        }
        let delta = (a[1] - b[1]).abs();
        max_delta = max_delta.max(delta);
        over += usize::from(delta > 0.01);
    }
    println!(
        "Actual native same-source polished/sawn max Y delta {max_delta}, mesh pixels above .01 {over}"
    );
}

// Test-only actual closed specimen mesh admission, explicit manifest identity.
// Existing native spectral scene/configure and CPU traversal are the only
// rendering path. Independent raw triangle oracle is diagnostic, not renderer.
struct MeshRecord {
    specimen: &'static Specimen,
    asset_id: String,
    glb: Vec<u8>,
    digest: [u8; 32],
    triangles: Vec<[V; 3]>,
    vertices: usize,
}

fn sha_bytes(bytes: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).into()
}
fn hex_digest(d: &[u8; 32]) -> String {
    d.iter().map(|b| format!("{b:02x}")).collect()
}

// This is a narrow inspection of the already bounded GLB profile, followed
// by the real PreparedStaticAssets decoder. It rejects every colored slot,
// including a mixed primitive list for which the decoder's aggregate
// colors=None would otherwise be misleading.
fn constant_spectrum_profile(doc: &serde_json::Value) -> Result<(), String> {
    if [
        "images",
        "textures",
        "samplers",
        "skins",
        "animations",
        "extensions",
        "extensionsUsed",
        "extensionsRequired",
    ]
    .iter()
    .any(|k| doc.get(*k).is_some())
    {
        return Err("unsupported bitmap/skin/morph/extension".into());
    }
    let meshes = doc["meshes"].as_array().ok_or("no GLB mesh")?;
    if meshes.len() != 1 {
        return Err("expected one static mesh".into());
    }
    if meshes[0].get("weights").is_some() {
        return Err("morphed mesh".into());
    }
    for node in doc["nodes"].as_array().ok_or("GLB nodes")? {
        if node.get("skin").is_some() || node.get("weights").is_some() {
            return Err("deformed GLB node".into());
        }
    }
    let primitives = meshes[0]["primitives"].as_array().ok_or("GLB primitives")?;
    for p in primitives {
        if p.get("targets").is_some() {
            return Err("morph targets".into());
        }
        let a = p["attributes"].as_object().ok_or("GLB attributes")?;
        if a.keys()
            .any(|k| !matches!(k.as_str(), "POSITION" | "NORMAL" | "TEXCOORD_0"))
        {
            return Err("unsupported per-vertex modulation or skinning".into());
        }
        if !a.contains_key("POSITION") || !a.contains_key("NORMAL") {
            return Err("position/normal absent".into());
        }
    }
    Ok(())
}

fn admitted_mesh_records(text: &str, paths: [&str; 2]) -> Result<Vec<MeshRecord>, String> {
    let doc: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let nodes = doc["nodes"].as_array().ok_or("native scene nodes")?;
    let materials = doc["materials"]
        .as_array()
        .ok_or("native scene materials")?;
    let expected = [
        (
            "2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de",
            1986,
            3968,
        ),
        (
            "be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b",
            242,
            480,
        ),
    ];
    let mut records = Vec::new();
    for ((specimen, path), (want_sha, want_v, want_t)) in SPECIMENS.iter().zip(paths).zip(expected)
    {
        let node = nodes
            .iter()
            .find(|n| n["id"].as_str() == Some(specimen.scene_material_id))
            .ok_or("missing exact specimen node")?;
        if node["material"].as_str() != Some(specimen.scene_material_id)
            || node.get("mesh").is_some()
            || node.get("primitive").is_some()
            || node.get("instances").is_some()
        {
            return Err("wrong measured specimen node/material/asset".into());
        }
        let material = materials
            .iter()
            .find(|m| m["id"].as_str() == Some(specimen.scene_material_id))
            .ok_or("missing material")?;
        // No texture, tint, BRDF mix, opacity or pigment inference from RGB.
        if material
            .as_object()
            .ok_or("material object")?
            .keys()
            .any(|k| !matches!(k.as_str(), "id" | "baseColor" | "roughness"))
            || material["roughness"].as_f64() != Some(1.)
            || material["baseColor"] != serde_json::json!([1, 1, 1])
        {
            return Err("unsupported measured material modulation".into());
        }
        let asset_id = node["asset"]
            .as_str()
            .ok_or("explicit catalogue asset required")?
            .to_owned();
        if records.iter().any(|r: &MeshRecord| r.asset_id == asset_id) {
            return Err("duplicate specimen asset identity".into());
        }
        let glb = std::fs::read(path).map_err(|e| e.to_string())?;
        let digest = sha_bytes(&glb);
        if hex_digest(&digest) != want_sha {
            return Err("wrong specimen GLB bytes".into());
        }
        let (raw, bin) = glb_parts(&glb)?;
        constant_spectrum_profile(&raw)?;
        let (vertices, triangles) = raw_mesh_triangles(&raw, bin)?;
        if vertices != want_v || triangles.len() != want_t {
            return Err("measured GLB geometry count mismatch".into());
        }
        records.push(MeshRecord {
            specimen,
            asset_id,
            glb,
            digest,
            triangles,
            vertices,
        });
    }
    for node in nodes {
        let admitted = records
            .iter()
            .any(|r| node["id"].as_str() == Some(r.specimen.scene_material_id));
        if !admitted && (node.get("asset").is_some() || node.get("mesh").is_some()) {
            return Err("only two measured opaque specimen meshes admitted".into());
        }
    }
    Ok(records)
}

// Independent Moller-Trumbore oracle on actual raw triangles. The production
// native Mesh::hit is the watertight dominant-axis algorithm and BVH, not this.
fn world_faces(scene: &Scene, records: &[MeshRecord]) -> BTreeMap<usize, Vec<[V; 3]>> {
    records
        .iter()
        .map(|r| {
            let (i, obj) = scene
                .objects
                .iter()
                .enumerate()
                .find(|(_, o)| o.name == r.specimen.scene_material_id)
                .unwrap();
            let g = obj.mesh.as_ref().unwrap();
            assert_eq!(obj.shape, Shape::Mesh);
            assert!(g.closed() && g.volume() > 0. && g.skipped == 0);
            assert_eq!(g.triangles(), r.triangles.len());
            let (mut lo, mut hi) = (V::splat(f64::INFINITY), V::splat(f64::NEG_INFINITY));
            for p in r.triangles.iter().flatten() {
                lo = lo.min(*p);
                hi = hi.max(*p);
            }
            assert_eq!(g.centre, (lo + hi) * 0.5);
            assert_eq!(g.half, ((hi - lo) * 0.5).max(V::splat(1e-3)));
            (
                i,
                r.triangles
                    .iter()
                    .map(|f| f.map(|p| obj.world((p - g.centre) / g.half)))
                    .collect(),
            )
        })
        .collect()
}

#[test]
#[ignore = "external exact asset fixtures required; see spectral witness instructions"]
fn export_exact_usgs_mesh_scene_for_gpu() {
    use serde_json::{Value, json};
    let text = std::fs::read_to_string(std::env::var("USGS_MESH_SCENE_PATH").unwrap()).unwrap();
    let source_sha = hex_digest(&sha_bytes(text.as_bytes()));
    assert_eq!(
        source_sha,
        "1025e43a93ab8df4f77bbda2d7958ba9f872c1dad87192f849d8e5174c3e9032"
    );
    let limestone = std::env::var("USGS_LIMESTONE_GLB").unwrap();
    let marble = std::env::var("USGS_MARBLE_GLB").unwrap();
    let records = admitted_mesh_records(&text, [&limestone, &marble]).unwrap();
    assert_eq!(
        records
            .iter()
            .map(|r| r.asset_id.as_str())
            .collect::<Vec<_>>(),
        ["limestone-geometry-only", "marble-geometry-only"]
    );
    let manifest: Vec<_> = records
        .iter()
        .map(|r| crate::StaticAsset {
            id: &r.asset_id,
            sha256: r.digest,
            glb: &r.glb,
        })
        .collect();
    let assets = crate::PreparedStaticAssets::new(&manifest).unwrap();
    let scope = TestSpecimenMeshScope {
        assets: &assets,
        names: records
            .iter()
            .map(|r| r.specimen.scene_material_id.to_owned())
            .collect(),
        phase: None,
    };
    assert_eq!(assets.revisions().count(), 2);
    // Negative GLB profile guards, including mixed primitive COLOR_0.
    let (mut raw, _) = glb_parts(&records[0].glb).unwrap();
    let clean = raw["meshes"][0]["primitives"][0].clone();
    raw["meshes"][0]["primitives"]
        .as_array_mut()
        .unwrap()
        .push(clean);
    raw["meshes"][0]["primitives"][0]["attributes"]["COLOR_0"] = json!(0);
    assert!(constant_spectrum_profile(&raw).is_err());
    let (mut raw, _) = glb_parts(&records[1].glb).unwrap();
    raw["skins"] = json!([]);
    assert!(constant_spectrum_profile(&raw).is_err());
    let mut damaged = records[0].glb.clone();
    let last = damaged.len() - 1;
    damaged[last] ^= 1;
    assert!(
        crate::PreparedStaticAssets::new(&[crate::StaticAsset {
            id: &records[0].asset_id,
            sha256: records[0].digest,
            glb: &damaged
        }])
        .is_err()
    );
    let grid = grid();
    let white: Vec<_> = OBSERVER.iter().map(|(_, _, weight)| *weight).collect();
    let hypothesis = SourceRef::new(999, SourceKind::Hypothesis).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    let mut bindings = BTreeMap::new();
    let mut receipts = BTreeMap::new();
    for node in doc["nodes"].as_array().unwrap() {
        let id = node["id"].as_str().unwrap();
        let m = node["material"].as_str().unwrap();
        let surface = if let Some(specimen) = SPECIMENS.iter().find(|s| s.scene_material_id == m) {
            let (surface, r) =
                bind(specimen.id, m, &grid, AngularModel::LambertianHypothesis).unwrap();
            let record = records
                .iter()
                .find(|r| r.specimen.id == specimen.id)
                .unwrap();
            receipts.insert(id.to_string(),json!({
                "specimenID":r.specimen_id,"sceneMaterialID":m,"assetID":record.asset_id,
                "geometrySHA256":hex_digest(&record.digest),"geometryVertices":record.vertices,"geometryTriangles":record.triangles.len(),
                "measuredObservationRegistryID":r.measured.id(),"observationKind":"MeasuredCatalog",
                "angularModelRegistryID":r.angular_assumption.id(),"angularModelKind":"Hypothesis",
                "angularModel":"Lambertian assumed rho=measured source-reflectance observation; no measured BRDF",
                "sourceURL":specimen.data_url,"sourceSHA256":r.data_sha,"metadataURL":specimen.metadata_url,
                "metadataSHA256":r.metadata_sha,"tableSHA256":r.table_sha
            }));
            surface
        } else {
            match m {
                "wall-matte" | "table-matte" | "plinth-matte" => LineSurface::Lambertian {
                    source: hypothesis,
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
                    source: hypothesis,
                    radiance: white
                        .iter()
                        .map(|v| {
                            v * match m {
                                "key" => 3.5,
                                "rim" => 2.,
                                _ => 1.5,
                            }
                        })
                        .collect(),
                },
                "black" => LineSurface::Black,
                _ => panic!("unsupported authored material {m}"),
            }
        };
        assert!(bindings.insert(id.to_owned(), surface).is_none());
    }
    assert_eq!(bindings.len(), 10);
    assert_eq!(receipts.len(), 2);
    let quality = SpectralQuality {
        area_samples: 32,
        facets: 32,
        area_cache_entries: 4194304,
    };
    let load = || {
        Scene::parse_with_assets(
            &text,
            &mut crate::scene::MeshCache::default(),
            Some(&assets),
        )
        .unwrap()
    };
    let mut ordinary = load();
    // Existing default spectral admission must still refuse both meshes.
    assert!(
        configure(
            &mut ordinary,
            &bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality
        )
        .is_err()
    );
    let mut incomplete = load();
    let bad_scope = TestSpecimenMeshScope {
        assets: &assets,
        names: [records[0].specimen.scene_material_id.to_owned()]
            .into_iter()
            .collect(),
        phase: None,
    };
    assert!(
        configure_admitted(
            &mut incomplete,
            &bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality,
            Some(&bad_scope)
        )
        .is_err()
    );
    let mut wrong_law = load();
    let mut bad_bindings = bindings.clone();
    bad_bindings.insert(
        records[0].specimen.scene_material_id.into(),
        LineSurface::Black,
    );
    assert!(
        configure_admitted(
            &mut wrong_law,
            &bad_bindings,
            0,
            grid[0].wavelength,
            grid.len(),
            quality,
            Some(&scope)
        )
        .is_err()
    );

    let (w, h) = (64, 36);
    let started = std::time::Instant::now();
    let image =
        render_sampled_quality_admitted(&text, &bindings, &grid, [w, h], 1, quality, Some(&scope))
            .unwrap();
    let elapsed = started.elapsed().as_nanos() as u64;
    let mut scene = load();
    configure_admitted(
        &mut scene,
        &bindings,
        0,
        grid[0].wavelength,
        grid.len(),
        quality,
        Some(&scope),
    )
    .unwrap();
    let (first, _) = scene.trace(w, h, None, 1, None, None).unwrap();
    let faces = world_faces(&scene, &records);
    let view = scene.view(w, h);
    let mut mesh_primary_count = 0;
    let mut vis_count = 0;
    let mut self_shadow = 0;
    let mut max_depth = 0.0f64;
    let mut max_xyz_error = 0.0f64;
    let emitters = scene.direct_emissive_planes.as_ref().unwrap();
    let n = quality.area_samples;
    let nx = 1u32 << n.ilog2().div_ceil(2);
    let ny = n / nx;
    for &owner in faces.keys() {
        let owned: Vec<_> = first
            .ids
            .iter()
            .enumerate()
            .filter(|(_, id)| **id as usize == owner + 1)
            .map(|(i, _)| i)
            .collect();
        assert!(owned.len() >= 4, "actual visible specimen pixels");
        for rank in [1usize, 2, 3, 4, 5] {
            let i = owned[(owned.len() - 1) * rank / 6];
            let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
            let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
            let (ray, cosine, hit) = scene.primary(x, y, view);
            let hit = hit.unwrap();
            assert_eq!(hit.object, owner);
            let expected = independent_scene(
                &scene,
                &faces,
                ray,
                scene.camera.near / cosine,
                scene.camera.far / cosine,
            )
            .unwrap();
            assert_eq!(expected.0, owner);
            let diff = (hit.t - expected.1).abs();
            max_depth = max_depth.max(diff);
            assert!(diff < 1e-9, "actual raw triangle against native BVH {diff}");
            let nrm = if ray.direction.dot(expected.2) < 0. {
                expected.2
            } else {
                -expected.2
            };
            let contact = scene.objects[owner]
                .intersect(ray, scene.camera.near / cosine, scene.camera.far / cosine)
                .unwrap();
            assert!(contact.outward.dot(expected.2) > 1. - 1e-9);
            mesh_primary_count += 1;
            let origin = hit.point + nrm * crate::trace::BIAS;
            let rho = match &bindings[&scene.objects[owner].name] {
                LineSurface::Lambertian { reflectance, .. } => reflectance[0],
                _ => unreachable!(),
            };
            let mut illumination = 0.0f64;
            for &idx in emitters {
                let lamp = &scene.objects[idx];
                let outward = lamp.rotate(V::Y);
                let cell = 4. * lamp.half.x * lamp.half.z / f64::from(n);
                let mut sum = 0.;
                for row in 0..ny {
                    for col in 0..nx {
                        let u = 2. * (f64::from(col) + 0.5) / f64::from(nx) - 1.;
                        let v = 2. * (f64::from(row) + 0.5) / f64::from(ny) - 1.;
                        let point = lamp.world(V::new(u, 0., v));
                        let to = point - hit.point;
                        let r2 = to.length_squared();
                        if r2 <= (2. * crate::trace::BIAS).powi(2) {
                            continue;
                        }
                        let direction = to / r2.sqrt();
                        let a = nrm.dot(direction);
                        let b = -outward.dot(direction);
                        let b = if lamp.surface.two_sided { b.abs() } else { b };
                        if a <= 0. || b <= 0. {
                            continue;
                        }
                        let visibility = crate::trace::Ray {
                            origin,
                            direction: (point - origin).normalize(),
                        };
                        let independent = independent_scene(
                            &scene,
                            &faces,
                            visibility,
                            crate::trace::BIAS,
                            f64::INFINITY,
                        );
                        let native = scene.hit(visibility, crate::trace::BIAS, f64::INFINITY);
                        assert_eq!(
                            independent.as_ref().map(|v| v.0),
                            native.map(|v| v.object),
                            "actual source sample first-hit"
                        );
                        vis_count += 1;
                        if let Some((near, _, _)) = independent {
                            if near == owner {
                                self_shadow += 1;
                            }
                            if near == idx {
                                sum += cell * a * b / r2;
                            }
                        }
                    }
                }
                illumination += lamp.surface.emission.x * sum;
            }
            let expected = illumination * (rho / std::f64::consts::PI);
            let actual = f64::from(first.color[i][0]);
            let delta = (actual - expected).abs();
            max_xyz_error = max_xyz_error.max(delta);
            assert!(
                delta < 1e-6,
                "native measured-reflectance conditional band0 for actual mesh: {actual} vs {expected}"
            );
        }
    }
    // If no actual emitter samples hit the receiver itself, try deterministic
    // above-surface grazing rays on the SAME original specimen mesh. No
    // synthetic replacement or added blocker, only diagnostic ray queries.
    let mut grazing_self = 0usize;
    let mut grazing_count = 0usize;
    for (&id, triangles) in &faces {
        let obj = &scene.objects[id];
        for index in (0..triangles.len()).step_by((triangles.len() / 24).max(1)) {
            let [a, b, c] = triangles[index];
            let normal = (b - a).cross(c - a).normalize();
            let origin = (a + b + c) / 3. + normal * crate::trace::BIAS;
            let tangent = (b - a).normalize();
            let bitangent = normal.cross(tangent).normalize();
            for k in 0..8 {
                let phi = f64::from(k) * std::f64::consts::TAU / 8.;
                let direction =
                    (tangent * phi.cos() + bitangent * phi.sin() + normal * 0.05).normalize();
                let ray = crate::trace::Ray { origin, direction };
                let independent =
                    independent_object(obj, Some(triangles), ray, crate::trace::BIAS, 0.2);
                let native = obj.intersect(ray, crate::trace::BIAS, 0.2);
                assert_eq!(independent.is_some(), native.is_some());
                if let (Some((t, _)), Some(native)) = (independent, native) {
                    assert!((t - native.t).abs() < 1e-9);
                    grazing_self += 1;
                }
                grazing_count += 1;
            }
        }
    }
    assert!(mesh_primary_count == 10 && vis_count > 0);
    let objects=scene.objects.iter().map(|o|{
        let node=doc["nodes"].as_array().unwrap().iter().find(|n|n["id"].as_str()==Some(&o.name)).unwrap();
        let m=node["material"].as_str().unwrap();
        let (law,rho,source_bands,scale)=match &bindings[&o.name] {
            LineSurface::Lambertian{reflectance,..}=>("lambertian",Some(reflectance.clone()),None,0.),
            LineSurface::SampledEmitter{radiance,..}=>("emitter",None,Some(radiance.clone()),match m{"key"=>3.5,"rim"=>2.,"fill-rect"=>1.5,_=>0.}),
            _=>("black",None,None,0.)
        };
        json!({
            "name":o.name,"shape":match o.shape{Shape::Sphere=>"sphere",Shape::Box=>"box",Shape::Plane=>"plane",Shape::Mesh=>"mesh",_=>panic!("unexpected shape")},
            "position":o.position.to_array(),"half":o.half.to_array(),"rotation":o.rotation.to_array(),
            "twoSided":o.surface.two_sided,"law":law,"material":m,"roughness":o.surface.roughness,
            "absorption":o.surface.absorption.to_array(),"emissionScale":scale,"rhoBands":rho,"emissionBands":source_bands,
            "assetID":node["asset"],"measurementReceipt":receipts.get(&o.name)
        })
    }).collect::<Vec<_>>();
    let c = &scene.camera;
    let out = json!({
        "sourceSHA256":source_sha,"width":w,"height":h,"bands":21,"spatialSamples":1,"facets":32,"areaSamples":32,
        "hitCacheDisabled":true,
        "camera":{"eye":c.eye.to_array(),"forward":c.forward.to_array(),"right":c.right.to_array(),"up":c.up.to_array(),"tan":c.tan,"near":c.near,"far":c.far,"orthographic":c.ortho},
        "objects":objects,"xyz":image.xyz,"primaryDepth":first.depth,"primaryIds":first.ids,
        "emitterSlots":emitters,"spectralGrid":grid.iter().zip(white).map(|(n,weight)|json!({"wavelength":n.wavelength.value(),"observerXYZ":n.observer_xyz,"weight":weight})).collect::<Vec<_>>(),
        "timingNs":elapsed,"clippedPixels":image.clipped_pixels,"areaCacheHits":image.area_cache_hits,"areaCacheMisses":image.area_cache_misses,
        "measurementTableSHA256":TABLE_SHA,
        "measurementWarning":"Two measured USGS source-reflectance observations, explicitly assumed Lambertian angular model, geometry-only descriptive specimens, not measured BRDF, material texture or polished finish.",
        "rawTriangleOracle":{"primaryProbes":mesh_primary_count,"actualSourceVisibilityRays":vis_count,"sourceSelfShadowRays":self_shadow,"grazingProbes":grazing_count,"grazingSelfShadowRays":grazing_self,"maxDepthErrorMetres":max_depth,"maxBand0RadianceError":max_xyz_error}
    });
    let output = std::env::var("USGS_MESH_RAW_OUTPUT").unwrap();
    std::fs::write(output, serde_json::to_string_pretty(&out).unwrap()).unwrap();
    println!(
        "native mesh raw {} pixels {} ns; primary{}, area visibility{}, source self{}, grazing{}/{} maxDepth{} maxBand0{}",
        w * h,
        elapsed,
        mesh_primary_count,
        vis_count,
        self_shadow,
        grazing_self,
        grazing_count,
        max_depth,
        max_xyz_error
    );
}

#[test]
#[ignore = "external exact microrelief fixtures required"]
fn export_native_heterogeneous_microrelief_closeup() {
    use serde_json::{Value, json};
    use sha2::Digest;
    let read = |name: &str| std::fs::read(std::env::var(name).unwrap()).unwrap();
    let text = String::from_utf8(read("MICRO_CLOSE_SCENE")).unwrap();
    assert_eq!(
        sha_hex(text.as_bytes()),
        "9d3e9b4105f997ee3c9e127fe10099bdc11d6c4e933f5a044eef9830a92989f6"
    );
    let original_scene = read("HETERO_PHASE_SCENE");
    assert_eq!(
        sha_hex(&original_scene),
        "6a7d97fee5bfc5afc706fc4bb48270efb818d117af5dd93d28e542737c842ae4"
    );
    let mut before: Value = serde_json::from_slice(&original_scene).unwrap();
    let after: Value = serde_json::from_str(&text).unwrap();
    before["camera"] = after["camera"].clone();
    assert_eq!(before, after, "only authored camera changed in close view");
    let (rho, mut phase_receipts) =
        exact_measured_phases(&read("HETERO_PRIOR_SPECTRA"), &read("HETERO_NEW_SPECTRA")).unwrap();
    let layer_bytes = read("HETERO_LAYER_MODEL_RECEIPT");
    assert_eq!(
        sha_hex(&layer_bytes),
        "ba849cae34a18da5d1a4aba8d6705da92bd7ecccc5055d6f34a244d017a3a69a"
    );
    let layer_ref: Value = serde_json::from_slice(&layer_bytes).unwrap();
    assert_eq!(layer_ref["cases"], 40);
    assert!(layer_ref["largestTotal"].as_f64().unwrap() < 1.);
    let bands = layer_ref["bands"].as_array().unwrap();
    assert_eq!(bands.len(), 21);
    let mut eta = vec![Vec::<f64>::new(); 4];
    for (i, b) in bands.iter().enumerate() {
        let w = OBSERVER[i].0;
        assert_eq!(b["nm"].as_f64(), Some(w));
        let l = (w / 1000.).powi(2);
        let no =
            (1. + 0.73358749 + 0.96464345 * l / (l - 0.0194325203) + 1.82831454 * l / (l - 120.))
                .sqrt();
        let ne =
            (1. + 0.35859695 + 0.82427830 * l / (l - 0.0106689543) + 0.14429128 * l / (l - 120.))
                .sqrt();
        let calc = (2. * no + ne) / 3.;
        let dolo = (2. * 1.679 + 1.5) / 3.;
        let mix = (calc + dolo) / 2.;
        for (k, v) in [
            ("nEffectiveCalcite", calc),
            ("nHypothesisDolomite", dolo),
            ("nHypothesisMix", mix),
        ] {
            assert!((b[k].as_f64().unwrap() - v).abs() < 2e-15);
        }
        for (s, k) in [
            "nHypothesisDolomite",
            "nEffectiveCalcite",
            "nHypothesisMix",
            "nHypothesisDolomite",
        ]
        .iter()
        .enumerate()
        {
            eta[s].push(b[*k].as_f64().unwrap());
        }
    }
    for i in 0..4 {
        phase_receipts[i]["etaBands"] = json!(eta[i]);
        phase_receipts[i]["etaStatus"] = json!(
            "scalar isotropic effective IOR hypothesis; no measured birefringence or actual polished BRDF"
        );
    }
    let owner_name = "usgs-heterogeneous-dolomitic-marble";
    let grid = grid();
    let white: Vec<_> = OBSERVER.iter().map(|(_, _, weight)| *weight).collect();
    let hypothesis = SourceRef::new(999, SourceKind::Hypothesis).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    let mut bindings = BTreeMap::new();
    for node in doc["nodes"].as_array().unwrap() {
        let id = node["id"].as_str().unwrap();
        let m = node["material"].as_str().unwrap();
        let v = if id == owner_name {
            assert_eq!(m, owner_name);
            assert_eq!(node["asset"], "heterogeneous-marble-geometry-carrier");
            LineSurface::Lambertian {
                source: hypothesis,
                reflectance: vec![0.; 21],
            }
        } else {
            match m {
                "wall-matte" | "table-matte" | "plinth-matte" => LineSurface::Lambertian {
                    source: hypothesis,
                    reflectance: vec![
                        match m {
                            "wall-matte" => 0.65,
                            "table-matte" => 0.35,
                            _ => 0.12,
                        };
                        21
                    ],
                },
                "key" | "rim" | "fill-rect" | "specular-softbox" => LineSurface::SampledEmitter {
                    source: hypothesis,
                    radiance: white
                        .iter()
                        .map(|v| {
                            v * match m {
                                "key" => 3.5,
                                "rim" | "specular-softbox" => 2.,
                                _ => 1.5,
                            }
                        })
                        .collect(),
                },
                _ => panic!("unsupported authored material {m}"),
            }
        };
        assert!(bindings.insert(id.to_owned(), v).is_none());
    }
    let quality = SpectralQuality {
        area_samples: 32,
        facets: 32,
        area_cache_entries: 4194304,
    };
    let (w, h) = (64, 36);
    // Same residual authored slope in both snapshots; explicit geometry
    // changes only. Do not add a second lobe or perturb normals for resolved relief.
    let alpha = 0.06;
    for row in &mut phase_receipts {
        row["alphaSlope"] = json!(alpha);
        row["angularModel"] = json!(
            "hypothetical reciprocal dielectric layer with identical unresolved GGX slope; no measured BRDF and no duplicate resolved normal lobe"
        );
    }
    let cases = [
        (
            "base",
            "MICRO_BASE_CARRIER",
            "eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec",
            "MICRO_BASE_MAP",
            "ce156b75de02f895572968f7341ff271d6238c86afdab636d00bcf8b14eb351e",
            "MICRO_BASE_RECEIPT",
            "7060f6f27d539cfd11c7592cef98ab4fc05c270629cf440aeb6792b412829c74",
            52192,
            "MICRO_CLOSE_BASE_OUTPUT",
        ),
        (
            "refined",
            "MICRO_CANONICAL_GLB",
            "ab5c32a1ea4fa82f14529a695418c3a92c616eca88e1bc963bc1cf01df95e144",
            "MICRO_NATIVE_ORDINAL_RECEIPT",
            "1cf9f71d42e31539717c2175a4a70b3811c77bf8007afeac8fd31c49f59c3304",
            "MICRO_CANONICAL_RECEIPT",
            "90950a3785619b7fa08ce9d5c333fb238e63cd7be58be652d3e9d7c1d908f378",
            155212,
            "MICRO_CLOSE_REFINED_OUTPUT",
        ),
    ];
    let mut comparisons = Vec::new();
    for (
        name,
        carrier_env,
        carrier_sha,
        map_env,
        map_sha,
        receipt_env,
        receipt_sha,
        nfaces,
        output_env,
    ) in cases
    {
        let carrier = read(carrier_env);
        let bytes = read(map_env);
        let canonical_bytes = read(receipt_env);
        assert_eq!(sha_hex(&carrier), carrier_sha);
        assert_eq!(sha_hex(&bytes), map_sha);
        assert_eq!(sha_hex(&canonical_bytes), receipt_sha);
        let receipt: Value = serde_json::from_slice(&bytes).unwrap();
        let canonical: Value = serde_json::from_slice(&canonical_bytes).unwrap();
        let native_rows = receipt[if name == "base" {
            "leafToCanonicalSourceSlot"
        } else {
            "leafToCanonicalSourceSlotParent"
        }]
        .as_array()
        .unwrap();
        let canonical_rows = canonical["canonicalOrdinalToSourceAndSlot"]
            .as_array()
            .unwrap();
        assert_eq!(native_rows.len(), nfaces);
        assert_eq!(canonical_rows.len(), nfaces);
        let canonical_slots: Vec<usize> = canonical_rows
            .iter()
            .map(|r| r[1].as_u64().unwrap() as usize)
            .collect();
        let mut rows = Vec::new();
        let mut ordinals = Vec::new();
        let mut parents = Vec::new();
        let mut unique = BTreeSet::new();
        for (leaf, row) in native_rows.iter().enumerate() {
            assert_eq!(row[0].as_u64(), Some(leaf as u64));
            let c = row[1].as_u64().unwrap() as u32;
            let ord = row[2].as_u64().unwrap() as u32;
            let slot = row[3].as_u64().unwrap() as usize;
            assert!(unique.insert(c));
            assert_eq!(row[4].as_str(), Some(PHASE_IDS[slot]));
            assert_eq!(canonical_slots[c as usize], slot);
            assert_eq!(canonical_rows[c as usize][0], ord);
            let parent = if name == "base" {
                ord
            } else {
                let p = row[5].as_u64().unwrap() as u32;
                assert_eq!(
                    canonical["canonicalOrdinalToOriginalBaseParent"][c as usize],
                    p
                );
                p
            };
            rows.push((c, slot));
            ordinals.push(ord);
            parents.push(parent);
        }
        let assets = crate::PreparedStaticAssets::new(&[crate::StaticAsset {
            id: "heterogeneous-marble-geometry-carrier",
            sha256: sha2::Sha256::digest(&carrier).into(),
            glb: &carrier,
        }])
        .unwrap();
        let phase = TestPhaseTable {
            name: owner_name.into(),
            rows: rows.clone(),
            canonical_slots,
            rho: rho.clone(),
            layered: Some(TestLayeredTable {
                eta: eta.clone(),
                alpha,
            }),
        };
        let scope = TestSpecimenMeshScope {
            assets: &assets,
            names: [owner_name.into()].into_iter().collect(),
            phase: Some(&phase),
        };
        let t0 = std::time::Instant::now();
        let image = render_sampled_quality_admitted(
            &text,
            &bindings,
            &grid,
            [w, h],
            1,
            quality,
            Some(&scope),
        )
        .unwrap();
        let elapsed = t0.elapsed().as_nanos() as u64;
        let mut scene = Scene::parse_with_assets(
            &text,
            &mut crate::scene::MeshCache::default(),
            Some(&assets),
        )
        .unwrap();
        configure_admitted(
            &mut scene,
            &bindings,
            9,
            grid[9].wavelength,
            grid.len(),
            quality,
            Some(&scope),
        )
        .unwrap();
        let owner = scene.spectral_test_phase_required.unwrap();
        assert!(scene.spectral_test_layered_required && scene.spectral_diffuse[owner].is_none());
        let (first, _) = scene.trace(w, h, None, 1, None, None).unwrap();
        let view = scene.view(w, h);
        let mut slots = vec![-1i32; (w * h) as usize];
        let mut leaf_ids = slots.clone();
        let mut source_ordinals = slots.clone();
        let mut canonical_ordinals = slots.clone();
        let mut parent_ids = slots.clone();
        let mut hit_points = vec![None; slots.len()];
        let mut geom_normals = hit_points.clone();
        let mut counts = [0usize; 4];
        for i in 0..slots.len() {
            if first.ids[i] != owner as u32 + 1 {
                continue;
            }
            let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
            let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
            let (_, _, hit) = scene.primary(x, y, view);
            let hit = hit.unwrap();
            assert_eq!(hit.object, owner);
            let leaf = hit.test_leaf() as usize;
            let (c, slot) = rows[leaf];
            slots[i] = slot as i32;
            leaf_ids[i] = leaf as i32;
            source_ordinals[i] = ordinals[leaf] as i32;
            parent_ids[i] = parents[leaf] as i32;
            canonical_ordinals[i] = c as i32;
            hit_points[i] = Some(hit.point.to_array());
            geom_normals[i] = Some(hit.geometric_normal().to_array());
            counts[slot] += 1;
        }
        assert!(counts.iter().sum::<usize>() > 1000);
        let (raw_doc, raw_bin) = glb_parts(&carrier).unwrap();
        let (_, raw) = raw_mesh_triangles(&raw_doc, raw_bin).unwrap();
        let obj = &scene.objects[owner];
        let g = obj.mesh.as_ref().unwrap();
        let angle = (-9f64).to_radians();
        let (sin, cos) = angle.sin_cos();
        let expected_world =
            |p: V| V::new(cos * p.x + sin * p.z, 0.01802 + p.y, -sin * p.x + cos * p.z);
        let source_world = |p: V| obj.world((p - g.centre) / g.half);
        // Check the actual bounding-box normalization against independently authored
        // rigid metric transform for EVERY raw corner, not merely rendered samples.
        let mut max_source_world_error = 0f64;
        for f in &raw {
            for &p in f {
                max_source_world_error =
                    max_source_world_error.max((source_world(p) - expected_world(p)).length());
            }
        }
        assert!(max_source_world_error < 2e-15);
        let anchor_world =
            [V::ZERO, V::X * 0.001, V::Y * 0.001, V::Z * 0.001].map(|p| source_world(p).to_array());
        for (i, p) in [V::ZERO, V::X * 0.001, V::Y * 0.001, V::Z * 0.001]
            .into_iter()
            .enumerate()
        {
            assert!((V::from_array(anchor_world[i]) - expected_world(p)).length() < 2e-15);
        }
        // A 1µm recenter drift is detectable by the same oracle.
        assert!((source_world(V::ZERO) + V::Y * 1e-6 - expected_world(V::ZERO)).length() > 9e-7);

        let faces = BTreeMap::from([(
            owner,
            raw.iter()
                .map(|f| f.map(|p| obj.world((p - g.centre) / g.half)))
                .collect::<Vec<_>>(),
        )]);
        // Independent source-corner ray checks at ten deterministic probe pixels.
        let probes: Vec<_> = (0..slots.len()).filter(|&i| slots[i] >= 0).collect();
        let mut max_depth_error = 0f64;
        let mut max_normal_error = 0f64;
        let mut checked = 0usize;
        for j in 0..10 {
            let i = probes[(probes.len() - 1) * (2 * j + 1) / 20];
            let x = (i % (w as usize)) as f64 + 0.5 - f64::from(w) * 0.5;
            let y = f64::from(h) * 0.5 - (i / (w as usize)) as f64 - 0.5;
            let (ray, cosine, hit) = scene.primary(x, y, view);
            let h = hit.unwrap();
            let mut limit = scene.camera.far / cosine;
            let mut expected = None;
            for (c, &tri) in faces[&owner].iter().enumerate() {
                if let Some((t, n)) = independent_triangle(
                    ray,
                    scene.camera.near / cosine,
                    limit,
                    tri,
                    obj.surface.two_sided,
                ) {
                    limit = t;
                    expected = Some((c, t, n));
                }
            }
            let (c, t, n) = expected.unwrap();
            assert_eq!(c, canonical_ordinals[i] as usize);
            max_depth_error = max_depth_error.max((t - h.t).abs());
            max_normal_error = max_normal_error.max((n - h.geometric_normal()).length());
            checked += 1;
        }
        assert!(max_depth_error < 1e-10 && max_normal_error < 1e-7);
        let objects=scene.objects.iter().map(|o|{
            let node=doc["nodes"].as_array().unwrap().iter().find(|n|n["id"].as_str()==Some(&o.name)).unwrap();let m=node["material"].as_str().unwrap();
            let(law,rho,source_bands,scale)=if o.name==owner_name{("lambertian",None,None,0.)}else{match &bindings[&o.name]{LineSurface::Lambertian{reflectance,..}=>("lambertian",Some(reflectance.clone()),None,0.),LineSurface::SampledEmitter{radiance,..}=>("emitter",None,Some(radiance.clone()),match m{"key"=>3.5,"rim"|"specular-softbox"=>2.,"fill-rect"=>1.5,_=>0.}),_=>unreachable!()}};
            json!({"name":o.name,"shape":match o.shape{Shape::Box=>"box",Shape::Plane=>"plane",Shape::Mesh=>"mesh",_=>panic!("shape")},"position":o.position.to_array(),"half":o.half.to_array(),"rotation":o.rotation.to_array(),"twoSided":o.surface.two_sided,"law":law,"material":m,"roughness":o.surface.roughness,"absorption":o.surface.absorption.to_array(),"emissionScale":scale,"rhoBands":rho,"emissionBands":source_bands,"assetID":node["asset"],"heterogeneousPhaseOwner":o.name==owner_name})
        }).collect::<Vec<_>>();
        let c = &scene.camera;
        let checks = json!({"selectedNativePrimaryRays":checked,"maxDepthErrorM":max_depth_error,"maxNormalError":max_normal_error,"sourceWorldAnchorsM":anchor_world,"maxAllSourceCornerWorldErrorM":max_source_world_error,"sourceBoundsCentreM":g.centre.to_array(),"sourceBoundsHalfM":g.half.to_array()});
        let out = json!({"sourceSHA256":sha_hex(text.as_bytes()),"geometrySHA256":carrier_sha,"priorSourceSHA256":sha_hex(&original_scene),"width":w,"height":h,"bands":21,"spatialSamples":1,"facets":32,"areaSamples":32,"hitCacheDisabled":true,"camera":{"eye":c.eye.to_array(),"forward":c.forward.to_array(),"right":c.right.to_array(),"up":c.up.to_array(),"tan":c.tan,"near":c.near,"far":c.far,"orthographic":c.ortho},"objects":objects,"xyz":image.xyz,"primaryDepth":first.depth,"primaryIds":first.ids,"primaryPhaseSlots":slots,"primarySourceTriangleOrdinals":source_ordinals,"primaryNativeLeafIds":leaf_ids,"primaryCanonicalOrdinals":canonical_ordinals,"primaryOriginalParentOrdinals":parent_ids,"primaryHitPointsM":hit_points,"primaryGeometricNormals":geom_normals,"phaseTable":phase_receipts,"phaseOwners":[{"objectIndex":owner,"primaryID":owner+1,"localSlotBase":0,"slotCount":4}],"phaseSlotPixelCounts":counts,"nativeLeafMapSHA256":map_sha,"emitterSlots":scene.direct_emissive_planes.unwrap(),"spectralGrid":grid.iter().zip(&white).map(|(n,weight)|json!({"wavelength":n.wavelength.value(),"observerXYZ":n.observer_xyz,"weight":weight})).collect::<Vec<_>>(),"timingNs":elapsed,"clippedPixels":image.clipped_pixels,"areaCacheHits":image.area_cache_hits,"areaCacheMisses":image.area_cache_misses,"layered":true,"alphaSlope":alpha,"layerModelReceiptSHA256":sha_hex(&layer_bytes),"sourceGeometryChecks":checks,"materialWarning":"Source reflectance observations with assumed reciprocal dielectric law. Same residual alpha0.06, no second lobe or resolved slope added to roughness; no measured finish."});
        std::fs::write(
            std::env::var(output_env).unwrap(),
            serde_json::to_string_pretty(&out).unwrap(),
        )
        .unwrap();
        println!(
            "{name} close-up native {nfaces} triangles, counts{counts:?}, {elapsed}ns, depth{max_depth_error}, normal{max_normal_error}"
        );
        comparisons.push(out);
    }
    let (a, b) = (&comparisons[0], &comparisons[1]);
    for k in [
        "sourceSHA256",
        "camera",
        "spectralGrid",
        "phaseTable",
        "emitterSlots",
        "alphaSlope",
    ] {
        assert_eq!(a[k], b[k], "same scene field {k}");
    }
    // Real geometry changes its AABB; object.native position/half encode that
    // box, not the authored origin. Everything else remains exactly equal.
    let oa = a["objects"].as_array().unwrap();
    let ob = b["objects"].as_array().unwrap();
    assert_eq!(oa.len(), ob.len());
    for (x, y) in oa.iter().zip(ob) {
        if x["heterogeneousPhaseOwner"] == true {
            assert_eq!(y["heterogeneousPhaseOwner"], true);
            let mut xx = x.clone();
            let mut yy = y.clone();
            for k in ["position", "half"] {
                xx.as_object_mut().unwrap().remove(k);
                yy.as_object_mut().unwrap().remove(k);
            }
            assert_eq!(xx, yy);
        } else {
            assert_eq!(x, y);
        }
    }
    for (x, y) in a["sourceGeometryChecks"]["sourceWorldAnchorsM"]
        .as_array()
        .unwrap()
        .iter()
        .zip(
            b["sourceGeometryChecks"]["sourceWorldAnchorsM"]
                .as_array()
                .unwrap(),
        )
    {
        for (u, v) in x.as_array().unwrap().iter().zip(y.as_array().unwrap()) {
            assert!((u.as_f64().unwrap() - v.as_f64().unwrap()).abs() < 2e-15);
        }
    }
    let mut changed = 0usize;
    let mut max_y = 0f64;
    let mut max_t = 0f64;
    let mut changed_phase = 0usize;
    for i in 0..(w * h) as usize {
        let y = (a["xyz"][i][1].as_f64().unwrap() - b["xyz"][i][1].as_f64().unwrap()).abs();
        max_y = max_y.max(y);
        changed += usize::from(y > 1e-4);
        changed_phase += usize::from(a["primaryPhaseSlots"][i] != b["primaryPhaseSlots"][i]);
        let t =
            (a["primaryDepth"][i].as_f64().unwrap() - b["primaryDepth"][i].as_f64().unwrap()).abs();
        max_t = max_t.max(t);
    }
    assert!(changed > 0 && max_t > 0.);
    println!(
        "same scene close-up changed Y>1e-4 {changed}, max Y {max_y}, max depth variation {max_t}, phase changed {changed_phase}"
    );
}
