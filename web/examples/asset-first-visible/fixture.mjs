import {createAssetCatalog} from '../../src/asset-catalog.js';
import {families,marker} from '../loaded-glb-profile/models.mjs';
import {makeProfileRig,rigProfile} from '../loaded-glb-profile/rig.mjs';
import {makeBanner} from '../asset-witness/banner.mjs';

const digests={
  capsule:'7388279e27ce4c607628de9c37db500e2fef9835ca8efad78303315ed91d0231',
  spire:'28767de767f9edddcb5dd19418dbc238be6ebe55f7d642e5f633d0d7e6936951',
  reactor:'389647ace6af9fb631ab5720521fa67fa3690fc9f0a4ca8d8185709402ad85d6',
  stone:'f5aff9e4de1ec9cc19be72ef24f5f59dfddb6eda3c5d5a9d9e60d2b43b23b6a7',
  [rigProfile.id]:'0a53c33a03b845f325b05e84e63ac31bc858d47001d3bed793820f2c842a74ea',
  'small-banner':'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
};
export const profileCeilings=Object.freeze({
  instances:16,decodedBytes:1_400_000,texturePixels:70_000,cpuGeometryBytes:1_400_000,
});
const record=(id,bytes)=>({id,bytes,sha256:digests[id],license:'CC0-1.0',provenance:'Original synthetic profile asset'});
export function sampleFixture(){
  const records=families.map(f=>record(f.id,marker(f,'detail').bytes));
  records.push(record(rigProfile.id,makeProfileRig()),record('small-banner',makeBanner()));
  const nodes=Array.from({length:8},(_,i)=>({
    id:'solid-'+i,asset:families[i%4].id,position:[i*2.35-8.3,-2.8,0],
  }));
  for(let i=0;i<4;i++){
    const x=i*4.8-7.5;
    nodes.push({id:'cloth-'+i,asset:rigProfile.id,position:[x,0,0]},
      {id:'banner-'+i,asset:'small-banner',position:[x,2.4,0]});
  }
  return {records,source:{version:'2',lights:[],nodes}};
}

export async function admitFixture({records,source},limits=profileCeilings){
  const assetCatalog=await createAssetCatalog(records);
  const workload={instances:0,triangles:0,decodedBytes:0,texturePixels:0,pngDecodes:0},pictured=new Set();
  for(const node of source.nodes){
    const row=assetCatalog.metadata(node.asset);
    if(!row)throw new Error('Missing fixture asset '+node.asset);
    workload.instances++;workload.triangles+=row.triangles;
    workload.decodedBytes+=row.decodedBytes;workload.texturePixels+=row.texturePixels;
    if(row.texturePixels)pictured.add(node.asset);
  }
  // Each of these assets embeds a picture of its own, decoded once for all its placements.
  workload.pngDecodes=pictured.size;
  for(const key of ['instances','decodedBytes','texturePixels'])
    if(!Number.isSafeInteger(limits[key])||workload[key]>limits[key])throw new RangeError('Fixture admission ceiling: '+key);
  return {assetCatalog,workload:{...workload,approvedIds:assetCatalog.list().map(row=>row.id),
    archiveBytes:records.reduce((n,r)=>n+r.bytes.byteLength,0)}};
}
