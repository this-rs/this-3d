import {createWorld} from '@this-rs/3d/world';
import {firstClearanceDifference,makeClearanceTrace} from './trace.mjs';

const direct=await makeClearanceTrace(createWorld);
const replay=await makeClearanceTrace(createWorld,{restoreAt:[direct.checkpointTick],
  fromReceipts:direct.frames.map(row=>row.receipt)});
const difference=firstClearanceDifference(direct,replay);
const {frames,...report}=direct;
console.log(JSON.stringify({...report,ticks:frames.length,receiptReplayDifference:difference},null,2));
if(!direct.pass||difference)process.exitCode=1;
