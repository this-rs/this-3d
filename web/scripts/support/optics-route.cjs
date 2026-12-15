const {resolve, extname} = require('node:path');
const web = resolve(__dirname, '../..');
const files = /^\/(?:examples\/optics\/[\w.-]+|src\/[\w.-]+\.js|node_modules\/three\/(?:build\/[\w.-]+|examples\/jsm\/(?:[\w-]+\/)*[\w.-]+)\.js|build\/(?:optics\.wasm|leptos\/scene(?:\.js|_bg\.wasm)))$/;
const types = Object.freeze({'.html':'text/html','.js':'text/javascript','.json':'application/json',
  '.css':'text/css','.wasm':'application/wasm'});

// Test fixture only. Local path resolution, document allowlist and MIME are
// shared; callers retain their own readbacks, assertions, and mesh/scene oracle.
function opticsRoute(origin, errors, override) {
  return route => {
    const request = route.request();
    const url = new URL(request.url());
    const {pathname} = url;
    const contentType = types[extname(pathname)];
    if (url.origin !== origin || request.method() !== 'GET' || !files.test(pathname) || !contentType) {
      errors.push(url.href);
      return route.abort();
    }
    const replacement = override?.(pathname);
    return route.fulfill(replacement ?? {path:resolve(web, '.'+pathname),contentType});
  };
}
module.exports = {opticsRoute};
