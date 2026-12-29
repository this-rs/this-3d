//! Shared, versioned authoring boundary for generated rectilinear parcels.
//!
//! The city owns the persistent parcel ID, actual footprint and front-opening
//! intervals. This module checks that contract instead of inventing a second
//! facade. Each floor has its own metre chart and a measured one-room shell
//! with actual apertures. Explicit fixture envelopes can be catalogued, but
//! furniture, stairs, partitioned rooms and door leaves are deliberately not
//! inferred from a decorative front.

use crate::dress::Matter;
use crate::interior::{BoxMm, Face, Finish, Interior, Object, Opening};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub const EDITION: &str = "parcel-interior/1";
const BOUND_MM: i32 = 64_000;
const MAX_CORNER_ERROR_M: f64 = 0.001;

#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    origin_m: [f64; 2],
    x: [f64; 2],
    z: [f64; 2],
}
impl Frame {
    /// Local coordinates use the actual parcel corner, not the current camera origin.
    /// Both handednesses are admitted (the opposite bank may reverse frontage X).
    pub fn chart_m(&self, x_mm: i32, z_mm: i32) -> [f64; 2] {
        std::array::from_fn(|i| {
            self.origin_m[i]
                + self.x[i] * f64::from(x_mm) / 1000.0
                + self.z[i] * f64::from(z_mm) / 1000.0
        })
    }

    fn read(v: &Value) -> Result<Self, String> {
        let f = Self {
            origin_m: pair_f64(&v["origin_m"])?,
            x: pair_f64(&v["x"])?,
            z: pair_f64(&v["z"])?,
        };
        let dot = |a: [f64; 2], b: [f64; 2]| a[0] * b[0] + a[1] * b[1];
        if f.origin_m.iter().any(|v| v.abs() > 1e9)
            || (dot(f.x, f.x) - 1.0).abs() > 1e-8
            || (dot(f.z, f.z) - 1.0).abs() > 1e-8
            || dot(f.x, f.z).abs() > 1e-8
        {
            return Err("parcel chart must have finite orthonormal axes".into());
        }
        Ok(f)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ApertureKind {
    Door,
    Window,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrontAperture {
    /// Identity of the source frontage bay, not its filtered list index.
    pub source_id: String,
    pub kind: ApertureKind,
    pub along_mm: [i32; 2],
    pub y_mm: [i32; 2],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FixturePart {
    pub source_id: String,
    /// Catalog slot, not a material or a second style-specific renderer.
    pub material_slot: String,
    pub bounds: BoxMm,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Level {
    /// Persistent structural key, independent of presentation/array order.
    pub key: u32,
    pub elevation_mm: i64,
    pub clear_height_mm: i32,
    pub apertures: Vec<FrontAperture>,
    pub fixtures: Vec<FixturePart>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ParcelInteriorPlan {
    id: String,
    size_mm: [i32; 2],
    wall_mm: i32,
    slab_mm: i32,
    top_ceiling_mm: i32,
    frame: Frame,
    levels: Vec<Level>,
}

/// A style catalog supplies real shared engine materials. Plan dimensions and
/// identities remain unchanged; a finish can add relief inside the envelope.
/// Walls are front, back, left, right.
pub struct ParcelFinishes {
    pub slab: Matter,
    pub top_ceiling: Matter,
    pub corners: Matter,
    pub walls: [Finish; 4],
    pub fixtures: BTreeMap<String, Finish>,
}

fn array(v: &Value, size: usize) -> Result<&[Value], String> {
    v.as_array()
        .filter(|a| a.len() == size)
        .map(Vec::as_slice)
        .ok_or_else(|| format!("expected array of {size} values"))
}
fn pair_f64(v: &Value) -> Result<[f64; 2], String> {
    let a = array(v, 2)?;
    let f = |x: &Value| {
        x.as_f64()
            .filter(|x| x.is_finite())
            .ok_or_else(|| "expected finite coordinates".to_string())
    };
    Ok([f(&a[0])?, f(&a[1])?])
}
fn mm(v: &Value) -> Result<i32, String> {
    v.as_i64()
        .and_then(|i| i32::try_from(i).ok())
        .filter(|i| (0..=BOUND_MM).contains(i))
        .ok_or_else(|| "expected local integer millimetres".into())
}
fn pair_mm(v: &Value) -> Result<[i32; 2], String> {
    let a = array(v, 2)?;
    Ok([mm(&a[0])?, mm(&a[1])?])
}
fn identifier(v: &Value, max: usize) -> Result<String, String> {
    v.as_str()
        .filter(|s| !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control))
        .map(str::to_owned)
        .ok_or_else(|| "invalid persistent identity".into())
}
fn interval_overlap(a: [i32; 2], b: [i32; 2]) -> bool {
    a[0] < b[1] && b[0] < a[1]
}

impl ParcelInteriorPlan {
    /// Input coordinates are explicit integer millimetres, relative to each floor
    /// and the footprint's front-left corner. A source must supply measured
    /// apertures; a decorative window or door bay is not sufficient by itself.
    pub fn read(v: &Value) -> Result<Self, String> {
        if v["edition"] != EDITION {
            return Err("unsupported parcel interior edition".into());
        }
        let id = identifier(&v["parcel_id"], 72)?;
        let size_mm = pair_mm(&v["size_mm"])?;
        let wall_mm = mm(&v["wall_mm"])?;
        let slab_mm = mm(&v["slab_mm"])?;
        let top_ceiling_mm = mm(&v["top_ceiling_mm"])?;
        if wall_mm == 0 || slab_mm == 0 || size_mm.iter().any(|n| *n <= 2 * wall_mm) {
            return Err("empty measured parcel or wall/slab".into());
        }
        let frame = Frame::read(&v["frame"])?;
        let corners = array(&v["corners_m"], 4)?;
        let [w, d] = size_mm;
        for (corner, [x, z]) in corners.iter().zip([[0, 0], [w, 0], [w, d], [0, d]]) {
            let actual = pair_f64(corner)?;
            let expected = frame.chart_m(x, z);
            if (actual[0] - expected[0]).hypot(actual[1] - expected[1]) > MAX_CORNER_ERROR_M {
                return Err("integer footprint disagrees with source parcel corners".into());
            }
        }

        let raw_levels = v["levels"]
            .as_array()
            .filter(|a| !a.is_empty() && a.len() <= 256)
            .ok_or("invalid level count")?;
        let mut keys = BTreeSet::new();
        let mut levels = Vec::new();
        for level in raw_levels {
            let key = level["key"]
                .as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .map(u32::from)
                .ok_or("invalid structural level key")?;
            if !keys.insert(key) {
                return Err("duplicate structural level key".into());
            }
            let elevation_mm = level["elevation_mm"]
                .as_i64()
                .filter(|x| (-1_000_000_000..=1_000_000_000).contains(x))
                .ok_or("invalid level elevation")?;
            let clear_height_mm = mm(&level["clear_height_mm"])?;
            if clear_height_mm == 0 {
                return Err("empty level".into());
            }
            let raw = level["front_apertures"]
                .as_array()
                .filter(|a| a.len() <= 16)
                .ok_or("invalid entrance/window list")?;
            let mut ids = BTreeSet::new();
            let mut apertures: Vec<FrontAperture> = Vec::new();
            for a in raw {
                let source_id = identifier(&a["source_id"], 24)?;
                if !ids.insert(source_id.clone()) {
                    return Err("duplicate source opening identity".into());
                }
                let kind = match a["kind"].as_str() {
                    Some("door") => ApertureKind::Door,
                    Some("window") => ApertureKind::Window,
                    _ => return Err("unknown opening kind".into()),
                };
                let along_mm = pair_mm(&a["along_mm"])?;
                let y_mm = pair_mm(&a["y_mm"])?;
                // No opening may remove the side-wall connection at a corner.
                if along_mm[0] < wall_mm
                    || along_mm[1] > w - wall_mm
                    || along_mm[0] >= along_mm[1]
                    || y_mm[0] >= y_mm[1]
                    || y_mm[1] > clear_height_mm
                    || (kind == ApertureKind::Door && y_mm[0] != 0)
                    || (kind == ApertureKind::Window && y_mm[0] == 0)
                {
                    return Err("opening disagrees with measured wall".into());
                }
                if apertures.iter().any(|o| {
                    interval_overlap(o.along_mm, along_mm) && interval_overlap(o.y_mm, y_mm)
                }) {
                    return Err("overlapping measured front apertures".into());
                }
                apertures.push(FrontAperture {
                    source_id,
                    kind,
                    along_mm,
                    y_mm,
                });
            }
            apertures.sort_by(|a, b| a.source_id.cmp(&b.source_id));
            let raw = level["fixtures"]
                .as_array()
                .filter(|a| a.len() <= 128)
                .ok_or("invalid fixture list")?;
            let mut ids = BTreeSet::new();
            let mut fixtures: Vec<FixturePart> = Vec::new();
            for fixture in raw {
                let source_id = identifier(&fixture["source_id"], 24)?;
                if !ids.insert(source_id.clone()) {
                    return Err("duplicate fixture source identity".into());
                }
                let material_slot = identifier(&fixture["material_slot"], 24)?;
                let triple = |v: &Value| -> Result<[i32; 3], String> {
                    let a = array(v, 3)?;
                    Ok([mm(&a[0])?, mm(&a[1])?, mm(&a[2])?])
                };
                let min = triple(&fixture["min_mm"])?;
                let max = triple(&fixture["max_mm"])?;
                let bounds = BoxMm::new(min, max)?;
                if min[0] < wall_mm
                    || max[0] > w - wall_mm
                    || min[2] < wall_mm
                    || max[2] > d - wall_mm
                    || max[1] > clear_height_mm
                    || fixtures.iter().any(|f| f.bounds.overlaps(&bounds))
                {
                    return Err("fixture leaves room or overlaps another fixture".into());
                }
                fixtures.push(FixturePart {
                    source_id,
                    material_slot,
                    bounds,
                });
            }
            fixtures.sort_by(|a, b| a.source_id.cmp(&b.source_id));
            levels.push(Level {
                key,
                elevation_mm,
                clear_height_mm,
                apertures,
                fixtures,
            });
        }
        levels.sort_by_key(|l| l.elevation_mm);
        for pair in levels.windows(2) {
            let top = pair[0].elevation_mm + i64::from(pair[0].clear_height_mm);
            if top != pair[1].elevation_mm - i64::from(slab_mm) {
                return Err(
                    "contiguous levels must meet at their shared slab; gap or overlap".into(),
                );
            }
        }
        if levels.last().unwrap().clear_height_mm + top_ceiling_mm > BOUND_MM {
            return Err("top ceiling exceeds local chart".into());
        }
        Ok(Self {
            id,
            size_mm,
            wall_mm,
            slab_mm,
            top_ceiling_mm,
            frame,
            levels,
        })
    }

    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn frame(&self) -> &Frame {
        &self.frame
    }
    pub fn wall_mm(&self) -> i32 {
        self.wall_mm
    }
    pub fn size_mm(&self) -> [i32; 2] {
        self.size_mm
    }
    pub fn levels(&self) -> &[Level] {
        &self.levels
    }

    /// Length-prefix the persistent parcel component to avoid aliases even if
    /// its own path contains strings resembling level or room suffixes.
    pub fn room_id(&self, key: u32) -> Result<String, String> {
        self.level(key)?;
        Ok(format!("{}:{}/l{key}/room/0", self.id.len(), self.id))
    }
    pub fn aperture_id(&self, key: u32, source_id: &str) -> Result<String, String> {
        let level = self.level(key)?;
        if !level.apertures.iter().any(|a| a.source_id == source_id) {
            return Err("unknown source aperture".into());
        }
        Ok(format!("{}/a/{source_id}", self.room_id(key)?))
    }
    pub fn fixture_id(&self, key: u32, source_id: &str) -> Result<String, String> {
        if !self
            .level(key)?
            .fixtures
            .iter()
            .any(|f| f.source_id == source_id)
        {
            return Err("unknown fixture".into());
        }
        Ok(format!("{}/f/{source_id}", self.room_id(key)?))
    }
    fn level(&self, key: u32) -> Result<&Level, String> {
        self.levels
            .iter()
            .find(|l| l.key == key)
            .ok_or("unknown level key".into())
    }

    /// Same measured producer as the existing interior example/GLB.
    /// Elevation and rotation are external placement data; we generate local
    /// floor geometry. Intermediate ceilings come from the next floor's slab;
    /// only the explicitly supplied top cap is added. No stair hole or door
    /// leaf is invented. Explicit fixture envelopes can be dressed by a catalog, but
    /// they are not detailed furniture meshes. Do not treat this shell as a
    /// traversable building.
    pub fn shell(&self, key: u32, finishes: &ParcelFinishes) -> Result<Interior, String> {
        let level = self.level(key)?;
        let [w, d] = self.size_mm;
        let h = level.clear_height_mm;
        let t = self.wall_mm;
        let prefix = self.room_id(key)?;
        let bounds = |min, max| BoxMm::new(min, max);
        let apertures = level
            .apertures
            .iter()
            .map(|a| Opening {
                along: a.along_mm,
                y: a.y_mm,
            })
            .collect::<Vec<_>>();
        let mut objects = vec![Object::solid(
            format!("{prefix}/slab"),
            bounds([0, -self.slab_mm, 0], [w, 0, d])?,
            Finish::Plain(finishes.slab),
        )];
        // Four disjoint solid corner cells close the full wall thickness. At
        // each mate, masonry may recess within its envelope without opening a
        // through-wall seam. No duplicate overlapping boxes or hidden mask.
        for (name, min, max) in [
            ("front-left", [0, 0, 0], [t, h, t]),
            ("front-right", [w - t, 0, 0], [w, h, t]),
            ("back-left", [0, 0, d - t], [t, h, d]),
            ("back-right", [w - t, 0, d - t], [w, h, d]),
        ] {
            objects.push(Object::solid(
                format!("{prefix}/{name}"),
                bounds(min, max)?,
                Finish::Plain(finishes.corners),
            ));
        }
        // Front is local Z=0, inward +Z. Wall sheets stop at solid corner cells.
        for (i, (kind, min, max, face)) in [
            ("front", [t, 0, 0], [w - t, h, t], Face::PosZ),
            ("back", [t, 0, d - t], [w - t, h, d], Face::NegZ),
            ("left", [0, 0, t], [t, h, d - t], Face::PosX),
            ("right", [w - t, 0, t], [w, h, d - t], Face::NegX),
        ]
        .into_iter()
        .enumerate()
        {
            objects.push(Object::wall(
                format!("{prefix}/{kind}"),
                bounds(min, max)?,
                face,
                if i == 0 { &apertures } else { &[] },
                finishes.walls[i],
            )?);
        }
        // One top cap, never a second slab overlapping the next floor.
        if self.levels.last().is_some_and(|last| last.key == key) && self.top_ceiling_mm != 0 {
            objects.push(Object::solid(
                format!("{prefix}/ceiling"),
                bounds([0, h, 0], [w, h + self.top_ceiling_mm, d])?,
                Finish::Plain(finishes.top_ceiling),
            ));
        }
        for fixture in &level.fixtures {
            let finish = *finishes
                .fixtures
                .get(&fixture.material_slot)
                .ok_or("fixture material slot absent from catalog")?;
            objects.push(Object::solid(
                self.fixture_id(key, &fixture.source_id)?,
                fixture.bounds,
                finish,
            ));
        }
        Ok(Interior {
            objects,
            ..Interior::default()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec3;
    use serde_json::json;

    fn data() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json")).unwrap()
    }
    fn palette(colour: [f32; 3]) -> ParcelFinishes {
        let matter = Matter::plain(colour, colour);
        ParcelFinishes {
            slab: matter,
            top_ceiling: matter,
            corners: matter,
            walls: [Finish::Plain(matter); 4],
            fixtures: BTreeMap::from([("wood".into(), Finish::Plain(matter))]),
        }
    }
    fn intersects_z(line: [f32; 2], vertices: [Vec3; 3]) -> bool {
        let [a, b, c] = vertices;
        let cross = |a: [f32; 2], b: [f32; 2]| a[0] * b[1] - a[1] * b[0];
        let x = [b.x - a.x, b.y - a.y];
        let y = [c.x - a.x, c.y - a.y];
        let p = [line[0] - a.x, line[1] - a.y];
        let d = cross(x, y);
        if d.abs() < 1e-10 {
            return false;
        }
        let u = cross(p, y) / d;
        let v = cross(x, p) / d;
        u >= -1e-6 && v >= -1e-6 && u + v <= 1.0 + 1e-6
    }

    #[test]
    fn actual_waterfront_parcels_keep_their_footprint_and_cut_the_proposed_front_apertures() {
        let raw = data();
        assert_eq!(
            raw["source_commit"],
            "3787fb05964c809042b84772f3d542a8a9a66387"
        );
        assert_eq!(raw["accepted_lots"], 61);
        let parcels = raw["parcels"].as_array().unwrap();
        assert_eq!(parcels.len(), 6);
        let banks = parcels
            .iter()
            .map(|p| p["source"]["bank"].as_i64().unwrap())
            .collect::<BTreeSet<_>>();
        assert_eq!(banks, BTreeSet::from([-1, 1]));
        let mut used_ids = BTreeSet::new();
        let mut max_corner_error = 0.0f64;
        let mut tested_rays = 0;
        let mut level_count = 0;
        let mut aperture_count = 0;
        for raw in parcels {
            let plan = ParcelInteriorPlan::read(raw).unwrap();
            assert_eq!(plan.id(), raw["source"]["id"].as_str().unwrap());
            assert_eq!(
                plan.levels.len(),
                raw["source"]["floors"].as_u64().unwrap() as usize
            );
            let [w, d] = plan.size_mm();
            // The original, unordered corners come independently from waterfrontLots().
            let original = raw["source"]["corners"].as_array().unwrap();
            for [x, z] in [[0, 0], [w, 0], [w, d], [0, d]] {
                let actual = plan.frame().chart_m(x, z);
                let nearest = original
                    .iter()
                    .map(|p| {
                        let q = pair_f64(p).unwrap();
                        (q[0] - actual[0]).hypot(q[1] - actual[1])
                    })
                    .fold(f64::INFINITY, f64::min);
                max_corner_error = max_corner_error.max(nearest);
                assert!(nearest < MAX_CORNER_ERROR_M);
            }
            for level in plan.levels() {
                level_count += 1;
                let id = plan.room_id(level.key).unwrap();
                assert!(used_ids.insert(id.clone()));
                for aperture in &level.apertures {
                    aperture_count += 1;
                    assert!(
                        used_ids.insert(plan.aperture_id(level.key, &aperture.source_id).unwrap())
                    );
                }
                let compiled = plan
                    .shell(level.key, &palette([0.6; 3]))
                    .unwrap()
                    .compile()
                    .unwrap();
                let top = plan.levels().last().unwrap().key == level.key;
                let ceiling = compiled
                    .envelopes
                    .iter()
                    .find(|(name, _)| name == &format!("{id}/ceiling"));
                if top {
                    let (_, cap) = ceiling.unwrap();
                    assert_eq!(cap.min(), [0, level.clear_height_mm, 0]);
                    assert_eq!(
                        cap.max(),
                        [w, level.clear_height_mm + plan.top_ceiling_mm, d]
                    );
                    let source_eave =
                        (raw["source"]["eave"].as_f64().unwrap() * 1000.0).round() as i64;
                    assert_eq!(level.elevation_mm + i64::from(cap.max()[1]), source_eave);
                } else {
                    assert!(ceiling.is_none()); // next floor's slab is the only ceiling.
                    let next = plan
                        .levels()
                        .iter()
                        .find(|n| n.elevation_mm > level.elevation_mm)
                        .unwrap();
                    assert_eq!(
                        level.elevation_mm + i64::from(level.clear_height_mm),
                        next.elevation_mm - i64::from(plan.slab_mm)
                    );
                }
                let mut front = Vec::new();
                for (i, s) in compiled.dressing.stands.iter().enumerate() {
                    if ![
                        format!("{id}/front"),
                        format!("{id}/front-left"),
                        format!("{id}/front-right"),
                    ]
                    .contains(&compiled.ids[i])
                    {
                        continue;
                    }
                    let m = &compiled.dressing.parts[s.part].mesh;
                    front.extend(
                        m.indices
                            .as_chunks::<3>()
                            .0
                            .iter()
                            .map(|t| t.map(|v| m.place(v) + s.spots[0].p)),
                    );
                }
                assert!(!front.is_empty());
                // Cross-check actual emitted mesh on a grid, plus probes 0.5 mm
                // either side of every supplied aperture boundary.
                let mut xs = (1..w)
                    .step_by(113)
                    .map(|x| f64::from(x))
                    .collect::<Vec<_>>();
                let mut ys = (1..level.clear_height_mm)
                    .step_by(97)
                    .map(|y| f64::from(y))
                    .collect::<Vec<_>>();
                for a in &level.apertures {
                    for edge in a.along_mm {
                        xs.extend([f64::from(edge) - 0.5, f64::from(edge) + 0.5]);
                    }
                    for edge in a.y_mm {
                        ys.extend([f64::from(edge) - 0.5, f64::from(edge) + 0.5]);
                    }
                }
                for x in xs.into_iter().filter(|x| *x > 0.0 && *x < f64::from(w)) {
                    for &y in ys
                        .iter()
                        .filter(|y| **y > 0.0 && **y < f64::from(level.clear_height_mm))
                    {
                        let expected = !level.apertures.iter().any(|a| {
                            x > f64::from(a.along_mm[0])
                                && x < f64::from(a.along_mm[1])
                                && y > f64::from(a.y_mm[0])
                                && y < f64::from(a.y_mm[1])
                        });
                        // Ignore exact boundary grid points; separate ±0.5 mm probes cover both sides.
                        if level.apertures.iter().any(|a| {
                            a.along_mm.contains(&(x as i32)) && x.fract() == 0.0
                                || a.y_mm.contains(&(y as i32)) && y.fract() == 0.0
                        }) {
                            continue;
                        }
                        let hit = front
                            .iter()
                            .any(|t| intersects_z([(x / 1000.0) as f32, (y / 1000.0) as f32], *t));
                        assert_eq!(
                            hit,
                            expected,
                            "{} level {} ray {x},{y}",
                            plan.id(),
                            level.key
                        );
                        tested_rays += 1;
                    }
                }
            }
        }
        assert_eq!(level_count, 10);
        assert_eq!(aperture_count, 17);
        assert!(tested_rays > 20_000);
        eprintln!(
            "{} accepted frontage parcels, {level_count} floor shells, {aperture_count} proposed openings, max source-corner error {} mm, {tested_rays} mesh ray probes",
            parcels.len(),
            max_corner_error * 1000.0
        );
    }

    #[test]
    fn identities_and_meshes_ignore_order_and_material_catalog_choice() {
        let mut v = data()["parcels"][0].clone();
        // Two explicitly supplied test furniture envelopes, not invented city objects.
        v["levels"][0]["fixtures"] = json!([
            {"source_id":"cabinet", "material_slot":"wood", "min_mm":[300,0,1000], "max_mm":[900,900,1600]},
            {"source_id":"table", "material_slot":"wood", "min_mm":[1200,0,1800], "max_mm":[2100,750,2400]}
        ]);
        let a = ParcelInteriorPlan::read(&v).unwrap();
        v["levels"].as_array_mut().unwrap().reverse();
        let last = v["levels"].as_array_mut().unwrap().last_mut().unwrap();
        last["front_apertures"].as_array_mut().unwrap().reverse();
        last["fixtures"].as_array_mut().unwrap().reverse();
        let b = ParcelInteriorPlan::read(&v).unwrap();
        assert_eq!(a, b);
        let x = a.shell(0, &palette([0.3; 3])).unwrap().compile().unwrap();
        let y = b.shell(0, &palette([0.9; 3])).unwrap().compile().unwrap();
        assert_eq!(x.ids, y.ids);
        assert!(x.ids.contains(&a.fixture_id(0, "cabinet").unwrap()));
        assert!(x.ids.contains(&a.fixture_id(0, "table").unwrap()));
        assert_eq!(x.envelopes, y.envelopes);
        for (u, v) in x.dressing.parts.iter().zip(&y.dressing.parts) {
            assert_eq!(u.mesh.vertices, v.mesh.vertices);
            assert_eq!(u.mesh.indices, v.mesh.indices);
        }
        let mut missing = palette([0.5; 3]);
        missing.fixtures.clear();
        assert!(a.shell(0, &missing).is_err());
    }

    #[test]
    fn actual_frontages_use_the_shared_masonry_material_path() {
        let raw = data();
        let mut compiled_count = 0;
        for v in raw["parcels"].as_array().unwrap() {
            let plan = ParcelInteriorPlan::read(v).unwrap();
            let mut catalog = palette([0.6; 3]);
            catalog.walls[0] = Finish::Masonry {
                matter: Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
                    .of(crate::dress::Surface::CutStone, 1.5)
                    .from(1),
                face: Face::PosZ,
                seed: 42,
            };
            let c = plan
                .shell(0, &catalog)
                .unwrap()
                .compile()
                .unwrap_or_else(|e| panic!("{} masonry: {e}", plan.id()));
            let front_id = format!("{}/front", plan.room_id(0).unwrap());
            let mut triangles = Vec::new();
            for (i, s) in c.dressing.stands.iter().enumerate() {
                if ![
                    front_id.clone(),
                    format!("{front_id}-left"),
                    format!("{front_id}-right"),
                ]
                .contains(&c.ids[i])
                {
                    continue;
                }
                let m = &c.dressing.parts[s.part].mesh;
                triangles.extend(
                    m.indices
                        .as_chunks::<3>()
                        .0
                        .iter()
                        .map(|t| t.map(|v| m.place(v) + s.spots[0].p)),
                );
            }
            assert!(triangles.len() > 100);
            let level = plan.level(0).unwrap();
            let mut probes = Vec::new();
            for a in &level.apertures {
                let x = f64::from(a.along_mm[0] + a.along_mm[1]) / 2.0;
                let y = f64::from(a.y_mm[0] + a.y_mm[1]) / 2.0;
                probes.push([x, y]);
                for edge in a.along_mm {
                    probes.extend([[f64::from(edge) - 0.5, y], [f64::from(edge) + 0.5, y]]);
                }
                for edge in a.y_mm {
                    probes.extend([[x, f64::from(edge) - 0.5], [x, f64::from(edge) + 0.5]]);
                }
            }
            // Sample the mortar/stone sheets and the proposed frame boundaries.
            for x in (11..plan.size_mm()[0]).step_by(191) {
                for y in (17..level.clear_height_mm).step_by(137) {
                    probes.push([f64::from(x) + 0.125, f64::from(y) + 0.125]);
                }
            }
            for [x, y] in probes.into_iter().filter(|[x, y]| {
                *x > 0.0
                    && *x < f64::from(plan.size_mm()[0])
                    && *y > 0.0
                    && *y < f64::from(level.clear_height_mm)
            }) {
                let expected = !level.apertures.iter().any(|a| {
                    x > f64::from(a.along_mm[0])
                        && x < f64::from(a.along_mm[1])
                        && y > f64::from(a.y_mm[0])
                        && y < f64::from(a.y_mm[1])
                });
                let hit = triangles
                    .iter()
                    .any(|t| intersects_z([(x / 1000.0) as f32, (y / 1000.0) as f32], *t));
                assert_eq!(hit, expected, "{} masonry ray {x},{y}", plan.id());
            }
            let glb = c.glb(64).unwrap();
            let read = this_3d_clusters::glb::read(&glb).unwrap();
            assert!(read.matters.iter().any(|m| m.picture.is_some()));
            assert_eq!(read.triangles.len(), c.dressing.triangles());
            compiled_count += 1;
        }
        assert_eq!(compiled_count, 6);
    }

    #[test]
    fn masonry_and_plain_wall_mates_close_the_corners_without_overlapping_solids() {
        use glam::DVec3;
        let raw = data();
        let mut count = 0;
        for v in raw["parcels"].as_array().unwrap() {
            let plan = ParcelInteriorPlan::read(v).unwrap();
            let stone = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
                .of(crate::dress::Surface::CutStone, 1.5)
                .from(1);
            let mut catalog = palette([0.6; 3]);
            catalog.corners = stone;
            // Each wall can recess independently. The solid corner cell is still
            // the closure, not any assumption that two relief edges coincide.
            for (i, face) in [Face::PosZ, Face::NegZ, Face::PosX, Face::NegX]
                .into_iter()
                .enumerate()
            {
                catalog.walls[i] = Finish::Masonry {
                    matter: stone,
                    face,
                    seed: 42 + i as u64,
                };
            }
            let c = plan.shell(0, &catalog).unwrap().compile().unwrap();
            let mut triangles = Vec::new();
            for s in &c.dressing.stands {
                let m = &c.dressing.parts[s.part].mesh;
                triangles.extend(
                    m.indices
                        .as_chunks::<3>()
                        .0
                        .iter()
                        .map(|t| t.map(|v| (m.place(v) + s.spots[0].p).as_dvec3())),
                );
            }
            // Independent segment/triangle intersection (Möller-Trumbore in f64).
            let hit = |a: DVec3, b: DVec3| {
                triangles.iter().any(|[x, y, z]| {
                    let direction = b - a;
                    let e1 = *y - *x;
                    let e2 = *z - *x;
                    let p = direction.cross(e2);
                    let det = e1.dot(p);
                    if det.abs() < 1e-14 {
                        return false;
                    }
                    let q0 = a - *x;
                    let u = q0.dot(p) / det;
                    let q = q0.cross(e1);
                    let v = direction.dot(q) / det;
                    let t = e2.dot(q) / det;
                    u >= -1e-8 && v >= -1e-8 && u + v <= 1.0 + 1e-8 && (0.0..=1.0).contains(&t)
                })
            };
            let [w, d] = plan.size_mm().map(|n| f64::from(n) / 1000.0);
            let t = f64::from(plan.wall_mm) / 1000.0;
            let h = f64::from(plan.level(0).unwrap().clear_height_mm) / 1000.0;
            for y in [0.01, h * 0.5, h - 0.01] {
                for delta in [-0.0005, 0.0005] {
                    for x in [t + delta, w - t + delta] {
                        for [z0, z1] in [[-0.05, t + 0.05], [d + 0.05, d - t - 0.05]] {
                            assert!(
                                hit(DVec3::new(x, y, z0), DVec3::new(x, y, z1)),
                                "{} corner front/back gap {x},{y},{z0}",
                                plan.id()
                            );
                            count += 1;
                        }
                    }
                    for z in [t + delta, d - t + delta] {
                        for [x0, x1] in [[-0.05, t + 0.05], [w + 0.05, w - t - 0.05]] {
                            assert!(
                                hit(DVec3::new(x0, y, z), DVec3::new(x1, y, z)),
                                "{} corner side gap {x0},{y},{z}",
                                plan.id()
                            );
                            count += 1;
                        }
                    }
                }
            }
            // Interior-overlap oracle: every occupied box pair is disjoint.
            for (i, (_, a)) in c.envelopes.iter().enumerate() {
                assert!(!c.envelopes[i + 1..].iter().any(|(_, b)| a.overlaps(b)));
            }
        }
        assert_eq!(count, 288);
        eprintln!("{count} independent 3D corner-mate segment probes across six source parcels");
    }

    #[test]
    fn invalid_source_measurements_and_duplicate_identities_are_refused() {
        let original = data()["parcels"][0].clone();
        let mut v = original.clone();
        v["edition"] = json!("parcel-interior/2");
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        v["size_mm"][0] = json!(v["size_mm"][0].as_i64().unwrap() + 3);
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        v["frame"]["x"][0] = json!(2.0);
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        v["levels"][1]["elevation_mm"] = v["levels"][0]["elevation_mm"].clone();
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        v["levels"][1]["elevation_mm"] =
            json!(v["levels"][1]["elevation_mm"].as_i64().unwrap() + 1);
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        v["levels"][1]["key"] = v["levels"][0]["key"].clone();
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        let a = v["levels"][0]["front_apertures"][0].clone();
        v["levels"][0]["front_apertures"]
            .as_array_mut()
            .unwrap()
            .push(a.clone());
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original.clone();
        let mut overlapping = a;
        overlapping["source_id"] = json!("distinct-bay");
        v["levels"][0]["front_apertures"]
            .as_array_mut()
            .unwrap()
            .push(overlapping);
        assert!(ParcelInteriorPlan::read(&v).is_err());
        let mut v = original;
        v["levels"][0]["fixtures"] = json!([{"source_id":"outside","material_slot":"wood","min_mm":[0,0,0],"max_mm":[600,750,600]}]);
        assert!(ParcelInteriorPlan::read(&v).is_err());
    }
}
