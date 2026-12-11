// Closed-form load checks. Nothing here touches Rapier: a failed check does not
// break anything in the simulation, the host decides what happens.
// beamCheck and columnCheck are ports of obrain-demo/app/world/laws.js.
// shearCheck and pinShearCheck have no counterpart there.
// Units: metres, kg, newtons; strengths in MPa, Young's modulus in GPa.

export const G = 9.81;

function positive(values, what) {
  if (!Array.isArray(values) || !values.every(v => Number.isFinite(v) && v > 0))
    throw new TypeError('Expected positive finite ' + what);
}
function nonNegative(value, what) {
  if (!Number.isFinite(value) || value < 0) throw new TypeError('Expected a non-negative finite ' + what);
}

// Simply supported rectangular beam: self weight spread over the span plus a
// point load (kg) at mid span. A material without `flexion` cannot bear.
export function beamCheck(material, [span, width, height], load = 0) {
  positive([span, width, height, material?.rho], 'span, width, height and density');
  nonNegative(load, 'load');
  const weight = material.rho * span * width * height * G;
  const moment = weight * span / 8 + load * G * span / 4;
  const stress = moment / (width * height * height / 6) / 1e6;
  const strength = material.flexion ?? 0;
  return {ok: stress <= strength, stress, strength};
}

// Square post loaded on top (kg): crushing or Euler buckling, whichever is
// lower. Pinned-pinned ends (effective length = height), own weight ignored.
export function columnCheck(material, [side, height], load) {
  positive([side, height], 'side and height');
  nonNegative(load, 'load');
  const force = load * G;
  const crush = (material?.compression ?? 0) * 1e6 * side * side;
  const buckle = Math.PI ** 2 * (material?.E ?? 0) * 1e9 * side ** 4 / 12 / height ** 2;
  const limit = Math.min(crush, buckle);
  return {ok: force <= limit, force, limit, mode: crush < buckle ? 'crushing' : 'buckling'};
}

// Transverse shear in the same beam as beamCheck. The largest shear force is at
// the supports, V = (weight + load) / 2; for a rectangle tau_max = 3V / 2A.
export function shearCheck(material, [span, width, height], load = 0) {
  positive([span, width, height, material?.rho], 'span, width, height and density');
  positive([material.shear], 'shear strength');
  nonNegative(load, 'load');
  const force = (material.rho * span * width * height + load) * G / 2;
  const stress = 1.5 * force / (width * height) / 1e6;
  return {ok: stress <= material.shear, force, stress, strength: material.shear};
}

// A round pin carrying `force` newtons across `planes` shear planes (1 or 2).
export function pinShearCheck(material, diameter, force, planes = 1) {
  positive([diameter, material?.shear], 'pin diameter and shear strength');
  nonNegative(force, 'force');
  if (planes !== 1 && planes !== 2) throw new RangeError('planes must be 1 or 2');
  const stress = force / (planes * Math.PI * diameter ** 2 / 4) / 1e6;
  return {ok: stress <= material.shear, stress, strength: material.shear};
}
