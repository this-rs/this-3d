// What the witnesses of a figure look at it with: a canvas where it stands alone, and what two pictures have that is not the same.
import {Color, DirectionalLight, HemisphereLight, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Scene, WebGLRenderer} from 'three';

/** How far apart two pictures are: how many pixels, and by how many bytes at most. */
export function apart(a, b) {
  let pixels = 0, most = 0;
  for (let at = 0; at < a.length; at += 4) { const by = Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2])); if (by) pixels++; most = Math.max(most, by); }
  return {pixels, most};
}


/**
 * One figure alone on a canvas of its own, straight from the side that is asked for: what it covers, and how it is lit. Two ways
 * of having the same triangles cover the very same pixels, or there is a hole.
 */
export function openBooth(size) {
  const canvas = Object.assign(document.createElement('canvas'), {width: size, height: size}), renderer = new WebGLRenderer({canvas, antialias: false}), gl = renderer.getContext();
  const scene = new Scene(), camera = new OrthographicCamera(-1.1, 1.1, 1.1, -1.1, .1, 10), sun = new DirectionalLight(0xffffff, 2.5), plain = new MeshBasicMaterial({color: 0xffffff}), lit = new MeshStandardMaterial({color: 0xb8866a, roughness: .7});
  scene.background = new Color(0); scene.add(sun, new HemisphereLight(0xffffff, 0x404040, .6)); renderer.setSize(size, size, false);
  return {
    /** From `turn` degrees around: which pixels it covers, and their colours. It is so many meshes, or what holds them. */
    see(figure, turn) {
      const way = turn * Math.PI / 180, look = material => {
        for (const part of figure) part.traverse(mesh => { if (mesh.isMesh) mesh.material = material; });
        renderer.render(scene, camera);
        const pixels = new Uint8Array(4 * size * size); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      camera.position.set(4 * Math.sin(way), .15, 4 * Math.cos(way)); camera.lookAt(0, .15, 0);
      sun.position.set(3 * Math.sin(way + .7), 2, 3 * Math.cos(way + .7));
      scene.add(...figure);
      try { return {mask: look(plain), picture: look(lit)}; } finally { scene.remove(...figure); }
    },
    dispose() { plain.dispose(); lit.dispose(); renderer.dispose(); renderer.forceContextLoss(); },
  };
}
/** How many pixels a figure covers. */
export const covered = ({mask}) => { let n = 0; for (let at = 0; at < mask.length; at += 4) n += mask[at] > 0; return n; };
