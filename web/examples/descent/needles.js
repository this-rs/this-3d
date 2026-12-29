// The twig of a conifer, needle by needle, in space. One texel of its
// picture is the unit: x to the side, y along the twig, z up. The model
// near the eye and the two pictures of it, from above and from the side,
// are of these same needles.
//
// A shoot of a spruce is a round brush: as wide at its end as at its
// foot, and blunt. Its needles leave the wood at one angle all along.
// The numbers are measured ones. Spruce: 13 to 31 needles on a
// centimetre of shoot, a brush 2.2 to 3.1 cm wide, needles about as thick
// as they are wide (Stenberg 1999, Pokorny 2004). Scots pine: 7.8 pairs
// on a centimetre, most of them 30 to 50 mm long (Silva Fennica). A
// millimetre is 1.2.
const tau=2*Math.PI;
const mix=(a,b,t)=>a+(b-a)*t;
// Light seldom gets down to the foot of a needle, between the others: its
// tissue is written lower there, and `needleDepth` reads it.
const shade=.60;

const habits={
  // `crowd`: needles (or pairs of them) by unit of shoot. `lean`: between
  // a needle and its shoot. `year`: what a twig grows in one. `keeps`:
  // for how many years a needle stays.
  spruce:{crowd:1.5,length:19,spare:3.4,lean:.97,half:.60,year:92,keeps:6,pair:0,wood:[1.65,1.0]},
  pine:{crowd:.68,length:52,spare:13,lean:.62,half:.74,year:150,keeps:3,pair:.16,wood:[2.9,1.9]},
};

// `end` is where the twig ends, `centre` where its axis is. No part of it
// is further than `reach` to the side.
export function needledTwig(name,{centre,end,reach,hang,rand}){
  const habit=habits[name],shoots=[],needles=[],wood=[];
  const spread=()=>rand()-.5;

  // A shoot is bent forward: it leaves at `from` to its bearer and ends
  // closer to the direction of that one.
  function shoot(foot,heading,l,from,to,tilt,node,old){
    const points=[],steps=Math.max(2,Math.round(l/24));
    let [x,y,z]=foot;
    points.push([x,y,z]);
    for(let i=0;i<steps;i++){
      const a=heading+mix(from,to,(i+.5)/steps),step=l/steps;
      const flat=Math.cos(tilt);
      x+=Math.sin(a)*flat*step;
      y+=Math.cos(a)*flat*step;
      // It hangs, the more so the further it is out.
      z=-hang*Math.abs(x-centre)+Math.sin(tilt)*step*(i+1);
      points.push([x,y,z]);
    }
    const s={points,l,node,old};
    shoots.push(s);
    return s;
  }
  function at({points},t){
    const k=Math.min(points.length-2,Math.floor(t*(points.length-1))),f=t*(points.length-1)-k;
    const a=points[k],b=points[k+1],d=b.map((v,i)=>v-a[i]),n=Math.hypot(...d);
    return {p:a.map((v,i)=>v+d[i]*f),d:d.map(v=>v/n)};
  }
  const main={points:[[centre,1,0],[centre,end,0]],l:end-1,node:null,old:0};
  shoots.push(main);
  if(name==='spruce'){
    // A pair of strong laterals under the bud of each year, weaker ones
    // between, and side shoots on what is three years old.
    for(let k=1;end-habit.year*k>24;k++){
      const strong=Math.min(54+40*(k-1),168);
      for(const [behind,share] of [[0,1],[.02,1],[.30,.60],[.44,.66],[.62,.56],[.78,.62]]){
        const y=end-habit.year*(k+behind)+7*spread();
        if(y<10)continue;
        const side=shoots.length%2?1:-1,from=1.12+.18*spread();
        let l=strong*share*(.84+.32*rand());
        l=Math.max(20,Math.min(l,(reach-15)/Math.sin(from-.12)));
        const lateral=shoot([centre,y,0],0,l,side*from,side*(from-.30),.42*spread(),y,k-1);
        if(l>76)for(const t of [.34,.52,.70])if(rand()<.84){
          const {p,d}=at(lateral,t),on=rand()<.5?1:-1;
          shoot(p,Math.atan2(d[0],d[1]),l*(.42-.24*t)*(.8+.4*rand()),on*.92,on*.62,.36*spread(),y,Math.max(0,k-2));
        }
      }
    }
  }
  for(const s of shoots){
    const n=Math.round(s.l*habit.crowd),phase=tau*rand(),tone=.33+.13*rand();
    for(let i=0;i<n;i++){
      const t=(i+rand())/n,back=s===main?(1-t)*s.l/habit.year:s.old*.5+(1-t);
      // What is old has lost its needles, a few each year at first.
      if(rand()>1.25-back/habit.keeps*.62||s!==main&&t*s.l<3)continue;
      const {p,d}=at(s,t);
      // Around the shoot by the golden angle, and from below to its sides.
      let round=phase+i*2.39996+.5*spread();
      let up=Math.sin(round);
      const across=Math.cos(round)<0?-1:1;
      if(name==='spruce'&&up<-.25)up=-.25-.45*(rand()*Math.abs(up+.25));
      const out=across*Math.sqrt(1-up*up);
      const flat=Math.hypot(d[0],d[1])||1,u=[d[1]/flat,-d[0]/flat,0];
      const v=[u[1]*d[2],-u[0]*d[2],u[0]*d[1]-u[1]*d[0]];
      // Those above lie closer to the shoot. The last ones close over the bud.
      const last=Math.max(0,1-(1-t)*s.l/16);
      const lean=(habit.lean+.24*spread()-.20*Math.max(0,up))*(1-.55*last);
      const long=(habit.length+2*habit.spare*spread())*(1-.12*last);
      const c=Math.cos(lean),sn=Math.sin(lean);
      const go=d.map((a,j)=>a*c+(u[j]*out-v[j]*up)*sn);
      // Those of the year are paler than the older ones.
      const pigment=tone+.10*spread()+.06*t+(back<.9?.09:0);
      const node=s.node??p[1];
      for(const side of habit.pair?[-1,1]:[0]){
        const w=habit.pair*side,to=go.map((a,j)=>a+w*(u[j]*up+v[j]*out));
        const m=Math.hypot(...to);
        needles.push({p,d:to.map(a=>a/m),out:u.map((a,j)=>a*out-v[j]*up),l:long*(side?1+.12*spread():1),w:habit.half*(.88+.24*rand()),node,pigment:pigment+.03*side,bend:-out*long*.10,turn:tau*rand()});
      }
    }
    const thin=s===main?1:.72;
    // The twig itself is cut where a stretch of it can end.
    const line=s===main?Array.from({length:39},(_,i)=>[centre,mix(1,end,i/38),0]):s.points,m=line.length-1;
    for(let i=0;i<m;i++)wood.push({a:line[i],b:line[i+1],node:s.node??.5*(line[i][1]+line[i+1][1]),
      w:thin*mix(habit.wood[0],habit.wood[1],i/m),r:thin*mix(habit.wood[0],habit.wood[1],(i+1)/m)});
    // The buds of next year, in their brown scales.
    const {p,d}=at(s,1);
    const long=name==='pine'?13:6,thick=name==='pine'?3.2:1.75,on=t=>p.map((v,i)=>v+d[i]*long*t);
    if(s===main||s.l>40)for(const [a,b,w,r] of [[0,.42,.55,1],[.42,1,1,.12]])
      wood.push({a:on(a),b:on(b),w:thick*w,r:thick*r,node:s.node??p[1]-1,bud:true});
  }
  return {needles,wood};
}

// What of it is seen along z (`flat`), or from its side with up to the
// right, painted from the back to the front.
export function paintNeedles(brush,{needles,wood},{centre,middle,side=false}){
  const project=side?p=>[middle+p[2],p[1],p[0]-centre]:p=>[middle+p[0]-centre,p[1],p[2]];
  const all=[],round=.72;
  for(const n of needles){
    const tip=n.p.map((v,i)=>v+n.d[i]*n.l);
    all.push({a:project(n.p),b:project(tip),w:n.w,r:.42*n.w,m:n.pigment,bend:side?0:n.bend,roll:Math.sin(n.turn)*.9,
      facing:[round*n.out[side?2:0],round*n.out[1]]});
  }
  for(const w of wood)all.push({a:project(w.a),b:project(w.b),w:w.w,r:w.r,m:w.bud?.03:.08,bend:0,roll:0,wood:1});
  // Half of what stands around a shoot is in front of its wood.
  for(const s of all)s.z=s.wood?.5*(s.a[2]+s.b[2]):.7*s.a[2]+.3*s.b[2]+(s.b[2]>s.a[2]?.5:-.5);
  all.sort((s,t)=>s.z-t.z);
  for(const {a,b,w,r,m,bend,roll,facing} of all){
    const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
    if(l<1.5)continue;
    brush.shaft(a[0],a[1],Math.atan2(dy,dx),l,w,r,bend*l/40,m,roll,facing?shade:.86,facing);
  }
}

// The same for the eye that is near. A needle is a strip that turns on
// its way: as wide from everywhere, and not a blade.
export function modelNeedles({needles,wood},{centre,end,scale}){
  const strips=needles.length,bars=wood.length;
  const count=4*strips+6*bars;
  const position=new Float32Array(3*count),organ=new Float32Array(4*count),node=new Float32Array(count);
  const index=new Uint16Array(6*strips+18*bars);
  let k=0,f=0;
  function frame(d){
    const flat=Math.hypot(d[0],d[1]);
    const u=flat>.05?[d[1]/flat,-d[0]/flat,0]:[1,0,0];
    return [u,[d[1]*u[2]-d[2]*u[1],d[2]*u[0]-d[0]*u[2],d[0]*u[1]-d[1]*u[0]]];
  }
  function vertex(p,type,x,y,tone,at){
    position.set([(p[0]-centre)/scale,(p[1]-end)/scale,p[2]/scale],3*k);
    organ.set([type,x,y,tone],4*k);
    node[k]=(Math.min(at,end-.5)-end)/scale;
    return k++;
  }
  for(const w of wood){
    const d=w.b.map((v,i)=>v-w.a[i]),n=Math.hypot(...d),[u,v]=frame(d.map(a=>a/n)),first=k;
    for(let i=0;i<3;i++){
      const c=Math.cos(tau*i/3),s=Math.sin(tau*i/3),side=u.map((a,j)=>a*c+v[j]*s);
      vertex(w.a.map((a,j)=>a+side[j]*w.w),-1,0,0,w.bud?.52:.78+.14*s,w.node);
      vertex(w.b.map((a,j)=>a+side[j]*w.r),-1,0,1,w.bud?.56:.82+.14*s,w.node);
    }
    for(let i=0;i<3;i++){
      const a=first+2*i,b=first+2*((i+1)%3);
      index.set([a,b,a+1,b,b+1,a+1],f);f+=6;
    }
  }
  for(const n of needles){
    const [u,v]=frame(n.d),first=k;
    for(const [t,wide,turn] of [[0,1,n.turn],[1,.42,n.turn+1.05]]){
      const c=Math.cos(turn),s=Math.sin(turn);
      for(const sign of [-1,1])
        vertex(n.p.map((a,j)=>a+n.d[j]*n.l*t+(u[j]*c+v[j]*s)*n.w*wide*sign),0,sign,t,n.pigment*mix(shade,1,t)+.03*sign,n.node);
    }
    index.set([first,first+1,first+2,first+1,first+3,first+2],f);f+=6;
  }
  return {position,node,organ,index};
}
