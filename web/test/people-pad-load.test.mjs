import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Matrix4,Vector3} from 'three';
import {bindPadLoad} from '../presentation/people-pad-load.js';
import {samplePulp} from '../scripts/people-pulp.mjs';

// No opposing vertex is in contact range, even when the centre of
// the triangle touches the pad.
function patch(other='LeftHand'){
  const surface=new BufferGeometry(),geometry=new BufferGeometry();
  surface.setIndex([0,1,2,3,4,5]);
  surface.setAttribute('skinIndex',new Float32BufferAttribute([0,0,0,1,1,1],1));
  const pad=new Float32BufferAttribute([1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],4);
  const offsets=new Float32BufferAttribute(new Float32Array(12),3);
  geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,.002,0,0,0,.002,0,.001,0,0],3));
  geometry.setAttribute('digitPad',pad);
  geometry.setAttribute('fingerOffset',offsets);
  const frame=new Matrix4(),plane=new Vector3(0,0,.01);
  const mesh={geometry:surface,skeleton:{bones:[{name:'LeftHandIndex3'},{name:other}]},
    getVertexPosition(i,p){
      return p.set([-.02,.02,0][i-3],i===5?.02:-.02,0).add(plane).applyMatrix4(frame);
    }};
  const update=bindPadLoad(mesh,0,{geometry,source:[0,1,2],skip:[0],a:[0,0,0,0],b:[0,0,0,1]});
  return {frame,plane,offsets,pad,read:()=>{update(frame);return [0,1,2,3].map(i=>pad.getY(i));}};
}
test('the moving opposite face controls pad relief in a rigidly moving hand',()=>{
  const {read,plane,offsets,frame,pad}=patch();
  const free=[0,0,0,0];
  deepEqual(read(),free);
  frame.makeRotationX(.98).setPosition(.2,-.12,.8);
  deepEqual(read(),free);
  plane.z=.0014;
  const half=read();
  ok(half.every(x=>x>.1&&x<.9));
  offsets.setXYZ(0,0,-.001*Math.sin(.98),.001*Math.cos(.98));
  const loaded=read();
  ok(loaded[0]>half[0]);
  equal(loaded[1],half[1]);
  ok(Math.abs(loaded[3]-.5*(loaded[0]+loaded[1]))<1e-6);
  equal(pad.getX(3),1);
  equal(pad.getZ(3),1);
  const version=pad.version;
  deepEqual(read(),loaded);
  equal(pad.version,version);
  offsets.setXYZ(0,0,0,0);
  plane.z=.004;
  deepEqual(read(),free);
});
test('local area loss also compresses the relief, without self or contralateral contacts',()=>{
  for(const bone of ['LeftHandIndex1','RightHand','LeftForeArm']){
    const {read,plane,offsets}=patch(bone);
    plane.z=.0001;
    deepEqual(read(),[0,0,0,0]);
    offsets.setX(1,-.00015);
    const mild=read()[0];
    offsets.setX(1,-.00062);
    ok(mild>0&&read()[0]>mild&&read()[0]<1);
    offsets.setX(1,.0004);
    deepEqual(read(),[0,0,0,0]);
  }
});
const browser=process.env.THIS_3D_CHROMIUM;
test('both hands carry finite geometric ridges that flatten under closure',{skip:!browser},async()=>{
  const charts=await samplePulp(browser,{width:100,height:140});
  equal(charts.length,10);
  for(const {values} of charts){
    let rest=0,loaded=0,cross=0;
    for(let i=0;i<values.length;i+=2){
      const x=values[i],y=values[i+1];
      ok(Math.abs(x)<60&&Math.abs(y)<60);
      rest+=x*x;loaded+=y*y;cross+=x*y;
    }
    ok(loaded>0&&loaded<.5*rest);
    ok(cross>.80*Math.sqrt(rest*loaded));
  }
});

test('a whorl does not become a radial target on either rig or under load',{skip:!browser},async()=>{
  // The reported left index (31), a thumb and a ring finger on the
  // opposite layouts. Use the actual displacement field at 500 ppi.
  const charts=await samplePulp(browser,{seeds:[31,817]});
  let tested=0;
  for(const {values,width,height,phase,radius,length,seed,i} of charts){
    const family=(17.73*phase)%1;
    if(family<.1||family>=.39)continue;
    tested++;
    const cx=width/2+(phase<.5?-1:1)*.245*radius*Math.sin(31.3*phase)/.0508;
    const cy=height/2+.06*length*Math.sin(43.2*phase)/.0508;
    for(const channel of [0,1]){
      // A circular pattern has almost no tangential gradient. Compare
      // energies on a complete 0.8–2.4 mm band, away from the core.
      let radial=0,total=0;
      for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
        const dx=x-cx,dy=y-cy,r2=dx*dx+dy*dy;
        if(r2<16*16||r2>47*47)continue;
        const j=(y*width+x)*2+channel;
        const gx=values[j+2]-values[j-2],gy=values[j+2*width]-values[j-2*width];
        radial+=(gx*dx+gy*dy)**2/r2;
        total+=gx*gx+gy*gy;
      }
      ok(total>0&&radial/total<.86,seed+'/'+i+' radial fraction '+radial/total);
    }
  }
  ok(tested>=5);
});
