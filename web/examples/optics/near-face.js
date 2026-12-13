import {DoubleSide, Vector3} from 'three';

// Only the experiment's closed sphere needs an exit from glass when the
// perspective near plane cuts its volume. Work in camera-forward metres,
// not a radial distance from the eye. The context owns all scene materials.
export function sphereLensSide(mesh, lens, camera, authoredSide, transmissive) {
  if (!camera.isPerspectiveCamera || lens.primitive?.kind!=='sphere' || !transmissive) return authoredSide;
  const forward=camera.getWorldDirection(new Vector3());
  const center=mesh.getWorldPosition(new Vector3());
  const near=forward.dot(center.sub(camera.getWorldPosition(new Vector3())))-camera.near;
  // Plane support of the transformed local ball: r ||A^T n||. This is
  // correct even if scaling makes it an ellipsoid; no camera-distance guess.
  const a=mesh.matrixWorld.elements, {x,y,z}=forward;
  const reach=(lens.primitive.radius??.5)*Math.hypot(
    x*a[0]+y*a[1]+z*a[2], x*a[4]+y*a[5]+z*a[6], x*a[8]+y*a[9]+z*a[10]);
  return Math.abs(near)<reach ? DoubleSide : authoredSide;
}
