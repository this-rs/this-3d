// The scene under Node, in a project that installed the package and has no Three: prints a frame for each tick.
import {readFileSync} from 'node:fs';
import {approve, open, play} from './run.mjs';
import {fixture} from './scene.mjs';

const told = fixture(), world = await open(told, await approve(new Uint8Array(readFileSync(new URL('bust.glb', import.meta.url)))));
try { const {frames, rays, refusals: [{tick, why, before, after}]} = play(world, told); console.log(JSON.stringify({frames, rays, refused: {tick, why, untouched: before === after}})); } finally { world.dispose(); }
