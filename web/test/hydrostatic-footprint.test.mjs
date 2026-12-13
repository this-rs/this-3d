import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {axisCoverage,rectangleCoverage} from '../src/hydrostatic-footprint.js';

test('authored interval covers fractional edges and exactly full cells, but excludes touching cells',()=>{
  deepEqual(axisCoverage(.125,.875,8,.25),[
    {index:0,fraction:.5},{index:1,fraction:1},{index:2,fraction:1},{index:3,fraction:.5},
  ]);
  deepEqual(axisCoverage(.25,.5,8,.25),[{index:1,fraction:1}]);
});

test('sparse rectangles keep the exact pre-refactor dense raster and physical area',()=>{
  const nx=128,nz=128,dx=.23,dz=.19;
  const dense=([x0,z0,x1,z1])=>{
    const ref=[];
    for(let i=0;i<nx*nz;i++){
      const x=i%nx,z=Math.floor(i/nx);
      const wx=Math.min(x+1,x1/dx)-Math.max(x,x0/dx);
      const wz=Math.min(z+1,z1/dz)-Math.max(z,z0/dz);
      if(wx>0&&wz>0) ref.push({index:i,fraction:wx*wz});
    }
    return ref;
  };
  const rects=[[0,0,nx*dx,nz*dz],[.501,.375,.541,.425],[3*dx,4*dz,6*dx,8*dz],
    ...Array.from({length:64},(_,i)=>[.173+i*.151,.233+i*.129,.808+i*.171,.416+i*.142])];
  for(const rect of rects){
    const raster=rectangleCoverage(rect,nx,nz,dx,dz);
    deepEqual(raster,dense(rect));
    const [x0,z0,x1,z1]=rect;
    const area=raster.reduce((a,{fraction})=>a+fraction*dx*dz,0);
    const expected=(x1-x0)*(z1-z0);
    ok(Math.abs(area-expected)<=2e-12*Math.max(1,expected),`area ${area}, analytic ${expected}`);
  }
  equal(rectangleCoverage(rects[1],nx,nz,dx,dz).length,2);
});
