// A narrow double of the `@obrain-db/js` binding, for runs with no native
// addon: the two fixed queries of `createObrainMemoryStore`, over an array of
// node properties. `nodes` can be serialised and handed to a new double to
// stand for closing and reopening the base.
import {deepEqual, ok} from 'node:assert/strict';

export function database(nodes=[]){
  const queries=[];
  return {nodes,queries,checkpoints:0,
    async execute(query,parameters){
      queries.push(query);
      ok(query.startsWith('MATCH (m:CharacterMemory) WHERE '),'a fixed query: '+query);
      for(const value of Object.values(parameters))ok(typeof value!=='string'||!query.includes(value),'values travel as parameters');
      const limit=Number(/LIMIT (\d+)$/.exec(query)[1]);
      const rows=parameters.rid!==undefined?nodes.filter(node=>node._uuid===parameters.rid)
        :nodes.filter(node=>node._agent===parameters.rspace&&node._class===parameters.rclass&&node._tick<=parameters.through).sort((a,b)=>a._order<b._order?1:a._order>b._order?-1:0);
      return {toArray:()=>rows.slice(0,limit).map(node=>({rid:node._uuid,rspace:node._agent,rclass:node._class,rkind:node._kind,rbody:node._incarnation,
        rtick:node._tick,rslot:node._ordinal,rpos:node._order,rdata:node._data}))};
    },
    createNode(labels,properties){deepEqual(labels,['CharacterMemory']);nodes.push({...properties});},
    checkpoint(){this.checkpoints++;},
    nodeCount(){return nodes.length;},
  };
}
