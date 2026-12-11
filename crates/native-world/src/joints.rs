//! Fixture-level specification. IDs are resolved against validated scene/body
//! tables; Rapier handles never cross this boundary.
use super::{Error, Mode, ValidatedNode, invalid, present_array, present_value, vec3, within};
use rapier3d::prelude::*;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    #[default]
    Spherical,
    Revolute,
    Prismatic,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct JointSpec {
    pub(super) a: String,
    pub(super) b: String,
    #[serde(default)]
    kind: Kind,
    anchor_a: [f64; 3],
    anchor_b: [f64; 3],
    #[serde(default, deserialize_with = "present_array")]
    axis_a: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    axis_b: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    axis: Option<[f64; 3]>,
    /// Strict-format slider travel `[min, max]` (contains 0). Mechanisms use `options.limits`.
    #[serde(default, deserialize_with = "present_array")]
    limits: Option<[f64; 2]>,
    #[serde(default, deserialize_with = "present_value")]
    options: Option<Options>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Options {
    #[serde(default, deserialize_with = "present_array")]
    limits: Option<[f64; 2]>,
    #[serde(default, deserialize_with = "present_value")]
    motor: Option<Motor>,
    #[serde(default = "contacts_on")]
    contacts: bool,
}
fn contacts_on() -> bool {
    true
}

/// Values stay f64 at the fixture boundary. The free axis determines the SI
/// units: radians, rad/s, N·m (hinge) or metres, m/s, N (slider).
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
enum Motor {
    Velocity {
        velocity: f64,
        damping: f64,
        #[serde(default, deserialize_with = "present_value")]
        max_force: Option<f64>,
    },
    Position {
        position: f64,
        stiffness: f64,
        damping: f64,
        #[serde(default, deserialize_with = "present_value")]
        max_force: Option<f64>,
    },
}

fn unit(axis: Option<[f64; 3]>) -> Option<Vector> {
    let v = axis?;
    let norm = v.iter().map(|x| x * x).sum::<f64>().sqrt();
    (within(v, -1., 1.) && (norm - 1.).abs() <= 1e-4).then(|| vec3(v).normalize())
}

impl JointSpec {
    pub(super) fn has_motor(&self) -> bool {
        self.options.as_ref().is_some_and(|o| o.motor.is_some())
    }

    pub(super) fn prepare(
        &self,
        mechanisms: bool,
        nodes: &BTreeMap<&str, ValidatedNode<'_>>,
        bodies: &BTreeMap<&str, &Mode>,
    ) -> Result<GenericJoint, Error> {
        let kind = match self.kind {
            Kind::Spherical => "spherical",
            Kind::Revolute => "revolute",
            Kind::Prismatic => "prismatic",
        };
        let failure = || {
            invalid(format!(
                "Invalid native {kind} joint: {} to {}",
                self.a, self.b
            ))
        };
        let mode_a = *bodies.get(self.a.as_str()).ok_or_else(failure)?;
        let mode_b = *bodies.get(self.b.as_str()).ok_or_else(failure)?;
        if self.a == self.b
            || !within(self.anchor_a, -100., 100.)
            || !within(self.anchor_b, -100., 100.)
            || (!mechanisms && self.options.is_some())
            || (self.limits.is_some() && (mechanisms || self.kind != Kind::Prismatic))
        {
            return Err(failure());
        }
        let contacts = self.options.as_ref().is_none_or(|o| o.contacts);
        let (axis_a, axis_b, mask, dof) = match self.kind {
            Kind::Spherical => {
                if self.axis_a.is_some()
                    || self.axis_b.is_some()
                    || self.axis.is_some()
                    || self
                        .options
                        .as_ref()
                        .is_some_and(|o| o.limits.is_some() || o.motor.is_some())
                {
                    return Err(failure());
                }
                return Ok(*SphericalJointBuilder::new()
                    .local_anchor1(vec3(self.anchor_a))
                    .local_anchor2(vec3(self.anchor_b))
                    .contacts_enabled(contacts)
                    .build()
                    .data());
            }
            Kind::Revolute if self.axis.is_none() => (
                unit(self.axis_a).ok_or_else(failure)?,
                unit(self.axis_b).ok_or_else(failure)?,
                JointAxesMask::LOCKED_REVOLUTE_AXES,
                JointAxis::AngX,
            ),
            Kind::Prismatic if self.axis_a.is_none() && self.axis_b.is_none() => {
                let axis = unit(self.axis).ok_or_else(failure)?;
                (
                    axis,
                    axis,
                    JointAxesMask::LOCKED_PRISMATIC_AXES,
                    JointAxis::LinX,
                )
            }
            _ => return Err(failure()),
        };
        let a = nodes[self.a.as_str()].pose;
        let b = nodes[self.b.as_str()].pose;
        let anchor_a = a.translation + a.rotation * vec3(self.anchor_a);
        let anchor_b = b.translation + b.rotation * vec3(self.anchor_b);
        if (mode_a != &Mode::Dynamic && mode_b != &Mode::Dynamic)
            || (anchor_a - anchor_b).length() > 1e-3
            || (a.rotation * axis_a - b.rotation * axis_b).length() > 1e-4
        {
            return Err(failure());
        }
        if self.kind == Kind::Prismatic {
            // q and -q denote the same orientation. Comparing both distances
            // avoids losing small angles to an f32 dot-product rounding to 1.
            let (q, r) = (a.rotation, b.rotation);
            if (q - r).length().min((q + r).length()) > 1e-4 {
                return Err(failure());
            }
        }
        let mut data = GenericJointBuilder::new(mask)
            .local_anchor1(vec3(self.anchor_a))
            .local_anchor2(vec3(self.anchor_b))
            .local_axis1(axis_a)
            .local_axis2(axis_b)
            .contacts_enabled(contacts)
            .build();
        if self.kind == Kind::Prismatic && !mechanisms {
            // Strict passive slider (web contract): fixed guide, dynamic carriage,
            // and travel that contains the authored zero position.
            let [lo, hi] = self.limits.ok_or_else(failure)?;
            if mode_a != &Mode::Fixed
                || mode_b != &Mode::Dynamic
                || !within([lo, hi], -100., 100.)
                || lo > 0.
                || hi < 0.
                || hi - lo < 0.001
            {
                return Err(failure());
            }
            data.set_limits(JointAxis::LinX, [lo as f32, hi as f32]);
        }
        if mechanisms {
            // Endpoints may have a twist about their shared world axis. Zero
            // means the authored pose, not Rapier's arbitrary tangent basis.
            data.local_frame2.rotation =
                (b.rotation.inverse() * a.rotation * data.local_frame1.rotation).normalize();
        }
        if let Some(options) = &self.options {
            options.configure(&mut data, dof).ok_or_else(failure)?;
        }
        Ok(data)
    }
}

impl Options {
    fn configure(&self, joint: &mut GenericJoint, dof: JointAxis) -> Option<()> {
        // A quaternion encodes orientation, not a winding counter.
        let max_position = if dof == JointAxis::AngX {
            std::f64::consts::PI
        } else {
            1e4
        };
        if let Some([lo, hi]) = self.limits {
            if !within([lo, hi], -max_position, max_position) || lo > hi {
                return None;
            }
            joint.set_limits(dof, [lo as f32, hi as f32]);
        }
        if let Some(ref motor) = self.motor {
            motor.configure(joint, dof, max_position)?;
        }
        Some(())
    }
}

impl Motor {
    fn configure(&self, joint: &mut GenericJoint, dof: JointAxis, max_position: f64) -> Option<()> {
        // At the 60 Hz native tick, substep dt²·stiffness + dt·damping for a
        // positive gain must stay well above Rapier 0.36.1's reciprocal cutoff
        // (1e-20). A smaller gain is rejected, never turned into a rigid motor.
        let valid_gain = |g| g == 0. || (1e-9..=1e6).contains(&g);
        let (position, velocity, stiffness, damping, max_force) = match *self {
            Motor::Velocity {
                velocity,
                damping,
                max_force,
            } => (0., velocity, 0., damping, max_force),
            Motor::Position {
                position,
                stiffness,
                damping,
                max_force,
            } => (position, 0., stiffness, damping, max_force),
        };
        if !within([position], -max_position, max_position)
            || !within([velocity], -1e4, 1e4)
            || !valid_gain(stiffness)
            || !valid_gain(damping)
            || max_force.is_some_and(|force| !within([force], 0., 1e9))
        {
            return None;
        }
        // Do not install a zero-gain solver row: the force is exactly zero,
        // whereas Rapier's reciprocal of zero produces a hard constraint.
        if (stiffness != 0. || damping != 0.) && max_force != Some(0.) {
            joint.set_motor_model(dof, MotorModel::ForceBased);
            joint.set_motor(
                dof,
                position as f32,
                velocity as f32,
                stiffness as f32,
                damping as f32,
            );
            if let Some(force) = max_force {
                joint.set_motor_max_force(dof, force as f32);
            }
        }
        Some(())
    }
}
