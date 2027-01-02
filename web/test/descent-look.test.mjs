import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera,Vector3,Matrix4} from 'three';
import {lookTransform,lookWindow} from '../examples/descent/relay-look.js';

const base={w:1180,h:757,progress:1,third:false,swim:false,look:true,steps:[]};
test('extra rays fit the relay and are restricted to a stationary first-person camera',()=>{
  const move=[0,1,false,.05,0,0];
  for(const override of [{look:false},{third:true},{swim:true},{progress:.99},{steps:[move]},
    {steps:[[0,0,false,.01,0,-1]]},{w:1920,h:1080}]){
    assert.equal(lookWindow({...base,...override}),undefined);
  }
  for(const [w,h] of [[1180,757],[720,405],[1480,1009],[690,1280],[511,511]]){
    const {x,y,focal}=lookWindow({...base,w,h});
    assert.ok(x>0&&y>0&&x%2===0&&y%2===0);
    assert.ok(w+2*x<=(w>=h?1920:1080)&&h+2*y<=(h>w?1920:1080));
    assert.ok(Math.abs(focal-Math.min(h,w/.85)/(2*Math.tan(27*Math.PI/180)))<1e-8);
  }
});

test('projected look rays agree with a new WebGL view, including portrait and fractional device ratios',()=>{
  for(const [w,h] of [[1180,757],[620,900],[511,511]]){
    const {x,y,focal}=lookWindow({...base,w,h});
    const width=Math.round(w/1.3),height=Math.round(h/1.3);
    const frame={w,h,x,y,focal,yaw:.41,pitch:-.85};
    const camera=(yaw,pitch)=>{
      const c=new PerspectiveCamera(Math.atan(h/(2*focal))*360/Math.PI,w/h,.12,500);
      c.rotation.set(pitch,yaw,0,'YXZ');
      c.updateMatrixWorld();
      return c;
    };
    const previous=camera(frame.yaw,frame.pitch);
    assert.equal(lookTransform(frame,frame.yaw,frame.pitch,width,height),undefined);
    for(const dir of [-1,1]){
      const yaw=frame.yaw+.013*dir,pitch=frame.pitch-.01*dir;
      const next=camera(yaw,pitch);
      const transform=new Matrix4().fromArray(lookTransform(frame,yaw,pitch,width,height).matrix);
      for(const u of [-1,0,1])for(const v of [-1,0,1]){
        const ref=new Vector3(u,v,0).unproject(previous).project(next);
        const dst=new Vector3(u*width/2,-v*height/2,0).applyMatrix4(transform);
        assert.ok(Math.hypot(dst.x-ref.x*width/2,dst.y+ref.y*height/2)<1e-7);
      }
    }
  }
});

test('a fast turn always keeps all four viewport corners inside the original shaded region',()=>{
  for(const [w,h] of [[1180,757],[400,817],[730,730],[1890,1030]]){
    const {x,y,focal}=lookWindow({...base,w,h});
    for(const pitch of [-1.57,-.1,.3,1.4])for(const yaw of [-3,-.4,.15,2.4]){
      const frame={w,h,x,y,focal,yaw:0,pitch};
      const inverse=new Matrix4().fromArray(lookTransform(frame,yaw,-pitch,w,h).matrix).invert();
      for(const i of [-w/2,w/2])for(const j of [-h/2,h/2]){
        const p=new Vector3(i,j,0).applyMatrix4(inverse);
        assert.ok(Math.abs(p.x)<w/2+x-1&&Math.abs(p.y)<h/2+y-1);
      }
    }
  }
});
