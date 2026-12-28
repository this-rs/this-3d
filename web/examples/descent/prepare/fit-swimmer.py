"""Fit CC0 MakeHuman source assets to the Nadir rig. See ../README.md."""
from collections import defaultdict
import json
from pathlib import Path
import sys

import numpy as np
from scipy.spatial.transform import Rotation
from scipy.sparse import coo_matrix

data = Path(sys.argv[1])
vertices, groups = [], defaultdict(list)
with (data / '3dobjs/base.obj').open() as mesh:
    for line in mesh:
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            vertices.append(list(map(float, p[1:4])))
        if p[0] == 'g':
            group = p[1]
        if p[0] == 'f':
            groups[group].append([int(i.split('/')[0])-1 for i in p[1:]])
V = np.array(vertices)
for name, weight in [('caucasian-male-young', 1),
                     ('universal-male-young-maxmuscle-averageweight', .46)]:
    target = np.loadtxt(data / 'targets/macrodetails' / (name + '.target'))
    V[target[:, 0].astype(int)] += weight * target[:, 1:]


def center(name):
    return V[np.unique(groups['joint-' + name])].mean(0)


# Helpers provide pivots only. Body vertices precede all helper groups.
n = 13380
P=V[:n].copy()
x,y,z=P.T
W=np.zeros((n,15))
fingers = np.zeros((n, 16))
for name,pairs in json.loads((data / 'rigs/default_weights.mhw').read_text())['weights'].items():
    i=9 if name.endswith('.L') else 3
    for j,part in enumerate(['upperleg','lowerleg','foot toe','upperarm','lowerarm','wrist finger metacarpal']):
        if name.startswith(tuple(part.split())):
            ix,wt=np.array(pairs).T
            mask=ix<n
            W[ix[mask].astype(int),i+j]+=wt[mask]
            if name.startswith('finger'):
                digit, link = map(int, name[6:].split('.')[0].split('-'))
                fingers[ix[mask].astype(int), 3*(digit-1)+link] += wt[mask]


def blend(x,lo,hi):
    q=np.clip((x-lo)/(hi-lo),0,1)
    return q*q*(3-2*q)


# Straighten the legs, then rotate each A-pose segment onto negative Y.
h=blend(y,6.65,7.36)
B=np.array([x*(.1+.011*h),np.interp(y,[-8.181,-7.458,-3.109,1.152,5.815,6.865,7.08,8.18,9.3],[.001,.08,.505,.93,1.392,1.514,1.54,1.659,1.78]),z*(.10+.01*h)-.019-.020*h]).T
leg=W[:,3:6].sum(1)+W[:,9:12].sum(1)
B[:,0]-=np.sign(x)*np.interp(y,[-7.458,-3.109,1.152],[.102,.0585,.0158])*leg
B[:,2]+=np.interp(y,[-7.458,-3.109,1.152],[0,-.0118,.0228])*leg
arm=W[:,6:9].sum(1)+W[:,12:15].sum(1)
C=B*(1-arm[:,None])
for name,s,j in [('l',1,12),('r',-1,6)]:
    def rotate(a,b,u,v,thick):
        p0=center(name+'-'+a);delta=center(name+'-'+b)-p0
        l=np.linalg.norm(delta);axis=delta/l
        r=Rotation.align_vectors(np.array([[0.,-1.,0.]]),axis[None,:])[0]
        return r.apply(P-p0)*[thick,(u-v)/l,thick]+[s*.186,u,0]
    upper=rotate('shoulder','elbow',1.392,1.11,.101)
    lower=rotate('elbow','hand',1.11,.85,.101)
    C+=upper*W[:,j:j+1]+lower*W[:,j+1:j+3].sum(1)[:,None]
# Smooth the enclosed suit across the hips, deltoid and foot.
Q=np.array(groups['body'])
assert Q.shape == (13378, 4) and Q.max() < n
i=Q.flatten();k=np.roll(Q,1,1).flatten()
A=coo_matrix((np.ones(2*len(i)),(np.r_[i,k],np.r_[k,i])),shape=(n,n)).tocsr()
A=A.multiply(1/A.sum(1))
for k in range(6):
    mask=np.maximum.reduce([.32*blend(arm,0,.4)*blend(C[:,1],1.2,1.34),.6*blend(y,2.4,1.4)*blend(y,-.6,.6),.32*blend(y,6,5)*blend(y,1.,2.)*(1-arm),.45*blend(y,-7,-7.7)])
    C+=(A@C-C)*mask[:,None]
C[:,0]+=np.sign(x)*arm*np.maximum(0,.84-C[:,1])*.125
# Wetsuit thickness around the deltoid and a relaxed palm
Y=C[:,1]
d=arm*blend(Y,.835,.94)*blend(Y,1.43,1.35)
C[:,0]+=(C[:,0]-.186*np.sign(x))*.155*d+np.sign(x)*.007*d
C[:,2]*=1+.095*d
C[:,2]*=1-.23*blend(Y,.833,.695)*arm
C[:,0]+=np.sign(x)*.009*arm*blend(Y,.82,.745)
# Restrict each vertex to two neighbouring weighted transforms.
W[:,0]=np.maximum(0,1-arm-leg)
W[:,2]=W[:,0]*blend(Y,1.465,1.559)
W[:,1]=(W[:,0]-W[:,2])*blend(Y,.98,1.18)
W[:,0]-=W[:,1]+W[:,2]
for j in [3,9]:
    def joint(a,b,w):
        v=W[:,a]+W[:,b]
        W[:,a]=v*w
        W[:,b]=v*(1-w)
    joint(j+3,j+4,blend(Y,1.044,1.176))
    joint(j+4,j+5,blend(Y,.818,.886))
    joint(j,j+1,blend(Y,.435,.575))
    joint(j+1,j+2,blend(Y,.04,.13))
ids=np.argsort(-W,axis=1)[:,:2]
weights=np.take_along_axis(W,ids,axis=1)
rig=np.c_[ids,weights[:,1]/weights.sum(1)]
rig[weights[:,1]==0,1]=rig[weights[:,1]==0,0]
tri=Q[:,[0,1,2,0,2,3]].reshape(-1,3)
# Index zero keeps the palm fixed. Preserve knuckle blends through LOD
# simplification, mirroring the left and right fingers in the shader.
fingers[:, 0] = np.maximum(0, 1-fingers.sum(1))
bones = np.argsort(-fingers, axis=1)[:, :2]
links = np.take_along_axis(fingers, bones, axis=1)
bones[links[:, 1] == 0, 1] = bones[links[:, 1] == 0, 0]
np.c_[bones, links[:, 1]/links.sum(1)].astype('<f4').tofile('digits')
C.astype('<f4').tofile('xyz')
np.c_[rig,arm].astype('<f4').tofile('skin')
tri.astype('<u4').tofile('idx')
