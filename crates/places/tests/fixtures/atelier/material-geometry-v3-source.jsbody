// Deterministic authored SceneV2 geometry. No pixel generator, no renderer.
// All quantities metres; microgeometry authored for a synthetic coupon, not measured.
const TAU=2*Math.PI;
const round=x=>Math.round(x*1e6)/1e6;
const mod=(a,n)=>((a%n)+n)%n;
function hash(a,b,c){let h=(Math.imul(a,0x9e3779b1)^Math.imul(b,0x85ebca6b)^Math.imul(c,0xc2b2ae35))>>>0;h=(h^(h>>>16))>>>0;h=Math.imul(h,0x7feb352d)>>>0;h=(h^(h>>>15))>>>0;h=Math.imul(h,0x846ca68b)>>>0;return (h^(h>>>16))>>>0;}
function unit(a,b,c){return hash(a,b,c)/4294967296;}
function voronoi(u,v,n,jitter,seed){let x=u*n,y=v*n,ix=Math.floor(x),iy=Math.floor(y),best=Infinity;for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){let cx=ix+i,cy=iy+j,px=mod(cx,n),py=mod(cy,n),dx=cx+.5+(unit(px,py,seed)-.5)*jitter-x,dy=cy+.5+(unit(px,py,(seed+7919)>>>0)-.5)*jitter-y;best=Math.min(best,dx*dx+dy*dy)}return Math.min(1,Math.sqrt(best)*1.2)}
function xyz(mesh,i){return mesh.positions.slice(i*3,i*3+3)}
function verify(mesh,closed){let p=mesh.positions,ii=mesh.indices,edges=new Map(),volume=0,minArea=Infinity;
if(p.length%3||ii.length%3||p.some(x=>!Number.isFinite(x)))throw Error("bad array");if(mesh.uvs&&mesh.uvs.length!==p.length/3*2)throw Error("uv");
if(mesh.colors&&(mesh.colors.length!==p.length||mesh.colors.some(x=>x<0||x>1)))throw Error("colors");
for(let k=0;k<ii.length;k+=3){let ids=ii.slice(k,k+3);if(ids.some(i=>!Number.isInteger(i)||i<0||i>=p.length/3))throw Error("index");
let [a,b,c]=ids.map(i=>xyz(mesh,i)),u=b.map((x,j)=>x-a[j]),v=c.map((x,j)=>x-a[j]),cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
let area=Math.hypot(...cross)/2;if(area<=0)throw Error("degenerate "+k);minArea=Math.min(area,minArea);
volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
for(let j=0;j<3;j++){let i=ids[j],l=ids[(j+1)%3],key=Math.min(i,l)+":"+Math.max(i,l);let e=edges.get(key)??[0,0];e[0]++;e[1]+=i<l?1:-1;edges.set(key,e)}}
let boundary=0,invalid=0;for(let [n,o] of edges.values()){if(n===1)boundary++;else if(n!==2||o!==0)invalid++}
if(invalid||closed&&(boundary||volume<=0))throw Error("topology "+JSON.stringify({boundary,invalid,volume}));
return {vertices:p.length/3,triangles:ii.length/3,boundary,invalid,volume,minimumArea_m2:minArea,bounds:[0,1,2].map(j=>{let a=p.filter((_,k)=>k%3===j);return [Math.min(...a),Math.max(...a)]})}}
function stone(){let n=36,s=n+1,p=[],uv=[],idx=[],boundary=[],seed=917,grain=8,jitter=.83;
for(let k=0;k<=n;k++)for(let i=0;i<=n;i++){let u=i/n,v=k/n;let x=(u-.5)*.026,z=(v-.5)*.021;let ex=1-.065*Math.pow(Math.sin(Math.PI*v),4)*(u<.5?1:.6)+.025*Math.sin(TAU*v*3)*Math.pow(2*Math.abs(u-.5),4);
let ez=1-.06*Math.pow(Math.sin(Math.PI*u),4)*(v<.5?.7:1)+.022*Math.cos(TAU*u*2)*Math.pow(2*Math.abs(v-.5),4);
let value=voronoi(u,v,grain,jitter,seed),y=.004+.0008*value+.00028*Math.sin(TAU*(u+v)*1.6)+.00013*Math.cos(TAU*(u-v)*3.2);
p.push(round(x*ex),round(y),round(z*ez));uv.push(round(u),round(v))}
for(let k=0;k<n;k++)for(let i=0;i<n;i++){let a=k*s+i;idx.push(a,a+s,a+1,a+1,a+s,a+s+1)}
for(let k=0;k<n;k++)boundary.push(k*s);for(let i=0;i<n;i++)boundary.push(n*s+i);for(let k=n;k>0;k--)boundary.push(k*s+n);for(let i=n;i>0;i--)boundary.push(i);
let start=p.length/3;for(let b of boundary){let [x,y,z]=xyz({positions:p},b);p.push(round(x*.97),0,round(z*.97));uv.push(uv[2*b],uv[2*b+1])}let center=p.length/3;p.push(0,0,0);uv.push(.5,.5);
for(let k=0;k<boundary.length;k++){let j=(k+1)%boundary.length,a=boundary[k],b=boundary[j],A=start+k,B=start+j;idx.push(b,a,A,b,A,B,center,B,A)}
return {positions:p,uvs:uv,indices:idx}}
function lathe(profile,segments,ribs){let p=[],idx=[],rings=[];
for(let j=0;j<profile.length;j++){let [r,y]=profile[j];if(r===0){rings.push([p.length/3]);p.push(0,round(y),0);continue}
let row=[];for(let i=0;i<segments;i++){let a=TAU*i/segments,rr=r+ribs(r,y,a);row.push(p.length/3);p.push(round(rr*Math.cos(a)),round(y),round(rr*Math.sin(a)))}rings.push(row)}
for(let j=0;j<rings.length-1;j++){let a=rings[j],b=rings[j+1];for(let i=0;i<segments;i++){let k=(i+1)%segments;if(a.length===1){idx.push(a[0],b[i],b[k])}else if(b.length===1){idx.push(a[i],b[0],a[k])}else idx.push(a[i],b[i],a[k],a[k],b[i],b[k])}}
let m={positions:p,indices:idx};try{verify(m,true)}catch(e){if(!String(e).includes("topology"))throw e;for(let i=0;i<idx.length;i+=3)[idx[i+1],idx[i+2]]=[idx[i+2],idx[i+1]];verify(m,true)}return m}
function ceramic(){let profile=[[0,0],[.004,0],[.0048,.00005],[.0052,.00035],[.0053,.001],[.0063,.00135],[.0075,.002],[.0085,.0031],[.0091,.0046],[.0096,.0065],[.0095,.0085],[.0091,.0103],[.0086,.012],[.0083,.0136],[.0084,.0141],[.0085,.0145],[.0083,.0148],[.008,.0149],[.0077,.0146],[.0076,.0141],[.00755,.0135],[.0077,.012],[.00805,.0103],[.00835,.0085],[.0084,.0066],[.008,.0049],[.0074,.0036],[.0067,.0025],[.0054,.002],[.003,.0019],[0,.0019]];
return lathe(profile,72,(r,y,a)=>Math.min(.00008,r*.02)*Math.sin(3*a+50*y)*(Math.sin(Math.PI*y/.0149)**2))}
function cloth(){let n=68,s=n+1,p=[],idx=[],colors=[];
for(let k=0;k<=n;k++)for(let i=0;i<=n;i++){let x=(i/n-.5)*.028,z=(k/n-.5)*.028,r=Math.hypot(x,z),a=Math.atan2(z,x);
let q=Math.max(0,Math.min(1,(r-.0065)/.0135)),f=q*q*(3-2*q);let drop=Math.max(0,r-.0065)*.66;
let drape=.01025-drop+f*.00105*(Math.sin(9*a+.45)+.25*Math.sin(13*a-1.5));
let t=Math.cos(TAU*x/.0016)*Math.cos(TAU*z/.0016),y=Math.max(.0005,drape)+.000065*t;
p.push(round(x),round(y),round(z));let w=.91+.075*t;colors.push(round(.91*w),round(.96*w),round(w))}
for(let k=0;k<n;k++)for(let i=0;i<n;i++){let a=k*s+i;idx.push(a,a+s,a+1,a+1,a+s,a+s+1)}
return {positions:p,colors,indices:idx}}
function pmma(){let profile=[[0,0],[.008,0],[.009,0],[.0097,.00025],[.0103,.0009],[.0106,.0017],[.0107,.0028],[.0107,.0042],[.0106,.0056],[.0103,.0065],[.0096,.00715],[.0088,.0075],[.0077,.00765],[.0068,.0078],[.0055,.00805],[.004,.0082],[0,.0083]];
return lathe(profile,96,(r,y,a)=>{let envelope=Math.max(0,Math.min(1,(r-.0082)/.0024,(y-.0005)/.0012,(.0074-y)/.0012));return -.00048*envelope*(.5+.5*Math.cos(24*a))})}
function makeStudio(studio){let scenes={},proof={};let material=(id,m)=>({id,metallic:0,...m});let node=(id,mesh)=>({id,material:id,mesh,castsShadow:true,receivesShadow:true});
let base=JSON.parse(JSON.stringify(studio));
let specs=[
["stone",stone(),true,material("stone",{baseColor:[1,1,1],roughness:.9,ior:1.55,baseColorTexture:"mineral-grains",mapping:"uv"}),[{id:"mineral-grains",kind:"procedural",procedural:{type:"voronoi",scale:8,seed:917,jitter:.83,colorA:[.13,.105,.08],colorB:[.49,.44,.36]}}],[]],
["ceramic",ceramic(),true,material("ceramic",{baseColor:[.72,.83,.80],roughness:.27,ior:1.5,clearcoat:.65,clearcoatRoughness:.16,baseColorTexture:"glaze-mottle",mapping:"triplanar",mappingScale:48}),[{id:"glaze-mottle",kind:"procedural",procedural:{type:"noise",scale:8,seed:3999,octaves:3,colorA:[.72,.78,.70],colorB:[.98,.97,.94]}}],[]],
["cloth",cloth(),false,material("cloth",{baseColor:[.17,.29,.45],roughness:.90,ior:1.45,doubleSided:true,vertexColors:true,sheen:.65,sheenColor:[.60,.70,.85],sheenRoughness:.8}),[],[{id:"cloth-support",material:"support",position:[0,.005,0],scale:[.65,1,.65],primitive:{kind:"cylinder",radius:.01,height:.01},castsShadow:true,receivesShadow:true}]],
["pmma",pmma(),true,material("pmma",{baseColor:[.93,.62,.20],roughness:.09,ior:1.491,transmission:.94,thickness:.0083,attenuationColor:[.91,.54,.18],attenuationDistance:.012}),[],[]]
];
for(let [name,mesh,closed,mat,textures,nodes] of specs){let d=JSON.parse(JSON.stringify(base));d.materials.push(mat);d.nodes.push(...nodes,node(name,mesh));if(textures.length)d.textures=textures;let s=JSON.stringify(d);if(s.length>524288)throw Error("document too large "+name+" "+s.length);proof[name]={...verify(mesh,closed),jsonBytes:s.length};scenes[name]=s}
return {scenes,proof}}
return {makeStudio,verify,stone,ceramic,cloth,pmma};
