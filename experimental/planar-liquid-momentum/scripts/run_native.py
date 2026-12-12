from pathlib import Path
import subprocess,sys
exe,inputs,outputs=sys.argv[1:]
for p in sorted(Path(inputs).glob('*.bin')):
    r=subprocess.run([exe],input=p.read_bytes(),capture_output=True,timeout=180)
    if r.returncode:raise RuntimeError((p.name,r.stderr.decode()))
    (Path(outputs)/p.name).write_bytes(r.stdout)
