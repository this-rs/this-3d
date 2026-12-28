import * as T from 'three';

// Sample the water plane just in front of the lens. Shorten this distance
// looking straight up or down so a steep gaze still breaks at the lens.
function projectionDepth(tilt) {
  return .025+.205*Math.cos(tilt)**2;
}

function crosses(y,tilt,fov) {
  const d=projectionDepth(tilt);
  const centre=y+d*Math.sin(tilt);
  // Guard for wake curvature (13 mm), short waves (5 mm) and filtering.
  const extent=d*Math.cos(tilt)*Math.tan(fov*.5)+.024;
  return y<0 ? centre>-extent : centre<extent;
}

// Keep the full viewport on both sides, but only shade rows that can
// contribute to the final pixel. The wake tilt is limited to 13 mm,
// the two ripple amplitudes sum to 4.5 mm and the blend to 2 mm.
// The film can then bend either lookup another 2.8 mm vertically.
export function waterlineScissors(air,water,y,tilt,fov,cull=true){
  const {width:w,height:h}=air;
  const d=projectionDepth(tilt),span=2*d*Math.tan(fov*.5);
  const centre=y+d*Math.sin(tilt),rise=span*Math.cos(tilt);
  let low=0,high=h;
  if(cull&&rise>1e-6){
    const guard=.020,film=.0028/span;
    // Include a filter texel and a neighbouring derivative quad. Keep
    // at least one row so both render targets are always initialized.
    low=T.MathUtils.clamp(Math.floor(h*(.5-(centre+guard)/rise-film))-3,0,h-1);
    high=T.MathUtils.clamp(Math.ceil(h*(.5-(centre-guard)/rise+film))+3,1,h);
  }
  air.scissor.set(0,low,w,h-low);
  water.scissor.set(0,0,w,high);
  air.scissorTest=low>0;
  water.scissorTest=high<h;
}

const vertexShader=/* glsl */`
varying vec2 screenUV;
void main(){
  screenUV=.5+.5*position.xy;
  gl_Position=vec4(position.xy,0.,1.);
}`;

const fragmentShader=/* glsl */`
uniform sampler2D above,below;
uniform vec2 span,grade,pitch;
uniform float height,reach,seconds;
varying vec2 screenUV;
void main(){
  vec2 p=(screenUV-.5)*span;
  // pitch stores (sin,cos). Evaluate the tangent to the simulated wake
  // along each ray, limiting extrapolation outside the sampled cell.
  float forward=reach*pitch.y-p.y*pitch.x;
  float rise=dot(grade,vec2(p.x,forward));
  rise*=inversesqrt(1.+rise*rise/(.013*.013));
  float ripple=.0032*sin(22.*p.x-4.1*seconds+.6*sin(9.*p.x+seconds))
              +.0013*sin(58.*p.x+7.7*seconds);
  float h=height+reach*pitch.x+p.y*pitch.y-rise-ripple;
  vec2 gradient=vec2(dFdx(h),dFdy(h));
  float width=clamp(.8*length(gradient),.00042,.002);
  float dry=smoothstep(-width,width,h);

  // The curved film bends rays in opposite directions on each side.
  // Limit distortion to a few millimetres around the moving contact.
  vec2 normal=gradient/max(1.e-7,length(gradient));
  float film=1.-smoothstep(0.,.0055,abs(h));
  vec2 bend=normal*(.0028*film)/span;
  // Outside the film never sample an excluded row. An arithmetic mix
  // can still round differently when its zero-weight operand changes.
  vec3 wet=vec3(0.),sky=vec3(0.);
  if(dry<1.)wet=textureLod(below,screenUV-bend,0.).rgb;
  if(dry>0.)sky=textureLod(above,screenUV+bend,0.).rgb;
  gl_FragColor=vec4(mix(wet,sky,dry),1.);
}`;

export function createWaterline() {
  // Three allocates attachments only at first setRenderTarget. Keep MSAA
  // for alpha-to-coverage foliage. Both views already carry display RGB.
  const target=()=>new T.WebGLRenderTarget(1,1,{samples:4,resolveDepthBuffer:false,stencilBuffer:true,resolveStencilBuffer:false});
  const air=target(),water=target();
  const uniforms={above:{value:air.texture},below:{value:water.texture},
    span:{value:new T.Vector2()},grade:{value:new T.Vector2()},pitch:{value:new T.Vector2()},
    reach:{value:0},height:{value:0},seconds:{value:0}};
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const pass=new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,
    blending:T.NoBlending,depthWrite:false,depthTest:false,toneMapped:false});
  const screen=new T.Mesh(geometry,pass),camera=new T.Camera();
  screen.frustumCulled=false;

  function resize(w,h){
    air.setSize(w,h);
    water.setSize(w,h);
  }
  function composite(renderer,{y,tilt,fov,elapsed,yaw=0,slopeX=0,slopeZ=0}){
    const d=projectionDepth(tilt),height=2*d*Math.tan(fov*.5);
    uniforms.span.value.set(height*air.width/air.height,height);
    uniforms.pitch.value.set(Math.sin(tilt),Math.cos(tilt));
    const s=Math.sin(yaw),c=Math.cos(yaw);
    uniforms.grade.value.set(c*slopeX-s*slopeZ,-s*slopeX-c*slopeZ);
    uniforms.reach.value=d;
    uniforms.height.value=y;
    uniforms.seconds.value=elapsed;
    renderer.setRenderTarget(null);
    renderer.render(screen,camera);
  }
  return {crosses,resize,air,water,composite,dispose(){
    air.dispose();
    water.dispose();
    geometry.dispose();
    pass.dispose();
  }};
}
