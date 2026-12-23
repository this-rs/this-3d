import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {filmReference, simulatedFilm, CEILING, BED, LIQUID} from '../examples/film-optics/film.mjs';
import {scenesText, scenesUrl, tracerUrl} from '../examples/film-optics/generate.mjs';
import {filmMaterial, filmSceneNode, filmTransmission, filmVolumeMesh, fresnelReflectance, refractedCosine} from '../presentation/film-scene.js';
import {validateSceneV2} from '../src/scene-schema.js';
import {createThinFilm2D} from '../src/thin-film.js';
import {TRAY, trayRecipe} from '../support/tray-recipe.mjs';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);

// Independent checks of a triangle mesh: every edge is walked once each way, and the volume it encloses.
function closed(mesh){
  const edges=new Map();
  for(let k=0;k<mesh.indices.length;k+=3)for(let e=0;e<3;e++){
    const a=mesh.indices[k+e], b=mesh.indices[k+(e+1)%3];
    edges.set(a+'>'+b,(edges.get(a+'>'+b)??0)+1);
  }
  for(const [edge,count] of edges){
    const [a,b]=edge.split('>');
    if(count!==1||edges.get(b+'>'+a)!==1)return false;
  }
  return true;
}
function enclosed(mesh){
  const p=i=>[mesh.positions[3*i],mesh.positions[3*i+1],mesh.positions[3*i+2]];
  let six=0;
  for(let k=0;k<mesh.indices.length;k+=3){
    const [a,b,c]=[p(mesh.indices[k]),p(mesh.indices[k+1]),p(mesh.indices[k+2])];
    six+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  }
  return six/6;
}
// Under the two triangles `surface()` draws on a quad of cell centres.
function prisms(field,wet=1e-6){
  const {nx,ny,dx,dy,thickness}=field;
  let volume=0, quads=0;
  for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
    const [a,b,c,d]=[thickness[j*nx+i],thickness[j*nx+i+1],thickness[(j+1)*nx+i],thickness[(j+1)*nx+i+1]];
    if(Math.min(a,b,c,d)<wet)continue;
    quads++;volume+=dx*dy/6*((a+c+b)+(b+c+d));
  }
  return {volume,quads};
}

test('the volume handed to the renderers is the simulated field of the same tick: closed, facing out, cut where the film ends',()=>{
  // The tray of the recipe while the front is half way down: wet upstream, dry downstream, a coupon drinking.
  const recipe=trayRecipe(), seen=[];
  for(let window=0;window<2000;window++){
    recipe.port.advance(window);
    if((window+1)%250)continue;
    const state=recipe.port.side('film'), field={nx:recipe.nx,ny:recipe.ny,dx:TRAY.length/recipe.nx,dy:TRAY.width/recipe.ny,thickness:state.thickness,tick:state.tick};
    const mesh=filmVolumeMesh(field), expected=prisms(field);
    assert.equal(mesh.tick,state.tick);
    assert.equal(mesh.quads,expected.quads);
    assert.ok(closed(mesh),'closed at tick '+state.tick);
    near(enclosed(mesh),expected.volume,1e-12*expected.volume,'enclosed volume at tick '+state.tick);
    assert.ok(enclosed(mesh)>0,'faces look out');
    // Every vertex is a cell centre, at the cell's thickness on top and on the plane underneath.
    for(let v=0;v<mesh.positions.length/3;v+=2){
      const [x,y,z]=mesh.positions.slice(3*v,3*v+3), cell=Math.round(z/field.dy-.5)*field.nx+Math.round(x/field.dx-.5);
      assert.equal(x,(cell%field.nx+.5)*field.dx);assert.equal(z,(Math.floor(cell/field.nx)+.5)*field.dy);
      assert.equal(y,state.thickness[cell]);
      assert.deepEqual(mesh.positions.slice(3*v+3,3*v+6),[x,0,z]);
    }
    seen.push(mesh.quads);
  }
  // The film advances: more wet quads, then all of them.
  assert.ok(seen[0]>20&&seen[0]<seen[1]&&seen[1]<seen[2],'wet quads '+seen);
  assert.equal(seen.at(-1),23*11);
  // A hole: one dry cell in a wet film takes its four quads away and leaves a wall around them.
  const holed={nx:6,ny:5,dx:.1,dy:.1,thickness:Array.from({length:30},(_,c)=>c===14?0:1e-3+1e-4*(c%7))};
  const mesh=filmVolumeMesh(holed);
  assert.equal(mesh.quads,5*4-4);
  assert.ok(closed(mesh));
  near(enclosed(mesh),prisms(holed).volume,1e-18);
  // Dry, or thinner than what counts as wet: no geometry at all.
  assert.equal(filmVolumeMesh({nx:4,ny:4,dx:.1,dy:.1,thickness:Array(16).fill(0)}),null);
  assert.equal(filmVolumeMesh({nx:4,ny:4,dx:.1,dy:.1,thickness:Array(16).fill(5e-7)}),null);
  assert.equal(filmVolumeMesh({nx:4,ny:4,dx:.1,dy:.1,thickness:Array(16).fill(5e-7)},{wet:1e-7}).quads,9);
  assert.equal(filmSceneNode({nx:4,ny:4,dx:.1,dy:.1,thickness:Array(16).fill(0)}),null);
  // A film object is read through its own accessors, and the node is one a scene accepts, tilted like the plane.
  const film=createThinFilm2D({nx:8,ny:4,length:.8,width:.4,slope:.3,viscosity:1e-4,thickness:1e-3});
  film.advance(.5);
  const built=filmSceneNode(film,{slope:.3,position:[1,2,3],material:'liquid'});
  assert.equal(built.tick,1);
  assert.deepEqual([built.node.id,built.node.position,built.node.rotation,built.node.material],['film',[1,2,3],[0,0,-.3*180/Math.PI],'liquid']);
  const {positions,normals,indices}=filmVolumeMesh(film,{normals:true});
  assert.deepEqual(built.node.mesh,{positions,normals,indices});
  validateSceneV2({version:'2',materials:[filmMaterial({id:'liquid',attenuationColor:[.2,.5,.9],attenuationDistance:2e-3})],nodes:[built.node]});
  for(const bad of [{nx:1,ny:4,dx:.1,dy:.1,thickness:[0,0,0,0]},{nx:2,ny:2,dx:.1,dy:.1,thickness:[0,0,0]},{nx:2,ny:2,dx:.1,dy:.1,thickness:[0,0,0,NaN]},{nx:2,ny:2,dx:0,dy:.1,thickness:[0,0,0,0]},null])
    assert.throws(()=>filmVolumeMesh(bad),RangeError);
  assert.throws(()=>filmVolumeMesh(film,{wet:0}),RangeError);
  assert.throws(()=>filmVolumeMesh(film,{normals:1}),RangeError);
  assert.throws(()=>filmSceneNode(film,{slope:2}),RangeError);
  assert.throws(()=>filmSceneNode(film,{colour:'blue'}),RangeError);
  assert.throws(()=>filmMaterial({ior:.9}),RangeError);
  assert.throws(()=>filmMaterial({attenuationColor:[0,1,1]}),RangeError);
});

test('diagonally wet quads share coordinates but not the vertical edge indices',()=>{
  const masks=[
    [1,1,0, 1,1,1, 0,1,1], // NW and SE
    [0,1,1, 1,1,1, 1,1,0], // NE and SW
  ];
  for(const mask of masks){
    const field={nx:3,ny:3,dx:2,dy:3,thickness:mask.map((h,c)=>h*(c+1)/1000),tick:7};
    const mesh=filmVolumeMesh(field);
    assert.equal(mesh.tick,7);
    assert.equal(mesh.quads,2);
    assert.ok(closed(mesh),'each indexed edge is traversed once in each direction');
    assert.equal(mesh.positions.length/3,16,'two separate pairs at the shared corner');
    assert.equal(mesh.indices.length,72);
    near(enclosed(mesh),prisms(field).volume,1e-16);
  }
  const adjacent={nx:3,ny:2,dx:2,dy:3,thickness:[.001,.002,.003,.004,.005,.006]};
  const mesh=filmVolumeMesh(adjacent);
  assert.equal(mesh.quads,2);
  assert.equal(mesh.positions.length/3,12,'edge-connected quads still share the interface vertices');
  assert.equal(mesh.indices.length,60,'no wall on the shared side');
  assert.ok(closed(mesh));
  near(enclosed(mesh),prisms(adjacent).volume,1e-16);
});

test('with its normals the film bends light by the slope of its surface, up to where it ends',()=>{
  // A ripple whose slope is known, cut by a dry corner: the same body, its walls on points of their own.
  const ripple=n=>({nx:2*n,ny:n,dx:.2/(2*n),dy:.1/n,thickness:Array.from({length:2*n*n},(_,c)=>{
    const x=(c%(2*n)+.5)*.2/(2*n), z=(Math.floor(c/(2*n))+.5)*.1/n;
    return x<.03&&z<.03?0:3e-3+5e-4*Math.sin(60*x)*Math.cos(40*z);
  })});
  const worst=[16,32].map(n=>{
    const field=ripple(n), shared=filmVolumeMesh(field), mesh=filmVolumeMesh(field,{normals:true});
    assert.deepEqual(mesh.positions.slice(0,shared.positions.length),shared.positions,'the points of the top and of the bottom are where they were');
    assert.equal(mesh.normals.length,mesh.positions.length);
    assert.equal(mesh.indices.length,shared.indices.length);
    near(enclosed(mesh),enclosed(shared),1e-15,'the same volume');
    // Closed once the points of one place are taken for one.
    const place=new Map(), weld=[];
    for(let v=0;v<mesh.positions.length/3;v++){const key=mesh.positions.slice(3*v,3*v+3).join();if(!place.has(key))place.set(key,v);weld.push(place.get(key));}
    assert.ok(closed({indices:mesh.indices.map(v=>weld[v])}));
    let far=0, walls=0, tops=0;
    for(let k=0;k<mesh.indices.length;k+=3){
      const at=mesh.indices.slice(k,k+3), [a,b,c]=at.map(v=>mesh.positions.slice(3*v,3*v+3)), u=b.map((v,i)=>v-a[i]), w=c.map((v,i)=>v-a[i]);
      const face=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]], size=Math.hypot(...face);
      for(const v of at){
        const normal=mesh.normals.slice(3*v,3*v+3), [x,,z]=mesh.positions.slice(3*v,3*v+3);
        near(Math.hypot(...normal),1,1e-12);
        const along=normal.reduce((sum,value,i)=>sum+value*face[i],0)/size;
        if(face[1]>.5*size){
          // On top: the slope of the ripple, one step or more away from where the film ends.
          tops++;
          assert.ok(along>.99);
          if(x<.05||x>.19||z<.02||z>.08)continue;
          far=Math.max(far,Math.abs(-normal[0]/normal[1]-5e-4*60*Math.cos(60*x)*Math.cos(40*z)),Math.abs(-normal[2]/normal[1]+5e-4*40*Math.sin(60*x)*Math.sin(40*z)));
        }else{near(along,1,1e-9,'a flat face looks its own way');if(Math.abs(face[1])<.5*size)walls++;}
      }
    }
    assert.ok(tops>1000&&walls>300);
    return far;
  });
  // Twice as fine, four times as near.
  assert.ok(worst[0]<2e-3&&worst[0]/worst[1]>3.4&&worst[0]/worst[1]<4.6,'slopes off by '+worst);
});

test('handing the surface to a renderer changes nothing mechanical, and neither do the optical parameters',()=>{
  const quiet=trayRecipe(), watched=trayRecipe(), receipts=[[],[]];
  let nodes=0;
  for(let window=0;window<1200;window++){
    receipts[0].push(quiet.port.advance(window));
    if(window%40===0){
      // Two liquids that look nothing alike, read from the film as it is, and the arrays scribbled on afterwards.
      const state=watched.port.side('film'), field={nx:watched.nx,ny:watched.ny,dx:TRAY.length/watched.nx,dy:TRAY.width/watched.ny,thickness:state.thickness,tick:state.tick};
      const clear=filmSceneNode(field,{slope:TRAY.slope,material:'clear'}), dyed=filmSceneNode(field,{slope:TRAY.slope,material:'dyed'});
      filmMaterial({id:'clear',ior:1.333});filmMaterial({id:'dyed',ior:1.6,attenuationColor:[.1,.2,.9],attenuationDistance:1e-4});
      if(clear){
        nodes++;
        assert.deepEqual(clear.node.mesh,dyed.node.mesh,'the geometry does not depend on the liquid\'s optics');
        clear.node.mesh.positions.fill(7);
      }
      state.thickness.fill(9);
    }
    receipts[1].push(watched.port.advance(window));
  }
  assert.ok(nodes>20,'the film was read '+nodes+' times');
  assert.deepEqual(receipts[1],receipts[0]);
  assert.deepEqual(watched.port.checkpoint(),quiet.port.checkpoint());
  // The same for a bare film: surface, volume and scene node read every step, receipts unchanged.
  const options={nx:16,ny:5,length:.32,width:.1,slope:.4,viscosity:1e-4,thickness:Float64Array.from({length:80},(_,c)=>1e-3+4e-4*Math.sin(c))};
  const a=createThinFilm2D(options), b=createThinFilm2D(options);
  for(let k=0;k<10;k++){
    filmVolumeMesh(a).positions.fill(0);filmSceneNode(a,{slope:.4});
    assert.deepEqual(a.advance(.2),b.advance(.2));
  }
});

test('closed-form optics: Snell, Fresnel and Beer-Lambert',()=>{
  const n=1.333, degrees=angle=>Math.cos(angle*Math.PI/180);
  // Normal incidence, either way: ((n - 1) / (n + 1))².
  near(fresnelReflectance(1,1,n),((n-1)/(n+1))**2,1e-16);
  near(fresnelReflectance(1,n,1),((n-1)/(n+1))**2,1e-16);
  // Snell: n sin(t) = sin(i).
  for(const angle of [10,35,50,75,89]){
    const cosT=refractedCosine(degrees(angle),1,n);
    near(n*Math.sqrt(1-cosT*cosT),Math.sin(angle*Math.PI/180),1e-15,'Snell at '+angle+'°');
    // The same face seen from inside, at the refracted angle, reflects as much.
    near(fresnelReflectance(cosT,n,1),fresnelReflectance(degrees(angle),1,n),1e-12,'reciprocity at '+angle+'°');
  }
  // Brewster: at tan(i) = n the parallel polarisation is not reflected; half of the other is left.
  const brewster=Math.cos(Math.atan(n));
  near(fresnelReflectance(brewster,1,n),.5*((n*n-1)/(n*n+1))**2,1e-15,'Brewster');
  // Grazing: everything is reflected. From inside, beyond the critical angle: everything, and no refracted ray.
  near(fresnelReflectance(1e-9,1,n),1,1e-7);
  const critical=Math.sqrt(1-1/(n*n));
  assert.equal(refractedCosine(critical-1e-3,n,1),null);
  assert.equal(fresnelReflectance(critical-1e-3,n,1),1);
  assert.ok(refractedCosine(critical+1e-3,n,1)>0&&fresnelReflectance(critical+1e-3,n,1)<1);
  // Reflectance rises with incidence beyond Brewster's angle.
  assert.ok(fresnelReflectance(degrees(60),1,n)<fresnelReflectance(degrees(75),1,n)&&fresnelReflectance(degrees(75),1,n)<fresnelReflectance(degrees(85),1,n));
  // A clear film gives back or lets through all it receives, at any incidence.
  for(const angle of [0,50,75]){
    const clear=filmTransmission({thickness:1e-3,cosIncidence:degrees(angle),ior:n});
    for(let k=0;k<3;k++)near(clear.transmitted[k]+clear.reflected[k],1,1e-15,'energy at '+angle+'°');
    near(clear.transmitted[0],(1-clear.reflectance)/(1+clear.reflectance),1e-15);
  }
  // Beer-Lambert: one attenuation distance leaves the attenuation colour; twice the thickness, its square; the chord is h / cos(t).
  const dye={ior:n,attenuationColor:[.25,.55,.9],attenuationDistance:2e-3};
  const one=filmTransmission({thickness:2e-3,...dye}), two=filmTransmission({thickness:4e-3,...dye}), slanted=filmTransmission({thickness:2e-3,cosIncidence:degrees(50),...dye});
  for(let k=0;k<3;k++){near(one.crossing[k],dye.attenuationColor[k],1e-15);near(two.crossing[k],dye.attenuationColor[k]**2,1e-15);}
  near(slanted.chord,2e-3/refractedCosine(degrees(50),1,n),1e-18);
  near(slanted.chord,2.44385e-3,1e-8,'2 mm seen at 50°: a 2.44 mm path, not the 3.11 mm of a straight ray');
  assert.ok(slanted.crossing[0]<one.crossing[0]);
  // A film of no thickness still has two faces.
  near(filmTransmission({thickness:0,...dye}).transmitted[0],(1-one.reflectance)/(1+one.reflectance),1e-15);
  for(const bad of [{thickness:-1},{thickness:1e-3,cosIncidence:0},{thickness:1e-3,ior:.5},{thickness:1e-3,attenuationColor:[1,1]},{thickness:1e-3,attenuationDistance:0},{thickness:1e-3,colour:1}])
    assert.throws(()=>filmTransmission(bad),RangeError);
});

test('the stored tracer image is of the simulated field, and reads the closed form at every probe',()=>{
  // The scenes the tracer drew are the ones the generator writes from the field the recipe simulates now.
  assert.equal(readFileSync(scenesUrl,'utf8'),scenesText(),'film-reference-scenes.json is stale: node web/examples/film-optics/generate.mjs');
  const reference=filmReference(), field=simulatedFilm();
  assert.equal(reference.tick,450);
  const {positions,normals,indices}=filmVolumeMesh(field,{normals:true});
  assert.deepEqual(reference.frames[0].scene.nodes[2].mesh,{positions,normals,indices});
  // The field: 2 mm everywhere but over the coupon, which drank exactly its pore depth.
  const over=field.thickness.filter(h=>Math.abs(h-1e-3)<1e-12).length, beside=field.thickness.filter(h=>h===2e-3).length;
  assert.deepEqual([over,beside],[16,24*12-16]);
  const tracer=JSON.parse(readFileSync(tracerUrl,'utf8'));
  assert.deepEqual([tracer.width,tracer.height,tracer.frames.length],[96,48,3]);
  const colours=[];
  for(const [index,frame] of reference.frames.entries()){
    const image=tracer.frames[index], cosIncidence=Math.cos(frame.incidence*Math.PI/180);
    assert.equal(image.name,frame.name);
    for(const probe of frame.probes){
      const at=probe.pixel[1]*tracer.width+probe.pixel[0], what=probe.name+' at '+frame.incidence+'°';
      assert.equal(image.ids[at],3,what+' sees the film');
      near(image.depth[at]*tracer.depthUnit,probe.depth,3e-6,what+': depth of the film\'s top');
      const optics=filmTransmission({thickness:probe.thickness,cosIncidence,...LIQUID});
      for(let k=0;k<3;k++){
        const expected=optics.reflected[k]*CEILING[k]+optics.transmitted[k]*BED[k];
        near(probe.colour[k],expected,1e-15);
        // The tracer follows three crossings and two returns; what it leaves out is under 1.5e-4.
        near(image.colour[3*at+k]*tracer.colourUnit,expected,2e-4,what+', channel '+k);
      }
      colours.push({name:probe.name,incidence:frame.incidence,red:image.colour[3*at]*tracer.colourUnit,blue:image.colour[3*at+2]*tracer.colourUnit});
    }
  }
  // Thickness is seen: the red the dye takes is back where the coupon drank a millimetre.
  for(const incidence of [0,50,75]){
    const [coupon,upstream]=['coupon','upstream'].map(name=>colours.find(row=>row.name===name&&row.incidence===incidence));
    assert.ok(coupon.red>upstream.red+.15,'at '+incidence+'°: '+coupon.red+' against '+upstream.red);
  }
  // Incidence is seen: at 75° the ceiling's orange comes back and the blue of the bed is lost.
  const head=colours.find(row=>row.name==='upstream'&&row.incidence===0), grazing=colours.find(row=>row.name==='upstream'&&row.incidence===75);
  assert.ok(grazing.red>head.red+.15&&grazing.blue<head.blue-.15,JSON.stringify([head,grazing]));
  // A straight ray (no refraction) would cross 3.11 mm at 50°: the closed form with that chord misses the image.
  const upstream=colours.find(row=>row.name==='upstream'&&row.incidence===50), straight=filmTransmission({thickness:2e-3*Math.cos(Math.asin(Math.sin(50*Math.PI/180)/LIQUID.ior))/Math.cos(50*Math.PI/180),cosIncidence:Math.cos(50*Math.PI/180),...LIQUID});
  assert.ok(Math.abs(upstream.red-(straight.reflected[0]*CEILING[0]+straight.transmitted[0]*BED[0]))>.04,'refraction is seen');
});
