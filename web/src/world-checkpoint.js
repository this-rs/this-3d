import {assertPhysicsCheckpointProducer} from './physics-checkpoint.js';

export const WORLD_SNAPSHOT_FORMAT='this.world.snapshot/2';

// Nested producers are rejected before fluid-state arrays or opaque physics
// bytes are touched. This header check intentionally does not attest contents.
export function assertWorldCheckpointProducer(snapshot,mode){
  if(snapshot?.format!==WORLD_SNAPSHOT_FORMAT)throw new TypeError('Unsupported World checkpoint format; expected '+WORLD_SNAPSHOT_FORMAT);
  assertPhysicsCheckpointProducer(snapshot.physics,mode);
}
