import {Vector3} from 'three';
import {cinematicTargets, resolveCinematicCamera, validateCinematic} from './cinematic.js';

const DEG = Math.PI / 180;

// The effects group can precede the document lights, including when
// the only effect is a lake reflecting the animated sky.
function builtLights(built) {
  const nodes = new Set(built.objects.values());
  const group = built.scene.children.find(child => child.isGroup && child !== built.effects?.object && !nodes.has(child));
  return group ? group.children.filter(child => child.isLight) : [];
}

/**
 * Apply cinematic samples to a camera and to the objects of a built SceneV2.
 * Node transforms are parent-local, as in the scene document. follow and
 * lookAt read world positions after the node tracks of the same sample.
 */
export function createCinematicBinding(source, built, {camera = built?.camera, target = built?.target, lights, animators, ticksPerSecond = 60} = {}) {
  const doc = validateCinematic(source);
  if (!(built?.objects instanceof Map) || built.scene?.isScene !== true)
    throw new TypeError('cinematic: expected the result of buildSceneV2');
  if (!Number.isInteger(ticksPerSecond) || ticksPerSecond < 1 || ticksPerSecond > 1000)
    throw new TypeError('cinematic: ticksPerSecond must be an integer from 1 to 1000');
  const targets = cinematicTargets(doc);
  if (targets.camera && camera?.isCamera !== true) throw new TypeError('cinematic: a camera track needs a camera');
  const object = id => {
    const found = built.objects.get(id);
    if (!found) throw new TypeError('cinematic: node "' + id + '" is not in the built scene');
    return found;
  };
  const lamps = lights ?? builtLights(built);
  const lamp = index => {
    const found = lamps[index];
    if (found?.isLight !== true) throw new TypeError('cinematic: light ' + index + ' is not in the built scene');
    return found;
  };
  // Resolve every target now, so a mismatch fails before the first frame.
  const nodes = new Map([...targets.nodes.map(row => row.node), ...targets.follows].map(id => [id, object(id)]));
  const lit = new Map(targets.lights.map(row => [row.light, lamp(row.light)]));
  const animator = id => animators?.get(id);
  const playing = new Map(), world = new Vector3();
  const nodePosition = id => {
    const node = nodes.get(id);
    node.updateWorldMatrix(true, false);
    return world.setFromMatrixPosition(node.matrixWorld).toArray();
  };
  function stopClips() {
    for (const id of playing.keys()) animator(id)?.stop();
    playing.clear();
  }

  return {
    targets,
    apply(sample) {
      for (const row of sample.nodes) {
        const node = nodes.get(row.node);
        if (row.position) node.position.fromArray(row.position);
        if (row.rotation) node.rotation.set(row.rotation[0] * DEG, row.rotation[1] * DEG, row.rotation[2] * DEG, 'XYZ');
        if (row.scale) node.scale.fromArray(row.scale);
        if (row.visible !== undefined) node.visible = row.visible;
      }
      for (const row of sample.lights) {
        const light = lit.get(row.light);
        if (row.intensity !== undefined) light.intensity = row.intensity;
        if (row.color) light.color.setRGB(row.color[0], row.color[1], row.color[2]);
      }
      // Clips are optional: a node without an animator is left to the host.
      for (const id of targets.clips) {
        const rig = animator(id), clip = sample.clips.find(row => row.node === id);
        if (!rig) continue;
        if (!clip) {
          if (playing.delete(id)) rig.stop();
          continue;
        }
        const key = clip.name + '\n' + clip.at + '\n' + clip.speed + '\n' + clip.loop;
        if (playing.get(id) !== key) {
          rig.play(clip.name, {atTick: 0, speed: clip.speed, loop: clip.loop});
          playing.set(id, key);
        }
        rig.sample(Math.max(0, Math.round((sample.time - clip.at) * ticksPerSecond)));
      }
      const pose = resolveCinematicCamera(sample.camera, nodePosition);
      if (pose) {
        camera.position.fromArray(pose.position);
        if (pose.fov !== null && camera.isPerspectiveCamera) {
          camera.fov = pose.fov;
          camera.updateProjectionMatrix();
        }
        world.fromArray(pose.target);
        camera.lookAt(world);
        target?.copy(world);
        camera.updateMatrixWorld();
      }
    },
    /** Exact Three state of everything this cinematic writes. */
    capture() {
      return {
        camera: targets.camera ? {
          position: camera.position.toArray(), quaternion: camera.quaternion.toArray(),
          fov: camera.isPerspectiveCamera ? camera.fov : null, target: target ? target.toArray() : null,
        } : null,
        nodes: targets.nodes.map(({node: id, channels}) => {
          const node = nodes.get(id), row = {node: id};
          if (channels.includes('position')) row.position = node.position.toArray();
          if (channels.includes('rotation')) row.quaternion = node.quaternion.toArray();
          if (channels.includes('scale')) row.scale = node.scale.toArray();
          if (channels.includes('visible')) row.visible = node.visible;
          return row;
        }),
        lights: targets.lights.map(({light: index, channels}) => {
          const light = lit.get(index), row = {light: index};
          if (channels.includes('intensity')) row.intensity = light.intensity;
          if (channels.includes('color')) row.color = light.color.toArray();
          return row;
        }),
      };
    },
    /** Stop the clips this binding started, then write a captured state back. */
    restore(state) {
      stopClips();
      for (const row of state?.nodes ?? []) {
        const node = nodes.get(row.node);
        if (!node) continue;
        if (row.position) node.position.fromArray(row.position);
        if (row.quaternion) node.quaternion.fromArray(row.quaternion);
        if (row.scale) node.scale.fromArray(row.scale);
        if (row.visible !== undefined) node.visible = row.visible;
      }
      for (const row of state?.lights ?? []) {
        const light = lit.get(row.light);
        if (!light) continue;
        if (row.intensity !== undefined) light.intensity = row.intensity;
        if (row.color) light.color.fromArray(row.color);
      }
      const saved = state?.camera;
      if (saved && camera) {
        camera.position.fromArray(saved.position);
        camera.quaternion.fromArray(saved.quaternion);
        if (saved.fov !== null && camera.isPerspectiveCamera) {
          camera.fov = saved.fov;
          camera.updateProjectionMatrix();
        }
        if (saved.target && target) target.fromArray(saved.target);
        camera.updateMatrixWorld();
      }
    },
  };
}
