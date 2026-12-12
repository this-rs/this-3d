import * as T from 'three';

const tau = 2*Math.PI;
const material = color => new T.MeshStandardMaterial({color,roughness:.65});
function mesh(parent,geometry,paint,x=0,y=0,z=0) {
  const part = new T.Mesh(geometry,paint);
  part.position.set(x,y,z);
  parent.add(part);
  return part;
}

// Projection of the two measured concentrations into XZ. The shader blends
// neighbouring columns, keeping the data texture at the simulation resolution.
function seabed(scene,{size:[nx,ny,nz],spacing}) {
  const map = new T.DataTexture(new Uint8Array(nx*nz*4),nx,nz);
  map.minFilter = map.magFilter = T.LinearFilter;
  const paint = new T.ShaderMaterial({
    uniforms:{field:{value:map},show:{value:true},seconds:{value:0}},
    vertexShader:`
      varying vec2 coord;
      void main(){
        coord = vec2(uv.x,1.0-uv.y);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);
      }`,
    fragmentShader:`
      varying vec2 coord;
      uniform sampler2D field;
      uniform bool show;
      uniform float seconds;
      void main(){
        vec2 p = (coord-0.5)*vec2(12.,8.);
        float ripple = sin(p.x*4.+seconds)+cos(p.y*6.-seconds*0.7);
        float glint = pow(abs(sin(p.x*2.+p.y+ripple*0.5)),14.);
        float shade = 0.3+0.7*smoothstep(0.,3.7,4.-max(abs(p.x)*0.667,abs(p.y)));
        vec3 c = vec3(.005,.066,.094)*shade*(1.+0.12*glint);
        vec2 f = texture2D(field,coord).rg;
        if(show){
          c += vec3(.092,.044,.52)*f.g;
          c += vec3(.008,.53,.29)*f.r;
        }
        vec2 grid = abs(fract(p+0.5)-0.5);
        c += vec3(.013,.032,.038)*(1.-smoothstep(.0,.014,min(grid.x,grid.y)));
        gl_FragColor = vec4(c,1.);
        #include <colorspace_fragment>
      }`
  });
  const floor = mesh(scene,new T.PlaneGeometry(nx*spacing,nz*spacing),paint);
  floor.rotation.x = -Math.PI/2;
  const n = nx*ny*nz;
  function refresh(values) {
    for(let z=0;z<nz;z++) for(let x=0;x<nx;x++) {
      let a=0,b=0;
      for(let y=0;y<ny;y++) {
        const i = x+nx*(y+ny*z);
        a+=values[i];
        b+=values[i+n];
      }
      const j = 4*(x+nx*z);
      map.image.data[j] = 255*a/(a+6);
      map.image.data[j+1] = 255*b/(b+10);
    }
    map.needsUpdate = true;
  }
  return {refresh,uniforms:paint.uniforms,map};
}

// Backlight the tank so creatures above the floor silhouette still read
// against the water. Particle drift is cosmetic and uses simulation time.
function water(scene) {
  const panel=new T.PlaneGeometry(12,4.7,64,16);
  const p=panel.attributes.position, colors=[];
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i), y=p.getY(i)+2.35;
    const streak=Math.sin(x*3-y)*.4+Math.sin(7*x-y*1.6)*.2;
    const light=Math.pow(y/4.7,1.8)*(.72+.3*streak);
    colors.push(.003+light*.013,.035+light*.135,.065+light*.16);
  }
  panel.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  mesh(scene,panel,new T.MeshBasicMaterial({vertexColors:true}),0,2.35,-4);
  const dust=[];
  for(let i=0;i<220;i++) dust.push(5.85*Math.sin(i*37),.2+4*(i*.618%1),3.7*Math.cos(i*13));
  const points=new T.BufferGeometry();
  points.setAttribute('position',new T.Float32BufferAttribute(dust,3));
  const motes=new T.Points(points,new T.PointsMaterial({color:0xb6ffff,size:1.55,sizeAttenuation:false,
    transparent:true,opacity:.32,depthWrite:false}));
  scene.add(motes);
  return motes;
}

function fishModel() {
  const fish = new T.Group();
  const gold = material(0xffad48);
  const fin = new T.MeshStandardMaterial({color:0xf66b45,side:T.DoubleSide});
  const body = new T.SphereGeometry(1,12,8);
  const p = body.attributes.position;
  for(let i=0;i<p.count;i++) {
    const z=p.getZ(i), taper=1+.56*z;
    p.setXYZ(i,p.getX(i)*.089*taper,p.getY(i)*.133*taper,z*.29);
  }
  body.computeVertexNormals();
  mesh(fish,body,gold);
  const triangle = (parent,...points) => {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
    geometry.computeVertexNormals();
    mesh(parent,geometry,fin);
  };
  triangle(fish,0,.05,.11, 0,.22,-.07, 0,.055,-.2);
  const tail = new T.Group();
  tail.position.z = -.225;
  fish.add(tail);
  for(const s of [-1,1]) {
    mesh(fish,new T.SphereGeometry(.027,8,6),material(0x10233b),.078*s,.035,.163);
    triangle(fish,.07*s,0,.09, .178*s,-.073,-.09, .071*s,-.04,-.04);
    triangle(tail,0,.037*s,0, 0,.148*s,-.19, 0,0,-.116);
  }
  return {fish,tail};
}

function equipment(scene) {
  const pilot = new T.Group(), beacon = new T.Group();
  scene.add(pilot,beacon);
  const shell=material(0xf5f2d8), rubber=material(0x11283a);
  const lamp=new T.MeshBasicMaterial({color:0x9ffff0});
  mesh(pilot,new T.CapsuleGeometry(.23,.39,6,16),shell);
  mesh(pilot,new T.SphereGeometry(.23,16,12),rubber,0,.08,.07).scale.set(1.05,.75,1);
  mesh(pilot,new T.BoxGeometry(.21,.032,.04),lamp,0,.09,.28);
  for(const s of [-1,1]) {
    mesh(pilot,new T.CylinderGeometry(.098,.14,.32,10),rubber,s*.24,-.05,0);
    mesh(pilot,new T.CylinderGeometry(.136,.138,.049,10),lamp,s*.24,-.17,0);
  }
  const link=mesh(pilot,new T.CylinderGeometry(.009,.009,1,6),lamp);
  mesh(beacon,new T.IcosahedronGeometry(.2,1),lamp);
  for(const s of [-1,1])
    mesh(beacon,new T.TorusGeometry(.298,.012,6,32),lamp).rotation.x=s*.95;
  beacon.add(new T.PointLight(0x46ffdf,5,3));
  return {pilot,beacon,link};
}

// A few seeded basalt outcrops and sea grasses outside the playing area.
function reef(scene) {
  const rock = new T.DodecahedronGeometry(1);
  const grass = new T.ConeGeometry(.049,1,5);
  const stone=material(0x183744), blade=material(0x227e73);
  for(let i=0;i<34;i++) {
    const x = i<20 ? (i%2?1:-1)*5.97 : (i%2?1:-1)*(3.1+(i-20)*.207);
    const z = i<20 ? -3.8+Math.floor(i/2)*.84 : -3.92;
    const h = .44+.25*Math.sin(i*17);
    mesh(scene,rock,stone,x,.02,z).scale.set(.38,h,.48);
    for(let j=0;j<4;j++) {
      const leaf = mesh(scene,grass,blade,x+j*.053-.08,h+.088,z+.07*Math.cos(j));
      leaf.scale.y=.65+.5*Math.cos(i+j);
      leaf.rotation.z=(j-1.5)*.24;
    }
  }
}

export function buildHabitat(scenario) {
  const scene = new T.Scene();
  scene.background = new T.Color(0x061924);
  const camera = new T.OrthographicCamera(-7,7,5,-5,.1,80);
  camera.position.set(0,14,16);
  camera.lookAt(0,2.1,0);
  scene.add(new T.HemisphereLight(0xfffaec,0x68abca,1.85));
  const sun = new T.DirectionalLight(0xfff1de,2.4);
  sun.position.set(-5,9,3);
  scene.add(sun);
  const bed = seabed(scene,scenario.field);
  const motes = water(scene);
  reef(scene);
  const {pilot,beacon,link} = equipment(scene);
  const ring=mesh(scene,new T.RingGeometry(.39,.412,48),new T.MeshBasicMaterial({color:0xcaf5ef}));
  ring.rotation.x=-Math.PI/2;
  const school = scenario.school.bodies.map(id => {
    const model = fishModel();
    scene.add(model.fish);
    return {id,...model};
  });
  const up = new T.Vector3(0,1,0), delta = new T.Vector3();
  const aim = new T.Quaternion(), frame = new T.Matrix4(), zero = new T.Vector3();
  let lastTick;
  function update(world,holding,show) {
    const t = world.tick/60;
    const fresh = lastTick === undefined || world.tick < lastTick;
    pilot.position.fromArray(world.pose('pilot').position);
    ring.position.set(pilot.position.x,.012,pilot.position.z);
    beacon.position.fromArray(world.pose('beacon').position);
    beacon.rotation.y=t;
    motes.position.set(.13*Math.sin(.28*t),.17*Math.sin(.37*t),0);
    link.visible=holding;
    delta.subVectors(beacon.position,pilot.position);
    link.scale.y=delta.length();
    link.position.copy(delta).multiplyScalar(.5);
    link.quaternion.setFromUnitVectors(up,delta.normalize());
    const blend = fresh ? 1 : 1-Math.exp(-(world.tick-lastTick)/5);
    school.forEach(({id,fish,tail},i)=>{
      const state=world.rigidBodyKinematics(id);
      fish.visible=!!state;
      if(!state)return;
      fish.position.fromArray(state.centerOfMass);
      delta.fromArray(state.linearVelocity);
      const speed=delta.length();
      if(speed>.04) {
        frame.lookAt(delta,zero,up);
        fish.quaternion.slerp(aim.setFromRotationMatrix(frame),blend);
      }
      tail.rotation.y=.5*Math.sin(t*12+i*2.7)*Math.min(1,.28+speed);
    });
    bed.uniforms.seconds.value=t;
    bed.uniforms.show.value=show;
    if(fresh || world.tick!==lastTick) bed.refresh(world.values());
    lastTick=world.tick;
  }
  function fit(aspect) {
    const h=Math.max(4.84,6.65/aspect);
    camera.top=h; camera.bottom=-h;
    camera.left=-h*aspect; camera.right=h*aspect;
    camera.updateProjectionMatrix();
  }
  function dispose() {
    scene.traverse(o=>{o.geometry?.dispose(); o.material?.dispose()});
    bed.map.dispose();
  }
  return {scene,camera,fit,update,dispose};
}
