// A distant ring for authored stages. Sample the planet in the same
// east/up/south chart as the observer. The landscape never enters ray queries,
// the physics world or the local shadow map.
import {BufferAttribute,BufferGeometry,Group,Matrix2,Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import {worldFrame} from './world.js';
export {worldFrame};
import {spindrift} from './spindrift.js';
import {gameGlintGLSL,seaLightingGLSL} from '../../src/water-optics.js';
import {EFFECTS} from '../../src/effects-shader.js';
import {oceanGLSL,oceanSpectrum} from '../../src/ocean.js';
import {coastalWater,joinCoast,joinGround} from './game-coast.js';
import {grid} from './site.js';
import {groundForm,groundMix} from './ground-form.js';
import {groundField,gameFoldGLSL} from './game-ground.js';
import {createMeadow} from './meadow.js';
import {siteHabitat} from './forest.js';
import {growingSun,plantLight} from './plant-light.js';
import {bakeGameForest,gameForest} from './game-forest.js';
import {landscapeDetail,ringLevels} from './game-detail.js';
import {buildRings,smooth,stride} from '../../presentation/planet-rings.js';
import {refineTerrain} from '../../src/terrain-refine.js';
import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';

// A single terrain classification from the player's feet to the horizon.
// Tiled games supply their own local elevation relative to the landing site.
// Keep the original slope colours for levels with an authored, fixed sky.
export function gameGround(sky){
  const site=sky?worldFrame(sky.latitude,sky.longitude):null;
  const datum=site?Math.max(0,site.height(0,0)):0;
  if(site&&!sky.nadir)site.home=false; // the trail belongs to the explorer, not the authored level
  const form=site&&groundForm(site);
  return (positions,normals)=>{
    const colours=new Uint8Array(normals.length);
    for(let i=0;i<normals.length;i+=3){
      const up=normals[i+1];
      if(site){
        const x=positions[i],z=positions[i+2],h=datum+positions[i+1];
        const {rock,earth,sand,grass,snow}=groundMix(site,x,z,h,up);
        // The middle band of the bed shelters darker soil in hollows.
        // It is evaluated at fixed world coordinates, also on tile edges.
        const shelter=1+Math.max(-.19,Math.min(.13,4*form.sample(x,z,h,up,.5)));
        // Store the substrate beneath the snow. The shader resolves the
        // snowline, lee and recent precipitation for the current view.
        const bedrock=rock+snow;
        colours[i]=(68*bedrock+65*earth+122*sand+38*grass)*shelter;
        colours[i+1]=(56*bedrock+45*earth+94*sand+56*grass)*shelter;
        colours[i+2]=(47*bedrock+29*earth+59*sand+24*grass)*shelter;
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

// Use the explorer's measured midpoint errors to spend the balance of
// the WASM plan. Every split adds two faces. Keep the first ring intact
// for the stage, the tile window and the exact join to a playable bay.
function gameRings(site,half,levels,minStep,budget){
  const settings={...grid,half,levels,minStep};
  const data=buildRings({...settings,height:site.height,reuseKnots:true,relief:groundForm(site)});
  if(levels<=2||budget<2)return data;
  const firstLevel=Math.max(2,Math.ceil(Math.log2(32/minStep)));
  if(firstLevel>=levels)return data;
  const lastLevel=Math.min(levels-1,firstLevel+4);
  const splitsPerLevel=Math.min(4700,Math.floor(.5*budget/(lastLevel+1)));
  if(!splitsPerLevel)return data;
  // Neither the shoreline nor the skyline can split an edge when both
  // endpoints are below the contour band. Avoid the refinement copy and
  // two traversals of every ring for entirely submerged charts.
  const band=4;
  let k=3;
  while(k<data.vertices.length&&data.vertices[k]<-band)k+=stride;
  if(k>=data.vertices.length)return data;
  const cache=new Map(),passes=2,unit=minStep/2**passes;
  const width=half*2**(levels+passes)+1;
  function height(x,z){
    const key=Math.round(x/unit)*width+Math.round(z/unit);
    const known=cache.get(key);
    if(known!==undefined)return known;
    const h=site.height(x,z);
    cache.set(key,h);
    return h;
  }
  return refineTerrain(data,{...settings,height,passes,firstLevel,lastLevel,minElevation:28,
    tolerance:.001,splitsPerLevel,contour:{firstLevel:1,lastLevel:levels-1,elevation:0,
      band,tolerance:.025,splitsPerLevel:Math.min(1400,splitsPerLevel)}});
}

// This is the explorer's mesh producer. Keep the annuli and leave the
// central patch to the authored level or the live WASM terrain tiles.
export function distantRelief(site,extent,sea=false,stage=false,half=grid.half,budget=0,nadir=false){
  const guard=Math.max(16,extent),base=Math.max(0,site.height(0,0));
  const minStep=2*guard/half,levels=ringLevels(guard);
  const {vertices,annuli,centers,coreLength}=gameRings(site,half,levels,minStep,budget);
  const count=vertices.length/stride;
  const coordinates=new Float32Array(count*3),normals=new Float32Array(count*3);
  const elevations=new Float32Array(count),pigments=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    const j=i*stride,x=vertices[j],z=vertices[j+2],h=vertices[j+3];
    // A planetary window has the same bed on both sides. A transition
    // towards the stage height would carve a square valley around it.
    const blend=nadir?1:smooth((Math.max(Math.abs(x),Math.abs(z))-guard)/(guard+65));
    // Preserve the curvature and the resolved surface at each octave.
    // Fade down the first strip to avoid clipping through the level.
    const height=vertices[j+1]-Math.min(h,0)-base;
    const k=3*i;
    coordinates[k]=x;coordinates[k+1]=blend*height-(1-blend)*(sea ? .18 : .6);coordinates[k+2]=z;
    normals[k]=vertices[j+4];normals[k+1]=vertices[j+5];normals[k+2]=vertices[j+6];
    elevations[i]=sea&&blend<1?-1:h;
    const {rock,earth,sand,grass,snow}=groundMix(site,x,z,h,vertices[j+5]);
    const bedrock=rock+snow;
    pigments[k]=.21*bedrock+.17*earth+.41*sand+.083*grass;
    pigments[k+1]=.174*bedrock+.11*earth+.32*sand+.121*grass;
    pigments[k+2]=.144*bedrock+.069*earth+.18*sand+.055*grass;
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
uniform float coast,ringScale;
uniform mat2 seaChart;
varying float offshore;
#ifndef OCEAN_PACKETS
uniform float seconds;
${oceanGLSL}
#endif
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
    #ifdef NADIR_SEA
    vWaterField.xy=position.xz;
    #endif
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
        #ifdef NADIR_SEA
          site.y+=offshore*oceanWave(position.xz,span).z*(1.-smoothstep(900.,1800.,reach));
        #else
          site.y+=offshore*oceanWave(seaChart*(site.xz-uWaterFlow.xy),span).z*(1.-smoothstep(900.,1800.,reach));
        #endif
      }
    }
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

const fragmentShader=/* glsl */`
${gameFoldGLSL}
uniform vec3 landOrigin;
uniform vec3 beam,source,waterBeam;
uniform float diffuse,seconds;
#define OCEAN_PACKETS
${oceanGLSL}
${gameGlintGLSL}
#ifdef NADIR_DAY
  ${seaLightingGLSL}
  #ifndef FX_WATER_LIGHT
  uniform float moonTransmission;
  #endif
#endif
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
    #ifdef NADIR_DAY
    vec3 c=mix(seaAbyss*dayFill(sun.y),reflected,f);
    c+=dayBeam*solarGlint(waterNormal,ray,r,sun,incidence,0.,0.);
    if(moonlight>0.&&moonDirection.y>0.){
      float slope=lunarSlope(oceanParams.w,span,0.);
      c+=dayLunarTint()*(moonlight*moonTransmission*waterGlint(waterNormal,ray,moonDirection,incidence,slope));
    }
    #else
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
  float heightSpan=fwidth(height);
  vec3 c;
  if(height<0.){
    #ifdef FX_WATER_LIGHT
      #ifdef NADIR_SEA
        FxSea sea=FxSea(uColor,uAbyss,uSky,uHorizon,uDepth,uOpacity,uFoam,uTall,uTime);
        vec4 local=fxLitSea(sea,normalize(vUp),-ray,vHigh);
        c=mix(coastGround,local.rgb,local.a);
      #else
      if(offshore<.99999){
        FxSea sea=FxSea(uColor,uAbyss,uSky,uHorizon,uDepth,uOpacity,uFoam,uTall,uTime);
        vec4 local=fxLitSea(sea,normalize(vUp),-ray,vHigh);
        c=mix(coastGround,local.rgb,local.a);
        if(offshore>0.)c=mix(c,openSea(ray,pixel.span),offshore);
      }else c=openSea(ray,pixel.span);
      #endif
      #ifndef NADIR_DAY
      c=mix(horizon,c,exp(-range*.000093*offshore));
      #endif
    #else
      c=openSea(ray,pixel.span);
      #ifndef NADIR_DAY
      c=mix(horizon,c,exp(-range*.000093));
      #endif
    #endif
  }else{
    // Terrain colour depends on elevation, exposure and slope. Texture
    // coordinates remain in metres when the player turns or walks.
    c=landLight(site-landOrigin,height,heightSpan,pixel,n,pigment,beam,source,diffuse);
    #ifndef NADIR_DAY
    c=mix(horizon,c,exp(-range*vec3(.000081,.000096,.00012)));
    #endif
  }
  #ifdef NADIR_DAY
    c=localAir(c,ray,range);
  #endif
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Render-independent reply for an in-process build or a transferable
// worker message. The same buffers survive graphics-context restoration.
export function bakeLandscape({latitude,longitude,extent,sea,stage,quality,nadir},solver){
  if(extent>=30000)return null;
  const site=worldFrame(latitude,longitude);
  const detail=solver?landscapeDetail(solver,{extent,stage,sea,quality,seed:site.seed}):null;
  const reserve=detail?Math.max(0,detail.budget-detail.triangles-(sea?2048:stage?0:4352)):0;
  const geometry=distantRelief(site,extent,sea,stage,detail?.half,reserve,nadir);
  if(detail)detail.triangles=geometry.index.count/3+6*detail.trees;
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
  const half=detail?.half??grid.half;
  const land=groundField({...options,surface:air.surface});
  let water=sea||options.nadir?coastalWater(options.effects,options.waterId):null;
  // Only continue a sheet centred on Nadir's sea level that spans the
  // entire playable bed. An authored pond cannot drive the offshore sea.
  if(water&&!sea){
    const p=options.effects.objects.get(options.waterId).position;
    const {width,height}=water.geometry.parameters;
    const {cote,etendue}=options.terrain??{};
    if(!cote||p.x||p.z||Math.abs(p.y+land.uniforms.datum.value)>.001||
      [width,height].some((d,i)=>d!==2*Math.ceil(etendue.max[i]/cote)*cote))water=null;
  }
  let vertex=vertexShader,defines={},margin=0;
  const seaChart=new Matrix2();
  if(water){
    if(sea)margin=joinCoast(geometry,half,water.geometry);
    // Authored waves move against the wind axis (+omega*t), the deep
    // water spectrum towards +Z. This orthogonal chart is its own inverse.
    const {x,y:z}=water.material.uniforms.uWaterWind.value;
    seaChart.set(z,-x,-x,-z);
    // The local shader also owns the phase history for the foam. Reuse
    // its full entry point and the live uniforms instead of a second clock.
    vertex='#define main localWave\n'+water.material.vertexShader+'\n#undef main\n'+vertexShader;
    defines={FX_WATER_LIGHT:1,FX_LATTICE:1};
    if(water.material.defines.NADIR_SEA)defines.NADIR_SEA=1;
  }
  if(air.surface?.day)defines.NADIR_DAY=1;
  const u={...water?.material.uniforms,coast:{value:Math.max(16,options.extent)},ringScale:{value:1.5/half},
    coastGround:{value:options.ground??new Vector3()},seaChart:{value:seaChart},
    nadirSky:{value:air.texture},...land.uniforms,landOrigin:{value:new Vector3().fromArray(center)},beam:{value:new Vector3()},
    source:{value:new Vector3()},waterBeam:{value:new Vector3()},diffuse:{value:1},seconds:{value:0},
    oceanChart:{value:new Vector4(0,1,0,0)},
    oceanParams:{value:new Vector4(...oceanSpectrum(sea||'calm').params)}};
  if(defines.NADIR_SEA){
    const inputs=water.material.uniforms;
    u.oceanChart=inputs.oceanChart;
    u.oceanParams=inputs.oceanParams;
    u.seconds=inputs.seconds;
  }
  if(options.terrain&&!sea&&(!detail||detail.triangles+4352<=detail.budget))
    margin=joinGround(geometry,half,options.terrain,u.datum.value,water?.geometry);
  const transition=margin&&!sea?{
    nadirEdge:{value:options.terrain.etendue.max.map(x=>Math.ceil(x/options.terrain.cote)*options.terrain.cote)},
    nadirBeam:u.beam,nadirSource:u.source,nadirDiffuse:u.diffuse,
  }:null;
  const mesh=new Mesh(geometry,
    new ShaderMaterial({vertexShader:vertex,defines,fragmentShader:surfaceDetailGLSL+panorama+fragmentShader,uniforms:u,fog:false}));
  const forest=baked.forest?gameForest(baked.forest):null;
  if(forest)mesh.add(forest.group);
  const spray=water&&sea==='storm'?spindrift(u,water.geometry):null;
  if(spray)mesh.add(spray.points);
  mesh.name='Nadir · horizon';
  mesh.position.fromArray(center);
  mesh.raycast=()=>{};
  const handle=sea&&water&&options.effects.objects.get(options.waterId);
  return {mesh,transition,detail:margin&&detail?{...detail,triangles:detail.triangles+margin}:detail,stand:baked.forest?.stand,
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
    land.dispose();
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
  }};
}

// Use the explorer's cell sampler, herb atlas, curved blades and LODs.
// Only the height probe changes. Missing tiles cannot grow floating roots.
export function gameMeadow({latitude,longitude,seed,height,nadir=false}){
  const site=worldFrame(latitude,longitude);
  const group=new Group(),sun=growingSun.clone(),clock={value:0};
  group.name='Nadir · prairie';
  const surface=(x,z)=>height(x,z)??NaN;
  const shade={light:()=>1,stamp:()=>{}};
  const origin={basis:site.basis,home:nadir&&site.home,datum:Math.max(0,site.height(0,0))};
  const habitat=nadir?siteHabitat(site.seed,site):null;
  const meadow=createMeadow(group,surface,shade,sun,clock,null,nadir?(habitat?.seed??site.seed):seed,
    surface,habitat,null,null,null,origin);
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
