// The figure of `examples/detailed-figure`, given a neck, a head and two ears that move, two things that its face does, and a clip:
// what each point goes with is told by where it stands, before the first stroke and at the coarsest level only.
import {cookFigureGlb, openFigure} from '../../authoring/figure-asset.js';
import {STROKES as SHAPED} from '../detailed-figure/figure.mjs';

/** The curls, the brow and the horns of the still one, in their order. */
export const STROKES = SHAPED;
/**
 * How many times it is cut in four before it is stroked: while a hand does it, and for what is kept. The two other levels are the
 * latter made coarser, to so many triangles at the most: cut less and stroked the same, it is not quite the same figure.
 */
export const CUTS = Object.freeze({live: 1, near: 2}), FEWER = Object.freeze({medium: 12000, far: 3000});
/** From how many metres each is shown. */
export const FROM = Object.freeze({near: 0, medium: 5, far: 10});
/** A clip of four seconds, that comes back to where it starts. */
export const LOOP = 240;

const FOOT = -.7164, NECK = -.56, HEAD = -.3, EAR = [.4, .17, -.02];
/** From nought to one between two places, as smooth at its ends as between them. */
const ramp = (x, from, to) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * t * (10 - t * (15 - 6 * t)); };
/** What a point goes with, one in all: the stand, the neck, the head and an ear of it. */
export function bonesAt([x, y, z]) {
  const neck = ramp(y, -.68, -.46), head = ramp(y, -.46, -.18), ear = ramp(Math.abs(x), .345, .43) * ramp(y, -.08, .04) * (1 - ramp(y, .32, .42)) * (1 - ramp(Math.abs(z - EAR[2]), .16, .26));
  return {stand: 1 - neck, neck: neck * (1 - head), head: neck * head * (1 - ear), 'ear-left': x < 0 ? neck * head * ear : 0, 'ear-right': x > 0 ? neck * head * ear : 0};
}
const near = ([x, y, z], [a, b, c], wide) => Math.exp(-((Math.abs(x) - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) / wide ** 2);
/** How far its face takes a point: cheeks that are blown out, brows that go up. */
export const SHAPES = {
  cheeks: at => { const by = .07 * near(at, [.2, -.1, .36], .11); return [Math.sign(at[0]) * by, .1 * by, .6 * by]; },
  brows: at => { const by = near(at, [.17, .3, .4], .09); return [0, .045 * by, .012 * by]; },
};
const still = [0, 0, 0, 1], bone = (name, position, parent) => ({name, ...(parent && {parent}), rest: {position, rotation: still}});
export const RIG = {bones: [bone('stand', [0, FOOT, 0]), bone('neck', [0, NECK - FOOT, -.03], 'stand'), bone('head', [0, HEAD - NECK, 0], 'neck'), bone('ear-left', [-EAR[0], EAR[1] - HEAD, EAR[2] + .03], 'head'), bone('ear-right', [EAR[0], EAR[1] - HEAD, EAR[2] + .03], 'head')]};

const RAD = Math.PI / 180, times = ([a, b, c, d], [x, y, z, w]) => [d * x + a * w + b * z - c * y, d * y - a * z + b * w + c * x, d * z + a * y - b * x + c * w, d * w - a * x - b * y - c * z];
/** Turned by so many degrees around, then forwards, then sideways. */
const turned = (around, forwards, sideways) => { const half = [around, forwards, sideways].map(angle => angle * RAD / 2), [[s, c], [t, d], [u, e]] = half.map(angle => [Math.sin(angle), Math.cos(angle)]); return times(times([0, s, 0, c], [t, 0, 0, d]), [0, 0, u, e]); };
/** It looks about, nods, blows its cheeks out and flaps its ears. */
export const CLIPS = {look: {length: LOOP, loop: true, keys: Array.from({length: LOOP / 8 + 1}, (_, k) => {
  const at = 2 * Math.PI * 8 * k / LOOP, flap = Math.max(0, Math.sin(at)) ** 2 * Math.sin(8 * at);
  return {tick: 8 * k, pose: {neck: {rotation: turned(16 * Math.sin(at), 6 * Math.sin(2 * at), 0)}, head: {rotation: turned(24 * Math.sin(at + .5) - 24 * Math.sin(.5) * Math.cos(at) ** 2, 13 * Math.sin(2 * at), 9 * Math.sin(at))}, 'ear-left': {rotation: turned(0, 0, 22 * flap)}, 'ear-right': {rotation: turned(0, 0, -22 * flap)}},
    morphs: {cheeks: Math.max(0, -Math.sin(at)) ** 2, brows: Math.max(0, Math.sin(at + 1.2)) ** 2 * Math.max(0, Math.sin(at)) ** .5}};
})}};
/** Skin above, and a collar under it that the neck bends out of: two parts of one surface. */
export const MATERIALS = [{name: 'skin', pbrMetallicRoughness: {baseColorFactor: [.72, .4, .26, 1], metallicFactor: 0, roughnessFactor: .62}}, {name: 'collar', pbrMetallicRoughness: {baseColorFactor: [.12, .2, .3, 1], metallicFactor: 0, roughnessFactor: .85}}];
const COLLAR = -.42;

/** The file that all of it starts from, of a surface as `evenSource` makes it. */
export function articulate({mesh: {positions, faces}, creases}) {
  const bones = positions.map(bonesAt), middle = ({vertices}) => vertices.reduce((sum, v) => sum + positions[v][1], 0) / 3;
  return cookFigureGlb({creases, mesh: {
    positions, faces: faces.map(face => ({...face, material: middle(face) < COLLAR ? 1 : 0})),
    groups: Object.fromEntries(RIG.bones.map(({name}) => [name, bones.map(share => share[name])])), shapes: Object.fromEntries(Object.entries(SHAPES).map(([name, at]) => [name, positions.map(at)])),
  }}, {rig: RIG, clips: CLIPS, materials: MATERIALS, name: 'bust'}).bytes;
}
/** That file taken apart: its one body, for the sculptor, and what makes a file of it again. */
export function reopen(bytes) {
  const figure = openFigure(bytes), [body] = figure.bodies;
  return {body, cook: document => figure.with({bust: document}).bytes};
}
