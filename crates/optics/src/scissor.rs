//! Dirty rectangle for a retained, bottom-up GL framebuffer.
use crate::color::{EMPTY, damage};
use crate::scene::{Camera, Object, Scene, Shape};
use glam::DVec3 as V;

const FULL: [f64; 4] = [
    f64::NEG_INFINITY,
    f64::NEG_INFINITY,
    f64::INFINITY,
    f64::INFINITY,
];

fn union(a: &mut [f64; 4], b: [f64; 4]) {
    a[0] = a[0].min(b[0]);
    a[1] = a[1].min(b[1]);
    a[2] = a[2].max(b[2]);
    a[3] = a[3].max(b[3]);
}

// A ground plane can extend behind the eye. Clip the edges of its padded
// enclosing box to a depth strictly in front of the near plane. Perspective
// extrema in the retained half-space occur at the resulting vertices.
fn plane_bounds(o: &Object, c: &Camera, pad: f64) -> [f64; 4] {
    let h = V::new(o.half.x, 0., o.half.z) + V::splat(pad);
    let points: [V; 8] = std::array::from_fn(|i| {
        let corner = V::new(
            if i & 1 == 0 { -h.x } else { h.x },
            if i & 2 == 0 { -h.y } else { h.y },
            if i & 4 == 0 { -h.z } else { h.z },
        );
        let p = o.position + o.rotate(corner) - c.eye;
        V::new(p.dot(c.right), p.dot(c.up), p.dot(c.forward))
    });
    let front = c.near * 0.5;
    let mut bounds = EMPTY;
    let mut project = |p: V| {
        let div = p.z * c.tan;
        let (u, v) = (p.x / div, p.y / div);
        union(&mut bounds, [u, v, u, v]);
    };
    for (i, &p) in points.iter().enumerate() {
        if p.z < front {
            continue;
        }
        project(p);
        for axis in [1, 2, 4] {
            let q = points[i ^ axis];
            if q.z < front {
                project(p.lerp(q, (p.z - front) / (p.z - q.z)).with_z(front));
            }
        }
    }
    bounds
}

fn gpu_bounds(o: &Object, c: &Camera) -> [f64; 4] {
    // The shader packs transforms in f32. Allow for translated worlds,
    // nonuniform scale and camera-space subtraction before rounding to pixels.
    let scale =
        1. + o.position.abs().max_element() + c.eye.abs().max_element() + o.half.max_element();
    let pad = 64. * f64::from(f32::EPSILON) * scale;
    if let Some([_, half]) = c.ortho {
        // Parallel projection: no depth quotient, and a plane is its box.
        let [l, b, r, t] = o.projected_bounds(c);
        let e = pad / half;
        return [l - e, b - e, r + e, t + e];
    }
    if o.shape == Shape::Plane {
        return plane_bounds(o, c, pad);
    }
    let depth = (o.position - c.eye).dot(c.forward) - o.half.length();
    if depth <= pad {
        return FULL;
    }
    let [l, b, r, t] = o.projected_bounds(c);
    // Expand the numerator and denominator of the perspective quotient.
    let e = pad * (c.tan.recip() + l.abs().max(r.abs()).max(b.abs()).max(t.abs())) / (depth - pad);
    [l - e, b - e, r + e, t + e]
}

fn pixels(bounds: [f64; 4], fit: f64, width: u32, height: u32) -> [i32; 4] {
    // `fit` turns authored half heights into viewport ones (1 in perspective).
    let [l, b, r, t] = bounds.map(|s| s / fit);
    let (w, h) = (f64::from(width), f64::from(height));
    // Include all quarter-pixel sub-samples and round outwards. Do not flip
    // Y here: gl_FragCoord, camera up and glScissor all increase upwards.
    let lower = |s: f64, limit: f64| ((limit + s * h) * 0.5 - 2.).floor().clamp(0., limit) as i32;
    let upper = |s: f64, limit: f64| ((limit + s * h) * 0.5 + 2.).ceil().clamp(0., limit) as i32;
    let (x, y) = (lower(l, w), lower(b, h));
    let (right, top) = (upper(r, w), upper(t, h));
    if right <= x || top <= y {
        [0; 4]
    } else {
        [x, y, right - x, top - y]
    }
}

fn enclosing([x, y, w, h]: [i32; 4], [u, v, a, b]: [i32; 4]) -> [i32; 4] {
    let (l, bottom) = (x.min(u), y.min(v));
    let right = (x + w).max(u + a);
    let top = (y + h).max(v + b);
    [l, bottom, right - l, top - bottom]
}

// Between consecutive horizontal edges, the same rectangles are active.
// Fill one span per band. This can bridge gaps along X but never shades
// the same pixel twice. Bound draw calls by joining cheap neighbours.
fn bands(rects: &[[i32; 4]]) -> Vec<[i32; 4]> {
    let mut edges = Vec::with_capacity(2 * rects.len());
    for &[_, y, _, h] in rects {
        edges.extend([y, y + h]);
    }
    edges.sort_unstable();
    edges.dedup();
    let mut out = Vec::new();
    for pair in edges.windows(2) {
        let (y, top) = (pair[0], pair[1]);
        let span = rects
            .iter()
            .copied()
            .filter(|&[_, b, _, h]| b < top && b + h > y)
            .reduce(enclosing);
        if let Some([x, _, w, _]) = span {
            out.push([x, y, w, top - y]);
        }
    }
    let area = |r: [i32; 4]| r[2] * r[3];
    while out.len() > 1 {
        let (i, extra) = out
            .windows(2)
            .enumerate()
            .map(|(i, pair)| {
                let (a, b) = (pair[0], pair[1]);
                (i, area(enclosing(a, b)) - area(a) - area(b))
            })
            .min_by_key(|&(_, extra)| extra)
            .unwrap();
        if out.len() <= 4 && extra != 0 {
            break;
        }
        out[i] = enclosing(out[i], out[i + 1]);
        out.remove(i + 1);
    }
    out
}

/// Bottom-up [x, y, width, height] in framebuffer pixels. The caller handles
/// canvas size, sampling and context changes. Include all potential secondary
/// ray origins even when the changed object itself remains offscreen.
pub(crate) fn regions(old: &Scene, scene: &Scene, width: u32, height: u32) -> Vec<[i32; 4]> {
    match damage(old, scene) {
        Some(EMPTY) => return Vec::new(),
        None => return vec![[0, 0, width as i32, height as i32]],
        Some(_) => {}
    }
    let fit = scene.camera.fit(width, height);
    let mut rects = Vec::new();
    let mut add = |o: &Object| {
        let rect = pixels(gpu_bounds(o, &scene.camera), fit, width, height);
        if rect != [0; 4] {
            rects.push(rect);
        }
    };
    for (before, after) in old.objects.iter().zip(&scene.objects) {
        if before != after {
            add(before);
            add(after);
        } else if after.surface.metal > 0. || after.surface.transmit > 0. {
            add(after);
        }
    }
    bands(&rects)
}

#[cfg(test)]
fn scissor(old: &Scene, scene: &Scene, width: u32, height: u32) -> [i32; 4] {
    regions(old, scene, width, height)
        .into_iter()
        .reduce(enclosing)
        .unwrap_or([0; 4])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn rect(old: &Value, new: &Value, w: u32, h: u32) -> [i32; 4] {
        let parse = |s: &Value| Scene::parse(&s.to_string()).unwrap();
        scissor(&parse(old), &parse(new), w, h)
    }

    fn demo() -> Value {
        serde_json::from_str(include_str!("../../../web/examples/optics/scene.json")).unwrap()
    }

    fn covers(rects: &[[i32; 4]], x: i32, y: i32) -> bool {
        rects
            .iter()
            .any(|&[u, v, a, d]| x >= u && x < u + a && y >= v && y < v + d)
    }

    #[test]
    fn lens_motion_keeps_wide_ground_separate() {
        let a = demo();
        let mut b = a.clone();
        b["nodes"][0]["position"][0] = json!(0.80);
        let old = Scene::parse(&a.to_string()).unwrap();
        let new = Scene::parse(&b.to_string()).unwrap();
        let redraw = regions(&old, &new, 600, 400);
        assert_eq!(redraw, [[0, 0, 600, 205], [167, 205, 371, 119]]);
        assert_eq!(redraw, regions(&new, &old, 600, 400));
    }

    #[test]
    fn complex_bands_remain_disjoint_bounded_and_cover_every_input_pixel() {
        let input: Vec<_> = (0..18)
            .map(|i| [(i * 3) % 23, i * 4, 5 + i % 4, 1 + i % 6])
            .collect();
        let redraw = bands(&input);
        assert!(redraw.len() <= 4);
        assert!(redraw.windows(2).all(|p| p[0][1] + p[0][3] <= p[1][1]));
        for [l, b, w, h] in input {
            for y in b..b + h {
                for x in l..l + w {
                    assert!(covers(&redraw, x, y));
                }
            }
        }
    }

    #[test]
    fn unchanged_frame_and_global_invalidation() {
        let a = demo();
        assert_eq!(rect(&a, &a, 600, 400), [0; 4]);
        for (path, value) in [
            ("/camera/fov", json!(31)),
            ("/lights/0/intensity", json!(1.7)),
            ("/nodes/17/position/0", json!(1)),
        ] {
            let mut b = a.clone();
            *b.pointer_mut(path).unwrap() = value;
            assert_eq!(rect(&a, &b, 600, 400), [0, 0, 600, 400]);
        }
    }

    #[test]
    fn moving_lens_clips_ground_and_covers_all_changed_samples() {
        let a = demo();
        let mut b = a.clone();
        b["materials"][0]["ior"] = json!(2.11);
        b["nodes"][0]["position"][0] = json!(0.09);
        let [x, y, w, h] = rect(&a, &b, 600, 400);
        assert_eq!([x, y, w], [0, 0, 600]);
        assert!((300..360).contains(&h), "{h}");
        let old = Scene::parse(&a.to_string()).unwrap();
        let new = Scene::parse(&b.to_string()).unwrap();
        let redraw = regions(&old, &new, 93, 61);
        let render =
            |s: &Value| crate::render_json_with_samples(&s.to_string(), 93, 61, 4).unwrap();
        let prior = render(&a);
        let current = render(&b);
        assert_ne!(prior, current);
        for i in 0..93 * 61 {
            let x = (i % 93) as i32;
            let y = 60 - (i / 93) as i32;
            if !covers(&redraw, x, y) {
                assert_eq!(&prior[i * 4..i * 4 + 4], &current[i * 4..i * 4 + 4]);
            }
        }
    }

    #[test]
    fn gl_origin_and_indirect_footprints() {
        let mut a = json!({
            "version":"2",
            "camera":{"position":[0,0,5],"fov":90},
            "materials":[{"id":"mirror","metallic":1}],
            "nodes":[{"id":"source","position":[0,2,0],"primitive":{"kind":"sphere"}}]
        });
        let mut b = a.clone();
        b["nodes"][0]["position"][0] = json!(1);
        let [x, y, w, h] = rect(&a, &b, 160, 100);
        assert!(x < 80 && x + w > 90 && y > 50 && y < 70 && y + h > 70);
        a["nodes"].as_array_mut().unwrap().push(json!({
            "id":"mirror","position":[-1,-2,0],"primitive":{"kind":"box"},"material":"mirror"
        }));
        a["nodes"][0]["position"][0] = json!(20);
        b = a.clone();
        b["nodes"][0]["position"][0] = json!(30);
        let [x, y, w, h] = rect(&a, &b, 160, 100);
        assert!(x < 70 && x + w > 70 && y < 30 && y + h > 30);
    }
}
