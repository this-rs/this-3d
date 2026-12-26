import test from 'node:test';
import {equal, ok, throws} from 'node:assert/strict';
import {beamResponse, beamSection} from '@this-rs/3d/structures';

const beam={spanM:2,widthM:.1,heightM:.2,densityKgM3:700}, young=11e9;
const load=(positionM,forceN)=>({positionM,forceN});
const close=(a,b)=>ok(Math.abs(a-b)<=1e-14+1e-12*Math.abs(b),a+' versus '+b);

test('the 2 m beam recovers closed-form midspan and support values',()=>{
  const center=beamResponse(beam,[load(1,981)],young);
  close(center.leftReactionN,627.84);
  close(center.rightReactionN,627.84);
  close(center.peakMomentNm,559.17);
  close(center.peakBendingStressPa,838755);
  close(center.peakShearStressPa,47088);
  close(center.peakDeflectionAtM,1);
  const ei=young*.1*.2**3/12;
  close(center.peakDeflectionM,(5*274.68/384+981/48)*8/ei);
});

test('bending peaks on a shear jump or between loads, slope vanishes at maximum sag',()=>{
  const loads=[load(.5,400),load(.5,581)];
  const result=beamResponse(beam,loads,young);
  close(result.leftReactionN,873.09);
  close(result.rightReactionN,382.59);
  equal(result.peakMomentAtM,.5);
  close(result.peakMomentNm,419.3775);
  const cut=beamSection(beam,loads,young,.5);
  close(cut.shearLeftN-cut.shearRightN,981);
  ok(cut.shearLeftN>0 && cut.shearRightN<0);
  const peak=beamSection(beam,loads,young,result.peakDeflectionAtM);
  close(peak.slope,0);
  ok(peak.deflectionM>cut.deflectionM);
  close(beamResponse(beam,[load(.5,10)],young).peakMomentAtM,1-5/274.68);
});

test('reflection swaps supports, reverses shear and preserves elastic displacement',()=>{
  const loads=[load(1.7,305),load(.32,18),load(1.26,75),load(0,51)];
  const mirror=loads.map(({positionM,forceN})=>load(2-positionM,forceN));
  const a=beamResponse(beam,loads,young), b=beamResponse(beam,mirror,young);
  close(a.leftReactionN,b.rightReactionN);
  close(a.rightReactionN,b.leftReactionN);
  close(a.leftReactionN+a.rightReactionN,274.68+305+18+75+51);
  close(2*a.rightReactionN,274.68+1.7*305+.32*18+1.26*75);
  close(a.peakDeflectionAtM+b.peakDeflectionAtM,2);
  close(a.peakMomentAtM+b.peakMomentAtM,2);
  for (const x of [0,.32,.5,.75,1,1.26,1.7,2]) {
    const cut=beamSection(beam,loads,young,x), reversed=beamSection(beam,mirror,young,2-x);
    close(cut.shearLeftN,-reversed.shearRightN);
    close(cut.slope,-reversed.slope);
    close(cut.deflectionM,reversed.deflectionM);
    close(cut.momentNm,reversed.momentNm);
  }
});

test('beam diagnostics reject invalid offsets, forces, dimensions and moduli',()=>{
  for (const point of [load(.1,-2),load(-.01,0),load(2.1,1),load(NaN,1),null]) {
    throws(()=>beamResponse(beam,[point],young),/InvalidLoad/);
  }
  throws(()=>beamResponse({...beam,heightM:0},[],young),/InvalidGeometry/);
  throws(()=>beamSection(beam,[],young,2.1),/InvalidGeometry/);
  throws(()=>beamResponse(beam,[],0),/InvalidMaterial/);
  throws(()=>beamResponse(beam,[],Number.MIN_VALUE),/NumericalRange/);
});
