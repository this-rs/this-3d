// The same material point is sampled on the torso, wrist, palm and
// fingers. Units here are millimetres. No UV, camera frame, bone number
// or moving position may enter the material coordinates.
export const epidermisGLSL=/* glsl */`
// Natural logarithm of the RGB reflectance returned by tissue::colour.
// Least-squares reduction of 51 melanin x 17 perfusion samples from
// crates/people/src/tissue.rs. Worst channel error on the grid < 2.3%.
vec3 epidermalDensity(float m,float b){
  float t=log(clamp(b,1.,5.)*.4);
  return vec3(-.95604,-1.58063,-1.87488)
    +m*(vec3(-.34284,-.43141,-.57573)+m*(vec3(-.16083,-.88188,-1.80451)
    +m*vec3(-.74797,-.34777,.33629)))
    +t*(vec3(-.15267,-.34796,-.28891)+m*(vec3(-.01442,-.04385,.02362)
    +m*vec3(.02477,.13835,.1844))+t*vec3(-.03425,-.03582,-.01385));
}

// Reconcile the older atlas (a sharp angular cutoff about a canonical
// bone) with the actual skin. Use a much broader transition for pigment
// than for friction ridges. Preserve local contrast but bound outliers
// where the original projection mistook a neighbouring digit for a palm.
vec3 palmarPigment(vec3 baked,float melanin,float blood,float volar,vec3 tissue){
  float deep=.25+melanin;
  float m=melanin+deep*(.16-.21*volar);
  m*=1.-.49*volar*smoothstep(.12,.55,melanin);
  m+=deep*.021*tissue.x;
  vec3 reference=epidermalDensity(clamp(m,0.,1.),blood+1.38+.60*volar+.36*tissue.y)-.07;
  vec3 contrast=log(max(baked,.002))-reference;
  vec3 detail=contrast*inversesqrt(1.+112.*contrast*contrast);
  return exp(reference+detail+.032*tissue.z);
}

// Three parallel draws from crates/people/src/noise.rs. Keep the uint
// arithmetic (including negative lattice coordinates) of the native bake.
vec3 tissueDraw(ivec3 cell,uint seed){
  uvec3 p=uvec3(cell)*uvec3(0x8da6b343u,0xd8163841u,0xcb1ab31fu);
  uvec3 h=uvec3(p.x^p.y^p.z)^((seed+uvec3(0u,1u,2u))*0x9e3779b9u);
  h=(h^(h>>15u))*0x2c1b3c6du;
  h=(h^(h>>12u))*0x297a2d39u;
  return vec3(h^(h>>15u))*(1./4294967296.);
}
vec3 tissueCloud(vec3 p,uint seed){
  ivec3 cell=ivec3(floor(p));
  vec3 t=fract(p);
  t=t*t*(3.-2.*t);
  vec3 a=mix(tissueDraw(cell,seed),tissueDraw(cell+ivec3(1,0,0),seed),t.x);
  vec3 b=mix(tissueDraw(cell+ivec3(0,1,0),seed),tissueDraw(cell+ivec3(1,1,0),seed),t.x);
  vec3 c=mix(tissueDraw(cell+ivec3(0,0,1),seed),tissueDraw(cell+ivec3(1,0,1),seed),t.x);
  vec3 d=mix(tissueDraw(cell+ivec3(0,1,1),seed),tissueDraw(cell+ivec3(1,1,1),seed),t.x);
  return 2.*mix(mix(a,b,t.y),mix(c,d,t.y),t.z)-1.;
}

// F2-F1 traces the negative relief between plateaux. F3-F1 locates
// branches of the same network, rather than a separate grid of dots.
// Work relative to the cell to retain precision on the smallest folds.
void tissueCandidate(ivec3 cell,ivec3 j,vec3 f,uint seed,inout vec3 best){
  vec3 r=vec3(j)-f+tissueDraw(cell+j,seed);
  float d=dot(r,r);
  best.z=min(best.z,max(d,best.y));
  best.y=min(best.y,max(d,best.x));
  best.x=min(best.x,d);
}
vec3 tissueCells(vec3 p,uint seed){
  ivec3 cell=ivec3(floor(p));
  vec3 f=fract(p),best=vec3(9.);
  for(int k=0;k<27;k++){
    ivec3 j=ivec3(k%3,(k/3)%3,k/9)-1;
    tissueCandidate(cell,j,f,seed,best);
  }
  // At a lattice boundary a new neighbour can be nearer than the
  // third site. Visit only boxes intersecting the current F3 sphere.
  vec3 edge=min(f,1.-f);
  float bound=1.+min(edge.x,min(edge.y,edge.z));
  if(best.z>bound*bound){
    float radius=sqrt(best.z);
    ivec3 lo=ivec3(floor(f-radius)),hi=ivec3(floor(f+radius));
    for(int z=lo.z;z<=hi.z;z++)
    for(int y=lo.y;y<=hi.y;y++)
    for(int x=lo.x;x<=hi.x;x++){
      ivec3 j=ivec3(x,y,z);
      if(all(lessThanEqual(abs(j),ivec3(1))))continue;
      vec3 box=max(abs(vec3(j)+.5-f)-.5,0.);
      if(dot(box,box)<best.z)tissueCandidate(cell,j,f,seed,best);
    }
  }
  return sqrt(best);
}

// Each order has its own spatial cutoff. Blur the groove across the
// footprint while conserving its cross-sectional area. A shallow lip
// next to the depression rolls the specular response into the plateau.
float tissueGroove(vec3 distances,float width,float footprint){
  float w=length(vec2(width,.60*footprint));
  float d=(distances.y-distances.x)/w;
  return (exp(-d*d)-.22*exp(-.235*d*d))*(width/w);
}

// Returns height (mm), change in linear albedo, change in roughness
// and the fraction of light in the smoother superficial lobe.
// Deformation modulates relief; the network never slides across the skin.
vec4 skinNetwork(vec3 pointMM,float pixelMM,float palmar,float pressure,
                 float compression,float maturity,vec2 origin){
  float primary=1.-smoothstep(.17,.48,pixelMM);
  if(primary<=0.)return vec4(0.);
  float secondary=1.-smoothstep(.074,.224,pixelMM);
  float fine=1.-smoothstep(.054,.128,pixelMM);
  vec3 phase=vec3(origin,.57*origin.x-.82*origin.y);
  vec3 state=tissueCloud((pointMM+phase)/4.3,893u);
  vec3 body=pointMM/1.25;
  vec3 warp=tissueCloud(body/3.,320u);
  vec3 mainCell=tissueCells(body+.30*warp.x,311u);
  // A soft transition into glabrous skin: the large intersecting
  // furrows give way to the friction ridges. Keep the smaller scales.
  float stretch=clamp(1.+1.06*compression,.52,1.47);
  float softness=1.-.56*pressure;
  float dry=clamp(.43+.33*maturity+.29*state.y-.13*palmar,0.,1.);
  float groove=tissueGroove(mainCell,.102+.046*dry,pixelMM/1.25);
  float openNet=primary*(1.-.91*palmar)*(.62+.33*state.x+.19*warp.z);
  // Most borders only partly open. Break their outlines along the
  // main direction, retaining the intervening plateaux and forks.
  float depth=groove*openNet;
  float branch=0.,opening=0.,flake=0.,grain=0.;
  if(secondary>0.){
    vec3 micro=pointMM/.60;
    vec3 meander=tissueCloud(micro/3.,330u);
    vec3 little=tissueCells(micro+.30*meander.x,321u);
    float intact=smoothstep(-.56,.29,meander.z+.27*state.x);
    depth*=1.-.77*secondary*(1.-intact);
    // Finer tributaries diminish where the deeper channel opens.
    branch=tissueGroove(little,.108+.028*dry,pixelMM/.60)
          *secondary*(.68+.26*meander.y)*(1.-.62*palmar)*(1.-.57*max(0.,depth));
    grain=(.47-little.x+.29*meander.y)*secondary;
    float junction=(mainCell.z-mainCell.x)/length(vec2(.088,.46*pixelMM));
    opening=exp(-junction*junction)*smoothstep(.05,.64,meander.z+.31*state.x)
           *secondary*(1.-palmar);
    if(fine>0.){
      // Smaller corneocyte clusters follow the flanks of the fissures.
      vec3 flakes=tissueCloud(pointMM/.123+phase+meander*.47,717u);
      flake=flakes.x*fine*(.49+.54*dry+.31*max(depth,branch));
      // Hairline fissures continue across the finer cells with less
      // contrast on the glabrous surface. Keep their broken shoulders.
      float path=meander.y+.42*warp.y+.11*flakes.y;
      float narrow=path/length(vec2(.048,.54*pixelMM));
      float fissure=exp(-narrow*narrow)*smoothstep(-.4,.51,meander.x);
      branch+=fine*fissure*(.70-.26*palmar);
    }
  }
  float valley=stretch*softness*((.024+.024*maturity)*depth+
               (.015+.007*maturity)*branch+.020*opening);
  float h=(.008*grain+.007*flake)*softness-valley;
  float colour=.029*state.z*primary+.049*grain+.043*flake-1.31*valley;
  float rough=.031*state.y*primary-.037*flake-.023*grain+1.82*valley;
  float film=primary*clamp(.48-.27*dry+.16*state.z+.10*grain-6.*valley,.04,.62);
  return vec4(h,colour,rough,film);
}
`;

// A per-triangle ratio of UV area to world area is discontinuous at
// each edge, especially on the fingers. Estimate the two atlas bands
// once, before refining any pads, then interpolate in material space.
// The two lengths are in mm per unit UV. The texture may be upgraded
// later, so divide by its actual resolution only when shading.
export function atlasSpans({index,attributes:{position:p,uv,skinIndex}},hands){
  const area=[0,0],chart=[0,0];
  const region=[];
  for(const hand of hands)if(hand){
    for(let i=hand.id;i<=hand.id+15;i++)region[i]=1;
  }
  if(p&&uv&&skinIndex)for(let k=0;k<(index?.count??p.count)-2;k+=3){
    const a=index?index.getX(k):k,b=index?index.getX(k+1):k+1,c=index?index.getX(k+2):k+2;
    const hand=region[skinIndex.getX(a)]??0;
    if((region[skinIndex.getX(b)]??0)!==hand||(region[skinIndex.getX(c)]??0)!==hand)continue;
    const x=p.getX(a),y=p.getY(a),z=p.getZ(a);
    const u=p.getX(b)-x,v=p.getY(b)-y,w=p.getZ(b)-z;
    const i=p.getX(c)-x,j=p.getY(c)-y,l=p.getZ(c)-z;
    const aa=v*l-w*j,bb=w*i-u*l,cc=u*j-v*i;
    const world=Math.sqrt(aa*aa+bb*bb+cc*cc);
    const s=uv.getX(a),t=uv.getY(a);
    const tex=Math.abs((uv.getX(b)-s)*(uv.getY(c)-t)-(uv.getY(b)-t)*(uv.getX(c)-s));
    if(tex>1e-12&&world>1e-12){
      area[hand]+=world;
      chart[hand]+=tex;
    }
  }
  const span=i=>chart[i]?1000*Math.sqrt(area[i]/chart[i]):0;
  const body=span(0),hand=span(1);
  return [body||hand,hand||body];
}
