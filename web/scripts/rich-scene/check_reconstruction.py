"""Test fixture reconstruction on cached inputs, without network or renderer."""
import hashlib, json, os, pathlib, platform, shutil, subprocess, sys, tempfile

fixture = pathlib.Path(__file__).resolve().parent
prepared = pathlib.Path(sys.argv[1]).resolve()
manifest = json.loads((fixture/'manifest.json').read_text())

def sha(path):
 return hashlib.sha256(path.read_bytes()).hexdigest()

def run(script, output, env, refusal=None):
 result = subprocess.run([sys.executable, str(script), str(output)], env=env,
                         capture_output=True, text=True)
 if refusal is not None:
  if result.returncode == 0 or refusal not in result.stderr or (output/'prepared.json').exists():
   raise RuntimeError(f'Expected reconstruction refusal: {refusal}\n{result.stdout}\n{result.stderr}')
  print('Expected refusal:', refusal, flush=True)
  return
 if result.returncode:
  raise RuntimeError(result.stdout + '\n' + result.stderr)
 if json.loads((output/'prepared.json').read_text()) != manifest:
  raise RuntimeError('Replayed manifest differs')
 for scene in manifest['scenes']:
  file = scene['file']
  if sha(output/file) != scene['sha256'] or (output/file).read_bytes() != (prepared/file).read_bytes():
   raise RuntimeError('Replayed GLB differs: '+file)
 print('Exact reconstruction:', env.get('OPENBLAS_CORETYPE','default'), flush=True)

with tempfile.TemporaryDirectory(prefix='rich-scene-reconstruction-') as tmp:
 root = pathlib.Path(tmp)
 def output(name):
  out = root/name
  shutil.copytree(prepared/'sources', out/'sources')
  return out
 # The production CI admission runs on Linux x86_64. Replay a distinct, old
 # BLAS kernel there. Other architectures still replay the default kernel.
 env = os.environ.copy(); env.pop('OPENBLAS_CORETYPE',None); env['OPENBLAS_NUM_THREADS']='1'
 run(fixture/'prepare_scene.py', output('default'), env)
 if platform.machine().lower() in ('x86_64','amd64'):
  run(fixture/'prepare_scene.py', output('nehalem'), {**env,'OPENBLAS_CORETYPE':'Nehalem'})
 bad = output('corrupt-source')
 source = bad/'sources'/'rock.bin'; data = bytearray(source.read_bytes()); data[0] ^= 1; source.write_bytes(data)
 run(fixture/'prepare_scene.py', bad, env, 'AssertionError: rock.bin')
 # Only this disposable manifest is altered, never the trusted fixture.
 bad_fixture = root/'bad-fixture'; bad_fixture.mkdir()
 shutil.copyfile(fixture/'prepare_scene.py', bad_fixture/'prepare_scene.py')
 altered = json.loads((fixture/'manifest.json').read_text()); altered['scenes'][0]['sha256']='0'*64
 (bad_fixture/'manifest.json').write_text(json.dumps(altered))
 run(bad_fixture/'prepare_scene.py', output('corrupt-hash'), env,
     'Reconstruction differs from pinned manifest; do not cook')
