import * as T from 'three';

// Approximate European dipped-beam angular distribution. The cutoff rises
// on the pavement side. Parameters are slopes in the projector's frame.
export function beamPower(x,y) {
  const cutoff=-.008+Math.max(0,Math.min(.045,(x-.024)*.26));
  const below=1/(1+Math.exp((y-cutoff)*155));
  const lobe=Math.exp(-((x-.013)**2/.043+(y+.043)**2/.0036));
  const fill=Math.exp(-(x*x/.24+(y+.117)**2/.029));
  return .016+(.85*lobe+.11*fill)*below;
}

const angle=.597;
export function beamTexture(reflected=false) {
  const n=128, pixels=new Uint8Array(n*n*4);
  const extent=Math.tan(angle);
  for(let row=0;row<n;row++)for(let col=0;col<n;col++) {
    const x=(2*(col+.5)/n-1)*extent,y=(2*(row+.5)/n-1)*extent;
    const power=beamPower(x,reflected?-y:y);
    const i=4*(row*n+col);
    pixels.fill(Math.round(255*power),i,i+3);
    pixels[i+3]=255;
  }
  const cookie=new T.DataTexture(pixels,n,n);
  cookie.minFilter=cookie.magFilter=T.LinearFilter;
  cookie.needsUpdate=true;
  return cookie;
}

export function dippedBeam(side,cookie) {
  const lamp=new T.SpotLight(side<0?0xffefd7:0xfff6eb,side<0?5.4:4.7,8,angle,.4,2);
  lamp.map=cookie;
  const x=.228+side*.718;
  lamp.position.set(x,.591,-2.16);
  lamp.target.position.set(x+.09+side*.08,.517,-6.84);
  return lamp;
}

// Positions on the glass are derived from light emitters in street space.
// The third component records radiance relative to the main brake light.
export function projectLights(lights,camera,poses){
  function put(i,x,y,z,power){
    const p=lights[i].set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
    const depth=-p.z;
    if(depth<.2){p.set(-2,-2,0);return}
    p.applyMatrix4(camera.projectionMatrix);
    p.set(.5+.5*p.x,.5-.5*p.y,power);
  }
  const [x,,z]=poses[0].position;
  put(0,x-.759,.87,z+2.21,1);
  put(1,x+.759,.87,z+2.21,1);
  put(2,x,1.437,z+1.745,.49);
  put(3,2.455,3.55,-13.407,.57);
  put(4,-1.63,5.81,-18.7,1.1);
  put(11,4.67,2.96,-10.52,.62);
  for(let i=1;i<=3;i++){
    const [u,,v]=poses[i].position;
    const intensity=Math.min(1.46,112/(1+(v+2.2)**2));
    put(3+i*2,u-.71,.69,v+2.2,intensity);
    put(4+i*2,u+.71,.69,v+2.2,intensity);
  }
}
