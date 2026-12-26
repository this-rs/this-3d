// Simply supported Euler–Bernoulli beam. Keep the signs and floating-point
// operations in step with src/structures/beam.rs. See docs/beam-response.md.
const positive = x => Number.isFinite(x) && x>0;
const inSpan = (x,l) => Number.isFinite(x) && x>=0 && x<=l;
const requireRange = ok => { if (!ok) throw new RangeError('NumericalRange'); };

class Sum {
  constructor(value) { this.value=value; this.tail=0; }
  add(x) {
    const t=this.value+x;
    this.tail += Math.abs(this.value)>=Math.abs(x) ? (this.value-t)+x : (x-t)+this.value;
    this.value=t;
  }
  total() { return this.value+this.tail; }
}

function span(beam,loads,youngPa) {
  const {spanM:l, widthM, heightM, densityKgM3} = beam ?? {};
  if (![l,widthM,heightM].every(positive)) throw new RangeError('InvalidGeometry');
  if (!positive(densityKgM3)) throw new RangeError('InvalidMaterial');
  const area=widthM*heightM, weight=densityKgM3*l*area*9.81;
  requireRange(positive(area) && positive(weight));
  if (!positive(youngPa)) throw new RangeError('InvalidMaterial');
  if (!Array.isArray(loads)) throw new RangeError('InvalidLoad');
  for (const load of loads) {
    if (!inSpan(load?.positionM,l) || !Number.isFinite(load.forceN) || load.forceN<0) throw new RangeError('InvalidLoad');
  }
  const slender=l/heightM, compliance=12*slender*slender/(youngPa*area);
  requireRange(positive(compliance));

  function section(x) {
    const t=x/l, r=(l-x)/l, u=t*r;
    const left=new Sum(weight*((r-t)/2)), right=new Sum(left.value);
    const moment=new Sum(weight*(u/2)), deflection=new Sum(weight*(u*(1+u)/24));
    const slope=new Sum(weight*((r-t)*(1+2*u)/24));
    for (const {positionM:p,forceN:force} of loads) {
      if (p===0 || p===l) continue;
      const a=p/l, b=(l-p)/l;
      left.add(force*(x<=p ? b : -a));
      right.add(force*(x<p ? b : -a));
      const near=x<=p ? t:a, far=x<=p ? b:r, arm=near*far;
      const shape=2*arm+(Math.abs(x-p)/l)*(1+near+far);
      moment.add(force*arm);
      deflection.add(force*(arm*shape/6));
      slope.add(force*(x<=p ? b*(a*(1+b)-3*t*t)/6 : -a*(b*(1+a)-3*r*r)/6));
    }
    const result={
      shearLeftN:x===0 ? 0:left.total(), shearRightN:x===l ? 0:right.total(),
      momentNm:moment.total()*l, deflectionM:deflection.total()*compliance*l,
      slope:slope.total()*compliance,
    };
    requireRange(Object.values(result).every(Number.isFinite) &&
        (x===0 || x===l || (positive(result.momentNm) && positive(result.deflectionM))));
    return result;
  }

  // The right shear and the slope decrease. The upper bound also captures a
  // maximum at a jump of shear, for which a zero need not exist.
  function peak(derivative) {
    let lo=0, hi=l;
    for (;;) {
      const x=lo+(hi-lo)*.5;
      if (x===lo || x===hi) break;
      const d=section(x)[derivative];
      if (d>0) lo=x;
      else if (d<0) hi=x;
      else { hi=x; break; }
    }
    requireRange(hi!==l);
    return [hi,section(hi)];
  }
  return {l,area,section,peak};
}

/** Section at xM metres from the left support. Shear outside the span is zero. */
export function beamSection(beam,loads,youngPa,xM) {
  const {l,section}=span(beam,loads,youngPa);
  if (!inSpan(xM,l)) throw new RangeError('InvalidGeometry');
  return section(xM);
}

/** Simply supported beam under its own weight and downward point loads. */
export function beamResponse(beam,loads,youngPa) {
  const {l,area,section,peak}=span(beam,loads,youngPa);
  const left=new Sum(section(0).shearRightN), right=new Sum(-section(l).shearLeftN);
  const peakShearN=Math.max(left.total(),right.total());
  for (const {positionM:p,forceN:force} of loads) {
    if (p===0) left.add(force);
    if (p===l) right.add(force);
  }
  const [peakMomentAtM,bending]=peak('shearRightN');
  const [peakDeflectionAtM,elastic]=peak('slope');
  const peakShearStressPa=1.5*(peakShearN/area);
  const peakBendingStressPa=bending.momentNm/(area*beam.heightM/6);
  requireRange([left.total(),right.total(),peakShearStressPa,peakBendingStressPa].every(positive));
  return {
    leftReactionN:left.total(), rightReactionN:right.total(), peakShearN, peakShearStressPa,
    peakMomentNm:bending.momentNm, peakMomentAtM, peakBendingStressPa,
    peakDeflectionM:elastic.deflectionM, peakDeflectionAtM,
  };
}
