"""Lossless file conversion and evidence checks, no image generation."""
import pathlib as p,sys,hashlib as h,json
import numpy as np
from PIL import Image
root=p.Path(sys.argv[1])
for receipt in sorted(root.glob('*.receipt.json')):
 j=json.loads(receipt.read_text())
 for f in j['frames']:
  for row in f['files'].values():
   b=(root/row['name']).read_bytes()
   assert h.sha256(b).hexdigest()==row['sha256']
  rgba=root/f['files']['rgba']['name']
  seen=root/f['files']['seen.u32']['name']
  depth=root/f['files']['depth.f32']['name']
  w,hg=j['width'],j['height']
  img=Image.frombytes('RGBA',(w,hg),rgba.read_bytes());img.save(rgba.with_suffix('.png'))
  mask=(np.fromfile(seen,dtype='<u4').reshape(hg,w)!=0xffffffff).astype(np.uint8)*255
  assert int(np.count_nonzero(mask))==f['occupied']
  assert np.isfinite(np.fromfile(depth,dtype='<f4')).all()
  Image.fromarray(mask).save(seen.with_suffix('.mask.png'))
print('Verified and converted actual files only')
