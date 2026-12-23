//! Admission of the atmosphere, post-processing and extra-light blocks of
//! scene v2, with the same bounds as web/src/scene-environment-schema.js.
//! `environment`, `post` and every kind of light are drawn. The settings of a
//! shadow map are not: `unrendered.rs` reports to the host what that changes.
use super::{Result, V, check, color, number, object, scalar, xyz};
use crate::air::{Air, Day, Fog, Look, Sky, Thickness, Tone};
use crate::finish::{Bloom, Focus, Last, Occlusion, Post, transfer};
use serde_json::{Value, json};

fn bounded(v: &Value, key: &str, path: &str, lo: f64, hi: f64) -> Result<()> {
    v.get(key).map_or(Ok(()), |x| {
        number(x, lo, hi)
            .map(drop)
            .map_err(|why| format!("{path}.{key}: {why}"))
    })
}
fn integer(v: &Value, key: &str, path: &str, lo: f64, hi: f64) -> Result<()> {
    bounded(v, key, path, lo, hi)?;
    check(
        v.get(key).is_none_or(|x| x.as_u64().is_some()),
        &format!("{path}.{key}: expected an integer"),
    )
}
fn choice(v: &Value, key: &str, path: &str, options: &[&str]) -> Result<()> {
    v.get(key).map_or(Ok(()), |x| {
        check(
            x.as_str().is_some_and(|s| options.contains(&s)),
            &format!("{path}.{key}: invalid value"),
        )
    })
}
fn colors(v: &Value, keys: &[&str], path: &str) -> Result<()> {
    for k in keys {
        color(v, k, super::V::ZERO).map_err(|why| format!("{path}.{k}: {why}"))?;
    }
    Ok(())
}
fn block<'a>(v: &'a Value, key: &str, path: &str, allowed: &str) -> Result<Option<&'a Value>> {
    let Some(b) = v.get(key) else { return Ok(None) };
    object(b, allowed).map_err(|why| format!("{path}.{key}: {why}"))?;
    Ok(Some(b))
}

/// What the block says once it is admitted, with the defaults of the page.
fn air(env: &Value) -> Result<Air> {
    let plain = Air::default();
    let tint = |block: &Value, key: &str, usual: &str| {
        color(block, key, color(&json!({"c": usual}), "c", V::ZERO)?)
    };
    let sky = match env.get("sky") {
        None => plain.sky,
        Some(s) => match s["mode"].as_str().unwrap_or("gradient") {
            "color" => Sky::Plain(tint(s, "zenith", "#101827")?),
            "procedural" => Sky::Day(Day::new(
                s.get("sunDirection")
                    .map_or(Ok(V::new(0., 0.5, -1.)), |d| xyz(d, -1000., 1000.))?,
                scalar(s, "sunIntensity", 1., 0., 100.)?,
                scalar(s, "turbidity", 2., 1., 20.)?,
            )),
            _ => {
                let horizon = tint(s, "horizon", "#101827")?;
                Sky::Gradient {
                    zenith: tint(s, "zenith", "#101827")?,
                    horizon,
                    ground: color(s, "ground", horizon)?,
                }
            }
        },
    };
    let fog = match env.get("fog") {
        Some(f) if !matches!(f["mode"].as_str(), None | Some("none")) => Some(Fog {
            color: tint(f, "color", "#9aa7bd")?,
            // `exp` and `height` are drawn as `exp2`, here as in the page.
            by: if f["mode"] == "linear" {
                Thickness::Between(
                    scalar(f, "near", 1., 0., 100000.)?,
                    scalar(f, "far", 100., 0.001, 100000.)?,
                )
            } else {
                Thickness::Dense(scalar(f, "density", 0.02, 0., 10.)?)
            },
        }),
        _ => None,
    };
    let lighting = &env["environmentLighting"];
    let lights = if lighting["source"] == "sky" {
        Some(scalar(lighting, "intensity", 1., 0., 10.)?)
    } else {
        None
    };
    let tone = env["toneMapping"].as_str().and_then(Tone::named);
    Ok(Air {
        sky,
        fog,
        lights,
        look: Look {
            exposure: scalar(env, "exposure", 1., 0.1, 4.)?,
            tone: tone.unwrap_or(plain.look.tone),
        },
    })
}

pub(crate) fn environment(doc: &Value) -> Result<Air> {
    let Some(env) = doc.get("environment") else {
        return Ok(Air::default());
    };
    object(env, "sky fog exposure toneMapping environmentLighting")
        .map_err(|why| format!("environment: {why}"))?;
    bounded(env, "exposure", "environment", 0.1, 4.)?;
    choice(
        env,
        "toneMapping",
        "environment",
        &["none", "linear", "reinhard", "aces", "neutral", "agx"],
    )?;
    let sky = block(
        env,
        "sky",
        "environment",
        "mode zenith horizon ground sunDirection sunIntensity turbidity",
    )?;
    if let Some(s) = sky {
        let p = "environment.sky";
        choice(s, "mode", p, &["gradient", "procedural", "color"])?;
        colors(s, &["zenith", "horizon", "ground"], p)?;
        if let Some(d) = s.get("sunDirection") {
            check(
                xyz(d, -1000., 1000.).is_ok_and(|v| v.length() > 0.),
                "environment.sky.sunDirection: expected nonzero direction",
            )?;
        }
        bounded(s, "sunIntensity", p, 0., 100.)?;
        bounded(s, "turbidity", p, 1., 20.)?;
        check(
            s.get("turbidity").is_none() || s["mode"] == "procedural",
            "environment.sky.turbidity: requires procedural mode",
        )?;
    }
    if let Some(f) = block(
        env,
        "fog",
        "environment",
        "mode color near far density heightFalloff",
    )? {
        let p = "environment.fog";
        choice(f, "mode", p, &["none", "linear", "exp", "exp2", "height"])?;
        colors(f, &["color"], p)?;
        bounded(f, "near", p, 0., 100000.)?;
        bounded(f, "far", p, 0.001, 100000.)?;
        bounded(f, "density", p, 0., 10.)?;
        bounded(f, "heightFalloff", p, 0., 10.)?;
        let mode = f["mode"].as_str().unwrap_or("none");
        if mode == "linear" {
            let near = f["near"].as_f64().unwrap_or(1.);
            check(
                f["far"].as_f64().unwrap_or(100.) > near,
                "environment.fog: far must exceed near",
            )?;
        }
        check(
            (f.get("near").is_none() && f.get("far").is_none()) || mode == "linear",
            "environment.fog: near/far require linear mode",
        )?;
        check(
            f.get("density").is_none() || matches!(mode, "exp" | "exp2" | "height"),
            "environment.fog.density: requires exp, exp2 or height mode",
        )?;
        check(
            f.get("heightFalloff").is_none() || mode == "height",
            "environment.fog.heightFalloff: requires height mode",
        )?;
    }
    if let Some(l) = block(
        env,
        "environmentLighting",
        "environment",
        "intensity source",
    )? {
        let p = "environment.environmentLighting";
        bounded(l, "intensity", p, 0., 10.)?;
        choice(l, "source", p, &["sky", "none"])?;
        check(
            l["source"] != "sky" || sky.is_some(),
            "environment.environmentLighting.source: sky source requires environment.sky",
        )?;
    }
    air(env)
}

/// What the block says once it is admitted, with the defaults of the page: a
/// field that is there, even empty, asks for its finish.
fn finishes(post: &Value) -> Result<Post> {
    let wide = f64::INFINITY;
    let told = |block: &Value, key: &str, usual: f64| scalar(block, key, usual, -wide, wide);
    let mut out = Post::default();
    if let Some(b) = post.get("ssao") {
        out.occlusion = Some(Occlusion {
            radius: told(b, "radius", 0.25)?,
            intensity: told(b, "intensity", 1.)?,
            samples: told(b, "samples", 16.)? as i32,
        });
    }
    if let Some(b) = post.get("dof") {
        out.focus = Some(Focus {
            far: told(b, "focus", 10.)?,
            aperture: told(b, "aperture", 0.0002)?,
            most: told(b, "maxBlur", 0.01)?,
        });
    }
    if let Some(b) = post.get("bloom") {
        out.bloom = Some(Bloom {
            strength: told(b, "strength", 0.6)?,
            radius: told(b, "radius", 0.4)?,
            threshold: told(b, "threshold", 0.85)?,
        });
    }
    if let Some(b) = post.get("motionBlur") {
        out.trail = Some((told(b, "strength", 0.5)? * 0.9).min(0.98));
    }
    let mut last = Last::default();
    if let Some(b) = post.get("outline") {
        // A colour of the screen, as it was given.
        let drawn = color(b, "color", V::ZERO)?.to_array().map(transfer);
        last.outline = (V::from(drawn), told(b, "width", 1.)?);
    }
    if let Some(b) = post.get("grading") {
        let (warm, tint) = (told(b, "temperature", 0.)?, told(b, "tint", 0.)?);
        last.shift = V::new(warm * 0.1, tint * 0.05, -warm * 0.1) + told(b, "brightness", 0.)?;
        last.contrast = told(b, "contrast", 1.)?;
        last.saturation = told(b, "saturation", 1.)?;
    }
    if let Some(b) = post.get("vignette") {
        last.dim = told(b, "strength", 0.4)?;
    }
    if let Some(b) = post.get("grain") {
        last.grain = told(b, "strength", 0.08)?;
    }
    let any = ["outline", "grading", "vignette", "grain"];
    if any.iter().any(|name| post.get(name).is_some()) {
        out.last = Some(last);
    }
    Ok(out)
}

pub(crate) fn post(doc: &Value) -> Result<Post> {
    let Some(post) = doc.get("post") else {
        return Ok(Post::default());
    };
    object(
        post,
        "bloom ssao vignette grading grain outline dof motionBlur",
    )
    .map_err(|why| format!("post: {why}"))?;
    type Spec = (
        &'static str,
        &'static str,
        &'static [(&'static str, f64, f64)],
    );
    let specs: [Spec; 7] = [
        (
            "bloom",
            "strength radius threshold",
            &[
                ("strength", 0., 5.),
                ("radius", 0., 1.),
                ("threshold", 0., 1.),
            ],
        ),
        (
            "ssao",
            "radius intensity samples",
            &[
                ("radius", 0.01, 10.),
                ("intensity", 0., 4.),
                ("samples", 1., 64.),
            ],
        ),
        ("vignette", "strength", &[("strength", 0., 1.)]),
        (
            "grading",
            "saturation contrast brightness temperature tint",
            &[
                ("saturation", 0., 3.),
                ("contrast", 0., 3.),
                ("brightness", -1., 1.),
                ("temperature", -1., 1.),
                ("tint", -1., 1.),
            ],
        ),
        ("grain", "strength", &[("strength", 0., 1.)]),
        (
            "dof",
            "focus aperture maxBlur",
            &[
                ("focus", 0.1, 1000.),
                ("aperture", 0., 0.01),
                ("maxBlur", 0., 0.05),
            ],
        ),
        ("motionBlur", "strength", &[("strength", 0., 1.)]),
    ];
    for (name, allowed, fields) in specs {
        let Some(b) = block(post, name, "post", allowed)? else {
            continue;
        };
        let p = format!("post.{name}");
        for &(k, lo, hi) in fields {
            if name == "ssao" && k == "samples" {
                integer(b, k, &p, lo, hi)?;
            } else {
                bounded(b, k, &p, lo, hi)?;
            }
        }
    }
    if let Some(o) = block(post, "outline", "post", "color width")? {
        colors(o, &["color"], "post.outline")?;
        bounded(o, "width", "post.outline", 0.5, 8.)?;
    }
    finishes(post)
}

/// Validates the spot/hemisphere kinds and the directional `shadow` block.
pub(crate) fn extra_light(l: &Value) -> Result<()> {
    match l["kind"].as_str() {
        Some("spot") => {
            object(
                l,
                "kind color intensity direction position distance decay angle penumbra castsShadow",
            )?;
            check(
                xyz(&l["direction"], -1000., 1000.).is_ok_and(|v| v.length() > 0.),
                "light.direction: expected nonzero direction",
            )?;
            for (k, lo, hi) in [
                ("angle", 1., 90.),
                ("penumbra", 0., 1.),
                ("distance", 0., 10000.),
                ("decay", 0., 4.),
            ] {
                bounded(l, k, "light", lo, hi)?;
            }
            if let Some(p) = l.get("position") {
                xyz(p, -1000., 1000.).map_err(|why| format!("light.position: {why}"))?;
            }
        }
        Some("hemisphere") => {
            object(l, "kind intensity skyColor groundColor castsShadow")?;
            colors(l, &["skyColor", "groundColor"], "light")?;
        }
        _ => {}
    }
    Ok(())
}
pub(crate) fn shadow(l: &Value) -> Result<()> {
    let Some(s) = l.get("shadow") else {
        return Ok(());
    };
    check(
        l["kind"] == "directional" && l["castsShadow"] == true,
        "light.shadow: requires a directional shadow light",
    )?;
    object(s, "mapSize softness bias cascades caustics")
        .map_err(|why| format!("light.shadow: {why}"))?;
    let p = "light.shadow";
    super::flag(s, "caustics", false).map_err(|why| format!("{p}: {why}"))?;
    bounded(s, "softness", p, 0., 16.)?;
    bounded(s, "bias", p, -0.05, 0.05)?;
    integer(s, "cascades", p, 1., 4.)?;
    if let Some(m) = s.get("mapSize") {
        check(
            m.as_u64()
                .is_some_and(|n| (256..=4096).contains(&n) && n.is_power_of_two()),
            "light.shadow.mapSize: invalid value",
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::air::Air;
    use crate::finish::Post;
    use crate::scene::Scene;
    use glam::DVec3 as V;
    use serde_json::{Value, json};

    fn doc(extra: Value) -> String {
        let mut d = json!({"version":"2","nodes":[{"id":"a","primitive":{"kind":"sphere"}}]});
        d.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        d.to_string()
    }
    fn refused(extra: Value, path: &str) {
        let err = Scene::parse(&doc(extra)).err().expect("must be refused");
        assert!(err.contains(path), "{err} should mention {path}");
    }

    #[test]
    fn accepts_the_full_blocks_draws_them_and_reports_the_rest() {
        let plain = Scene::parse(&doc(json!({"lights":[{"kind":"ambient"}]}))).unwrap();
        let full = Scene::parse(&doc(json!({
            "environment":{"sky":{"mode":"procedural","turbidity":4,"sunDirection":[1,2,3]},
                "fog":{"mode":"linear","near":1,"far":50},"exposure":1.5,"toneMapping":"agx",
                "environmentLighting":{"intensity":0.5,"source":"sky"}},
            "post":{"bloom":{"strength":1},"ssao":{"samples":8},"outline":{"color":"#000","width":2},
                "grading":{"temperature":0.2},"dof":{"focus":5},"motionBlur":{"strength":0.3}},
            "lights":[{"kind":"ambient"},
                {"kind":"spot","direction":[0,-1,0],"angle":30,"penumbra":0.5},
                {"kind":"hemisphere","skyColor":"#fff","groundColor":[0,0,0]},
                {"kind":"directional","direction":[1,-1,0],"castsShadow":true,
                    "shadow":{"mapSize":2048,"softness":2,"bias":-0.001,"cascades":3}}]
        })))
        .unwrap();
        assert_eq!(plain.lights.len(), 1);
        // The fifth is the sun of the sky, that lights here.
        assert_eq!(full.lights.len(), 5);
        assert!(full.around.is_some() && full.air.fog.is_some());
        assert!(plain.around.is_none() && plain.air == Air::default());
        assert!(plain.unrendered.is_empty());
        let skipped = "accepted by the format, not rendered by this path";
        let expected = [format!("lights[3].shadow.softness: {skipped}")];
        assert_eq!(full.unrendered, expected);
        // Each finish that is asked for, with the defaults of the page for what is left out; none is there otherwise.
        assert!(plain.post == Post::default() && !plain.post.draws());
        let post = full.post;
        let last = post.last.unwrap();
        assert_eq!(
            post.occlusion.map(|o| (o.radius, o.samples)),
            Some((0.25, 8))
        );
        assert_eq!(
            post.focus.map(|f| (f.far, f.aperture, f.most)),
            Some((5., 0.0002, 0.01))
        );
        assert_eq!(
            post.bloom.map(|b| (b.strength, b.radius, b.threshold)),
            Some((1., 0.4, 0.85))
        );
        assert_eq!(post.trail, Some(0.27));
        assert_eq!(
            (last.outline, last.dim, last.grain),
            ((V::ZERO, 2.), 0., 0.)
        );
        assert_eq!(
            (last.shift, last.contrast),
            (V::new(0.2 * 0.1, 0., -0.2 * 0.1), 1.)
        );
        let empty = Scene::parse(&doc(json!({"post":{"vignette":{},"grain":{}}}))).unwrap();
        let last = empty.post.last.unwrap();
        assert_eq!((last.dim, last.grain, last.outline.1), (0.4, 0.08, 0.));
    }

    #[test]
    fn refuses_with_a_precise_path() {
        refused(
            json!({"post":{"bloom":{"strength":9}}}),
            "post.bloom.strength",
        );
        refused(
            json!({"post":{"ssao":{"samples":2.5}}}),
            "post.ssao.samples",
        );
        refused(json!({"post":{"sepia":{}}}), "post");
        refused(
            json!({"post":{"outline":{"width":0}}}),
            "post.outline.width",
        );
        refused(
            json!({"environment":{"exposure":5}}),
            "environment.exposure",
        );
        refused(
            json!({"environment":{"toneMapping":"filmic"}}),
            "environment.toneMapping",
        );
        refused(
            json!({"environment":{"sky":{"turbidity":3}}}),
            "environment.sky.turbidity",
        );
        refused(
            json!({"environment":{"fog":{"mode":"exp","near":1}}}),
            "environment.fog",
        );
        refused(
            json!({"environment":{"environmentLighting":{"source":"sky"}}}),
            "environment.environmentLighting.source",
        );
        refused(json!({"lights":[{"kind":"spot"}]}), "light.direction");
        refused(
            json!({"lights":[{"kind":"spot","direction":[0,-1,0],"angle":120}]}),
            "light.angle",
        );
        refused(
            json!({"lights":[{"kind":"hemisphere","direction":[0,-1,0]}]}),
            "unsupported",
        );
        refused(
            json!({"lights":[{"kind":"directional","direction":[0,-1,0],"shadow":{}}]}),
            "light.shadow",
        );
        refused(
            json!({"lights":[{"kind":"directional","direction":[0,-1,0],"castsShadow":true,"shadow":{"mapSize":1000}}]}),
            "light.shadow.mapSize",
        );
    }
}
