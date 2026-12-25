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
