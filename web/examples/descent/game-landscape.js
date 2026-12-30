// A distant ring for authored stages. Sample the planet in the same
// east/up/south chart as the observer. The landscape never enters ray queries,
// the physics world or the local shadow map.
import {BufferAttribute,BufferGeometry,Group,Matrix2,Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import {worldFrame} from './world.js';
import {spindrift} from './spindrift.js';
import {gameGlintGLSL} from '../../src/water-optics.js';
import {EFFECTS} from '../../src/effects-shader.js';
import {oceanGLSL,oceanSpectrum} from '../../src/ocean.js';
import {coastalWater,joinCoast} from './game-coast.js';
import {grid} from './site.js';
import {groundForm,groundMix} from './ground-form.js';
import {createMeadow} from './meadow.js';
import {growingSun,plantLight} from './plant-light.js';
import {bakeGameForest,gameForest} from './game-forest.js';
import {landscapeDetail,ringLevels} from './game-detail.js';
import {buildRings,smooth,stride} from '../../presentation/planet-rings.js';
import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';

// A single terrain classification from the player's feet to the horizon.
// Tiled games supply their own local elevation relative to the landing site.
// Keep the original slope colours for levels with an authored, fixed sky.
export function gameGround(sky){
  const site=sky?worldFrame(sky.latitude,sky.longitude):null;
  const datum=site?Math.max(0,site.height(0,0)):0;
  if(site)site.home=false; // the trail belongs to the explorer, not the authored level
  return (positions,normals)=>{
    const colours=new Uint8Array(normals.length);
    for(let i=0;i<normals.length;i+=3){
      const up=normals[i+1];
      if(site){
        const {rock,earth,sand,grass,snow}=groundMix(site,positions[i],positions[i+2],datum+positions[i+1],up);
        colours[i]=128*rock+104*earth+176*sand+92*grass+225*snow;
        colours[i+1]=122*rock+78*earth+152*sand+128*grass+230*snow;
        colours[i+2]=112*rock+52*earth+111*sand+70*grass+240*snow;
      }else{
        const k=smooth((.86-up)/.22);
        colours[i]=92+36*k;
        colours[i+1]=128-6*k;
        colours[i+2]=70+42*k;
      }
    }
    return colours;
  };
}

// This is the explorer's mesh producer. Keep the annuli and leave the
// central patch to the authored level or the live WASM terrain tiles.
export function distantRelief(site,extent,sea=false,stage=false,half=grid.half){
  const guard=Math.max(16,extent),base=Math.max(0,site.height(0,0));
  const minStep=2*guard/half,levels=ringLevels(guard);
  const {vertices,annuli,centers,coreLength}=buildRings({...grid,half,levels,minStep,height:site.height,
    reuseKnots:true,relief:groundForm(site)});
  const count=vertices.length/stride;
  const coordinates=new Float32Array(count*3),normals=new Float32Array(count*3);
  const elevations=new Float32Array(count),pigments=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    const j=i*stride,x=vertices[j],z=vertices[j+2],h=vertices[j+3];
    const blend=smooth((Math.max(Math.abs(x),Math.abs(z))-guard)/(guard+65));
    // Preserve the curvature and the resolved surface at each octave.
    // Fade down the first strip to avoid clipping through the level.
    const height=vertices[j+1]-Math.min(h,0)-base;
    coordinates.set([x,blend*height-(1-blend)*(sea ? .18 : .6),z],3*i);
    normals.set(vertices.subarray(j+4,j+7),3*i);
    elevations[i]=sea&&blend<1?-1:h;
    const {rock,earth,sand,grass,snow}=groundMix(site,x,z,h,vertices[j+5]);
    pigments.set([.21*rock+.17*earth+.41*sand+.083*grass+.78*snow,
      .174*rock+.11*earth+.32*sand+.121*grass+.82*snow,
      .144*rock+.069*earth+.18*sand+.055*grass+.89*snow],3*i);
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(coordinates,3));
  geometry.setAttribute('normal',new BufferAttribute(normals,3));
  geometry.setAttribute('altitude',new BufferAttribute(elevations,1));
  geometry.setAttribute('tint',new BufferAttribute(pigments,3));
  // A finite stage may have a rectangular or irregular edge. Continue
  // the first ring underneath it, without filling a tiled world or lake.
  if(stage){
    const indices=new Uint32Array(annuli.length+coreLength);
    indices.set(annuli);
    indices.set(centers.subarray(0,coreLength),annuli.length);
    geometry.setIndex(new BufferAttribute(indices,1));
  }else geometry.setIndex(new BufferAttribute(annuli,1));
  return geometry;
}

const vertexShader=/* glsl */`
attribute float altitude;
attribute vec3 tint;
varying vec3 site,slope,pigment;
varying float height;
#ifdef FX_WATER_LIGHT
uniform float coast,ringScale,seconds;
uniform mat2 seaChart;
varying float offshore;
${oceanGLSL}
#endif
void main(){
  site=(modelMatrix*vec4(position,1.)).xyz;
  slope=normal;
  height=altitude;
  pigment=tint;
  #ifdef FX_WATER_LIGHT
    // Keep the exact SceneV2 displacement on the border. Only sea
    // vertices participate. The shoreline still uses the survey heights.
    float reach=max(abs(position.x),abs(position.z));
    offshore=smoothstep(.04*coast,.86*coast+18.,reach-coast);
    // Keep interpolation defined on the last row of the transition.
    vUp=vec3(0.,1.,0.);vHigh=0.;
    vWaterWind=vec3(uWaterWind.x,0.,uWaterWind.y);
    vWaterField=vec3(0.);vPastSea=vec3(0.);vSeaOrbit=vec2(0.);
    if(height<0.){
      if(reach<2.1*coast+32.){
        localWave();
        if(offshore==0.){site=vWorld;return;}
        site=mix(vWorld,site,offshore);
      }
      // The mesh only resolves the longer wave groups. Keep the
      // shorter slopes in the fragment, even as the mesh flattens.
      if(reach<1800.){
        float span=reach*ringScale;
        site.y+=offshore*oceanWave(seaChart*(site.xz-uWaterFlow.xy),span).z*(1.-smoothstep(900.,1800.,reach));
      }
    }
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

const fragmentShader=/* glsl */`
uniform highp sampler3D grainField;
uniform vec3 beam,source,waterBeam;
uniform float diffuse,seconds;
${oceanGLSL}
${gameGlintGLSL}
#ifdef FX_WATER_LIGHT
${EFFECTS}
uniform vec3 uColor,uAbyss,uSky,uHorizon,coastGround;
uniform mat2 seaChart;
uniform float uDepth,uOpacity,uFoam,uTall,uTime;
varying vec3 vUp;
varying float vHigh,offshore;
#endif
varying vec3 site,slope,pigment;
varying float height;
vec3 openSea(vec3 ray,float span){
    // The fjord and the outer ocean carry the same wave packets. Once
    // individual facets are subpixel, the unresolved slopes still broaden
    // the reflection. The far bank occludes the sky at grazing incidence.
    vec3 past;
    vec2 orbit;
    vec2 chart=site.xz;
    #ifdef FX_WATER_LIGHT
      chart=seaChart*(site.xz-uWaterFlow.xy);
    #endif
    vec4 waves=oceanWave(chart,span,past,orbit);
    vec2 tilt=waves.xy;
    #ifdef FX_WATER_LIGHT
      vec2 parcel=(chart-orbit).yx;
      if(span<4.&&uFoam>.15){
        vec3 chop=seaChop(parcel,span,seconds)*smoothstep(.15,.80,uFoam);
        tilt+=chop.yx;
        waves.w+=.62*chop.z;
      }
      vec2 foam=uFoam>0.?seaFoam(parcel,span,seconds,oceanParams.y,vec4(waves.w,past),tilt.yx):vec2(0.);
      tilt=seaChart*tilt;
    #endif
    vec3 waterNormal=normalize(vec3(tilt.x,1.,tilt.y));
    vec3 r=reflect(ray,waterNormal);
    float incidence=clamp(dot(-ray,waterNormal),0.,1.);
    float f=.0204+.9796*pow(1.-incidence,5.);
    float visibleSky=smoothstep(-.075,.23,r.y);
    vec3 reflected=mix(vec3(.042,.083,.1)*diffuse,nadirAir(r).rgb,visibleSky);
    vec3 body=vec3(.009,.058,.068);
    #ifdef FX_WATER_LIGHT
      float ct=sqrt(1.-(1.-incidence*incidence)/1.777);
      body=mix(uAbyss,uColor,exp(-(1.-uAbyss)*vec3(.43,.23,.17)*(uDepth/ct)));
    #endif
    vec3 c=mix(body*diffuse,reflected,f);
    float rough=.009+oceanParams.w*(.039+.064*smoothstep(.02,.75,span))
                +.024*smoothstep(.07,.235,waves.w);
    c+=waterBeam*gameGlint(waterNormal,-ray,source,incidence,rough);
    #ifdef FX_WATER_LIGHT
      if(uFoam>0.){
        c+=uFoam*foam.y*vec3(.052,.185,.168)*diffuse*(1.-f);
        vec3 white=vec3(.68,.78,.81)*(diffuse+.043*waterBeam*max(0.,dot(waterNormal,source)));
        c=mix(c,white,uFoam*foam.x*(.52+.37*smoothstep(-.1,.24,waves.w)));
      }
    #endif
    return c;
}
void main(){
  vec3 ray=site-cameraPosition;
  float range=length(ray);
  ray/=range;
  vec3 n=normalize(slope);
  vec3 horizon=nadirAir(normalize(vec3(ray.x,.001,ray.z))).rgb;
  SurfacePixel pixel=surfacePixel(site);
  vec3 c;
  if(height<0.){
    #ifdef FX_WATER_LIGHT
      if(offshore<.99999){
        FxSea sea=FxSea(uColor,uAbyss,uSky,uHorizon,uDepth,uOpacity,uFoam,uTall,uTime);
        vec4 local=fxLitSea(sea,normalize(vUp),-ray,vHigh);
        c=mix(coastGround,local.rgb,local.a);
        if(offshore>0.)c=mix(c,openSea(ray,pixel.span),offshore);
      }else c=openSea(ray,pixel.span);
      c=mix(horizon,c,exp(-range*.000093*offshore));
    #else
      c=openSea(ray,pixel.span);
      c=mix(horizon,c,exp(-range*.000093));
    #endif
  }else{
    // Terrain colour depends on elevation, exposure and slope. Texture
    // coordinates remain in metres when the player turns or walks.
    vec3 rock=texture(grainField,site*.0025).rgb-.5;
    vec3 detail=texture(grainField,site*.047).rgb-.5;
    float up=n.y+.22*rock.x+.15*detail.g;
    float grain=detailWeight(pixel.span,width_plate);
    vec3 ground=pigment*max(.23,1.+rock.z+detail.x);
    n=normalize(n+.17*rock+.29*grain*detail);
    c=ground*(vec3(.38,.47,.61)*diffuse*(.45+.55*up)+beam*max(0.,dot(n,source)));
    c=mix(horizon,c,exp(-range*vec3(.000081,.000096,.00012)));
  }
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Render-independent reply for an in-process build or a transferable
// worker message. The same buffers survive graphics-context restoration.
export function bakeLandscape({latitude,longitude,extent,sea,stage,quality},solver){
  if(extent>=30000)return null;
  const site=worldFrame(latitude,longitude);
  const detail=solver?landscapeDetail(solver,{extent,stage,sea,quality,seed:site.seed}):null;
  const geometry=distantRelief(site,extent,sea,stage,detail?.half);
  const forest=sea?null:bakeGameForest(site,geometry,extent,solver,detail);
  const attributes=Object.entries(geometry.attributes).map(([name,{array,itemSize}])=>({name,array,itemSize}));
  return {attributes,index:geometry.index.array,detail,forest};
}

export function landscapeTransfers(baked){
  if(!baked)return [];
  const buffers=[baked.index.buffer,...baked.attributes.map(a=>a.array.buffer)];
  for(const batch of baked.forest?.batches??[])buffers.push(batch.matrices.buffer,batch.colours.buffer);
  return buffers;
}

export function gameLandscape(options,air,panorama,baked=bakeLandscape(options,options.solver)){
  if(!baked)return null;
  const {center,sea}=options,{detail,attributes,index}=baked;
  const geometry=new BufferGeometry();
  for(const {name,array,itemSize} of attributes)geometry.setAttribute(name,new BufferAttribute(array,itemSize));
  geometry.setIndex(new BufferAttribute(index,1));
  const water=sea?coastalWater(options.effects,options.waterId):null;
  const half=detail?.half??grid.half;
  let vertex=vertexShader,defines={},margin=0;
  const seaChart=new Matrix2();
  if(water){
    margin=joinCoast(geometry,half,water.geometry);
    // Authored waves move against the wind axis (+omega*t), the deep
    // water spectrum towards +Z. This orthogonal chart is its own inverse.
    const {x,y:z}=water.material.uniforms.uWaterWind.value;
    seaChart.set(z,-x,-x,-z);
    // The local shader also owns the phase history for the foam. Reuse
    // its full entry point and the live uniforms instead of a second clock.
    vertex='#define main localWave\n'+water.material.vertexShader+'\n#undef main\n'+vertexShader;
    defines={FX_WATER_LIGHT:1,FX_LATTICE:1};
  }
  const u={...water?.material.uniforms,coast:{value:Math.max(16,options.extent)},ringScale:{value:1.5/half},
    coastGround:{value:options.ground??new Vector3()},seaChart:{value:seaChart},
    nadirSky:{value:air.texture},grainField:{value:air.density},beam:{value:new Vector3()},
    source:{value:new Vector3()},waterBeam:{value:new Vector3()},diffuse:{value:1},seconds:{value:0},
    oceanChart:{value:new Vector4(0,1,0,0)},
    oceanParams:{value:new Vector4(...oceanSpectrum(sea||'calm').params)}};
  const mesh=new Mesh(geometry,
    new ShaderMaterial({vertexShader:vertex,defines,fragmentShader:surfaceDetailGLSL+panorama+fragmentShader,uniforms:u,fog:false}));
  const forest=baked.forest?gameForest(baked.forest):null;
  if(forest)mesh.add(forest.group);
  const spray=water&&sea==='storm'?spindrift(u,water.geometry):null;
  if(spray)mesh.add(spray.points);
  mesh.name='Nadir · horizon';
  mesh.position.fromArray(center);
  mesh.raycast=()=>{};
  const handle=water&&options.effects.objects.get(options.waterId);
  return {mesh,detail:margin&&detail?{...detail,triangles:detail.triangles+margin}:detail,stand:baked.forest?.stand,
    animate(seconds){
      u.seconds.value=seconds;
      if(handle)mesh.quaternion.copy(handle.quaternion);
    },update(direction,colour,direct,diffuse,water=direct){
    u.source.value.fromArray(direction);
    u.beam.value.set(colour.r,colour.g,colour.b).multiplyScalar(1.47*direct);
    u.waterBeam.value.set(colour.r,colour.g,colour.b).multiplyScalar(6*water);
    u.diffuse.value=diffuse;
  },dispose(){
    spray?.dispose();
    forest?.dispose();
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
  }};
}

// Use the explorer's cell sampler, herb atlas, curved blades and LODs.
// Only the height probe changes. Missing tiles cannot grow floating roots.
export function gameMeadow({latitude,longitude,seed,height}){
  const site=worldFrame(latitude,longitude);
  const group=new Group(),sun=growingSun.clone(),clock={value:0};
  group.name='Nadir · prairie';
  const surface=(x,z)=>height(x,z)??NaN;
  const shade={light:()=>1,stamp:()=>{}};
  const origin={basis:site.basis,home:false,datum:Math.max(0,site.height(0,0))};
  const meadow=createMeadow(group,surface,shade,sun,clock,null,seed,surface,null,null,null,null,origin);
  for(const blade of group.children){
    blade.material.defines.LINEAR_MEADOW=1;
    blade.raycast=()=>{};
  }
  return {group,light(direction,transmission){
    sun.fromArray(direction);
    const day=plantLight(sun).value;
    day.multiplyScalar(.55+.45*transmission);
    for(const blade of group.children)blade.material.uniforms.plantDay.value.copy(day);
  },animate(seconds,camera){
    clock.value=seconds;
    const eye=camera.position;
    for(const blade of group.children)blade.material.uniforms.plantWind.value.set(2.4,1.1,seconds,0);
    meadow.update(eye.y-(height(eye.x,eye.z)??0),camera);
  },dispose(){
    group.removeFromParent();
    meadow.dispose();
    for(const blade of group.children){blade.geometry.dispose();blade.material.dispose();}
  }};
}
