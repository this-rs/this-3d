import {test} from 'node:test';
import {deepEqual,ok,throws} from 'node:assert/strict';
import {Matrix3,Vector3} from 'three';
import {radius} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';
import {atmosphere,cloudDetail,weatherField,cloudFloor,cloudCeiling} from '../examples/descent/weather.js';
import {createCloudColumns,createCloudField} from '../examples/descent/software-clouds.js';

const {column}=createCloudColumns({weather:weatherField(),cloudDensity:cloudDetail()});
const sites=[[0,0],[30,20],[-49,-20.5],[39,-84],[45,180],[-90,0]];

test('rain integrates the renderer’s vertical condensate independently of altitude and history',()=>{
  const {trace,setTime}=createCloudField(),out=new Float64Array(4);
  const start=column(0,radius,0,0);
  let clear=false;
  for(const time of [0,120,900]){
    setTime(time);
    for(const [lat,lon] of sites){
      const up=worldFrame(lat,lon).basis.slice(3,6);
      const {condensate,base}=column(...up.map(x=>radius*x),time);
      const h=25000;
      trace(...up.map(x=>(radius+h)*x),...up.map(x=>-x),h,0,out);
      // The renderer terminates once transmittance drops below .008.
      ok(Math.abs(Math.max(.008,out[3])-Math.max(.008,Math.exp(-.00155*condensate)))<1e-8);
      if(condensate===0){
        ok(base===null);
        clear=true;
      }else ok(base>=cloudFloor&&base<cloudCeiling&&condensate<=cloudCeiling-cloudFloor);
    }
  }
  ok(clear&&start.condensate>0);
  deepEqual(column(0,radius+1400,0,0),start);
  throws(()=>column(0,0,0,0),RangeError);
  throws(()=>column(1,0,0,NaN),RangeError);
});

test('a passing lower wisp does not drop the rain source by a whole interval',()=>{
  let low=Infinity,high=-Infinity,previous=null;
  for(let i=0;i<1800;i++){
    const now=column(0,radius,0,i/4);
    if(now.condensate>1000){
      high=Math.max(high,now.base);
      low=Math.min(low,now.base);
      if(previous?.condensate>1000)ok(Math.abs(now.base-previous.base)<50);
    }
    previous=now;
  }
  ok(high-low>400,'Expected motion across a vertical interval');
});

test('column wind follows the inverse of the GPU atmospheric transport',()=>{
  const air=atmosphere(),basis=new Matrix3();
  function drift(t){
    air.update(t,basis);
    return air.uniforms.transport.value.clone();
  }
  for(const time of [0,900,45000])for(const [lat,lon] of sites){
    const up=new Vector3(...worldFrame(lat,lon).basis.slice(3,6));
    const {wind}=column(...up.toArray(),time);
    const parcel=up.clone().multiplyScalar(radius).applyMatrix3(drift(time));
    const follow=t=>parcel.clone().applyMatrix3(drift(t).transpose());
    const velocity=follow(time+.01).sub(follow(time-.01)).multiplyScalar(50);
    ok(velocity.distanceTo(new Vector3(...wind))<1e-6);
    ok(Math.abs(up.dot(new Vector3(...wind)))<1e-9);
  }
});

test('changing the footprint of an oblique ray preserves the moving cloud banks',()=>{
  const {trace,setTime}=createCloudField(),out=new Float64Array(4);
  const tilt=2.4,slope=Math.hypot(1,tilt),n=48;
  for(const time of [0,120,900]){
    setTime(time);
    let error=0,shift=0;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      // Same 300 km patch and same rays. Set the physical pixel width
      // on the tangent plane at 7.4 km, halfway through the cloud layer.
      const u=(i+.5-n/2)*6250,v=(j+.5-n/2)*6250;
      function transmission(h,width){
        trace(u-tilt*h,radius+h,v,tilt/slope,-1/slope,0,h*slope,width/((h-7400)*slope),out);
        return out[3];
      }
      const reference=transmission(25000,20);
      error+=Math.abs(reference-transmission(25000,900));
      shift+=Math.abs(reference-transmission(85000,20));
    }
    ok(error/n**2<.09,'Changing magnification displaced the banks at '+time+' s');
    ok(shift/n**2<.002,'Translation along a ray moved its cloud column at '+time+' s');
  }
});

test('local cloud eddies follow fractional wind motion across a change of chart',()=>{
  const air=atmosphere(),basis=new Matrix3();
  const {transport,tuftOrigin}=air.uniforms;
  for(const time of [0,96320,96320+1/60])for(const [lat,lon] of sites){
    basis.fromArray(worldFrame(lat,lon).basis);
    air.update(time,basis);
    const local=new Vector3(237,9146,-725);
    const full=local.clone().add(new Vector3(0,radius,0)).applyMatrix3(transport.value);
    const split=local.applyMatrix3(transport.value).add(tuftOrigin.value);
    for(const delta of full.sub(split).toArray()){
      const turns=delta/183;
      ok(Math.abs(turns-Math.round(turns))<1e-10);
    }
    ok(tuftOrigin.value.length()<183*Math.sqrt(3));
  }
});
