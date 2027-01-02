// Distinct geology-inspired authored geometry; not geological formation or measured samples.
const TAU=2*Math.PI, R=x=>Math.round(x*1e6)/1e6;
function h(x,y,s){let a=(Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca6b)^Math.imul(s,0xc2b2ae35))>>>0;a=(a^(a>>>16))>>>0;a=Math.imul(a,0x7feb352d)>>>0;a=(a^(a>>>15))>>>0;a=Math.imul(a,0x846ca68b)>>>0;return ((a^(a>>>16))>>>0)/4294967296}
function noise(x,z,scale,seed){let u=x*scale,v=z*scale,i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;a=a*a*(3-2*a);b=b*b*(3-2*b);return (h(i,j,seed)*(1-a)+h(i+1,j,seed)*a)*(1-b)+(h(i,j+1,seed)*(1-a)+h(i+1,j+1,seed)*a)*b}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function finish(mesh,verify){try{verify(mesh,true)}catch(e){if(!String(e).includes("topology"))throw e;for(let i=0;i<mesh.indices.length;i+=3)[mesh.indices[i+1],mesh.indices[i+2]]=[mesh.indices[i+2],mesh.indices[i+1]];verify(mesh,true)}return mesh}
function polishedMarble(verify){let p=[],idx=[],rings=[],n=48;
for(let [halfX,halfZ,rad,y] of [[.0125,.0095,.0013,0],[.013,.01,.0018,.0006],[.013,.01,.0018,.0048],[.01285,.00985,.00165,.00505],[.0125,.0095,.0013,.00525]]){let ring=[];for(let q=0;q<4;q++){let cx=(q===0||q===3?1:-1)*(halfX-rad),cz=(q<2?1:-1)*(halfZ-rad);for(let i=0;i<n/4;i++){let a=q*Math.PI/2+i/(n/4-1)*Math.PI/2;ring.push(p.length/3);p.push(R(cx+rad*Math.cos(a)),R(y),R(cz+rad*Math.sin(a)))}}rings.push(ring)}let bottom=p.length/3;p.push(0,0,0);let top=p.length/3;p.push(0,.00525,0);
for(let i=0;i<n;i++){let j=(i+1)%n;idx.push(bottom,rings[0][i],rings[0][j],top,rings.at(-1)[j],rings.at(-1)[i]);for(let k=0;k<rings.length-1;k++){let a=rings[k][i],b=rings[k][j],c=rings[k+1][i],d=rings[k+1][j];idx.push(a,c,b,b,c,d)}}return finish({positions:p,indices:idx},verify)}
function fragment(kind,verify){let n=64,nr=30,p=[],colors=[],idx=[],rings=[];let seed={limestone:1581,chalk:2937,flint:4381}[kind],pitCount=kind==="limestone"?28:kind==="chalk"?75:0,pits=[];
for(let i=0;i<pitCount;i++){let x=.026*(h(i,1,seed)-.5),z=.020*(h(i,2,seed)-.5),r=(kind==="limestone"?.00032:.00015)+(kind==="limestone"?.00080:.00038)*h(i,3,seed),depth=(kind==="limestone"?.00013:.00005)+(kind==="limestone"?.00040:.00012)*h(i,4,seed);pits.push([x,z,r,depth])}
function shape(a){let jag=(h(Math.floor(a*17/TAU),4,seed)-.5);if(kind==="flint")return .88+.16*Math.cos(3*a+.4)+.09*Math.cos(5*a-1)+.09*jag;return 1+.08*Math.sin(5*a+.6)+.05*Math.cos(9*a-.3)+.075*jag}
function field(x,z,t){let coarse=noise(x,z,230,seed),fine=noise(x,z,1700,seed+1),med=noise(x,z,710,seed+3),d=0;
for(let [px,pz,r,depth] of pits){let q=((x-px)**2+(z-pz)**2)/(r*r);if(q<9)d+=depth*Math.exp(-q*2)}
if(kind==="flint"){let ra=Math.hypot(x+.008,z-.002),rb=Math.hypot(x-.009,z+.004),curveA=Math.max(0,1-(ra/.022)**2),curveB=Math.max(0,1-(rb/.018)**2),scallop=.00011*Math.cos(ra*1400)*curveA;let y=.0047+.0015*curveA+.0008*curveB+scallop+.0003*x/.013;let rind=clamp((t-.91)*11,0,1),shade=.84+.16*coarse;return [y,[.095*shade+.33*rind,.084*shade+.31*rind,.073*shade+.28*rind]]}
let y=(kind==="chalk"?.0062:.0045)+(kind==="chalk"?.00037:.0006)*(coarse-.5)+(kind==="chalk"?.00025:.00022)*(med-.5)+(kind==="chalk"?.00019:.00010)*(fine-.5)-d+.0003*z/.010;
let shade=clamp(.90+.10*med+.09*fine-(kind==="chalk"?90:290)*d,.65,1);
let base=kind==="chalk"?[.89,.88,.84]:[.67,.61,.49];return [y,base.map(x=>R(x*shade))]}
function at(x,z,t){let [y,c]=field(x,z,t);let i=p.length/3;p.push(R(x),R(y),R(z));colors.push(...c.map(R));return i}
rings.push([at(0,0,0)]);for(let j=1;j<=nr;j++){let t=j/nr,row=[];for(let i=0;i<n;i++){let a=TAU*i/n,rad=shape(a),x=.013*t*rad*Math.cos(a),z=.01*t*rad*Math.sin(a);row.push(at(x,z,t))}rings.push(row)}
for(let j=0;j<nr;j++){let a=rings[j],b=rings[j+1];for(let i=0;i<n;i++){let k=(i+1)%n;if(a.length===1)idx.push(a[0],b[i],b[k]);else idx.push(a[i],b[i],a[k],a[k],b[i],b[k])}}
let rim=rings.at(-1),lower=[];for(let i=0;i<n;i++){let q=rim[i],a=TAU*i/n,rad=kind==="flint"?.83:.90+.07*h(i,6,seed);lower.push(p.length/3);p.push(R(p[3*q]*rad),0,R(p[3*q+2]*rad));let c=colors.slice(3*q,3*q+3);colors.push(...c.map(x=>R(x*(kind==="chalk"?.995:.91))))}let center=p.length/3;p.push(0,0,0);colors.push(...(kind==="chalk"?[.84,.83,.80]:kind==="flint"?[.11,.1,.09]:[.51,.46,.38]));
for(let i=0;i<n;i++){let j=(i+1)%n;idx.push(rim[i],lower[i],rim[j],rim[j],lower[i],lower[j],center,lower[j],lower[i])}
return finish({positions:p,colors,indices:idx},verify)}
function scenes(studio,verify){let r={},proof={};let pbr={
marble:{id:"marble",baseColor:[1,1,1],metallic:0,roughness:.20,ior:1.55,baseColorTexture:"marble-veins",mapping:"triplanar",mappingScale:50},
limestone:{id:"limestone",baseColor:[1,1,1],metallic:0,roughness:.82,ior:1.55,vertexColors:true},
flint:{id:"flint",baseColor:[1,1,1],metallic:0,roughness:.31,ior:1.54,vertexColors:true},
chalk:{id:"chalk",baseColor:[1,1,1],metallic:0,roughness:.96,ior:1.55,vertexColors:true}};
for(let name of ["marble","limestone","flint","chalk"]){let mesh=name==="marble"?polishedMarble(verify):fragment(name,verify);let d=JSON.parse(JSON.stringify(studio));d.materials.push(pbr[name]);if(name==="marble")d.textures=[{id:"marble-veins",kind:"procedural",procedural:{type:"marble",scale:5,seed:1881,octaves:4,turbulence:1.6,colorA:[.38,.35,.32],colorB:[.89,.88,.84]}}];d.nodes.push({id:name,material:name,mesh,castsShadow:true,receivesShadow:true});let s=JSON.stringify(d);if(s.length>524288)throw Error("scene limit");proof[name]={...verify(mesh,true),jsonBytes:s.length};r[name]=s}return {scenes:r,proof}}
return {scenes};
