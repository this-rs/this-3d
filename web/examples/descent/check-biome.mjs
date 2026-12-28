// Compare the actual fragment coverage with a numerical box filter.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {biomeGLSL,flatSnow,snowChart} from './biome.js';
import {worldFrame} from './world.js';
import {groundFragment} from './shaders.js';
import {screeGLSL,regionalGLSL} from './stone.js';
import {bedding} from './soil.js';
import {climateBands,coverField,growingSeason,niche} from './ecology.js';
import {radius} from './site.js';

assert.ok(groundFragment.includes(biomeGLSL));
assert.ok(groundFragment.includes('p=orbitalChart(geographic)'));
assert.ok(groundFragment.includes(screeGLSL));
assert.ok(groundFragment.includes(regionalGLSL));
const spans=[0,1,2,20,100,268,450,1250];
const fringe=worldFrame(25,40);
const fragment=`#version 300 es
precision highp float;
precision highp int;
#define texture2D texture
const float R=6371000.;
uniform sampler2D field;
#define rockFace field
uniform bool testScree,testBasin,testChart;
uniform vec3 testForest;
${screeGLSL}
uniform mat3 planetBasis;
${biomeGLSL}
${regionalGLSL}
out vec4 colour;
void main(){
  if(testChart){
    // Probe the actual shader on an equal-area grid. Central differences
    // stay on one side of the fold, including near the old 48 S, 140 W
    // singularity. For a 2x2 Jacobian J, ||J||²_F/|det J| = k + 1/k.
    float a=gl_FragCoord.x*6.28318530718/256.;
    float y=gl_FragCoord.y/96.-1.;
    vec2 meridian=vec2(cos(a),sin(a));
    vec2 radial=meridian*sqrt(1.-y*y);
    vec3 n=vec3(radial.x,y,radial.y);
    vec3 u=vec3(-meridian.y,0.,meridian.x),v=cross(n,u);
    vec2 x=orbitalChart(normalize(n+.002*u))-orbitalChart(normalize(n-.002*u));
    vec2 z=orbitalChart(normalize(n+.002*v))-orbitalChart(normalize(n-.002*v));
    float area=abs(determinant(mat2(x,z)));
    float k=(dot(x,x)+dot(z,z))/max(1.,area);
    // Compare the opposite edges in metres, not modulo the texture.
    vec3 edge=vec3(meridian.x,0.,meridian.y),dy=vec3(0.,.00001,0.);
    float seam=distance(orbitalChart(edge-dy),orbitalChart(edge+dy));
    float scale=.004*2.*R/(1.+abs(y));
    colour=vec4((k-2.)*20.,area/(scale*scale)*.5,seam/32.,1.);
    return;
  }
  if(testBasin){
    vec2 p=4.*(gl_FragCoord.xy-vec2(128.,96.));
    vec3 geographic=planetBasis*normalize(vec3(p.x,R,p.y));
    colour=vec4(regionalField(p,geographic,vec2(.5))+.5,0.,1.);
    return;
  }
  if(dot(testForest,testForest)>.5){
    if(gl_FragCoord.x>3.){
      colour=vec4(grazingCuts(testForest,4.),grazingCuts(testForest,38.));
      return;
    }
    colour=vec4(climateBands(testForest),growingSeason(testForest.z,350.));
    if(gl_FragCoord.x>1.){
      vec3 south=vec3(0.,0.,1.)-testForest*testForest.z;
      vec3 face=normalize(testForest+(gl_FragCoord.x>2.?-.56:.56)*south);
      Habitat stand=forestHabitat(testForest,face,350.,.58);
      colour=vec4(stand.damp,stand.vigor,stand.leaf,stand.pine);
    }
    return;
  }
  if(testScree){
    vec2 uv=gl_FragCoord.xy/64.-vec2(2.,1.5);
    colour=vec4(scree(uv).b,texture(field,uv).b,0.,1.);
    return;
  }
  float h=350.+5.*floor(gl_FragCoord.x);
  vec3 geographic=vec3(0.,1.,0.),up=transpose(planetBasis)*geographic;
  if(gl_FragCoord.y>8.){
    // Two 30-degree slopes with equal insolation and opposite wind aspect.
    vec3 flow=normalize(cross(vec3(.32,.33,-1.),geographic));
    vec3 slope=geographic*sqrt(.75);
    float lee=snowCover(geographic,slope+.5*flow,geographic,h,0.,slope.y,0.,.5);
    float wind=snowCover(geographic,slope-.5*flow,geographic,h,0.,slope.y,0.,.5);
    // Sample both paths through the polar transition from the submerged
    // bank to dry land, including the 0.81 m edge of FOOT tiles.
    vec3 edge=vec3(${fringe.basis.slice(3,6).join(',')});
    float level=(floor(gl_FragCoord.x)-64.)/64.;
    colour=vec4(lee,wind,polarSnow(edge,level),snowCover(edge,edge,edge,level,0.,1.,0.,.5));
    return;
  }
  float span=float[8](${spans.map(n=>n+'.').join(',')})[int(gl_FragCoord.y)];
  vec4 neutral=vec4(.5);
  vec3 face=planetNormal(up,vec3(0.,1.,0.));
  vec4 land=orbitalBiome(geographic,up,face,h,geographic,neutral,neutral,neutral,neutral);
  float cliff=snowCover(geographic,vec3(1.,0.,0.),geographic,h,span,0.,0.,.5);
  colour=vec4(snowBand(h,span),land.r,cliff,land.a);
}`;

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const rock=Buffer.from(bedding(42).image.data).toString('base64');
  const directions=[[4,122],[39,-84],[-63,-174],[-48,-140],[0,179.9],[89,10],[0,45],[0,0]]
    .map(([lat,lon])=>Array.from(worldFrame(lat,lon).basis).slice(3,6));
  const basins=[[30,20],[0,180],[90,0],[35.264,45]].map(([lat,lon])=>{
    const frame=worldFrame(lat,lon);
    return {basis:frame.basis,offset:[...snowChart(frame).basinOrigin.value]};
  });
  const [straight,rotated,samples,stands,gradients,chart]=await page.evaluate(({source,rock,climate,directions,basins})=>{
    const gl=new OffscreenCanvas(256,192).getContext('webgl2');
    const program=gl.createProgram();
    function attach(type,code){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,code);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0.,1.);}`);
    attach(gl.FRAGMENT_SHADER,source);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4).fill(128));
    gl.uniform1i(gl.getUniformLocation(program,'testChart'),1);
    gl.drawArrays(gl.TRIANGLES,0,3);
    const probe=new Uint8Array(256*192*4);
    gl.readPixels(0,0,256,192,gl.RGBA,gl.UNSIGNED_BYTE,probe);
    if(gl.getError()!==gl.NO_ERROR)throw Error('Missing orbital chart');
    const chart={stretch:0,areaError:0,seam:0};
    for(let i=0;i<probe.length;i+=4){
      const k=2+probe[i]/(255*20);
      chart.stretch=Math.max(chart.stretch,.5*(k+Math.sqrt(k*k-4)));
      chart.areaError=Math.max(chart.areaError,Math.abs(2*probe[i+1]/255-1));
      chart.seam=Math.max(chart.seam,32*probe[i+2]/255);
    }
    gl.uniform1i(gl.getUniformLocation(program,'testChart'),0);
    const covers=[[1,0,0,0,1,0,0,0,1],[0,1,0,-1,0,0,0,0,1]].map(basis=>{
      gl.uniformMatrix3fv(gl.getUniformLocation(program,'planetBasis'),false,basis);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const pixels=new Uint8Array(256*9*4);
      gl.readPixels(0,0,256,9,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed');
      return [...pixels];
    });
    const scan=Uint8Array.from(atob(rock),c=>c.charCodeAt(0));
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,scan);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(gl.getUniformLocation(program,'testScree'),1);
    gl.drawArrays(gl.TRIANGLES,0,3);
    const pixels=new Uint8Array(256*192*4);
    gl.readPixels(0,0,256,192,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR)throw Error('Missing scree');
    const data=Uint8Array.from(atob(climate),c=>c.charCodeAt(0));
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(gl.getUniformLocation(program,'testBasin'),1);
    const gradients=basins.map(({basis,offset})=>{
      gl.uniformMatrix3fv(gl.getUniformLocation(program,'planetBasis'),false,basis);
      gl.uniform3fv(gl.getUniformLocation(program,'basinOrigin'),offset);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const data=new Uint8Array(256*192*4);
      gl.readPixels(0,0,256,192,gl.RGBA,gl.UNSIGNED_BYTE,data);
      if(gl.getError()!==gl.NO_ERROR)throw Error('Missing regional field');
      // Eigenvalues of the structure tensor capture streaks even when
      // the brush direction is diagonal. Retain the actual field contrast.
      let xx=0,xz=0,zz=0;
      for(let j=1;j<191;j++)for(let i=1;i<255;i++)for(let c=0;c<2;c++){
        const k=4*(256*j+i)+c;
        const x=data[k+4]-data[k-4],z=data[k+1024]-data[k-1024];
        xx+=x*x;xz+=x*z;zz+=z*z;
      }
      const trace=xx+zz,gap=Math.hypot(xx-zz,2*xz);
      return {energy:trace/(254*190*2),stretch:Math.sqrt((trace+gap)/(trace-gap))};
    });
    gl.uniform1i(gl.getUniformLocation(program,'testBasin'),0);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.viewport(0,0,4,1);
    const stands=directions.map(direction=>{
      gl.uniform3fv(gl.getUniformLocation(program,'testForest'),direction);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const sample=new Uint8Array(16);
      gl.readPixels(0,0,4,1,gl.RGBA,gl.UNSIGNED_BYTE,sample);
      if(gl.getError()!==gl.NO_ERROR)throw Error('Missing climate field');
      return [...sample].map(x=>x/255);
    });
    return [...covers,[...pixels],stands,gradients,chart];
  },{source:fragment,rock,directions,basins,climate:Buffer.from(coverField()).toString('base64')});
  console.log('Orbital chart across both hemispheres',chart);
  assert.ok(chart.stretch<1.12,'Streaks in the orbital biome chart');
  assert.ok(chart.areaError<.11,'Collapsed or enlarged biome footprint');
  assert.ok(chart.seam>1&&chart.seam<12,'Mirrored hemispheres or discontinuous seam');
  console.log('Regional surface gradients',gradients);
  for(const {energy,stretch} of gradients){
    assert.ok(energy>100,'Missing regional detail');
    assert.ok(stretch<2,'Stretched regional field');
  }
  for(const [i,p] of directions.entries()){
    const {rain,basin,patch}=climateBands(...p);
    const expected=[rain,basin,patch,growingSeason(p[2],350)];
    // Float32 chart coordinates and the bilinear filter's sub-texel
    // rounding also enter the second lookup through the displacement.
    for(const [j,tolerance] of [.01,.05,.05,.003].entries()){
      assert.ok(Math.abs(stands[i][j]-expected[j])<tolerance,
        'GPU climate differs at '+p+' channel '+j+' '+stands[i][j]+' vs '+expected[j]);
    }
    // Compare opposing aspects. The difference cancels bilinear
    // rounding in the shared rain and drainage samples.
    const [X,Y,Z]=p,r=2*radius/(1+Math.abs(Y)),u=X*r,v=Z*r;
    const down=Math.atan2(1-Z*v/(2*radius),-Z*u/(2*radius));
    const slope=.56*Math.hypot(X,Y);
    const moisture=angle=>niche({X,Y,Z,u,v},{y:350,wet:.58,trees:1,grass:1},{down:angle,slope}).damp;
    const delta=moisture(down)-moisture(down+Math.PI);
    assert.ok(Math.abs(stands[i][4]-stands[i][8]-delta)<.005,'Reversed or displaced slope at '+p);
  }
  // Preserve all tree-scale samples. The precipitation cut is grazing
  // on the peninsula, the drainage cut is grazing at 45 E, and neither
  // is grazing over the original lake.
  for(const sample of stands)assert.deepEqual(sample.slice(12,14),[0,0]);
  assert.equal(stands[3][14],1,'Peninsula rain bands');
  assert.deepEqual(stands[6].slice(14),[0,1],'Equatorial drainage bands');
  assert.deepEqual(stands[7].slice(14),[0,0],'Original lake');
  // Measure correlation one full scan away in either direction. The
  // unmodified channel is a control for both the UV period and contrast.
  function period(channel,dx,dy){
    let a=0,b=0,aa=0,bb=0,ab=0,n=0;
    for(let y=0;y<192-dy;y++)for(let x=0;x<256-dx;x++){
      const i=4*(x+y*256)+channel;
      const u=samples[i],v=samples[i+4*(dx+dy*256)];
      a+=u;b+=v;aa+=u*u;bb+=v*v;ab+=u*v;n++;
    }
    return {r:(ab*n-a*b)/Math.sqrt((aa*n-a*a)*(bb*n-b*b)),sigma:Math.sqrt(aa*n-a*a)/n};
  }
  for(const [x,y] of [[64,0],[0,64],[64,64]]){
    const raw=period(1,x,y),field=period(0,x,y);
    console.log({x,y,raw,field});
    assert.ok(raw.r>.99&&raw.sigma>5,'Missing reference or wrong tile period');
    assert.ok(Math.abs(field.r)<.15,'Repeated outcrop');
    assert.ok(field.sigma>.85*raw.sigma,'Flattened mineral contrast');
  }
  assert.deepEqual(straight,rotated,'recentring must preserve geographic exposure');
  for(const [row,span] of spans.entries())for(let x=0;x<256;x++){
    const h=350+5*x,i=4*(256*row+x);
    let mean=0;
    for(let k=0;k<1024;k++){
      const t=Math.max(0,Math.min(1,(h+span*((k+.5)/1024-.5)-840)/268));
      mean+=t*t*(3-2*t)/1024;
    }
    assert.ok(Math.abs(straight[i]/255-mean)<1/255,`altitude ${h} span ${span}`);
    assert.equal(straight[i+2],0,'no deposits on vertical cliffs');
    if(h>1150)assert.equal(straight[i+1],Math.round(.85*255),'alpine snow in orbit');
    if(h>1150)assert.equal(straight[i+3],255,'snow hides mineral markings');
    if(h<550)assert.equal(straight[i+3],0,'mineral markings remain in the lowlands');
    if(h<550)assert.ok(straight[i+1]<110,'snow-free lowlands in orbit');
  }
  for(let x=0;x<256;x++){
    const h=350+5*x,i=4*(256*8+x);
    assert.ok(straight[i]>=straight[i+1],'lee slope cannot lose more snow than windward slope');
    if(h===950)assert.ok(straight[i]-straight[i+1]>80,'wind transport near the snowline');
    const cover=flatSnow(fringe,(x-64)/64);
    assert.ok(Math.abs(straight[i+2]/255-cover)<1/255,'polar soil and ground contacts agree');
    assert.ok(Math.abs(straight[i+3]/255-cover)<1/255,'polar rock and ground contacts agree');
  }
  console.log('Biome coverage checked at 256 elevations, 8 pixel spans, 2 wind aspects and 2 geographic frames');
} finally {await browser.close();}
