//! Node hierarchy, inline mesh admission and declarative instances for the
//! tracer. Limits and field lists come from `scene-table.json`.
//!
//! World transform = parent world x local, computed with affine matrices and
//! decomposed back to scale/rotation/translation (the tracer stores analytic
//! solids as centre + rotation + half extents). A non-uniformly scaled parent
//! with a rotated child shears in the browser; the decomposition keeps the
//! column lengths and orthonormalised axes, so that shear is approximated.
use super::material::{fields, limit, table};
use super::mesh::{Geometry, MeshCache, Source};
use super::{Result, array, check, flag, identifier, number, object, xyz};
use glam::{DAffine3, DQuat, DVec3 as V, EulerRot};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Trs {
    pub scale: V,
    pub rotation: DQuat,
    pub translation: V,
}
impl Trs {
    pub const IDENTITY: Self = Self {
        scale: V::ONE,
        rotation: DQuat::IDENTITY,
        translation: V::ZERO,
    };
    fn matrix(self) -> DAffine3 {
        DAffine3::from_scale_rotation_translation(self.scale, self.rotation, self.translation)
    }
    /// `self` is the parent. A root keeps the authored values bit for bit.
    pub fn then(self, child: Self) -> Self {
        if self == Self::IDENTITY {
            return child;
        }
        let (scale, rotation, translation) =
            (self.matrix() * child.matrix()).to_scale_rotation_translation();
        Self {
            scale,
            rotation: rotation.normalize(),
            translation,
        }
    }
}

/// Authored position, rotation (Euler XYZ degrees or quaternion) and scale.
fn local(v: &Value) -> Result<Trs> {
    let rotation = if let Some(q) = v.get("quaternion") {
        check(
            q.as_array().is_some_and(|v| v.len() == 4) && v.get("rotation").is_none(),
            "invalid quaternion or duplicate rotation",
        )?;
        let component = |i: usize| number(&q[i], -1., 1.);
        let r = DQuat::from_xyzw(component(0)?, component(1)?, component(2)?, component(3)?);
        check((r.length() - 1.).abs() <= 1e-4, "expected unit quaternion")?;
        r.normalize()
    } else if let Some(angles) = v.get("rotation") {
        let r = xyz(angles, -360., 360.)? * std::f64::consts::PI / 180.;
        DQuat::from_euler(EulerRot::XYZ, r.x, r.y, r.z)
    } else {
        DQuat::IDENTITY
    };
    let scale = match v.get("scale") {
        None => V::ONE,
        Some(s) if s.is_array() => xyz(s, 0.0001, 100.)?,
        Some(s) => V::splat(number(s, 0.0001, 100.)?),
    };
    let translation = v
        .get("position")
        .map_or(Ok(V::ZERO), |x| xyz(x, -1000., 1000.))?;
    Ok(Trs {
        scale,
        rotation,
        translation,
    })
}

pub(super) struct Placed {
    pub world: Trs,
    /// False when the node or any ancestor is hidden.
    pub visible: bool,
    ancestors: usize,
}

/// Resolve `parent` links (depth and cycle checked) in document order.
pub(super) fn place(nodes: &[Value]) -> Result<Vec<Placed>> {
    let mut index = BTreeMap::new();
    for (i, n) in nodes.iter().enumerate() {
        check(index.insert(identifier(n)?, i).is_none(), "duplicate node")?;
    }
    let mut locals = Vec::with_capacity(nodes.len());
    let mut parents = Vec::with_capacity(nodes.len());
    for n in nodes {
        locals.push(local(n)?);
        flag(n, "visible", true)?;
        parents.push(match n.get("parent") {
            None => None,
            Some(p) => Some(
                *p.as_str()
                    .and_then(|p| index.get(p))
                    .ok_or("unknown parent")?,
            ),
        });
    }
    let depth = limit("parentDepth");
    let mut placed: Vec<Option<Placed>> = (0..nodes.len()).map(|_| None).collect();
    for start in 0..nodes.len() {
        // Walk up to the first resolved ancestor, then fold back down.
        let mut chain = vec![start];
        let mut seen = BTreeSet::from([start]);
        while placed[*chain.last().unwrap()].is_none() {
            let Some(p) = parents[*chain.last().unwrap()] else {
                break;
            };
            check(seen.insert(p), "parent cycle")?;
            chain.push(p);
        }
        while let Some(i) = chain.pop() {
            if placed[i].is_some() {
                continue;
            }
            let hidden = !flag(&nodes[i], "visible", true)?;
            let (world, visible, ancestors) = match parents[i].and_then(|p| placed[p].as_ref()) {
                Some(p) => (
                    p.world.then(locals[i]),
                    p.visible && !hidden,
                    p.ancestors + 1,
                ),
                None => (locals[i], !hidden, 0),
            };
            check(ancestors <= depth, "excessive parent depth")?;
            placed[i] = Some(Placed {
                world,
                visible,
                ancestors,
            });
        }
    }
    Ok(placed.into_iter().map(|p| p.expect("placed")).collect())
}

/// Per-instance transforms of a node, relative to the node. One identity entry
/// when the node does not declare `instances`.
pub(super) fn instances(node: &Value, total: &mut usize) -> Result<Vec<Trs>> {
    if node.get("instances").is_none() {
        return Ok(vec![Trs::IDENTITY]);
    }
    let rows = array(node, "instances", limit("instances"))?;
    *total += rows.len();
    check(
        *total <= limit("instancesTotal"),
        "scene instance budget exceeded",
    )?;
    rows.iter()
        .map(|row| {
            object(row, fields("instance"))?;
            local(row)
        })
        .collect()
}

fn numbers(
    v: Option<&Value>,
    name: &str,
    len: Option<usize>,
    max: usize,
    lo: f64,
    hi: f64,
) -> Result<Vec<f64>> {
    let a = v
        .and_then(Value::as_array)
        .ok_or_else(|| format!("{name}: expected an array"))?;
    check(
        a.len() <= max && len.is_none_or(|n| n == a.len()),
        &format!("{name}: invalid length"),
    )?;
    a.iter()
        .map(|x| number(x, lo, hi).map_err(|e| format!("{name}: {e}")))
        .collect()
}

/// Validate an inline mesh like the web schema and return its triangles,
/// built once per distinct set of arrays.
pub(super) fn mesh(m: &Value, total: &mut usize, cache: &mut MeshCache) -> Result<Geometry> {
    object(m, fields("mesh"))?;
    let positions = numbers(
        m.get("positions"),
        "mesh.positions",
        None,
        limit("meshPositions"),
        -1000.,
        1000.,
    )?;
    let count = positions.len() / 3;
    check(
        count >= 3 && positions.len() % 3 == 0,
        "mesh.positions: expected xyz tuples",
    )?;
    let indices = numbers(
        m.get("indices"),
        "mesh.indices",
        None,
        limit("meshIndices"),
        0.,
        (count - 1) as f64,
    )?;
    check(
        indices.len() >= 3 && indices.len() % 3 == 0 && indices.iter().all(|i| i.fract() == 0.),
        "mesh.indices: expected triangles within bounds",
    )?;
    *total += positions.len() + indices.len();
    check(*total <= limit("meshTotal"), "mesh budget exceeded")?;
    let (mut normals, mut uvs, mut colors) = (None, None, None);
    for (key, len, lo, hi) in [
        ("normals", positions.len(), -1., 1.),
        ("uvs", count * 2, -64., 64.),
        ("colors", positions.len(), 0., 1.),
    ] {
        if m.get(key).is_some() {
            let values = numbers(m.get(key), key, Some(len), len, lo, hi)?;
            *match key {
                "normals" => &mut normals,
                "uvs" => &mut uvs,
                _ => &mut colors,
            } = Some(values);
        }
    }
    if let Some(w) = m.get("winding") {
        check(
            table()["enums"]["mesh.winding"]
                .as_array()
                .unwrap()
                .contains(w),
            "invalid winding",
        )?;
    }
    // Counter-clockwise front faces unless the mesh says otherwise.
    cache.get(Source {
        positions,
        indices: indices.iter().map(|&i| i as u32).collect(),
        normals,
        uvs,
        colors,
        clockwise: m.get("winding").is_some_and(|w| w == "cw"),
    })
}

#[cfg(test)]
mod tests {
    use crate::scene::{MAX_OBJECTS, Scene, Shape};
    use glam::DVec3 as V;
    use serde_json::{Value, json};

    fn parse(nodes: Value, more: Value) -> Scene {
        let mut doc = json!({"version":"2","nodes":nodes});
        doc.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        Scene::parse(&doc.to_string()).unwrap()
    }
    fn find<'a>(s: &'a Scene, name: &str) -> &'a crate::scene::Object {
        s.objects.iter().find(|o| o.name == name).unwrap()
    }
    fn near(a: V, b: V) {
        assert!((a - b).length() < 1e-9, "{a} vs {b}");
    }

    #[test]
    fn limits_in_code_follow_the_shared_table() {
        let nodes = super::limit("nodes") + super::limit("instancesTotal");
        assert_eq!(MAX_OBJECTS, nodes);
    }

    #[test]
    fn child_world_transform_is_parent_times_local() {
        let s = parse(
            json!([
                {"id":"p","primitive":{"kind":"box"},"position":[1,0,0],"rotation":[0,90,0],"scale":2},
                {"id":"c","parent":"p","primitive":{"kind":"box"},"position":[0,0,2],"scale":3}
            ]),
            json!({}),
        );
        // Ry(90) maps +Z to +X; parent scale 2 doubles the offset.
        near(find(&s, "c").position, V::new(5., 0., 0.));
        near(find(&s, "c").half, V::splat(0.5 * 6.));
        near(find(&s, "p").half, V::splat(1.));
    }

    #[test]
    fn grandchildren_and_declaration_order_resolve() {
        let s = parse(
            json!([
                {"id":"c","parent":"b","primitive":{"kind":"sphere"},"position":[0,1,0]},
                {"id":"b","parent":"a","primitive":{"kind":"sphere"},"position":[0,1,0]},
                {"id":"a","primitive":{"kind":"sphere"},"position":[0,1,0]}
            ]),
            json!({}),
        );
        near(find(&s, "c").position, V::new(0., 3., 0.));
    }

    #[test]
    fn a_hidden_ancestor_hides_the_subtree() {
        let s = parse(
            json!([
                {"id":"a","primitive":{"kind":"box"},"visible":false},
                {"id":"b","parent":"a","primitive":{"kind":"box"}},
                {"id":"c","primitive":{"kind":"box"}}
            ]),
            json!({}),
        );
        assert_eq!(s.objects.len(), 1);
        assert_eq!(s.objects[0].name, "c");
    }

    #[test]
    fn instances_expand_in_node_space_under_a_parent() {
        let s = parse(
            json!([
                {"id":"p","primitive":{"kind":"box"},"position":[0,5,0],"rotation":[0,90,0]},
                {"id":"i","parent":"p","primitive":{"kind":"box"},"instances":[
                    {"position":[0,0,1]},{"position":[0,0,2],"scale":2},{}]}
            ]),
            json!({}),
        );
        let at: Vec<_> = s.objects.iter().filter(|o| o.name == "i").collect();
        assert_eq!(at.len(), 3);
        near(at[0].position, V::new(1., 5., 0.));
        near(at[1].position, V::new(2., 5., 0.));
        near(at[1].half, V::splat(1.));
        near(at[2].position, V::new(0., 5., 0.));
    }

    #[test]
    fn a_full_instance_budget_is_traceable() {
        let rows: Vec<_> = (0..1024)
            .map(|i| json!({"position":[i as f64 * 0.1, 0, 0]}))
            .collect();
        let nodes: Vec<_> = (0..4)
            .map(|i| {
                json!({"id":format!("n{i}"),"primitive":{"kind":"sphere","radius":0.04},
                "position":[0, i, 0],"instances":rows})
            })
            .collect();
        let s = parse(json!(nodes), json!({}));
        assert_eq!(s.objects.len(), 4096);
        crate::primary_surfaces(&json!({"version":"2","nodes":nodes}).to_string(), 32, 24).unwrap();
    }

    #[test]
    fn capsule_and_arrow_keep_their_extents_and_a_mesh_keeps_its_triangles() {
        let s = parse(
            json!([
                {"id":"c","primitive":{"kind":"capsule","radius":0.3,"halfHeight":0.9}},
                {"id":"a","primitive":{"kind":"arrow","length":2,"radius":0.1}},
                {"id":"m","mesh":{"positions":[0,0,0,2,0,0,0,4,0,0,0,6],"indices":[0,1,2,0,2,3]},"scale":2}
            ]),
            json!({}),
        );
        let (c, a, m) = (find(&s, "c"), find(&s, "a"), find(&s, "m"));
        // One cap is a quarter of the half height, 0.3 of 1.2 m.
        assert!(matches!(c.shape, Shape::Capsule(cap) if (cap - 0.25).abs() < 1e-12));
        near(c.half, V::new(0.3, 1.2, 0.3));
        assert_eq!(a.shape, Shape::Arrow);
        near(a.half, V::new(0.26, 1., 0.26));
        // The object frame is the bounding box of the mesh; the two triangles
        // are traced inside it.
        assert_eq!(m.shape, Shape::Mesh);
        near(m.position, V::new(2., 4., 6.));
        near(m.half, V::new(2., 4., 6.));
        assert_eq!(m.mesh.as_ref().unwrap().triangles(), 2);
    }

    #[test]
    fn a_mesh_is_built_once_for_its_instances_its_twins_and_later_frames() {
        let m = json!({"positions":[0,0,0,2,0,0,0,4,0],"indices":[0,1,2]});
        let other = json!({"positions":[0,0,0,2,0,0,0,5,0],"indices":[0,1,2]});
        let doc = |x: f64| {
            json!({"version":"2","nodes":[
                {"id":"a","mesh":m,"instances":[{},{"position":[x,0,0]}]},
                {"id":"b","mesh":m,"position":[0,9,0]},
                {"id":"c","mesh":other}]})
            .to_string()
        };
        let geometry = |s: &Scene, i: usize| s.objects[i].mesh.clone().unwrap();
        let mut cache = crate::scene::MeshCache::default();
        let first = Scene::parse_with(&doc(1.), &mut cache).unwrap();
        assert_eq!(cache.builds, 2);
        for i in 1..3 {
            assert!(geometry(&first, 0).shares(&geometry(&first, i)));
        }
        assert!(!geometry(&first, 0).shares(&geometry(&first, 3)));
        // A refused frame keeps the hierarchies; the next one reuses them.
        assert!(Scene::parse_with("{}", &mut cache).is_err());
        let second = Scene::parse_with(&doc(2.), &mut cache).unwrap();
        assert_eq!(cache.builds, 2);
        assert!(geometry(&first, 0).shares(&geometry(&second, 0)));
        assert!(geometry(&first, 3).shares(&geometry(&second, 3)));
        near(second.objects[1].position, V::new(3., 2., 0.));
    }

    #[test]
    fn a_rotated_instance_turns_the_mesh_about_the_node_origin() {
        // The bounds are centred on (1, 2, 0); a half turn about Z maps that
        // centre to (-1, -2, 0) before the instance offset.
        let s = parse(
            json!([{"id":"m","mesh":{"positions":[0,0,0,2,0,0,0,4,0],"indices":[0,1,2]},
                "position":[10,0,0],"instances":[{"position":[0,0,5],"rotation":[0,0,180]}]}]),
            json!({}),
        );
        near(s.objects[0].position, V::new(9., -2., 5.));
    }

    #[test]
    fn a_path_without_images_takes_a_texture_for_its_mean() {
        let s = parse(
            json!([{"id":"a","primitive":{"kind":"box"},"material":"m"}]),
            json!({"textures":[
                {"id":"red","kind":"procedural","procedural":{"type":"solid","color":"#ff0000"}},
                {"id":"grain","kind":"procedural","procedural":{"type":"noise","colorA":"#000","colorB":"#fff"}}],
              "materials":[{"id":"m","baseColorTexture":"red","roughnessTexture":"grain","roughness":1,
                "opacity":0.5,"clearcoat":1,"normalTexture":"grain","mapping":"triplanar"}]}),
        );
        let surface = s.objects[0].surface;
        assert!(surface.triplanar && surface.textured);
        near(surface.color, V::ONE);
        let flat = s.skins[usize::from(surface.skin.unwrap())].flat(&surface);
        near(flat.color, V::new(1., 0., 0.));
        assert!((flat.roughness - 0.5).abs() < 1e-9);
    }
}
