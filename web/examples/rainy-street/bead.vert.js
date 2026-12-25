export default /* glsl */ `
attribute vec4 bead;
attribute float uniqueId;
varying vec2 q;
varying vec2 center;
varying vec3 params;
void main(){
  float speed=clamp(bead.w/390.,0.,1.);
  q=position.xy*2.7;
  float roll=(fract(uniqueId*4131.)-.5)*.81;
  mat2 tilt=mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
  vec2 sz=vec2(1.02+.32*fract(uniqueId*791.),.68+.26*fract(uniqueId*746.));
  sz*=vec2(1.-speed*.37,1.+speed*1.72);
  float magnification=1.08-.26*smoothstep(1.7,6.,bead.z);
  magnification*=1.025+.13*cos(bead.y*.009);
  vec2 p=bead.xy+mix(tilt*(q*sz),q*sz,speed)*bead.z*magnification;
  if(bead.w<0.){
    p=bead.xy+q*vec2(bead.z*(.7+.23*sin(bead.y*.22)),5.4);
    speed=bead.w/66.;
  }
  gl_Position=vec4((2.*p/vec2(1280.,720.)-1.)*vec2(1.,-1.),0.,1.);
  center=bead.xy;
  params=vec3(bead.z,speed,uniqueId);
}
`;
