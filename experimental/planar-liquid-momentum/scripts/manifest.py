from pathlib import Path
import hashlib,json,sys
p=Path(sys.argv[1]);hashes={}
for b in sorted((p/'packets').glob('*.bin')):
    values=[(p/t/b.name).read_bytes() for t in ('debug','release','wasm')]
    assert values[0]==values[1]==values[2],('target parity',b.name)
for b in sorted(p.rglob('*')):
    if b.is_file() and 'cargo-target' not in b.parts and b.name!='MANIFEST.json':hashes[str(b.relative_to(p))]=hashlib.sha256(b.read_bytes()).hexdigest()
(p/'MANIFEST.json').write_text(json.dumps(hashes,indent=2)+'\n')
print('PASS: identical actual Rust debug/release/WASM packets:',len(list((p/'packets').glob('*.bin'))))
