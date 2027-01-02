//! Clothes apart from who wears them. A file of someone, as `Form::Lead` or `Form::Scene` writes it, is made of what is theirs — a head, eyes, the faces they make — and of what goes
//! with what they wear: the clothes, the skin that shows out of them, the hair that lies on them, on the same joints. `clothes` takes the second part alone; `dress` puts it on
//! someone, in place of theirs: one file again, that any reader draws.

use serde_json::{Map, Value, json};
use std::collections::HashMap;

/// A binary glTF: what it says, and its numbers.
struct Doc {
    text: Value,
    bin: Vec<u8>,
}

impl Doc {
    fn read(file: &[u8]) -> Result<Self, String> {
        let at = |i: usize| -> Option<usize> {
            let b = file.get(i..i + 4)?;
            Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
        };
        if file.get(..4) != Some(b"glTF") {
            return Err("this is not a binary glTF file".into());
        }
        let long = at(12).ok_or("a file that is cut")?;
        let text = serde_json::from_slice(file.get(20..20 + long).ok_or("a file that is cut")?)
            .map_err(|e| e.to_string())?;
        let bin = file.get(28 + long..).unwrap_or_default().to_vec();
        Ok(Self { text, bin })
    }
    fn list(&self, of: &str) -> &[Value] {
        self.text[of].as_array().map_or(&[], Vec::as_slice)
    }
    fn node(&self, name: &str) -> Option<usize> {
        self.list("nodes").iter().position(|n| n["name"] == name)
    }
}

/// A file that is being put together: its lists, and its numbers.
#[derive(Default)]
struct Out {
    lists: HashMap<&'static str, Vec<Value>>,
    bin: Vec<u8>,
}

impl Out {
    fn push(&mut self, of: &'static str, v: Value) -> usize {
        let l = self.lists.entry(of).or_default();
        l.push(v);
        l.len() - 1
    }
    fn write(mut self, mut text: Map<String, Value>) -> Result<Vec<u8>, String> {
        while !self.bin.len().is_multiple_of(4) {
            self.bin.push(0);
        }
        text.insert("buffers".into(), json!([{"byteLength": self.bin.len()}]));
        for (k, v) in self.lists {
            text.insert(k.into(), Value::Array(v));
        }
        let mut text = serde_json::to_vec(&Value::Object(text)).map_err(|e| e.to_string())?;
        while !text.len().is_multiple_of(4) {
            text.push(b' ');
        }
        let mut s = Vec::with_capacity(28 + text.len() + self.bin.len());
        for x in [
            0x4654_6C67u32,
            2,
            (28 + text.len() + self.bin.len()) as u32,
            text.len() as u32,
            0x4E4F_534A,
        ] {
            s.extend(x.to_le_bytes());
        }
        s.extend(&text);
        for x in [self.bin.len() as u32, 0x004E_4942] {
            s.extend(x.to_le_bytes());
        }
        s.extend(&self.bin);
        Ok(s)
    }
}

/// What is taken of a file, once each: where each thing of it went.
struct From<'a> {
    doc: &'a Doc,
    went: HashMap<(&'static str, usize), usize>,
}

impl<'a> From<'a> {
    fn new(doc: &'a Doc) -> Self {
        Self {
            doc,
            went: HashMap::new(),
        }
    }
    fn take(&mut self, out: &mut Out, of: &'static str, k: &Value) -> Result<Value, String> {
        let k = k.as_u64().ok_or("a file that points to nothing")? as usize;
        if let Some(to) = self.went.get(&(of, k)) {
            return Ok(json!(to));
        }
        let mut v = self
            .doc
            .list(of)
            .get(k)
            .ok_or("a file that points past its end")?
            .clone();
        match of {
            "bufferViews" => {
                let n = |x: &Value| x.as_u64().unwrap_or(0) as usize;
                let (from, long) = (n(&v["byteOffset"]), n(&v["byteLength"]));
                while !out.bin.len().is_multiple_of(4) {
                    out.bin.push(0);
                }
                v["byteOffset"] = json!(out.bin.len());
                v["buffer"] = json!(0);
                out.bin.extend(
                    self.doc
                        .bin
                        .get(from..from + long)
                        .ok_or("a file that is cut")?,
                );
            }
            "accessors" | "images" => {
                if v.get("bufferView").is_some() {
                    v["bufferView"] = self.take(out, "bufferViews", &v["bufferView"])?;
                }
                for part in ["indices", "values"] {
                    if v["sparse"].get(part).is_some() {
                        v["sparse"][part]["bufferView"] =
                            self.take(out, "bufferViews", &v["sparse"][part]["bufferView"])?;
                    }
                }
            }
            "textures" => v["source"] = self.take(out, "images", &v["source"])?,
            "materials" => self.pictures(out, &mut v)?,
            "meshes" => self.mesh(out, &mut v)?,
            _ => {}
        }
        let to = out.push(of, v);
        self.went.insert((of, k), to);
        Ok(json!(to))
    }
    /// Every picture that a material looks at.
    fn pictures(&mut self, out: &mut Out, v: &mut Value) -> Result<(), String> {
        for (k, v) in v.as_object_mut().into_iter().flatten() {
            if k.ends_with("Texture") {
                v["index"] = self.take(out, "textures", &v["index"])?;
            } else if v.is_object() && k != "extras" {
                self.pictures(out, v)?;
            }
        }
        Ok(())
    }
    fn mesh(&mut self, out: &mut Out, v: &mut Value) -> Result<(), String> {
        for p in v["primitives"].as_array_mut().into_iter().flatten() {
            for k in ["attributes", "targets"] {
                let all: Vec<&mut Value> = match p.get_mut(k) {
                    Some(Value::Array(a)) => a.iter_mut().collect(),
                    Some(o) => vec![o],
                    None => vec![],
                };
                for (_, i) in all.into_iter().filter_map(Value::as_object_mut).flatten() {
                    *i = self.take(out, "accessors", i)?;
                }
            }
            for (k, of) in [("indices", "accessors"), ("material", "materials")] {
                if p.get(k).is_some() {
                    p[k] = self.take(out, of, &p[k])?;
                }
            }
        }
        // (Its hairs, one by one.)
        for s in v
            .pointer_mut("/extras/this/meches")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            for k in ["points", "teintes", "voisins", "suit"] {
                if s.get(k).is_some() {
                    s[k] = self.take(out, "accessors", &s[k])?;
                }
            }
        }
        // (And those of the body.)
        if let Some(d) = v
            .pointer_mut("/extras/this/duvet")
            .and_then(Value::as_object_mut)
        {
            for i in d.values_mut() {
                *i = self.take(out, "accessors", i)?;
            }
        }
        Ok(())
    }
}

/// The nodes that go with what is worn: the skin and the clothes, and the hair.
const WORN: [&str; 2] = ["body", "hair"];
/// Those that are someone's own.
const OWN: [&str; 3] = ["person", "eye_left", "eye_right"];

fn right(doc: &Doc, of: &str) -> Result<(), String> {
    if doc.node("body").is_none() || doc.node("Head").is_none() || doc.list("skins").len() != 1 {
        return Err(format!(
            "{of}: a whole person is expected, made for \"lead\" or for \"scene\""
        ));
    }
    let this = &doc.text["extras"]["this"];
    if this.get("live").is_some() && this["forme"] != "lead" {
        return Err(format!(
            "{of}: made for \"portrait\", where flesh and clothes are one; ask for \"lead\" or \"scene\""
        ));
    }
    Ok(())
}
/// What is said of the whole file, but its lists.
fn said(doc: &Doc) -> Map<String, Value> {
    let lists = [
        "accessors",
        "bufferViews",
        "images",
        "textures",
        "materials",
        "meshes",
        "nodes",
        "skins",
        "animations",
        "buffers",
        "scenes",
    ];
    doc.text
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !lists.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// What a body does as it moves goes with it: the same for all that is worn on it.
fn lives(from: &mut From, out: &mut Out, text: &mut Map<String, Value>) -> Result<(), String> {
    if let Some(v) = text
        .get_mut("extras")
        .and_then(|e| e.pointer_mut("/this/live"))
    {
        *v = from.take(out, "bufferViews", v)?;
    }
    Ok(())
}

/// All the nodes of a file but some, with what they draw; and where each went.
fn nodes(from: &mut From, out: &mut Out, but: &[&str]) -> Result<HashMap<usize, usize>, String> {
    let doc = from.doc;
    let kept: Vec<usize> = (0..doc.list("nodes").len())
        .filter(|k| !but.iter().any(|b| doc.list("nodes")[*k]["name"] == *b))
        .collect();
    let to: HashMap<usize, usize> = kept.iter().enumerate().map(|(n, k)| (*k, n)).collect();
    for k in &kept {
        let mut v = doc.list("nodes")[*k].clone();
        if let Some(c) = v["children"].as_array() {
            let c: Vec<usize> = c
                .iter()
                .filter_map(|c| to.get(&(c.as_u64()? as usize)).copied())
                .collect();
            v["children"] = json!(c);
        }
        if v.as_object().is_some_and(|o| {
            o.get("children")
                .is_none_or(|c| c.is_null() || c.as_array().is_some_and(Vec::is_empty))
        }) && let Some(o) = v.as_object_mut()
        {
            o.remove("children");
        }
        if v.get("mesh").is_some() {
            v["mesh"] = from.take(out, "meshes", &v["mesh"])?;
        }
        out.push("nodes", v);
    }
    Ok(to)
}
/// A skin of a file, on joints that went elsewhere.
fn skin(
    from: &mut From,
    out: &mut Out,
    to: &impl Fn(usize) -> Option<usize>,
) -> Result<usize, String> {
    let mut v = from.doc.list("skins")[0].clone();
    let at = |v: &Value| -> Result<Value, String> {
        v.as_u64()
            .and_then(|k| to(k as usize))
            .map(|k| json!(k))
            .ok_or_else(|| "a joint that is not there".into())
    };
    v["joints"] = v["joints"]
        .as_array()
        .into_iter()
        .flatten()
        .map(at)
        .collect::<Result<Vec<_>, _>>()?
        .into();
    v["skeleton"] = at(&v["skeleton"])?;
    v["inverseBindMatrices"] = from.take(out, "accessors", &v["inverseBindMatrices"])?;
    Ok(out.push("skins", v))
}

/// Of a file of someone: only what goes with what they wear, on their joints.
pub fn clothes(file: &[u8]) -> Result<Vec<u8>, String> {
    let doc = Doc::read(file)?;
    right(&doc, "clothes")?;
    let (mut out, mut from) = (Out::default(), From::new(&doc));
    let to = nodes(&mut from, &mut out, &OWN)?;
    skin(&mut from, &mut out, &|k| to.get(&k).copied())?;
    let tops: Vec<usize> = doc.list("scenes")[0]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|k| to.get(&(k.as_u64()? as usize)).copied())
        .collect();
    let mut text = said(&doc);
    text.insert("scenes".into(), json!([{"nodes": tops}]));
    lives(&mut from, &mut out, &mut text)?;
    text.entry("extras").or_insert_with(|| json!({}))["this"]["tenue"] = json!(true);
    out.write(text)
}

/// Someone, in other clothes: theirs, the skin that shows out of them and the hair that lies on them are left out, and what `clothes` gave of the same person, dressed otherwise, is put
/// on. (Of the same sheet but for what it wears: a neck of one goes on into the shoulders of the other.)
pub fn dress(someone: &[u8], clothes: &[u8]) -> Result<Vec<u8>, String> {
    let (own, worn) = (Doc::read(someone)?, Doc::read(clothes)?);
    right(&own, "who is dressed")?;
    right(&worn, "clothes")?;
    // (Their arms hang as far from the body: that is what tells whether they were made one for the other.)
    let arm = |doc: &Doc| -> Vec<f64> {
        ["LeftForeArm", "LeftHand", "Neck", "Head"]
            .iter()
            .filter_map(|n| doc.list("nodes")[doc.node(n)?]["translation"].as_array())
            .flatten()
            .filter_map(Value::as_f64)
            .collect()
    };
    if arm(&own)
        .iter()
        .zip(&arm(&worn))
        .any(|(a, b)| (a - b).abs() > 0.001)
    {
        return Err("these clothes were not made for them: the same sheet is expected, and `apart` in what each wears (`nothing` says it)".into());
    }
    let mut out = Out::default();
    let mut from = From::new(&worn);
    let to = nodes(&mut from, &mut out, &OWN)?;
    skin(&mut from, &mut out, &|k| to.get(&k).copied())?;
    let mut tops: Vec<usize> = worn.list("scenes")[0]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|k| to.get(&(k.as_u64()? as usize)).copied())
        .collect();
    // (A joint of one is that of the same name of the other.)
    let named: HashMap<String, usize> = out.lists["nodes"]
        .iter()
        .enumerate()
        .filter_map(|(k, n)| Some((n["name"].as_str()?.to_owned(), k)))
        .collect();
    let mut from = From::new(&own);
    let mut went: HashMap<usize, usize> = HashMap::new();
    for (k, n) in own.list("nodes").iter().enumerate() {
        let name = n["name"].as_str().unwrap_or_default();
        if OWN.contains(&name) {
            continue;
        }
        if let Some(to) = named.get(name) {
            went.insert(k, *to);
        } else if !WORN.contains(&name) {
            return Err(format!("{name}: a joint that these clothes do not have"));
        }
    }
    let of_head = skin(&mut from, &mut out, &|k| went.get(&k).copied())?;
    let head = named["Head"];
    for name in OWN {
        let Some(k) = own.node(name) else { continue };
        let mut n = own.list("nodes")[k].clone();
        n["mesh"] = from.take(&mut out, "meshes", &n["mesh"])?;
        let eye = n.get("skin").is_none();
        if !eye {
            n["skin"] = json!(of_head);
        }
        let to = out.push("nodes", n);
        went.insert(k, to);
        if eye {
            if let Some(l) = out.lists.get_mut("nodes") {
                let c = &mut l[head]["children"];
                match c.as_array_mut() {
                    Some(c) => c.push(json!(to)),
                    None => *c = json!([to]),
                }
            }
        } else {
            tops.insert(0, to);
        }
    }
    for a in own.list("animations") {
        let mut a = a.clone();
        for s in a["samplers"].as_array_mut().into_iter().flatten() {
            for k in ["input", "output"] {
                s[k] = from.take(&mut out, "accessors", &s[k])?;
            }
        }
        for c in a["channels"].as_array_mut().into_iter().flatten() {
            let k = c["target"]["node"].as_u64().unwrap_or(u64::MAX) as usize;
            c["target"]["node"] = json!(went.get(&k).ok_or("a play of what is not there")?);
        }
        out.push("animations", a);
    }
    let mut text = said(&own);
    text.insert("scenes".into(), json!([{"nodes": tops}]));
    lives(&mut from, &mut out, &mut text)?;
    out.write(text)
}
