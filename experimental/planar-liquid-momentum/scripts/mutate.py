"""Compile deliberately broken copies; must fail named physical runtime gates."""
from pathlib import Path
import shutil,subprocess,sys,json,struct
root=Path(__file__).resolve().parents[1];out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
packet=Path(sys.argv[2]).read_bytes()
mutations=[
 ('wrong-normal-mass','geometry.rs','mass: (rho * (h * h)) * d,','mass: (rho * (h * h)) * d * 1.125,',1,'physical dual mass admission'),
 ('missing-partial-tangent-mass','geometry.rs','mass: (rho * self.width(i)) * (h * h),','mass: if i == self.full { 0.0 } else { (rho * self.width(i)) * (h * h) },',1,'physical partial tangent mass admission'),
 ('missing-wall-reaction','stage.rs','checked(-body[i] - pressure[i])?','0.0',9,'physical local impulse'),
 ('missing-surface-face','stage.rs','projection::correct(g, star, lambda, u)?;','projection::correct(g, star, lambda, u)?;\n    for i in 0..f { if g.face(i)?.kind == FaceKind::Surface { u[i] = 0.0; } }',9,'physical local impulse'),
 ('change-only-B-transpose','incidence.rs','checked(checked(l - r)? * (self.sign * self.aperture))','checked(checked(l - r)? * (self.sign * self.aperture) * 1.125)',9,'physical B/M impulse pairing'),
 ('change-only-final-correction','stage.rs','projection::correct(g, star, lambda, u)?;','projection::correct(g, star, lambda, u)?;\n    for value in u.iter_mut() { *value *= 1.125; }',9,'physical impulse despite divergence-free scaling'),
]
results=[]
for name,file,old,new,expected,gate in mutations:
    directory=out/name;assert not directory.exists();shutil.copytree(root/'src',directory)
    p=directory/file;s=p.read_text();assert s.count(old)==1,(name,'mutation anchor drift');p.write_text(s.replace(old,new))
    lib=directory/'libmutant.rlib';exe=directory/'driver'
    for command in [ ['rustc','--edition','2024','-O','--crate-name','this_3d_planar_liquid_momentum','--crate-type','rlib',str(directory/'lib.rs'),'-o',str(lib)], ['rustc','--edition','2024','-O',str(root/'scripts/driver.rs'),'--extern',f'this_3d_planar_liquid_momentum={lib}','-o',str(exe)] ]:
        r=subprocess.run(command,capture_output=True,timeout=60);assert r.returncode==0,(name,r.stderr.decode())
    r=subprocess.run([str(exe)],input=packet,capture_output=True,timeout=60);assert r.returncode==0,(name,r.stderr.decode());(directory/'result.bin').write_bytes(r.stdout)
    code=struct.unpack('<d',r.stdout[:8])[0];assert code==expected,(name,code,expected)
    results.append(dict(mutation=name,gate=gate,error_code=code,rollback='rejected before stage output construction' if expected==1 else 'all output/report fields bitwise'))
(out/'RESULT.json').write_text(json.dumps(results,indent=2)+'\n');print(json.dumps(results,indent=2))
