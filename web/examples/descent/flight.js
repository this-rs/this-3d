import {reliefChart} from './relief-material.js';
import {impactTerrain} from './surface-material.js';
import {followHail,sampleHail} from './hail-lens.js';
import {packCanopies,createTransmission} from './transmission.js';
import {createBodyShadow} from './body-shadow.js';
import {createNadirRenderer,waitForRestore,checkDevice} from './render-support.js';
import * as THREE from 'three';
import {stride} from '../../presentation/planet-rings.js';
import {lakeWind,restoreWind} from './lake-wind.js';
import {substrate,trailMask,bedding,tile} from './soil.js';
import {worldFrame,pickLocation} from './world.js';
import {createPlanetMap,restorePlanetMap} from './planet-map.js';
import {createBodyContact} from './walk.js';
import {createFooting} from './footing.js';
import {createTracks} from './tracks.js';
import {footResponse} from './foot-response.js';
import {snowChart,flatSnow} from './biome.js';
import {createHabitat} from './habitat.js';
import {createCloudColumns} from './software-clouds.js';
import {stormView} from './storm-view.js';
import {plantWeather} from './plant-light.js';
import {precipitationAt,precipitationChart,rainImpacts,precipitationExtinction,inspectionSnowRate,beamObscuration} from './precipitation.js';
import {terrainJournal} from './compaction.js';
import {surfaceWater,setSurfaceStocks,snowDepth,retainedSnow} from './surface-water.js';
import {createWaterContact} from './water-contact.js';
import {createSnowfall} from './snowfall.js';
import {createRunoffMap} from './runoff-map.js';
import {createTread} from './tread.js';
import {bakeFloor} from './forest-floor.js';
import {grid,radius,route,flightClearance,fov,fieldOfView,eyeHeight,selectTerrain} from './site.js';
import {pixelShare} from './pixel.js';
import {createRebuild} from './rebuild.js';
import {flightPreparation} from './flight-preparation.js';
import {regionalFloor,groundVertex,groundFragment,skyVertex,skyFragment,cloudFragment} from './shaders.js';
import {reliefMap} from './relief.js';
import {globalSun,projectSun,solarAtTime,solarTime} from '../../src/solar-position.js';
import {lunarSky} from '../../src/lunar-sky.js';
import {createNightSky} from '../../src/night-sky.js';
import {lightSpectrum} from '../../src/light-spectrum.js';
import {moonAtSea,waterMoon} from './water-moon.js';
import {sunMask} from './sun.js';
import {createForest,moundsOf} from './forest.js';
import {barkTexture,leafTexture} from './wood.js';
import {around,createGrove} from './grove.js';
import {createTreeline,slopesAround} from './treeline.js';
import {lightPeople} from './people-light.js';
import {districtSite} from './district-site.js';
import {streetDeck,streetObstacles} from './district-walk.js';
import {createTown} from './district.js';
import {createWaterfront} from './waterfront.js';
import {shadeBanks} from './roof-shade.js';
import {snowTexels,groundLayers,mineralTexels,mineralLayers} from './material-array.js';
import {loadScans} from './scans.js';
import {loadTrees,treeShape} from './timber.js';
import {createSunMap} from './sun-map.js';
import {createImpostors} from './impostor.js';
import {chartSize,spans,terrainJob} from './geography.js';
import {foliageAtlas} from './foliage.js';
import {twigAtlas} from './twigs.js';
import {prepareSite,primeStand} from './site-jobs.js';
import {depositChart} from './sediment.js';
import {beamTransmission} from './game-sky.js';
import {atmosphere,weatherField,cloudDetail,cloudFloor,cloudCeiling} from './weather.js';
import {createObserverLod} from '../../src/observer-lod.js';
import {createHiker,trailPose} from './hiker.js';
import {createSwimmer} from './swimmer.js';
import {createShore} from './shore.js';
import {createLake} from './wake-surface.js';
import {openOcean} from '../../src/ocean.js';
import {createSeaFlow,currentMap,siteSpectrum,coastalTexture} from './sea-flow.js';
import {createOcean} from './ocean-surface.js';
import {createBreakers,throughWater} from '../../src/breakers.js';
import {createRunoff} from './runoff.js';
import {createWaterline,waterlineScissors} from './waterline.js';
import {createSubmerged} from './submerged.js';
import {createCaustics} from './caustics.js';
import {lakeFloorFragment,undersideFragment,seesUnderwaterMirror} from './underwater.js';
import {createAvatar} from './avatar.js';
import {createSurfaceWake} from '../../src/surface-wake.js';
import {createSplash} from './splash.js';
import {createFroth} from './froth.js';

function sunlight(origin,solar){
  return new THREE.Vector3().fromArray(projectSun(origin.basis,solar)).normalize();
}

// With a scale output, concentrate the same target on the orbital disc.
// Without it the scissor refers to the original camera projection.
export function cloudScissor(camera,{width,height,scissor},scale){
  if(scale)scale.value=1;
  camera.updateMatrixWorld();
  const m=camera.matrixWorldInverse.elements,p=camera.projectionMatrix.elements;
  // Planet centre (0,-radius,0) in eye coordinates, positive depth forward.
  const x=m[12]-radius*m[4],y=m[13]-radius*m[5],z=radius*m[6]-m[14];
  // Allow for rounding in the float shell intersection and at the limb.
  const guard=128,outer=radius+cloudCeiling+guard;
  if(z< -outer)return scissor.set(0,0,0,0);
  if(z<=outer){
    // Inside the inner sphere, inward rays cannot see the front shell.
    // Test the least inward corner. A single upward ray needs the sky.
    if(Math.hypot(x,y,z)<radius+cloudFloor-guard &&
       z-Math.abs(x)/p[0]-Math.abs(y)/p[5]>guard)return scissor.set(0,0,0,0);
    return scissor.set(0,0,width,height);
  }
  // Each pair of tangents solves (x - slope*z)^2 = r^2*(1 + slope^2).
  // Use both projected axes independently, including for off-axis views.
  const k=z*z-outer*outer,sx=.5*width*p[0]/k,sy=.5*height*p[5]/k;
  const ox=sx*x*z,oy=sy*y*z;
  const rx=sx*outer*Math.sqrt(k+x*x),ry=sy*outer*Math.sqrt(k+y*y);
  // Fit both tangents with a two-texel guard for the bilinear filter.
  // Round only the scissor, never the projection: even a one-texel
  // change of scale would shift every sample as the camera descends.
  let span=1;
  if(scale&&width>4&&height>4){
    span=scale.value=Math.min(1,Math.max(.5,
      (Math.abs(ox)+rx)/(.5*width-2),(Math.abs(oy)+ry)/(.5*height-2)));
  }
  const cx=.5*width+ox/span,cy=.5*height+oy/span;
  const dx=rx/span,dy=ry/span;
  const left=Math.max(0,Math.floor(cx-dx)-1),bottom=Math.max(0,Math.floor(cy-dy)-1);
  const right=Math.min(width,Math.ceil(cx+dx)+1),top=Math.min(height,Math.ceil(cy+dy)+1);
  if(right<=left||top<=bottom)return scissor.set(0,0,0,0);
  return scissor.set(left,bottom,right-left,top-bottom);
}

// The submerged shortcut requires the shore filter to be at most .8 m
// (all its triangles are below -.81 m). Bring it in before the mirror
// starts so their first draws never coincide during a normal descent.
const lakeShortcut=1500;
const ridgeShortcut=1200;
const nearVegetation=720;
const contactHeight=8;

function terrain(scene,uniforms,camera,data,tread,stencil,tiles) {
  const {vertices,annuli,centers,coreLength,coreEnds}=data;
  const buffer=new THREE.InterleavedBuffer(vertices,stride);
  const surface=defines=>new THREE.ShaderMaterial({uniforms,vertexShader:groundVertex,
    fragmentShader:groundFragment,defines:stencil?defines:{...defines,SOFTWARE_CUT:1}});
  // Specialise only when all vertices at both morph endpoints agree.
  // This keeps the near pass free of cloud, snow and lake lookups.
  const direct=surface({}),littoral=surface({LITTORAL:1}), reflected=surface({MIRROR:1});
  const globe=surface({GLOBE:1}),regional=surface({REGIONAL:1});
  // Use the same wind-driven interface from flight through dry land.
  // Local fluid, body and optical inputs are selected by the simulation,
  // independently of the camera easing into walking mode.
  const approach=surface({LITTORAL:1,WIND_ONLY:1}),openLake=surface({LAKE:1,WIND_ONLY:1});
  const walker=surface({LITTORAL:1,WIND_ONLY:1,WALKER:1});
  const foot=surface({FOOT:1}), ridge=surface({RIDGE:1}), lake=surface({LAKE:1});
  const reflectedRidge=surface({MIRROR:1,RIDGE:1});
  const reflectedFoot=surface({MIRROR:1,FOOT:1});
  const lakeFloor=new THREE.ShaderMaterial({uniforms,vertexShader:groundVertex,fragmentShader:lakeFloorFragment});
  const submergedTread=new THREE.ShaderMaterial({uniforms,vertexShader:groundVertex,fragmentShader:lakeFloorFragment,defines:{TREAD:1}});
  const passes=[[direct,foot,ridge,lake],[reflected,reflectedFoot,reflectedRidge],[lakeFloor]];
  function patch(indices) {
    const g=new THREE.BufferGeometry();
    for(const [name,size,offset] of [['position',3,0],['elevation',1,3],['slopeLevel',4,4],['parent',4,8],['parentSlope',3,12]])
      g.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,size,offset));
    g.setIndex(new THREE.BufferAttribute(indices,1));
    const mesh=new THREE.Mesh(g,direct);
    mesh.frustumCulled=false;
    scene.add(mesh);
    return mesh;
  }
  const center=patch(centers);
  // Only actual samples covered by the walking mesh mask the base.
  // Hardware stencil rejection lets the driver skip expensive hidden
  // lake and rock fragments. Discard in the general fragment shader
  // forces late depth tests even when the walker is out at sea.
  const surfaces=[littoral,foot,ridge,lake,approach,openLake,walker];
  const overlays=[littoral,foot,ridge,walker].map(base=>{
    const overlay=surface({...base.defines,TREAD:1});
    overlay.stencilWrite=stencil;
    overlay.stencilRef=1;
    overlay.stencilZPass=THREE.ReplaceStencilOp;
    return overlay;
  });
  const ground=new THREE.Mesh(tread.geometry,overlays[0]);
  ground.renderOrder=-3;
  function walkingMaterial(contact){
    const {min,max}=tread.geometry.boundingBox;
    // The dry shortcut omits the upland material and distant shadows.
    // Its domain must match the stationary terrain in geography.js.
    const farX=Math.max(Math.abs(min.x),Math.abs(max.x));
    const farZ=Math.max(Math.abs(min.z),Math.abs(max.z));
    return overlays[min.y>1350?2:min.y>.81&&max.y<600&&farX*farX+farZ*farZ<51*51?1:contact?0:3];
  }
  // Deep lake triangles are only a coverage and depth receiver. A
  // grazing pixel can cross dozens of tiny slivers, each re-running the
  // optics. Mark visible samples first, then trace one world ray per
  // covered pixel. The beach keeps its own bathymetry and wet/dry test.
  const mask=new THREE.ShaderMaterial({uniforms,defines:{LAKE:1},vertexShader:groundVertex,
    fragmentShader:'void main(){gl_FragColor=vec4(0.);}',colorWrite:false,
    stencilWrite:true,stencilFunc:THREE.EqualStencilFunc,stencilFuncMask:1,
    stencilRef:2,stencilZPass:THREE.ReplaceStencilOp});
  const resolveMaterial=defines=>new THREE.ShaderMaterial({
    uniforms,defines,fragmentShader:groundFragment,
    vertexShader:`varying vec3 site,vSlope;
      varying float h;
      void main(){
        vec3 sight=vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
        site=cameraPosition+12000.*sight;
        vSlope=vec3(0.,1.,0.);
        h=-144.;
        gl_Position=vec4(position.xy,0.,1.);
      }`,depthWrite:false,depthTest:false,stencilWrite:true,stencilFunc:THREE.EqualStencilFunc,stencilRef:2,
  });
  // The full-screen vertex has no terrain cut or localGrid varying.
  const waterResolve=resolveMaterial({LAKE:1}),windResolve=resolveMaterial({LAKE:1,WIND_ONLY:1});
  const resolve=new THREE.Mesh(new THREE.PlaneGeometry(2,2),windResolve);
  resolve.frustumCulled=resolve.visible=false;
  center.renderOrder=-2;
  resolve.renderOrder=-1;
  scene.add(resolve);
  ground.frustumCulled=false;
  scene.add(ground);
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  const {blocks,cores,begin}=tiles;
  for(const block of [...blocks,...cores]){
    block.box=new THREE.Box3(new THREE.Vector3().fromArray(block.min),
      new THREE.Vector3().fromArray(block.max)).expandByScalar(.01);
  }
  // Keep the vertex data resident. Each pass gets an index stream that
  // only changes on entering/leaving a block, including on a LOD switch.
  // Stable order within a material preserves coverage at shared edges.
  const streams=passes.map(materials=>{
    const mesh=patch(new Uint32Array(annuli.length));
    mesh.material=materials;
    const index=mesh.geometry.index;
    index.setUsage(THREE.DynamicDrawUsage);
    // The first allocation (also after context restoration) uploads the
    // whole array. Retire pending ranges only once the upload has run.
    index.onUpload(()=>index.clearUpdateRanges());
    return {mesh,ends:new Int32Array(materials.length),visible:new Int8Array(blocks.length).fill(-1),
      offsets:new Int32Array(blocks.length).fill(-1)};
  });
  function pack({mesh,visible,offsets,ends}) {
    const geometry=mesh.geometry,index=geometry.index;
    const ranges=index.updateRanges,pending=ranges.length;
    let offset=0,dirty=-1;
    for(let i=0;i<mesh.material.length;i++) {
      for(let k=0;k<blocks.length;k++)if(visible[k]===i) {
        const {indices}=blocks[k];
        // Blocks are immutable. Reuse any that kept their slots, even
        // when an earlier batch changed or a material was reassigned.
        if(offsets[k]!==offset){
          if(dirty<0)dirty=offset;
          index.array.set(indices,offset);
          offsets[k]=offset;
        }else if(dirty>=0){
          index.addUpdateRange(dirty,offset-dirty);
          dirty=-1;
        }
        offset+=indices.length;
      }
      ends[i]=offset;
    }
    if(dirty>=0)index.addUpdateRange(dirty,offset-dirty);
    // A second selection before upload can shorten the stream. Keep
    // outstanding writes to reused slots, but drop the unused tail.
    if(pending){
      let n=0;
      for(const range of ranges)if(range.start<offset){
        range.count=Math.min(range.count,offset-range.start);
        ranges[n++]=range;
      }
      ranges.length=n;
    }
    if(ranges.length)index.needsUpdate=true;
  }
  // Keep the index order independent of the current shader. Consecutive
  // batches sharing a material are one draw. Changing a program alone
  // never invalidates all the indices on the GPU.
  function group(stream,changed){
    const {mesh,ends}=stream;
    // Unchanged frames and ordinary turns need no new Three group objects.
    let mask=0;
    for(let i=1;i<ends.length;i++){
      if(mesh.material[i]!==mesh.material[0])mask|=1<<i;
    }
    if(!changed&&mask===stream.groups)return;
    stream.groups=mask;
    const geometry=mesh.geometry;
    geometry.clearGroups();
    let start=0;
    for(let i=0;i<ends.length;i++){
      if(ends[i]===start)continue;
      const last=geometry.groups.at(-1);
      if(last&&mesh.material[last.materialIndex]===mesh.material[i])last.count+=ends[i]-start;
      else geometry.addGroup(start,ends[i]-start,i);
      start=ends[i];
    }
  }
  function updateFrustum(target) {
    camera.updateMatrixWorld();
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if(target?.scissorTest){
      // Crop only the visibility test, never the projection uploaded to
      // the GPU. Remap the retained rows to the clip interval [-w,w].
      const {height,scissor}=target,m=clip.elements;
      const scale=height/scissor.w,offset=(height-2*scissor.y-scissor.w)/scissor.w;
      for(let i=1;i<16;i+=4)m[i]=scale*m[i]+offset*m[i+2];
    }
    frustum.setFromProjectionMatrix(clip);
  }
  return {
    // Compile one upcoming terrain variant at a time. Compiling scene
    // recursively here would submit even invisible dive/shore materials.
    warm(renderer,material){
      const previous=center.material;
      center.material=material;
      try{renderer.compile(center,camera,scene);}
      finally{center.material=previous;}
    },
    globe,regional,direct,approach,openLake,foot,ridge,walker,littoral,lake,
    reflection:[reflected,reflectedFoot,reflectedRidge],
    walkingMaterial,overlays,mask,resolve,windResolve,waterResolve,lakeFloor,submergedTread,
    // The lake is evaluated on the *submerged mesh*. A visible dry block
    // cannot sample the reflection, even with the maximum shoreline filter.
    seesWater({level}) {
      updateFrustum();
      const core=cores[level];
      if(core.low<=.81 && frustum.intersectsBox(core.box))return true;
      for(let k=begin[level];k<blocks.length;k++) {
        const {box,low}=blocks[k];
        // Nearby shoreline tests also use tangent height (box.min.y),
        // which can be below the local water plane even on a dry ring.
        if((low<=.81 || (box.min.y<=.81 && box.distanceToPoint(camera.position)<116)) &&
          frustum.intersectsBox(box))return true;
      }
      return false;
    },
    select(selection,mirror,cull,under=false,target=null,contact=false) {
      const {level,blend}=selection;
      uniforms.fineLevel.value=level;
      uniforms.blend.value=blend;
      updateFrustum(target);
      const core=cores[level];
      // A high plateau can enter the cloud volume even at walking height.
      const specialise=!uniforms.projectedClouds.value;
      ground.visible=!mirror&&uniforms.treadChart.value.z>0;
      if(ground.visible){
        tread.select(cull?frustum:null);
        ground.material=under?submergedTread:walkingMaterial(contact);
      }
      // When looking straight down the lake covers large triangles.
      // Trace them directly instead of doing an extra full-screen pass.
      const grazing=camera.rotation.x>-(camera.fov*Math.PI/360+.22);
      const trace=stencil&&grazing&&!mirror&&!under&&uniforms.clearance.value<7;
      for(const base of surfaces){
        base.stencilWrite=stencil&&(ground.visible||trace);
        base.stencilRef=1;
        base.stencilFunc=THREE.NotEqualStencilFunc;
        base.stencilZPass=THREE.ZeroStencilOp;
      }
      center.visible=!cull || (frustum.intersectsBox(core.box) && !(mirror && core.peak<0));
      center.geometry.setDrawRange(coreEnds?.[level]??level*coreLength,core.indices.length);
      const stream=streams[under?2:Number(mirror)],{mesh,visible}=stream;
      for(const s of streams)s.mesh.visible=s===stream;
      const material=kind=>(under||(mirror&&(!specialise||kind===3)))?0:kind;
      if(!under&&!mirror){
        mesh.renderOrder=-2;
        const altitude=uniforms.clearance.value;
        resolve.material=contact?waterResolve:windResolve;
        const bank=contact?littoral:uniforms.actor.value.w?walker:approach;
        const base=specialise?bank:
          altitude>1500000?globe:altitude>=regionalFloor?regional:direct;
        // The general shader evaluates the same terms as the dry and
        // submerged shortcuts. Split them off independently instead of
        // triggering all their first uses along with the local sky.
        mesh.material[0]=base;
        mesh.material[1]=specialise&&altitude<nearVegetation?foot:base;
        mesh.material[2]=specialise&&altitude<ridgeShortcut?ridge:base;
        const wet=contact?lake:openLake;
        mesh.material[3]=trace?mask:specialise&&altitude<lakeShortcut?wet:base;
      }
      // FOOT omits the regional biome. Only use it when the whole box
      // is within the near material's full coverage, also in the mirror.
      const eye=camera.position;
      function kindAt(block){
        if(block.kind!==1||under)return block.kind;
        const {min,max}=block.box;
        const x=Math.max(max.x-eye.x,eye.x-min.x),y=Math.max(max.y-eye.y,eye.y-min.y);
        const z=Math.max(max.z-eye.z,eye.z-min.z);
        return x*x+y*y+z*z<104*104?1:0;
      }
      center.material=mesh.material[material(kindAt(core))];
      let changed=false;
      for(let k=0;k<blocks.length;k++) {
        const {box,peak,kind}=blocks[k];
        const skip=k<begin[level] || (cull && (!frustum.intersectsBox(box) || (mirror && (peak<0 || box.max.y<0))));
        // The user can walk up to a formerly distant hillside. Include
        // soil and grass lighting as the ridge enters the near field.
        const near=!skip&&kind===2&&box.min.y<1350&&box.distanceToPoint(camera.position)<(box.min.y<=.81?116:90);
        const id=skip?-1:material(near?0:kindAt(blocks[k]));
        if(visible[k]!==id) {
          // A hidden slot can be overwritten before this block returns.
          if(skip)stream.offsets[k]=-1;
          visible[k]=id;
          changed=true;
        }
      }
      if(changed)pack(stream);
      group(stream,changed);
      resolve.visible=trace&&((center.visible&&core.kind===3)||mesh.geometry.groups.at(-1)?.materialIndex===3);
    },
    dispose() {
      tread.geometry.dispose();
      mask.dispose();
      resolve.geometry.dispose();
      waterResolve.dispose();
      windResolve.dispose();
      for(const material of overlays)material.dispose();
      center.geometry.dispose();
      for(const {mesh} of streams)mesh.geometry.dispose();
      foot.dispose();
      ridge.dispose();
      lake.dispose();
      lakeFloor.dispose();
      submergedTread.dispose();
      direct.dispose();
      globe.dispose();
      regional.dispose();
      approach.dispose();
      openLake.dispose();
      walker.dispose();
      littoral.dispose();
      reflected.dispose();
      reflectedFoot.dispose();
      reflectedRidge.dispose();
    },
  };
}

export async function createDescent(canvas,origin=worldFrame(),{gpuOnly=false,walkerMass=73,skin,trackStorage,onRecovery,onBackendRetry,onRenderer,orbitalStart=false,solarHour,solarDay=80,seaState='auto'}={}) {
  const solar=solarHour==null?globalSun(origin.basis):solarAtTime(solarHour,solarDay),sun=sunlight(origin,solar);
  const open=backendRetry=>createNadirRenderer(canvas,THREE.WebGLRenderer,{gpuOnly,backendRetry});
  let device;
  try{
    try{device=open(onBackendRetry?'defer':undefined);}
    catch(error){
      if(error.kind!=='disabled'||!onBackendRetry)throw error;
      // No GL context exists, so a restoration event cannot wake us up.
      // Give a restarting browser GPU process one chance to become ready.
      await onBackendRetry();
      device=open('resume');
    }
  }
  catch(error){
    if(error.kind!=='lost')throw error;
    // Attach before the browser dispatches the first asynchronous loss.
    // Retry once, on the context the browser actually restored.
    const target=error.canvas??canvas;
    await waitForRestore(target,'création WebGL 2',onRecovery);
    if(target!==canvas){canvas.replaceWith(target);canvas=target;}
    device=open();
  }
  const {context,renderer,stencil}=device;
  onRenderer?.(renderer);
  canvas=device.canvas;
  async function recover(stage){
    await waitForRestore(canvas,stage,onRecovery);
    if(gpuOnly)checkDevice(context);
  }
  // Queue terrain before decoding the scans. Neither the atmospheric
  // volumes nor the snow packing depends on completion of those workers.
  const terrain=typeof __NADIR_WORKER__!=='undefined'&&typeof Worker!=='undefined'
    ?prepareSite(origin,sun,undefined,{planet:true}):undefined;
  const images=loadScans(renderer.capabilities.getMaxAnisotropy())
    .then(({earth,gravel,...scans})=>{
      const powder=snowTexels();
      const minerals=mineralTexels({earth,gravel});
      // Only the packed bytes are referenced by the material array.
      for(const map of [earth,gravel])map.dispose();
      return {scans,powder,minerals};
    });
  const cloudDensity=cloudDetail(),weather=weatherField();
  // The optional People build has its own offline payload. Keep both
  // its decoder and the GLB out of the ordinary lightweight player.
  const character=typeof __NADIR_LEAD__!=='undefined'&&__NADIR_LEAD__
    ?import('../../presentation/people-lead.js').then(({embeddedBytes,createPeopleLead})=>
      createPeopleLead(embeddedBytes(document.getElementById('people-lead')),skin)):undefined;
  const [initial,materials,trees,lead]=await Promise.all([terrain,images,loadTrees(),character]);
  if(context.isContextLost())await recover('chargement du relief et des textures');
  renderer.info.autoReset=false;
  const shared={lead,walkerMass,journal:terrainJournal(trackStorage),renderer,context,stencil,recover,orbitalStart,...materials,trees,cloudDensity,weather,columns:createCloudColumns({weather,cloudDensity}),library:{},refs:0,
    wardrobe:[],programs:new Map(),uploaded:new WeakMap()};
  foliageAtlas(shared.library,initial?.foliar);
  const foliar=twigAtlas(shared.library,trees.wood);
  const bark=shared.library.atlas=barkTexture(trees.wood);
  shared.library.blade=leafTexture(trees.wood);
  // The pictures of the trees are taken once, whatever the site and hour.
  const shapes=[];
  shared.impostors=await createImpostors(renderer,trees,form=>shapes[form]??=treeShape(trees,form,1),{foliar,bark},
    ()=>new Promise(resolve=>setTimeout(resolve,0)));
  if(initial?.planetFaces)shared.planetMap=restorePlanetMap(initial.planetFaces);
  const instant=solarHour==null?solarTime(solar):{hour:solarHour,day:solarDay};
  return assemble(canvas,origin,shared,initial,true,solar,instant,seaState);
}

// Keep the active view and all its GPU resources alive until the new
// site has been successfully built. Only the player commits the swap.
async function assemble(canvas,origin,shared,prepared,first,solar,instant,seaState,trackSet){
  const astronomy=lunarSky(instant.day,instant.hour,origin.basis,solar);
  const lunarSea=waterMoon(instant.day,instant.hour,solar,seaState);
  const {tide}=astronomy;
  const sun=sunlight(origin,solar);
  let slice=performance.now();
  // Let the browser process GPU resets even while the first site builds.
  async function yieldFrame(){
    if(performance.now()-slice<(first?12:4))return;
    await new Promise(resolve=>{
      if(!first&&globalThis.requestIdleCallback)requestIdleCallback(resolve,{timeout:34});
      else setTimeout(resolve,0);
    });
    if(context.isContextLost())await shared.recover('assemblage du terrain');
    slice=performance.now();
  }
  const {height:elevation,relief:regional,seed}=origin;
  const landing=Math.max(0,elevation(0,0));
  const {context,renderer,scans,cloudDensity,weather,library}=shared;
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(fov,1,.1,4*radius);
  const {data,depths,tiles}=prepared??terrainJob('mesh',origin,sun);
  const waterSpans=new THREE.Vector3(...spans);
  const bathymetry=new THREE.DataTexture(depths,chartSize,chartSize,THREE.RGFormat);
  bathymetry.generateMipmaps=true;
  bathymetry.minFilter=THREE.LinearMipmapLinearFilter;
  bathymetry.magFilter=THREE.LinearFilter;
  bathymetry.needsUpdate=true;
  await yieldFrame();
  const heightAt=createFooting(grid,data);
  const reference={level:0,blend:1};
  const rootHeight=(x,z,normal)=>heightAt(x,z,reference,normal);
  // The ground is not flat where trees stand in it: see ground-plan.js.
  let mounds=prepared?.slopes&&moundsOf(prepared.forest.packed,prepared.slopes);
  const tread=createTread(rootHeight,seed,{origin,mounds:(x,z)=>mounds?.(x,z)??0});
  // A change of hour rebuilds directional lighting, not the footprint
  // history. Keep one owner per live view through async swaps/aborts.
  if(!trackSet){
    const record=shared.journal.open(origin);
    trackSet={owners:0,record,pack:0,deposit:record.snapshot?.deposit,resumed:!!record.snapshot};
    trackSet.data=createTracks(origin,tread.height,{renderer,snapshot:record.snapshot,
      snowAt:(x,z)=>Math.hypot(x,z)<240&&tread.height(x,z)>.04?trackSet.pack:0});
  }
  const tracks=trackSet.data;
  function saveGround(){
    const stones=trackSet.pebbles?.snapshot()??trackSet.record.snapshot?.pebbles;
    if(tracks.revision||tracks.count||tracks.compactedCells||stones?.length)
      trackSet.record.save({...tracks.snapshot(),pebbles:stones,deposit:trackSet.deposit});
  }
  // Share the recent water balance across relighting of the same site.
  const column=t=>precipitationAt(shared.columns,origin.basis,0,0,landing,t);
  const receiver=trackSet.receiver??=surfaceWater(column);
  const flow=trackSet.flow??=createRunoffMap(tread.height,column,tread.relief);
  let district;
  const site=origin.home?districtSite:null;
  const streets=site?streetDeck(site,tread.height):null;
  const deck=(x,z,n)=>streets?.(x,z,n)??district?.deck(x,z,n);
  const groundAt=(x,z,normal)=>deck(x,z,normal)??tread.contact(x,z,normal,tracks.depthAt);
  // Determine contact against the unloaded top of the material.
  // Comparing a planted boot to the bottom of its own new depression
  // would release the foot mid-stance and double-count its push-off.
  // Relighting creates another foot solver whose local step IDs start
  // at one. Scope them to this solver so a new step can never overwrite
  // an old print elsewhere in the same journal.
  const walkId=(trackSet.walkId??0)+1;
  trackSet.walkId=walkId;
  const seconds={value:0},textures=prepared?.textures;
  await yieldFrame();
  const light=sunMask(sun,regional,prepared?.light);
  const {moonDirection,moonlight,solarEclipse,lunarTint,solarTint,skyTint}=light.uniforms;
  const spectrum=lightSpectrum(astronomy);
  for(const name of ['lunarTint','solarTint','skyTint'])light.uniforms[name].value.fromArray(spectrum[name]);
  for(const name of ['moonRadius','sunRadius','lunarEclipse'])
    light.uniforms[name].value=astronomy[name];
  const front=precipitationChart(shared.columns,origin.basis);
  const inspectionChart=new Float32Array(9).fill(precipitationExtinction(0,inspectionSnowRate));
  const showers={value:front.showers},showerBase={value:5300},showerStrength={value:0},eyeClearance={value:0};
  const dayObscuration={value:0};
  light.uniforms.dayObscuration=dayObscuration;
  const {lightMap,axis,dayCenter,dayExposure}=light.uniforms;
  const treeLight={lunar:{moonDirection,moonlight,solarEclipse,lunarTint,solarTint,skyTint},map:lightMap.value,axis:axis.value,dayCenter,dayExposure,dayObscuration,showers,showerBase,showerStrength,clearance:eyeClearance};
  district=createWaterfront(origin,tread.height,sun,treeLight);
  const walkHeight=district||site?(x,z,n)=>deck(x,z,n)??tread.contact(x,z,n):tread.contact;
  await yieldFrame();
  const sunMap=createSunMap(sun,renderer);
  const town=site?createTown(site,sun,treeLight,sunMap,district):null;
  const forest=createForest(rootHeight,sun,seed,origin,prepared?.forest,library,{trees:shared.trees,impostors:shared.impostors},sunMap,treeLight);
  const slopes=prepared?.slopes??(origin?slopesAround(sun,origin,rootHeight,forest.roots,around):null);
  mounds??=moundsOf(forest.roots,slopes);
  if(district){
    shadeBanks(forest.shadow.image,district.buildings,sun);
    Object.assign(district.mesh.material.uniforms,sunMap.uniforms);
    const depth=new THREE.MeshDepthMaterial({side:THREE.DoubleSide,colorWrite:false});
    sunMap.scene.add(new THREE.Mesh(district.mesh.geometry,depth));
    district.mesh.material.addEventListener('dispose',()=>depth.dispose());
  }
  // The regional seed is derived from the landing point in planetary
  // space. Fine sediment, scree and short waves should not restart with
  // the same arrangement at each new landing.
  const region=forest.habitat?.seed??0,field=textures?restoreWind(textures.wind):lakeWind(region);
  await yieldFrame();
  const grove=createGrove(rootHeight,sun,seconds,{image:forest.shadow.image,roots:forest.roots,slopes},
    scans,seed,tread.height,origin,prepared?.grove,library,forest.shoots,{...sunMap.uniforms,forestMap:{value:forest.shadow}});
  const {pebbles,trampling}=grove;
  const surfaceSample=(x,z)=>shore.sample(x,z)??lake.sample(x,z);
  const surfaceAt=(x,z)=>surfaceSample(x,z).wave;
  const footLoads=footResponse({tracks,pebbles,trampling,groundAt,contact:tread.contact,walkId,
    surfaceAt,onDeform:(x,z)=>shore.refreshBed(x,z),
    mass:shared.walkerMass,deck:district||site?deck:undefined,rest:trackSet.rest??=new Map()});
  forest.attachGrove(grove.stand);
  await yieldFrame();
  const grains=textures?tile(textures.grains,1024):substrate(region);
  const trail=textures?tile(textures.path,1024):trailMask(origin.home,region);
  const rockFace=textures?tile(textures.rockFace,512):bedding(origin.generation);
  const minerals=mineralLayers(grains,shared.minerals,shared.trees.wood.floors);
  grains.dispose();
  // RGBA16F keeps the sun and snow above diffuse white until Fresnel
  // composition. WebGL2's sRGB attachment still filters in linear light
  // on devices without float render targets, but clips radiance over one.
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const mirror=new THREE.WebGLRenderTarget(1,1,hdr?{type:THREE.HalfFloatType}:{colorSpace:THREE.SRGBColorSpace});
  const cloudPass=new THREE.WebGLRenderTarget(1,1,{
    type:hdr?THREE.HalfFloatType:THREE.UnsignedByteType,depthBuffer:false,
  });
  const size=new THREE.Vector2();
  await yieldFrame();
  const hiker=origin.home?createHiker({...trailPose,height:tread.height,sun,light,baked:prepared?.hiker}):null;
  if(hiker)grove.placeHiker(hiker.mesh);
  await yieldFrame();
  const treeline=createTreeline(data,shared.impostors,sun,treeLight,forest,prepared?.trees);
  grove.room.also(treeline.gap);
  const canopies=packCanopies(forest.shadow,treeline.shadow),transmission=createTransmission();
  const path=groundLayers(trail,shared.powder,canopies,forest.aerial,prepared?.floor??bakeFloor(forest.roots,slopes,grove.stand));
  forest.aerial=undefined; // The array texture now owns the restoration copy.
  trail.dispose();
  const onAir=(x,z,area,vx,vz,radius)=>froth.emit(x,z,area,vx,vz,radius);
  const splash=createSplash({sun,surfaceAt,groundAt,surfaceSample,
    onLand:(x,z,t,strength,impulse)=>wake.impact(x,z,t,strength,impulse),onAir});
  const wakeSize=128,wakeSpan=9;
  // Current, limb contacts and falling water share a single sampler
  // and a fixed world grid, with 9 m, 3 m and 1.5 m spans respectively.
  const band=4*wakeSize*wakeSize,charts=new Float32Array(3*band);
  const surfaceData=charts.subarray(0,band),rippleData=charts.subarray(band,2*band),dropData=charts.subarray(2*band);
  const wake=createSurfaceWake({tide,size:wakeSize,span:wakeSpan,surfaceData,rippleData,dropData,groundAt,onImpact:splash.impact,onAir});
  const ocean=openOcean(origin);
  const sea=ocean?(seaState==='auto'?'swell':seaState):'lake';
  const currents=createSeaFlow(origin.basis);
  const oceanField=ocean?siteSpectrum(origin,sea,currents):null;
  const lake=createLake(wake,oceanField);
  lake.breakers=oceanField&&createBreakers({...oceanField,axis:currents.axis});
  const shore=createShore({tide,groundAt,lake,exchange:wake.exchange,deferPresentation:true});
  const line=createWaterline();
  // RGBA16F is linearly filterable in core WebGL2. Upload floats
  // directly and let the driver convert them to half precision.
  const surface=new THREE.DataTexture(charts,wakeSize,3*wakeSize,THREE.RGBAFormat,THREE.FloatType);
  surface.internalFormat='RGBA16F';
  surface.minFilter=surface.magFilter=THREE.LinearFilter;
  surface.needsUpdate=true;
  await yieldFrame();
  const relief=reliefMap(regional,prepared?.normal),shadow=createBodyShadow(sun);
  const basis=new THREE.Matrix3().fromArray(origin.basis);
  const reflectedAim=new THREE.Quaternion();
  const attitude=new THREE.Quaternion(),rotation=new THREE.Matrix4(),localAxes=new THREE.Matrix3();
  const air=atmosphere();
  const storms=stormView(shared.columns,origin,cloudDensity);
  const uniforms={
    ...flow.uniforms,showers,showerBase,showerStrength,rainFilm:{value:new THREE.Vector3()},
    frostFilm:{value:new THREE.Vector3()},freshSnow:{value:new THREE.Vector2()},
    treadChart:{value:new THREE.Vector3()},
    ...depositChart(origin),...snowChart(origin),...reliefChart(origin),...tracks.uniforms,cloudPixelAngle:{value:0},...air.uniforms,...storms.uniforms,
    cloudPass:{value:cloudPass.texture},cloudScale:{value:1},projectedClouds:{value:false},
    planetBasis:{value:basis.clone()},planetMap:{value:null},
    ...shore.uniforms,...shadow.uniforms,...light.uniforms,seconds,cloudDensity:{value:cloudDensity},weather:{value:weather},clearance:eyeClearance,
    facet:{value:relief.map},facetScale:{value:relief.scale},rockFace:{value:rockFace},
    minerals:{value:minerals},pathMask:{value:path},field:{value:field},
    bathymetry:{value:bathymetry},waterSpans:{value:waterSpans},
    oceanChart:{value:new THREE.Vector4(0,1,0,0)},
    oceanCurrent:{value:new THREE.Vector2()},localWindDirection:{value:new THREE.Vector2()},
    oceanCurrents:{value:shared.currentMap??=currentMap()},currentTravel:{value:new THREE.Vector3()},
    oceanParams:{value:new THREE.Vector4(...(oceanField?.params??[0,0,0,0]))},
    oceanLevel:{value:0},oceanDatum:{value:0},mirrorEye:{value:false},moonTransmission:{value:1},
    lunarPower:{value:lunarSea.power},seaWind:{value:lunarSea.wind},moonAtSea:{value:moonAtSea},
    actor:{value:new THREE.Vector4()},
    inspectWaves:{value:false},inspectRipples:{value:false},wakeSurface:{value:surface},wakeChart:{value:new THREE.Vector3()},rainSurface:{value:new THREE.Vector2()},
    ...transmission.uniforms,...sunMap.uniforms,groveShadow:{value:grove.shadow},forestShadow:{value:canopies},
    fineLevel:{value:0},blend:{value:1},size:{value:size},mirror:{value:mirror.texture},
  };
  const habitat=createHabitat({origin,groundAt:tread.height,uniforms,room:grove.room});
  const flakes=createSnowfall({sun,seed,dayObscuration});
  const materialAt=impactTerrain(origin,uniforms,flow.iceAt);
  const strikes=createWaterContact({sun,seed,groundAt,materialAt,onIndent:tracks.onIndent,depthAt:flow.depthAt,surfaceAt:lake.height,sampleAt:lake.sample,dayObscuration});
  scene.add(habitat.group,strikes.mesh,flakes.mesh);
  // One GPU-local copy just before the transparent precipitation draw.
  // Never read back to JS or sample our own output. The split waterline
  // uses multisampled offscreen targets where copyTexSubImage2D is invalid.
  let backdrop,inspection,hailTrack;
  function copyReceiver(renderer){
    if(renderer.getRenderTarget()){
      flakes.setScene(null,size.x,size.y);
      strikes.setScene(null,size.x,size.y);
      return;
    }
    if(!backdrop||backdrop.image.width!==size.x||backdrop.image.height!==size.y){
      backdrop?.dispose();
      backdrop=new THREE.FramebufferTexture(size.x,size.y);
      // Nadir requests an opaque drawing buffer. Its RGB attachment cannot
      // be copied to an RGBA texture on WebGL 2.
      backdrop.format=THREE.RGBFormat;
      backdrop.internalFormat='RGB8';
      backdrop.minFilter=backdrop.magFilter=THREE.LinearFilter;
    }
    renderer.copyFramebufferToTexture(backdrop);
    flakes.setScene(backdrop,size.x,size.y);
    strikes.setScene(backdrop,size.x,size.y);
  }
  strikes.mesh.onBeforeRender=copyReceiver;
  flakes.mesh.onBeforeRender=renderer=>{
    if(!strikes.mesh.visible)copyReceiver(renderer);
  };
  const caustics=createCaustics(uniforms);
  Object.assign(uniforms,caustics.light,{focusStrength:{value:0}});
  await yieldFrame();
  const night=createNightSky();
  night.update(instant.day,instant.hour,origin.basis,solar);
  Object.assign(uniforms,night.uniforms);
  const sky=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms,vertexShader:skyVertex,fragmentShader:skyFragment,depthWrite:false,depthTest:true,
  }));
  // The sky already has a resolved cloud target in flight. Keeping a
  // second full ray marcher behind a dynamic branch makes some compilers
  // generate the whole volume loop even when the branch is never taken.
  const localSky=sky.material;
  const projectedSky=new THREE.ShaderMaterial({
    uniforms,defines:{PROJECTED_SKY:1},vertexShader:skyVertex,fragmentShader:skyFragment,depthWrite:false,depthTest:true,
  });
  sky.frustumCulled=false;
  sky.renderOrder=10;
  const clouds=new THREE.Mesh(sky.geometry,new THREE.ShaderMaterial({
    uniforms,defines:{CLOUD_PASS:1},vertexShader:skyVertex,fragmentShader:cloudFragment,depthWrite:false,depthTest:false,
  }));
  clouds.frustumCulled=false;
  const underside=new THREE.Mesh(sky.geometry,new THREE.ShaderMaterial({
    uniforms,vertexShader:skyVertex,fragmentShader:undersideFragment,depthWrite:false,
  }));
  underside.frustumCulled=underside.visible=false;
  underside.renderOrder=10;
  // The background closes the opaque pass. Resolve the MSAA attachment
  // with the same full-target blit as an uncropped frame. Some drivers
  // round a partial framebuffer resolve differently by one colour code.
  sky.onAfterRender=underside.onAfterRender=renderer=>{
    const target=renderer.getRenderTarget();
    if((target===line.water||target===line.air)&&target.scissorTest)
      renderer.setScissorTest(false);
  };
  let submerged;
  scene.add(underside);
  scene.add(sky,grove.group,forest.mesh,forest.timber.group,treeline.mesh,storms.group);
  if(town){
    Object.assign(town.material.uniforms,shadow.uniforms,{actor:uniforms.actor});
    scene.add(town.group);
  }
  if(district)scene.add(district.mesh);
  scene.traverse(object=>{
    const uniforms=object.material?.uniforms;
    if(uniforms?.plantWind)uniforms.plantWind=storms.wind;
  });
  forest.timber.blow(storms.wind);
  const lightPlants=plantWeather(scene);
  const planet=terrain(scene,uniforms,camera,data,tread,shared.stencil,tiles);
  if(oceanField?.coast){
    const c=oceanField.coast;
    uniforms.surfChart={value:new THREE.Vector4(1/c.width,1/c.length,.12,oceanField.height)};
    uniforms.surfBed={value:coastalTexture(c.bathymetry,c.size)};
    uniforms.surfResponse={value:coastalTexture(c.data,c.size)};
  }
  const oceanSurface=ocean?createOcean(uniforms,groundFragment,undersideFragment,lake.breakers):null;
  if(oceanSurface)scene.add(oceanSurface.mesh);

  const obstacles=[...grove.obstacles,...forest.obstacles,...(district?.obstacles??[])];
  obstacles.nearby=site?streetObstacles(site,treeline.nearby):treeline.nearby;
  await yieldFrame();
  const avatar=createAvatar({height:groundAt,sun,light,wardrobe:shared.wardrobe});
  await yieldFrame();
  Object.assign(avatar.mesh.material.uniforms,caustics.light);
  avatar.mesh.material.uniforms.wakeSurface=uniforms.wakeSurface;
  avatar.mesh.material.uniforms.oceanParams=uniforms.oceanParams;
  avatar.mesh.material.uniforms.oceanChart=uniforms.oceanChart;
  avatar.mesh.material.uniforms.oceanDatum=uniforms.oceanDatum;
  avatar.mesh.material.uniforms.oceanLevel=uniforms.oceanLevel;
  avatar.mesh.material.uniforms.mirrorEye=uniforms.mirrorEye;
  avatar.mesh.material.uniforms.inspectWaves=uniforms.inspectWaves;
  avatar.mesh.material.uniforms.inspectRipples=uniforms.inspectRipples;
  avatar.mesh.material.uniforms.wakeChart=uniforms.wakeChart;
  avatar.mesh.material.uniforms.rainSurface=uniforms.rainSurface;
  avatar.mesh.material.uniforms.seconds=seconds;
  const bank={value:null};
  await yieldFrame();
  Object.assign(avatar.mesh.material.uniforms,{size:uniforms.size,field:uniforms.field,mirror:bank});
  avatar.mesh.frustumCulled=false;
  // The main avatar writes opaque samples. Its submerged radiance is
  // captured separately with blending disabled. Populate depth before
  // the tread (-3), ground and lake mask (-2) so the covered samples
  // need neither a terrain evaluation nor the stencil resolve (-1).
  avatar.mesh.renderOrder=-4;
  const contact=hiker?createBodyContact(avatar,hiker.body):undefined;
  const froth=createFroth({sample:wake.sample,uniforms});
  froth.mesh.material.uniforms.oceanParams=uniforms.oceanParams;
  froth.mesh.material.uniforms.oceanChart=uniforms.oceanChart;
  scene.add(avatar.mesh,splash.mesh,froth.mesh);
  const lead=shared.lead;
  if(lead){
    const key=new THREE.DirectionalLight();
    key.position.copy(sun);
    scene.add(key);
  }
  // Animated ripples change the lookup direction, not the radiance
  // captured by a fixed reflected camera. Never reuse after a pose,
  // culling mode or viewport change.
  let reflectionPose,visiblePose,snowClock,lastFall,reflectedTime,preparation;
  const trace={};
  // Distinguish a queued link from first use with the real attachments.
  // Keep the names for diagnostics even if the driver fails asynchronously.
  const seen=new Map(),roles=new Map();
  function observe(material,label){
    roles.set(material,label);
    material.onBeforeRender=renderer=>{
      if(!preparation)return;
      const target=renderer.getRenderTarget();
      const bit=target===null?1:target===mirror?2:target===cloudPass?4:8;
      const previous=seen.get(material)??0;
      if(previous&bit)return;
      seen.set(material,previous|bit);
      const name=label+(bit===2?' (miroir)':bit===8?' (immersion)':'');
      trace.firstDraw=trace.firstDraw?trace.firstDraw+', '+name:name;
    };
  }
  for(const [key,label] of Object.entries({globe:'globe',regional:'altitude',direct:'relief',
    approach:'approche',openLake:'lac',foot:'sol',ridge:'crêtes',walker:'marche',
    lakeFloor:'lit du lac',submergedTread:'appuis immergés',
    littoral:'rive active',lake:'lac actif',mask:'masque',windResolve:'reflets',waterResolve:'reflets actifs'}))
    observe(planet[key],label);
  planet.reflection.forEach((m,i)=>observe(m,['rive','sol','crêtes'][i]));
  planet.overlays.forEach((m,i)=>observe(m,['pas dans l’eau','pas sur sol','pas sur roche','pas sur berge'][i]));
  observe(clouds.material,'nuages');
  observe(projectedSky,'ciel en altitude');
  observe(localSky,'ciel local');
  function gpuState(){
    return {...trace,preparing:preparation?.active??trace.preparing,programs:renderer.info.programs.length,
      textures:renderer.info.memory.textures,geometries:renderer.info.memory.geometries};
  }
  const invalidate=()=>{reflectionPose=visiblePose=undefined;};
  const runoff=createRunoff({groundAt,surfaceAt,sampleAt:surfaceSample,onImpact:wake.impact});
  scene.add(runoff.mesh);
  observe(avatar.mesh.material,'personnage');
  for(const item of forest.mesh.children)roles.set(item.material,'forêt distante');
  const [nearTree,,treeShade,stem,farTree]=forest.timber.samples;
  observe(nearTree.material,'arbres');
  observe(farTree.material,'arbres au loin');
  observe(stem.material,'troncs');
  observe(treeShade.material,'ombre des arbres');
  observe(forest.shoots.sample.material,'rameaux');
  observe(forest.leaves.sample.material,'feuilles des arbres');
  observe(treeline.mesh.material,'lisière');
  if(town)observe(town.material,'quartier');
  if(district)observe(district.mesh.material,'bourg');
  observe(caustics.rays.material,'caustiques');
  observe(froth.mesh.material,'bulles');
  observe(flakes.mesh.material,'précipitations');
  observe(strikes.mesh.material,'impacts de pluie et de neige');
  observe(runoff.mesh.material,'ruissellement');
  splash.mesh.traverse(o=>observe(o.material,'éclaboussures'));
  const solveBody=createSwimmer({groundAt,footLoads,avatar,wake,lake,shore,runoff,froth,splash,viewportHeight:()=>size.y,upload:()=>{surface.needsUpdate=true;},
    close:state=>size.y*camera.projectionMatrix.elements[5]*.9/(3.56-.55*state.swim-.28*state.dive)>160});
  function simulate(input){
    // Transfer only when this view is actually used. Building an
    // asynchronous relight may be aborted while the old walker moves.
    if(trackSet.pebbles!==pebbles){
      const saved=trackSet.pebbles?.snapshot()??trackSet.record.snapshot?.pebbles;
      if(Array.isArray(saved))pebbles.restore(saved,groundAt,trackSet.pebbles?undefined:input?.elapsed??0);
      trackSet.pebbles=pebbles;
    }
    const state=solveBody(input);
    pebbles.update(state.elapsed);
    trampling.update(state.elapsed);
    return state;
  }
  canvas.addEventListener('webglcontextlost',forgetGpu);
  canvas.addEventListener('webglcontextrestored',invalidate);
  if(trackSet.owners++===0){
    canvas.addEventListener('webglcontextrestored',tracks.restore);
    canvas.addEventListener('webglcontextrestored',flow.restore);
  }
  let screen;
  // `shown` is the size on the screen, where that is larger than what is
  // drawn: see rebuild.js.
  function resize(w,h,shown){
    if(!Number.isInteger(w)||!Number.isInteger(h)||Math.min(w,h)<1)throw new RangeError('Invalid viewport');
    invalidate();
    const W=Math.max(w,shown?.width??w),H=Math.max(h,shown?.height??h);
    screen=W>w||H>h?{width:W,height:H}:undefined;
    if(!screen&&shared.rebuild){shared.rebuild.dispose();shared.rebuild=undefined;}
    if(canvas.width!==W||canvas.height!==H)renderer.setSize(W,H,false);
    renderer.setViewport(0,0,w,h);
    camera.aspect=w/h;
    // Keep the entire planet in frame in portrait as well. Focal length
    // stays constant for the whole flight at a given viewport size.
    camera.fov=fieldOfView(camera.aspect);
    size.set(w,h);
    line.resize(w,h);
    camera.updateProjectionMatrix();
    mirror.setSize(Math.ceil(w/2),Math.ceil(h/2));
    cloudPass.setSize(Math.ceil(w/2),Math.ceil(h/2));
  }
  // Interactive starts stage the actual viewport once, after resize.
  // Never draw and immediately discard a tiny copy of the scene before
  // the first frame. Keep the synchronous API for captures and benchmarks.
  const {width,height}=canvas;
  if(first&&!shared.orbitalStart){
    resize(96,54);
    if(context.isContextLost())await shared.recover('préparation des shaders');
    try{draw(1);}
    catch(error){if(!context.isContextLost())throw error;}
    if(context.isContextLost())await shared.recover('premier rendu');
  }
  resize(width,height);

  // The retired draw(1) warmed all these resources in one frame. A
  // compile alone never uploads textures. Stage the active site's assets
  // in approach order, including when a new destination is selected.
  function prepareFlight(){
    const jobs=[];
    let before=Infinity;
    const textures=maps=>{
      for(const [label,map] of Object.entries(maps)){
        if(!map||shared.uploaded.get(map)===map.version)continue;
        let version;
        jobs.push({label,before,
          run(){version=map.version;renderer.initTexture(map);},
          complete(){shared.uploaded.set(map,version);}});
      }
    };
    // Keep a Three program reference across changes of destination. The
    // holder has no uniforms, callbacks or geometry from the old chart.
    // Only fixed shader variants with the same attribute layout across
    // destinations use this path. Keep the actual mesh for compilation.
    // Textures, uniforms and stencil state belong to the live material.
    const targets=new Set();
    function shader(label,object,material,target){
      const fixed=!object||object===sky||object===clouds||object===planet.resolve||
        object===avatar.mesh||object.parent===forest.mesh||forest.timber.samples.includes(object)||object===forest.shoots.sample||object===forest.leaves.sample||object===treeline.mesh;
      const keyFor=m=>roles.get(m)+(target?' / texture':' / écran');
      if(target&&!targets.has(target)){
        targets.add(target);
        jobs.push({label,before,run(){renderer.initRenderTarget(target);}});
      }
      if(fixed&&typeof material!=='function'&&shared.programs.get(keyFor(material??object.material))?.ready)return;
      let entry;
      jobs.push({label,before,run(){
        let selected=typeof material==='function'?material():material;
        if(fixed){
          const source=selected??object.material,key=keyFor(source);
          entry=shared.programs.get(key);
          if(entry?.ready)return;
          if(!entry){
            const {defines,vertexShader,fragmentShader,transparent,side,colorWrite,alphaToCoverage}=source;
            const holder=new THREE.ShaderMaterial({defines:{...defines},vertexShader,fragmentShader,
              transparent,side,colorWrite,alphaToCoverage});
            entry={holder,ready:false};
            shared.programs.set(key,entry);
          }
          selected=entry.holder;
        }
        const programs=renderer.info.programs,count=programs.length;
        const previous=renderer.getRenderTarget();
        const current=object?.material;
        if(target)renderer.setRenderTarget(target);
        try{
          if(object&&selected)object.material=selected;
          if(object)renderer.compile(object,camera,scene);
          else planet.warm(renderer,selected);
        }finally{
          if(object&&selected)object.material=current;
          if(target)renderer.setRenderTarget(previous);
        }
        if(programs.length>count){
          const program=programs.at(-1);
          if(entry)entry.pending=program;
          return program;
        }
        return entry?.pending;
      },complete(){
        if(entry){entry.ready=true;entry.pending=undefined;}
      }});
    }
    textures({météo:weather,nuages:cloudDensity,terrain:field,planète:shared.planetMap??=createPlanetMap()});
    shader('volume des nuages',clouds,null,cloudPass);
    shader('ciel en altitude',sky,projectedSky);
    shader('globe',null,planet.globe);
    before=1500000;
    shader('altitude',null,planet.regional);
    before=regionalFloor;
    shader('relief',null,planet.direct);
    textures({chemin:path,relief:relief.map,minéraux:minerals,roche:rockFace,
      profondeur:bathymetry,lumière:light.uniforms.lightMap.value,
      ombres:grove.shadow,sillage:surface,traces:tracks.uniforms.prints.value,empreintes:tracks.uniforms.farPrints.value});
    before=cloudFloor;
    shader('approche',null,planet.approach);
    if(oceanSurface)shader('houle',oceanSurface.mesh,oceanSurface.air);
    before=2550;
    // compile() descends into the near batch. Stage its one shared
    // shoot program first so the two links don't land on the same tick.
    shader('arbres',nearTree);
    shader('arbres au loin',farTree);
    shader('troncs',stem);
    shader('ombre des arbres',treeShade,null,sunMap.target);
    shader('rameaux',forest.shoots.sample);
    shader('feuilles des arbres',forest.leaves.sample);
    for(const item of forest.mesh.children)shader('forêt',item);
    before=2000;
    shader('ciel local',sky,localSky);
    before=lakeShortcut;
    shader('lac',null,planet.openLake);
    before=ridgeShortcut;
    shader('crêtes',null,planet.ridge);
    before=950;
    for(const material of planet.reflection)shader('reflet',null,material,mirror);
    shader('ciel réfléchi',sky,localSky,mirror);
    before=nearVegetation;
    shader('sol',null,planet.foot);
    textures({écorce:library.bark,feuillage:library.foliar,rameaux:library.twigs,granit:scans.slab,fractures:scans.fracture,
      couronnes:library.atlas,herbe:library.herbs,fougères:library.bracken});
    for(const child of grove.group.children)if(child.isMesh&&!child.children.length)shader('végétation',child);
    before=320;
    shader('lisière',treeline.mesh);
    shader('lisière réfléchie',treeline.mesh,null,mirror);
    if(town){
      shader('quartier',town.group.children[0]);
      shader('quartier réfléchi',town.group.children[0],null,mirror);
    }
    if(district){
      shader('bourg',district.mesh);
      shader('bourg réfléchi',district.mesh,null,mirror);
    }
    for(const item of habitat.group.children)shader('habitat',item);
    // Predict only the landing material. The live solver and the tile
    // bounds still select the actual materials on every frame.
    const initial=trace.progress===undefined?spawn:{x:uniforms.actor.value.x,z:uniforms.actor.value.y};
    const floor=groundAt(initial.x,initial.z);
    const hasTread=tread.nearShore(initial.x,initial.z,floor);
    let preparedWater=false,preparedActor=false,preparedBed=false;
    function prepareWater(deadline){
      if(preparedWater)return;
      preparedWater=true;
      before=deadline;
      textures({berge:shore.uniforms.shoreWater.value});
      shader('rive active',null,planet.littoral);
      shader('lac actif',null,planet.lake);
      if(shared.stencil)shader('surface en mouvement',planet.resolve,planet.waterResolve);
      shader('caustiques',caustics.rays,null,caustics.target);
      // Three traverses children in compile(). Link the sheet before
      // its parent so a single task never links both particle programs.
      for(const child of splash.mesh.children)shader('nappe',child);
      shader('éclaboussures',splash.mesh);
      shader('bulles',froth.mesh);
      shader('ruissellement',runoff.mesh);
      if(!hasTread||floor>1.55)shader('pas dans l’eau',null,planet.overlays[0]);
    }
    if(floor<2.4||trace.effects)prepareWater(contactHeight);
    before=contactHeight;
    shader('marche',null,planet.walker);
    before=7;
    if(hasTread)shader('sentier',null,()=>{
      tread.move(initial.x,initial.z,grove.shadow.image);
      return planet.walkingMaterial(floor<1.55||!!trace.effects);
    });
    if(shared.stencil){
      shader('masque du lac',null,planet.mask);
      shader('surface du lac',planet.resolve,planet.windResolve);
    }
    const queue=flightPreparation(context,jobs);
    // When walking down to the lake, start above the solver's 1.55 m
    // shore band. A hike that stays dry never links contact-only optics.
    queue.approach=(clearance,look)=>{
      if(clearance>contactHeight*8)return;
      if(!preparedActor&&look?.thirdPerson){
        preparedActor=true;
        before=7;
        shader('personnage',avatar.mesh);
        shader('personnage réfléchi',avatar.mesh,null,mirror);
      }
      if(!preparedBed&&look?.groundCamera&&clearance<=contactHeight&&groundAt(look.x,look.z)<1.55){
        preparedBed=true;
        before=7;
        shader('lit du lac',null,planet.lakeFloor);
        shader('appuis immergés',null,planet.submergedTread);
      }
      if(!preparedWater&&look&&clearance<=contactHeight){
        const height=groundAt(look.x??initial.x,look.z??initial.z);
        // A direct jump to the lake must wait for these links. While
        // walking towards it use spare ticks without delaying motion.
        if(height<2.4)prepareWater(height<1.55?7:eyeHeight*.9);
      }
    };
    return queue;
  }

  function waiting(progress,goal=progress,look){
    if(first&&!shared.orbitalStart)return false;
    preparation??=prepareFlight();
    const clearance=flightClearance(progress);
    preparation.approach(clearance,look);
    return preparation.waiting(clearance,goal>progress?flightClearance(goal):undefined);
  }

  function renderClouds(box){
    trace.pass='nuages';
    trace.clouds=true;
    const clipped=box.z<cloudPass.width||box.w<cloudPass.height;
    const clear=renderer.autoClear;
    renderer.setRenderTarget(cloudPass);
    try{
      if(clipped){
        // Clear the entire texture before enabling the scissor. The sky
        // and terrain filter across its edge, including after a resize.
        renderer.setClearColor(0,1);
        renderer.clearColor();
        if(!box.z||!box.w)return;
        cloudPass.scissorTest=true;
        renderer.setRenderTarget(cloudPass);
        renderer.autoClear=false;
      }
      renderer.render(clouds,camera);
    }finally{
      renderer.autoClear=clear;
      cloudPass.scissorTest=false;
      renderer.setRenderTarget(null);
    }
  }

  function pick(ndcX,ndcY){
    camera.updateMatrixWorld();
    const ray=new THREE.Vector3(ndcX,ndcY,.5).unproject(camera).sub(camera.position).normalize();
    const eye=camera.position.clone();
    eye.y+=radius;
    eye.applyQuaternion(attitude);
    eye.y-=radius;
    return pickLocation(origin,eye,ray.applyQuaternion(attitude));
  }

  function draw(...args){
    pixelShare.value=screen?size.y/screen.height:1;
    if(!screen)return drawFrame(...args);
    const rebuild=shared.rebuild??=createRebuild(renderer);
    rebuild.resize(size.x,size.y,screen.width,screen.height);
    if(rebuild.owner!==scene)rebuild.forget();
    rebuild.owner=scene;
    rebuild.begin(camera);
    try{
      const report=drawFrame(...args);
      rebuild.end(camera);
      report.settling=rebuild.settling;
      return report;
    }finally{camera.clearViewOffset();}
  }
  function drawFrame(progress,{yaw=0,pitch=0,x=0,z=0,cull=true,clipWaterline=cull,elapsed,time=elapsed??0,weatherTime=0,observer='human',orbit,aim,inspectFall,hailProgress=1,inspectWaves=false,inspectRipples=false,groundCamera,
    thirdPerson=false,moonLens=false,detail=false,grazing=false,handFocus=0,footContact,snowfall=0,snowTime=time,fallTime=weatherTime,faunaTime=time,distance=0,moving=false,run=false,heading=yaw,pace,exertion,dive=0,wetsuit=false}={}) {
    elapsed??=time;
    seconds.value=time;
    shared.impostors.refresh();
    const anchor=aim?.altitude??(aim?Math.max(0,aim.frame.height(0,0)):landing);
    const pose=route(progress,anchor), {clearance}=pose;
    trace.preparing=undefined;
    trace.firstDraw=undefined;
    trace.progress=progress;
    trace.clearance=clearance;
    trace.effects=false;
    trace.height=undefined;
    trace.pass='géométrie';
    trace.mirror=false;
    trace.clouds=false;
    // Keep the eye in the tangent frame. Rotating the geographic sample
    // instead of the 24 terrain buffers also keeps the limb well covered.
    if(progress<=.11&&orbit)attitude.fromArray(orbit).normalize();
    else attitude.identity();
    localAxes.setFromMatrix4(rotation.makeRotationFromQuaternion(attitude));
    uniforms.planetBasis.value.multiplyMatrices(basis,localAxes);
    // The light is fixed in the same geographic frame as the cloud field.
    // localAxes is orthogonal and rebuilt each frame. Its inverse maps
    // the sun into the rotated chart, never into camera coordinates.
    uniforms.sun.value.copy(sun).applyMatrix3(localAxes.transpose());
    night.rotate(localAxes);
    moonDirection.value.fromArray(astronomy.moon).applyMatrix3(localAxes);
    uniforms.moonPositionKm.value.fromArray(astronomy.positionKm).applyMatrix3(localAxes);
    // Above the local chart the orbital shader evaluates the shadow
    // separately for each point on the globe.
    const localLight=1-THREE.MathUtils.smoothstep(clearance,12500,130000);
    solarEclipse.value=astronomy.solarEclipse*localLight;
    const weatherChanged=air.update(weatherTime,uniforms.planetBasis.value);
    const travel=currents.setWeather(time,weatherTime);
    uniforms.currentTravel.value.fromArray(travel);
    if(ocean){
      const {offsetX,offsetZ,currentX,currentZ}=currents.sample(time);
      uniforms.oceanChart.value.set(...currents.axis,offsetX,offsetZ);
      uniforms.oceanCurrent.value.set(currentX,currentZ);
      const b=origin.basis,[x,y,z]=air.windAt(b[3],b[4],b[5]);
      uniforms.localWindDirection.value.set(x*b[0]+y*b[1]+z*b[2],x*b[6]+y*b[7]+z*b[8]).normalize();
    }
    const storm=storms.update(weatherTime,time,aim?0:1-THREE.MathUtils.smoothstep(clearance,220000,450000));
    if(clearance>1500000)uniforms.planetMap.value=shared.planetMap??=createPlanetMap();
    let {y,aboveGround}=pose;
    if(!(aim?.frame??origin).home){
      // Anchor this descent to the chosen site. Leave room for rising
      // slopes along the final, slightly oblique part of the approach.
      const surface=Math.max(0,(aim?.frame??origin).height(0,pose.approach));
      y=Math.max(anchor+clearance+.20*pose.approach,surface+clearance);
      aboveGround=y-surface;
    }
    let tilt=THREE.MathUtils.clamp(pose.pitch+pitch,-Math.PI/2,Math.PI/2);
    // Retrace the ascent over the new landing site before gently merging
    // into the orbital path. Keep the eye above ridges crossed on the way.
    const walked=!aim&&(x!==0||z!==0);
    const factor=walked?1-THREE.MathUtils.smoothstep(clearance,10,Math.max(800,Math.hypot(x,z)*3)):0;
    camera.position.x=x*factor;
    camera.position.z=pose.approach+z*factor;
    if(factor>0) {
      const floor=groundAt(camera.position.x,camera.position.z);
      if(!Number.isFinite(floor))throw new RangeError('Outside the terrain chart');
      const base=Math.max(0,floor);
      const lift=Math.max(0,groundAt(x,z))-landing;
      y=Math.max(base+eyeHeight,y+lift*factor);
      aboveGround=y-base;
    }
    if(aim){
      // Preview the eye in the current chart. Terrain, contacts and the
      // walker still belong to the previous site until the worker commits.
      camera.position.set(0,radius+y,pose.approach).applyQuaternion(aim.rotation);
      y=camera.position.y-radius;
    }
    const snowy=clearance<7 && flatSnow(origin,tread.height(x,z))>.5;
    const manual=snowy&&snowfall>0;
    const floor=groundAt(x,z);
    // Airborne extinction follows the physical receiver. The last few
    // metres use the walker's column, including with a third-person boom.
    const fall=y<cloudCeiling&&!aim?front.update(camera.position.x,camera.position.z,
      clearance<7?floor:y,weatherTime):null;
    if(inspectFall!=='hail'||manual||!fall||y<0)hailTrack=undefined;
    else if(!hailTrack&&fall.hailColumn)hailTrack=followHail(fall.hailColumn);
    const hailSample=hailTrack&&sampleHail(hailTrack,hailProgress);
    if(inspectFall==='hail'&&!hailSample)inspectFall=undefined;
    showers.value=manual?inspectionChart:front.showers;
    showerBase.value=manual?floor+1700:(fall?.base??5300);
    showerStrength.value=manual||fall?Math.max(...showers.value):0;
    dayObscuration.value=showerStrength.value>0?beamObscuration(showers.value,showerBase.value-y,sun):0;
    const moonCover=showerStrength.value>0?beamObscuration(showers.value,showerBase.value-y,moonDirection.value):0;
    moonlight.value=localLight*astronomy.moonlight*(1-moonCover)*(1-THREE.MathUtils.smoothstep(sun.y,-.16,.025));
    // Sample one atmospheric column along the direct lunar path for the
    // whole local patch. Dry clouds also cut off the specular moon trail.
    const lunar=moonDirection.value;
    uniforms.moonTransmission.value=moonlight.value>0&&lunar.y>0&&clearance<12500&&!aim?
      beamTransmission(shared.columns,basis,lunar,weatherTime,camera.position.x,camera.position.z):1;
    // The eye opens in a wood, as that of any camera does.
    dayExposure.value=aim?1:1+.7*forest.closed(camera.position.x,camera.position.z)*(1-THREE.MathUtils.smoothstep(clearance,20,60));
    lightPlants(1-(1-dayObscuration.value)*(1-solarEclipse.value),dayExposure.value);
    const rate=fall?fall.rain+fall.snow+fall.hail:0;
    const surfaceState=!aim&&clearance<cloudCeiling?receiver.update(weatherTime,sun.y):null;
    flow.update(weatherTime,sun.y,aim?Infinity:clearance,fallTime);
    const film=uniforms.rainFilm.value,pack=uniforms.freshSnow.value;
    setSurfaceStocks(uniforms,surfaceState,landing);
    const precipitation=manual?snowfall:rate;
    const secondsOfSnow=Math.max(0,snowTime-(snowClock??snowTime));
    // Keep the deposit clock with the site across relighting and flight.
    // The local receiver only runs near the ground. A distant camera's
    // weather must not erase the last available sample for this site.
    let deposit=manual?secondsOfSnow*snowfall:0;
    if(surfaceState){
      const previous=trackSet.deposit;
      trackSet.pack=snowDepth(pack.x,surfaceState.temperature);
      if(!manual&&Number.isFinite(previous?.time)&&weatherTime>previous.time&&
         (tracks.count||tracks.compactedCells)){
        deposit=trackSet.resumed||weatherTime-previous.time>120?
          retainedSnow(column,previous.time,weatherTime,sun.y):
          snowDepth(Math.max(0,pack.x-previous.snow),surfaceState.temperature);
      }
      trackSet.deposit={time:weatherTime,snow:pack.x};
      trackSet.resumed=false;
    }
    tracks.update(x,z,deposit);
    snowClock=snowTime;
    // Keep the walker's collision surface independent of screen size.
    // Only the visible receiver moves, in world-aligned 25 cm steps.
    const tile=uniforms.treadChart.value;
    if(clearance<6&&tread.nearShore(x,z,floor)){
      const local=tread.move(x,z,grove.shadow.image);
      // One coarse cell of overlap covers the MSAA footprint at the cut.
      tile.set(local.x,local.z,local.half-.125);
    }else tile.z=0;
    const state=simulate({x,z,heading,elapsed,time,distance,moving,run,pace,exertion,dive,wetsuit,landed:clearance<7,
      footContact:footContact??(moving||distance>0)});
    if(state.ocean)elapsed=state.elapsed;
    if(clearance<7&&fall&&floor<1){
      rainImpacts(wake,groundAt,x,z,elapsed,lastFall,fallTime,fall.rain,fall.snow,fall.hail,fall.hailBody);
      lastFall=fallTime;
    }else lastFall=undefined;
    tracks.update(x,z);
    // Merge all solver substeps before either eye samples the atlases.
    tracks.upload();
    const {base,swim,wet,swimming,submersion}=state;
    if(clearance<5)contact?.resolve(state,time);
    shore.publish();
    const swash=shore.uniforms.shoreChart.value.z>0;
    // wake.active schedules animation. A settled floating-point depth
    // field can still contribute even when its byte encoding stops changing.
    uniforms.wakeChart.value.set(wake.centerX,wake.centerZ,clearance<contactHeight?1/wakeSpan:0);
    splash.update(elapsed,clearance<contactHeight,size.y);
    froth.update(clearance<contactHeight,size.y);
    const local=1-THREE.MathUtils.smoothstep(clearance,eyeHeight,contactHeight);
    if(local>0) {
      let eye=base+eyeHeight+state.dive*(.55*Math.sin(state.pitch)-.21);
      if(ocean&&!thirdPerson&&!groundCamera){
        // Ease the surface stroke at eye level. During a dive the camera
        // travels with the head, including the reach ahead of the hips.
        // The player retains control of the viewing direction.
        const weight=swim*(.45+.55*state.dive);
        eye=THREE.MathUtils.lerp(eye,avatar.eyes.y,weight);
        camera.position.x+=(avatar.eyes.x-state.x)*weight*local;
        camera.position.z+=(avatar.eyes.z-state.z)*weight*local;
      }
      // Lower only the lens. Blend back to the swimmer's eye in the
      // shallows so crossing the waterline still follows the body.
      if(grazing&&!thirdPerson)eye=THREE.MathUtils.lerp(eye,floor+.22,THREE.MathUtils.smoothstep(floor,-.3,0));
      // The flight path is still several metres from the landing site.
      // Ease the height reference with the eye instead of switching the
      // readout to the actor's floor as soon as the blend becomes nonzero.
      const reference=THREE.MathUtils.lerp(y-aboveGround,Math.max(0,floor),local);
      y=THREE.MathUtils.lerp(y,Math.max(floor+.19,eye)+clearance-eyeHeight,local);
      aboveGround=y-reference;
    }
    // Pivot around the chest. Sweep the boom against the same trunks and
    // rocks as the walker and lift the eye above a rising bank.
    // Optical close-up only on the extra portrait stops. Keep the same
    // working distance and pose; release the lens when leaving the ground.
    const closeup=thirdPerson&&!groundCamera?THREE.MathUtils.clamp(Number(detail)-2,0,1)*local:0;
    // Magnify the whole sky, keeping both angular radii and their
    // separation in the same proportion during a solar eclipse.
    camera.zoom=moonLens?16:1+1.66*closeup;
    avatar.mesh.visible=false;
    if(groundCamera&&progress===1){
      // A fixed lens for side-on contact inspection. The terrain, feet
      // and animation continue to follow the same live walking solver.
      camera.position.x=groundCamera.x;
      camera.position.z=groundCamera.z;
      y=groundCamera.elevation??groundAt(groundCamera.x,groundCamera.z)+.22;
      tilt=pose.pitch+groundCamera.pitch;
      yaw=groundCamera.yaw;
      avatar.mesh.visible=thirdPerson;
    }else if(thirdPerson&&local>0) {
      tilt=THREE.MathUtils.clamp(tilt,-1.28,.21+.75*state.dive);
      const dx=Math.sin(yaw),dz=Math.cos(yaw);
      // A tracking camera can pull back smoothly to include the steps
      // at the shoreline, while the player uses either endpoint.
      const close=THREE.MathUtils.clamp(Number(detail),0,1);
      const macro=THREE.MathUtils.clamp(Number(detail)-1,0,1);
      const zoom=(wide,tight)=>THREE.MathUtils.lerp(wide,tight,close);
      let behind=zoom(3.56-.55*swim-.28*state.dive,1.74-.84*macro)*Math.cos(tilt)*local;
      const localTrees=obstacles.nearby?.(x,z);
      for(let i=0;i<obstacles.length+(localTrees?.length??0);i++){
        const obstacle=i<obstacles.length?obstacles[i]:localTrees[i-obstacles.length];
        const ox=obstacle.x-x,oz=obstacle.z-z;
        const along=ox*dx+oz*dz,r=obstacle.radius+.17;
        if(along<=0||along-r>=behind)continue;
        const lateral=ox*dz-oz*dx;
        if(Math.abs(lateral)<r)behind=Math.min(behind,Math.max(0,along-Math.sqrt(r*r-lateral*lateral)));
      }
      // Follow the bulk motion, leaving some lift and side-slip visible
      // in frame. A tight portrait uses a shorter tracking delay.
      const lag=local*zoom(1,.32);
      camera.position.x+=behind*dx+(state.follow?.x??0)*lag;
      camera.position.z+=behind*dz+(state.follow?.z??0)*lag;
      const target=base+(state.follow?.y??0)*lag+zoom(1.09+.26*swim,1.16+.25*swim+(.32*macro*macro+.123*closeup)*(1-swim))+clearance-eyeHeight;
      const limit=groundAt(camera.position.x,camera.position.z)+.29;
      const submergedEye=target+.18-behind*Math.tan(Math.max(-.82,tilt));
      const localLevel=ocean?lake.height(camera.position.x,camera.position.z):0;
      const surfaceEye=Math.max(localLevel+.4,target-behind*Math.tan(tilt)+zoom(.64,.23));
      const desired=Math.max(limit,THREE.MathUtils.lerp(surfaceEye,
        Math.min(localLevel-.16,submergedEye),THREE.MathUtils.smoothstep(submersion,.025,.5)));
      y=THREE.MathUtils.lerp(y,desired,local);
      tilt=THREE.MathUtils.lerp(tilt,Math.atan2(target-y,Math.max(.5,behind)),local);
      // Follow the emerging hand at a low angle. Only the guided lake
      // exit requests this framing. No change to pose, level or optics.
      if(handFocus>0){
        const hand=avatar.points[0],mix=THREE.MathUtils.lerp;
        const hx=mix(x+.39,hand.x,.68),hz=mix(z+.36,hand.z,.55);
        const focusY=.066+.22*Math.max(0,hand.y);
        camera.position.x=mix(camera.position.x,hx+.56*dx,handFocus);
        camera.position.z=mix(camera.position.z,hz+.56*dz,handFocus);
        y=mix(y,.17,handFocus);
        tilt=mix(tilt,Math.atan2(focusY-.17,.56),handFocus);
      }
      avatar.mesh.visible=behind>.65;
    }
    if(avatar.mesh.visible){
      // A collision can shorten the boom even without changing the zoom.
      // Select skin detail after that sweep, without moving the skeleton
      // or taking an extra physics step in a paused view.
      const distanceToHead=Math.hypot(camera.position.x-avatar.mouth.x,
        y-avatar.mouth.y,camera.position.z-avatar.mouth.z);
      avatar.selectOutfit({wetsuit,close:state.close||distanceToHead<2,
        portrait:!wetsuit&&distanceToHead<1.6});
      shadow.update(avatar.points,avatar.soles,wetsuit);
    }
    uniforms.actor.value.set(x,z,base,avatar.mesh.visible?1:0);
    uniforms.clearance.value=clearance;
    const sample=lake.sample(camera.position.x,camera.position.z);
    // On the open sea the eye may be in air below mean sea level, or
    // submerged above it. Clip and mirror about the actual local level.
    const layers=lake.breakers&&Math.abs(y-sample.wave)<oceanField.height?
      lake.breakers.column(camera.position.x,camera.position.z,time,sample.wave):null;
    const eyeSurface=throughWater(layers,y,sample.wave);
    const level=uniforms.oceanLevel.value=ocean?eyeSurface:0;
    uniforms.oceanDatum.value=ocean&&avatar.mesh.visible?lake.height(x,z):0;
    const lens=y-eyeSurface,angle=THREE.MathUtils.degToRad(moonLens?camera.getEffectiveFOV():camera.fov);
    const split=wet&&local>0&&line.crosses(lens,tilt,angle);
    const under=lens<0;
    uniforms.inspectWaves.value=inspectWaves&&swimming&&!under;
    uniforms.inspectRipples.value=inspectRipples;
    const spray=splash.mesh.visible,foam=froth.mesh.visible,drips=avatar.mesh.visible&&runoff.mesh.geometry.drawRange.count>0;
    renderer.info.reset();
    // One solar projection, shared by both sides of a split waterline.
    const focus=under||split||(wet&&clearance<contactHeight&&state.depth<18);
    if(focus)caustics.update(renderer,camera,x,z,state.depth);
    uniforms.focusStrength.value=focus?1-THREE.MathUtils.smoothstep(clearance,4,contactHeight):0;
    let result;
    if(split){
      waterlineScissors(line.air,line.water,lens,tilt,angle,clipWaterline);
      renderEye(Math.min(y,level-.035),line.water);
      result=renderEye(Math.max(y,level+.035),line.air);
      line.composite(renderer,{...sample,y:lens,tilt,yaw:yaw+pose.yaw,fov:angle,elapsed:time});
    }else result=renderEye(under?Math.min(y,level-.001):Math.max(y,level+.001),null);
    trace.height=result.clearance;
    if(trace.firstDraw)preparation.firstDraw();
    return {...result,storm,under,eyeY:y,split,snowy,hailSample,receiver:surfaceState,rain:fall?.rain??0,snow:fall?.snow??0,hail:fall?.hail??0,fall,cover:tracks.cover,compactedCells:tracks.compactedCells,foot:tracks.last,footprints:tracks.count,hydro:state.hydro,emerge:state.emerge,
      swash,drag:state.drag,draining:runoff.active||spray||(!wet&&!swash&&wake.active)||avatar.acting||avatar.settling||!!hiker?.body.active,growing:forest.timber.growing,
      triangles:renderer.info.render.triangles,calls:renderer.info.render.calls};

    function orientEye(mirror){
      uniforms.mirrorEye.value=mirror;
      oceanSurface?.select(underside.visible,camera.position);
      camera.rotation.set(mirror?-tilt:tilt,yaw+pose.yaw,0,'YXZ');
      if(!aim)return;
      const q=aim.rotation;
      // Reflect the local basis across the same water plane as the eye.
      camera.quaternion.premultiply(mirror?reflectedAim.set(-q.x,q.y,-q.z,q.w):q);
    }
    function renderEye(y,target){
      const under=y<level;
      splash.mesh.visible=spray&&!under;
      froth.mesh.visible=foam;
      runoff.mesh.visible=drips&&!under;
      if((swimming||under)&&!submerged) {
        submerged=createSubmerged(groundAt,caustics.light);
        scene.add(submerged.group);
      }
      submerged?.update({...state,eyeY:y,mouth:avatar.mouth});
      sky.visible=!under;
      storms.group.visible=!under&&!aim&&clearance<storm.base+500;
      underside.visible=under;
      avatar.mesh.material.uniforms.submergedView.value=under;
      avatar.mesh.material.uniforms.waterPass.value=0;
      transmission.begin();

      camera.near=under?.035:Math.max(grazing?.04:.12,clearance*.035);
      camera.far=under?105:Math.min(4*radius,y+Math.sqrt(Math.max(0,y)*(2*radius+y))+103000.);
      camera.updateProjectionMatrix();
      const focal=size.y*camera.projectionMatrix.elements[5]/2;
      uniforms.cloudPixelAngle.value=1/focal;
      camera.position.y=y;
      orientEye(false);
      if(lead){
        // Give the active view ownership only at draw time. A site being
        // prepared behind it must never steal the rig or step its clock.
        if(lead.group.parent!==scene){
          lightPeople(lead.group,sunMap,light.uniforms);
          scene.add(lead.group);
        }
        lead.group.visible=avatar.mesh.visible&&!wetsuit;
        avatar.mesh.layers.mask=lead.group.visible?0:1;
        if(lead.group.visible){
          camera.updateMatrixWorld();
          // A dry, planted walker can stop its gait clock. Blinks and
          // hair still follow the live surface clock, including at rest.
          lead.update(camera,size.y,time,avatar,moving);
          lead.shade(renderer,camera,size.y,sun);
        }
      }
      // The old fixed 2 km switch changed terrain batches and the entire
      // sky in one draw. Below the shell an inward-looking camera can
      // already use the approach material. No need to clear or sample
      // a known-empty cloud texture. The virtual eye has its own
      // horizon, so never apply that shortcut to a reflection.
      const bounds=!under&&y<cloudFloor&&clearance>=950?
        cloudScissor(camera,cloudPass,uniforms.cloudScale):null;
      const inward=!!bounds&&(!bounds.z||!bounds.w);
      const coastal=y<cloudFloor&&(inward||clearance<=2000);
      uniforms.projectedClouds.value=!coastal;
      sky.material=(!coastal||inward)?projectedSky:localSky;
      const watch=createObserverLod(camera,{profile:observer});
      // Preserve the footing and contact mesh at walking height. In flight
      // refine the inner cap earlier for long-range observation.
      const acuity=THREE.MathUtils.lerp(1,watch.reach/1.08,THREE.MathUtils.smoothstep(clearance,12,120));
      const lod=selectTerrain(clearance,focal*acuity);
      const report=()=>({clearance:wet&&local>0?Math.abs(y-level):aboveGround,wet,swimming,under,eyeY:y,submersion,
        surfaceSpeed:state.speed,depth:state.depth,diveBlend:state.dive,
        buoyancy:state.buoyancy,displacedVolume:state.displacedVolume,velocity:state.velocity,
        pitchBody:state.pitch,roll:state.roll,base,...lod,spacing:tile.z?grid.minStep:lod.spacing});
      strikes.mesh.visible=flakes.mesh.visible=habitat.group.visible=false;
      if(town)town.group.visible=!under&&clearance<4500;
      if(district)district.mesh.visible=!under&&clearance<4500;
      if(under) {
        trace.pass='immersion';
        visiblePose=reflectionPose=undefined;
        grove.group.visible=forest.mesh.visible=forest.timber.group.visible=treeline.mesh.visible=false;
        if(hiker)hiker.mesh.visible=false;
        // Total internal reflection looks down into the real lake. The
        // virtual camera and direct view share a single light projection.
        bank.value=null;
        const top=target?.scissorTest?target.scissor.w/target.height:1;
        if(!clipWaterline||seesUnderwaterMirror(y-level,tilt,angle,top)){
          underside.visible=froth.mesh.visible=false;
          camera.position.y=2*level-y;
          orientEye(true);
          planet.select(lod,false,cull,true);
          mirror.scissorTest=false;
          renderer.setRenderTarget(mirror);
          renderer.setClearAlpha(0);
          renderer.render(scene,camera);
          renderer.setRenderTarget(null);
          renderer.setClearAlpha(1);
          camera.position.y=y;
          underside.visible=true;
          orientEye(false);
          froth.mesh.visible=foam;
        }
        planet.select(lod,false,cull,true,target);
        renderer.setRenderTarget(target);
        renderer.render(scene,camera);
        return report();
      }
      habitat.update(clearance,camera,faunaTime);
      if(inspection!==inspectFall){
        inspection=inspectFall;
        flakes.inspect(inspection,inspection==='rain'?[1,3,5]:inspection==='hail'?[hailTrack.scale*1000]:[3,6,9]);
      }
      const clock=manual?snowTime:fallTime;
      uniforms.rainSurface.value.set(manual?0:fall?.rain??0,clock%64);
      flakes.update(clock,precipitation,focal,manual?null:hailSample?
        {...fall,hailBody:hailSample,hailScale:hailTrack.scale}:fall);
      const impacts=strikes.update({x,z,time:clock,focal,clearance,snowy,
        fall:manual?{rain:0,snow:inspectionSnowRate}:fall,wetness:Math.min(1,film.x/.6)});
      if(tracks.pendingImpacts){
        tracks.update(x,z);
        tracks.upload();
      }
      if(hiker)hiker.update(clearance,time,camera);
      // A displaced surface bends both the apparent silhouette and
      // the materials inside it. Use the same wave field as the lake.
      // Leaving the swimming gait does not mean leaving the lake. Until
      // the feet come out, the visible water surface must own refraction
      // and occlusion, including partial coverage on a sloping bank.
      if(hdr&&wet&&avatar.mesh.visible&&!lead?.group.visible&&!split)
        transmission.capture(renderer,camera,avatar.mesh,avatar.points,size.x,size.y,cull,uniforms.oceanDatum.value);
      // A descent over a dry trail must never bind the swimmer or the
      // caustics target. A receding sheet can remain after the actor
      // stops, so include the live solver flags in the cached view.
      const effects=clearance<contactHeight&&(wet||wake.active||swash||
        uniforms.focusStrength.value>0||uniforms.traceSwimmer.value||uniforms.inspectWaves.value);
      trace.effects=effects;
      const key=[camera.position.x,y,camera.position.z,tilt,camera.rotation.y,clearance,cull,observer,effects,focal,
        target?.scissor.y??0,target?.scissor.w??size.y,
        storm.lightning||storm.tornado>.04?weatherTime:0,
        tracks.revision,attitude.x,attitude.y,attitude.z,attitude.w,
        avatar.mesh.visible,avatar.mesh.visible&&(wet||runoff.drying||avatar.acting||avatar.settling)?elapsed:0,
        hiker?.body.active?time:0,
        avatar.mesh.visible?heading:0,wetsuit];
      const sameView=visiblePose && !forest.timber.growing && key.every((v,i)=>visiblePose[i]===v);
      // A weather tick invalidates radiance, not terrain visibility. A
      // stationary lens must still receive a new cloud image, including
      // after a seek or a direction change.
      if(uniforms.projectedClouds.value){
        const box=(!sameView||weatherChanged)?(bounds??cloudScissor(camera,cloudPass,uniforms.cloudScale)):null;
        // A peak clips the path, not its angular footprint. Keep the
        // same filter even on a frame reusing the previous cloud pass.
        uniforms.cloudPixelAngle.value=uniforms.cloudScale.value*size.y/(cloudPass.height*focal);
        if(box)renderClouds(box);
      }
      if(sameView){
        trace.pass='vue fixe';
        // The reflection target keeps its depth buffer. Update only sky
        // samples behind the retained opaque geometry, exactly as in the
        // last pass of a full mirror draw.
        if(reflectionPose===visiblePose && reflectedTime!==weatherTime){
          const clear=renderer.autoClear;
          camera.position.y=2*level-y;
          orientEye(true);
          renderer.setRenderTarget(mirror);
          renderer.autoClear=false;
          try{renderer.render(sky,camera);}
          finally{
            renderer.autoClear=clear;
            camera.position.y=y;
            orientEye(false);
          }
          reflectedTime=weatherTime;
        }
        renderer.setRenderTarget(target);
        renderer.render(scene,camera);
        return report();
      }
      treeline.update(clearance,camera,cull);
      // Returning to a cached shore after looking away creates a new
      // key array. Re-associate it so the next sky tick updates the mirror.
      if(reflectionPose && reflectedTime===weatherTime && key.every((v,i)=>reflectionPose[i]===v)){
        reflectionPose=key;
      }else if(clearance<950 && (!cull || planet.seesWater(lod))) {
        // Reflect the entire viewing frame, then undo the vertical inversion
        // when looking up the reflection. The reflected surface never samples
        // its own render target. Cull rings too small to reach the water.
        const faunaVisible=habitat.group.visible;
        const falling=flakes.mesh.visible;
        habitat.group.visible=strikes.mesh.visible=flakes.mesh.visible=false;
        grove.group.visible=forest.mesh.visible=forest.timber.group.visible=false;
        splash.mesh.visible=runoff.mesh.visible=froth.mesh.visible=false;
        camera.position.y=2*level-y;
        orientEye(true);
        const reflectionLod=selectTerrain(Math.max(14,clearance),focal);
        // Incoming directions below the geometric horizon cannot reach
        // the observer via this surface. Keep a filter guard at the edge.
        const horizon=.5+.5*camera.projectionMatrix.elements[5]*Math.tan(tilt);
        const bottom=cull?THREE.MathUtils.clamp(Math.floor(mirror.height*horizon)-3,0,mirror.height-1):0;
        mirror.scissor.set(0,bottom,mirror.width,mirror.height-bottom);
        mirror.scissorTest=bottom>0;
        trace.pass='miroir';
        trace.mirror=true;
        planet.select(reflectionLod,true,cull,false,mirror);
        bank.value=null;
        renderer.setRenderTarget(mirror);
        renderer.render(scene,camera);
        renderer.setRenderTarget(null);
        bank.value=mirror.texture;
        splash.mesh.visible=spray;
        froth.mesh.visible=foam;
        runoff.mesh.visible=drips;
        habitat.group.visible=faunaVisible;
        flakes.mesh.visible=falling;
        strikes.mesh.visible=impacts;
        reflectionPose=key;
        reflectedTime=weatherTime;
        camera.position.y=y;
        orientEye(false);
      }
      trace.pass=clearance>1500000?'globe':clearance>=regionalFloor?'région':
        !coastal?'relief':effects?'rive':clearance<7?'sol':'approche';
      planet.select(lod,false,cull,false,target,effects);
      forest.timber.patient=!!preparation;
      if(clearance<120)sunMap.update(camera.position,forest.cast);
      grove.update(clearance,camera,cull,watch);
      forest.update(clearance,camera,cull,watch,grove.group.visible?grove.collectShoots:null);
      visiblePose=key;
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      return report();
    }
  }

  // Allocate diagnostic data only on explicit request by the capture tool.
  function inspectWater(){
    return {spray:{...splash.stats},shore:shore.sample,cx:wake.centerX,cz:wake.centerZ,size:wakeSize,span:wakeSpan,
      heights:wake.snapshot(),ripples:rippleData.slice(),drops:dropData.slice(),sample:wake.sample,level:lake.height,points:avatar.points.map(p=>({...p})),
      // Render a frozen reference with only the short-wave atlas masked.
      // Keep all physical fields, the pose, the coarse wake and spray.
      withoutDrops(render){return this.withoutRipples(render,2*band);},
      withoutRipples(render,start=band){
        const reference=charts.slice();
        reference.fill(0,start);
        surface.image.data=reference;
        surface.needsUpdate=true;
        invalidate();
        try{return render();}
        finally{
          surface.image.data=charts;
          surface.needsUpdate=true;
          invalidate();
        }
      }};
  }
  // The planet owns the trees. If the requested centre is occupied,
  // offset the walker instead of cutting a clearing in each new chart.
  function findSpawn(){
    const blocked=(x,z)=>({x:a,z:b,radius})=>(a-x)**2+(b-z)**2<(radius+.26)**2;
    for(let i=0;i<3200;i++){
      const r=.145*Math.sqrt(i),a=i*2.39996323;
      const x=r*Math.sin(a),z=r*Math.cos(a),test=blocked(x,z);
      if(!obstacles.some(test)&&!obstacles.nearby?.(x,z)?.some(test))return {x,z};
    }
    return {x:0,z:0};
  }
  let disposed=false;
  async function travel(next,{signal,solarHour,solarDay=80,seaState:requested=seaState}={}){
    if(disposed)throw new Error('View disposed');
    const nextSolar=solarHour==null?solar:solarAtTime(solarHour,solarDay);
    const nextInstant=solarHour==null?instant:{hour:solarHour,day:solarDay};
    const site=await prepareSite(next,sunlight(next,nextSolar),signal);
    signal?.throwIfAborted();
    if(disposed)throw new Error('View disposed');
    // A second destination may supersede us between assembly slices.
    // Keep ownership of the shared renderer until this handoff finishes.
    shared.refs++;
    try{
      const ready=await assemble(canvas,next,shared,site,false,nextSolar,nextInstant,requested,next===origin?trackSet:undefined);
      if(disposed||signal?.aborted){
        ready.dispose();
        signal?.throwIfAborted();
        throw new Error('View disposed');
      }
      return ready;
    }finally{release();}
  }
  function forgetSharedGpu(){
    for(const {holder} of shared.programs.values())holder.dispose();
    shared.programs.clear();
    shared.uploaded=new WeakMap();
    for(const geometry of shared.wardrobe)geometry?.dispose();
    shared.planetMap?.dispose();
    shared.currentMap?.dispose();
    cloudDensity.dispose();
    weather.dispose();
    for(const texture of [...Object.values(scans),...Object.values(library)])texture.dispose();
  }
  function release(){
    if(--shared.refs===0){
      shared.lead?.dispose();
      shared.impostors.dispose();
      shared.rebuild?.dispose();
      forgetSharedGpu();
      renderer.dispose();
    }
  }
  // Three creates new caches on restoration. Detach the old GL
  // disposal listeners while their context is still lost, or a later
  // site change tries to delete buffers owned by the previous context.
  // Keep the CPU arrays, the forest linkage and the track history.
  function forgetGpu(){
    if(!context.isContextLost())return;
    seen.clear();
    trace.preparing=preparation?.active;
    preparation?.stop();
    preparation=undefined;
    tracks.uniforms.prints.value.dispose();
    tracks.uniforms.farPrints.value.dispose();
    treeline.mesh.geometry.dispose();
    treeline.mesh.material.dispose();
    treeline.shadow.dispose();
    town?.dispose();
    district?.dispose();
    releaseGpu();
    forgetSharedGpu();
  }
  function releaseGpu(){
    avatar.dispose();
    habitat.dispose();
    flakes.dispose();
    strikes.dispose();
    storms.dispose();
    backdrop?.dispose();
    backdrop=undefined;
    submerged?.dispose();
    caustics.dispose();
    underside.material.dispose();
    splash.dispose();
    froth.dispose();
    runoff.dispose();
    line.dispose();
    shore.dispose();
    surface.dispose();
    bathymetry.dispose();
    grove.dispose();
    forest.dispose();
    sunMap.release();
    field.dispose();
    relief.map.dispose();
    rockFace.dispose();
    minerals.dispose();
    path.dispose();
    light.dispose();
    sky.geometry.dispose();
    night.dispose();
    localSky.dispose();
    projectedSky.dispose();
    planet.dispose();
    oceanSurface?.dispose();
    uniforms.surfBed?.value.dispose();
    uniforms.surfResponse?.value.dispose();
    canopies.dispose();
    transmission.dispose();
    mirror.dispose();
    clouds.material.dispose();
    cloudPass.dispose();
  }
  const spawn=findSpawn();
  shared.refs++;
  // Feet follow compression. The walker tests the underlying grade
  // so an 8 cm heel hollow is never mistaken for a cliff.
  const stopCuts=primeStand(origin,prepared,shared.trees,forest.primeCuts);
  return {canvas,context,gpuState,waiting,draw,saveGround,simulate,get spray(){return splash.stats;},resize,groundAt,walkHeight,basin:flow.basin,tracks,pebbles,trampling,inspectWater,obstacles,contact,pick,origin,solar:solar.slice(),astronomy,seaState,ocean,sea,camera,hdr,travel,spawn,dispose(){
    if(disposed)return;
    disposed=true;
    stopCuts?.();
    preparation?.stop();
    canvas.removeEventListener('webglcontextrestored',invalidate);
    if(--trackSet.owners===0){
      canvas.removeEventListener('webglcontextrestored',tracks.restore);
      canvas.removeEventListener('webglcontextrestored',flow.restore);
      saveGround();
      flow.dispose();
      tracks.dispose();
    }
    canvas.removeEventListener('webglcontextlost',forgetGpu);
    treeline.dispose();
    town?.dispose();
    district?.dispose();
    releaseGpu();
    sunMap.dispose();
    release();
  }};
}
