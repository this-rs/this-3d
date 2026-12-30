import {Euler,Matrix4} from 'three';
import {fieldOfView,route} from './site.js';

const groundPitch=route(1).pitch;

// Only a turn of the eye in place preserves every ray's origin. Never
// substitute this for camera translation, orbit, chase or character motion.
export function lookWindow({w,h,progress,third,swim,steps,look}){
  if(look!==true||progress!==1||third||swim||steps.some(([x,z,,,,dive])=>x||z||dive))return;
  // Even guards preserve the sample phase of the half-size reflection.
  const pad=(n,max)=>2*Math.floor(Math.min(.04*n,(max-n)/4));
  const x=pad(w,w>=h?1920:1080),y=pad(h,h>w?1920:1080);
  if(x<4||y<4)return;
  const focal=h/(2*Math.tan(fieldOfView(w/h)*Math.PI/360));
  return {x,y,focal};
}

// Inverse-project the four output corners into the captured field. Stop
// at the last covered orientation, with a bicubic/linear filter guard.
// D R(old)^T R(new) D maps target rays to source rays, D = diag(1,-1,-1).
export function lookTransform({w,h,x,y,focal,yaw,pitch},nextYaw,nextPitch,width,height){
  const turn=nextYaw-yaw,tilt=nextPitch-pitch;
  if((turn===0&&tilt===0)||!width||!height)return;
  const euler=new Euler(0,0,0,'YXZ');
  const source=new Matrix4().makeRotationFromEuler(euler.set(pitch,yaw,0,'YXZ')).transpose();
  const rays=new Matrix4();
  function covered(t){
    rays.makeRotationFromEuler(euler.set(pitch+t*tilt,yaw+t*turn,0,'YXZ')).premultiply(source);
    const m=rays.elements;
    for(const i of [-w/2,w/2])for(const j of [-h/2,h/2]){
      const z=-m[2]*i+m[6]*j+m[10]*focal;
      if(z<=0||Math.abs(m[0]*i-m[4]*j-m[8]*focal)*focal>(w/2+x-2)*z||
         Math.abs(-m[1]*i+m[5]*j+m[9]*focal)*focal>(h/2+y-2)*z)return false;
    }
    return true;
  }
  let end=Math.min(1,.5/Math.max(Math.abs(turn),Math.abs(tilt)));
  const complete=end===1&&covered(end);
  if(!complete){
    let start=0;
    for(let i=0;i<14;i++){
      const mid=(start+end)*.5;
      if(covered(mid))start=mid;else end=mid;
    }
    covered(start);
  }
  // CSS maps source pixels back to the requested view. Rotation inverse
  // is the transpose. Scale by the focal length in CSS pixels per axis.
  const m=rays.elements,fx=focal*width/w,fy=focal*height/h;
  return {complete,matrix:[m[0],-m[4]*fy/fx,0,-m[8]/fx, -m[1]*fx/fy,m[5],0,m[9]/fy,
    0,0,1,0, -m[2]*fx,m[6]*fy,0,m[10]]};
}

// Never resample a previous correction. The permanent canvas always
// contains the last real viewport with its exact, unscaled pixels.
export function createLookBuffer(canvas){
  const layer=document.createElement('canvas');
  layer.setAttribute('aria-hidden','true');
  layer.style.pointerEvents='none';
  const ctx=layer.getContext('2d',{alpha:false});
  let frame,lastYaw,lastPitch,complete;
  function reset(){
    layer.remove();
    lastYaw=lastPitch=undefined;
    complete=false;
  }
  return {
    clear(){reset();frame=undefined;},
    accept(bitmap,state,meta){
      reset();
      frame=undefined;
      const view=meta.look&&lookWindow(state);
      if(!view||!ctx||meta.wet||meta.under||meta.coasting)return;
      const {x,y}=view;
      if(bitmap.width!==state.w+2*x||bitmap.height!==state.h+2*y)return;
      if(layer.width!==bitmap.width)layer.width=bitmap.width;
      if(layer.height!==bitmap.height)layer.height=bitmap.height;
      ctx.drawImage(bitmap,0,0);
      frame={...view,w:state.w,h:state.h,yaw:state.yaw,pitch:meta.pitch};
    },
    turn(yaw,offset){
      if(!frame)return false;
      if(yaw===lastYaw&&offset===lastPitch)return complete;
      const pitch=Math.max(-Math.PI/2,Math.min(Math.PI/2,groundPitch+offset));
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const change=lookTransform(frame,yaw,pitch,w,h);
      if(!change){
        reset();
        lastYaw=yaw;lastPitch=offset;
        complete=true;
        return true;
      }
      if(!layer.isConnected){
        const x=frame.x*w/frame.w,y=frame.y*h/frame.h;
        Object.assign(layer.style,{left:-x+'px',top:-y+'px',width:w+2*x+'px',height:h+2*y+'px'});
        canvas.after(layer);
      }
      layer.style.transform='matrix3d('+change.matrix.join(',')+')';
      lastYaw=yaw;lastPitch=offset;
      complete=change.complete;
      return complete;
    },
  };
}
