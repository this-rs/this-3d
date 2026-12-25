import * as T from 'three';

const vertexShader=/* glsl */`
varying vec2 coord;
void main(){
  coord=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;

// Linear eye depth from the perspective depth buffer. The diameter of a
// defocus disc is proportional to the difference in inverse depths.
const sampling=/* glsl */`
uniform sampler2D frame,distances;
uniform vec2 clips,pixel;
uniform float lens,focus,scale;
varying vec2 coord;
float inverseZ(vec2 uv){
  return mix(1./clips.x,1./clips.y,texture2D(distances,uv).r);
}
// Opposing samples cancel the slope of a flat, tilted plate.
// Radii and depth differences are in millimetres.
float horizon(float delta,float radius){
  return delta*inversesqrt(radius*radius+delta*delta)*(1.-smoothstep(1.7,4.2,abs(delta)));
}
float visibility(float z){
  float depth=1./z;
  float phase=3.14159*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
  vec2 d=vec2(cos(phase),sin(phase));
  float sum=0.;
  for(int i=0;i<10;i++){
    float s=(float(i)+.5)*.1;
    float radius=.115+1.6*s*s;
    vec2 offset=d*pixel*(scale*z*radius);
    float a=depth-1./inverseZ(coord+offset);
    float b=depth-1./inverseZ(coord-offset);
    sum+=max(0.,horizon(a,radius)+horizon(b,radius)-.07);
    d=mat2(-.73737,.67549,-.67549,-.73737)*d;
  }
  return exp(-.147*sum);
}`;

const fragmentShader=sampling+/* glsl */`
uniform bool accumulated;
void main(){
  float z=inverseZ(coord);
  float radius=min(13.,abs(z-focus)*lens);
  vec3 center=texture2D(frame,coord).rgb;
  vec3 color=center;
  float weight=1.;
  // Integrate a spiral of samples, rejecting sharp foreground objects
  // when gathering out-of-focus background light.
  if(radius>.55){
    vec2 d=vec2(1.,0.);
    for(int i=0;i<20;i++){
      float stepRadius=radius*sqrt((float(i)+.5)/20.);
      vec2 uv=coord+pixel*stepRadius*d;
      float sampleZ=inverseZ(uv);
      float w=sampleZ<z ? 1. : smoothstep(-1.,1.,abs(sampleZ-focus)*lens-stepRadius);
      color+=texture2D(frame,uv).rgb*w;
      weight+=w;
      d=mat2(-.73737,.67549,-.67549,-.73737)*d;
    }
  }
  color/=weight;
  // Broad highlight shoulder, preserving colour in reflected light cards.
  if(!accumulated)color*=mix(visibility(z),1.,smoothstep(2.,11.,radius));
  color*=1.08;
  color=clamp((color*(2.51*color+.03))/(color*(2.43*color+.59)+.14),0.,1.);
  vec2 q=coord-.5;
  color*=1.-.52*dot(q,q);
  gl_FragColor=vec4(color,1.);
  #include <colorspace_fragment>
}`;

export function viewfinder(){
  const uniforms={
    frame:{value:null},distances:{value:null},pixel:{value:new T.Vector2()},
    clips:{value:new T.Vector2()},focus:{value:0},lens:{value:0},scale:{value:0},
    accumulated:{value:false},weight:{value:1}
  };
  const geometry=new T.PlaneGeometry(2,2);
  const screen=new T.Camera();
  const common={uniforms,vertexShader,depthTest:false,depthWrite:false};
  const display=new T.ShaderMaterial({...common,fragmentShader});
  const integrate=new T.ShaderMaterial({...common,fragmentShader:sampling+`
    uniform float weight;
    void main(){
      vec3 color=texture2D(frame,coord).rgb*visibility(inverseZ(coord));
      gl_FragColor=vec4(color*weight,1.);
    }`,transparent:true,blending:T.AdditiveBlending});
  const plane=new T.Mesh(geometry,display);
  plane.frustumCulled=false;
  function bind(frame,camera){
    uniforms.frame.value=frame.texture;
    uniforms.distances.value=frame.depthTexture;
    uniforms.pixel.value.set(1/frame.width,1/frame.height);
    uniforms.clips.value.set(camera.near,camera.far);
    uniforms.scale.value=.5*frame.height*camera.projectionMatrix.elements[5];
  }
  return {
    add(renderer,frame,camera,sum,i,count){
      bind(frame,camera);
      uniforms.weight.value=1/count;
      plane.material=integrate;
      renderer.setRenderTarget(sum);
      renderer.autoClear=i===0;
      try{renderer.render(plane,screen);}
      finally{renderer.autoClear=true;}
    },
    present(renderer,frame,camera,focus,aperture,sum){
      bind(frame,camera);
      uniforms.accumulated.value=!!sum;
      if(sum)uniforms.frame.value=sum.texture;
      uniforms.focus.value=1/focus;
      uniforms.lens.value=uniforms.scale.value*aperture;
      plane.material=display;
      renderer.setRenderTarget(null);
      renderer.render(plane,screen);
    },
    dispose(){display.dispose();integrate.dispose();geometry.dispose();}
  };
}
