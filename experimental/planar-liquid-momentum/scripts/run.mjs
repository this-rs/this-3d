import fs from 'node:fs';
const [wasm,input,output]=process.argv.slice(2);
const {instance}=await WebAssembly.instantiate(fs.readFileSync(wasm),{});
for (const name of fs.readdirSync(input).filter(x=>x.endsWith('.bin')).sort()) {
  const data=fs.readFileSync(`${input}/${name}`);
  const p=instance.exports.allocate(data.length);
  new Uint8Array(instance.exports.memory.buffer,p,data.length).set(data);
  const result=instance.exports.execute(p,data.length);
  const address=Number(result&0xffffffffn), size=Number(result>>32n);
  fs.writeFileSync(`${output}/${name}`,new Uint8Array(instance.exports.memory.buffer,address,size));
}
