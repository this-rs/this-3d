import json, pathlib, numpy as np, sys
p=pathlib.Path(sys.argv[1]); m=json.loads((p/'gpu.json').read_text()); w,h=m['width'],m['height']; assert (w,h)==(320,240)
import ctypes as C, ctypes.util, re, sys, os, math
os.environ['EGL_PLATFORM']='surfaceless'
E=C.CDLL('libEGL.so.1'); G=C.CDLL('libGLESv2.so.2'); I=C.c_int; U=C.c_uint; P=C.c_void_p; F=C.c_float; S=C.c_char_p

def fn(lib,n,rest,args):
 f=getattr(lib,n); f.restype=rest; f.argtypes=args; return f
getdisplay=fn(E,'eglGetDisplay',P,[P]); init=fn(E,'eglInitialize',U,[P,P,P]); bindapi=fn(E,'eglBindAPI',U,[U]); choose=fn(E,'eglChooseConfig',U,[P,P,P,I,P]); surf=fn(E,'eglCreatePbufferSurface',P,[P,P,P]); ctx=fn(E,'eglCreateContext',P,[P,P,P,P]); current=fn(E,'eglMakeCurrent',U,[P,P,P,P]);
d=getdisplay(None); a=I(); b=I(); assert init(d,C.byref(a),C.byref(b)); assert bindapi(0x30a0); config=P(); n=I(); attrs=(I*13)(0x3033,1,0x3040,0x40,0x3024,8,0x3023,8,0x3022,8,0x3021,8,0x3038); assert choose(d,attrs,C.byref(config),1,C.byref(n)) and n.value; s=surf(d,config,(I*5)(0x3057,w,0x3056,h,0x3038)); c=ctx(d,config,None,(I*3)(0x3098,3,0x3038)); assert s and c and current(d,s,s,c)
getstr=fn(G,'glGetString',S,[U]); print('renderer',getstr(0x1f01), 'version',getstr(0x1f02));
create=fn(G,'glCreateShader',U,[U]); src=fn(G,'glShaderSource',None,[U,I,P,P]); comp=fn(G,'glCompileShader',None,[U]); get=fn(G,'glGetShaderiv',None,[U,U,P]); log=fn(G,'glGetShaderInfoLog',None,[U,I,P,P]);
def shader(typ,code):
 x=create(typ); p=S(code.encode()); src(x,1,C.byref(p),None); comp(x); ok=I(); get(x,0x8b81,C.byref(ok)); buf=C.create_string_buffer(8192); log(x,8192,None,buf); assert ok.value,buf.value; return x
prog=fn(G,'glCreateProgram',U,[]); attach=fn(G,'glAttachShader',None,[U,U]); link=fn(G,'glLinkProgram',None,[U]); getp=fn(G,'glGetProgramiv',None,[U,U,P]); logp=fn(G,'glGetProgramInfoLog',None,[U,I,P,P]); use=fn(G,'glUseProgram',None,[U]); uniloc=fn(G,'glGetUniformLocation',I,[U,S]); unii=fn(G,'glUniform1i',None,[I,I]); unif=fn(G,'glUniform1f',None,[I,F]); uni2=fn(G,'glUniform2f',None,[I,F,F]); gen=fn(G,'glGenTextures',None,[I,P]); active=fn(G,'glActiveTexture',None,[U]); bind=fn(G,'glBindTexture',None,[U,U]); param=fn(G,'glTexParameteri',None,[U,U,I]); tex2=fn(G,'glTexImage2D',None,[U,I,I,I,I,I,U,U,P]); tex3=fn(G,'glTexImage3D',None,[U,I,I,I,I,I,I,U,U,P]); viewport=fn(G,'glViewport',None,[I,I,I,I]); draw=fn(G,'glDrawArrays',None,[U,I,I]); read=fn(G,'glReadPixels',None,[I,I,I,I,U,U,P]); err=fn(G,'glGetError',U,[]); disable=fn(G,'glDisable',None,[U]); disable(0x0bd0)

vert=shader(0x8b31,'#version 300 es\nvoid main(){ vec2 p=vec2((gl_VertexID==1)?3.: -1.,(gl_VertexID==2)?3.:-1.); gl_Position=vec4(p,0.,1.); }'); frag=shader(0x8b30,'#version 300 es\n'+(p/'gpu.frag').read_text()); pr=prog(); attach(pr,vert);attach(pr,frag);link(pr); ok=I();getp(pr,0x8b82,C.byref(ok));buf=C.create_string_buffer(8192);logp(pr,8192,None,buf);assert ok.value,buf.value;use(pr)
for i,t in enumerate(m['textures']):
 name=t['name']; data=(p/(name+'.bin')).read_bytes(); tx=U();gen(1,C.byref(tx));active(0x84c0+i); target=0x0de1 if t['type']=='numbers' else 0x8c1a;bind(target,tx);param(target,0x2801,0x2600);param(target,0x2800,0x2600);param(target,0x2802,0x812f);param(target,0x2803,0x812f); arr=C.create_string_buffer(data)
 if t['type']=='numbers':tex2(target,0,0x8814,t['width'],t['height'],0,0x1908,0x1406,arr)
 else:tex3(target,0,0x8058,t['side'],t['side'],t['count'],0,0x1908,0x1401,arr)
 assert err()==0,t; unii(uniloc(pr,name.encode()),i);print(name,t,'native bytes',len(data))
for u in m['uniforms']:
 loc=uniloc(pr,u['name'].encode());v=u['value'];k=u['type'];
 if loc<0: continue
 if k=='i':unii(loc,v)
 elif k=='f':unif(loc,v)
 elif k=='iv':fn(G,'glUniform'+str(len(v))+'iv',None,[I,I,P])(loc,1,(I*len(v))(*v))
 elif k=='uv':fn(G,'glUniform4uiv',None,[I,I,P])(loc,len(v)//4,(U*len(v))(*v))
 elif k=='fv':fn(G,'glUniform'+str(len(v))+'fv',None,[I,I,P])(loc,1,(F*len(v))(*v))
 assert err()==0,u
viewport(0,0,w,h);draw(4,0,3);out=(C.c_ubyte*(w*h*4))();read(0,0,w,h,0x1908,0x1401,out); assert err()==0; a=np.frombuffer(out,dtype=np.uint8).reshape(h,w,4)[::-1].copy(); b=np.frombuffer((p/'gpu-cpu.rgba').read_bytes(),dtype=np.uint8).reshape(h,w,4);(p/'gpu-render.rgba').write_bytes(a.tobytes()); delta=np.abs(a[:,:,:3].astype(int)-b[:,:,:3]);print('full actual GLSL vs CPU: pixels',w*h,'changed',np.count_nonzero(delta.max(2)),'mae',delta.mean(),'p95',np.percentile(delta.max(2),95),'max',delta.max());from PIL import Image;Image.fromarray(a).save(p/'gpu-render.png');Image.fromarray(b).save(p/'gpu-cpu.png')
