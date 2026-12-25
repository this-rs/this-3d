// Opaque depth terminates rays inside the fire. The two linear colour
// buffers share a camera and viewport but never share a depth attachment.
import * as THREE from 'three';

export function createCameraPass(renderer){
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const options={type:hdr?THREE.HalfFloatType:THREE.UnsignedByteType};
  const base=new THREE.WebGLRenderTarget(1,1,{...options,depthTexture:new THREE.DepthTexture(1,1)});
  const light=new THREE.WebGLRenderTarget(1,1,{...options,depthBuffer:false,
    generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});
  const material=new THREE.ShaderMaterial({
    uniforms:{base:{value:base.texture},light:{value:light.texture},depth:{value:base.depthTexture},
      optics:{value:new THREE.Vector3()}},
    vertexShader:`
      varying vec2 coord;
      void main(){
        coord=uv;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader:`
      #include <common>
      #include <dithering_pars_fragment>
      uniform sampler2D base;
      uniform sampler2D light;
      uniform highp sampler2D depth;
      uniform vec3 optics;
      varying vec2 coord;
      // Depth of field on the solid scene. The flame is at the focus plane.
      // WebGL perspective depth is affine in reciprocal camera distance.
      vec3 focus(){
        float z=texture2D(depth,coord).r;
        float invDist=mix(1./optics.x,1./optics.y,z);
        float blur=min(.014,.010*abs(optics.z*invDist-1.));
        vec2 size=vec2(textureSize(base,0));
        vec3 colour=texture2D(base,coord).rgb;
        if(blur*size.y<.45)return colour;
        vec2 dir=vec2(1.,0.);
        for(int i=1;i<=12;i++){
          vec2 offset=dir*sqrt(float(i)/12.)*blur*vec2(size.y/size.x,1.);
          colour+=textureLod(base,coord+offset,0.).rgb;
          dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
        }
        return colour/13.;
      }
      // Four bilinear taps at each scale suppress the grid of the coarsest
      // mip levels. The soft spread tracks the brightest parts of the plume.
      vec3 spread(float level){
        vec2 d=.54*exp2(level)/vec2(textureSize(light,0));
        return .25*(textureLod(light,coord+d,level).rgb+
          textureLod(light,coord-d,level).rgb+
          textureLod(light,coord+vec2(d.x,-d.y),level).rgb+
          textureLod(light,coord+vec2(-d.x,d.y),level).rgb);
      }
      void main(){
        // Resolve subpixel variations between adjacent ray samples.
        vec4 plume=textureLod(light,coord,0.);
        vec2 d=.56/vec2(textureSize(light,0));
        plume.rgb=.39*plume.rgb+.1525*(textureLod(light,coord+d,0.).rgb+
          textureLod(light,coord-d,0.).rgb+textureLod(light,coord+vec2(d.x,-d.y),0.).rgb+
          textureLod(light,coord+vec2(-d.x,d.y),0.).rgb);
        float scale=log2(float(textureSize(light,0).y)/650.);
        vec3 glow=.043*spread(1.75+scale)+.022*spread(3.75+scale)+.008*spread(5.5+scale)+.006*spread(7.+scale);
        vec3 scene=focus();
        vec3 radiance=scene*(1.-clamp(plume.a,0.,1.))+plume.rgb+glow*vec3(1.,.72,.47);
        // Gentle highlight shoulder with a colour-preserving toe.
        vec2 radial=coord-.5;
        radiance*=1.08-.63*dot(radial,radial);
        vec3 colour=1.-exp(-max(radiance,vec3(0.)));
        gl_FragColor=vec4(colour,1.);
        #include <colorspace_fragment>
        #include <dithering_fragment>
      }
    `,
    dithering:true,toneMapped:false,depthTest:false,depthWrite:false,
  });
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  quad.frustumCulled=false;
  const screen=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const size=new THREE.Vector2();
  return {
    depthTexture:base.depthTexture,
    render(scene,flame,camera,distance){
      material.uniforms.optics.value.set(camera.near,camera.far,distance);
      renderer.getDrawingBufferSize(size);
      base.setSize(size.x,size.y);light.setSize(size.x,size.y);
      renderer.setRenderTarget(base);
      renderer.render(scene,camera);
      renderer.setRenderTarget(light);
      renderer.setClearColor(0,0);
      renderer.render(flame,camera);
      renderer.setRenderTarget(null);
      renderer.render(quad,screen);
    },
    dispose(){
      quad.geometry.dispose();material.dispose();
      base.dispose();light.dispose();
    },
  };
}
