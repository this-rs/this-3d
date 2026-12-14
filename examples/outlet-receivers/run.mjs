import {createOutletReceivers} from './coordinator.mjs';
import {fixture} from './fixture.mjs';

const host = createOutletReceivers(fixture());
const initial = host.state();
let maxResidual = 0;
for (let i=0; i<40; i++) maxResidual = Math.max(maxResidual, Math.abs(host.advance(i).residual));
console.log(JSON.stringify({initial, final:host.state(), maxResidual}, null, 2));
