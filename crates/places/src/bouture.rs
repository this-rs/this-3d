//! Translate whole measured items. An envelope is a clearance test, never a
//! substitute for a mesh. Instances keep their source, even after export.
use crate::{
    dress::{Dressing, Kind, Seen},
    interior::{BoxMm, Compiled},
    shapes::STRIDE,
};
use glam::{Quat, Vec3};
use std::sync::Arc;
use this_3d_generation::{
    Budget,
    choice::{ChoiceModel, Refusal, Resolved, bouture::Bouture},
};

#[derive(Debug)]
pub struct Placement {
    source: Arc<Compiled>,
    offsets: Vec<[i32; 3]>,
    bounds: Vec<BoxMm>,
}

#[derive(Debug)]
pub struct Instance {
    pub path: String,
    pub source: Arc<Compiled>,
    pub offset_mm: [i32; 3],
    pub occupied: BoxMm,
}

/// The original input remains available per occurrence. Transformed lights,
/// stands and envelopes live in a separate native scene.
#[derive(Debug)]
pub struct Arrangement {
    pub scene: Compiled,
    pub instances: Vec<Instance>,
    pub witness: Resolved,
}

fn translate(b: BoxMm, delta: [i32; 3]) -> Result<BoxMm, Refusal> {
    let move_point = |mut p: [i32; 3]| {
        for k in 0..3 {
            p[k] = p[k].checked_add(delta[k]).ok_or(Refusal::Invalid)?;
        }
        Ok(p)
    };
    BoxMm::new(move_point(b.min())?, move_point(b.max())?).map_err(|_| Refusal::Invalid)
}

fn metres(offset: [i32; 3]) -> Vec3 {
    Vec3::from_array(offset.map(|x| x as f32 / 1000.0))
}

/// Measure actual static geometry as well as authored clearances. Refuse
/// producer-specific layers this adapter cannot translate losslessly.
fn measure(source: &Compiled) -> Result<BoxMm, Refusal> {
    let d = &source.dressing;
    if d.stands.is_empty()
        || source.ids.len() != d.stands.len()
        || source.ids.iter().any(|id| id.is_empty())
        || !d.waters.is_empty()
        || !d.greens.is_empty()
        || !d.floors.is_empty()
    {
        return Err(Refusal::Invalid);
    }
    let light_ok = |p: Vec3, colour: [f32; 3], radius: f32, reach: f32| {
        p.is_finite()
            && colour.iter().all(|c| c.is_finite() && *c >= 0.)
            && radius.is_finite()
            && radius >= 0.
            && reach.is_finite()
            && reach > 0.
    };
    if d.lamps.iter().any(|l| {
        !light_ok(l.place, l.colour, l.radius, l.reach)
            || l.room
                .is_some_and(|(lo, hi)| !lo.is_finite() || !hi.is_finite() || !lo.cmplt(hi).all())
    }) || d.beams.iter().any(|l| {
        !light_ok(l.place, l.colour, l.radius, l.reach)
            || l.toward.try_normalize().is_none()
            || !l.edge.is_finite()
            || !(0.0..=1.0).contains(&l.edge)
    }) {
        return Err(Refusal::Invalid);
    }
    let mut lo = Vec3::splat(f32::INFINITY);
    let mut hi = Vec3::splat(f32::NEG_INFINITY);
    for stand in &d.stands {
        let part = d.parts.get(stand.part).ok_or(Refusal::Invalid)?;
        let m = &part.mesh;
        if stand.spots.is_empty()
            || stand.range[0] != 0.0
            || stand.seen != Seen::Always
            || part.matter.kind == Kind::Flame
            || m.indices.is_empty()
            || !m.indices.len().is_multiple_of(3)
            || !m.vertices.len().is_multiple_of(STRIDE)
            || !m.vertices.iter().all(|v| v.is_finite())
            || m.indices.iter().any(|&i| i >= m.count())
            || m.material_chart
                .as_ref()
                .is_some_and(|c| c.len() != m.triangles())
            || (!m.over.is_empty() && m.over.len() != m.count() as usize)
        {
            return Err(Refusal::Invalid);
        }
        for spot in &stand.spots {
            if !spot.turn.is_finite()
                || !spot.p.is_finite()
                || !spot.scale.is_finite()
                || spot.scale.min_element() <= 0.0
                || !spot.tone.is_finite()
            {
                return Err(Refusal::Invalid);
            }
            let rotation = Quat::from_rotation_y(spot.turn);
            for i in 0..m.count() {
                let p = spot.p + rotation * (m.place(i) * spot.scale);
                if !p.is_finite() {
                    return Err(Refusal::Invalid);
                }
                lo = lo.min(p);
                hi = hi.max(p);
            }
        }
    }
    // Check native metric charts and their baked scales before solving.
    // The writer repeats this check at the requested picture resolution.
    crate::glb::validate_labeled_materials(d, 128).map_err(|_| Refusal::Invalid)?;
    let mut min = lo.to_array().map(|x| (f64::from(x) * 1000.).floor() as i32);
    let mut max = hi.to_array().map(|x| (f64::from(x) * 1000.).ceil() as i32);
    for (_, b) in &source.envelopes {
        for k in 0..3 {
            min[k] = min[k].min(b.min()[k]);
            max[k] = max[k].max(b.max()[k]);
        }
    }
    BoxMm::new(min, max).map_err(|_| Refusal::Invalid)
}

/// Index zero is preferred. The one public axis is the index into the
/// supplied positions, so constraints can also relate different item kinds.
pub fn choices(
    source: Arc<Compiled>,
    offsets: Vec<[i32; 3]>,
) -> Result<Bouture<Placement>, Refusal> {
    if offsets.is_empty()
        || offsets.len() > 32
        || offsets
            .iter()
            .enumerate()
            .any(|(i, x)| offsets[..i].contains(x))
    {
        return Err(Refusal::Invalid);
    }
    let original = measure(&source)?;
    let bounds = offsets
        .iter()
        .map(|&v| translate(original, v))
        .collect::<Result<_, _>>()?;
    let model = ChoiceModel::new(vec![(0..offsets.len() as i32).collect()])?;
    Bouture::leaf(
        Arc::new(Placement {
            source,
            offsets,
            bounds,
        }),
        model,
        vec![0],
    )
}

fn fits(b: BoxMm, area: BoxMm, reserved: &[BoxMm]) -> bool {
    (0..3).all(|k| area.min()[k] <= b.min()[k] && b.max()[k] <= area.max()[k])
        && !reserved.iter().any(|r| r.overlaps(&b))
}

/// Keep all original item clauses. Add room and pairwise clearance clauses,
/// solve once, then independently check the admitted placements.
pub fn arrange(
    root: &str,
    template: &Bouture<Placement>,
    area: BoxMm,
    reserved: &[BoxMm],
    seed: u64,
    budget: Budget,
) -> Result<Arrangement, Refusal> {
    let mut plan = Bouture::compose(&[(root, template)])?;
    let items = plan
        .items()
        .map(|(path, p)| (path.to_owned(), p.bounds.clone()))
        .collect::<Vec<_>>();
    for (i, (name, bounds)) in items.iter().enumerate() {
        plan.require(&[(name, 0)], |v| {
            fits(bounds[v[0] as usize], area, reserved)
        })?;
        for (other, prior) in &items[..i] {
            plan.require(&[(name, 0), (other, 0)], |v| {
                !bounds[v[0] as usize].overlaps(&prior[v[1] as usize])
            })?;
        }
    }
    let solution = plan.solve(seed, budget)?;
    let mut instances = Vec::<Instance>::new();
    for (path, item, values) in solution.instances() {
        let offset_mm = item.offsets[values[0] as usize];
        let occupied = translate(measure(&item.source)?, offset_mm)?;
        if !fits(occupied, area, reserved)
            || instances.iter().any(|i| i.occupied.overlaps(&occupied))
        {
            return Err(Refusal::Unverified);
        }
        instances.push(Instance {
            path: path.to_owned(),
            source: item.source.clone(),
            offset_mm,
            occupied,
        });
    }
    let scene = assemble(&instances)?;
    Ok(Arrangement {
        scene,
        instances,
        witness: solution.witness().clone(),
    })
}

fn assemble(items: &[Instance]) -> Result<Compiled, Refusal> {
    let mut scene = Compiled {
        dressing: Dressing::default(),
        ids: vec![],
        envelopes: vec![],
    };
    let mut sources = Vec::new();
    for inst in items {
        let d = &mut scene.dressing;
        let delta = metres(inst.offset_mm);
        let source = &inst.source;
        // Only a second use of the very same source can share a part bank.
        let key = Arc::as_ptr(source);
        let base = match sources.iter().find(|&&(k, _)| k == key) {
            Some(&(_, base)) => base,
            None => {
                let base = d.append_bank(&source.dressing);
                sources.push((key, base));
                base
            }
        };
        let qualify = |id: &str| {
            let name = format!("{}/{id}", inst.path);
            if name.len() > 128 || id.is_empty() {
                return Err(Refusal::Invalid);
            }
            Ok(name)
        };
        for (s, id) in source.dressing.stands.iter().zip(&source.ids) {
            let mut placed = s.clone();
            placed.part += base;
            for spot in &mut placed.spots {
                spot.p += delta;
            }
            d.stands.push(placed);
            scene.ids.push(qualify(id)?);
        }
        for &(ref id, b) in &source.envelopes {
            scene
                .envelopes
                .push((qualify(id)?, translate(b, inst.offset_mm)?));
        }
        for mut lamp in source.dressing.lamps.iter().copied() {
            lamp.place += delta;
            lamp.room = lamp.room.map(|(lo, hi)| (lo + delta, hi + delta));
            d.lamps.push(lamp);
        }
        for mut beam in source.dressing.beams.iter().copied() {
            beam.place += delta;
            d.beams.push(beam);
        }
    }
    Ok(scene)
}
