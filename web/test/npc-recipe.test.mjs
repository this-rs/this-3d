import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {deserialize, serialize} from 'node:v8';
import {createObrainMemoryStore} from '@this-rs/3d/narrative';
import {actOne, actTwo, controls} from '../examples/npc-story/recipe.mjs';
import {database} from '../support/obrain-double.mjs';

// What crosses the restart: bytes on disk for the world and the tables, and the base itself.
const reopen=db=>database(JSON.parse(JSON.stringify(db.nodes)));
const across=value=>deserialize(serialize(value));

test('two characters, one obstacle, a restart and another body: only the one who met it finds the sourced fact again',async()=>{
  const first=database();
  const one=await actOne({store:createObrainMemoryStore(first)});
  ok(one.facts.notedAt>100&&one.facts.pendingAtSave>0&&first.nodes.length>40,JSON.stringify([one.facts.notedAt,one.facts.pendingAtSave,first.nodes.length]));
  // A new process: nothing is shared with the first but what was written out.
  const second=reopen(first),saved=across(one.saved),facts=across(one.facts);
  const two=await actTwo({store:createObrainMemoryStore(second),saved,facts,count:async()=>second.nodeCount()});
  deepEqual(two.resumed,{published:0,kept:one.facts.pendingAtSave});
  ok(two.records>first.nodes.length&&two.saidAt>one.facts.tick&&two.eastmost<-3.5);
  // The same two acts again from scratch give the same world, tick for tick: nothing here depends on the clock.
  const twin=database();
  const again=await actOne({store:createObrainMemoryStore(twin)});
  deepEqual([again.facts.checkpoint,again.facts.source,twin.nodes],[one.facts.checkpoint,one.facts.source,first.nodes]);
  const other=reopen(twin);
  deepEqual((await actTwo({store:createObrainMemoryStore(other),saved:across(again.saved),facts:across(again.facts)})).checkpoint,two.checkpoint);
  deepEqual(other.nodes,second.nodes);
  // The negative controls, on the base as act two left it.
  const third=reopen(second);
  const checked=await controls({store:createObrainMemoryStore(third),saved,facts,count:async()=>third.nodes.filter(node=>node._agent.includes('/main/')).length});
  equal(checked.records.after,checked.records.before,'the controls wrote nothing on main');
  ok(third.nodes.some(node=>node._agent.endsWith('/retry/mara'))&&checked.retriedUntil>facts.tick);
  // What the turns cost, reported and not promised.
  const cost=two.metrics.mara;
  ok(cost.contextBytes.max<=8192&&cost.turns>3&&cost.decisions.rejected===0&&cost.records.kept>=1,JSON.stringify(cost));
});

test('the engine imports neither the cast, nor the story, nor a store, a harness or a model',()=>{
  const sources=new URL('../src/',import.meta.url);
  const imports=file=>[...readFileSync(new URL(file,sources),'utf8').matchAll(/(?:^|\n)\s*(?:import|export)[^'"\n]*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match=>match[1]??match[2]);
  const files=readdirSync(sources).filter(name=>name.endsWith('.js'));
  const graph=new Map(files.map(file=>[file,imports(file)]));
  // The modules of this lot depend on almost nothing: how a document is copied, which depends on nothing, and who decides when.
  deepEqual(['narrative.js','detached.js','incarnation.js','embodiment.js'].map(file=>graph.get(file)),[['./detached.js'],[],['./decision-scheduler.js'],[]]);
  // Nothing in the package names a database, a harness or a model provider as a dependency.
  const bare=[...new Set([...graph.values()].flat().filter(specifier=>!specifier.startsWith('.')))].sort();
  deepEqual(bare.filter(specifier=>/obrain|harness|llm|openai|anthropic|ollama/i.test(specifier)),[]);
  const manifest=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  deepEqual(Object.keys({...manifest.dependencies,...manifest.peerDependencies,...manifest.optionalDependencies}).filter(name=>/obrain|harness|llm|openai|anthropic/i.test(name)),[]);
  // And nothing imports them back: the world, its modules and the entry point run without them.
  const users=[...graph].filter(([file,list])=>list.some(specifier=>/(?:narrative|incarnation|embodiment)\.js$/.test(specifier))).map(([file])=>file);
  deepEqual(users,[]);
  ok(files.includes('world.js')&&files.includes('index.js')&&files.length>60);
});
