"""Small CC0 GLB scene fixtures, not a renderer. Exact original scan streams preserved."""
import concurrent.futures as cf, hashlib as h, json, math, pathlib as p, struct, subprocess, sys
from collections import Counter
import numpy as np
from PIL import Image
from fractions import Fraction

# Authoring math is part of the content-addressed fixture, not the renderer.
# np.dot / np.linalg.norm dispatch to CPU-specific BLAS implementations; the
# same orthogonal vectors can differ by a nonzero binary64 FMA residual.
# Define the reference three-term dot as rounded product followed by two
# correctly rounded fused steps, independently of BLAS or libm FMA availability.
# Fraction is standard-library exact arithmetic; float rounds to binary64.
def fma(a,b,c):
 return float(Fraction(float(a))*Fraction(float(b))+Fraction(float(c)))
def dot3(a,b):
 return fma(a[2],b[2],fma(a[1],b[1],float(a[0])*float(b[0])))

LOCK = p.Path(__file__).with_name('manifest.json')
if len(sys.argv)!=2: raise SystemExit('prepare_scene.py OUTPUT')
ROOT = p.Path(sys.argv[1]).resolve(); ROOT.mkdir(parents=True,exist_ok=True)
SRC = ROOT/'sources'; SRC.mkdir(exist_ok=True)
expected = json.loads(LOCK.read_text())
BASE = 'https://dl.polyhaven.org/file/ph-assets/'
assets = {
 'rock.gltf':('Models/gltf/1k/rock_09/rock_09_1k.gltf', 2745,'d12ac6e8433fe1346fe6945154269f66'),
 'rock.bin':('Models/gltf/8k/rock_09/rock_09.bin',286592,'6f2f71c9ca594566c1a3b29da27293a1'),
 'rock_normal.jpg':('Models/jpg/1k/rock_09/rock_09_nor_gl_1k.jpg',757031,'dc1a208133a23006582f792a309c2dcc'),
 'rock_base.jpg':('Models/jpg/1k/rock_09/rock_09_diff_1k.jpg',595103,'07f92b23d6e05fbd28cbabecdd98b321'),
 'rock_arm.jpg':('Models/jpg/1k/rock_09/rock_09_arm_1k.jpg',322950,'323d7cca17cd87656e7f80230a372368'),
 'wall_base.jpg':('Textures/jpg/1k/stone_wall/stone_wall_diff_1k.jpg',836975,'451e4c5e2309af341fcdc1f1d637b1d6'),
 'wall_normal.jpg':('Textures/jpg/1k/stone_wall/stone_wall_nor_gl_1k.jpg',1172420,'5c686c6c907ae2a1bb5c438ad96da055'),
 'wall_arm.jpg':('Textures/jpg/1k/stone_wall/stone_wall_arm_1k.jpg',586703,'d5d55c2e68c56448e4af54791da47a6d'),
}
def fetch(item):
 name,(url,size,md5) = item
 dst = SRC/name
 if not dst.exists():
  raw=subprocess.check_output(['curl','-fsSL','--retry','1','--max-time','60',BASE+url])
  if len(raw)!=size or h.md5(raw).hexdigest()!=md5: raise ValueError(f'Source mismatch {name}')
  dst.write_bytes(raw)
 raw=dst.read_bytes()
 assert len(raw)==size and h.md5(raw).hexdigest()==md5,name
 row=dict(url=BASE+url,bytes=size,md5=md5,sha256=h.sha256(raw).hexdigest())
 if name.endswith('.jpg'):
  with Image.open(dst) as im: im.verify()
  with Image.open(dst) as im: row.update(imageSize=im.size, mode=im.mode)
 return name,row
with cf.ThreadPoolExecutor(max_workers=3) as pool:
 provenance=dict(pool.map(fetch, assets.items()))
# Hashes independently frozen after the original source receipt, including SHA256 beyond MD5.
if json.loads(json.dumps(provenance)) != expected['sources']:
 raise ValueError('Pinned source manifest changed; do not cook')
rock=json.loads((SRC/'rock.gltf').read_text())
raw=(SRC/'rock.bin').read_bytes()
pos=np.frombuffer(raw,dtype='<f4',count=6628*3,offset=0).reshape(-1,3)
nrm=np.frombuffer(raw,dtype='<f4',count=6628*3,offset=79536).reshape(-1,3)
ind=np.frombuffer(raw,dtype='<u2',count=37248,offset=212096).reshape(-1,3)
assert ind.max()<len(pos) and np.isfinite(pos).all() and np.isfinite(nrm).all()
q,weld=np.unique(pos,axis=0,return_inverse=True)
assert len(q)>0
t=weld[ind]
g=Counter(tuple(sorted((int(a),int(b)))) for face in t for a,b in zip(face,np.roll(face,-1)))
oriented=Counter((int(a),int(b)) for face in t for a,b in zip(face,np.roll(face,-1)))
cross=np.cross(pos[ind[:,1]]-pos[ind[:,0]],pos[ind[:,2]]-pos[ind[:,0]])
area=np.linalg.norm(cross,axis=1)*0.5
avg=nrm[ind].mean(axis=1)
orient=np.einsum('ij,ij->i',cross,avg)
volume=float(np.einsum('ij,ij->i',pos[ind[:,0]],np.cross(pos[ind[:,1]],pos[ind[:,2]])).sum()/6)
scan_audit=dict(vertices=len(pos),triangles=len(ind),weldedVertices=len(q),boundaryEdges=sum(v==1 for v in g.values()),nonmanifoldEdges=sum(v>2 for v in g.values()),oppositeEdgePairs=sum(v==2 and oriented[(a,b)]==oriented[(b,a)]==1 for (a,b),v in g.items()),normalAgreement=float((orient>0).mean()),degenerateFaces=int((area<1e-14).sum()),signedVolume=volume,sourceDoubleSided=rock['materials'][0]['doubleSided'])
print('SCAN',json.dumps(scan_audit),flush=True)
# Source is marked doubleSided; produce an explicit front-only derivative only if normals are coherent.
# A closed visible front-facing surface is required; any open boundaries must be restricted to buried cut.
assert scan_audit['normalAgreement']>.99 and scan_audit['degenerateFaces']==0 and volume>0
bound=[i for e,v in g.items() if v==1 for i in e]
if bound:
 scan_audit['boundaryYRange']=[float(q[bound,1].min()),float(q[bound,1].max())]
 assert q[bound,1].max() < pos[:,1].min()+0.004, 'open edges are not confined to base; decline front-only derivative'
# Source rock has no authored TANGENT; original attributes are untouched, renderer must supply tangent basis.
# Build authored wall meshes by extruding polygons with outward normals and physical UVs.
class Mesh:
 def __init__(self):self.p=[];self.n=[];self.uv=[];self.i=[]
 def quad(self,points,normal_hint=None,uv_scale=2):
  a,b,c,d=map(lambda x:np.asarray(x,float),points)
  e=b-a; f=d-a; n=np.cross(e,f); n/=math.sqrt(dot3(n,n))
  if normal_hint is not None and dot3(n,normal_hint)<0:
   a,b,c,d=a,d,c,b; e=b-a; f=d-a; n=np.cross(e,f);n/=math.sqrt(dot3(n,n))
  t=e/math.sqrt(dot3(e,e)); s=np.cross(n,t)
  begin=len(self.p)
  for z in (a,b,c,d):
   self.p.append(z.tolist()); self.n.append(n.tolist())
   self.uv.append([float(dot3(z-a,t)/uv_scale),float(dot3(z-a,s)/uv_scale)])
  self.i += [begin,begin+1,begin+2,begin,begin+2,begin+3]
 def box(self,x0,x1,y0,y1,z0,z1):
  a,b,c,d=(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0)
  e,f,g,k=(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)
  for pts,n in [((a,b,c,d),(0,0,-1)),((e,f,g,k),(0,0,1)),((a,e,k,d),(-1,0,0)),((b,f,g,c),(1,0,0)),((a,b,f,e),(0,-1,0)),((d,c,g,k),(0,1,0))]:self.quad(pts,n)
 def wedge(self,cx,cy,r0,r1,theta0,theta1,z0,z1):
  q=lambda r,a,z:(cx+r*math.cos(a),cy+r*math.sin(a),z)
  a,b,c,d=q(r0,theta0,z0),q(r1,theta0,z0),q(r1,theta1,z0),q(r0,theta1,z0)
  e,f,g,k=q(r0,theta0,z1),q(r1,theta0,z1),q(r1,theta1,z1),q(r0,theta1,z1)
  mid=(theta0+theta1)*.5
  for pts,n in [((a,b,c,d),(0,0,-1)),((e,f,g,k),(0,0,1)),((a,d,k,e),(-math.cos(mid),-math.sin(mid),0)),((b,c,g,f),(math.cos(mid),math.sin(mid),0)),((a,b,f,e),(math.sin(theta0),-math.cos(theta0),0)),((d,c,g,k),(-math.sin(theta1),math.cos(theta1),0))]:self.quad(pts,n)
def structure(variant):
 m=Mesh()
 # compact courtyard, masonry wall, segmented arch and relief steps
 m.box(-4.3,4.3,-.25,0,-5,6.6)
 for x0,x1 in ((-4.3,-3.9),(3.9,4.3)):
  m.box(x0,x1,0,3,-4.7,4.0)
  m.box(x0-.08,x1+.08,3,3.18,-4.7,4.0)
 m.box(-4.3,4.3,0,3,-5,-4.6)
 m.box(-4.3,4.3,3,3.16,-5.08,-4.52)
 z0,z1=(.3,.85) if variant==0 else (-.9,-.35)
 opening=1.3
 # main portal: jambs with separate lintels and pilasters, no hidden closed aperture
 for x0,x1 in ((-3.9,-opening),(opening,3.9)):
  m.box(x0,x1,0,3.15,z0,z1)
 for sign in (-1,1):
  x=sign*(opening+.13)
  m.box(x-.13,x+.13,0,1.8,z0-.09,z1+.09)
  for y in (.16,1.65):
   m.box(x-.18,x+.18,y,y+.15,z0-.16,z1+.16)
 # Arch ring with independently tessellated wedge stones for actual silhouettes.
 for i in range(13):
  a=i*math.pi/13+.004; b=(i+1)*math.pi/13-.004
  m.wedge(0,1.8,opening,1.53,a,b,z0-.13,z1+.13)
 # Low bench, paving interruption and steps at far wall.
 for x in (-2.8,2.0):
  m.box(x,x+.8,0,.42,-3.6,-2.0)
  m.box(x-.06,x+.86,.42,.55,-3.7,-1.9)
 m.box(-2.2,2.2,0,.12,-4.4,-3.9)
 m.box(-2.1,2.1,.12,.24,-4.4,-4.1)
 return m,z0
def add_bin(data,align=4):
 while len(blob)%align: blob.extend(b'\0')
 off=len(blob);blob.extend(data);return off
def add_view(data,target=None):
 o=add_bin(data);v=dict(buffer=0,byteOffset=o,byteLength=len(data))
 if target:v['target']=target
 views.append(v);return len(views)-1
def add_acc(values,kind,component,target):
 dtype={5126:'<f4',5125:'<u4'}[component]
 ar=np.array(values,dtype=dtype)
 a=dict(bufferView=add_view(ar.tobytes(),target),componentType=component,count=len(ar),type=kind)
 if target==34962 and kind=='VEC3':
  a['min']=ar.min(axis=0).tolist();a['max']=ar.max(axis=0).tolist()
 acc.append(a);return len(acc)-1
def build(variant):
 global blob,views,acc
 blob=bytearray(raw);views=[dict(v) for v in rock['bufferViews']];acc=[dict(a) for a in rock['accessors']]
 mat0=json.loads(json.dumps(rock['materials'][0]));mat0['doubleSided']=False
 mat0['name']='rock_09_front_only_exterior'
 mat1=dict(name='stone_wall_CC0',doubleSided=False,normalTexture={'index':3},occlusionTexture={'index':5},pbrMetallicRoughness={'baseColorTexture':{'index':4},'metallicRoughnessTexture':{'index':5},'metallicFactor':0,'roughnessFactor':1})
 m,z0=structure(variant)
 # Check authored faces before writing.
 pp=np.array(m.p);nn=np.array(m.n);ii=np.array(m.i).reshape(-1,3)
 cr=np.cross(pp[ii[:,1]]-pp[ii[:,0]],pp[ii[:,2]]-pp[ii[:,0]])
 assert np.all(np.einsum('ij,ij->i',cr,nn[ii[:,0]])>0)
 wa=add_acc(m.p,'VEC3',5126,34962);wn=add_acc(m.n,'VEC3',5126,34962);wu=add_acc(m.uv,'VEC2',5126,34962);wi=add_acc(m.i,'SCALAR',5125,34963)
 imgs=[]
 for name in ('rock_normal.jpg','rock_base.jpg','rock_arm.jpg','wall_normal.jpg','wall_base.jpg','wall_arm.jpg'):
  imgs.append(dict(name=name,mimeType='image/jpeg',bufferView=add_view((SRC/name).read_bytes())))
 # Explicit reproducible artist layout; scan scaled uniformly. Sink source boundary into floor.
 # Low boulders at edges and larger focal stones at sides, never block arch centre path.
 positions=[(-2.7,.0,2.7,5.6),(-2.9,.0,3.3,3.0),(2.8,.0,2.9,5.2),(3.4,.0,2.6,3.1),(-2.9,.0,-1.8,4.7),(3.0,.0,-2.0,4.5),(-1.5,.0,-3.4,2.6),(1.6,.0,-3.3,2.7),(2.6,.0,-3.7,3.6),(-3.2,.0,-3.9,4.1),(-3.5,.0,.1,3.4),(3.5,.0,.0,3.8)]
 if variant:positions=positions[2:]+[(-2.0,.0,1.4,3.4),(2.0,.0,1.5,4.0)]
 nodes=[dict(name='authored_stone_courtyard',mesh=1)]
 for i,(x,y,z,scale) in enumerate(positions):
  angle=(i*1.73+variant*.4)
  # slight burial assures cut edge not visible; no geometry substitution.
  burial=max(.01,scale*(scan_audit.get('boundaryYRange',[0,0])[1]+.0001))
  nodes.append(dict(name='scan_rock_%02d'%i,mesh=0,translation=[x,y-burial,z],rotation=[0,math.sin(angle/2),0,math.cos(angle/2)],scale=[scale]*3))
 gltf=dict(asset=dict(version='2.0',generator='CC0 courtyard fixture packer'),scene=0,scenes=[dict(nodes=list(range(len(nodes))))],nodes=nodes,meshes=[rock['meshes'][0],dict(name='segmented_masonry',primitives=[dict(attributes=dict(POSITION=wa,NORMAL=wn,TEXCOORD_0=wu),indices=wi,material=1,mode=4)])],materials=[mat0,mat1],images=imgs,textures=[dict(source=i,sampler=0) for i in range(6)],samplers=[dict(magFilter=9729,minFilter=9987,wrapS=10497,wrapT=10497)],accessors=acc,bufferViews=views,buffers=[dict(byteLength=len(blob))])
 jj=json.dumps(gltf,separators=(',',':'),sort_keys=True).encode();jj+=b' '*(-len(jj)%4);bb=bytes(blob)+b'\0'*(-len(blob)%4)
 glb=struct.pack('<4sII',b'glTF',2,12+8+len(jj)+8+len(bb))+struct.pack('<I4s',len(jj),b'JSON')+jj+struct.pack('<I4s',len(bb),b'BIN\0')+bb
 name=f'courtyard-{variant+1}.glb';(ROOT/name).write_bytes(glb)
 validate(name)
 return dict(file=name,bytes=len(glb),sha256=h.sha256(glb).hexdigest(),trianglesPerScan=len(ind),scanPlacements=len(positions),masonryTriangles=len(m.i)//3,totalTriangles=len(ind)*len(positions)+len(m.i)//3,scene=dict(archZ=z0,physicalUVScaleM=2),sourceChanges=['doubleSided true -> false on exterior variant; source geometry/index/normal/UV byte-identical; source open base (if any) buried','scene placement/scale explicitly authored; no hidden substitute'],camera=[dict(eye=[3.5,2.15,5.5],at=[-.15,1.55,-1.8],fov=56),dict(eye=[.1,1.7,2.7],at=[.0,1.45,-3.3],fov=58),dict(eye=[.05,1.7,-1.9],at=[-.65,1.45,-4.4],fov=63)])
def validate(name):
 b=(ROOT/name).read_bytes();magic,v,size=struct.unpack_from('<4sII',b);assert magic==b'glTF' and v==2 and size==len(b)
 jn,jm=struct.unpack_from('<I4s',b,12);assert jm==b'JSON'
 j=json.loads(b[20:20+jn]);bn,bm=struct.unpack_from('<I4s',b,20+jn);assert bm==b'BIN\0';p0=28+jn;dat=b[p0:p0+bn]
 assert len(dat)==bn and len(b)==p0+bn and dat[:len(raw)]==raw
 assert j['buffers'][0]['byteLength']<=bn<=j['buffers'][0]['byteLength']+3
 for vw in j['bufferViews']:
  assert vw['byteOffset']%4==0 and vw['byteOffset']+vw['byteLength']<=j['buffers'][0]['byteLength']
 for a in j['accessors']:
  assert a['count']*{'SCALAR':1,'VEC2':2,'VEC3':3}[a['type']]*{5126:4,5125:4,5123:2}[a['componentType']]<=j['bufferViews'][a['bufferView']]['byteLength']
 for im in j['images']:
  vw=j['bufferViews'][im['bufferView']];image=dat[vw['byteOffset']:vw['byteOffset']+vw['byteLength']]
  assert image==(SRC/im['name']).read_bytes()
 assert all(not m.get('doubleSided') and m.get('alphaMode','OPAQUE')=='OPAQUE' for m in j['materials'])
 assert len(j['scenes'][0]['nodes'])==len(j['nodes'])
receipt=dict(targetCommit='9b19416aa65e8585e33afd57d9702201dbc39cb4',origin='Poly Haven CC0, https://polyhaven.com/license',sourcePages=['https://polyhaven.com/a/rock_09','https://polyhaven.com/a/stone_wall'],sources=provenance,scanAudit=scan_audit,scenes=[build(0),build(1)],status='GLB structural audit only; clusters cooker and GPU not executed')
if json.loads(json.dumps(receipt)) != expected:
 raise ValueError('Reconstruction differs from pinned manifest; do not cook')
(ROOT/'prepared.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps(receipt['scenes'],indent=2))
