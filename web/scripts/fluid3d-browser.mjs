// The native reference is checked in scripts/check-fluid3d-parity.mjs before
// its float32 values are sent to the browser. Read every voxel back through
// Three.js, encoding the sampled bits in RGBA8 to avoid colour tolerances.
import {openStage} from './support/stage.mjs';
import {bytes, fixtures} from '../../scripts/check-fluid3d-parity.mjs';

async function readVolumes(encoded, fixtures) {
  const THREE = await import('three');
  const {createFluid3D} = await import('/src/fluid3d.js');
  const module = await WebAssembly.compile(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
  const renderer = new THREE.WebGLRenderer();
  const camera = new THREE.Camera();
  const quad = new THREE.PlaneGeometry(2, 2);
  let samples = 0;
  try {
    for (const {config, frames} of fixtures) {
      const flow = await createFluid3D(module, config);
      const [nx,ny,nz] = config.size, count = nx*ny*nz;
      const texture = new THREE.Data3DTexture(new Float32Array(count), nx, ny, nz);
      texture.type = THREE.FloatType;
      texture.format = THREE.RedFormat;
      const output = new THREE.WebGLRenderTarget(nx, ny*nz, {depthBuffer: false});
      const material = new THREE.ShaderMaterial({
        uniforms: {volume: {value: texture}},
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: `
          uniform highp sampler3D volume;
          void main() {
            ivec2 at = ivec2(gl_FragCoord.xy);
            int rows = textureSize(volume, 0).y;
            float v = texelFetch(volume, ivec3(at.x, at.y % rows, at.y / rows), 0).r;
            uvec4 bits = uvec4(floatBitsToUint(v)) >> uvec4(0, 8, 16, 24);
            gl_FragColor = vec4(bits & uvec4(255)) / 255.;
          }`,
      });
      const mesh = new THREE.Mesh(quad, material);
      mesh.frustumCulled = false;
      const pixels = new Uint8Array(count*4), view = new DataView(pixels.buffer);
      try {
        renderer.setRenderTarget(output);
        for (const [step, expected] of frames.entries()) {
          flow.advance(.01, {viscosity: .007, acceleration: [.02,-.1,.03], tolerance: 1e-10, maxVelocityCorrection: 1e-5});
          flow.copyFraction(texture.image.data);
          texture.needsUpdate = true;
          renderer.render(mesh, camera);
          renderer.readRenderTargetPixels(output, 0, 0, nx, ny*nz, pixels);
          for (let i=0; i<count; i++) {
            const value = view.getFloat32(4*i, true);
            if (value !== expected[i]) throw new Error('Voxel '+i+' at step '+(step+1)+' differs. '+value+' vs '+expected[i]);
            samples++;
          }
        }
      } finally {
        renderer.setRenderTarget(null);
        material.dispose();
        output.dispose();
        texture.dispose();
      }
    }
  } finally { quad.dispose(); renderer.dispose(); }
  return samples;
}

async function checkTextures() {
  const page = await openStage('blink');
  try {
    const samples = await page.evaluate(readVolumes, bytes.toString('base64'), fixtures);
    console.log('Three.js WebGL volume textures agree for %d float32 samples in %s.', samples, page.version);
  } finally { await page.close(); }
}

await checkTextures();
