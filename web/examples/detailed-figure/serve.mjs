// What every workshop of a figure has: the mesh editor, in the Worker where it is, and the way that a page asks it for things.

// The editor is the Rust one: compiled to WebAssembly, or, with `?edit=`, the native one, that a local server runs.
const served = new URL(self.location.href).searchParams.get('edit');
let memory = null;
const editor = served
  ? Promise.resolve(async request => {
    const answer = await fetch(served, {method: 'POST', body: request}), text = await answer.text();
    if (!answer.ok) throw new Error(text);
    return text;
  })
  : import('../mesh-authoring/wasm/mesh_edit.js').then(async ({default: init, editMesh}) => {
    ({memory} = await init());
    return request => editMesh(new TextEncoder().encode(request));
  });
/** One request of the editor, to its answer. */
export const edit = async request => (await editor)(request);
export const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
/** What the editor holds of memory, in bytes; null where it is a server's. */
export const held = () => memory?.buffer.byteLength ?? null;

const buffers = value => ArrayBuffer.isView(value) ? [value.buffer] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(buffers) : [];
/** Has a Worker do what it is asked, `acts` by name, and answer with what each made and how long that took. */
export const serve = acts => {
  self.onmessage = async ({data: {ticket, act, told}}) => {
    const started = performance.now();
    try {
      const answer = await acts[act](told);
      self.postMessage({ticket, answer: {...answer, ms: performance.now() - started}}, buffers(answer));
    } catch (error) { self.postMessage({ticket, error: String(error?.message ?? error)}); }
  };
};
