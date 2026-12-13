import {
  Color, DoubleSide, FrontSide, NoBlending, NoColorSpace, ShaderMaterial,
  Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import {sphereLensSide} from './near-face.js';
import {buildSceneV2} from '../../src/scene-v2.js';

// A diagnostic pass, not the physical material or a replacement for it.
// Reuses the rasterizer's primitive geometry, transforms, camera and clipping.
export function rasterPrimarySurfaces(scene, width, height, {twoSided = false, rasterPolicy = false} = {}) {
  const built = buildSceneV2(scene, {quality:'high'});
  let renderer, target;
  const materials = [];
  try {
    const {camera, objects} = built;
    if (!camera.isPerspectiveCamera || objects.size > 254 ||
        [...objects.values()].some(object => !object.isMesh)) {
      throw new TypeError('Expected the bounded perspective optics fixture with primitive meshes');
    }
    const names = scene.nodes.filter(n => n.visible !== false).map(n => n.id).sort();
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer = new WebGLRenderer({antialias:false, alpha:false});
    target = new WebGLRenderTarget(width, height, {samples:0});
    target.texture.colorSpace = NoColorSpace;
    renderer.setRenderTarget(target);
    renderer.setClearColor(new Color(0,0,0), 0);
    renderer.clear();
    for (const [name, object] of objects) {
      const source=scene.nodes.find(node=>node.id===name);
      const side=rasterPolicy && name==='lens'
        ? sphereLensSide(object,source,camera,object.material.side,object.material.transmission>0)
        : twoSided ? DoubleSide : FrontSide;
      const material = new ShaderMaterial({
        uniforms: {
          id: {value:names.indexOf(name) + 1},
          clip: {value:new Vector2(camera.near, camera.far)},
        },
        toneMapped:false, blending:NoBlending, side,
        vertexShader:`
          varying float forwardDepth;
          void main() {
            vec4 viewPosition = modelViewMatrix * vec4(position,1.0);
            forwardDepth = -viewPosition.z;
            gl_Position = projectionMatrix * viewPosition;
          }`,
        fragmentShader:`
          uniform float id;
          uniform vec2 clip;
          varying float forwardDepth;
          void main() {
            float q = floor(clamp((forwardDepth-clip.x)/(clip.y-clip.x),0.0,1.0)*16777215.0+0.5);
            gl_FragColor = vec4(floor(q/65536.0),mod(floor(q/256.0),256.0),mod(q,256.0),id)/255.0;
          }`,
      });
      materials.push(material);
      object.material = material;
    }
    renderer.render(built.scene, camera);
    const raw = new Uint8Array(width*height*4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, raw);
    if (renderer.getContext().getError() !== 0) throw new Error('Surface pass failed');
    const ids = new Uint32Array(width*height), depth = new Float32Array(ids.length);
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      const p=y*width+x, i=((height-1-y)*width+x)*4;
      ids[p]=raw[i+3];
      if (ids[p]) depth[p]=camera.near+(camera.far-camera.near)*
        (65536*raw[i]+256*raw[i+1]+raw[i+2])/16777215;
    }
    return {ids,depth};
  } finally {
    for (const material of materials) material.dispose();
    built.dispose();
    target?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
}

// A fixed one-pixel Chebyshev band around either ID discontinuity. This is
// independent of colour residuals; every pixel remains represented in output.
export function partitionSurfaces(a, b, delta, width, height, lensId, tolerance) {
  const n=width*height;
  if ([a.ids,b.ids,a.depth,b.depth,delta].some(v=>v.length!==n) || !(tolerance>0)) {
    throw new RangeError('Expected registered optical frames and a positive depth tolerance');
  }
  const masks=new Uint8ClampedArray(n*4);
  const regions={edge:null,lens:null,other:null};
  for (const key of Object.keys(regions)) {
    regions[key]={pixels:0,idMismatch:0,depthOver:0,maxComparableDepthM:0,colorChanged:0,colorMax:0,deltaSum:0};
  }
  for (let y=0;y<height;y++) for(let x=0;x<width;x++){
    const i=y*width+x;
    let edge=false;
    for(let dy=-1;dy<=1&&!edge;dy++) for(let dx=-1;dx<=1;dx++){
      if (x+dx<0||x+dx>=width||y+dy<0||y+dy>=height) continue;
      const j=i+dy*width+dx;
      if (a.ids[i]!==a.ids[j]||b.ids[i]!==b.ids[j]) {edge=true;break;}
    }
    const lens=a.ids[i]===lensId||b.ids[i]===lensId;
    const r=regions[edge?'edge':lens?'lens':'other'];
    r.pixels++;
    const mismatch=a.ids[i]!==b.ids[i];
    if (mismatch) r.idMismatch++;
    let over=false;
    if (!mismatch && a.ids[i]!==0) {
      const depth=Math.abs(a.depth[i]-b.depth[i]);
      r.maxComparableDepthM=Math.max(r.maxComparableDepthM,depth);
      if (depth>tolerance) {r.depthOver++;over=true;}
    }
    if (delta[i]) r.colorChanged++;
    r.colorMax=Math.max(r.colorMax,delta[i]);
    r.deltaSum+=delta[i];
    masks.set([mismatch?255:0,over?255:0,delta[i],edge?192:lens?224:255],4*i);
  }
  return {regions,masks};
}
