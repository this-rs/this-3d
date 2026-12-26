// Draws the box of sand, and tells whoever asks what it cost and what is in the picture. Nothing is judged here
// (`web/scripts/sandbox-browser.mjs`).
import {createGroundSkin} from '@this-rs/3d/ground-skin';
import {ACESFilmicToneMapping, AmbientLight, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PCFSoftShadowMap, PerspectiveCamera, Scene, SphereGeometry, WebGLRenderer} from 'three';
import {BODIES, SIZE, openSandbox} from './scene.mjs';

const shapeOf = shape => shape.kind === 'box' ? new BoxGeometry(...shape.halfExtents.map(v => 2 * v)) : shape.kind === 'sphere' ? new SphereGeometry(shape.radius, 48, 32) : new CylinderGeometry(shape.radius, shape.radius, 2 * shape.halfHeight, 48);
const LOOK = {ball: ['#8fa3b8', .25, .9], crate: ['#a9713d', .8, 0], wheel: ['#4a525c', .55, .1]};

export async function open(canvas, {cells = 64} = {}) {
  const box = await openSandbox({cells}), {nx, nz, dx} = box.sand, renderer = new WebGLRenderer({canvas, antialias: true, preserveDrawingBuffer: true}), gl = renderer.getContext(), scene = new Scene(), camera = new PerspectiveCamera(38, 16 / 9, .1, 30), took = [];
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFSoftShadowMap; renderer.toneMapping = ACESFilmicToneMapping; scene.background = new Color('#10151b');
  camera.position.set(4.2, 2.55, 4); camera.lookAt(SIZE[0] / 2 + .08, .16, SIZE[1] / 2 - .02);
  const sun = new DirectionalLight('#ffe9cc', 3.6); sun.position.set(-2, 2.1, 2.6); sun.target.position.set(1.5, .2, 1); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: .1, far: 9}); sun.shadow.bias = -.0002; sun.shadow.normalBias = .004; scene.add(sun, sun.target, new HemisphereLight('#a9c4e4', '#7a6040', 1.1), new AmbientLight('#ffffff', .15));

  const skin = createGroundSkin({nx, nz, dx}), geometry = new BufferGeometry(), sand = new Mesh(geometry, new MeshStandardMaterial({color: '#cda56a', roughness: .96}));
  geometry.setAttribute('position', new BufferAttribute(skin.positions, 3)); geometry.setAttribute('normal', new BufferAttribute(skin.normals, 3)); sand.castShadow = sand.receiveShadow = true; sand.frustumCulled = false; scene.add(sand);
  const bodies = new Map(BODIES.map(({id, shape}) => { const [color, roughness, metalness] = LOOK[id], mesh = new Mesh(shapeOf(shape), new MeshStandardMaterial({color, roughness, metalness})); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); return [id, mesh]; }));
  const tell = () => {
    if (skin.update(box.ground.state().depth)) geometry.setIndex(new BufferAttribute(skin.indices, 1));
    geometry.attributes.position.needsUpdate = geometry.attributes.normal.needsUpdate = true;
    for (const [id, mesh] of bodies) { const {position, rotation} = box.world.pose(id); mesh.position.set(...position); mesh.quaternion.set(...rotation); }
  };
  tell();
  const page = {
    get tick() { return box.world.tick; },
    step() { const since = performance.now(); box.step(); took.push(performance.now() - since); },
    resize(width, height, ratio = 1) { renderer.setPixelRatio(ratio); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); },
    show() { tell(); renderer.render(scene, camera); },
    /** So many steps at once; what they came to and what they took. */
    run(ticks) { took.length = 0; for (let t = 0; t < ticks; t++) page.step(); const sorted = took.slice().sort((a, b) => a - b); return {tick: page.tick, digest: box.digest(), missing: box.missing(), moving: box.ground.moving(), took: took.slice(), middle: sorted[ticks >> 1], late: sorted[Math.floor(.95 * ticks)]}; },
    /**
     * The ground alone from above, each height a grey, read back in the middle of each cell: by how much the picture and the numbers
     * are apart at most, in metres, and how fine a grey tells it.
     */
    heights() {
      tell();
      const {depth} = box.ground.state(), high = .6, above = new OrthographicCamera(0, SIZE[0], 0, -SIZE[1], 0, 5), side = 4, grey = new MeshBasicMaterial({toneMapped: false}), flat = new Scene(), [width, height] = [side * nx, side * nz];
      // Height as red and green, the second a finer cut of the first; no colours are managed between the shader and what is read.
      grey.onBeforeCompile = shader => { shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float high;').replace('#include <begin_vertex>', '#include <begin_vertex>\nhigh = position.y;'); shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float high;').replace(/#include <opaque_fragment>[\s\S]*#include <dithering_fragment>/, `float h = clamp(high / ${high}, 0., 1.) * 255.; gl_FragColor = vec4(floor(h) / 255., fract(h), 0., 1.);`); };
      above.up.set(0, 0, -1); above.position.set(0, 3, 0); above.lookAt(0, 0, 0); above.updateMatrixWorld(true);
      const drawn = new Mesh(geometry, grey); drawn.frustumCulled = false; flat.add(drawn); renderer.setPixelRatio(1); renderer.setSize(width, height, false); renderer.shadowMap.autoUpdate = false; renderer.render(flat, above);
      const pixels = new Uint8Array(4 * width * height); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels); renderer.shadowMap.autoUpdate = true; grey.dispose();
      let apart = 0, where = null, bare = 0;
      for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
        // The mean of the four pixels round the middle of the cell: rows run from the bottom of the picture up.
        let sum = 0; for (const [a, b] of [[1, 1], [2, 1], [1, 2], [2, 2]]) { const at = 4 * ((height - 1 - (side * k + b)) * width + side * i + a); sum += (pixels[at] + pixels[at + 1] / 255) / 255 * high / 4; if (pixels[at + 3] === 0) bare++; }
        const off = Math.abs(sum - depth[k * nx + i]); if (off > apart) { apart = off; where = [i, k]; }
      }
      return {apart, where, bare};
    },
    drawnBy() { const info = gl.getExtension('WEBGL_debug_renderer_info'); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); },
    close() { for (const mesh of bodies.values()) { mesh.geometry.dispose(); mesh.material.dispose(); } geometry.dispose(); sand.material.dispose(); renderer.dispose(); box.close(); },
  };
  return page;
}
