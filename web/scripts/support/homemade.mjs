// A page of this machine, served with a certificate that this machine makes for itself. A browser may keep WebGPU from a page that
// others could listen to, and count this machine's own among them: Safari does.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

/** `answer(req, res)` is asked as by a server of Node. `address()` starts it, and says where it is; the browser is to be opened with `homemade`. */
export function homemade(answer) {
  let server = null;
  return {
    async address() {
      if (!server) {
        const folder = mkdtempSync(join(tmpdir(), 'this-3d-')), [key, cert] = ['key.pem', 'cert.pem'].map(name => join(folder, name));
        execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost',
          '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], {stdio: 'ignore'});
        server = createServer({key: readFileSync(key), cert: readFileSync(cert)}, answer);
        rmSync(folder, {recursive: true, force: true});
        await new Promise(done => server.listen(0, '127.0.0.1', done));
      }
      return `https://localhost:${server.address().port}/`;
    },
    close() { server?.close(); },
  };
}
