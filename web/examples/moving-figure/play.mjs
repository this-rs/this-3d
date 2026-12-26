// The figure under one's hand while it looks about: a press is a stroke on the still one that its file has, wherever the place that
// was pressed is at that moment.
import {Matrix3, Matrix4, Vector3} from 'three';
import {play as handle} from '../detailed-figure/play.mjs';
import {CUTS} from './figure.mjs';
import {WORKSHOP, WORLD, animate, catalogue} from './stage.mjs';

/** Where that place is when its bones rest and no shape weighs, and which way there a way of the world is. */
export function still({object: mesh, face, barycoord, point}) {
  const {position, skinIndex, skinWeight} = mesh.geometry.attributes, place = new Vector3(), corner = new Vector3(), all = new Matrix4(), one = new Matrix4(), sum = new Array(16).fill(0);
  for (const [vertex, share] of [[face.a, barycoord.x], [face.b, barycoord.y], [face.c, barycoord.z]]) {
    place.addScaledVector(corner.fromBufferAttribute(position, vertex), share);
    for (let k = 0; k < 4; k++) {
      const weight = share * skinWeight.getComponent(vertex, k), bone = skinIndex.getComponent(vertex, k);
      if (weight) one.multiplyMatrices(mesh.skeleton.bones[bone].matrixWorld, mesh.skeleton.boneInverses[bone]).elements.forEach((value, at) => { sum[at] += weight * value; });
    }
  }
  const back = new Matrix3().setFromMatrix4(all.fromArray(sum)).invert();
  return {place, point, way: v => v.clone().applyMatrix3(back)};
}
export const play = (canvas, form, told) => handle(canvas, form, {...told, workshop: WORKSHOP(), make: catalogue, stage: {document: WORLD, animate}, levels: [CUTS.live], shown: 0, touch: still});
