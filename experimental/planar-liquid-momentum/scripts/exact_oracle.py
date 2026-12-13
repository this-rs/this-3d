#!/usr/bin/env python3
"""Independent physical prism graph and Fraction audit. No runtime source imports."""
from fractions import Fraction as Q
from pathlib import Path
import struct,json,sys,math,copy
from functools import lru_cache

def pack(values):return struct.pack('<'+'d'*len(values),*values)
def unpack(blob):return list(struct.unpack('<'+'d'*(len(blob)//8),blob))
def exact(x):return Q(float(x))
def model(n,m,alpha,h=1,rho=1000,axis=0,reflection=0,swap=False):
    shape=[n]*3; other=[a for a in range(3) if a!=axis]; L=m+(alpha!=0);T=n*n;P=L*T;sgn=(-1)**reflection
    d=[Q(h)]*m+([Q(h)*Q(alpha)] if alpha else []);A=Q(h)**2
    idx=lambda i,j,k:i+L*((j%n)+n*(k%n))
    faces=[]
    # Build by physical interfaces; outgoing coordinate basis, separate wall trace.
    for k in range(n):
      for j in range(n):
       for i in range(L+1):
        left=idx(i-1,j,k) if i else None;right=idx(i,j,k) if i<L else None
        ell=(d[i-1] if i else Q(0))+(d[i] if i<L else Q(0))
        faces.append(dict(pos=(i,j,k),axis=axis,area=A,mass=Q(rho)*A*ell/2,left=left,right=right,sign=sgn,wall=i==0,surface=i==L))
    for component in other:
     for k in range(n):
      for j in range(n):
       for i in range(L):
        neighbor=idx(i,j+1,k) if component==other[0] else idx(i,j,k+1)
        faces.append(dict(pos=(i,j,k),axis=component,area=d[i]*h,mass=Q(rho)*d[i]*A,left=idx(i,j,k),right=neighbor,sign=1,wall=False,surface=False))
    C=[0.0]*(n**3)
    for k in range(n):
     for j in range(n):
      for i in range(L):
       xyz=[0]*3;xyz[axis]=n-1-i if reflection else i;xyz[other[0]]=j;xyz[other[1]]=k
       C[xyz[0]+n*(xyz[1]+n*xyz[2])]=1.0 if i<m else float(alpha)
    return dict(n=n,m=m,alpha=alpha,h=Q(h),rho=Q(rho),axis=axis,reflection=reflection,other=other,L=L,P=P,F=len(faces),faces=faces,C=C,d=d,V=[d[i%L]*A for i in range(P)])

def B(g,u):
    b=[Q(0)]*g['P']
    for f,x in zip(g['faces'],u):
      q=f['sign']*f['area']*x
      if f['left'] is not None:b[f['left']]+=q
      if f['right'] is not None:b[f['right']]-=q
    return b

def BT(g,p,datum=Q(0)):
    return [f['sign']*f['area']*((p[f['left']]+datum if f['left'] is not None else 0)-(p[f['right']]+datum if f['right'] is not None else 0)) for f in g['faces']]

def solve(g,star):
    N=g['P'];a=[[Q(0)]*(N+1) for _ in range(N)]
    rhs=B(g,[0 if f['wall'] else u for f,u in zip(g['faces'],star)])
    for i in range(N):a[i][-1]=-rhs[i]
    for f in g['faces']:
      if f['wall']:continue
      entries=[(f['left'],f['sign']*f['area']),(f['right'],-f['sign']*f['area'])]
      for i,x in entries:
       if i is not None:
        for j,y in entries:
         if j is not None:a[i][j]+=x*y/f['mass']
    for i in range(N):
      den=a[i][i];assert den>0
      for k in range(i+1,N):
        q=a[k][i]/den
        if q:
          for j in range(i+1,N+1):a[k][j]-=q*a[i][j]
          a[k][i]=0
    x=[Q(0)]*N
    for i in reversed(range(N)):x[i]=(a[i][-1]-sum(a[i][j]*x[j] for j in range(i+1,N)))/a[i][i]
    return x

# Certified rational trig: Machin + Taylor, no libm assumptions.
def atan_bounds(x):
    s=sum((-1)**k*x**(2*k+1)/Q(2*k+1) for k in range(160));e=x**321/Q(321)
    return s,s+e
p5=atan_bounds(Q(1,5));p239=atan_bounds(Q(1,239));PI=(16*p5[0]-4*p239[1],16*p5[1]-4*p239[0])
# Outward dyadic reduction is exact rational enclosure, not a libm approximation.
SCALE=1<<256
PI=(Q((PI[0]*SCALE).__floor__(),SCALE),Q((PI[1]*SCALE).__ceil__(),SCALE))
def trig(x,cos=False):
    # x interval width induces <=width error because |sin'|,|cos'|<=1.
    z=(x[0]+x[1])/2;s=Q(0);term=Q(1) if cos else z
    for k in range(160):
      s+=term;term *= -z*z/Q((2*k+1 if cos else 2*k+2)*(2*k+2 if cos else 2*k+3))
    e=abs(z)**(320 if cos else 321)/Q(math.factorial(320 if cos else 321))+(x[1]-x[0])/2
    scale=1<<200
    return Q(((s-e)*scale).__floor__(),scale),Q(((s+e)*scale).__ceil__(),scale)

@lru_cache(maxsize=256)
def trig_turn(y,cos=False):
    quarter=4*y
    if quarter.denominator==1:
        value=((1,0,-1,0) if cos else (0,1,0,-1))[int(quarter)%4]
        return Q(value),Q(value)
    return trig((2*PI[0]*y,2*PI[1]*y),cos)

def rounded(iv):
    a,b=map(float,iv);assert a==b, 'ambiguous rounding';return a

def make_case(g,kind,swap=False):
    dt=Q(1,64);ps=37;J=[];acc=[]
    for f in g['faces']:
      i,j,k=f['pos'];jj,kk=(k,j) if swap else (j,k);sgn=f['sign'];u=Q(0);a=Q(0)
      if kind in ('hydro','dynamic'):
        if f['axis']==g['axis']:a=sgn*(-8+(1 if jj%2==0 else -1) if kind=='dynamic' else -8)
        if kind=='dynamic' and kk==0:
          if f['axis']==g['axis'] and i==1 and jj in (0,1):u=sgn*Q(1 if jj==0 else -1,128)/f['area']
          tangent=g['other'][1 if swap else 0]
          if f['axis']==tangent and jj==0 and i in (0,1):u=Q(1 if i==1 else -1,128)/f['area']
      J.append(float(f['mass']*u));acc.append(float(a))
    return dict(g=g,kind=kind,dt=float(dt),ps=ps,J=J,acc=acc,swap=swap,fault=0,epoch=0,cap=2000)

def packet(c):
    g=c['g'];return pack([g['n']]*3+[g['axis'],g['reflection'],float(g['h']),float(g['rho']),c['dt'],c['ps'],c['fault'],c['epoch'],c['cap']]+g['C']+c['J']+c['acc'])

def generate(path,verify=False):
    if not verify:path.mkdir(parents=True,exist_ok=True)
    cases={}
    for alpha in (Q(1,4),Q(1,2),Q(3,4)):
     for axis in range(3):
      for refl in range(2):
       for kind in ('hydro','dynamic'):
        for swap in (False,True):
         name=f'cut-{alpha.numerator}-{alpha.denominator}-{axis}-{refl}-{kind}-{int(swap)}';cases[name]=make_case(model(4,1,alpha,axis=axis,reflection=refl),kind,swap)
    for m,alpha in ((1,Q(0)),(2,Q(0)),(2,Q(1,4)),(2,Q(1,2)),(2,Q(3,4))):
     for axis in range(3):
      for refl in range(2):
       for kind in ('hydro','dynamic'):
        name=f'control-{m}-{alpha.numerator}-{alpha.denominator}-{axis}-{refl}-{kind}';cases[name]=make_case(model(4,m,alpha,axis=axis,reflection=refl),kind)
    for n in (4,8,16):
      cases[f'refinement-{n}']=refinement_case(n)
    state=0x7a31
    for n in (4,8,16):
     for alpha in (Q(1,4),Q(1,2),Q(3,4)):
      c=make_case(model(n,n//3,alpha,h=Q(1,n)),'fresh')
      for i,f in enumerate(c['g']['faces']):
        state=(1664525*state+1013904223)&0xffffffff;u=Q((state>>24)-128,16384)
        state=(1664525*state+1013904223)&0xffffffff;a=Q((state>>24)-128,16384)
        c['J'][i]=float(f['mass']*(0 if f['wall'] else u));c['acc'][i]=float(a)
      cases[f'fresh-{n}-{alpha.numerator}-{alpha.denominator}']=c
    # Negative transactional faults use the original nonzero dynamic problem.
    original=make_case(model(4,1,Q(1,2)),'dynamic')
    for fault in range(1,13):c=copy.deepcopy(original);c['fault']=fault;cases[f'fault-{fault}']=c
    c=copy.deepcopy(original);c['epoch']=1;cases['epoch']=c
    c=make_case(model(4,1,Q(1,2)),'underflow');c['acc']=[1e-200 if f['axis']==0 else 0.0 for f in c['g']['faces']];cases['energy-underflow']=c
    for name,c in cases.items():
      if verify:assert (path/(name+'.bin')).read_bytes()==packet(c),('packet provenance',name)
      else:(path/(name+'.bin')).write_bytes(packet(c))
    return cases



# Reproducible residual, energy and reference checks on every published float.
_CACHE={}
def assert_interval(iv,value,label):
    assert Q(iv[0])<=value<=Q(iv[1]),(label,str(value),iv)

def decode(blob):
    z=unpack(blob);code=int(z[0]);
    if code:return dict(code=code)
    f,p,it=map(int,z[1:4]);at=4
    faces=[z[at+6*i:at+6*i+6] for i in range(f)];at+=6*f
    cells=[z[at+5*i:at+5*i+5] for i in range(p)];at+=5*p
    names=['J','u','body','pressure','wall','atmosphere','impulse','lambda','pa','volume','conversion'];arrays={}
    for i,name in enumerate(names):size=f if i<7 else p;arrays[name]=list(map(Q,z[at:at+size]));at+=size
    report=z[at:];assert len(report)==30 and all(math.isfinite(x) for x in z)
    return dict(code=0,F=f,P=p,iterations=it,faces=faces,cells=cells,a=arrays,r=list(map(Q,report)))

def audit(c,d,reference=True):
    if c['kind']=='underflow':
        assert d['code']==6,'underflow must not certify zero energy';return dict(negative=True)
    if c['fault'] or c['epoch']:
        assert d['code']==(4 if c['epoch'] else 21+(c['fault']-1)%6);return dict(negative=True)
    if c['kind']=='fresh' and d['code'] in (6,7,8):return dict(partial_rejection=d['code'])
    assert d['code']==0,('runtime rejection',c['kind'],d)
    g=c['g'];f=g['faces'];a=d['a'];R=d['r'];N=g['P'];F=g['F'];dt=Q(c['dt']);ps=Q(c['ps']);J0=list(map(Q,c['J']));acc=list(map(Q,c['acc']))
    assert (d['F'],d['P'])==(F,N)
    for i,(face,z) in enumerate(zip(f,d['faces'])):
        assert_interval(z[2:4],face['mass'],'physical mass');assert_interval(z[4:6],face['area'],'physical aperture')
        assert Q(z[2])<=Q(z[0])<=Q(z[3]);assert Q(z[4])<=Q(z[1])<=Q(z[5])
    for i,z in enumerate(d['cells']):
        assert_interval(z[1:3],g['V'][i],'physical volume');x=Q(i%g['L'])*g['h']+g['d'][i%g['L']]/2
        assert_interval(z[3:5],x,'physical centroid');assert Q(z[1])<=Q(z[0])<=Q(z[2])
    for axis in range(3):assert sum(face['mass'] for face in f if face['axis']==axis)==g['rho']*sum(g['V'])
    masses=[x['mass'] for x in f]
    # Reconstruct the stated RN schedule, independent of solver and corrections.
    body=[Q(float(float(c['dt']*d['faces'][i][0])*c['acc'][i])) for i in range(F)]
    star=[Q(float(float(c['J'][i]+float(body[i]))/d['faces'][i][0])) for i in range(F)]
    assert body==a['body'],'force schedule'
    assert [Q(float(d['faces'][i][0]*float(a['u'][i]))) for i in range(F)]==a['J'],'momentum output schedule'
    assert [Q(float(c['ps']+float(float(x)/c['dt']))) for x in a['lambda']]==a['pa'],'Pa output schedule'
    pressure=BT(g,a['lambda'],dt*ps);expected_atm=[-x['sign']*x['area']*dt*ps if x['surface'] else Q(0) for x in f]
    local=[a['J'][i]-J0[i]-dt*masses[i]*acc[i]-pressure[i]-a['wall'][i]-a['atmosphere'][i] for i in range(F)]
    for i in range(F):
        assert abs(local[i])<=a['impulse'][i],('local physical impulse',i,str(local[i]),str(a['impulse'][i]))
        if f[i]['wall']:assert a['u'][i]==a['J'][i]==0
        else:assert a['wall'][i]==0
        assert abs(a['atmosphere'][i]-expected_atm[i])<=a['impulse'][i],'atmospheric boundary impulse'
    for axis in range(3):
        ix=[i for i in range(F) if f[i]['axis']==axis]
        assert sum(pressure[i] for i in ix)==0,'physical pressure telescope'
        e=sum(a['J'][i]-J0[i]-dt*masses[i]*acc[i]-a['wall'][i]-a['atmosphere'][i] for i in ix)
        assert abs(e)<=R[3+axis],'global impulse'
    flux=B(g,a['u']);assert max(a['volume'])<=R[0];assert max(a['impulse'])<=R[1]
    for i in range(N):
        assert abs(dt*flux[i])<=a['volume'][i]<=64*Q(2)**-52*g['V'][i],('physical volume',i)
        assert abs(dt*(a['pa'][i]-ps)-a['lambda'][i])<=a['conversion'][i]<=R[2],'Pa conversion'
    energy=lambda u:sum(m*x*x/2 for m,x in zip(masses,u))
    u0=[J0[i]/masses[i] for i in range(F)];du=[a['u'][i]-star[i] for i in range(F)]
    ef=[masses[i]*star[i]-J0[i]-dt*masses[i]*acc[i] for i in range(F)]
    ep=[masses[i]*du[i]-pressure[i]-a['wall'][i]-a['atmosphere'][i] for i in range(F)]
    ew=[energy(u0),energy(star),energy(a['u']),energy(du),sum(dt*masses[i]*acc[i]*(star[i]+u0[i])/2 for i in range(F)),sum((star[i]+u0[i])*ef[i]/2 for i in range(F)),sum((a['lambda'][i]+dt*ps)*flux[i] for i in range(N)),sum(a['u'][i]*(a['wall'][i]+a['atmosphere'][i]) for i in range(F)),sum(a['u'][i]*ep[i] for i in range(F))]
    assert ew[1]-ew[0]-ew[4]==ew[5]
    assert ew[2]-ew[1]+ew[3]-ew[6]-ew[7]==ew[8]
    for i,value in enumerate(ew):assert_interval(R[6+2*i:8+2*i],value,'work/energy interval')
    assert abs(ew[5])<=R[24] and abs(ew[8])<=R[25],'operation work bounds'
    # Exact geometry + exact input residual, not the recursive residual.
    s=[Q(0) if f[i]['wall'] else J0[i]/masses[i]+dt*acc[i] for i in range(F)];bt=BT(g,a['lambda']);ideal=[Q(0) if f[i]['wall'] else s[i]+bt[i]/masses[i] for i in range(F)]
    r=B(g,ideal);r2=sum(x*x for x in r)
    resistance=Q(0)
    for k in range(g['n']):
     for j in range(g['n']):
      path=Q(0)
      for i in reversed(range(g['L'])):
       face=f[i+1+(g['L']+1)*(j+g['n']*k)];path+=face['mass']/face['area']**2;resistance+=path
    assert resistance<=R[26] and r2<=R[27],'normal-path residual certificate'
    assert resistance**2*r2<=R[28]
    corr2=sum(m*(u-v)**2 for m,u,v in zip(masses,a['u'],ideal))
    assert 2*(resistance*r2+corr2)<=R[29],'physical coefficient/correction certificate'
    if reference and c['kind'] in ('hydro','dynamic'):
        key=(g['m'],g['alpha'],g['h'],g['rho'],tuple(B(g,s)))
        if key not in _CACHE:_CACHE[key]=solve(g,s)
        lam=_CACHE[key];grad=BT(g,lam);expected=[0 if f[i]['wall'] else s[i]+grad[i]/masses[i] for i in range(F)]
        assert sum((x-y)**2 for x,y in zip(lam,a['lambda']))<=R[28],'lambda solution bound'
        assert sum(m*(x-y)**2 for m,x,y in zip(masses,expected,a['u']))<=R[29],'velocity solution bound'
        assert any(x*x>R[28] for x in a['lambda']),'pressure nonzero exclusion'
        if c['kind']=='hydro':assert not any(expected)
        elif g['m']==1 and g['alpha']:
            maxima={Q(1,4):Q(55,4544),Q(1,2):Q(3,224),Q(3,4):Q(161,11328)}
            maximum=max(abs(u) for face,u in zip(f,expected) if face['surface']);assert maximum==maxima[g['alpha']]
            assert any(masses[i]*a['u'][i]**2>R[29] for i in range(F) if f[i]['surface']),'surface speed nonzero exclusion'
    return dict(cells=N,faces=F,iterations=d['iterations'],volume_max=float(R[0]),velocity_error_squared=float(R[29]))

def mutations(c,d):
    count=0
    def reject(name,mutate,gate):
        nonlocal count
        v=copy.deepcopy(d);mutate(v)
        try:audit(c,v,reference=False)
        except AssertionError as e:
            assert gate in str(e),(name,'unintended gate',e);count+=1
        else:raise AssertionError(('undetected physical corruption',name))
    wall=next(i for i,f in enumerate(c['g']['faces']) if f['wall'])
    tangent=next(i for i,f in enumerate(c['g']['faces']) if f['axis']!=c['g']['axis'] and f['pos'][0]==1)
    surface=next(i for i,f in enumerate(c['g']['faces']) if f['surface'] and d['a']['u'][i])
    reject('omit wall reaction',lambda v:v['a']['wall'].__setitem__(wall,Q(0)),'local physical impulse')
    reject('omit partial tangent mass',lambda v:v['faces'][tangent].__setitem__(slice(0,4),[0, float(c['g']['faces'][tangent]['area']),0,0]),'physical mass')
    reject('omit surface face',lambda v:(v['a']['u'].__setitem__(surface,Q(0)),v['a']['J'].__setitem__(surface,Q(0))),'local physical impulse')
    reject('change only B aperture',lambda v:v['faces'][surface].__setitem__(slice(4,6),[2,2]),'physical aperture')
    reject('change only M',lambda v:v['faces'][surface].__setitem__(slice(2,4),[1,1]),'physical mass')
    reject('change only correction',lambda v:(v['a']['u'].__setitem__(surface,v['a']['u'][surface]+Q(1,16)),v['a']['J'].__setitem__(surface,Q(float(v['faces'][surface][0]*float(v['a']['u'][surface]))))),'local physical impulse')
    # Old P1/C-average pairing: divergence zero, independently fails pressure work.
    s=Q(1,1024);a,b=12*s,-5*s;lam=-Q(1000)*3*s/8;ap,bp=Q(23,2)*s,-Q(23,4)*s
    assert ap+2*bp==0
    defect=Q(1000)*Q(5,8)*(ap-a)-lam
    assert defect and abs(defect)>Q(32)*Q(2)**-52*1000,'wrong P1/average mass impulse gate'
    E0=Q(1000)*(Q(5,8)*a*a+b*b)/2;E1=Q(1000)*(Q(5,8)*ap*ap+bp*bp)/2
    assert E1/E0==Q(161,160)
    return count+1



def refinement_case(n):
    m=n//3;h=Q(1,n);alpha=float(Q(n,3)-m);g=model(n,m,Q(alpha),h=h)
    c=make_case(g,'refinement');H=Q(1,3);K=Q(1,128);cache={}
    for i,f in enumerate(g['faces']):
      layer,j,k=f['pos'];value=0.0
      if not f['wall']:
        if f['axis']==0:
          y=Q(2*j+1,2*n);key=('cos',y)
          if key not in cache:cache[key]=trig_turn(y,True)
          cs=cache[key];value=rounded((-K*cs[1],-K*cs[0]))
        elif f['axis']==1:
          y=Q(j+1,n);key=('sin',y)
          if key not in cache:cache[key]=trig_turn(y)
          sn=cache[key];width=h if layer<m else H-m*h;x=layer*h+width/2
          values=[-2*pi*K*(H-x)*z for pi in PI for z in sn];value=rounded((min(values),max(values)))
      # Stored coefficient rounding is an input-build error, audited separately.
      mass=float(f['mass']);c['J'][i]=float(mass*value)
    return c

def sqrt_up(q):
    assert q>=0
    scale=1<<200;v=(q.numerator*scale*scale)//q.denominator;r=math.isqrt(v)
    return Q(r+1,scale) if Q(r*r,scale*scale)<q else Q(r,scale)

def refinement_audit(c,d):
    g=c['g'];a=d['a'];R=d['r'];h=g['h'];K=Q(1,128);Hg=sum(g['d']);target_tan2=Q(0);sample_error2=Q(0);cache={}
    for i,f in enumerate(g['faces']):
      layer,j,k=f['pos'];iv=(Q(0),Q(0))
      if not f['wall']:
        if f['axis']==0:
          y=Q(2*j+1,2*g['n']);key=('cos',y)
          if key not in cache:cache[key]=trig_turn(y,True)
          cs=cache[key];iv=(-K*cs[1],-K*cs[0])
        elif f['axis']==1:
          y=Q(j+1,g['n']);key=('sin',y)
          if key not in cache:cache[key]=trig_turn(y)
          sn=cache[key];x=layer*h+g['d'][layer]/2
          vals=[-2*pi*K*(Hg-x)*z for pi in PI for z in sn];iv=(min(vals),max(vals))
          target_tan2+=f['mass']*max(x*x for x in iv)
      star=Q(c['J'][i])/f['mass'];sample_error2+=f['mass']*max((star-x)**2 for x in iv)
    bound=(2*PI[1]*h)**2/Q(24)*sqrt_up(target_tan2)+sqrt_up(sample_error2)+sqrt_up(R[29])
    norm2=sum(f['mass']*u*u for f,u in zip(g['faces'],a['u']))
    assert norm2<=bound*bound,('derived spatial contraction bound',g['n'],float(norm2),float(bound*bound))
    return dict(n=g['n'],norm=float(sqrt_up(norm2)),bound=float(bound),sampling_geometry_trig_error=float(sqrt_up(sample_error2)),solve_rounding_error=float(sqrt_up(R[29])))

if __name__=='__main__' and sys.argv[1]=='generate':print('packets',len(generate(Path(sys.argv[2]))))
if __name__=='__main__' and sys.argv[1]=='audit':
    cases=generate(Path(sys.argv[2]),verify=True);results={};out=Path(sys.argv[3])
    for name,c in cases.items():
      d=decode((out/(name+'.bin')).read_bytes());results[name]=audit(c,d)
      if c['kind']=='refinement':results[name]['refinement']=refinement_audit(c,d)
    name='cut-1-2-0-0-dynamic-0';negative=mutations(cases[name],decode((out/(name+'.bin')).read_bytes()))
    print(json.dumps(dict(packets=len(results),positive=sum('iterations' in v for v in results.values()),partial_rejections={k:v['partial_rejection'] for k,v in results.items() if 'partial_rejection' in v},physical_mutations=negative,max_iterations=max(v.get('iterations',0) for v in results.values()),max_volume=max(v.get('volume_max',0) for v in results.values()),refinement={k:v['refinement'] for k,v in results.items() if 'refinement' in v}),indent=2))
