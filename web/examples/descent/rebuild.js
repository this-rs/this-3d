// A frame that is shown larger than it is drawn.
//
// One frame of 540 lines does not hold what a screen of 1440 shows, and no
// filter finds it: the best one, solved by least squares on pairs of this
// scene, gains 0.04 dB over plain interpolation. Several do. Each is drawn
// a fraction of a pixel beside the last, so that in sixteen of them every
// pixel of the screen has been hit. A pixel of the screen keeps the
// weighted mean of the samples that fell near it, wherever it was in the
// frames before. What has moved by itself since is told from the current
// frame, and starts again from there.
import * as THREE from 'three';

const turns=16;
function radical(i,base){
  let f=1,r=0;
  for(;i;i=Math.floor(i/base))r+=(f/=base)*(i%base);
  return r;
}
// Offsets within a drawn pixel, that fill it evenly from the first on.
export const offsets=Array.from({length:turns},(_,i)=>[radical(i+1,2)-.5,radical(i+1,3)-.5]);

const vertexShader=`
  in vec3 position;
  void main(){gl_Position=vec4(position,1.);}`;
const gather=/* glsl */`
  precision highp float;
  uniform highp sampler2D frame,depth,past;
  uniform mat4 back;
  uniform vec2 small,big,offset;
  uniform float hold;
  uniform bool fresh;
  out vec4 result;
  // Four texels a side, for a picture that slides by a part of a pixel.
  vec4 sharp(vec2 uv){
    vec2 p=uv*big-.5,f=fract(p),b=floor(p)+.5;
    if(max(abs(f.x-.5),abs(f.y-.5))>.49)return textureLod(past,uv,0.);
    vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f);
    vec2 w=w1+w2,x0=(b-1.)/big,x1=(b+w2/w)/big,x2=(b+2.)/big;
    vec4 c=textureLod(past,vec2(x1.x,x0.y),0.)*w.x*w0.y+textureLod(past,vec2(x0.x,x1.y),0.)*w0.x*w.y+
      textureLod(past,x1,0.)*w.x*w.y+textureLod(past,vec2(x2.x,x1.y),0.)*w3.x*w.y+textureLod(past,vec2(x1.x,x2.y),0.)*w.x*w3.y;
    return max(c/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y),0.);
  }
  void main(){
    vec2 uv=gl_FragCoord.xy/big,at=uv*small-offset-.5;
    ivec2 middle=ivec2(floor(at+.5)),last=ivec2(small)-1;
    vec3 sum=vec3(0.),mean=vec3(0.),square=vec3(0.),here=vec3(0.),low=vec3(1.),high=vec3(0.);
    float weight=0.,near=1.;
    for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
      ivec2 k=clamp(middle+ivec2(i,j),ivec2(0),last);
      vec3 c=texelFetch(frame,k,0).rgb;
      // A sample counts for the pixel it hits, by a bell of half a pixel.
      vec2 d=(vec2(middle+ivec2(i,j))-at)*big/small;
      float w=exp(-2.*dot(d,d));
      sum+=w*c;weight+=w;
      mean+=c;square+=c*c;low=min(low,c);high=max(high,c);
      if(i==0&&j==0)here=c;
      near=min(near,texelFetch(depth,k,0).r);
    }
    mean/=9.;
    vec3 spread=sqrt(max(square/9.-mean*mean,0.));
    vec4 q=back*vec4(2.*uv-1.,2.*near-1.,1.);
    vec2 was=q.w>0.?.5+.5*q.xy/q.w:vec2(-1.);
    vec4 old=vec4(0.);
    if(!fresh&&all(greaterThan(was,vec2(0.)))&&all(lessThan(was,vec2(1.)))){
      old=sharp(was);
      // What the picture so far gives for this very sample. It has the
      // width of a drawn pixel. If it is not what was drawn, something
      // else is there now.
      vec2 centre=was+(vec2(middle)+.5+offset)/small-uv,r=.25/small;
      vec3 told=.25*(textureLod(past,centre+r,0.).rgb+textureLod(past,centre-r,0.).rgb+
        textureLod(past,centre+vec2(r.x,-r.y),0.).rgb+textureLod(past,centre+vec2(-r.x,r.y),0.).rgb);
      vec3 miss=abs(here-told)/(.012+.9*spread);
      float trust=1.-smoothstep(1.,2.4,max(miss.r,max(miss.g,miss.b)));
      old.rgb=mix(clamp(old.rgb,max(low,mean-1.2*spread),min(high,mean+1.2*spread)),old.rgb,trust);
      old.a=min(old.a,mix(1.5,hold,trust));
    }
    // Until a sample has come near, the smooth picture of the frame.
    vec3 plain=textureLod(frame,(at+.5)/small,0.).rgb;
    float soft=.03+.3*max(0.,1.-old.a);
    result=vec4((old.rgb*old.a+sum+soft*plain)/(old.a+weight+soft),old.a+weight);
  }`;
const show=`
  precision highp float;
  uniform highp sampler2D past;
  out vec4 result;
  void main(){result=vec4(texelFetch(past,ivec2(gl_FragCoord.xy),0).rgb,1.);}`;

export function createRebuild(renderer){
  const gl=renderer.getContext(),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const uniforms={frame:{value:null},depth:{value:null},past:{value:null},back:{value:new THREE.Matrix4()},
    small:{value:new THREE.Vector2()},big:{value:new THREE.Vector2()},offset:{value:new THREE.Vector2()},hold:{value:8},fresh:{value:true}};
  const material=fragmentShader=>new THREE.RawShaderMaterial({glslVersion:THREE.GLSL3,vertexShader,fragmentShader,uniforms,
    depthTest:false,depthWrite:false,blending:THREE.NoBlending,toneMapped:false});
  const gathering=material(gather),showing=material(show),quad=new THREE.Mesh(geometry,gathering),eye=new THREE.Camera();
  quad.frustumCulled=false;
  const stood=new THREE.Vector3(),looked=new THREE.Quaternion();
  const now=new THREE.Matrix4(),before=new THREE.Matrix4(),plainProjection=new THREE.Matrix4();
  let frame,solid,pictures,turn=0,count=0,still=0,small,big,hasDepth;
  function release(){
    frame?.dispose();solid?.dispose();solid?.depthTexture?.dispose();
    pictures?.forEach(p=>p.dispose());
    frame=solid=pictures=undefined;
  }
  function resize(w,h,W,H){
    if(small?.x===w&&small.y===h&&big.x===W&&big.y===H)return;
    release();
    small=uniforms.small.value.set(w,h);
    big=uniforms.big.value.set(W,H);
    count=0;
  }
  function allocate(){
    frame=new THREE.FramebufferTexture(small.x,small.y);
    // The drawing buffer is opaque, see copyReceiver in flight.js.
    frame.format=THREE.RGBFormat;
    frame.internalFormat='RGB8';
    frame.minFilter=frame.magFilter=THREE.LinearFilter;
    const depthTexture=new THREE.DepthTexture(small.x,small.y,THREE.UnsignedInt248Type);
    depthTexture.format=THREE.DepthStencilFormat;
    solid=new THREE.WebGLRenderTarget(small.x,small.y,{depthTexture,stencilBuffer:true});
    renderer.initRenderTarget(solid);
    pictures=[0,1].map(()=>new THREE.WebGLRenderTarget(big.x,big.y,{type:THREE.HalfFloatType,depthBuffer:false}));
    hasDepth=undefined;
  }
  // The depth of the drawing buffer, resolved to one sample a pixel. Where
  // a driver does not give it, only turning keeps the picture.
  function takeDepth(){
    if(hasDepth===false)return;
    if(hasDepth===undefined)while(gl.getError());
    const into=renderer.properties.get(solid).__webglFramebuffer;
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER,into);
    gl.blitFramebuffer(0,0,small.x,small.y,0,0,small.x,small.y,gl.DEPTH_BUFFER_BIT,gl.NEAREST);
    if(hasDepth===undefined){
      hasDepth=gl.getError()===gl.NO_ERROR;
      if(!hasDepth){
        renderer.state.bindFramebuffer(gl.FRAMEBUFFER,into);
        gl.clearDepth(1);gl.clear(gl.DEPTH_BUFFER_BIT);
      }
    }
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  function lost(){release();count=0;}
  renderer.domElement.addEventListener('webglcontextlost',lost);
  return {
    resize,
    // Whether another frame from the same place still adds to the picture.
    get settling(){return still<1.5*turns;},
    get depth(){return hasDepth;},
    // The next frame is of another place: keep nothing of this one.
    forget(){count=0;},
    begin(camera){
      const [x,y]=offsets[turn];
      camera.setViewOffset(small.x,small.y,x,y,small.x,small.y);
      uniforms.offset.value.set(x,-y);
    },
    end(camera){
      camera.clearViewOffset();
      if(!frame)allocate();
      plainProjection.copy(camera.projectionMatrix);
      now.multiplyMatrices(plainProjection,camera.matrixWorldInverse);
      // An eye that is suddenly elsewhere has seen nothing of this before.
      const {position,quaternion}=camera;
      if(position.distanceTo(stood)>Math.max(2,.2*Math.abs(position.y))||quaternion.angleTo(looked)>.35)count=0;
      stood.copy(position);
      looked.copy(quaternion);
      still=count&&now.equals(before)?still+1:0;
      uniforms.back.value.copy(now).invert().premultiply(before);
      uniforms.fresh.value=count===0;
      const {autoClear}=renderer;
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.copyFramebufferToTexture(frame);
      takeDepth();
      const [past,next]=pictures;
      uniforms.frame.value=frame;
      uniforms.depth.value=solid.depthTexture;
      uniforms.past.value=past.texture;
      renderer.autoClear=false;
      try{
        quad.material=gathering;
        renderer.setRenderTarget(next);
        renderer.render(quad,eye);
        quad.material=showing;
        uniforms.past.value=next.texture;
        renderer.setRenderTarget(null);
        renderer.setViewport(0,0,big.x,big.y);
        renderer.render(quad,eye);
      }finally{
        renderer.setViewport(0,0,small.x,small.y);
        renderer.autoClear=autoClear;
        uniforms.past.value=null;
      }
      pictures.reverse();
      before.copy(now);
      turn=(turn+1)%turns;
      count++;
    },
    dispose(){
      renderer.domElement.removeEventListener('webglcontextlost',lost);
      release();gathering.dispose();showing.dispose();geometry.dispose();
    },
  };
}
