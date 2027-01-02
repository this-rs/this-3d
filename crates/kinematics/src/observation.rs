//! Bounded inverse observation, independent of devices and renderers.
//!
//! A feature label is supplied by the observer; it is not person recognition.
//! These analytic pinhole hypotheses need calibrated views and known metric
//! scale. One view cannot establish depth. Reprojection is geometric evidence,
//! not permission, collision clearance, or physical validation.
//! Camera centers are in a shared world frame, in declared world units.
//! The returned hypothesis is in metres in that same frame's orientation.

use super::{
    COORDINATE_LIMIT, MIN_BONE_LENGTH, Quat, TwoBone, TwoBoneSolution, Vec3, add, conjugate, dot,
    length, rotate, scale, solve_two_bone, sub, unit,
};

/// At most two fitting views and this many independent verification views.
pub const MAX_HELD_OUT_VIEWS: usize = 32;

/// A revision's identity, supplied by the owner of the calibrated source.
/// The geometry routine checks consistency, not the authenticity of a digest.
pub type Revision = [u8; 32];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Camera {
    pub id: u64,
    pub calibration: Revision,
    pub frame: Revision,
    pub center_world_units: Vec3,
    /// Rotation from camera axes (+z forward) to world axes, xyzw.
    pub camera_to_world: Quat,
    pub focal_px: [f64; 2],
    pub principal_px: [f64; 2],
    /// None means scale is unobserved, not an implied one-metre unit.
    pub meters_per_world_unit: Option<f64>,
    /// Scalar reprojection uncertainty from the calibration, in pixels.
    pub calibration_sigma_px: f64,
}

/// Observation provenance class, declared by its host. The solver does not
/// authenticate a sensor or turn synthetic evidence into a field observation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObservationScope {
    Synthetic,
    NativeGenerated,
    ConsentedLocalSensor,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Observation {
    pub id: u64,
    pub provider: Revision,
    pub scope: ObservationScope,
    /// An externally provided feature label, not a guessed identity.
    pub feature: u64,
    pub clock: u64,
    pub time_ns: u64,
    pub camera: Camera,
    pub pixel: [f64; 2],
    pub sigma_px: f64,
    pub confidence: f64,
    pub visible: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub min_confidence: f64,
    /// Maximum measurement uncertainty. Calibration uncertainty is separate.
    pub max_sigma_px: f64,
    /// Maximum combined calibration and measurement uncertainty.
    pub max_combined_sigma_px: f64,
    pub max_residual_sigma: f64,
    /// Minimum squared sine of the intersection angle between the fitting rays.
    pub min_parallax2: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    Bounds,
    Unobserved,
    Calibration,
    Ambiguous,
    Timestamp,
    Feature,
    Frame,
    Scope,
    Duplicate,
    Depth,
    Residual,
    Unverified,
    Kinematics,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Fit,
    HeldOut,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reprojection {
    pub observation: u64,
    pub provider: Revision,
    pub scope: ObservationScope,
    pub camera: u64,
    pub calibration: Revision,
    pub role: Role,
    pub observed_px: [f64; 2],
    pub projected_px: [f64; 2],
    pub residual_px: f64,
    pub combined_sigma_px: f64,
}

/// Created only by reconstruction; callers can inspect, not fabricate this
/// proof type through its public fields. The receipt is scoped to the passed
/// observations and bounds, not a calibrated device's real-world accuracy.
#[derive(Debug, Clone, PartialEq)]
pub struct Hypothesis {
    position_m: Vec3,
    feature: u64,
    clock: u64,
    time_ns: u64,
    frame: Revision,
    scope: ObservationScope,
    bounds: Bounds,
    parallax2: f64,
    ray_separation_m: f64,
    reprojections: Vec<Reprojection>,
}

impl Hypothesis {
    pub fn position_m(&self) -> Vec3 {
        self.position_m
    }
    pub fn feature(&self) -> u64 {
        self.feature
    }
    pub fn clock(&self) -> u64 {
        self.clock
    }
    pub fn time_ns(&self) -> u64 {
        self.time_ns
    }
    pub fn frame(&self) -> Revision {
        self.frame
    }
    pub fn scope(&self) -> ObservationScope {
        self.scope
    }
    pub fn bounds(&self) -> Bounds {
        self.bounds
    }
    pub fn parallax2(&self) -> f64 {
        self.parallax2
    }
    pub fn ray_separation_m(&self) -> f64 {
        self.ray_separation_m
    }
    pub fn reprojections(&self) -> &[Reprojection] {
        &self.reprojections
    }
    pub fn independently_reprojected(&self) -> bool {
        self.reprojections.iter().any(|r| r.role == Role::HeldOut)
    }
}

fn finite_bounded(v: f64) -> bool {
    v.is_finite() && v.abs() <= COORDINATE_LIMIT
}
fn positive_bounded(v: f64) -> bool {
    finite_bounded(v) && v > 0.0
}
fn valid_rotation(q: Quat) -> bool {
    q.iter().all(|v| v.is_finite()) && (q.iter().map(|v| v * v).sum::<f64>() - 1.0).abs() <= 1e-10
}
fn valid_bounds(b: Bounds) -> bool {
    (0.0..=1.0).contains(&b.min_confidence)
        && positive_bounded(b.max_sigma_px)
        && positive_bounded(b.max_combined_sigma_px)
        && b.max_sigma_px <= b.max_combined_sigma_px
        && positive_bounded(b.max_residual_sigma)
        && b.min_parallax2.is_finite()
        && b.min_parallax2 > 0.0
        && b.min_parallax2 <= 1.0
}
fn combined(o: &Observation) -> f64 {
    o.sigma_px.hypot(o.camera.calibration_sigma_px)
}
fn check(o: &Observation, b: Bounds) -> Result<(), Refusal> {
    if !o.visible
        || !o.confidence.is_finite()
        || o.confidence < b.min_confidence
        || o.confidence > 1.0
        || !positive_bounded(o.sigma_px)
        || o.sigma_px > b.max_sigma_px
    {
        return Err(Refusal::Unobserved);
    }
    let c = &o.camera;
    if o.id == 0
        || o.feature == 0
        || o.clock == 0
        || o.provider == [0; 32]
        || c.id == 0
        || c.calibration == [0; 32]
        || c.frame == [0; 32]
        || !c.center_world_units.iter().all(|v| finite_bounded(*v))
        || !valid_rotation(c.camera_to_world)
        || !c.focal_px.iter().all(|v| positive_bounded(*v))
        || !c
            .principal_px
            .iter()
            .chain(o.pixel.iter())
            .all(|v| finite_bounded(*v))
        || !c.meters_per_world_unit.is_some_and(positive_bounded)
        || !finite_bounded(c.calibration_sigma_px)
        || c.calibration_sigma_px < 0.0
        || !combined(o).is_finite()
        || combined(o) > b.max_combined_sigma_px
        || !center(c)?.iter().all(|v| finite_bounded(*v))
    {
        return Err(Refusal::Calibration);
    }
    Ok(())
}
fn center(c: &Camera) -> Result<Vec3, Refusal> {
    Ok(scale(
        c.center_world_units,
        c.meters_per_world_unit.ok_or(Refusal::Calibration)?,
    ))
}
fn ray(o: &Observation) -> Result<Vec3, Refusal> {
    let c = &o.camera;
    let v = [
        (o.pixel[0] - c.principal_px[0]) / c.focal_px[0],
        (o.pixel[1] - c.principal_px[1]) / c.focal_px[1],
        1.0,
    ];
    if !v.iter().all(|x| finite_bounded(*x)) {
        return Err(Refusal::Calibration);
    }
    Ok(rotate(c.camera_to_world, unit(v)))
}
fn projection(o: &Observation, p: Vec3, role: Role, b: Bounds) -> Result<Reprojection, Refusal> {
    let c = &o.camera;
    let q = rotate(conjugate(c.camera_to_world), sub(p, center(c)?));
    if q[2] <= MIN_BONE_LENGTH {
        return Err(Refusal::Depth);
    }
    let pixel = [
        c.principal_px[0] + c.focal_px[0] * q[0] / q[2],
        c.principal_px[1] + c.focal_px[1] * q[1] / q[2],
    ];
    if !pixel.iter().all(|v| finite_bounded(*v)) {
        return Err(Refusal::Calibration);
    }
    let residual = (pixel[0] - o.pixel[0]).hypot(pixel[1] - o.pixel[1]);
    let sigma = combined(o);
    if !residual.is_finite() || residual > b.max_residual_sigma * sigma {
        return Err(Refusal::Residual);
    }
    Ok(Reprojection {
        observation: o.id,
        provider: o.provider,
        scope: o.scope,
        camera: c.id,
        calibration: c.calibration,
        role,
        observed_px: o.pixel,
        projected_px: pixel,
        residual_px: residual,
        combined_sigma_px: sigma,
    })
}

/// Fit only the specified pair; independently reproject any additional views.
/// No observations are inferred; the caller explicitly chooses the fitting
/// pair before validation. Fewer than two views, or a degenerate pair, refuse.
///
/// All observations must describe one feature at the same clock tick in one
/// calibrated frame. Each camera, observation and center must be distinct.
/// A fit-only result is not independently verified.
pub fn reconstruct(
    fit: &[Observation],
    held_out: &[Observation],
    bounds: Bounds,
) -> Result<Hypothesis, Refusal> {
    if !valid_bounds(bounds) || fit.len() > 2 || held_out.len() > MAX_HELD_OUT_VIEWS {
        return Err(Refusal::Bounds);
    }
    if fit.len() < 2 {
        return Err(Refusal::Ambiguous);
    }
    let first = &fit[0];
    let all: Vec<_> = fit.iter().chain(held_out).collect();
    for (i, o) in all.iter().enumerate() {
        check(o, bounds)?;
        if o.clock != first.clock || o.time_ns != first.time_ns {
            return Err(Refusal::Timestamp);
        }
        if o.feature != first.feature {
            return Err(Refusal::Feature);
        }
        if o.scope != first.scope {
            return Err(Refusal::Scope);
        }
        if o.camera.frame != first.camera.frame
            || o.camera.meters_per_world_unit != first.camera.meters_per_world_unit
        {
            return Err(Refusal::Frame);
        }
        for earlier in &all[..i] {
            if o.id == earlier.id || o.camera.id == earlier.camera.id {
                return Err(Refusal::Duplicate);
            }
            if length(sub(center(&o.camera)?, center(&earlier.camera)?)) <= MIN_BONE_LENGTH {
                return Err(Refusal::Ambiguous);
            }
        }
    }
    let x = &fit[0];
    let y = &fit[1];
    let p = ray(x)?;
    let q = ray(y)?;
    let cx = center(&x.camera)?;
    let cy = center(&y.camera)?;
    let w = sub(cx, cy);
    let b = dot(p, q).clamp(-1.0, 1.0);
    let parallax2 = 1.0 - b * b;
    if parallax2 < bounds.min_parallax2 {
        return Err(Refusal::Ambiguous);
    }
    let t = (b * dot(q, w) - dot(p, w)) / parallax2;
    let z = (dot(q, w) - b * dot(p, w)) / parallax2;
    if t <= MIN_BONE_LENGTH || z <= MIN_BONE_LENGTH {
        return Err(Refusal::Depth);
    }
    let a = add(cx, scale(p, t));
    let c = add(cy, scale(q, z));
    let position = scale(add(a, c), 0.5);
    if !position.iter().all(|v| finite_bounded(*v)) {
        return Err(Refusal::Calibration);
    }
    let mut reprojections = Vec::with_capacity(all.len());
    for (i, o) in all.into_iter().enumerate() {
        reprojections.push(projection(
            o,
            position,
            if i < 2 { Role::Fit } else { Role::HeldOut },
            bounds,
        )?);
    }
    Ok(Hypothesis {
        position_m: position,
        feature: first.feature,
        clock: first.clock,
        time_ns: first.time_ns,
        frame: first.camera.frame,
        scope: first.scope,
        bounds,
        parallax2,
        ray_separation_m: length(sub(a, c)),
        reprojections,
    })
}

/// Transform the observed segment directions into a known target pose frame.
/// The existing two-bone solver owns geometry, limits, and native rotations.
/// The source hypotheses must all have independent geometric reprojections.
/// No collision, balance, gesture semantics, anatomical or actuator proof
/// follows from this result.
pub fn retarget_two_bone(
    source: [&Hypothesis; 3],
    source_to_target: Quat,
    mut target: TwoBone,
) -> Result<TwoBoneSolution, Refusal> {
    let [a, b, c] = source;
    if !valid_rotation(source_to_target) {
        return Err(Refusal::Calibration);
    }
    if source.iter().any(|h| !h.independently_reprojected()) {
        return Err(Refusal::Unverified);
    }
    if source.iter().any(|h| h.scope != a.scope) {
        return Err(Refusal::Scope);
    }
    if source.iter().any(|h| h.frame != a.frame) {
        return Err(Refusal::Frame);
    }
    if source
        .iter()
        .any(|h| h.clock != a.clock || h.time_ns != a.time_ns)
    {
        return Err(Refusal::Timestamp);
    }
    if a.feature == b.feature || a.feature == c.feature || b.feature == c.feature {
        return Err(Refusal::Feature);
    }
    let ab = sub(b.position_m, a.position_m);
    let bc = sub(c.position_m, b.position_m);
    let la = length(sub(target.mid, target.root));
    let lb = length(sub(target.tip, target.mid));
    if target.weight != 1.0
        || ![length(ab), length(bc), la, lb]
            .into_iter()
            .all(|v| v.is_finite() && v > MIN_BONE_LENGTH)
    {
        return Err(Refusal::Kinematics);
    }
    let upper = rotate(source_to_target, scale(unit(ab), la));
    let lower = rotate(source_to_target, scale(unit(bc), lb));
    target.target = add(add(target.root, upper), lower);
    target.pole = Some(upper);
    let solution = solve_two_bone(&target).map_err(|_| Refusal::Kinematics)?;
    if !solution.reached
        || length(sub(solution.mid, add(target.root, upper))) > 1e-8 * (la + lb).max(1.0)
        || length(sub(solution.tip, target.target)) > 1e-8 * (la + lb).max(1.0)
    {
        return Err(Refusal::Kinematics);
    }
    Ok(solution)
}
