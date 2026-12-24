// The figure of this example: where it starts from, how finely it is cut, and the strokes that make another one of it.
import {CORNERS, POINTS} from './start.mjs';

const threes = list => Array.from({length: list.length / 3}, (_, k) => list.slice(3 * k, 3 * k + 3));
/** What it starts from, as the editor and the cook take it. */
export const start = () => ({positions: threes(POINTS), faces: threes(CORNERS).map(vertices => ({vertices}))});
/** Triangles of one size before it is cut: a brush then finds as many points everywhere. */
export const EVEN = {op: 'remesh', mode: 'isotropic', edge_length: .0472, iterations: 8, angle: 60};
/** How many times each level is cut in four. From afar, from nearer, and what is seen from close by. */
export const LEVELS = Object.freeze({far: 1, medium: 2, near: 3});

// Sixty-one curls, one after the other, from the top of the head down to the neck.
const CURLS = [
  [0, .71, .049], [.057, .702, -.062], [-.106, .693, .009], [.1, .687, .076], [-.025, .686, -.141], [-.084, .677, .132], [.16, .662, -.043],
  [-.158, .657, -.082], [.066, .661, .181], [.077, .654, -.187], [-.186, .636, .087], [.203, .628, .064], [-.114, .635, -.197], [-.051, .634, .233],
  [.193, .613, -.136], [-.236, .601, -.031], [.011, .613, -.267], [.259, .576, -.012], [-.209, .58, -.174], [.164, .576, -.236], [-.271, .554, .061],
  [-.094, .567, -.294], [.273, .535, -.114], [-.28, .528, -.101], [.084, .542, -.32], [.303, .505, .052], [-.202, .517, -.261], [.243, .502, -.225],
  [-.318, .485, .002], [-.033, .503, -.361], [.323, .466, -.059], [-.288, .468, -.181], [.168, .472, -.327], [-.161, .458, -.34],
  [.306, .434, -.179], [-.338, .425, -.073], [.049, .439, -.395], [.351, .406, .013], [-.268, .412, -.264], [.245, .405, -.296], [-.092, .4, -.402],
  [.348, .373, -.113], [-.338, .37, -.154], [.139, .374, -.392], [-.222, .357, -.342], [.308, .343, -.241], [-.004, .339, -.436],
  [-.316, .316, -.238], [.222, .311, -.357], [-.153, .299, -.408], [.353, .285, -.169], [.092, .275, -.437], [-.273, .26, -.318], [.29, .251, -.297],
  [-.065, .236, -.449], [-.349, .224, -.196], [.182, .212, -.404], [-.208, .198, -.387], [.34, .192, -.223], [.033, .17, -.457], [-.31, .163, -.276],
];
/** What the strokes are, in their order: curls first, then what is on both sides alike, two horns drawn out in four pulls each among them. */
export const STROKES = [...CURLS.map(center => ({brush: 'inflate', center, radius: .07, strength: .04, falloff: 'sphere'})), ...[
  {brush: 'inflate', center: [.232, .55, .181], radius: .11, strength: .03},
  {brush: 'grab', center: [.249, .572, .194], radius: .115, direction: [.09, .08, .03]},
  {brush: 'grab', center: [.339, .652, .224], radius: .1, direction: [.07, .1, -.01]},
  {brush: 'grab', center: [.409, .752, .214], radius: .085, direction: [.02, .11, -.05]},
  {brush: 'grab', center: [.429, .862, .164], radius: .07, direction: [-.03, .09, -.06]},
  {brush: 'inflate', center: [.176, .325, .414], radius: .08, strength: .022},
  {brush: 'inflate', center: [.283, .045, .337], radius: .13, strength: .02},
].map(stroke => ({...stroke, symmetry: ['x']}))].map(stroke => ({op: 'sculpt', ...stroke}));
