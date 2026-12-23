// What draws one triangle over a target with WebGL 2 and nothing else: a program, and the numbers that its uniforms are told by.
const OVER = 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }';
export function programOf(gl, fragment, vertex = OVER) {
  const program = gl.createProgram(), problems = [];
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, '#version 300 es\n' + text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) problems.push(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    // It goes with the program that holds it.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) problems.push(gl.getProgramInfoLog(program));
  if (problems.length) { gl.deleteProgram(program); throw new Error('GPU optics shader compilation failed: ' + problems.filter(Boolean).join('\n')); }
  const places = new Map();
  return {program, at: name => { if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name)); return places.get(name); }};
}
/** Hands a program the numbers that its uniforms are told by: a triple or a single one of floats, unless `kind` says otherwise. */
export function tell(gl, {at}, values) {
  for (const [name, value, kind] of values) {
    const place = at(name), list = [value].flat();
    if (kind === 'i') gl[`uniform${list.length}iv`](place, list);
    else if (kind === 'u') gl.uniform4uiv(place, value);
    else gl[`uniform${list.length}fv`](place, list);
  }
}
/** Refuses where no target may hold light, four numbers of half precision a texel. */
export function holdsLight(gl) { if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('GPU optics cannot draw light here: no target holds it'); }
