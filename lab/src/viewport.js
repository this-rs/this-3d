import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const margin = 0.02;
const groundSize = 24;

function goalMarker(position, radius, color) {
  const marker = new THREE.Group();
  marker.position.set(...position);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(radius, 0.022, 5, 48),
    new THREE.MeshBasicMaterial({color}),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = margin;
  marker.add(ring);
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 48),
    new THREE.MeshBasicMaterial({color, transparent: true, opacity: 0.16, depthWrite: false}),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = margin;
  marker.add(disc);
  return marker;
}

function actorMesh(actor) {
  const avatar = new THREE.Group();
  const capsule = new THREE.Mesh(
    new THREE.CapsuleGeometry(actor.radius, 0.4, 6, 12),
    new THREE.MeshStandardMaterial({color: actor.color, roughness: 0.72}),
  );
  avatar.add(capsule);
  // A small forward marker makes heading readable even from an overhead view.
  const arrow = new THREE.Mesh(
    new THREE.ConeGeometry(actor.radius * 0.45, actor.radius * 0.62, 3),
    new THREE.MeshStandardMaterial({color: '#102129'}),
  );
  arrow.rotation.x = Math.PI / 2;
  arrow.position.set(0, 0.24, actor.radius * 0.82);
  avatar.add(arrow);
  return avatar;
}

function freeGroup(group) {
  group.traverse(object => {
    object.geometry?.dispose();
    object.material?.dispose();
  });
  group.removeFromParent();
}

export function createViewport(canvas, container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#14252c');
  scene.fog = new THREE.Fog('#14252c', 19, 40);
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 64);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI / 2 - 0.025;
  controls.minPolarAngle = 0.08;
  controls.minDistance = 1.15;
  controls.maxDistance = 30;
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  scene.add(new THREE.HemisphereLight('#e2f5ff', '#566b74', 2.4));
  const light = new THREE.DirectionalLight('#fff6de', 2.5);
  light.position.set(-5, 10, 4);
  scene.add(light);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(groundSize, groundSize),
    new THREE.MeshStandardMaterial({color: '#263f47', roughness: 0.91}),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(groundSize, groundSize, '#65858c', '#365760');
  grid.position.y = 0.004;
  scene.add(grid);

  let level, trails, models;
  let focused = '';
  const frameCenter = new THREE.Vector3();
  let frameRadius = 4;
  const offset = new THREE.Vector3();
  const nextTarget = new THREE.Vector3();
  const span = new THREE.Box3();
  const bounds = new THREE.Box3();
  const meshBounds = new THREE.Box3();

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  function reframe() {
    const tracked = models?.get(focused);
    controls.target.copy(tracked?.position ?? frameCenter);
    const viewDistance = (tracked ? 4.7 : Math.min(28, frameRadius * 1.12 / Math.sin(
      Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(camera.aspect, 1)),
    )));
    camera.position.copy(offset.set(0.82, 0.86, 1).normalize().multiplyScalar(viewDistance)).add(controls.target);
    controls.update();
  }

  function setScene(data) {
    focused = '';
    controls.enablePan = true;
    if (level) freeGroup(level);
    level = new THREE.Group();
    scene.add(level);
    models = new Map();
    trails = new Map();
    bounds.makeEmpty();
    for (const obstacle of data.obstacles) {
      const [hx, hy, hz] = obstacle.halfExtents;
      const geometry = new THREE.BoxGeometry(2 * hx, 2 * hy, 2 * hz);
      const material = new THREE.MeshStandardMaterial({color: '#587685', roughness: 0.82});
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...obstacle.position);
      if (obstacle.rotation) mesh.quaternion.set(...obstacle.rotation);
      mesh.add(new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({color: '#87a8b2'}),
      ));
      level.add(mesh);
      bounds.union(meshBounds.setFromObject(mesh));
    }
    function includePosition(point, radius) {
      const [x, y, z] = point;
      span.min.set(x - radius, y, z - radius);
      span.max.set(x + radius, y + radius, z + radius);
      bounds.union(span);
    }
    for (const actor of data.actors) {
      const model = actorMesh(actor);
      model.position.set(...actor.position);
      model.position.y += actor.radius + 0.22;
      models.set(actor.id, model);
      level.add(model);
      const goal = goalMarker(actor.goal.position, actor.goal.radius, actor.color);
      level.add(goal);
      includePosition(actor.position, actor.radius);
      includePosition(actor.goal.position, actor.goal.radius);

      const buffer = new THREE.BufferAttribute(new Float32Array((data.maxSteps + 1) * 3), 3);
      buffer.setUsage(THREE.DynamicDrawUsage);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', buffer);
      geometry.setDrawRange(0, 0);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({color: actor.color}));
      line.frustumCulled = false;
      line.renderOrder = 1;
      trails.set(actor.id, {line, buffer, length: 0, lowered: actor.radius + 0.185});
      level.add(line);
    }
    bounds.getCenter(frameCenter);
    frameRadius = Math.max(2.2, bounds.getBoundingSphere(new THREE.Sphere()).radius);
    reframe();
  }

  function setFollow(id) {
    if (!models) return;
    focused = id;
    controls.enablePan = !id;
    if (!id) return;
    const model = models.get(id);
    if (!model) return;
    camera.position.add(offset.copy(model.position).sub(controls.target));
    controls.target.copy(model.position);
    controls.update();
  }

  function zoom(factor) {
    const delta = offset.copy(camera.position).sub(controls.target);
    delta.setLength(THREE.MathUtils.clamp(delta.length() * factor, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(delta);
    controls.update();
  }

  function resetTrails() {
    for (const trail of trails?.values() ?? []) {
      trail.length = 0;
      trail.line.geometry.setDrawRange(0, 0);
    }
  }

  function render(data, sim, alpha, showTrails) {
    const poses = sim.sample(alpha);
    data.actors.forEach((actor, index) => {
      const slot = index * 4;
      const model = models.get(actor.id);
      model.position.set(poses[slot], poses[slot + 1], poses[slot + 2]);
      model.rotation.y = poses[slot + 3];
      const trail = trails.get(actor.id);
      trail.line.visible = showTrails;
      if (showTrails && trail.length <= sim.tick) {
        const points = sim.trajectory(actor.id, trail.length);
        const count = Math.min(points.length, trail.buffer.count - trail.length);
        if (count > 0) {
          const start = trail.length;
          for (let i = 0; i < count; i++) {
            const {x, y, z} = points[i];
            trail.buffer.setXYZ(start + i, x, Math.max(margin, y - trail.lowered), z);
          }
          trail.buffer.addUpdateRange(start * 3, count * 3);
          trail.length += count;
          trail.buffer.needsUpdate = true;
          trail.line.geometry.setDrawRange(0, trail.length);
        }
      }
    });
    if (focused && models.has(focused)) {
      nextTarget.copy(models.get(focused).position);
      camera.position.add(offset.copy(nextTarget).sub(controls.target));
      controls.target.copy(nextTarget);
    }
    controls.update();
    renderer.render(scene, camera);
  }

  return {setScene, reframe, zoom, setFollow, resetTrails, render};
}
