// A camera sees a projected landscape, not circles about the screen centre.
// Compare the same azimuths on both sides of the old material and stand edges.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

function sampleCanopy(progress){
  const {view,gl}=window.fixture;
  const width=810,height=558;
  view.draw(progress,{time:0,weatherTime:0});
  const pixels=new Uint8Array(4*width*height);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  if(gl.isContextLost()||gl.getError())throw Error('Missing terrain');
  // Project world metres into the actual framebuffer, whose origin is
  // at bottom left. Include only sectors visible across all four rings.
  const point=view.camera.position.clone();
  // Back up to check that the disk has not simply moved to the edge of
  // the chart, 570–870 metres from the landing site.
  const bins=progress===.59 ? [[12,52],[168,208],[339,379],[419,459]] :
    [[550,590],[940,980],[444,484],[844,884]];
  const sums=bins.map(()=>0),positive=[0,0];
  let pairs=0,detail=0;
  for(let degree=0;degree<360;degree++){
    const a=degree*Math.PI/180,u=Math.cos(a),v=Math.sin(a);
    let texture=0;
    const values=bins.map(([lo,hi])=>{
      let value=0,last;
      for(let radius=lo;radius<hi;radius+=2){
        const x=radius*u,z=radius*v;
        point.set(x,view.groundAt(x,z),z).project(view.camera);
        const i=Math.floor((point.x+1)*width/2),j=Math.floor((point.y+1)*height/2);
        if(!(i>=0&&i<width&&j>=0&&j<height))return NaN;
        const k=4*(i+width*j);
        const luma=.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2];
        if(last!==undefined)texture+=Math.abs(luma-last);
        value+=luma;
        last=luma;
      }
      return 2*value/(hi-lo);
    });
    if(!values.every(Number.isFinite))continue;
    for(let i=0;i<values.length;i++)sums[i]+=values[i];
    detail+=texture;
    if(values[0]>values[1])positive[0]++;
    if(values[3]>values[2])positive[1]++;
    pairs++;
  }
  const [centre,soil,stand,outer]=sums.map(y=>y/pairs);
  if(progress!==.59)return {pairs,r570:centre,r960:soil,r464:stand,r864:outer,
    wideDelta:centre-soil,farDelta:stand-outer};
  return {pairs,centre,soil,stand,outer,coreDelta:centre-soil,edgeDelta:outer-stand,
    brightCore:positive[0]/pairs,darkDisk:positive[1]/pairs,
    detail:detail/(pairs*bins.length*19)};
}

for(const [lat,lon,progress] of [[4,122,.555],[-48,-140,.56]]){
  const {f,wide,back}=await inBrowser(async(page,gpu)=>{
    await page.evaluate(()=>window.fixture.view.resize(810,558));
    const wide=await page.evaluate(sampleCanopy,progress);
    const f=await page.evaluate(sampleCanopy,.59);
    // Load the detailed stand and the grove, then ascend through both
    // handoffs. At a fixed time the same site should give the same view.
    await page.evaluate(()=>{
      for(const t of [.65,.70,.65])window.fixture.view.draw(t,{time:0,weatherTime:0});
    });
    const back=await page.evaluate(sampleCanopy,.59);
    console.log({lat,lon,gpu,wide,f,back});
    return {wide,f,back};
  },{lat,lon,orbitalStart:true});
  assert.ok(wide.pairs>=220&&Math.abs(wide.wideDelta)<7&&Math.abs(wide.farDelta)<7,
    'Canopy contrast changes at the aerial chart edge');
  assert.ok(f.pairs>=280&&f.outer>24&&f.outer<84&&f.detail>2,'Missing or flat woodland');
  assert.ok(Math.abs(f.coreDelta)<6,'Bright material patch at the landing point');
  assert.ok(Math.abs(f.edgeDelta)<6,'Circular stand or canopy shadow boundary');
  for(const band of ['centre','soil','stand','outer','detail']){
    assert.ok(Math.abs(f[band]-back[band])<.5,'Changed '+band+' after returning from the grove');
  }
}
