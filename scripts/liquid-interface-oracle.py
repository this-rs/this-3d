#!/usr/bin/env python3
"""Independent exact-rational edge oracle for fixed P1 fixtures; no Rust stencil.

Reproduce committed data: python3 scripts/liquid-interface-oracle.py --check
All matrices, RHS, potentials, speeds and quadratic energies use Fraction.
The decimal file is a rounded presentation of those exact reference values.
"""
from fractions import Fraction as Q
from pathlib import Path
import sys

def solve(a,b):
    n=len(b);a=[r[:]+[v] for r,v in zip(a,b)]
    for c in range(n):
        p=next(r for r in range(c,n) if a[r][c]);a[c],a[p]=a[p],a[c]
        v=a[c][c];a[c]=[x/v for x in a[c]]
        for r in range(n):
            if r!=c:
                v=a[r][c];a[r]=[x-v*y for x,y in zip(a[r],a[c])]
    return [r[-1] for r in a]

def fixture(case):
    dims=(3,4,5);nx,ny,nz=dims;N=nx*ny*nz;h=Q(1,8) if case!=4 else Q(3,10)
    cells=[(i,j,k) for k in range(nz) for j in range(ny) for i in range(nx)]
    index={p:c for c,p in enumerate(cells)}
    if case==0: mask=[j<2 for i,j,k in cells]
    elif case==1: mask=[p in [(0,1,1),(2,2,3)] for p in cells]
    elif case==2: mask=[j==1 and k==2 and i in (0,2) for i,j,k in cells]
    elif case==3: mask=[True]*N
    else: mask=[(i+j+2*k)%5<2 for i,j,k in cells]
    periodic=(True,False,True) if case!=3 else (True,True,True)
    lengths=[(nx+1)*ny*nz,nx*(ny+1)*nz,nx*ny*(nz+1)]
    theta=[[Q(0)]*l for l in lengths];u=[[Q(0)]*l for l in lengths];edges=[]
    def face(a,p):
        i,j,k=p
        return (i+(nx+1)*(j+ny*k),i+nx*(j+(ny+1)*k),i+nx*(j+ny*k))[a]
    for axis in range(3):
        ext=list(dims);ext[axis]+=1
        for k in range(ext[2]):
            for j in range(ext[1]):
                for i in range(ext[0]):
                    p=[i,j,k];v=p[axis]
                    if v==dims[axis] and periodic[axis]:continue
                    l=p[:];r=p[:];l[axis]-=1
                    if v==0 and periodic[axis]:l[axis]=dims[axis]-1
                    if not(0<=l[axis]<dims[axis] and 0<=r[axis]<dims[axis]):continue
                    L=index[tuple(l)];R=index[tuple(r)];f=face(axis,p)
                    u[axis][f]=Q(((axis+1)*7+f*3)%19-9,128)
                    crossing=mask[L]!=mask[R]
                    if crossing:theta[axis][f]=[Q(1,16),Q(1,4),Q(3,4)][(f+axis)%3]
                    if v==0 and periodic[axis]:
                        t=p[:];t[axis]=dims[axis];theta[axis][face(axis,t)]=theta[axis][f];u[axis][face(axis,t)]=u[axis][f]
                    if mask[L] or mask[R]: edges.append((axis,f,L,R,theta[axis][f],v==0 and periodic[axis]))
    active=[c for c in range(N) if mask[c]];ai={c:i for i,c in enumerate(active)};n=len(active)
    a=[[Q(0) for _ in active] for _ in active];b=[Q(0) for _ in active]
    for axis,f,l,r,t,_ in edges:
        w=1/t if t else Q(1)
        for c,sgn in [(l,1),(r,-1)]:
            if mask[c]:
                i=ai[c];a[i][i]+=w;b[i]-=h*sgn*u[axis][f]
                other=r if c==l else l
                if mask[other]:a[i][ai[other]]-=w
    # Symmetry and SPD/quotient independently exact: symmetric elimination.
    assert all(a[i][j]==a[j][i] for i in range(n) for j in range(n))
    if all(mask):
        # Symmetrically remove gauge coordinate, then choose mean-zero gauge.
        sol=solve([r[1:] for r in a[1:]],b[1:]);sol=[Q(0)]+sol
        mean=sum(sol)/n;sol=[x-mean for x in sol]
    else:sol=solve(a,b)
    assert all(sum(x*y for x,y in zip(row,sol))==v for row,v in zip(a,b))
    q=[Q(0)]*N
    for c,v in zip(active,sol):q[c]=v
    star=[r[:] for r in u];energy0=energy1=edelta=Q(0)
    for axis,f,l,r,t,twin in edges:
        ell=h*(t if t else 1);du=-(q[r]-q[l])/ell;u[axis][f]+=du
        mass=h*h*ell
        energy0+=mass*star[axis][f]**2;energy1+=mass*u[axis][f]**2;edelta+=mass*du**2
        if twin:
            # f belongs to low plane; find matching high by known face layout.
            offset=[nx,ny*nx,nz*nx*ny][axis];u[axis][f+offset]=u[axis][f]
    assert energy1-energy0+edelta==0
    lines=[f'CASE {case} {float(h):.17g}', ' '.join(str(int(v)) for v in mask)]
    for values in theta+star+[q]+u:
        lines.append(' '.join(format(float(v),'.17g') for v in values))
    return '\n'.join(lines)+'\n'

out=''.join(fixture(c) for c in range(5));path=Path(__file__).resolve().parents[1]/'tests/data/liquid-interface-rational.txt'
if '--check' in sys.argv:
    assert path.read_text()==out,'rational oracle differs';print('5 exact-rational systems, energies and all omitted gauge equations: PASS')
else:path.write_text(out)
