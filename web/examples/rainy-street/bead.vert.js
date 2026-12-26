export default /* glsl */ `
attribute vec4 bead;
attribute float uniqueId;
varying vec2 q;
varying vec2 uvGlass;
varying vec3 params;
varying vec4 frame;
void main(){
  float speed=clamp(bead.w/390.,0.,1.);
  q=position.xy*2.7;
  float roll=(fract(uniqueId*4131.)-.5)*.81*(1.-speed);
  vec2 sz=vec2(1.02+.32*fract(uniqueId*791.),.68+.26*fract(uniqueId*746.));
  sz*=vec2(1.-speed*.37,1.+speed*1.72);
  float magnification=1.08-.26*smoothstep(1.7,6.,bead.z);
  magnification*=1.025+.13*cos(bead.y*.009);
  if(bead.w<0.){
    sz=vec2(.7+.23*sin(bead.y*.22),5.4/bead.z);
    roll=0.;
    magnification=1.;
    speed=bead.w/66.;
  }
  // The slope of a stretched, tilted cap transforms by the inverse transpose.
  frame=vec4(cos(roll),sin(roll),1./sz);
  mat2 tilt=mat2(frame.xy,vec2(-frame.y,frame.x));
  vec2 p=bead.xy+tilt*(q*sz)*bead.z*magnification;
  uvGlass=p/vec2(1280.,720.);
  gl_Position=vec4((2.*uvGlass-1.)*vec2(1.,-1.),0.,1.);
  params=vec3(bead.z*magnification,speed,uniqueId);
}
`;
