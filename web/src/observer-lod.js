// Art-direction presets, not measurements of animal eyesight. Reach is
// relative to the existing screen-space error budget. The aircraft keeps
// a wider cone ahead and retains distant relief on approach.
const presets={
  human:{reach:1.08,peripheral:.68,inner:9,outer:43,range:105},
  eagle:{reach:2.4,peripheral:.81,inner:12,outer:45,range:650},
  plane:{reach:1.52,peripheral:.7,inner:23,outer:54,range:2600},
  cat:{reach:.8,peripheral:.48,inner:13,outer:52,range:34},
};
const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t);

// Evaluate the angular size of an entire bound. A tree with its centre
// outside the cone can still have foliage crossing the line of sight.
// The focus is supplied in normalised device coordinates, with +Y up.
export function createObserverLod(camera,{profile='human',focusX=0,focusY=0}={}) {
  if(!Object.hasOwn(presets,profile)||typeof profile!=='string'||
     !Number.isFinite(focusX)||!Number.isFinite(focusY)||Math.abs(focusX)>1||Math.abs(focusY)>1||
     !camera?.isPerspectiveCamera)throw new TypeError('Expected a perspective camera, observer profile and focus within the viewport');
  camera.updateWorldMatrix(true,false);
  const m=camera.matrixWorld.elements,p=camera.projectionMatrix.elements;
  const {reach,peripheral,inner,outer,range}=presets[profile];
  const tx=(focusX+p[8])/p[0],ty=(focusY+p[9])/p[5];
  const x=m[0]*tx+m[4]*ty-m[8],y=m[1]*tx+m[5]*ty-m[9],z=m[2]*tx+m[6]*ty-m[10];
  const norm=Math.hypot(x,y,z),u=x/norm,v=y/norm,w=z/norm;
  const ex=m[12],ey=m[13],ez=m[14];
  const central=Math.sin(inner*Math.PI/180),edge=Math.sin(outer*Math.PI/180);
  return {
    profile,reach,
    detail(x,y,z,radius=0) {
      const dx=x-ex,dy=y-ey,dz=z-ez;
      const d2=dx*dx+dy*dy+dz*dz;
      if(d2<=radius*radius)return Math.max(1,reach);
      const d=Math.sqrt(d2),along=dx*u+dy*v+dz*w;
      const eccentricity=along<=0?1:(Math.sqrt(Math.max(0,d2-along*along))-radius)/d;
      const focus=1-smooth((eccentricity-central)/(edge-central));
      const distance=d-radius;
      // Protect nearby interactions and defer to a continuous transition
      // in the distance. Never remove an object or its collision shape.
      const response=peripheral+(reach-peripheral)*focus*(1-smooth((distance-range)/range));
      return response+(Math.max(1,reach)-response)*(1-smooth((distance-1.25)/3.75));
    },
  };
}
