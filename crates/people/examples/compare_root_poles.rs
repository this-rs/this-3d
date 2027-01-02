//! Independent GLB topology oracle for the two synthetic root-legacy Portraits.
//! Retains oriented positive-area triangles with multiplicity, and demands
//! removal of precisely 144 collapsed triangles from person primitive 2.
//! Does not import the People exporter or change the native producer.
use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
type Point = [f32; 3];
type Key = [[u32; 3]; 3];
type Primitive = (BTreeMap<Key, usize>, usize);
type Geometry = BTreeMap<(&'static str, usize), Primitive>;
const NAMES: [&str; 3] = ["person", "eye_left", "eye_right"];

fn integer(v: &Value) -> Result<usize> {
    Ok(usize::try_from(
        v.as_u64().ok_or("expected unsigned integer")?,
    )?)
}
fn optional(v: Option<&Value>, fallback: usize) -> Result<usize> {
    match v {
        None => Ok(fallback),
        Some(v) => integer(v),
    }
}
fn slice(b: &[u8], at: usize, n: usize) -> Result<&[u8]> {
    b.get(at..at.checked_add(n).ok_or("offset overflow")?)
        .ok_or_else(|| "truncated GLB".into())
}
fn u32_at(b: &[u8], at: usize) -> Result<u32> {
    Ok(u32::from_le_bytes(slice(b, at, 4)?.try_into()?))
}
fn field_at(v: &Value, field: &str, at: usize) -> Result<Value> {
    v[field]
        .get(at)
        .cloned()
        .ok_or_else(|| format!("missing {field}[{at}]").into())
}
struct Reader<'a> {
    doc: Value,
    bin: &'a [u8],
}
impl<'a> Reader<'a> {
    fn new(b: &'a [u8]) -> Result<Self> {
        if slice(b, 0, 4)? != b"glTF"
            || u32_at(b, 4)? != 2
            || usize::try_from(u32_at(b, 8)?)? != b.len()
            || slice(b, 16, 4)? != b"JSON"
        {
            return Err("invalid GLB header".into());
        }
        let len = usize::try_from(u32_at(b, 12)?)?;
        let doc = serde_json::from_slice(slice(b, 20, len)?)?;
        let bin_head = 20usize.checked_add(len).ok_or("chunk length overflow")?;
        let bin_len = usize::try_from(u32_at(b, bin_head)?)?;
        if slice(
            b,
            bin_head.checked_add(4).ok_or("chunk offset overflow")?,
            4,
        )? != b"BIN\0"
        {
            return Err("missing GLB BIN chunk".into());
        }
        let bin = slice(
            b,
            bin_head.checked_add(8).ok_or("chunk offset overflow")?,
            bin_len,
        )?;
        Ok(Self { doc, bin })
    }
    fn values(&self, index: usize, kind: &str) -> Result<Vec<&[u8]>> {
        let a = field_at(&self.doc, "accessors", index)?;
        let view = field_at(&self.doc, "bufferViews", integer(&a["bufferView"])?)?;
        if a.get("sparse").is_some() || optional(view.get("buffer"), 0)? != 0 {
            return Err("unexpected external or sparse geometry".into());
        }
        let component = integer(&a["componentType"])?;
        let width = match (a["type"].as_str(), component, kind) {
            (Some("VEC3"), 5126, "POSITION") => 12,
            (Some("SCALAR"), 5121, "indices") => 1,
            (Some("SCALAR"), 5123, "indices") => 2,
            (Some("SCALAR"), 5125, "indices") => 4,
            _ => return Err("unsupported geometry accessor".into()),
        };
        let base = optional(view.get("byteOffset"), 0)?;
        let view_len = integer(&view["byteLength"])?;
        let within = optional(a.get("byteOffset"), 0)?;
        let stride = optional(view.get("byteStride"), width)?;
        if stride < width {
            return Err("invalid accessor stride".into());
        }
        let count = integer(&a["count"])?;
        let data = slice(self.bin, base, view_len)?;
        if count > 0 {
            let end = within
                .checked_add((count - 1).checked_mul(stride).ok_or("stride overflow")?)
                .and_then(|n| n.checked_add(width))
                .ok_or("accessor overflow")?;
            if end > data.len() {
                return Err("accessor outside view".into());
            }
        }
        (0..count)
            .map(|i| slice(data, within + i * stride, width))
            .collect()
    }
    fn points(&self, index: usize) -> Result<Vec<Point>> {
        self.values(index, "POSITION")?
            .into_iter()
            .map(|b| {
                let p = [
                    f32::from_bits(u32_at(b, 0)?),
                    f32::from_bits(u32_at(b, 4)?),
                    f32::from_bits(u32_at(b, 8)?),
                ];
                if p.iter().all(|v| v.is_finite()) {
                    Ok(p)
                } else {
                    Err("nonfinite geometry".into())
                }
            })
            .collect()
    }
    fn indices(&self, index: usize) -> Result<Vec<usize>> {
        self.values(index, "indices")?
            .into_iter()
            .map(|b| {
                Ok(match b.len() {
                    1 => usize::from(b[0]),
                    2 => usize::from(u16::from_le_bytes(b.try_into()?)),
                    4 => usize::try_from(u32_at(b, 0)?)?,
                    _ => return Err("invalid index width".into()),
                })
            })
            .collect()
    }
    fn inspect(&self) -> Result<Geometry> {
        let mut checked = Geometry::new();
        let nodes = self.doc["nodes"].as_array().ok_or("missing nodes")?;
        for name in NAMES {
            let node = nodes
                .iter()
                .find(|n| n["name"].as_str() == Some(name))
                .ok_or("missing named node")?;
            let mesh = field_at(&self.doc, "meshes", integer(&node["mesh"])?)?;
            for (k, primitive) in mesh["primitives"]
                .as_array()
                .ok_or("missing primitives")?
                .iter()
                .enumerate()
            {
                if optional(primitive.get("mode"), 4)? != 4 || primitive.get("indices").is_none() {
                    continue;
                }
                let idx = self.indices(integer(&primitive["indices"])?)?;
                if idx.is_empty() {
                    continue;
                }
                if idx.len() % 3 != 0 {
                    return Err("incomplete triangle".into());
                }
                let points = self.points(integer(&primitive["attributes"]["POSITION"])?)?;
                let mut visible = BTreeMap::new();
                let mut collapsed = 0;
                for t in idx.as_chunks::<3>().0 {
                    let p = *points.get(t[0]).ok_or("index outside POSITION")?;
                    let q = *points.get(t[1]).ok_or("index outside POSITION")?;
                    let r = *points.get(t[2]).ok_or("index outside POSITION")?;
                    if let Some(key) = oriented([p, q, r]) {
                        *visible.entry(key).or_insert(0) += 1;
                    } else {
                        collapsed += 1;
                    }
                }
                checked.insert((name, k), (visible, collapsed));
            }
        }
        Ok(checked)
    }
}
fn oriented([p, q, r]: [Point; 3]) -> Option<Key> {
    // Python struct.unpack float → binary64: the same subtraction and cross
    // product, exact zero comparison, no epsilon and no float32 arithmetic.
    let u = std::array::from_fn::<_, 3, _>(|i| f64::from(q[i]) - f64::from(p[i]));
    let v = std::array::from_fn::<_, 3, _>(|i| f64::from(r[i]) - f64::from(p[i]));
    if !(0..3).any(|j| u[(j + 1) % 3] * v[(j + 2) % 3] != u[(j + 2) % 3] * v[(j + 1) % 3]) {
        return None;
    }
    // Numeric equality of finite float32 values; normalise signed zero.
    // Any total order yields the same cyclic-equivalence classes. Do not
    // sort the corners or admit reverse winding.
    let [a, b, c] = [p, q, r].map(|p| p.map(|x| if x == 0. { 0 } else { x.to_bits() }));
    Some(
        [[a, b, c], [b, c, a], [c, a, b]]
            .into_iter()
            .min()
            .expect("three cycles"),
    )
}
fn inspect(path: &Path) -> Result<Geometry> {
    Reader::new(&fs::read(path)?)?.inspect()
}
fn compare(old: Geometry, new: Geometry) -> Result<Vec<((&'static str, usize), usize)>> {
    const EXPECTED: [(&str, usize); 5] = [
        ("eye_left", 0),
        ("eye_right", 0),
        ("person", 0),
        ("person", 1),
        ("person", 2),
    ];
    if !old.keys().copied().eq(EXPECTED) || !new.keys().copied().eq(EXPECTED) {
        return Err("unexpected set of indexed mesh primitives".into());
    }
    let mut report = Vec::new();
    for key in EXPECTED {
        let (before, old_collapsed) = &old[&key];
        let (after, new_collapsed) = &new[&key];
        if before.is_empty() || before != after {
            return Err(format!("positive-area geometry changed for {key:?}").into());
        }
        let removed = if key == ("person", 2) { 144 } else { 0 };
        if (*old_collapsed, *new_collapsed) != (removed, 0) {
            return Err(format!("unexpected collapsed triangles for {key:?}").into());
        }
        report.push((key, after.values().sum()));
    }
    Ok(report)
}
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args_os().collect();
    if args.len() != 3 {
        return Err("usage: compare_root_poles ORIGINAL CANDIDATE".into());
    }
    for hair in ["long", "no-long"] {
        let name = format!("{hair}-portrait.glb");
        let old = inspect(&Path::new(&args[1]).join(&name))?;
        let new = inspect(&Path::new(&args[2]).join(&name))?;
        for ((mesh, index), count) in compare(old, new)? {
            println!("{name} ('{mesh}', {index}) {count} oriented triangles retained");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn specimen() -> (Geometry, Geometry) {
        let key = oriented([[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]]).unwrap();
        let mut old = Geometry::new();
        let mut new = Geometry::new();
        for k in [
            ("eye_left", 0),
            ("eye_right", 0),
            ("person", 0),
            ("person", 1),
            ("person", 2),
        ] {
            let n = if k == ("person", 2) { 144 } else { 0 };
            let points = BTreeMap::from([(key, 2)]);
            old.insert(k, (points.clone(), n));
            new.insert(k, (points, 0));
        }
        (old, new)
    }
    #[test]
    fn winding_cycles_and_exact_collapse() {
        let a = [0., 0., 0.];
        let b = [1., 0., 0.];
        let c = [0., 1., 0.];
        assert_eq!(oriented([a, b, c]), oriented([b, c, a]));
        assert_ne!(oriented([a, b, c]), oriented([a, c, b]));
        assert_eq!(oriented([a, b, c]), oriented([[-0., 0., 0.], b, c]));
        assert!(oriented([a, b, b]).is_none());
        assert!(oriented([a, [f32::MIN_POSITIVE, 0., 0.], [0., f32::MIN_POSITIVE, 0.]]).is_some());
    }
    #[test]
    fn same_five_primitives_and_exact_multiplicity() {
        let (a, b) = specimen();
        assert_eq!(compare(a.clone(), b.clone()).unwrap().len(), 5);
        let mut bad = b.clone();
        bad.get_mut(&("person", 0))
            .unwrap()
            .0
            .values_mut()
            .for_each(|n| *n += 1);
        assert!(compare(a.clone(), bad).is_err());
        let mut bad = b.clone();
        bad.remove(&("eye_right", 0));
        assert!(compare(a.clone(), bad).is_err());
        let mut bad = b.clone();
        bad.get_mut(&("person", 2)).unwrap().1 = 1;
        assert!(compare(a.clone(), bad).is_err());
        let mut bad = a;
        bad.get_mut(&("person", 2)).unwrap().1 = 143;
        assert!(compare(bad, b).is_err());
    }
    #[test]
    fn invalid_headers_and_reads_refuse() {
        assert!(Reader::new(&[]).is_err());
        assert!(Reader::new(b"not a glb").is_err());
        assert!(slice(&[0], usize::MAX, 1).is_err());
        assert_eq!(optional(None, 4).unwrap(), 4);
        assert!(optional(Some(&Value::Null), 4).is_err());
    }
}
