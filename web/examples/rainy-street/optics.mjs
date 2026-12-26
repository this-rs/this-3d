// Distances in metres, sensor width in metres. Match the 16:9 camera projection.
export const optics={near:.06,far:145,vertical:46,width:.036,aperture:1.9};
const focal=optics.width*9/32/Math.tan(optics.vertical*Math.PI/360);

// Thin-lens circle of confusion radius at infinity, in fractions of frame width.
// Multiply by abs(1 - focus / objectDistance) for a finite depth.
export function infinityRadius(focus){
  return focal*focal/(2*optics.width*optics.aperture*(focus-focal));
}

// Pull focus in dioptres after the blade passes and back as rain collects.
export function focusAfterSweep(elapsed) {
  function ramp(a,b) {
    const x=Math.min(1,Math.max(0,(elapsed-a)/(b-a)));
    return x*x*(3-2*x);
  }
  const away=ramp(.72,1.55)*(1-ramp(2.84,4.91));
  return 1/((1-away)/1.45+away/6.4);
}

// One inverse-depth surface for the incident ray and the defocus pass.
// A point on the windscreen is D * vec3(u,1) / f(u). Its surface normal
// is proportional to (df/du, f - u dot df/du). Screen Y points down.
const gate=2*Math.tan(optics.vertical*Math.PI/360);
export const windshieldOptics=/* glsl */ `
const vec2 sensor=vec2(${gate*16/9},${gate});
const float tiltY=-1.145;
const float crown=.078;
const float glassDistance=1.455;
float windshieldInvZ(vec2 uv){
 vec2 u=(uv-.5)*sensor;
 return (1.+tiltY*u.y+crown*u.x*u.x)/glassDistance;
}
vec3 windshieldNormal(vec2 uv){
 float x=(uv.x-.5)*sensor.x;
 return normalize(vec3(2.*crown*x,tiltY,1.-crown*x*x));
}
`;
