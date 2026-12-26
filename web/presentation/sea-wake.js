// Steady cruise in a translating frame. X points across the track, Y aft.
// The bow and transom launch distinct wave systems. The outer envelope at
// displacement speeds follows the deep-water Kelvin cusp (tan = 1/sqrt(8)).
export const boatFrame=/* glsl */`
  uniform vec4 vessel;
  uniform vec2 travel;
  uniform float boatSpeed,waterline;
  uniform bool boatActive,trailActive;
  uniform sampler2D turbulence;
  vec4 trailAt(vec2 q){
    vec2 uv=(q+vec2(8.,4.))/vec2(16.,24.);
    vec2 weight=smoothstep(vec2(0.),vec2(.085),min(uv,1.-uv));
    return (textureLod(turbulence,uv,0.)-vec4(0.,0.,0.,128./255.))*weight.x*weight.y;
  }
  vec2 across(){return vec2(-vessel.w,vessel.z);}
  vec2 wakeCoords(vec2 p){
    vec2 d=p-vessel.xy;
    return vec2(dot(d,across()),-dot(d,vessel.zw));
  }
  float bell(float x){return exp(-x*x);}
  float thrust(){return boatSpeed*boatSpeed/(12.+boatSpeed*boatSpeed);}
  float bowSpread(float speed){
    float froude=speed/sqrt(9.81*5.6);
    return .3535534*min(1.,1.16/max(.01,froude));
  }
  float bowFront(float d){
    return .16+max(0.,d+2.6)*bowSpread(boatSpeed);
  }

`;

export const wakeGeometry=/* glsl */`
  float elevation(vec2 q){
    float aft=q.y,x=abs(q.x);
    float flank=x-bowFront(aft),d=max(0.,aft),s=max(0.,aft-2.25);
    float bow=smoothstep(-2.75,-1.15,aft)*exp(-.30*d);
    float w=.32+.04*d;
    float h=bow*(.32*bell(flank/w)-.175*bell((flank+.58)/(w*1.6)));
    // Two inward-running pulses close the hollow behind the motor.
    float release=smoothstep(1.95,2.96,aft);
    float seam=.87-.26*s;
    h+=release*bell(s/4.)*(.12*(bell((x-seam)/.39)+bell((x+seam)/.39))-.18*bell(x/.65)*bell(s/1.85));

    // Divergent gravity waves from the bow and transom. Apply the stationary
    // phase relation and deep-water group velocity to both packets at once.
    float k=9.81/max(2.25,boatSpeed*boatSpeed);
    vec2 t=max(.88,.52*boatSpeed)*vec2(1.,1.37);
    vec2 a=vec2(d+2.6,s),b=x-vec2(.24,.86);
    vec2 centre=a*t/(1.+2.*t*t);
    vec2 phase=k*sqrt(1.+t*t)*(a-b*t);
    vec2 u=(b-centre)/(.74+.089*a);
    vec2 packet=cos(phase)*exp(-u*u);
    float wedge=smoothstep(-.72,.45,-flank)*smoothstep(0.,.84,x)*exp(-.052*d);
    h+=wedge*(.161*smoothstep(0.,3.8,d)*packet.x+.093*release*packet.y);
    // Small-angle expansion of the transverse branch.
    float crossPhase=k*(aft-2.25-.5*x*x/(1.+s));
    h+=.119*sin(crossPhase)*bell(x/(1.+.145*d))*release*exp(-.091*s);
    return thrust()*h;
  }
  // Keep the mean wave train and the additional aerated layer separate
  // so the former can be sampled and verified against the CPU model.
  float frothLift=0.;
  float turbulenceHeight(vec2 q){return trailAt(q).w*.53;}
  uniform bool hasRelease;
  uniform sampler2D releaseMap;

  // Catmull-Rom interpolation and its derivative share the same 16
  // samples. The R32F map doesn't require float texture filtering.
  vec4 weights(float t){
    return vec4(0.,1.,0.,0.)+.5*t*(vec4(-1.,0.,1.,0.)+
      t*(vec4(2.,-5.,4.,-1.)+t*vec4(-1.,3.,-3.,1.)));
  }
  vec4 derivativeWeights(float t){
    return 2.*(vec4(-1.,0.,1.,0.)+
      t*(2.*vec4(2.,-5.,4.,-1.)+3.*t*vec4(-1.,3.,-3.,1.)));
  }
  vec3 releasedWave(vec2 q){
    vec2 node=q*4.+64.;
    vec2 f=fract(node);
    ivec2 origin=ivec2(floor(node))-1;
    mat4 patchHeights;
    for(int j=0;j<4;j++)for(int i=0;i<4;i++)
      patchHeights[j][i]=texelFetch(releaseMap,origin+ivec2(i,j),0).r;
    vec4 x=weights(f.x),z=weights(f.y);
    vec4 row=patchHeights*z;
    // Keep the periodic seam outside the visible part of the patch.
    float edge=(1.-smoothstep(12.,15.,abs(q.x)))*smoothstep(-15.,-10.,q.y)*
               (1.-smoothstep(26.,38.,q.y));
    return vec3(dot(row,x),dot(row,derivativeWeights(f.x)),
                dot(patchHeights*derivativeWeights(f.y),x))*edge;
  }
  void displaceWake(){
    vec2 q=wakeCoords(world.xz);
    bool freeWave=hasRelease&&abs(q.x)<15.&&q.y> -15.&&q.y<38.;
    bool localWave=q.y>= -3.&&q.y<=90.&&abs(q.x)<=bowFront(q.y)+6.;
    if(!localWave&&!freeWave)return;
    const vec2 ds=vec2(.05,0.);
    vec2 slope=vec2(0.);
    if(localWave&&boatSpeed>0.){
      world.y+=elevation(q);
      slope=vec2(elevation(q+ds)-elevation(q-ds),
                 elevation(q+ds.yx)-elevation(q-ds.yx))*10.;
    }
    if(freeWave){
      vec3 residual=releasedWave(q);
      world.y+=residual.x;
      slope+=residual.yz;
    }
    if(trailActive&&q.y> -4.&&q.y<20.&&abs(q.x)<8.){
      frothLift=turbulenceHeight(q);
      world.y+=frothLift;
      slope+=vec2(turbulenceHeight(q+ds)-turbulenceHeight(q-ds),
                  turbulenceHeight(q+ds.yx)-turbulenceHeight(q-ds.yx))*10.;
    }
    vec2 gradient=slope.x*across()-slope.y*vessel.zw;
    normalAtWave=normalize(normalAtWave-vec3(gradient.x,0.,gradient.y)*normalAtWave.y);
  }
`;

export const wakeMaterial=/* glsl */`

  uniform sampler2D hullDepth;
  uniform mat4 hullMatrix;
  float hullShadow(vec3 p){
    vec3 uvw=(hullMatrix*vec4(p,1.)).xyz*.5+.5;
    if(any(lessThan(uvw,vec3(0.)))||any(greaterThan(uvw,vec3(1.))))return 0.;
    vec2 d=1./vec2(textureSize(hullDepth,0));
    vec4 depths=vec4(textureLod(hullDepth,uvw.xy+d*vec2(.4,.8),0.).x,
                     textureLod(hullDepth,uvw.xy+d*vec2(-.8,.4),0.).x,
                     textureLod(hullDepth,uvw.xy+d*vec2(-.4,-.8),0.).x,
                     textureLod(hullDepth,uvw.xy+d*vec2(.8,-.4),0.).x);
    return dot(step(depths,vec4(uvw.z-.00044)),vec4(.25));
  }

  uniform sampler2D hullImage,mirrorDepth;
  uniform mat4 mirrorMatrix;
  // Seed the lookup on the plane through the boat. On tilted water
  // correct the parallax using the existing mirror pass's depth.
  vec4 hull(vec3 p,vec3 ray){
    vec2 axis=normalize(vessel.xy);
    float forward=dot(ray.xz,axis);
    float distance=dot(vessel.xy-p.xz,axis);
    if(forward<.1||distance< -3.2||ray.y<-.12)return vec4(0.);
    vec4 start=mirrorMatrix*vec4(p,1.),dir=mirrorMatrix*vec4(ray,0.);
    vec4 projected=start+dir*(distance/forward);
    if(projected.w<=0.||any(greaterThan(abs(projected.xy),vec2(projected.w))))return vec4(0.);
    vec2 uv=projected.xy/projected.w*.5+.5;
    float z=textureLod(mirrorDepth,uv,0.).x*2.-1.;
    float denominator=dir.z-z*dir.w;
    // A clear depth texel can still contain transparent windscreen glass.
    if(z<1.&&abs(denominator)>1.e-6){
      float t=(z*start.w-start.z)/denominator;
      vec4 hit=start+t*dir;
      if(t<0.||hit.w<=0.||any(greaterThan(abs(hit.xy),vec2(hit.w))))return vec4(0.);
      uv=hit.xy/hit.w*.5+.5;
    }
    return textureLod(hullImage,uv,0.);
  }
`;
