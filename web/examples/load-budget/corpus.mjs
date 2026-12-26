// Reproducible headless load corpus: `scale` multiplies bodies, sensors and
// actors together. Everything is authored; nothing is random at run time.
export const SCALES=[1,2,4];
export function loadCorpus(scale,seed=0x10ad){
  if(!SCALES.includes(scale))throw new RangeError('corpus scale must be 1, 2 or 4');
  let state=seed>>>0;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
  const nodes=[], bodies=[], actors=[];
  // A floor of fixed 4 m slabs, two rows deep, so that support is an authored body.
  const columns=2*scale, width=4*columns;
  for(let j=0;j<2;j++)for(let i=0;i<columns;i++){
    const id=`floor-${i}-${j}`;
    nodes.push({id,position:[i*4,-.25,j*4],primitive:{kind:'box',width:4,height:.5,depth:4}});
    bodies.push({id,mode:'fixed',shape:{kind:'box',halfExtents:[2,.25,2]}});
  }
  // Falling crates and balls, at a constant density per slab.
  for(let n=0;n<24*scale;n++){
    const id='prop-'+n, box=n%2===0, x=-1+random()*(width-2), z=-1+random()*6, y=1+random()*4;
    nodes.push({id,position:[x,y,z],primitive:box?{kind:'box',width:.4,height:.4,depth:.4}:{kind:'sphere',radius:.2}});
    bodies.push({id,mode:'dynamic',shape:box?{kind:'box',halfExtents:[.2,.2,.2]}:{kind:'sphere',radius:.2}});
  }
  for(let n=0;n<2*scale;n++){
    const id='zone-'+n;
    nodes.push({id,position:[random()*(width-4),1,random()*4],primitive:{kind:'sphere',radius:1.5}});
    bodies.push({id,mode:'fixed',sensor:true,shape:{kind:'sphere',radius:1.5}});
  }
  for(let n=0;n<2*scale;n++){
    const id='walker-'+n;
    nodes.push({id,position:[1+n*1.5,0,1],primitive:{kind:'sphere',radius:.35}});
    actors.push({id,speed:2});
  }
  return {format:'this.world/1',seed,scene:{version:'2',nodes},simulation:{actors,bodies}};
}
export const corpusCounts=source=>({
  bodies:source.simulation.bodies.length,
  dynamic:source.simulation.bodies.filter(body=>body.mode==='dynamic').length,
  sensors:source.simulation.bodies.filter(body=>body.sensor).length,
  actors:source.simulation.actors.length,
});

export const LIGHTS = extent => [{kind: 'hemisphere', skyColor: '#dfe8ff', groundColor: '#6a5a48', intensity: .8}, {kind: 'directional', direction: [-.5, -1, -.6], intensity: 2.2, ...(extent ? {castsShadow: true, shadowExtent: extent} : {})}];
export const MATERIALS = [{id: 'ground', baseColor: [.32, .38, .42], roughness: .95}, {id: 'one', baseColor: [.76, .42, .24], roughness: .6}, {id: 'two', baseColor: [.3, .55, .62], roughness: .5}];

/** As many solids, of four kinds in equal parts at any scale, on a field that is seen whole. */
export function field(count) {
  const step = .8, kinds = [{kind: 'box', width: .5, height: .5, depth: .5}, {kind: 'sphere', radius: .3}, {kind: 'cylinder', radius: .25, height: .6}, {kind: 'capsule', radius: .2, halfHeight: .2}], wide = count > 1024 ? 64 : 32, deep = count / wide;
  const places = Array.from({length: count}, (_, k) => ({x: k % wide, z: Math.floor(k / wide), k}));
  return {version: '2', camera: {position: [0, 26, 40], target: [0, 0, 0], fov: 50}, lights: LIGHTS(40), materials: MATERIALS, nodes: [{id: 'ground', material: 'ground', receivesShadow: true, primitive: {kind: 'plane', width: 70, depth: 70}},
    ...kinds.map((primitive, kind) => ({id: primitive.kind, material: kind % 2 ? 'one' : 'two', castsShadow: true, receivesShadow: true, primitive,
      instances: places.filter(({x, z}) => x % 2 + 2 * (z % 2) === kind).map(({x, z, k}) => ({position: [(x - wide / 2 + .5) * step, .4, (z - deep / 2 + .5) * step], rotation: [0, k * 37 % 360, 0]}))}))]};
}
