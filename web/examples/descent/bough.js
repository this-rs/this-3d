// Sweep one shared tube through the base, fork and tip of a live bough.
// Coordinates along the two measured spans double as interpolation
// weights, so the instance needs no world-space knots beyond the fork.
const blend=.8;
export function boughBend(t){
  const u=Math.max(0,1-Math.abs(t-1)/blend);
  return .5*blend*u*u*(1-u);
}
export function boughModel(){
  const position=[],organ=[],index=[];
  const sides=7;
  const rings=[
    [0,1.16],[.095,1.51],[.24,1.28],[.5,.86],[.72,.71],[.88,.63],
    [1,.60],[1.12,.54],[1.28,.48],[1.5,.38],[1.76,.22],[2,.05]
  ];
  for(const [t,r] of rings){
    // Cubic Hermite at either side of the joint. The tangents agree
    // there, and match the original straight spans outside the fillet.
    const u=Math.max(0,1-Math.abs(t-1)/blend);
    const bend=boughBend(t),turn=.5*u*(3*u-2);
    const a=Math.min(1,t)+bend,b=Math.max(0,t-1)-bend;
    const k=position.length/3;
    for(let i=0;i<sides;i++){
      const angle=i*2*Math.PI/sides;
      position.push(a,b,t<1?turn:1-turn);
      // Unwrap each half from ridge to ridge. Planar projection would
      // collapse one of the seven faces into a stripe when seen in profile.
      const grain=i<=3?1-2*i/3:-1+(i-3)/2;
      const lip=1+.30*Math.max(0,-Math.sin(angle))*Math.max(0,1-t*2);
      organ.push(-2,r*Math.cos(angle),r*lip*Math.sin(angle),grain*r);
      if(k){
        const j=k+i,l=k+(i+1)%sides;
        index.push(j-sides,l-sides,j,l-sides,l,j);
      }
    }
  }
  return {position:new Float32Array(position),organ:new Float32Array(organ),index:new Uint16Array(index)};
}

// Directional response of the crown to its growing conditions. A
// sheared crown leaves every stem socket fixed. Use the same probe
// weights for the CPU tube, the spray vertices and the projected stand.
const lower=.018,middle=.053,upper=.042;
export function skyResponse(a,b,c){return lower*a+middle*b+upper*c;}
export const exposureGLSL=/* glsl */`
  float skyResponse(vec3 sky){return dot(sky,vec3(${lower},${middle},${upper}));}
`;

// One dry bark albedo and one relief curve for all woody parts. Only
// the trunk has a separate damp transition where it meets the soil.
export const barkGLSL=/* glsl */`
  vec3 woodLight(float incidence,float access){
    return mix(vec3(.177,.159,.144),vec3(.46,.371,.282),max(0.,incidence)*access);
  }
  // Thin twigs sit inside their own spray. Keep the same hue and
  // attenuate skylight under the needles in both representations.
  vec3 twigLight(float incidence,float access){
    return woodLight(incidence,access)*(.62+.26*incidence);
  }
  float barkRelief(float grain){return .105+2.10*grain;}
`;

export const boughGLSL=/* glsl */`
  // The axis and width attributes now contain consecutive span vectors.
  // Project world-up onto each cross section to avoid a twist at the fork.
  vec3 boughPoint(){
    vec3 along=normalize(mix(axis.xyz,width.xyz,position.z));
    vec3 across=normalize(vec3(-along.z,0.,along.x));
    vec3 upper=cross(across,along);
    // Start at the parent stem's azimuth and height. Advance in the
    // same units as the trunk (six repeats per tree height), including
    // unequal spans. Turn the grain and normal gradually at the collar.
    float run=dot(position.xy,vec2(length(axis.xyz),length(width.xyz)));
    float join=smoothstep(1.7*axis.w,6.5*axis.w,run);
    vec3 radius=organ.y*across+organ.z*upper;
    float alongBark=mix(run*along.y+radius.y*axis.w,run,join);
    part.yz=pigment.yz+vec2(organ.w*axis.w*18.,alongBark*6.)/width.w;
    float radial=dot(normalize(axis.xz),light.xz);
    float incidence=mix(radial,dot(normalize(radius),light),join);
    base=woodLight(incidence*plantDay.w,open)*pigment.x*(.84+.16*join);
    return foot.xyz+axis.xyz*position.x+width.xyz*position.y+radius*axis.w;
  }
`;
