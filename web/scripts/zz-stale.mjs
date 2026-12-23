import {createServer} from 'node:http';
import {openEngine} from './support/engines.mjs';
const page=`<!doctype html><canvas id=c width=256 height=256></canvas><pre id=result>ready</pre><script>
window.probe=({finish,extra,sameVao,query,aa})=>{
  const gl=document.createElement('canvas').getContext('webgl2',{antialias:aa});gl.canvas.width=gl.canvas.height=256;gl.viewport(0,0,256,256);
  const sh=(t,s)=>{const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);return x;};
  const p=gl.createProgram();gl.attachShader(p,sh(gl.VERTEX_SHADER,'#version 300 es\\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,'#version 300 es\\nprecision highp float;out vec4 o;void main(){o=vec4(1.);}'));gl.linkProgram(p);gl.useProgram(p);
  const quad=s=>new Float32Array([-s,-s,s,-s,s,s,-s,-s,s,s,-s,s]);
  const make=s=>{const v=gl.createVertexArray(),b=gl.createBuffer();gl.bindVertexArray(v);gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,quad(s),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);return {v,b};};
  const one=make(1), two=make(.1), px=new Uint8Array(4*65536);
  const draw=v=>{gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.bindVertexArray(v);gl.drawArrays(gl.TRIANGLES,0,6);};
  const read=()=>{gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,px);let n=0;for(let i=0;i<65536;i++)if(px[4*i]===255)n++;return n;};
  const out=[];
  draw(one.v);out.push(read());
  for(const s of [.5,.25,.75]){
    draw(one.v);draw(two.v);
    if(finish)gl.finish();
    gl.bindVertexArray(sameVao?one.v:two.v);
    gl.bindBuffer(gl.ARRAY_BUFFER,one.b);gl.bufferSubData(gl.ARRAY_BUFFER,0,quad(s));
    if(extra)gl.bindVertexArray(null);
    draw(one.v);const a=read();draw(one.v);const b=read();out.push([Math.round(65536*s*s),a,b]);
  }
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  return {out,renderer:gl.getParameter(info.UNMASKED_RENDERER_WEBGL)};
};</script>`;
const server=createServer((_,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end(page));await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await openEngine('blink',{headless:true});await browser.goto('http://127.0.0.1:'+server.address().port);
console.log(browser.version);
for(const o of [{},{finish:true},{extra:true},{sameVao:true},{aa:true}])console.log(JSON.stringify(o),JSON.stringify(await browser.evaluate(o=>window.probe(o),{aa:false,...o})));
await browser.close();server.close();
