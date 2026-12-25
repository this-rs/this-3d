// Use the renderer on the actual drawing context. The generic WebGL
// vendor string cannot disambiguate ANGLE hardware from a CPU fallback.
export function adapter(gl){
  const ext=gl.getExtension('WEBGL_debug_renderer_info');
  const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;
  const software=/swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|swrast|\b(?:warp|cpu)\b/i;
  const hardware=/\b(?:nvidia|geforce|quadro|intel|amd|radeon|apple|adreno|mali|powervr|videocore|vivante)\b/i;
  const kind=software.test(renderer)?'software':hardware.test(renderer)?'gpu':'unknown';
  return {renderer,kind};
}
