// Sweep one shared tube through the base, fork and tip of a live bough.
// Coordinates along the two measured spans double as interpolation
// weights, so the instance needs no world-space knots beyond the fork.
export function boughModel(){
  const position=[],organ=[],index=[];
  const sides=7,blend=.36;
  const rings=[
    [0,1.12],[.095,1.33],[.24,.98],[.64,.77],[.82,.69],[.93,.64],
    [1,.60],[1.07,.56],[1.18,.52],[1.36,.42],[1.7,.24],[2,.05]
  ];
  for(const [t,r] of rings){
    // Cubic Hermite at either side of the joint. The tangents agree
    // there, and match the original straight spans outside the fillet.
    const u=Math.max(0,1-Math.abs(t-1)/blend);
    const bend=.5*blend*u*u*(1-u),turn=.5*u*(3*u-2);
    const a=Math.min(1,t)+bend,b=Math.max(0,t-1)-bend;
    const k=position.length/3;
    for(let i=0;i<sides;i++){
      const angle=i*2*Math.PI/sides;
      position.push(a,b,t<1?turn:1-turn);
      organ.push(-2,r*Math.cos(angle),r*Math.sin(angle),.65+.35*Math.min(t*4,1));
      if(k){
        const j=k+i,l=k+(i+1)%sides;
        index.push(j-sides,l-sides,j,l-sides,l,j);
      }
    }
  }
  return {position:new Float32Array(position),organ:new Float32Array(organ),index:new Uint16Array(index)};
}

export const boughGLSL=/* glsl */`
  // The axis and width attributes now contain consecutive span vectors.
  // Project world-up onto each cross section to avoid a twist at the fork.
  vec3 boughPoint(){
    vec3 along=normalize(mix(axis.xyz,width.xyz,position.z));
    vec3 across=normalize(vec3(-along.z,0.,along.x));
    vec3 upper=cross(across,along);
    vec3 radius=organ.y*across+organ.z*upper;
    float exposure=max(0.,dot(normalize(radius),light));
    base=pigment.rgb*organ.w*(.57+.27*upper.y+.62*open*exposure+.17*organ.z);
    return foot.xyz+axis.xyz*position.x+width.xyz*position.y+radius*axis.w;
  }
`;
