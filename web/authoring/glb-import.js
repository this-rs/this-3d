// Offline import of a GLB authored in another unit, with another up axis or
// in a left-handed frame. glTF itself is metres, +Y up and right-handed; a
// file that is not says so here, once, before admission. Nothing is
// resampled: the scene's roots are placed under one node that carries the
// conversion, so vertices, skins and animations keep their own numbers. Bytes
// in, bytes out, no file and no network.
import {plain,readGlb,writeGlb} from './glb-file.js';
export const GLB_IMPORT_FORMAT='this.glb-import/1';
/** Metres per source unit. */
export const GLB_IMPORT_UNITS=Object.freeze({m:1,cm:.01,mm:.001,in:.0254,ft:.3048});
const MAX_NODES=65536;
// Where the source axes go, by the axis that is up: a rotation, one row for each source axis.
// Z up becomes Y up and the old Y points to −Z; X up becomes Y up and the old Y points to −X.
const TURN={x:[[0,1,0],[-1,0,0],[0,0,1]],y:[[1,0,0],[0,1,0],[0,0,1]],z:[[1,0,0],[0,0,-1],[0,1,0]]};
const fail=message=>{throw new TypeError('GLB import: '+message);};

/**
 * Declare the unit and up axis a GLB was authored in, and for a left-handed
 * source the axis that runs the other way, and get the same asset in metres,
 * +Y up, right-handed. `{unit: 'm', up: 'y'}` returns the bytes given,
 * untouched. A file already converted is refused, as is one this profile
 * cannot convert without guessing (several scenes, no scene, an out-of-range
 * root).
 */
export function importGlb(bytes,{unit='m',up='y',mirror}={}){
  if(!Object.hasOwn(GLB_IMPORT_UNITS,unit))fail('unit must be one of '+Object.keys(GLB_IMPORT_UNITS).join(', '));
  if(!Object.hasOwn(TURN,up))fail('up must be "x", "y" or "z"');
  if(mirror!==undefined&&!Object.hasOwn(TURN,mirror))fail('mirror must be "x", "y" or "z"');
  const {json,binary}=readGlb(bytes,fail);
  const marker=json.extras?.['this.import'];
  const declared={unit,up,...(mirror===undefined?{}:{mirror})};
  const report={format:GLB_IMPORT_FORMAT,...declared,scale:GLB_IMPORT_UNITS[unit],changed:false,roots:0};
  if(unit==='m'&&up==='y'&&mirror===undefined)return {bytes,report};
  if(marker!==undefined)fail('already imported as '+JSON.stringify(marker));
  if(json.extras!==undefined&&!plain(json.extras))fail('extras');
  const nodes=json.nodes, scenes=json.scenes;
  if(!Array.isArray(nodes)||!nodes.length||nodes.length>=MAX_NODES||!Array.isArray(scenes)||scenes.length!==1)fail('exactly one scene with nodes is supported');
  const roots=scenes[0]?.nodes;
  if(!Array.isArray(roots)||!roots.length||new Set(roots).size!==roots.length||roots.some(index=>!Number.isInteger(index)||index<0||index>=nodes.length))fail('scene roots');
  if(json.scene!==undefined&&json.scene!==0)fail('default scene');
  // A mirrored axis goes the other way before the turn. glTF reads which side of a triangle is the
  // front from the sign of the determinant, so what was the front in the source stays the front.
  const columns=TURN[up].map((column,k)=>column.map(value=>value*report.scale*(mirror==='xyz'[k]?-1:1)||0));
  const matrix=[...columns.flatMap(column=>[...column,0]),0,0,0,1];
  const out={...json,
    nodes:[...nodes,{name:'this.import',children:[...roots],matrix}],
    scenes:[{...scenes[0],nodes:[nodes.length]}],
    extras:{...json.extras,'this.import':{format:GLB_IMPORT_FORMAT,...declared}}};
  return {bytes:writeGlb(out,binary),report:{...report,changed:true,roots:roots.length,matrix}};
}
