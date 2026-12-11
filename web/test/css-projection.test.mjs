import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,OrthographicCamera,PerspectiveCamera,Vector3,WebGPUCoordinateSystem} from 'three';
import {pickSceneObject,projectScenePoint,rayFromClientPoint} from '@this-rs/3d/three';

const near=(actual,expected)=>ok(Math.abs(actual-expected)<1e-10,`${actual} differs from ${expected}`);
const rect={left:35.5,top:21.25,width:400,height:200};

test('perspective point and CSS ray correspond to independent focal and offset arithmetic',()=>{
  const rig=new Group();
  rig.position.set(1,2,9);
  const c=new PerspectiveCamera(90,2,1,16);
  c.position.z=3;rig.add(c); // No explicit matrixWorld refresh by host.
  const point=[3,3,8]; // Camera local [2,1,-4] -> NDC [1/4,1/4].
  const css=projectScenePoint(c,point,rect);
  near(css.clientX,285.5);near(css.clientY,96.25);near(css.ndcDepth,.6);
  const ray=rayFromClientPoint(c,{...css,rect});
  deepEqual(ray.origin,[1,2,12]);
  const expected=[2,1,-4].map(v=>v/Math.sqrt(21));
  ray.direction.forEach((v,i)=>near(v,expected[i]));
  const moved={left:10,top:50,width:240,height:320};
  c.aspect=.75;c.updateProjectionMatrix(); // y remains 1/4; x changes to 2/3.
  const resized=projectScenePoint(c,point,moved);
  near(resized.clientX,210);near(resized.clientY,170);
  deepEqual(rayFromClientPoint(c,{...resized,rect:moved}).origin,ray.origin);
});

test('orthographic projection matches pixel geometry and a real pick even when occluded',()=>{
  const c=new OrthographicCamera(-4,4,2,-2,1,9);
  c.position.z=5;
  const point=[1,-1,0];
  const css=projectScenePoint(c,point,rect);
  near(css.clientX,285.5);near(css.clientY,171.25);near(css.ndcDepth,0);
  const ray=rayFromClientPoint(c,{...css,rect});
  ray.origin.forEach((v,i)=>near(v,[1,-1,5][i]));
  ray.direction.forEach((v,i)=>near(v,[0,0,-1][i]));
  const geometry=new BoxGeometry(), material=new MeshBasicMaterial();
  try{
    const rear=new Mesh(geometry,material), front=new Mesh(geometry,material);
    rear.position.fromArray(point);front.position.set(1,-1,2);
    const objects=new Map([['rear',rear],['front',front]]);
    const hit=pickSceneObject(c,objects,{...css,rect});
    equal(hit.id,'front');
    near(new Vector3(...hit.point).sub(new Vector3(...ray.origin)).cross(new Vector3(...ray.direction)).length(),0);
    deepEqual(projectScenePoint(c,point,rect),css); // Projection is not visibility.
  }finally{geometry.dispose();material.dispose();}
});

test('clipped, behind, invalid, and outside are distinct from an in-frustum point',()=>{
  for(const c of [new PerspectiveCamera(90,1,1,10),new OrthographicCamera(-1,1,1,-1,1,10)]){
    for(const point of [[0,0,1],[0,0,0],[0,0,-.5],[0,0,-11],[20,0,-2],[0,20,-2]])
      equal(projectScenePoint(c,point,rect),null);
    near(projectScenePoint(c,[0,0,-1],rect).ndcDepth,-1);
    near(projectScenePoint(c,[0,0,-10],rect).ndcDepth,1);
    equal(rayFromClientPoint(c,{rect,clientX:rect.left-1,clientY:rect.top}),null);
    const edge=rayFromClientPoint(c,{rect,clientX:rect.left,clientY:rect.top});
    ok(edge);
    throws(()=>projectScenePoint(c,[Infinity,0,0],rect),/finite world point/);
    throws(()=>projectScenePoint(c,[0,0,-2],{...rect,height:0}),/dimensions/);
    throws(()=>rayFromClientPoint(c,{rect,clientX:NaN,clientY:0}),/finite pointer/);
    c.coordinateSystem=WebGPUCoordinateSystem;
    throws(()=>projectScenePoint(c,[0,0,-2],rect),/non-reversed WebGL/);
    throws(()=>rayFromClientPoint(c,{rect,clientX:rect.left,clientY:rect.top}),/non-reversed WebGL/);
  }
  throws(()=>projectScenePoint({},[0,0,0],rect),/perspective or orthographic/);
});
