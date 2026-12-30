import {MathUtils,Vector3} from 'three';

// Adapted to the eight grouped People Lead targets from speech.rs and
// stage.rs. A French spelling heuristic, not forced alignment with audio.
// Duration in ms, dominance, jaw, seal, round, smile, frown; then the four
// tongue actions that French uses (tip, blade, dorsum, flatten).
const shapes={
  b:[85,1.6,.035,.035,0,0,0], // p b m leave the tongue free
  v:[95,1.35,.055,.018,0,.03,.13],
  t:[75,.75,.14,0,0,.07,0,1,0,0,0],
  s:[100,1,.072,0,0,.29,0,.2,.55,0,0],
  j:[105,1,.09,0,.47,0,0,0,.6,.15,0],
  k:[80,.5,.18,0,0,.025,0,0,0,1,0],
  a:[135,1.1,.38,0,.14,.055,0,0,0,0,1],
  e:[115,.9,.23,0,0,.115,0,0,.35,0,0],
  i:[105,1,.1,0,0,.49,0,0,.8,0,0],
  o:[130,1.3,.21,0,.61,0,0,0,0,.35,0],
  w:[120,1.5,.095,0,.84,0,0,0,0,.5,0],
  u:[115,1.5,.075,0,.82,0,0,0,.75,0,0],
  n:[140,1,.28,0,.18,0,0,0,0,.4,.3],
  ' ':[160,.6,0,0,0,0,0,0,.2,0,0],
};
const groups={
  aient:'e',ouill:'wi',eaux:'o',ille:'i',eau:'o',oin:'we',ain:'e',ein:'e',ien:'ie',ion:'in',
  oui:'wi',oi:'wa',ou:'w',où:'w',ui:'ui',au:'o',ai:'e',ei:'e',eu:'w',œu:'w',
  on:'n',om:'n',an:'a',am:'a',en:'a',em:'a',in:'e',im:'e',un:'e',
  ch:'j',ph:'v',qu:'k',gn:'ti',gu:'k',ll:'t',ss:'s',tt:'t',mm:'b',nn:'t',pp:'b',ff:'v',rr:'k',
};
const letters={};
for(const [sound,chars] of Object.entries({a:'aàâä',e:'éèêë',w:'ewœ',i:'iîïy',o:'oôö',u:'uûùü',
  b:'bpm',v:'fv',t:'tdnl',s:'szç',j:'j',k:'rkq',ks:'x'}))for(const c of chars)letters[c]=sound;
const words={est:'e',et:'e',es:'e',les:'te',des:'te',ces:'se',une:'ut',un:'e',je:'jw',ce:'sw',
  mes:'be',ses:'se',tes:'te',pas:'ba',dans:'ta',que:'kw',qui:'ki',ici:'isi',ville:'vit',il:'it'};
const digits=['zéro','un','deux','trois','quatre','cinq','six','sept','huit','neuf'];
function sequence(word){
  if(Object.hasOwn(words,word))return words[word];
  // A silent final e frees the preceding n or m in e.g. « bonne », « aime ».
  const freed=word.length>3&&/es?$/.test(word);
  if(word.length>3)word=word.replace(/(ers?|ez|et)$/,'é').replace(/es$|(?<!m)ent$|[estdxpz]$/,'');
  let out='';
  for(let i=0;i<word.length;){
    const c=word[i];
    let group;
    for(let n=Math.min(5,word.length-i);n>=2;n--){
      const k=word.slice(i,i+n),next=word[i+n];
      if(!Object.hasOwn(groups,k))continue;
      if(k==='gu'&&!/[eiyéèê]/.test(next??''))continue;
      if(/^[aeiou].*[nm]$/.test(k)&&(next?/[aeiouyéèêàâîôûnm]/.test(next):freed))continue;
      group=k;break;
    }
    const soft=/[eiyéèê]/.test(word[i+1]??'');
    out+=group?groups[group]:c==='c'?(soft?'s':'k'):c==='g'?(soft?'j':'k'):letters[c]??'';
    i+=group?.length??1;
  }
  return out;
}

function timing(text){
  const events=[];
  let duration=0;
  function add(name,span=shapes[name][0]/1000){
    if(name===events.at(-1)?.name)return;
    events.push({name,shape:shapes[name],mid:duration+span/2,span});
    duration+=span;
  }
  const normalized=String(text??'').normalize('NFC').toLowerCase().replace(/\d/g,d=>' '+digits[d]+' ');
  let pause=0;
  for(const [word] of normalized.matchAll(/[a-zà-öø-ÿœ]+|[,;:.!?…]+/g)){
    if(/^[,;:.!?…]/.test(word)){pause=/[.!?…]/.test(word) ? .24 : .145;continue;}
    const sounds=sequence(word);
    if(!sounds)continue;
    if(pause&&events.length)add(' ',pause);
    pause=0;
    for(const sound of sounds)add(sound);
  }
  // Web Speech's boundary callback passes the prefix before a word.
  // Include its final punctuation so the next word starts after the pause.
  if(pause&&events.length)add(' ',pause);
  return {events,duration};
}
export function speechDuration(text){return timing(text).duration;}

const unit=x=>MathUtils.clamp(Number.isFinite(x)?x:0,0,1);
const smooth=(a,b,x)=>MathUtils.smoothstep(x,a,b);

// Independent pulls let the tongue prepare a vowel behind closed lips.
// Seek by the utterance clock even when the actor is paused or time jumps.
function articulation(utterance,elapsed,duration,pose){
  pose.fill(0);
  const {events,duration:nominal}=utterance;
  const length=Number.isFinite(duration)&&duration>0?duration:nominal;
  if(!Number.isFinite(elapsed)||elapsed<=0||elapsed>=length||!nominal)return 0;
  const t=elapsed/length*nominal;
  let lo=0,hi=events.length;
  while(lo<hi){
    const m=(lo+hi)>>1;
    if(events[m].mid<t-.43)lo=m+1;else hi=m;
  }
  let lips=.16,tongue=.12,seal=0;
  for(let i=lo;i<events.length;i++){
    const {name,shape,mid,span}=events[i],d=mid-t;
    if(d>.43)break;
    const k=shape[1]*Math.exp(-((d/(span*.62))**2));
    lips+=k;
    for(let j=0;j<5;j++)pose[j]+=k*shape[j+2];
    if(shape.length>7){
      const q=shape[1]*Math.exp(-((d/(span*.55))**2));
      tongue+=q;
      for(let j=5;j<9;j++)pose[j]+=q*shape[j+2];
    }
    if(name==='b')seal=Math.max(seal,1-smooth(.02,.1,Math.abs(d)));
  }
  for(let j=0;j<9;j++)pose[j]/=j<5?lips:tongue;
  pose[9]=seal;
  const fade=Math.min(.04,.3*nominal);
  return smooth(0,fade,Math.min(t,nominal-t));
}

// Lead omits the independent tongue targets from portrait GLBs. Rebuild
// them on the tagged vertices only (People mouth::Matter::Tongue = 2).
// The jaw target already carries the teeth and tongue with the mandible.
// Keep the original mixer track width and source buffers intact.
function tongueRig(mesh,index){
  const source=mesh.geometry,kind=source?.attributes._kind,rest=source?.attributes.position;
  if(!kind||!rest)return;
  const ids=[],min=new Vector3(Infinity,Infinity,Infinity),max=min.clone().negate(),p=new Vector3();
  for(let i=0;i<kind.count;i++)if(kind.getX(i)===2){
    ids.push(i);
    p.fromBufferAttribute(rest,i);min.min(p);max.max(p);
  }
  const length=max.z-min.z;
  if(length<.01)return;
  const scale=MathUtils.clamp(length/.0615,.75,1.25);
  const centre=(min.x+max.x)/2;
  const geo=source.clone(),pos=geo.attributes.position,normal=geo.attributes.normal;
  const mandible=geo.morphAttributes.position?.[index];
  mesh.geometry=geo;
  // Metres, after the tongue.rs profile. A rise narrows the muscle, a
  // flattened vowel spreads it. Keep the root fixed for each articulation.
  const points=ids.map(i=>{
    const x=rest.getX(i)-centre,y=rest.getY(i),z=rest.getZ(i),t=(z-min.z)/length;
    const side=Math.min(1,(x/(.019*scale))**2);
    const top=.55+.45*smooth(min.y,max.y,y);
    const hump=(u,w)=>Math.exp(-(((t-u)/w)**2))*smooth(0,.14,t);
    const curl=smooth(.48,1,t),tip=curl*(.55+.45*curl);
    const blade=hump(.74,.27),back=hump(.36,.24),flat=hump(.66,.34);
    return {i,x:x+centre,y,z,
      tip:[-.24*x*tip,.0135*scale*tip*(.72+.28*top),-.0035*scale*tip*tip],
      blade:[.1*x*blade,.015*scale*blade*(1-.1*side)*top,.003*scale*smooth(.4,1,t)],
      back:[-.06*x*back,scale*(.0165*back*(1-.35*side)*top-.0012*smooth(.7,1,t)),-.0075*scale*smooth(.12,.8,t)],
      flat:[.07*x*flat,-.0036*scale*flat*top*(1-1.3*side),-.0022*scale*smooth(.5,1,t)]};
  });
  const triangles=[],indices=geo.index;
  if(normal)for(let i=0;i<(indices?.count??rest.count);i+=3){
    const a=indices?.getX(i)??i,b=indices?.getX(i+1)??i+1,c=indices?.getX(i+2)??i+2;
    if(kind.getX(a)===2&&kind.getX(b)===2&&kind.getX(c)===2)triangles.push(a,b,c);
  }
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),delta=new Vector3();
  const read=(point,i,jaw)=>{
    point.fromBufferAttribute(pos,i);
    if(mandible)point.addScaledVector(delta.fromBufferAttribute(mandible,i),jaw);
  };
  function light(jaw){
    for(const i of ids)normal.setXYZ(i,0,0,0);
    for(let j=0;j<triangles.length;j+=3){
      read(a,triangles[j],jaw);read(b,triangles[j+1],jaw);read(c,triangles[j+2],jaw);
      b.sub(a).cross(c.sub(a));
      for(let k=j;k<j+3;k++){
        const i=triangles[k];
        a.fromBufferAttribute(normal,i).add(b).toArray(normal.array,3*i);
      }
    }
    for(const i of ids){
      a.fromBufferAttribute(normal,i);
      if(a.lengthSq())a.normalize();else a.fromBufferAttribute(source.attributes.normal,i);
      normal.setXYZ(i,a.x,a.y,a.z);
    }
    normal.needsUpdate=true;
  }
  let changed=false;
  function restore(){
    if(!changed)return;
    for(const i of ids){
      pos.copyAt(i,rest,i);
      if(normal)normal.copyAt(i,source.attributes.normal,i);
    }
    pos.needsUpdate=true;
    if(normal)normal.needsUpdate=true;
    changed=false;
  }
  function update(pose,amount,jaw){
    if(!amount)return;
    // Compensate for descent of the jaw while the tongue approaches
    // the alveolar ridge, hard palate or velum, as in tongue::reach.
    const tip=amount*pose[5]*(1+jaw*.029/.0135),blade=amount*pose[6]*(1+jaw*.55*.0215/.015);
    const back=amount*pose[7]*(1+jaw*.5*.0095/.0165),flat=amount*pose[8];
    const offset=(v,k)=>tip*v.tip[k]+blade*v.blade[k]+back*v.back[k]+flat*v.flat[k];
    for(const v of points)pos.setXYZ(v.i,v.x+offset(v,0),v.y+offset(v,1),v.z+offset(v,2));
    pos.needsUpdate=true;
    if(normal&&triangles.length)light(jaw);
    changed=true;
  }
  return {update,restore,dispose(){mesh.geometry=source;geo.dispose();}};
}

const names=['jaw-open','mouth-close','mouth-round','mouth-smile','mouth-frown',
  'press','stretch','lift','smirk','sneer'];
export function createSpeech(root,clips=[]){
  const rigs=[],pose=new Float64Array(10);
  const clip=clips.find(c=>c.name==='rest');
  const rest=clip?.tracks.find(t=>t.name.endsWith('.morphTargetInfluences'))?.createInterpolant();
  let face;
  root.traverse(mesh=>{
    const dictionary=mesh.morphTargetDictionary,weights=mesh.morphTargetInfluences;
    if(!weights||dictionary?.['jaw-open']===undefined)return;
    if(mesh.material?.name==='face')face=mesh;
    const indices=names.map(n=>dictionary[n]);
    const tongue=mesh.material?.name==='mouth'?tongueRig(mesh,indices[0]):undefined;
    rigs.push({indices,weights,raw:new Float64Array(names.length),tongue});
  });
  let active=false,phrase,utterance;
  // Three may skip a mixer write on a held expression. Return exactly
  // the authored values first, without touching brows, lids or gaze.
  function restore(){
    if(!active)return;
    for(const {weights,indices,raw,tongue} of rigs){
      for(let j=0;j<indices.length;j++)if(indices[j]!==undefined)weights[indices[j]]=raw[j];
      tongue?.restore();
    }
    active=false;
  }
  function update(seconds,{jaw=0,text='',elapsed=0,duration=0}={}){
    restore();
    if(phrase!==text){phrase=text;utterance=timing(text);}
    const amount=articulation(utterance,elapsed,duration,pose),open=unit(jaw);
    if(!amount&&!open)return;
    active=true;
    const idle=amount&&rest?rest.evaluate(seconds%(clip.duration||1)):null;
    // Keep the entire mouth rig on one set of closure parameters.
    // The reduced rig combines a nose sneer with the brow, so needs
    // extra compensation to meet the lips on a bilabial.
    const facial=face?.morphTargetDictionary;
    const down=face?.morphTargetInfluences[facial['brow-down']]??0;
    const cheek=face?.morphTargetInfluences[facial.cheek]??0;
    const detailed=facial?.sneer!==undefined;
    for(const {weights,indices,raw,tongue} of rigs){
      for(let j=0;j<indices.length;j++)raw[j]=weights[indices[j]]??0;
      const seal=amount*pose[9],round=amount*pose[2];
      const expression=Math.max(0,raw[0]-(idle?.[indices[0]]??0));
      const base=raw[0]*(1-amount)+amount*(pose[0]+.35*expression);
      const gape=unit(base+(1-base)*open)*(1-seal)+.035*seal;
      const frown=unit(raw[4]+amount*pose[4])*(1-.65*round)*(1-.8*seal);
      const contact=.026+(detailed?.009*cheek:.086*down)-.004*frown;
      // The teeth and lips follow the same jaw. Relax competing lip
      // gestures through vowels and release them fully on p, b and m.
      const keep=(1-.58*amount)*(1-seal)*(1-open);
      const values=[gape,
        unit((raw[1]*(1-amount)+amount*pose[1])*(1-open)*(1-seal)+contact*seal),
        unit(raw[2]*(1-amount)+round)*(1-seal),
        unit(raw[3]+amount*pose[3])*(1-.75*round)*(1-.9*seal),
        frown,raw[5]*keep,raw[6]*keep,raw[7]*keep,raw[8]*keep,
        (raw[9]+.5*down)*keep-.5*down];
      for(let j=0;j<indices.length;j++)if(indices[j]!==undefined)weights[indices[j]]=values[j];
      tongue?.update(pose,amount,gape);
    }
  }
  return {restore,update,dispose(){restore();for(const rig of rigs)rig.tongue?.dispose();rigs.length=0;}};
}
