// A local server for the pages of a figure: the files that they read and no other, and the native editor for a machine without
// WebAssembly of it.
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeEditor} from '../../support/mesh-editor.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url)), TYPES = {html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm'};
const allowed = path => !path.includes('..') && /^\/(?:examples\/(?:(?:detailed|moving)-figure\/[\w-]+\.(?:mjs|html)|mesh-authoring\/wasm\/mesh_edit(?:_bg)?\.(?:js|wasm))|test\/fixtures\/webgl-ledger\.mjs|build\/optics\.wasm|(?:src|authoring|support|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/build|three\/examples\/jsm|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path);

/** `native` is the path of the editor. Returns where it is, what it was asked for in vain, and what closes it. */
export async function serveFigure({native} = {}) {
  const edit = native && nativeEditor(native), refused = [], server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (native && req.method === 'POST' && pathname === '/edit') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        try { const answer = await edit(Buffer.concat(chunks)); res.writeHead(200, {'Content-Type': 'application/json'}).end(answer); } catch (error) { res.writeHead(422).end(String(error.message)); }
        return;
      }
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': TYPES[pathname.split('.').at(-1)], 'Cache-Control': 'no-store'}).end(body);
    } catch { refused.push(pathname); res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {origin: `http://127.0.0.1:${server.address().port}`, refused, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); })};
}
