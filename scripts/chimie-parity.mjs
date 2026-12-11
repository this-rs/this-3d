// Test-only differential probe: reads the JS reference and the selected Rust source;
// the sole generated files are a temporary harness and executable under the OS temp dir.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const source = resolve(process.argv[2] ?? 'src/chimie.rs');
const ref = resolve(process.argv[3] ?? '/Users/triviere/projects/this-rs/obrain-demo/app/world');
const matter = await import(pathToFileURL(join(ref, 'matter.js')));
const laws = await import(pathToFileURL(join(ref, 'laws.js')));
const ids = Object.keys(matter.SUBSTANCES);
const temp = mkdtempSync(join(tmpdir(), 'chimie-diff-'));
const harness = `
#[path = ${JSON.stringify(source)}] mod chimie;
use chimie::*;
fn main() {
    for (i,s) in Substance::ALL.iter().enumerate() {
        println!("M\\t{}\\t{:.17}", i, s.molar_mass());
    }
    for (i,r) in REACTIONS.iter().enumerate() {
        let mut charge = Masses::default();
        for &(s,_) in r.inputs { if !s.is_gas() { charge.add(s, 1.0); } }
        let result = r.react(&charge).unwrap();
        println!("R\\t{}\\t{}\\t{:.17}", i,r.id,result.moles);
        for (j,s) in Substance::ALL.iter().enumerate() {
            println!("V\\t{}\\t{}\\t{:.17}\\t{:.17}", i,j,result.left.get(*s),result.made.get(*s));
        }
        println!("Z\\t{}\\t{}",i,r.react(&Masses::default()).is_none());
    }
    for fuel_i in 0..2 {
        let fuel = if fuel_i == 0 {Fuel::Bois} else {Fuel::Charbon};
        for furnace in [false,true] {
            for bellows in [false,true] {
                println!("T\\t{}\\t{}\\t{}\\t{:.17}",fuel_i,furnace,bellows,fire_temperature(fuel,furnace,bellows));
            }
            for (i,(mass,temp,mj)) in [(10.,850.,1.8),(1.,20.,0.),(2.5,500.,0.9)].into_iter().enumerate() {
                println!("F\\t{}\\t{}\\t{}\\t{:.17}",fuel_i,furnace,i,fuel_needed(fuel,furnace,mass,temp,mj));
            }
        }
    }
    let c = Masses::default().with(Substance::ChauxEteinte,1.).with(Substance::Co2,0.5);
    println!("G\\t{:.17}", REACTIONS[3].react(&c).unwrap().left.get(Substance::Co2));
}
`;
try {
  const file = join(temp, 'probe.rs'), bin = join(temp, 'probe');
  writeFileSync(file, harness);
  execFileSync(process.env.RUSTC ?? 'rustc', ['--edition=2024', '-A', 'dead_code', file, '-o', bin], {stdio:'inherit'});
  const lines = execFileSync(bin, {encoding:'utf8'}).trim().split('\n').map(l => l.split('\t'));
  const expected = matter.REACTIONS.map(r => {
    const charge = Object.fromEntries(Object.keys(r.in).filter(id => !matter.SUBSTANCES[id].gas).map(id => [id, 1]));
    return matter.react(r, charge);
  });
  let numeric = 0, reactionRows = 0, emptyRows = 0, gas;
  const near = (a,b,where) => { a=Number(a); assert.ok(Number.isFinite(a) && Math.abs(a-b) <= 1e-10 * Math.max(1,Math.abs(b)), `${where}: Rust ${a} != JS ${b}`); numeric++; };
  for (const [kind,a,b,c,d] of lines) {
    if (kind === 'M') near(b,matter.molarMass(ids[+a]),`molar ${ids[+a]}`);
    else if (kind === 'R') {assert.equal(b,matter.REACTIONS[+a].id); near(c,expected[+a].moles,`reaction ${b} moles`); reactionRows++;}
    else if (kind === 'V') {const id=ids[+b], e=expected[+a]; near(c,e.left[id] ?? 0,`left ${a} ${id}`); near(d,e.made[id] ?? 0,`made ${a} ${id}`);}
    else if (kind === 'Z') {assert.equal(b,'true'); assert.equal(matter.react(matter.REACTIONS[+a],{}),null); emptyRows++;}
    else if (kind === 'T') near(d,laws.fireTemperature({fuel:['bois','charbon'][+a],furnace:b==='true',bellows:c==='true'}),`fire ${a} ${b} ${c}`);
    else if (kind === 'F') {const [chargeKg,temperature,reactionMJ]=[[10,850,1.8],[1,20,0],[2.5,500,0.9]][+c]; near(d,laws.fuelNeeded({fuel:['bois','charbon'][+a],furnace:b==='true',chargeKg,temperature,reactionMJ}),`fuel ${a} ${b} ${c}`);}
    else if (kind === 'G') gas=Number(a);
    else throw Error(`unexpected row ${kind}`);
  }
  assert.equal(ids.length,23); assert.equal(reactionRows,matter.REACTIONS.length); assert.equal(emptyRows,matter.REACTIONS.length);
  const jsGas=matter.react(matter.REACTIONS[3],{chaux_eteinte:1,CO2:0.5}).left.CO2 ?? 0;
  console.log(`PASS: ${numeric} numeric comparisons; ${reactionRows} reactions, ${emptyRows} empty charges, 23 molar masses, 8 fire temperatures and 12 fuel cases.`);
  assert.equal(gas, 0.5); assert.equal(jsGas, 0);
  console.log(`Known edge, gas initially present: Rust left CO2=${gas}; JS left CO2=${jsGas}; ${gas===jsGas ? 'MATCH' : 'DIFFERENT (outside tested parity domain)'}.`);
  console.log('Scope: the nine reference reactions with 1 kg of each solid input, empty charges, molar masses and selected fire laws; not exhaustive parity.');
} finally { rmSync(temp,{recursive:true,force:true}); }
