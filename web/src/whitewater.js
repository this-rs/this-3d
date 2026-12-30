import {driftRatio} from './ocean.js';

// The caller provides seaNoise(vec2), a filtered unit-scale random field.
// The local X axis follows propagation. All distances on that chart are
// metres, including the distance back to the last breaking front.
export const whitewaterGLSL=/* glsl */`
vec3 seaBand(vec2 p,float span,float t,vec4 k,vec4 angle,vec4 phase){
  vec4 x=cos(angle),z=sin(angle);
  // Bend each front about its own group velocity. Planar carriers
  // otherwise leave narrow diagonal peaks in a vertical view.
  vec4 travel=t*sqrt(9.81*k),carrier=k*(x*p.x+z*p.y);
  vec4 u=.032*(carrier-.5*travel)+.052*k*(x*p.y-z*p.x)+phase;
  vec4 r=2.*fract(u)-1.,v=2.*abs(r)-1.;
  vec4 a=carrier+phase-travel+2.06*v*(1.5-.5*v*v);
  vec4 turn=12.36*sign(r)*(1.-v*v);
  vec4 dx=x+turn*(.032*x-.052*z),dz=z+turn*(.032*z+.052*x);
  vec4 gain=1.-smoothstep(.42,3.14159265,k*span*max(vec4(1.),sqrt(dx*dx+dz*dz)));
  vec4 slope=-gain*cos(a);
  return vec3(dot(dx,slope),dot(dz,slope),dot(gain,sin(a)));
}
// Wind-driven slopes and convergence between the resolved gravity
// waves and the capillary normals. Filter each wave before summation.
vec3 seaChop(vec2 p,float span,float t){
  // The short fetch is broken up by advected gusts. A band has an
  // envelope of its own to keep the fine crests from forming a grating.
  if(span>=6.5)return vec3(0.);
  vec2 q=p-vec2(2.8,.18)*t;
  mat2 shear=mat2(.6895,.7243,-.7243,.6895);
  vec2 fetch=vec2(seaNoise(.028*q),seaNoise(.036*shear*q+9.))-.5;
  vec2 gust=vec2(seaNoise(.128*q),seaNoise(.097*shear*q+23.))-.5;
  p+=5.6*fetch+1.25*gust;
  vec3 slopes=.039*seaBand(p,span,t,vec4(.49,.65,.82,1.02),vec4(.39,-.24,-.91,.73),vec4(.62,2.1,5.84,3.9))
       + .032*seaBand(p,span,t,vec4(1.13,1.45,1.93,2.41),vec4(-.63,.19,.51,-1.07),vec4(1.7,4.32,.08,5.68))
       + .024*seaBand(p,span,t,vec4(2.87,3.41,4.2,5.54),vec4(.63,-.43,.04,1.23),vec4(3.21,.19,4.8,1.64));
  return slopes*clamp(.97+.87*gust.x+.49*gust.y,.48,1.42);
}

// Fresh caps and older streaks at a material point. Reconstruct the
// deposited air from convergence at four ages so pause, seek and a
// change of camera need neither a simulation texture nor a warmup.
vec2 seaFoam(vec2 p,float span,float t,float k,vec4 compression,vec2 tilt){
  vec4 birth=smoothstep(.08,.247,compression);
  float lip=birth.x*smoothstep(-.11,.15,tilt.x+.28*(compression.x-compression.y));
  // Air left behind a breaker spreads rather than sticking to the
  // next parallel crest. Approximate a decaying mass by a weighted
  // sum of the three deposition intervals.
  float trail=1.-(1.-.72*birth.y)*(1.-.52*birth.z)*(1.-.28*birth.w);
  float gas=max(birth.x,trail);
  if(gas<.001)return vec2(0.);
  // Breakers outrun the water. Wind stretches the surviving bubbles
  // along the drift, fresh air collects in narrow transverse rolls.
  float drift=${driftRatio}*sqrt(9.81/k);
  vec2 q=p-vec2(drift*t,0.);
  vec2 curl=vec2(seaNoise(q*.23+vec2(.02,-.09)*t),seaNoise(q.yx*.29+vec2(.14,.03)*t))-.5;
  q+=2.65*curl;
  mat2 rotate=mat2(.8,.6,-.6,.8);
  vec2 folds=span<1.7?vec2(seaNoise(rotate*q*.86),seaNoise(rotate*q.yx*1.13+13.))-.5:vec2(0.);
  q+=.78*folds;
  // The two directions are sampled independently. Interpolating
  // coordinates instead would make the pattern slide faster and faster
  // as the camera moves away from the origin of the chart.
  float broad=dot(curl,vec2(.65,-.69));
  float roll=dot(folds,vec2(.61,.46))*(1.-smoothstep(.65,1.7,span));
  float thread=0.;
  if(span<.73){
    float wind=seaNoise(rotate*(q*vec2(.61,3.54)))-.5;
    float comb=seaNoise(rotate*(q*vec2(3.48,.81)))-.5;
    thread=mix(wind,comb,lip)*(1.-smoothstep(.18,.73,span));
  }
  float lace=span<.25?(seaNoise(q*6.41+4.8*folds)-.5)*(1.-smoothstep(.059,.25,span)):0.;
  float pore=span<.086?(seaNoise(rotate*q*23.9)-.5)*(1.-smoothstep(.017,.086,span)):0.;
  float grain=span<.023?(seaNoise(q*91.)-.5)*(1.-smoothstep(.004,.023,span)):0.;
  float tear=roll+.69*thread+.45*lace+.26*pore+.13*grain;
  // Fine seams of air surround open holes in the sheet. Use an area
  // average as each seam becomes smaller than the projected pixel.
  float width=min(.17,.032+span*.33);
  float seams=1.-smoothstep(.005,width,abs(tear-.055));
  float fizz=.53*thread+.67*lace+.64*pore+.42*grain;
  float coverage=.40*broad+tear+.43*fizz;
  float film=smoothstep(.15,.83,lip+.31*birth.x+coverage);
  float spray=clamp(.69+.72*fizz-.62*seams,.04,1.);
  float fresh=film*spray*smoothstep(.0,.48,birth.x);
  float threads=(.06+.45*seams+.35*smoothstep(.04,.44,coverage))*
                clamp(.61+.72*fizz+.57*broad,0.,1.);
  float foam=fresh+(1.-fresh)*max(.54*birth.x,trail)*threads;
  float eddy=seaNoise(rotate*q*.052+curl*.37)-.5;
  float unresolved=(.33*lip+.052*birth.x+.115*trail)
                  *clamp(1.+.87*eddy+.58*broad,.37,1.55);
  float opacity=mix(foam,unresolved,smoothstep(.52,2.4,span));
  return vec2(opacity,gas*clamp(.46+.76*broad+.32*roll+.28*thread,0.,1.));
}
`;
