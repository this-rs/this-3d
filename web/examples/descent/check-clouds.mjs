// Orthographic rays through the same air columns. Zero pixel angle isolates
// physical opacity from the footprint filter used by the perspective camera.
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {daylightAirGLSL} from '../../src/daylight.js';
import {cloudFloor,weatherGLSL,weatherShadeGLSL} from './weather.js';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as THREE from 'three';
  import {atmosphere,weatherField,cloudDetail} from './weather.js';
  window.fixture={THREE,atmosphere,weatherField,cloudDetail};
`},write:false,bundle:true,platform:'browser',format:'iife'}).outputFiles[0].text;

const size=96;
const fragmentShader=`
uniform float altitude,tilt;
uniform vec2 shift;
uniform bool horizontal,orbitView,shadows;
uniform int polarView;
vec3 sampleEye=vec3(0.);
#define cameraPosition sampleEye
float sat(float v){return clamp(v,0.,1.);}
${daylightAirGLSL}
${weatherGLSL}
${weatherShadeGLSL}
void main(){
  vec2 p=gl_FragCoord.xy-${size/2}.;
  vec2 xz=shift+p*(horizontal?500.:3125.);
  if(shadows){
    gl_FragColor=vec4(weatherShade(vec3(xz.x,0.,xz.y),0.,altitude),0.,0.,1.);
    return;
  }
  sampleEye=vec3(xz.x-tilt*altitude,altitude,xz.y);
  vec3 ray=horizontal?vec3(1.,0.,0.):normalize(vec3(tilt,-1.,0.));
  if(orbitView){
    sampleEye=vec3(0.,altitude,0.);
    ray=normalize(vec3((p.x+shift.x)*cloudPixelAngle,-1.,-p.y*cloudPixelAngle));
    if(polarView>0){
      float r=gl_FragCoord.x*cloudPixelAngle;
      if(polarView==2)r=tan(radians(mix(60.,84.,r)));
      float theta=6.28318530718*gl_FragCoord.y*cloudPixelAngle;
      ray=normalize(vec3(r*cos(theta),-1.,r*sin(theta)));
      if(polarView==3){
        float yaw=shift.x+p.x*cloudPixelAngle;
        ray=normalize(vec3(cos(yaw),tan(.36+p.y*cloudPixelAngle),sin(yaw)));
      }
    }
  }
  if(polarView==4){
    vec3 forward=normalize(vec3(0.,-1.,tilt));
    ray=normalize(forward+cloudPixelAngle*(p.x*vec3(1.,0.,0.)+p.y*vec3(0.,tilt,1.)*abs(forward.y)));
    vec4 bank=cloudLayer(ray,60000000.);
    gl_FragColor=vec4(bank.r/(1.+bank.r),0.,0.,1.);
    return;
  }
  float opacity=1.-cloudLayer(ray,orbitView?60000000.:horizontal?1500.:altitude/(-ray.y)).a;
  gl_FragColor=vec4(opacity,0.,0.,1.);
}`;

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.addScriptTag({content:code});
  const summary=await page.evaluate(({size,fragmentShader,cloudFloor})=>{
    const {THREE,atmosphere,weatherField,cloudDetail}=window.fixture;
    const renderer=new THREE.WebGLRenderer(),gl=renderer.getContext();
    renderer.setSize(size,size,false);
    const cloudDensity=cloudDetail();
    const air=atmosphere();
    let weatherTime=0;
    const uniforms={
      weather:{value:weatherField()},cloudDensity:{value:cloudDensity},cloudPixelAngle:{value:0},...air.uniforms,
      planetBasis:{value:new THREE.Matrix3()},sun:{value:new THREE.Vector3(.748,.36,-.567).normalize()},
      altitude:{value:0},tilt:{value:0},shift:{value:new THREE.Vector2()},
      shadows:{value:false},horizontal:{value:false},orbitView:{value:false},polarView:{value:0}
    };
    const material=new THREE.ShaderMaterial({uniforms,fragmentShader,
      vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}'});
    const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material),camera=new THREE.Camera();
    plane.frustumCulled=false;
    const pixels=new Uint8Array(4*size*size);
    function sample(height,x=0,z=0,horizontal=false) {
      air.update(weatherTime,uniforms.planetBasis.value);
      uniforms.altitude.value=height;
      uniforms.shift.value.set(x,z);
      uniforms.horizontal.value=horizontal;
      renderer.render(plane,camera);
      gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw Error('Cloud readback failed');
      return pixels.filter((_,i)=>i%4===0);
    }
    const reference=sample(25000);
    const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
    const change=(a,b)=>mean(a.map((v,i)=>Math.abs(v-b[i])));
    // A ground shadow must follow the weather, not the zoom. Sample
    // both sides of the enabled band and a second time in its interior.
    uniforms.shadows.value=true;
    const shade=sample(25000);
    const shadows={range:Math.max(...shade)-Math.min(...shade),
      zoom:change(shade,sample(86000)),low:mean(sample(cloudFloor)),high:mean(sample(575000))};
    weatherTime=120;
    shadows.wind=change(shade,sample(25000));
    weatherTime=0;
    shadows.rewind=change(shade,sample(25000));
    uniforms.shadows.value=false;
    // Also slide the camera along oblique rays through the same points.
    function scan(tilt,heights){
      uniforms.tilt.value=tilt;
      const base=sample(25000);
      return heights.map(height=>{
        const differences=sample(height).map((v,i)=>Math.abs(v-base[i]));
        return {time:weatherTime,height,tilt,mean:mean(differences),max:Math.max(...differences)};
      });
    }
    const columns=[...scan(0,[86000,168000,600000,13500000]),...scan(.375,[86000,168000,248000,600000])];
    uniforms.tilt.value=0;
    // Former parcel and pressure tile vectors in world metres. Compare
    // each peak to its neighbours to distinguish a repeat from a broad front.
    const avg=mean(reference);
    function correlation(other){
      const b=mean(other);
      let aa=0,ab=0,bb=0;
      for(let i=0;i<other.length;i++){
        const x=reference[i]-avg,y=other[i]-b;
        aa+=x*x;ab+=x*y;bb+=y*y;
      }
      return ab/Math.sqrt(aa*bb);
    }
    const shifts=[[53165,31302],[-25011,42480],[127680,-95760],[134400,-100800],[100800,134400]];
    const repeats=shifts.map(([x,z])=>{
      const [left,r,right]=[.9,1,1.1].map(k=>correlation(sample(25000,k*x,k*z)));
      return {x,z,r,peak:r-(left+right)/2};
    });
    const horizon=[5300,6100,6900,13000].map(height=>({
      height,opacity:mean(sample(height,0,0,true))/255
    }));
    // Give each probe the angular width of a pixel from a perspective
    // camera. The subpixel detail fades, the cloud systems must stay.
    uniforms.cloudPixelAngle.value=1/850;
    const filtered=[25000,86000,168000,248000,600000].map(height=>({
      height,correlation:correlation(sample(height))
    }));
    // At orbital distances check both a series of small zooms through
    // the 3D mip chain and retention of the original weather systems.
    const orbital=[1500000,3600000,7000000,13500000].map(height=>{
      const base=sample(height),next=sample(height*1.04);
      return {height,correlation:correlation(base),change:change(base,next)};
    });
    const footprints=[],inside=[];
    for(const tilt of [0,.375]){
      uniforms.tilt.value=tilt;
      // Vary the lens along with altitude to cover the same physical
      // width halfway through the shell, allowing for ray inclination.
      for(const width of [700,2850,6200,16000]){
        function at(height){
          uniforms.cloudPixelAngle.value=width/((height-7400)*Math.hypot(1,tilt));
          return sample(height);
        }
        const low=at(600000),high=at(13500000);
        footprints.push({tilt,width,change:change(low,high)});
      }
      traverse(tilt);
    }
    // At a fixed time, removing foreground air from a fixed ray cannot
    // make the cloud denser. Moving the sample bins with the eye violates this.
    function traverse(tilt){
      uniforms.tilt.value=tilt;
      uniforms.cloudPixelAngle.value=0;
      let prev=sample(11000),increase=0,peak=0;
      for(let h=10800;h>=3200;h-=400){
        const now=sample(h),added=now.map((v,i)=>Math.max(0,v-prev[i]));
        increase=Math.max(increase,mean(added));
        peak=Math.max(peak,...added);
        prev=now;
      }
      inside.push({time:weatherTime,tilt,increase,peak});
    }
    // At actual cloud-pass resolutions sample a perspective window
    // at nadir and one crossing the limb. Count isolated bright/dark
    // specks and measure the response to a quarter-pixel camera shift.
    uniforms.orbitView.value=true;
    const globe=[[256,0],[256,60],[480,0],[480,133]].map(([focal,x])=>{
      uniforms.cloudPixelAngle.value=1/focal;
      const base=sample(13500000,x),moved=sample(13500000,x+.25);
      let isolated=0;
      for(let y=1;y<size-1;y++)for(let col=1;col<size-1;col++){
        const k=y*size+col;
        const around=(base[k-1]+base[k+1]+base[k-size]+base[k+size])*.25;
        if(Math.abs(base[k]-around)>.4*255)isolated++;
      }
      return {focal,x,coverage:mean(base)/255,specks:isolated/(size-2)**2,
        motion:change(base,moved)/255};
    });
    // Rays share the eye during descent. In polar coordinates concentric
    // bands survive the average over azimuth, unlike local cloud detail.
    // A second difference rejects the smooth centre-to-edge gradient.
    function polar(height,view){
      uniforms.cloudPixelAngle.value=1/size;
      uniforms.polarView.value=view;
      return sample(height);
    }
    function radialProfile(image){
      const radial=new Float64Array(size),step=3;
      for(let i=0;i<image.length;i++)radial[i%size]+=image[i]/size;
      let sum=0;
      for(let i=step;i<size-step;i++)
        sum+=(radial[i-step]+radial[i+step]-2*radial[i])**2;
      return {opacity:mean(radial),rms:Math.sqrt(sum/(size-2*step))};
    }
    const rings=[];
    for(let height=6600;height>=5500;height-=100)
      rings.push({height,...radialProfile(polar(height,1)),oblique:radialProfile(polar(height,2))});
    function useColumns(time){
      weatherTime=time;
      uniforms.orbitView.value=false;
      uniforms.tilt.value=0;
      uniforms.cloudPixelAngle.value=0;
    }
    // Hold each lens and camera still. Only the simulation clock changes.
    function weatherAt(time){
      useColumns(time);
      const column=sample(25000),horizontal=sample(6100,0,0,true);
      uniforms.orbitView.value=true;
      uniforms.polarView.value=0;
      uniforms.cloudPixelAngle.value=1/480;
      const orbit=sample(13500000);
      return {column,horizontal,orbit,nadir:polar(6000,1),oblique:polar(6000,2)};
    }
    function differences(a,b){
      return Object.fromEntries(Object.keys(a).map(k=>[k,change(a[k],b[k])]));
    }
    const initial=weatherAt(0),motion=[];
    for(const time of [1,120,900]){
      const frame=weatherAt(time);
      const delta=differences(initial,frame);
      const step=differences(frame,weatherAt(time+1/60));
      // Revisit this time after translating, changing lenses and seeking
      // the clock. History must not affect even a single opacity byte.
      useColumns(time+173);
      uniforms.cloudPixelAngle.value=1/850;
      sample(600000,75000,-31000);
      const replay=weatherAt(time);
      const repeat=Object.keys(frame).every(k=>frame[k].every((v,i)=>v===replay[k][i]));
      motion.push({time,delta,step,repeat,correlation:correlation(frame.column),
        bias:Math.abs(mean(frame.column)-avg),nadir:radialProfile(frame.nadir),oblique:radialProfile(frame.oblique)});
      useColumns(time);
      const tilt=time===120 ? .375 : 0;
      columns.push(...scan(tilt,[86000,600000]));
      if(time!==1)traverse(tilt);
    }
    // At the start of the run the local wind is about (+16,+7) m/s.
    // Follow the same parcels for two minutes and compare with upwind.
    useColumns(120);
    const advection=[1,-1].map(sign=>change(initial.column,sample(25000,sign*16*120,sign*7*120)));
    const reset=differences(initial,weatherAt(0));
    // At ground level sample equal angular increments across the sky.
    // Horizontal slices viewed edge-on cause excessive vertical detail.
    uniforms.cloudPixelAngle.value=1/430;
    uniforms.polarView.value=3;
    let vertical=0,lateral=0;
    const views=16;
    for(let view=0;view<views;view++){
      const sky=sample(6,view*2*Math.PI/views);
      for(let y=1;y<size-1;y++)for(let x=1;x<size-1;x++){
        const i=y*size+x;
        vertical+=(sky[i-size]-2*sky[i]+sky[i+size])**2;
        lateral+=(sky[i-1]-2*sky[i]+sky[i+1])**2;
      }
    }
    const sky={rms:Math.sqrt(lateral/views)/(size-2),ratio:Math.sqrt(vertical/lateral)};
    // A dense foreground may occlude the ground completely. Check
    // resolved light across neighbouring rays, separately from alpha.
    uniforms.polarView.value=4;
    uniforms.cloudPixelAngle.value=1/235;
    uniforms.sun.value.set(0,1,0);
    const passage=[];
    for(const [height,time,tilt] of [[9146,96320,0],[8213,96500,1.26]]){
      uniforms.tilt.value=tilt;
      weatherTime=time;
      const frame=sample(height);
      weatherTime+=1/60;
      const motion=change(frame,sample(height));
      let horizontal=0,vertical=0;
      for(let y=1;y<size;y++)for(let x=1;x<size;x++){
        const i=y*size+x;
        horizontal+=(frame[i]-frame[i-1])**2;
        vertical+=(frame[i]-frame[i-size])**2;
      }
      passage.push({height,motion,detail:Math.sqrt((horizontal+vertical)*.5)/(size-1),
        ratio:Math.sqrt(horizontal/vertical)});
    }
    return {passage,coverage:avg/255,shadows,columns,repeats,horizon,filtered,orbital,footprints,inside,globe,rings,motion,advection,reset,sky};
  },{size,fragmentShader,cloudFloor});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify(summary,null,2));
  for(const {height,detail,ratio,motion} of summary.passage){
    assert.ok(detail>1.5&&detail<7&&ratio>.55&&ratio<1.6,
      'Smooth or streaked cloud radiance during traversal at '+height+' m');
    assert.ok(motion<1,'Near cloud lighting jumps over 1/60 s at '+height+' m');
  }
  assert.ok(summary.coverage>.05&&summary.coverage<.95,'Expected both clouds and gaps');
  assert.ok(summary.sky.rms>3&&summary.sky.ratio>.65&&summary.sky.ratio<1.6,
    'Streaks or lost detail in low-elevation clouds');
  const {range,zoom,low,high,wind,rewind}=summary.shadows;
  assert.ok(range>60&&wind>.5,'Missing cloud shadows or stationary deck');
  assert.ok(zoom===0&&low===0&&high===0&&rewind===0,'Shadows changed with the lens or leaked across passes');
  // Allow for metre-scale rounding in the orbital shell intersection
  // and quantisation to an 8-bit framebuffer.
  for(const {time,height,mean,max} of summary.columns)
    assert.ok(mean<.25&&max<=3,'Cloud columns changed at '+height+' m, '+time+' s');
  for(const {x,z,r,peak} of summary.repeats)
    assert.ok(Math.abs(r)<.25&&peak<.1,'Repeated cloud cover at '+x+', '+z);
  for(const {height,correlation} of summary.filtered)
    assert.ok(correlation>.9,'Unstable weather after filtering at '+height);
  for(const {height,opacity} of summary.horizon)
    assert.ok(height===13000?opacity===0:opacity>.05,'Invalid horizontal opacity at '+height);
  for(const {height,correlation,change} of summary.orbital)
    assert.ok(correlation>.6&&change<1,'Orbital cloud drift at '+height);
  for(const {tilt,width,change} of summary.footprints)
    assert.ok(change<.5,'Weather depends on lens at width '+width+' and tilt '+tilt);
  for(const {time,tilt,increase,peak} of summary.inside)
    assert.ok(increase<.1&&peak<=3,'A cloud moved through the ray at tilt '+tilt+', '+time+' s');
  for(const {focal,x,coverage,specks,motion} of summary.globe)
    assert.ok(coverage>.15&&coverage<.85&&specks<.025&&motion<.05,
      'Unresolved clouds at orbital focal length '+focal+' and offset '+x);
  // Both quantities are in 8-bit opacity levels. Require a real cloud
  // edge at 6 km so an empty or opaque view cannot satisfy the ring test.
  const edge=summary.rings.find(({height})=>height===6000);
  assert.ok(edge.opacity>30&&edge.opacity<220,'Missing cloud edge at 6000 m');
  assert.ok(edge.oblique.opacity>30&&edge.oblique.opacity<220,'Missing oblique cloud edge at 6000 m');
  for(const {height,rms,oblique} of summary.rings){
    assert.ok(rms<3,'Radial bands during cloud traversal at '+height+' m, RMS '+rms);
    assert.ok(oblique.rms<3,'Radial bands near the horizon at '+height+' m, RMS '+oblique.rms);
  }
  const [first,afterTwoMinutes]=summary.motion;
  const [downwind,upwind]=summary.advection;
  assert.ok(downwind<.5*afterTwoMinutes.delta.column&&downwind<.5*upwind,
    'The cloud field did not travel with the wind');
  assert.ok(Object.values(summary.reset).every(v=>v===0),'Weather changed when rewinding to zero');
  assert.ok(first.correlation>.95&&first.delta.column>.02&&first.delta.column<12,
    'Cloud columns must drift continuously over one second');
  for(const {time,delta,step,repeat,bias,nadir,oblique} of summary.motion){
    assert.ok(repeat,'Weather changed when revisiting '+time+' s');
    assert.ok(Object.values(step).every(v=>v<1)&&step.orbit<.1,'Cloud flicker over 1/60 s at '+time+' s');
    assert.ok(nadir.rms<3&&oblique.rms<3,'Radial bands in moving clouds at '+time+' s');
    // Require motion in both directions across a large area. A uniform
    // change in brightness would have bias equal to the absolute change.
    assert.ok(bias<.75*delta.column,'Global opacity shift at '+time+' s');
    if(time>1){
      assert.ok(delta.column>2*first.delta.column&&delta.horizontal>2*first.delta.horizontal,
        'Stationary weather systems at '+time+' s');
      assert.ok(delta.orbit>2*first.delta.orbit,'Stationary orbital weather at '+time+' s');
      assert.ok(delta.nadir>1&&delta.oblique>1,'Frozen cloud volume at '+time+' s');
    }
  }
} finally {await browser.close();}
