// The joint target of the fluid lot: a tilted tray fed along its uphill edge, with a geometric opening in its
// downhill edge and a porous coupon lying on it. A thin film and a porous coupon exchange volume through a
// coupling port. Shared by the tests, the study, the bench and the installed-consumer fixture.
import {createCouplingPort} from '../src/coupling-port.js';
import {capillaryUptake,couponFootprint,porousCouponSide,thinFilmSide} from '../src/coupling-sides.js';
import {POROUS_FORMAT} from '../src/porous-coupon.js';

export const VOLUME={name:'liquid volume',unit:'m³'};
export const TRAY=Object.freeze({length:.6,width:.3,slope:10*Math.PI/180,kinematicViscosity:1e-4,density:1200,inflow:1e-6,
  outlet:Object.freeze({from:.1,to:.2}),coupon:Object.freeze({x:Object.freeze([.25,.35]),y:Object.freeze([.1,.2]),thickness:2e-3,porosity:.5,permeability:1e-12,suction:3000})});

/**
 * `closure`: 'front', 'linear' or 'brooks-corey'. `outlet: false` closes the opening (or `{from, to}` moves it);
 * `permeability: 0` seals the coupon and `suction: 0` leaves it undriven; `gravity: 0` stops the film; `law` replaces the uptake law (to invert a convention); `rectangle` moves
 * the coupon off the cell boundaries; `thickness` starts the tray wet; `filmStride` steps the film every so many
 * fine ticks, the coupon stepping at each.
 */
export function trayRecipe({nx=24,ny=12,dt=.1,closure='front',layers=16,outlet=true,permeability=TRAY.coupon.permeability,suction=TRAY.coupon.suction,gravity=9.81,inflow=TRAY.inflow,
  thickness=0,rectangle={x:[...TRAY.coupon.x],y:[...TRAY.coupon.y]},law=capillaryUptake(),filmStride=1,options}={}){
  const film={nx,ny,length:TRAY.length,width:TRAY.width,slope:TRAY.slope,gravity,viscosity:TRAY.kinematicViscosity,thickness,
    ...(inflow>0?{inflow}:{}),...(outlet===true?{outlet:{...TRAY.outlet}}:outlet?{outlet}:{})};
  const filmSide=thinFilmSide(film,{period:dt*filmStride});
  const footprint=couponFootprint({nx,ny,dx:TRAY.length/nx,dy:TRAY.width/ny},rectangle);
  const {porosity}=TRAY.coupon;
  const spec={format:POROUS_FORMAT,areas:footprint.areas,thickness:TRAY.coupon.thickness,porosity,permeability,viscosity:TRAY.kinematicViscosity*TRAY.density,
    closure:closure==='front'?{kind:'front',suction}:closure==='linear'?{kind:'linear',suction,layers}:{kind:'brooks-corey',entry:suction,lambda:2,layers}};
  const couponSide=porousCouponSide(spec,{period:dt,cells:footprint.cells});
  const port=createCouplingPort({dt,quantity:VOLUME,sides:[filmSide,couponSide],law},options);
  const area=(rectangle.x[1]-rectangle.x[0])*(rectangle.y[1]-rectangle.y[0]);
  return {port,film,filmSide,couponSide,spec,footprint,law,nx,ny,dt,
    capacity:porosity*TRAY.coupon.thickness*area,
    /** Thickness of a uniform film carrying the inflow down the slope. */
    nusselt:Math.cbrt(3*TRAY.kinematicViscosity*inflow/(gravity*Math.sin(TRAY.slope)*TRAY.width)),
    /** Washburn: seconds for the front to cross the coupon under a face that stays wet. */
    saturationTime:TRAY.coupon.thickness**2*TRAY.kinematicViscosity*TRAY.density*porosity/(2*permeability*suction)};
}

/** Where the liquid is, in m³: on the tray at the start and now, in the coupon, gone through the opening, come in; and what is unaccounted for. */
export function trayBalance(port){
  const [film,coupon]=port.report().sides;
  const contained=film.measure.volume, absorbed=coupon.measure.stored, exited=film.measure.left, entered=film.measure.entered, initial=film.measure.initial;
  return {time:port.time,initial,contained,absorbed,exited,entered,error:contained+absorbed+exited-entered-initial,residual:[film.worstResidual,coupon.worstResidual]};
}
