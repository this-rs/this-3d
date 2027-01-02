import * as THREE from 'three';
import {boxOf} from './timber.js';

// A tree at a distance is a picture of itself. Each grown tree is seen
// from four sides, and from the four others in a mirror. A picture does
// not hold colours lit at some hour but how much light comes back from
// it when the sun is on the right, on the left, above, behind the eye or
// facing it, so that one set does for every hour and every turn.
//
// Two layers each, multiplied by what they cover:
//   left, right, above, coverage
//   front, behind, sky, wood
const wide=160,tall=320,views=4;
export const pictures=views*2;

const project=/* glsl */`
  attribute vec4 local,leaf,beam,glow;
  attribute float rank;
  varying float phase;
  uniform vec4 box;
  uniform vec2 turn;
  varying vec4 look,sides;
  varying vec3 ray,skin,above;
  void main(){
    float kind=floor(local.w*4.+.5);
    // Constant over a spray and across both light passes. Adjacent
    // whorls must not all leave the same holes in the sample mask.
    phase=floor(16.*fract(rank*233.));
    vec3 at=(position-vec3(.5,box.z,.5))*box.x+local.xyz*1.5;
    float run=(leaf.y*65280.+leaf.w*255.)/65535.;
    look=vec4(kind<.5?leaf.x:(leaf.x*65280.+leaf.z*255.)/65535.,kind<.5?run:run*40.,kind,at.y/box.y);
    skin=normalize(local.xyz+1e-5);
    ray=at;
    sides=beam;above=vec3(glow.xy,glow.z);
    // The eye is at (cos,sin) and its right hand at (sin,-cos).
    float right=dot(at.xz,vec2(turn.y,-turn.x)),near=dot(at.xz,turn);
    gl_Position=vec4(right/(box.w*box.y),(at.y/box.y+.04)/1.06*2.-1.,-near/box.x,1.);
    sky=glow.w;
  }`.replace('varying vec4 look,sides;','varying vec4 look,sides;\n  varying float sky;');
const measure=/* glsl */`
  varying float phase;
  uniform highp sampler2DArray foliar;
  uniform highp sampler2DArray bark;
  uniform vec2 turn;
  uniform float family,second;
  varying vec4 look,sides;
  varying float sky;
  varying vec3 ray,skin,above;
  float from(vec3 d){
    float sum=0.,all=0.;
    for(int i=0;i<6;i++){
      float a=float(i)*1.0471976;
      float w=max(0.,dot(d.xz,vec2(cos(a),sin(a)))-.45);
      w*=w;sum+=w*(i<4?sides[i]:above[i-4]);all+=w;
    }
    return mix(sum/max(all,1e-4),above.z,step(.9,d.y));
  }
  vec3 normal;
  float thin;
  float back(vec3 d){
    float nl=dot(normal,d);
    return from(d)*(max(0.,nl)+thin*max(0.,-nl));
  }
  void main(){
    vec3 eye=vec3(turn.x,0.,turn.y),right=vec3(turn.y,0.,-turn.x);
    vec3 dp=dFdx(ray),dq=dFdy(ray);
    float wood=step(.5,look.z),shade=1.;
    if(wood>.5){
      normal=normalize(skin);thin=0.;
      // How much lighter it is than the mean of its two tones.
      vec4 field=texture(bark,vec3(look.x*16.,look.y/1.1,family));
      shade=(.6+.8*field.w)*(.35+.75*field.z);
    }else{
      vec4 field=texture(foliar,vec3(look.xy,family));
      // Resolve thin needles over the sixteen supersamples of a picture
      // texel. Both light layers must keep exactly the same fragments.
      vec2 cell=mod(floor(gl_FragCoord.xy),4.);
      float sampleAt=(mod(mod(cell.x+cell.y,4.)*4.+cell.y+phase,16.)+.5)/16.;
      if(field.a<sampleAt)discard;
      normal=cross(dp,dq);
      normal*=inversesqrt(max(dot(normal,normal),1e-20));
      float tissue=field.b/field.a;
      wood=1.-smoothstep(.10,.18,tissue);
      float young=smoothstep(.40,.92,tissue);
      // The tree is lit again at display time with the mean leaf colour.
      // Keep relative transmission and brightness of the growing tips.
      thin=(family==1.?1.:mix(.43,.75,young*young))*(1.-wood);
      shade=family==1.?.74+.52*tissue:mix(.75,1.52,young*young);
    }
    if(dot(normal,eye)<0.)normal=-normal;
    gl_FragColor=second<.5
      ?vec4(shade*vec3(back(-right),back(right),back(vec3(0.,1.,0.))),1.)
      :vec4(shade*vec3(back(eye),back(-eye),sky),wood);
  }`;
const shrink=/* glsl */`
  uniform sampler2D from,mask;
  varying vec2 st;
  // The mean of four samples of each of four texels.
  void main(){
    vec2 d=.25/vec2(${wide.toFixed(1)},${tall.toFixed(1)});
    vec4 sum=vec4(0.);
    for(int i=0;i<4;i++)sum+=texture2D(from,st+d*vec2(i%2==0?-1.:1.,i<2?-1.:1.));
    gl_FragColor=.25*sum;
  }`;

export async function createImpostors(renderer,trees,shape,{foliar,bark},pause=async()=>{}){
  const layers=trees.length*pictures;
  const target=new THREE.WebGLArrayRenderTarget(wide,tall,layers,{depthBuffer:false,generateMipmaps:true,
    minFilter:THREE.LinearMipmapLinearFilter,magFilter:THREE.LinearFilter});
  const large=new THREE.WebGLRenderTarget(4*wide,4*tall,{generateMipmaps:false,minFilter:THREE.LinearFilter});
  const camera=new THREE.Camera(),scene=new THREE.Scene(),flat=new THREE.Scene();
  const boxes=trees.map(boxOf);
  const material=new THREE.ShaderMaterial({vertexShader:project,fragmentShader:measure,side:THREE.DoubleSide,
    uniforms:{foliar:{value:foliar},bark:{value:bark},box:{value:new THREE.Vector4()},turn:{value:new THREE.Vector2()},family:{value:0},second:{value:0}}});
  const copy=new THREE.ShaderMaterial({fragmentShader:shrink,uniforms:{from:{value:large.texture}},
    vertexShader:'varying vec2 st;void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}',depthTest:false,depthWrite:false});
  const mesh=new THREE.Mesh(new THREE.BufferGeometry(),material),quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),copy);
  mesh.frustumCulled=quad.frustumCulled=false;
  scene.add(mesh);flat.add(quad);
  let lost=false;
  const used=new Set();
  function release(){
    for(const geometry of used)geometry.dispose();
    used.clear();
  }
  // From the first picture on: the context can go before the last.
  function forget(){
    release();
    for(const thing of [target,large,material,copy,quad.geometry])thing.dispose();
  }
  // A context that came back has none of them. Take them again with the
  // next image that is asked for, not before.
  function restore(){lost=true;}
  renderer.domElement?.addEventListener('webglcontextlost',forget);
  renderer.domElement?.addEventListener('webglcontextrestored',restore);
  function draw(form){
    if(renderer.getContext?.().isContextLost()){lost=true;return;}
    const u=material.uniforms,prior=renderer.getRenderTarget(),alpha=renderer.getClearAlpha(),colour=renderer.getClearColor(new THREE.Color());
    renderer.setClearColor(0,0);
    mesh.geometry=shape(form);
    mesh.geometry.instanceCount=1;
    used.add(mesh.geometry);
    u.box.value.copy(boxes[form]);
    u.family.value=trees[form].family;
    for(let view=0;view<views;view++)for(let second=0;second<2;second++){
      const a=view*Math.PI/4,layer=form*pictures+2*view+second;
      u.turn.value.set(Math.cos(a),Math.sin(a));
      u.second.value=second;
      renderer.setRenderTarget(large);
      renderer.clear();
      renderer.render(scene,camera);
      // One pyramid for all, after the last of them.
      target.texture.generateMipmaps=layer===layers-1;
      renderer.setRenderTarget(target,layer);
      renderer.clear();
      renderer.render(flat,camera);
    }
    renderer.setRenderTarget(prior);
    renderer.setClearColor(colour,alpha);
  }
  for(let form=0;form<trees.length;form++){
    draw(form);
    await pause();
  }
  release();
  return {texture:target.texture,boxes,
    refresh(){
      if(!lost||renderer.getContext?.().isContextLost())return;
      lost=false;
      for(let form=0;form<trees.length;form++)draw(form);
      release();
    },
    dispose(){
      renderer.domElement?.removeEventListener('webglcontextlost',forget);
      renderer.domElement?.removeEventListener('webglcontextrestored',restore);
      forget();
    }};
}

// Where a picture stands, and what of it is lit. The caller has the
// direction to the eye and to the sun in the frame of the tree.
export const impostorGLSL=/* glsl */`
  const float half18[18]=float[18](HALVES);
  // Which picture, how far to the next one, and which of them are in the mirror.
  vec4 picture(float form,vec2 toEye){
    float at=mod(atan(toEye.y,toEye.x)/.78539816+8.,8.);
    float a=mod(floor(at),8.),b=mod(a+1.,8.);
    return vec4(a,b,fract(at),form);
  }
  // How much comes from each side: right, up, and from the eye.
  vec3 sunFrom(float view,vec3 sun){
    float a=mod(view,4.)*.78539816;
    vec2 e=vec2(cos(a),sin(a));
    float toward=dot(sun.xz,e);
    return vec3(dot(sun.xz,vec2(e.y,-e.x)),sun.y,view<4.?toward:-toward);
  }
`;
export const impostorReadGLSL=/* glsl */`
  uniform highp sampler2DArray pictures;
  // x: sun that comes back, y: sky, z: wood, w: coverage.
  vec4 readPicture(float form,float view,vec2 st,vec3 sun){
    if(view>=4.)st.x=1.-st.x;
    float layer=form*${pictures.toFixed(1)}+2.*mod(view,4.);
    vec4 a=texture(pictures,vec3(st,layer),-.35),b=texture(pictures,vec3(st,layer+1.),-.35);
    vec3 w=sun*sun;
    float lit=w.x*(sun.x>0.?a.g:a.r)+w.y*a.b+w.z*(sun.z>0.?b.r:b.g);
    return vec4(lit,b.b,b.a,a.a);
  }
`;
export const halves=boxes=>boxes.map(b=>b.w.toFixed(4)).join(',');
