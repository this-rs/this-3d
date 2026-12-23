//! Each kind of effect, held to its formula along one ray: what is seen of it is worked out here by hand. How far the picture
//! that a page draws of the same document is from that of the tracer is told by `same_picture.rs`.
use serde_json::{Value, json};
use this_3d_optics::{ColorRenderer, Renderer, unrendered};

type Light = [f64; 3];
const WALL: Light = [0.3, 0.2, 0.12];

/// What comes along one ray, level and from the front, at a place across the axis and at a moment, before a wall that glows five
/// metres behind the middle.
fn along(effects: Value, [x, y]: [f64; 2], seconds: f64, more: &dyn Fn(&mut Value)) -> Light {
    let mut scene = json!({"version":"2",
        "camera":{"kind":"orthographic","left":-0.01,"right":0.01,"bottom":-0.01,"top":0.01,"near":0.1,"far":50,"position":[x, y, 5],"target":[x, y, 0]},
        "lights":[{"kind":"ambient","intensity":0}],
        "materials":[{"id":"wall","baseColor":[0,0,0],"roughness":1,"ior":1,"emissive":WALL,"emissiveIntensity":1},{"id":"dark","baseColor":[0,0,0],"roughness":1,"ior":1}],
        "nodes":[{"id":"wall","material":"wall","position":[0, 0, -5],"primitive":{"kind":"quad","width":40,"height":40}}],
        "effects":effects});
    more(&mut scene);
    let source = scene.to_string();
    assert_eq!(unrendered(&source).unwrap(), [""; 0]);
    let mut renderer = Renderer::default();
    renderer.set_time(seconds).unwrap();
    renderer.render(&source, 1, 1, 0., true).unwrap();
    renderer.guides().unwrap().color[0].map(f64::from)
}
fn plain(_: &mut Value) {}
fn near(seen: Light, told: Light, what: &str) {
    let off = (0..3).map(|k| (seen[k] - told[k]).abs()).fold(0., f64::max);
    assert!(off <= 2e-6, "{what}: {seen:?} for {told:?}");
}
/// A share of some light over what is behind it.
fn over(light: Light, share: f64, behind: Light) -> Light {
    std::array::from_fn(|k| light[k] * share + behind[k] * (1. - share))
}
/// The number of a colour of the screen that `0x80` is, as light.
const HALF: f64 = 0.215_860_500_113_899_26;

#[test]
fn an_effect_hides_its_share_of_what_is_behind_it_or_comes_on_top_of_that() {
    let mark = |more: Value| {
        let mut mark = json!({"id":"mark","kind":"decals","size":[2,2],"normal":[0,0,1],"color":"#ff8000","opacity":0.4});
        for (key, value) in more.as_object().unwrap() {
            mark[key] = value.clone();
        }
        json!([mark])
    };
    let orange = [1., HALF, 0.];
    let seen = along(mark(json!({})), [0., 0.], 0., &plain);
    near(seen, over(orange, 0.4, WALL), "a mark");
    let seen = along(mark(json!({"blend":"additive"})), [0., 0.], 0., &plain);
    near(
        seen,
        std::array::from_fn(|k| WALL[k] + 0.4 * orange[k]),
        "one that adds",
    );
    // Half way to its side a soft one is as much as a half to the power of three halves; past its side it is not there.
    let seen = along(mark(json!({})), [0.5, 0.], 0., &plain);
    near(
        seen,
        over(orange, 0.4 * 0.5f64.powf(1.5), WALL),
        "a mark, aside",
    );
    near(
        along(mark(json!({})), [1.01, 0.], 0., &plain),
        WALL,
        "beside a mark",
    );
    // From behind it is the same, and a surface that stands before it hides it.
    let seen = along(mark(json!({"normal":[0,0,-1]})), [0., 0.], 0., &plain);
    near(seen, over(orange, 0.4, WALL), "from behind");
    let hidden = |scene: &mut Value| {
        let post =
            json!({"id":"post","material":"dark","position":[0,0,2],"primitive":{"kind":"box"}});
        scene["nodes"].as_array_mut().unwrap().push(post);
    };
    near(
        along(mark(json!({})), [0., 0.], 0., &hidden),
        [0.; 3],
        "behind a post",
    );
    // No fog is over it, only over what is behind it.
    let fog = |scene: &mut Value| {
        scene["environment"] = json!({"fog":{"mode":"linear","near":0,"far":20,"color":"#ffffff"}})
    };
    let misty = over([1.; 3], 0.5, WALL);
    let seen = along(mark(json!({})), [0., 0.], 0., &fog);
    near(seen, over(orange, 0.4, misty), "in a fog");
}

#[test]
fn what_is_nearer_is_over_what_is_further_whatever_comes_first_in_the_document() {
    let sign = |id: &str, color: &str, z: f64| json!({"id":id,"kind":"billboards","icon":"disc","position":[0,0,z],"color":color,"opacity":0.5});
    let (red, blue) = ([1., 0., 0.], [0., 0., 1.]);
    let told = over(red, 0.5, over(blue, 0.5, WALL));
    for list in [
        [sign("a", "#ff0000", 1.), sign("b", "#0000ff", 0.)],
        [sign("a", "#0000ff", 0.), sign("b", "#ff0000", 1.)],
        // Where both are, the later one is over the other.
        [sign("a", "#0000ff", 1.), sign("b", "#ff0000", 1.)],
    ] {
        near(along(json!(list), [0., 0.], 0., &plain), told, "two signs");
    }
}

#[test]
fn mist_hides_by_how_much_of_it_there_is_on_the_way() {
    let mist = |more: Value| {
        let mut mist = json!({"id":"mist","kind":"volume","size":[2,2,3],"density":0.4,"noise":0,"color":"#ffffff"});
        for (key, value) in more.as_object().unwrap() {
            mist[key] = value.clone();
        }
        json!([mist])
    };
    let hides = |long: f64| over([1.; 3], 1. - (-0.4 * long).exp(), WALL);
    near(
        along(mist(json!({})), [0., 0.], 0., &plain),
        hides(3.),
        "three metres of it",
    );
    // One in which the eye is, up to a surface that stands in it, and one that its node stretches: there is as much of it.
    let around = mist(json!({"position":[0,0,5.0]}));
    near(
        along(around, [0., 0.], 0., &plain),
        hides(1.4),
        "from inside",
    );
    let post = |scene: &mut Value| {
        let post =
            json!({"id":"post","material":"wall","position":[0,0,-0.5],"primitive":{"kind":"box"}});
        scene["nodes"].as_array_mut().unwrap().push(post);
    };
    near(
        along(mist(json!({})), [0., 0.], 0., &post),
        hides(1.5),
        "up to a post",
    );
    let large = |scene: &mut Value| {
        let post = json!({"id":"post","material":"dark","scale":[1,1,2],"position":[0,30,0],"primitive":{"kind":"box"}});
        scene["nodes"].as_array_mut().unwrap().push(post);
    };
    let on = mist(json!({"attach":"post","position":[0,-30,0]}));
    near(
        along(on, [0., 0.], 0., &large),
        hides(3.),
        "stretched with its node",
    );
    // A sign in the middle of it is seen through half of it, and what is behind that through the other half as well.
    let mut both = mist(json!({}));
    both.as_array_mut().unwrap().push(
        json!({"id":"sign","kind":"billboards","icon":"disc","color":"#00ff00","opacity":0.5}),
    );
    let half = |behind: Light| over([1.; 3], 1. - (-0.6f64).exp(), behind);
    let told = half(over([0., 1., 0.], 0.5, half(WALL)));
    near(along(both, [0., 0.], 0., &plain), told, "a sign in it");
    // Where light falls against the eye there is more of it, by a noise across the way that it falls: this much, a step of that
    // noise from the middle.
    let shafts = |falls: i32| {
        let mist = mist(json!({"shafts":0.5,"lightDirection":[0,0,falls]}));
        along(mist, [0., 0.4], 0., &plain)
    };
    near(
        shafts(1),
        hides(3. * (1. + 1.5 * STEP)),
        "light falls on the eye",
    );
    near(shafts(-1), hides(3.), "it falls away from it");
}
/// The noise of the effects at the place (0, 1).
const STEP: f64 = 0.347_492_754_459_381_1;

#[test]
fn still_water_mirrors_the_sky_and_shows_its_deep() {
    let sea = json!([{"id":"sea","kind":"water","size":[4,4],"segments":3,"waveHeight":0,"foam":0,"depth":2,"opacity":0.7,"color":"#ffffff","absorptionColor":"#808080","skyColor":"#00ff00","horizonColor":"#0000ff","position":[0,-1,0]}]);
    // Looked at from above, a third of the way from level.
    let (sine, cosine) = (0.5f64, 0.75f64.sqrt());
    let down = |scene: &mut Value| {
        scene["camera"]["position"] = json!([0, -1. + 4. * sine, 4. * cosine]);
        scene["camera"]["target"] = json!([0, -1, 0]);
    };
    let mirrored = 0.02 + 0.98 * (1. - sine).powi(5);
    let left = ((HALF - 1.) * 2. / sine * 0.35).exp();
    let body = HALF + (1. - HALF) * left;
    // The sky is half way up from the horizon, that way.
    let light = over([0., 0.5, 0.5], mirrored, [body; 3]);
    let hides = 0.7 * (1. - 0.6 * left);
    let told = over(light, hides + (1. - hides) * mirrored, WALL);
    near(along(sea.clone(), [0., 0.], 0., &down), told, "from above");
    // From under it there is none.
    let up = |scene: &mut Value| {
        scene["camera"]["position"] = json!([0, -1. - 4. * sine, 4. * cosine]);
        scene["camera"]["target"] = json!([0, -1, 0]);
    };
    near(along(sea, [0., 0.], 0., &up), WALL, "from below");
}

#[test]
fn a_rim_shows_where_its_shell_turns_away() {
    let ball = |scene: &mut Value| {
        let ball =
            json!({"id":"ball","material":"dark","primitive":{"kind":"sphere","radius":0.5}});
        scene["nodes"].as_array_mut().unwrap().push(ball);
    };
    let rim = |more: Value| {
        let mut rim = json!({"id":"rim","kind":"glow","attach":"ball","color":"#ff0080","intensity":1.5,"power":2,"scale":2});
        for (key, value) in more.as_object().unwrap() {
            rim[key] = value.clone();
        }
        json!([rim])
    };
    let adds = |x: f64, power: i32, behind: Light| -> Light {
        let shows = 1.5 * (1. - (1. - x * x).sqrt()).powi(power);
        std::array::from_fn(|k| behind[k] + [1., 0., HALF][k] * shows * shows.min(1.))
    };
    for x in [0.6, 0.8, 0.96] {
        near(
            along(rim(json!({})), [x, 0.], 0., &ball),
            adds(x, 2, WALL),
            "beside the ball",
        );
    }
    near(
        along(rim(json!({"power":4})), [0.8, 0.], 0., &ball),
        adds(0.8, 4, WALL),
        "a harder one",
    );
    near(
        along(rim(json!({})), [0.4, 0.], 0., &ball),
        adds(0.4, 2, [0.; 3]),
        "over the ball",
    );
    near(
        along(rim(json!({})), [1.1, 0.], 0., &ball),
        WALL,
        "past the shell",
    );
}

#[test]
fn a_ray_that_was_turned_goes_through_effects_as_well() {
    let sign = |at: [f64; 3]| json!([{"id":"sign","kind":"billboards","icon":"disc","position":at,"color":"#00ff00","opacity":0.5,"size":0.5}]);
    let green = [0., 1., 0.];
    // A mirror that sends the ray aside, where the sign is seen from its side and faces whoever looks.
    let mirror = |scene: &mut Value| {
        scene["environment"] = json!({"sky":{"mode":"color","zenith":"#ffffff"}});
        scene["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"metal","baseColor":[1,1,1],"metallic":1,"roughness":0}));
        let mirror = json!({"id":"mirror","material":"metal","rotation":[0,45,0],"primitive":{"kind":"quad","width":3,"height":3}});
        scene["nodes"].as_array_mut().unwrap().push(mirror);
    };
    near(
        along(sign([3., 0., 0.]), [0., 0.], 0., &mirror),
        over(green, 0.5, [1.; 3]),
        "in a mirror",
    );
    // A body that bends nothing and takes half of the light in a metre: a metre of it is before the sign, and two before the wall.
    let body = |scene: &mut Value| {
        scene["materials"].as_array_mut().unwrap().push(
            json!({"id":"clear","baseColor":[1,1,1],"transmission":1,"ior":1,"roughness":0,"thickness":1,"attenuationColor":[0.5,0.5,0.5],"attenuationDistance":1}),
        );
        let body = json!({"id":"body","material":"clear","primitive":{"kind":"box","width":3,"height":3,"depth":2}});
        scene["nodes"].as_array_mut().unwrap().push(body);
    };
    let told = std::array::from_fn(|k| 0.5 * green[k] * 0.5 + 0.5 * WALL[k] * 0.25);
    near(
        along(sign([0., 0., 0.]), [0., 0.], 0., &body),
        told,
        "in a clear body",
    );
    // What is seen through a veil.
    let veil = |scene: &mut Value| {
        scene["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"veil","baseColor":[0,0,0],"ior":1,"roughness":1,"opacity":0.25}));
        let veil = json!({"id":"veil","material":"veil","position":[0,0,1],"primitive":{"kind":"quad","width":3,"height":3}});
        scene["nodes"].as_array_mut().unwrap().push(veil);
    };
    let told = over([0.; 3], 0.25, over(green, 0.5, WALL));
    near(
        along(sign([0., 0., 0.]), [0., 0.], 0., &veil),
        told,
        "past a veil",
    );
}

#[test]
fn a_trail_is_as_wide_and_as_seen_as_it_is_young() {
    let trail = json!([{"id":"wake","kind":"trails","attach":"node","width":1,"duration":4,"segments":8,"color":"#ffffff","opacity":0.8,"blend":"normal"}]);
    let scene = |x: f64, eye: [f64; 2]| {
        json!({"version":"2","camera":{"kind":"orthographic","left":-0.01,"right":0.01,"bottom":-0.01,"top":0.01,"near":0.1,"far":50,"position":[eye[0], eye[1], 5],"target":[eye[0], eye[1], 0]},
            "environment":{"sky":{"mode":"color","zenith":"#000000"}},"lights":[{"kind":"ambient","intensity":0}],
            "nodes":[{"id":"node","visible":false,"position":[x, 0, 0],"primitive":{"kind":"box"}}],"effects":trail})
    };
    let seen = |eye: [f64; 2]| {
        let mut renderer = Renderer::default();
        for (k, x) in [0., 1., 2.].into_iter().enumerate() {
            renderer.set_time(k as f64).unwrap();
            renderer
                .render(&scene(x, eye).to_string(), 1, 1, 0., k == 0)
                .unwrap();
        }
        f64::from(renderer.guides().unwrap().color[0][0])
    };
    // Where it was a second ago, three quarters of it are left, and half way from there to where it is, seven eighths.
    for (x, left) in [(1., 0.75), (1.5, 0.875), (0.5, 0.625)] {
        assert!(
            (seen([x, 0.]) - 0.8 * left).abs() < 1e-6,
            "{} at {x}",
            seen([x, 0.])
        );
        assert!(
            seen([x, 0.49 * left]) > 0. && seen([x, 0.51 * left]) == 0.,
            "as wide at {x}"
        );
    }
    assert_eq!([seen([2.1, 0.]), seen([-0.1, 0.])], [0.; 2]);
}

#[test]
fn a_view_that_is_kept_shows_its_effects_as_one_that_is_drawn_anew() {
    let scene = |x: f64, effects: Value| {
        json!({"version":"2","camera":{"position":[0,1,6],"target":[0,0,0]},"nodes":[{"id":"ball","position":[x,0,0],"primitive":{"kind":"sphere"}}],"effects":effects}).to_string()
    };
    let sparks = json!([{"id":"sparks","kind":"particles","rate":20,"lifetime":1,"emitter":"sphere","sizeOverLife":[0.4,0.6],"alphaOverLife":[1,1]}]);
    let mark = json!([{"id":"mark","kind":"decals","size":[3,3],"position":[0,-1,0]}]);
    let mut kept = ColorRenderer::default();
    let mut draw = |source: &str, seconds: f64| {
        kept.set_time(seconds).unwrap();
        let picture = kept.render(source, 60, 40).unwrap().to_vec();
        let mut anew = ColorRenderer::default();
        anew.set_time(seconds).unwrap();
        assert!(
            picture == anew.render(source, 60, 40).unwrap(),
            "at {seconds}"
        );
        (picture, kept.traced_pixels())
    };
    let (first, whole) = draw(&scene(0., sparks.clone()), 1.);
    assert!(whole > 0);
    // Nothing has moved, and then only the sparks have.
    assert_eq!(draw(&scene(0., sparks.clone()), 1.), (first.clone(), 0));
    let (later, again) = draw(&scene(0., sparks.clone()), 1.3);
    assert!(later != first && again == whole);
    assert!(draw(&scene(1., sparks), 1.3).0 != later);
    // Water and mist stay where they are, and change.
    for effect in [
        json!([{"id":"sea","kind":"water","size":[4,4],"segments":8}]),
        json!([{"id":"mist","kind":"volume","noise":1}]),
    ] {
        let (first, _) = draw(&scene(0., effect.clone()), 2.);
        assert!(draw(&scene(0., effect), 4.).0 != first);
    }
    // A mark is the same at any moment.
    let (_, whole) = draw(&scene(0., mark.clone()), 2.);
    assert!(whole > 0);
    assert_eq!(draw(&scene(0., mark.clone()), 3.).1, 0);
    draw(&scene(1., mark), 3.);
    let (_, bare) = draw(&scene(1., json!([])), 3.);
    assert!(bare > 0);
}
