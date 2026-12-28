import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {globalHeight,worldFrame} from '../examples/descent/world.js';
import {elevation,radius} from '../examples/descent/site.js';

test('walking, lighting and orbital heights are anchored in the same geographic frame',()=>{
  const joint=Math.acos(.16)*180/Math.PI;
  for(const [lat,lon] of [[0,joint],[0,joint-180],[0,-180],[0,180],
    [90,-138],[-90,72],[30,20],[10,20],[22,-125]]){
    const frame=worldFrame(lat,lon);
    for(const [x,z] of [[0,0],[.03125,-.0625],[-2100,1840],[424287,109919]]){
      const location=frame.location(x,radius-(x*x+z*z)/(4*radius),z);
      const dir=worldFrame(location.lat,location.lon).basis.slice(3,6);
      const fine=globalHeight(...dir),light=globalHeight(...dir,true);
      ok(Math.abs(frame.height(x,z)-fine)<1e-5);
      ok(Math.abs(frame.relief(x,z)-light)<1e-5);
      ok(Math.abs(fine-light)<.5);
      ok(Number.isFinite(globalHeight(...dir,'orbit')));
    }
  }
  for(const mode of [false,true,'orbit']){
    for(const [lat,lon,mate] of [[90,15,-97],[-90,88,0],[23,180,-180]]){
      const at=b=>globalHeight(...worldFrame(lat,b).basis.slice(3,6),mode);
      ok(Math.abs(at(lon)-at(mate))<1e-5);
    }
  }
});

test('the original inlet stays intact and remote landings retain their biomes',()=>{
  const home=worldFrame();
  for(const x of [-4575,-2100,-12,0,1192,4180])for(const z of [-4010,-42,0,3175]){
    ok(Math.abs(home.height(x,z)-elevation(x,z))<1e-7);
  }
  for(const mode of [false,true,'orbit']){
    const at=(lat,lon)=>globalHeight(...worldFrame(lat,lon).basis.slice(3,6),mode);
    ok(at(30,20)>2200);
    ok(at(10,20)>4&&at(10,20)<260);
    ok(at(0,180)<-500&&at(43,5)<-1);
  }
});

test('alpine valleys cut through the high plateau at ridge and walking distances',()=>{
  const {height}=worldFrame(30,20);
  function range(radius,spacing){
    let low=Infinity,high=-Infinity;
    for(let x=-radius;x<=radius;x+=spacing)for(let z=-radius;z<=radius;z+=spacing){
      const h=height(x,z);
      low=Math.min(low,h);
      high=Math.max(high,h);
    }
    return high-low;
  }
  ok(range(8000,500)>1800);
  ok(range(800,100)>350);
  ok(range(40,5)>12);
});

test('several winding coastal channels reach the water plane between upland divides',()=>{
  const {height}=worldFrame(10,20);
  let split=0,banks=0;
  let west=Infinity,east=-Infinity;
  for(let z=-1800;z<=1800;z+=120){
    let wet=false,channels=0;
    for(let x=-2700;x<=2700;x+=65){
      const h=height(x,z);
      if(!wet&&h<0){
        channels++;
        if(channels===1){west=Math.min(west,x);east=Math.max(east,x);}
      }
      if(h>=0&&h<8)banks++;
      wet=h<0;
    }
    if(channels>1)split++;
  }
  ok(split>10&&east-west>300&&banks>50);
});

test('upland tributaries keep relief without excavating whole cells to sea level',()=>{
  const {height}=worldFrame(-48,-140);
  let samples=0,cuts=0,sum=0;
  // Same wooded divides as the 14 km aerial pass. Measure a 200 m
  // grade in both directions. Flat terrain would also erase the cuts.
  for(let z=-6000;z<=6000;z+=200)for(let x=-6000;x<=6000;x+=200){
    const h=height(x,z);
    const rise=Math.hypot(height(x+200,z)-h,height(x,z+200)-h);
    if(rise>95)cuts++;
    sum+=rise;
    samples++;
  }
  ok(cuts/samples<.01);
  ok(sum/samples>13);
});

test('the distant normal chart retains the near grid and is invertible to the outermost peak',async()=>{
  const {reliefDistance,normalSize,normalPitch}=await import('../examples/descent/geography.js');
  const span=normalSize*normalPitch;
  for(let i=-512;i<=512;i++){
    const u=i*normalPitch,v=reliefDistance(u);
    if(Math.abs(i)<=256)ok(u===v);
    const p=Math.abs(v)/span,a=Math.max(0,p-.25);
    const inverse=Math.sign(v)*span*(Math.min(p,.25)+2*a/(1+Math.sqrt(1+64*a)));
    ok(Math.abs(u-inverse)<1e-8);
    const derivative=(reliefDistance(u+.001)-reliefDistance(u-.001))/.002;
    ok(Math.abs(derivative-Math.sqrt(1+64*a))<1e-5);
  }
  ok(reliefDistance(span/2)>13000);
});
