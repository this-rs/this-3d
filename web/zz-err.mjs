import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await openEngine('blink', {headless: true});
await browser.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/render-contract.html`);
while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
console.log(await browser.evaluate(async doc => {
  const said = [], P = WebGL2RenderingContext.prototype, own = P.blitFramebuffer;
  P.blitFramebuffer = function (...a) { const before = this.getError(); own.apply(this, a); said.push(['blit', a.slice(-2), before, this.getError(), this.checkFramebufferStatus(this.READ_FRAMEBUFFER), this.checkFramebufferStatus(this.DRAW_FRAMEBUFFER), this.getFramebufferAttachmentParameter(this.READ_FRAMEBUFFER, this.DEPTH_ATTACHMENT, this.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE), this.getFramebufferAttachmentParameter(this.DRAW_FRAMEBUFFER, this.DEPTH_ATTACHMENT, this.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)].join()); };
  const store = P.renderbufferStorageMultisample; P.renderbufferStorageMultisample = function (...a) { said.push('store ' + a.map(x => '0x' + x.toString(16)).join()); return store.apply(this, a); };
  const tex = P.texImage2D; P.texImage2D = function (...a) { said.push('tex ' + a.slice(0, 6).map(x => typeof x === 'number' ? '0x' + x.toString(16) : typeof x).join()); return tex.apply(this, a); };
  const st = P.texStorage2D; P.texStorage2D = function (...a) { said.push('texS ' + a.slice(0, 6).map(x => typeof x === 'number' ? '0x' + x.toString(16) : typeof x).join()); return st.apply(this, a); };
  for (const n of ['drawElements','drawElementsInstanced','drawArrays','bindFramebuffer','bindTexture','useProgram','uniformMatrix4fv','uniform1i','uniform2fv','uniform1f','uniform3f','uniform2f']) { const f = P[n]; P[n] = function (...a) { const b = this.getError(); const r = f.apply(this, a), e = this.getError(); if (e || b) said.push(n + ' ' + a.map(x => typeof x === 'object' ? x?.constructor?.name : x).join() + ' avant ' + b + ' après ' + e); return r; }; }
  const log = console.warn; console.warn = (...a) => said.push('warn ' + a.join(' ').slice(0, 300)); console.error = (...a) => said.push('error ' + a.join(' ').slice(0, 1500));
  await window.renderContract.mount(doc, 48, 32, {light: 'screen'}, 1.5);
  return said.join('\n');
}, JSON.parse(readFileSync(process.argv[2]))));
await browser.close(); server.close(); process.exit(0);
