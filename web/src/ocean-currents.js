// A wind-driven mixed layer on the same planet as Nadir's clouds. This
// is a diagnostic circulation, not a time integration of the sea state.
// Solve the rotating slab balance, then project its transports with the
// pressure solver used by free-surface.js. Short waves, tides and local
// shoreline inundation belong to the separate, finer-scale water solvers.
import {createBoxPressure} from './box-pressure.js';
import {createPlanetCurrents as solveTree} from './ocean-tree.js';
export {readPlanetCurrents,maxOceanDepth} from './ocean-atlas.js';

const tau=2*Math.PI,rotation=7.292115e-5; // sidereal angular speed (rad/s)
const layer=30,drag=1/(6*3600); // metres, inverse seconds
// Linearise the air stress rho_a C_D |W| W at the prevailing 14 m/s.
// A fixed coefficient makes the entire pressure response linear in W.
const stress=1.225*.0013*14/1025; // stress divided by seawater density and W

// All scales use the same rotating mixed layer. A game can also
// declare a water surface on terrain that was dry at planetary scale.
export function windSlab(east,south,sin,depth){
  const r=drag*layer,f=-2*rotation*sin*Math.min(layer,depth),gain=stress/(r*r+f*f);
  return {east:gain*(r*east-f*south),south:gain*(r*south+f*east)};
}

export function createPlanetCurrents(options){
  return solveTree(options,layer,windSlab);
}

/** Project a planet-space velocity onto the east and south columns of a
 * worldFrame basis, or a Three Matrix3 containing those same columns. */
export function localCurrent(basis,velocity){
  const b=basis.elements??basis,[x,y,z]=velocity;
  return {east:x*b[0]+y*b[1]+z*b[2],south:x*b[6]+y*b[7]+z*b[8]};
}

/** Recover the transported cloud field W(n)=w × n. The normal n has unit
 * length, so w includes the planet radius and has units of m/s. */
export function windRotation(windAt){
  const x=windAt(1,0,0),y=windAt(0,1,0),z=windAt(0,0,1);
  const wx=.5*(y[2]-z[1]),wy=.5*(z[0]-x[2]),wz=.5*(x[1]-y[0]);
  if(!Number.isFinite(wx+wy+wz))throw new RangeError('Expected finite cloud wind');
  return [wx,wy,wz];
}

// In these coordinates longitude increases eastward, latitude index
// increases southward, and geographic north is -Z. Cache a cell-centred
// tangent frame for sampling the actual terrain and packing the texture.
function grid(width,heightAt,sampleCoasts){
  const height=width/2,stride=width+2,first=stride+1,step=tau/width;
  const field=()=>new Float64Array(stride*(height+2));
  const depth=field(),wetDepth=sampleCoasts?field():depth,cells=[];
  const rows=Array.from({length:height},(_,j)=>{
    const a=step*(j+.5)-Math.PI/2;
    return {sin:Math.sin(a),cos:Math.cos(a),north:j?Math.cos(a-step/2):0};
  });
  const columns=Array.from({length:width},(_,i)=>{
    const a=step*(i+.5)-Math.PI;
    return {sin:Math.sin(a),cos:Math.cos(a)};
  });
  function column(i,j){
    const lon=step*i-Math.PI,lat=step*j-Math.PI/2,c=Math.cos(lat);
    const h=heightAt(c*Math.sin(lon),c*Math.cos(lon),Math.sin(lat));
    if(!Number.isFinite(h))throw new RangeError('Expected finite ocean bed elevations');
    return Math.max(0,Math.min(layer,-h));
  }
  for(let j=0;j<height;j++){
    const row=rows[j],start=first+j*stride;
    const north=Math.cos(step*(j+.25)-Math.PI/2),south=Math.cos(step*(j+.75)-Math.PI/2);
    for(let i=0;i<width;i++){
      if(sampleCoasts){
        // A single island at the cell centre must not seal a strait.
        // Integrate water volume over the four quarters with spherical
        // area weights. The local wind acts on the wet fraction only.
        const a=column(i+.25,j+.25),b=column(i+.75,j+.25);
        const c=column(i+.25,j+.75),d=column(i+.75,j+.75);
        const volume=north*(a+b)+south*(c+d);
        if(!volume)continue;
        const area=north*((a>0)+(b>0))+south*((c>0)+(d>0));
        depth[start+i]=volume/(2*(north+south));
        wetDepth[start+i]=volume/area;
      }else{
        depth[start+i]=column(i+.5,j+.5);
        if(!depth[start+i])continue;
      }
      cells.push(start+i);
    }
    depth[start-1]=depth[start+width-1];
    depth[start+width]=depth[start];
  }
  // West and north faces. Divide every length by R*step; the radius
  // cancels out of the steady pressure projection. Longitude wraps, the
  // area of a polar face is exactly zero. Use the shallower bed on a
  // shared face, so dry banks carry neither flux nor pressure correction.
  const pressure=createBoxPressure({size:[width,height,1],dims:2,wide:[stride,height+2,1],
    stride:[1,stride,0],first,wrapped:[true,false],cells});
  const [wx,wy]=pressure.w;
  for(let j=0;j<height;j++){
    const row=rows[j],start=first+j*stride;
    for(let k=start;k<start+width;k++){
      let west=Math.min(depth[k],depth[k-1]),north=Math.min(depth[k],depth[k-stride]);
      if(sampleCoasts){
        // Neighbouring cells can both contain sea and still be split by
        // a ridge. Measure each shared sill once, including at the seam.
        const i=k-start;
        if(west)west=Math.min(west,.5*(column(i,j+.25)+column(i,j+.75)));
        if(north)north=Math.min(north,.5*(column(i+.25,j)+column(i+.75,j)));
      }
      wx[k]=west/row.cos;
      wy[k]=north*row.north;
    }
    wx[start+width]=wx[start];
  }
  return {width,height,first,stride,field,depth,wetDepth,rows,columns,pressure};
}

// Response to unit wind W = axis × normal. The three cardinal rotations
// span the cloud transport exactly. Local slab balance (east, south):
// r u + f v = tau_e/(rho H), r v - f u = tau_s/(rho H).
// The drag rate grows inversely with depth on shelves. Project after the
// Coriolis turn; pressure redistributes the result across each wet basin.
function response(grid,rgba,ax,ay,az){
  const {width,height,first,stride,field,depth,wetDepth,rows,columns,pressure}=grid;
  const {w:[wx,wy],b}=pressure;
  const u=field(),v=field(),qx=field(),qy=field(),p=field();
  for(let j=0;j<height;j++){
    const row=rows[j],start=first+j*stride;
    for(let i=0,k=start;i<width;i++,k++){
      if(!depth[k])continue;
      const c=columns[i],windE=row.sin*(ax*c.sin+ay*c.cos)-az*row.cos;
      const windS=ax*c.cos-ay*c.sin;
      const wind=windSlab(windE,windS,row.sin,wetDepth[k]);
      u[k]=wind.east;
      v[k]=wind.south;
    }
    u[start-1]=u[start+width-1];
    for(let k=start;k<start+width;k++){
      qx[k]=.5*(u[k-1]+u[k])*wx[k]*row.cos;
      qy[k]=.5*(v[k-stride]+v[k])*wy[k];
    }
    qx[start+width]=qx[start];
  }
  // Face transports in m²/s per metre of meridional edge. The pressure
  // solve removes net outflow, including where two ocean basins meet a
  // land bridge or a longitude seam.
  for(let j=0;j<height;j++){
    const start=first+j*stride;
    for(let k=start;k<start+width;k++)b[k]=qx[k]-qx[k+1]+qy[k]-qy[k+stride];
  }
  if(pressure.solve(p,1e-8,1e-13)<0)throw new Error('Ocean pressure did not converge');
  for(let j=0;j<height;j++){
    const start=first+j*stride;
    for(let k=start;k<start+width;k++){
      qx[k]-=wx[k]*(p[k]-p[k-1]);
      qy[k]-=wy[k]*(p[k]-p[k-stride]);
    }
    qx[start+width]=qx[start];
  }
  // Reconstruct a velocity at each wet texel. Keep the two transports
  // separate through the solve; averaging before projection leaks at
  // headlands. A meridional speed uses the cell-centre parallel length.
  let residual=0;
  for(let j=0;j<height;j++){
    const row=rows[j],start=first+j*stride;
    for(let i=0,k=start;i<width;i++,k++){
      if(!depth[k])continue;
      const net=qx[k]-qx[k+1]+qy[k]-qy[k+stride];
      residual=Math.max(residual,Math.abs(net));
      const c=columns[i],offset=4*(j*width+i);
      // Suppress a bank-normal component in the last wet texel as
      // well. A bilinear texture lookup cannot see the closed face.
      const east=wx[k]&&wx[k+1] ? .5*(qx[k]+qx[k+1])/depth[k] : 0;
      const south=wy[k]&&wy[k+stride] ? .5*(qy[k]+qy[k+stride])/(depth[k]*row.cos) : 0;
      rgba[offset]=east*c.cos-south*row.sin*c.sin;
      rgba[offset+1]=-east*c.sin-south*row.sin*c.cos;
      rgba[offset+2]=south*row.cos;
      rgba[offset+3]=1;
    }
  }
  // Every longitude approaches the same tangent vector at a pole.
  // Average only a wholly wet cap; never blend through a polar landmass.
  for(const j of [0,height-1]){
    const row=rows[j],start=4*width*j;
    let x=0,y=0,wet=0;
    for(let i=0,k=start;i<width;i++,k+=4){
      x+=rgba[k];y+=rgba[k+1];wet+=rgba[k+3];
    }
    x=wet===width?x/width:0;y=wet===width?y/width:0;
    for(let i=0,k=start;i<width;i++,k+=4){
      rgba[k]=x;rgba[k+1]=y;
      rgba[k+2]=-row.cos*(x*columns[i].sin+y*columns[i].cos)/row.sin;
    }
  }
  return residual;
}

/**
 * height(x,y,z) samples bed elevation in metres at a unit direction.
 * sampleCoasts integrates four columns per cell and two per wet face.
 * update(seconds,windAt) expects the cloud transport at that instant.
 * data is RGBA Float32: XYZ tangent m/s, A=1 over sea, 0 over land.
 * responses holds three static RGBA layers for unit X, Y, Z rotations.
 * Combine with windRotation(windAt) in a shader or localResponse(basis)
 * at one site to avoid updating or uploading any global texture.
 * Texture UV = (.5 + atan(X,Y)/(2*pi), .5 + asin(Z)/pi); wrap S, clamp T.
 */
export function createOceanCurrents({height:heightAt,width=64,sampleCoasts=false}={}){
  if(typeof heightAt!=='function'||!Number.isInteger(width)||width<8||width>256||width%2)
    throw new RangeError('Expected a height function and an even ocean width from 8 to 256');
  const chart=grid(width,heightAt,sampleCoasts);
  const n=4*width*chart.height,responses=new Float32Array(3*n);
  const a=responses.subarray(0,n),b=responses.subarray(n,2*n),c=responses.subarray(2*n);
  // Worst unbalanced transport in m²/s for a unit forcing, measured on
  // the conservative faces before reconstruction of cell-centre values.
  const residual=Math.max(response(chart,a,1,0,0),response(chart,b,0,1,0),response(chart,c,0,0,1));
  return readOceanCurrents(width,responses,residual);
}

// A packaged planet can solve once at build time. Store only the three
// linear responses, never a particular sky time, observer or velocity.
export function readOceanCurrents(width,responses,residual){
  const height=width/2,n=4*width*height;
  if(!Number.isInteger(height)||height<4||height>128||!(responses instanceof Float32Array)||responses.length!==3*n)
    throw new RangeError('Expected three RGBA ocean response layers');
  const data=new Float32Array(n);
  const a=responses.subarray(0,n),b=responses.subarray(n,2*n),c=responses.subarray(2*n);
  for(let k=3;k<n;k+=4)data[k]=a[k];
  let previousX,previousY,previousZ;
  function update(seconds,windAt){
    if(!Number.isFinite(seconds)||typeof windAt!=='function')throw new RangeError('Expected time and cloud wind');
    // Read the skew part of the linear wind map, without duplicating
    // weather.js or accumulating an error when time is scrubbed.
    const [wx,wy,wz]=windRotation(windAt);
    if(wx===previousX&&wy===previousY&&wz===previousZ)return false;
    previousX=wx;previousY=wy;previousZ=wz;
    combine([wx,wy,wz],data);
    return true;
  }
  function combine([wx,wy,wz],out){
    for(let k=0;k<n;k+=4){
      out[k]=wx*a[k]+wy*b[k]+wz*c[k];
      out[k+1]=wx*a[k+1]+wy*b[k+1]+wz*c[k+1];
      out[k+2]=wx*a[k+2]+wy*b[k+2]+wz*c[k+2];
    }
  }
  function displacementField(){
    const offsets=new Float32Array(n);
    return {set:travel=>combine(travel,offsets),at:(x,y,z,out)=>sample(offsets,x,y,z,out)};
  }
  function sample(field,x,y,z,out=[0,0,0]){
    const length=Math.hypot(x,y,z);
    if(!(length>0&&Number.isFinite(length)))throw new RangeError('Expected a planet direction');
    x/=length;y/=length;z/=length;
    const u=width*(.5+Math.atan2(x,y)/tau),v=height*(.5+Math.asin(z)/Math.PI);
    const nearest=4*(Math.min(height-1,Math.floor(v))*width+Math.floor(u)%width);
    if(!data[nearest+3]){
      out[0]=out[1]=out[2]=0;
      return out;
    }
    const i=Math.floor(u-.5),j=Math.floor(v-.5),fx=u-.5-i,fy=v-.5-j;
    const left=4*((i+width)%width),right=4*((i+1)%width);
    const top=4*width*Math.max(0,j),bottom=4*width*Math.min(height-1,j+1);
    for(let k=0;k<3;k++){
      const p=field[top+left+k]*(1-fx)+field[top+right+k]*fx;
      const q=field[bottom+left+k]*(1-fx)+field[bottom+right+k]*fx;
      out[k]=p*(1-fy)+q*fy;
    }
    // Bilinear interpolation joins different tangent planes.
    const normal=out[0]*x+out[1]*y+out[2]*z;
    out[0]-=normal*x;out[1]-=normal*y;out[2]-=normal*z;
    return out;
  }
  const velocityAt=(x,y,z,out)=>sample(data,x,y,z,out);
  function localAt(basis){
    const frame=basis.elements??basis;
    return localCurrent(frame,velocityAt(frame[3],frame[4],frame[5]));
  }
  function localResponse(basis){
    const frame=basis.elements??basis;
    const at=layer=>localCurrent(frame,sample(layer,frame[3],frame[4],frame[5]));
    const x=at(a),y=at(b),z=at(c);
    return ([wx,wy,wz])=>({
      east:x.east*wx+y.east*wy+z.east*wz,
      south:x.south*wx+y.south*wy+z.south*wz,
    });
  }
  return {width,height,data,responses,residual,update,velocityAt,localAt,localResponse,displacementField};
}
