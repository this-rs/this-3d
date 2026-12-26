// What a catalogue says of an asset besides its bytes: how large it is at rest and how long each of its clips lasts, measured on
// those bytes; what touches the others in its place and what stands for it from further away, declared by who approved it. Data
// goes in and data comes out: nothing is drawn, and no physics is asked.
import {DYNAMIC_POSITION_LIMIT,STATIC_POSITION_LIMIT,hasFields,isRotation,tupleIn,validateRigidShape} from './rigid-admission.js';

const fail=message=>{throw new TypeError('GLB: '+message)};
const IDENTITY=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
// Column by column, as a file has them: the last column is where the origin goes.
const times=(a,b)=>Array.from({length:16},(_,k)=>{const row=k%4,column=k-row;let sum=0;for(let i=0;i<4;i++)sum+=a[row+4*i]*b[column+i];return sum;});
function placeOf({matrix,translation:[x,y,z]=[0,0,0],rotation:[a,b,c,d]=[0,0,0,1],scale:[p,q,r]=[1,1,1]}){
  return matrix??[(1-2*(b*b+c*c))*p,2*(a*b+c*d)*p,2*(a*c-b*d)*p,0,2*(a*b-c*d)*q,(1-2*(a*a+c*c))*q,2*(b*c+a*d)*q,0,2*(a*c+b*d)*r,2*(b*c-a*d)*r,(1-2*(a*a+b*b))*r,0,x,y,z,1];
}
const COMPONENTS={5120:['getInt8',1,127],5121:['getUint8',1,255],5122:['getInt16',2,32767],5123:['getUint16',2,65535],5125:['getUint32',4,1],5126:['getFloat32',4,1]};
/** The numbers of an accessor, one after the other, as they are meant when they are written in whole steps. */
function numbers(reader,{view,offset,stride,count,componentType,normalized},width){
  const [read,size,most]=COMPONENTS[componentType],out=new Float64Array(count*width);
  for(let i=0,start=view.offset+offset;i<count;i++,start+=stride)for(let k=0;k<width;k++){
    const value=reader[read](start+k*size,true);
    out[i*width+k]=normalized?Math.max(-1,value/most):value;
  }
  return out;
}

/**
 * The box around all that shows of it, at rest, in its own frame: every point where its node, or the bones that carry it, put
 * it. Then its clips: how long, on how many channels, and whether each ends where it began.
 */
export function measureAsset({doc,nodes,roots,accessors,reader}){
  const world=new Map(),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],bones=new Set(),pending=[...roots].map(index=>[index,IDENTITY]);
  while(pending.length){
    const [index,above]=pending.pop(),here=times(above,placeOf(nodes[index]));
    world.set(index,here);
    for(const child of nodes[index].children??[])pending.push([child,here]);
  }
  for(const [index,here] of world){
    const node=nodes[index];
    if(node.mesh===undefined)continue;
    const mesh=doc.meshes[node.mesh],weights=node.weights??mesh.weights??[],skin=node.skin===undefined?null:doc.skins[node.skin];
    let carried;
    if(skin){
      const back=skin.inverseBindMatrices===undefined?null:numbers(reader,accessors[skin.inverseBindMatrices],16);
      carried=skin.joints.map((joint,k)=>{bones.add(joint);const place=world.get(joint);if(!place)fail('a joint is not in the scene');return times(place,back?Array.from(back.subarray(16*k,16*k+16)):IDENTITY);});
    }
    for(const {attributes,targets=[]} of mesh.primitives){
      const points=numbers(reader,accessors[attributes.POSITION],3),count=points.length/3;
      targets.forEach((target,k)=>{const by=weights[k]??0;if(by&&target.POSITION!==undefined)numbers(reader,accessors[target.POSITION],3).forEach((value,at)=>{points[at]+=by*value;});});
      const sets=carried?Object.keys(attributes).filter(name=>/^JOINTS_\d+$/.test(name)).map(name=>[numbers(reader,{...accessors[attributes[name]],normalized:false},4),numbers(reader,accessors[attributes[name.replace('JOINTS','WEIGHTS')]]??fail('joints without weights'),4)]):[];
      for(let i=0;i<count;i++){
        let place=here;
        if(carried){
          place=new Array(16).fill(0);let all=0;
          for(const [joints,shares] of sets)for(let k=4*i;k<4*i+4;k++)if(shares[k]){const bone=carried[joints[k]];all+=shares[k];for(let c=0;c<16;c++)place[c]+=shares[k]*bone[c];}
          if(!(all>0))fail('a point that no bone carries');
          for(let c=0;c<16;c++)place[c]/=all;
        }
        const x=points[3*i],y=points[3*i+1],z=points[3*i+2];
        for(let c=0;c<3;c++){const value=place[c]*x+place[4+c]*y+place[8+c]*z+place[12+c];min[c]=Math.min(min[c],value);max[c]=Math.max(max[c],value);}
      }
    }
  }
  const motions=(doc.animations??[]).map(({name,samplers,channels})=>{
    let seconds=0,closes=true;
    for(const {sampler,target} of channels){
      const {input,output}=samplers[sampler],clock=accessors[input],times=numbers(reader,clock,1),width=target.path==='rotation'?4:target.path==='weights'?accessors[output].count/clock.count:3,values=numbers(reader,accessors[output],target.path==='weights'?1:width);
      seconds=Math.max(seconds,times.at(-1));
      const [first,last]=[values.subarray(0,width),values.subarray(values.length-width)],apart=sign=>first.reduce((most,value,k)=>Math.max(most,Math.abs(value-sign*last[k])),0);
      // A turn is the same whatever the sign of its four numbers.
      closes&&=Math.min(apart(1),target.path==='rotation'?apart(-1):Infinity)<=1e-4;
    }
    return {name,seconds,channels:channels.length,closes};
  });
  return {bounds:{min,max},motions,joints:bones.size};
}

const MAX_LEVELS=8;
/** What who approves an asset declares of it: `collider`, what touches others in its place, in its own frame; `lod`, what stands for it from so many metres on. */
export function declared(id,{collider,lod}){
  const out={};
  if(collider!==undefined){
    try{validateRigidShape(collider,{fixedConvex:true});}catch(error){fail('collider of '+id+': '+error.message);}
    out.collider=structuredClone(collider);
  }
  if(lod!==undefined){
    const levels=lod?.levels,hysteresis=lod?.hysteresis??.5;
    if(!hasFields(lod,['levels','hysteresis'])||!Array.isArray(levels)||!levels.length||levels.length>=MAX_LEVELS||!(Number.isFinite(hysteresis)&&hysteresis>=0&&hysteresis<=100)||
       !levels.every((level,k)=>hasFields(level,['asset','from'])&&typeof level.asset==='string'&&Number.isFinite(level.from)&&level.from<=1e5&&level.from-(k?levels[k-1].from:0)>2*hysteresis)||
       new Set([id,...levels.map(({asset})=>asset)]).size!==levels.length+1)fail('levels of '+id+': expected one to seven other assets, each from further than the one before by more than twice the hysteresis');
    out.lod={levels:levels.map(({asset,from})=>({asset,from})),hysteresis};
  }
  return out;
}
/** The levels of each asset are of the same catalogue, and each is lighter than the one that it takes the place of. */
export function levelsAreThere(metadata){
  for(const [id,{triangles,lod}] of metadata)if(lod){
    let above=triangles;
    for(const {asset} of lod.levels){
      const level=metadata.get(asset);
      if(!level)fail('levels of '+id+': unknown asset ID '+asset);
      if(level.triangles>=above)fail('levels of '+id+': '+asset+' is no lighter than what it stands for');
      above=level.triangles;
    }
  }
}

const MODES=['fixed','kinematic','dynamic'];
/**
 * An asset in a world document: the node that shows it and, unless `mode` is `none`, the body that touches others for it, whose
 * solid is the one that was declared with the asset and never the picture. Where it stands is all that an author says.
 */
export function placeAsset(catalog,{id,asset,position=[0,0,0],rotation,mode='fixed',material,...matter}){
  const card=catalog.metadata(asset);
  if(!card)fail('unknown asset ID');
  if(mode!=='none'&&!MODES.includes(mode))fail('an asset is placed fixed, kinematic, dynamic or none');
  if(!hasFields(matter,mode==='none'?[]:['density','friction','restitution','collisionGroups',...(mode==='dynamic'?['velocity']:[])]))fail('unknown field of a placed asset');
  const reach=mode==='dynamic'?DYNAMIC_POSITION_LIMIT:STATIC_POSITION_LIMIT;
  if(!tupleIn(position,3,-reach,reach)||rotation!==undefined&&!isRotation(rotation))fail('an asset stands at a position in metres, turned by a unit quaternion');
  const node={id,asset,position:[...position],...(rotation?{quaternion:[...rotation]}:{}),...(material===undefined?{}:{material}),castsShadow:true,receivesShadow:true};
  if(mode==='none')return {node};
  if(!card.collider)fail(asset+' was approved without a collider: place it with mode none, or give it one');
  if(mode!=='fixed'&&card.collider.kind==='convexHull')fail(asset+' has a hull for a collider, which only a fixed body may have');
  return {node,body:{id,mode,shape:structuredClone(card.collider),...structuredClone(matter)}};
}
/** What to show of an asset, by distance: itself, then what was declared to stand for it. `from` and `hysteresis` are those of `createAssetLod`. */
export function assetLevels(catalog,id){
  const card=catalog.metadata(id);
  if(!card)fail('unknown asset ID');
  return {levels:[{asset:id,from:0,triangles:card.triangles},...(card.lod?.levels??[]).map(({asset,from})=>({asset,from,triangles:catalog.metadata(asset).triangles}))],hysteresis:card.lod?.hysteresis??.5};
}
