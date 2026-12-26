#!/usr/bin/env python3
"""Read-only by default. Optional output path creates a new diagnostic GLB, never overwrites."""
import argparse, collections, hashlib, io, json, math, pathlib, struct, subprocess
from PIL import Image, __version__ as pillow_version
parser=argparse.ArgumentParser()
parser.add_argument('source_dir',type=pathlib.Path)
parser.add_argument('mikk_module',type=pathlib.Path)
parser.add_argument('--output',type=pathlib.Path)
args=parser.parse_args()
P=args.source_dir.resolve()
M=args.mikk_module.resolve()
SHA=lambda x: hashlib.sha256(x).hexdigest()
assert SHA(M.read_bytes())=='851a109d9a418d78f7c731fe2c14350728bbd7ab4168b72a23927a7fc2ff339e'
g=(P/'rock_09_1k.gltf').read_bytes(); data=(P/'rock_09.bin').read_bytes()
assert SHA(g)=='636e57eb0090889627da18edaec202ff9f65f83101b94f91b7da4d21dc080ab9'
assert SHA(data)=='780c37d6fc11ca3a01c3763535ef883908b6007271a46bd446d2289ded820751'
d=json.loads(g); a=d['meshes'][0]['primitives'][0]['attributes']
assert a=={'POSITION':0,'NORMAL':1,'TEXCOORD_0':2}
assert d['materials'][0]['doubleSided'] is True and d['samplers'][0]['minFilter']==9987
views=d['bufferViews']
def raw(k):
 v=views[k]; assert v['buffer']==0; return data[v['byteOffset']:v['byteOffset']+v['byteLength']]
P0,N0,U0,I0=map(raw,range(4)); I=[i[0] for i in struct.iter_unpack('<H',I0)]
assert len(I)==37248 and len(P0)==len(N0)==6628*12 and len(U0)==6628*8
def expand(b,s): return b''.join(b[i*s:(i+1)*s] for i in I)
p,n,u=expand(P0,12),expand(N0,12),expand(U0,8)
# The installed Three 0.187.0 MikkTSpace JS port explicitly changes some edge buckets
# from C reference. Use its actual per-corner generation and Three's documented glTF
# sign convention; do not claim exact reference C parity.
js=r"""import fs from 'node:fs'; import {pathToFileURL} from 'node:url';
const {generateTangents}=await import(pathToFileURL(process.argv[1]).href);
const b=fs.readFileSync(0), cnt=b.readUInt32LE(0); let o=4;
const get=k=>{let v=new Float32Array(cnt*k);for(let i=0;i<v.length;i++,o+=4)v[i]=b.readFloatLE(o);return v;};
const t=generateTangents(get(3),get(3),get(2));if(o!==b.length||t.length!==cnt*4)throw Error('length');
const out=Buffer.alloc(t.length*4);
for(let i=0;i<t.length;i++){if(!Number.isFinite(t[i]))throw Error('nonfinite');out.writeFloatLE(i%4===3?-t[i]:t[i],4*i);}
process.stdout.write(out);"""
T=subprocess.check_output(['node','--input-type=module','-e',js,str(M)],input=struct.pack('<I',len(I))+p+n+u)
assert T==subprocess.check_output(['node','--input-type=module','-e',js,str(M)],input=struct.pack('<I',len(I))+p+n+u)
assert len(T)==16*len(I)
# No cross-source welding; exact bits, including signed zero.
mapping={}; expanded=[bytearray() for _ in range(4)]; chosen=[]; indices=[]
for j,i in enumerate(I):
 t=T[j*16:j*16+16]; key=(i,t)
 if key not in mapping:
  mapping[key]=len(mapping); chosen.append(i)
  for dst,src,s in zip(expanded,[P0,N0,U0,T],[12,12,8,16]):
   ii=j if src is T else i; dst.extend(src[ii*s:(ii+1)*s])
 indices.append(mapping[key])
assert len(mapping)<=120000 and len(indices)//3<=160000
for j,i in enumerate(indices):
 assert chosen[i]==I[j]
 for src,dst,s in zip([p,n,u,T],expanded,[12,12,8,16]):
  assert src[j*s:(j+1)*s]==dst[i*s:(i+1)*s]
# Independent strict f64 Bernstein coefficient diagnostic, not native renderer proof.
dot=lambda a,b:sum(x*y for x,y in zip(a,b))
cross=lambda a,b:(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
normalize=lambda a:tuple(x/math.hypot(*a) for x in a)
det=lambda a,b,c:dot(a,cross(b,c))
ns=list(struct.iter_unpack('<fff',n)); ts=list(struct.iter_unpack('<ffff',T))
assert all(t[3] in (-1,1) and all(-1<=v<=1 for v in t) for t in ts)
assert all(0.99999<=math.hypot(*t[:3])<=1.00001 for t in ts)
orth=max(abs(dot(normalize(n0),normalize(t[:3]))) for n0,t in zip(ns,ts))
assert orth<1e-5
frames=[]
for n0,t in zip(ns,ts):
 nn=normalize(n0); tt=normalize(t[:3]); bb=normalize(tuple(x*t[3] for x in cross(nn,tt))); frames.append((tt,bb,nn))
mincoef=1.; bad=[]
for k in range(0,len(indices),3):
 f=frames[k:k+3]; assert ts[k][3]==ts[k+1][3]==ts[k+2][3]
 sign=math.copysign(1,det(*f[0])); s=collections.defaultdict(list)
 for i in range(3):
  for j in range(3):
   for h in range(3):
    key=((i,j,h).count(0),(i,j,h).count(1))
    s[key].append(sign*det(f[i][0],f[j][1],f[h][2]))
 c=min(sum(v)/len(v) for v in s.values()); mincoef=min(c,mincoef)
 if not c>1e-10: bad.append((k//3,c))
# Exact one-slot core profile only; no texture resampling.
bin=bytearray(); vs=[]; ac=[]
def add_view(chunk,target=None):
 bin.extend(b'\0'*(-len(bin)%4)); item={'buffer':0,'byteOffset':len(bin),'byteLength':len(chunk)}
 if target is not None:item['target']=target
 vs.append(item);bin.extend(chunk);return len(vs)-1
for i,x in enumerate(expanded):
 typ=['VEC3','VEC3','VEC2','VEC4'][i]; acc={'bufferView':add_view(x,34962),'componentType':5126,'count':len(mapping),'type':typ}
 if i==0: acc.update(min=d['accessors'][0]['min'],max=d['accessors'][0]['max'])
 ac.append(acc)
fmt='H' if len(mapping)<=65536 else 'I'
ac.append({'bufferView':add_view(struct.pack('<'+fmt*len(indices),*indices),34963),'componentType':5123 if fmt=='H' else 5125,'count':len(indices),'type':'SCALAR'})
images=[]; tex=[]; raster=[]
for i,src in enumerate([1,2,0]):
 f=P/d['images'][src]['uri']; im=Image.open(f).convert('RGB'); val=im.tobytes(); assert im.size==(1024,1024)
 if i==2:assert im.getextrema()[2][0]>=128
 dst=io.BytesIO();Image.frombytes('RGB',im.size,val).save(dst,format='PNG'); png=dst.getvalue();assert Image.open(io.BytesIO(png)).tobytes()==val
 images.append({'mimeType':'image/png','bufferView':add_view(png)})
 tex.append({'source':i,'sampler':0});raster.append([f.name,SHA(f.read_bytes()),SHA(val),SHA(png),len(png)])
bin.extend(b'\0'*(-len(bin)%4))
doc={'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0}],
'meshes':[{'primitives':[{'attributes':{'POSITION':0,'NORMAL':1,'TEXCOORD_0':2,'TANGENT':3},'indices':4,'mode':4,'material':0}]}],
'materials':[{'name':'slot-0','pbrMetallicRoughness':{'baseColorTexture':{'index':0},'metallicRoughnessTexture':{'index':1},'metallicFactor':0},'normalTexture':{'index':2}}],
'bufferViews':vs,'accessors':ac,'images':images,'textures':tex,'samplers':[{'magFilter':9729,'minFilter':9729,'wrapS':10497,'wrapT':10497}],'buffers':[{'byteLength':len(bin)}]}
j=json.dumps(doc,separators=(',',':')).encode();j+=b' '*(-len(j)%4)
glb=struct.pack('<IIIII',0x46546c67,2,len(j)+len(bin)+28,len(j),0x4e4f534a)+j+struct.pack('<II',len(bin),0x004e4942)+bin
assert len(glb)<=8*1024*1024
receipt={'profile':'one-sided linear-repeat without mips, not source-equivalent','algorithm':'Three 0.187.0 MikkTSpace JS port with documented negateSign=true','pillow':pillow_version,'old_vertices':len(P0)//12,'new_vertices':len(mapping),'triangles':len(I)//3,'split_vertices':len(mapping)-len(P0)//12,'corner_mapping_sha256':SHA(struct.pack('<'+'I'*len(indices),*indices)),'expanded_position_sha256':SHA(p),'expanded_normal_sha256':SHA(n),'expanded_uv_sha256':SHA(u),'tangent_sha256':SHA(T),'w_hist':dict(collections.Counter(t[3] for t in ts)),'max_abs_n_dot_t':orth,'f64_certificate_min_coefficient':mincoef,'f64_certificate_failures':len(bad),'first_bad_faces':bad[:8],'glb_bytes':len(glb),'glb_sha256':SHA(glb),'texture_receipts':raster,'native_engine_admission':'not run'}
assert SHA(glb)=='e094b18eb75b5329f3c22abbe71fa04631d23ea45eace5c950d9a5be6ddddcaf', 'canonical clean witness differs'
print(json.dumps(receipt,indent=2))
if args.output is not None:
 assert not bad,'f64 certificate diagnostic refused; no output'
 with args.output.open('xb') as f:f.write(glb)
