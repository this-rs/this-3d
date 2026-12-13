use crate::{
    certificate::{self, Fields},
    projection::{self, SolveWork},
    *,
};
/// Produce and commit one momentum candidate on the immutable source geometry.
/// No physical clock or interface is advanced. Failure preserves all output bits.
pub fn prepare_planar_momentum_stage(
    g: &PlanarSlab<'_>,
    input: MomentumAtGeometry<'_>,
    force: FaceAcceleration<'_>,
    dt: f64,
    out: MomentumStageOutput<'_>,
    workspace: &mut [f64],
    options: StageOptions,
) -> Result<(), Error> {
    let f = g.face_count();
    let p = g.cell_count();
    if input.geometry_epoch != g.spec.geometry_epoch
        || force.geometry_epoch != g.spec.geometry_epoch
        || input.source_revision != force.source_revision
    {
        return Err(Error::Epoch);
    }
    if [
        input.momentum.len(),
        force.values.len(),
        out.momentum.len(),
        out.velocity.len(),
        out.body_impulse.len(),
        out.pressure_impulse.len(),
        out.wall_impulse.len(),
        out.atmosphere_impulse.len(),
        out.impulse_upper.len(),
    ]
    .iter()
    .any(|&n| n != f)
        || [
            out.lambda.len(),
            out.pressure_pa.len(),
            out.volume_upper.len(),
            out.conversion_upper.len(),
        ]
        .iter()
        .any(|&n| n != p)
        || workspace.len() != g.workspace_len()?
    {
        return Err(Error::Length);
    }
    if !(1.0 / 1048576.0..=1.0).contains(&dt)
        || !options.atmosphere.is_finite()
        || options.atmosphere.abs() > 1048576.0
        || options.max_iterations == 0
        || options.max_iterations > 2000
    {
        return Err(Error::Input);
    }
    checked(options.atmosphere)?;
    for i in 0..f {
        checked(input.momentum[i])?;
        checked(force.values[i])?;
        if g.face(i)?.kind == FaceKind::Wall && input.momentum[i] != 0.0 {
            return Err(Error::Input);
        }
    }
    let (star, w) = workspace.split_at_mut(f);
    let (j, w) = w.split_at_mut(f);
    let (u, w) = w.split_at_mut(f);
    let (body, w) = w.split_at_mut(f);
    let (pressure, w) = w.split_at_mut(f);
    let (wall, w) = w.split_at_mut(f);
    let (atmosphere, w) = w.split_at_mut(f);
    let (local, w) = w.split_at_mut(f);
    let (lambda, w) = w.split_at_mut(p);
    let (pa, w) = w.split_at_mut(p);
    let (volume, w) = w.split_at_mut(p);
    let (rhs, w) = w.split_at_mut(p);
    let (r, w) = w.split_at_mut(p);
    let (z, w) = w.split_at_mut(p);
    let (d, w) = w.split_at_mut(p);
    let (ad, w) = w.split_at_mut(p);
    let (diag, w) = w.split_at_mut(p);
    let (tmp, conversion) = w.split_at_mut(p);
    for i in 0..f {
        let m = g.face(i)?.mass;
        body[i] = checked(checked(dt * m)? * force.values[i])?;
        star[i] = checked(checked(input.momentum[i] + body[i])? / m)?;
    }
    fault(options.fault, Fault::AfterForce)?;
    let iterations = projection::solve(
        g,
        star,
        lambda,
        u,
        dt,
        options.max_iterations,
        SolveWork {
            rhs,
            r,
            z,
            d,
            ad,
            diag,
            tmp,
        },
    )?;
    fault(options.fault, Fault::AfterSolve)?;
    projection::correct(g, star, lambda, u)?;
    for i in 0..f {
        j[i] = checked(g.face(i)?.mass * u[i])?;
    }
    fault(options.fault, Fault::AfterCorrection)?;
    let datum = checked(dt * options.atmosphere)?;
    for c in 0..p {
        pa[c] = checked(options.atmosphere + checked(lambda[c] / dt)?)?;
    }
    for i in 0..f {
        let x = g.face(i)?;
        pressure[i] = match x.kind {
            FaceKind::Wall => checked(
                checked(-lambda[x.right.ok_or(Error::Geometry)?] - datum)? * (x.sign * x.aperture),
            )?,
            FaceKind::Surface => checked(
                checked(lambda[x.left.ok_or(Error::Geometry)?] + datum)? * (x.sign * x.aperture),
            )?,
            _ => x.bt(lambda)?,
        };
        atmosphere[i] = if x.kind == FaceKind::Surface {
            checked(-x.sign * checked(x.aperture * datum)?)?
        } else {
            0.0
        };
        wall[i] = if x.kind == FaceKind::Wall {
            checked(-body[i] - pressure[i])?
        } else {
            0.0
        };
    }
    fault(options.fault, Fault::AfterPressure)?;
    let mut report = MomentumStageReport {
        geometry_epoch: input.geometry_epoch,
        source_revision: input.source_revision,
        impulse_interval_dt: dt,
        iterations,
        ..MomentumStageReport::default()
    };
    certificate::certify(
        g,
        Fields {
            input: input.momentum,
            acceleration: force.values,
            star,
            j,
            u,
            body,
            pressure,
            wall,
            atmosphere,
            lambda,
            pa,
        },
        dt,
        options.atmosphere,
        local,
        volume,
        conversion,
        &mut report,
    )?;
    fault(options.fault, Fault::AfterCertificate)?;
    fault(options.fault, Fault::BeforeCommit)?;
    out.momentum.copy_from_slice(j);
    out.velocity.copy_from_slice(u);
    out.body_impulse.copy_from_slice(body);
    out.pressure_impulse.copy_from_slice(pressure);
    out.wall_impulse.copy_from_slice(wall);
    out.atmosphere_impulse.copy_from_slice(atmosphere);
    out.impulse_upper.copy_from_slice(local);
    out.lambda.copy_from_slice(lambda);
    out.pressure_pa.copy_from_slice(pa);
    out.volume_upper.copy_from_slice(volume);
    out.conversion_upper.copy_from_slice(conversion);
    *out.report = report;
    Ok(())
}
