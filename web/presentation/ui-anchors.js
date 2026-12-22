// Screen anchors for world points, a focus order and activation, with no DOM,
// renderer or world access. The host supplies a view-projection matrix and
// input action samples; it mirrors `describe()` into whatever UI it owns.
export const UI_ANCHOR_FORMAT='this.ui-anchors/1';
export const UI_ROLES=Object.freeze(['button','link','checkbox','status','label']);
export const UI_MIN_TARGET=24;      // CSS pixels: smallest target accepted
export const UI_DEFAULT_TARGET=44;  // CSS pixels
const INTERACTIVE=new Set(['button','link','checkbox']);
const MAX_ANCHORS=256, MAX_TARGET=512, EPSILON=1e-6;
const ID=/^[A-Za-z0-9._:-]{1,64}$/;
const DEFAULT_ACTIONS={next:'ui.next',previous:'ui.previous',left:'ui.left',right:'ui.right',up:'ui.up',down:'ui.down',activate:'ui.activate'};
const DIRECTIONS={left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const byOrder=(a,b)=>a.order-b.order||(a.id<b.id?-1:a.id>b.id?1:0);

function readAnchor(raw,seen){
  if(!plain(raw)||typeof raw.id!=='string'||!ID.test(raw.id)||seen.has(raw.id))throw new TypeError('Anchor needs a unique identifier');
  seen.add(raw.id);
  const {id,position,label,role='label',order=0,disabled=false,checked,target}=raw;
  if(Object.keys(raw).some(key=>!['id','position','label','role','order','disabled','checked','target'].includes(key)))throw new TypeError(id+': unknown anchor field');
  if(!Array.isArray(position)||position.length!==3||!position.every(finite))throw new TypeError(id+': position');
  // Every anchor is announced by its label: an unnamed one is refused.
  if(typeof label!=='string'||!label.trim()||label.length>120)throw new TypeError(id+': an anchor needs a label of 1 to 120 characters');
  if(!UI_ROLES.includes(role))throw new TypeError(id+': role');
  if(!Number.isInteger(order)||order<0||order>65535)throw new RangeError(id+': order');
  if(typeof disabled!=='boolean')throw new TypeError(id+': disabled');
  // A box that does not say whether it is ticked is announced as not ticked, true or not.
  if(checked!==undefined&&(typeof checked!=='boolean'||role!=='checkbox'))throw new TypeError(id+': only a checkbox is checked or not');
  const interactive=INTERACTIVE.has(role);
  if(target!==undefined&&(!interactive||!Array.isArray(target)||target.length!==2||!target.every(side=>finite(side)&&side>=UI_MIN_TARGET&&side<=MAX_TARGET)))
    throw new RangeError(`${id}: a target is ${UI_MIN_TARGET} to ${MAX_TARGET} CSS pixels a side, on an interactive role`);
  return {id,position:[...position],label,role,order,disabled,interactive,...(role==='checkbox'?{checked:checked??false}:{}),size:interactive?[...(target??[UI_DEFAULT_TARGET,UI_DEFAULT_TARGET])]:undefined};
}

/**
 * Project anchors to client CSS pixels. `viewProjection` is projection × view,
 * 16 numbers in column-major order; `rect` is the drawing area. Output keeps
 * the input order. An anchor behind the camera, or outside the frustum, has
 * no position and cannot be focused.
 */
export function projectAnchors(anchors,{viewProjection,rect}={}){
  if(!Array.isArray(anchors)||anchors.length>MAX_ANCHORS)throw new RangeError('At most '+MAX_ANCHORS+' anchors');
  if(!Array.isArray(viewProjection)&&!ArrayBuffer.isView(viewProjection)||viewProjection.length!==16||!Array.from(viewProjection).every(finite))throw new TypeError('viewProjection');
  if(!plain(rect)||![rect.left,rect.top,rect.width,rect.height].every(finite)||rect.width<=0||rect.height<=0)throw new TypeError('rect');
  const m=viewProjection, seen=new Set();
  return anchors.map(raw=>{
    const anchor=readAnchor(raw,seen), [x,y,z]=anchor.position;
    const clip=[0,1,2,3].map(row=>m[row]*x+m[4+row]*y+m[8+row]*z+m[12+row]);
    const out={id:anchor.id,role:anchor.role,label:anchor.label,order:anchor.order,disabled:anchor.disabled,interactive:anchor.interactive,
      ...(anchor.role==='checkbox'?{checked:anchor.checked}:{}),state:'visible',x:null,y:null,depth:null};
    if(!(clip[3]>EPSILON)){out.state='behind';return out;}
    const ndc=[clip[0]/clip[3],clip[1]/clip[3],clip[2]/clip[3]];
    if(Math.abs(ndc[0])>1||Math.abs(ndc[1])>1||Math.abs(ndc[2])>1){out.state='outside';return out;}
    out.x=rect.left+(ndc[0]+1)/2*rect.width;
    out.y=rect.top+(1-ndc[1])/2*rect.height;
    out.depth=ndc[2];
    if(anchor.size)out.target={left:out.x-anchor.size[0]/2,top:out.y-anchor.size[1]/2,width:anchor.size[0],height:anchor.size[1]};
    return out;
  });
}

/**
 * Focus among projected anchors. Everything it returns is plain data: the
 * events of one call are what happened, in order.
 */
export function createFocusRing({actions={},wrap=true}={}){
  if(!plain(actions)||Object.keys(actions).some(key=>!Object.hasOwn(DEFAULT_ACTIONS,key))||Object.values(actions).some(name=>typeof name!=='string'||!name)||typeof wrap!=='boolean')
    throw new TypeError('Focus ring options');
  const names={...DEFAULT_ACTIONS,...actions};
  if(new Set(Object.values(names)).size!==Object.keys(names).length)throw new TypeError('Each focus command needs its own action');
  let items=[], focused=null;
  const focusable=()=>items.filter(item=>item.interactive&&!item.disabled&&item.state==='visible').sort(byOrder);
  const move=(to,cause,events)=>{
    if(to===focused)return;
    events.push({type:'focus',from:focused,to,cause});
    focused=to;
  };
  const step=(command,events)=>{
    const ring=focusable(), at=ring.findIndex(item=>item.id===focused);
    if(!ring.length)return;
    if(command==='activate'){if(at>=0)events.push({type:'activate',id:focused});return;}
    if(command==='next'||command==='previous'){
      const delta=command==='next'?1:-1;
      let index=at<0?(delta>0?0:ring.length-1):at+delta;
      if(index<0||index>=ring.length){if(!wrap)return;index=(index+ring.length)%ring.length;}
      return move(ring[index].id,command,events);
    }
    if(at<0)return move(ring[0].id,command,events);
    // Nearest target strictly in that direction; an offset across the axis counts double.
    const [dx,dy]=DIRECTIONS[command], from=ring[at];
    let best, bestScore=Infinity;
    for(const item of ring){
      const along=(item.x-from.x)*dx+(item.y-from.y)*dy, across=Math.abs((item.x-from.x)*dy)+Math.abs((item.y-from.y)*dx);
      if(item===from||along<=EPSILON)continue;
      const score=along+2*across;
      if(score<bestScore-EPSILON){best=item;bestScore=score;}
    }
    if(best)move(best.id,command,events);
  };
  return {
    get focused(){return focused;},
    /** Take the anchors of this frame. Focus on an anchor that left the view or was disabled is dropped, never moved. */
    update(projected){
      if(!Array.isArray(projected)||projected.length>MAX_ANCHORS||projected.some(item=>!plain(item)||typeof item.id!=='string'))throw new TypeError('Projected anchors');
      items=projected.map(item=>({...item}));
      const events=[];
      if(focused!==null&&!focusable().some(item=>item.id===focused))move(null,'unavailable',events);
      return events;
    },
    /** Apply the actions pressed in one input sample. Nothing happens while the window has lost focus. */
    apply(sample){
      if(!plain(sample)||!Array.isArray(sample.pressed))throw new TypeError('Input action sample');
      const events=[];
      if(sample.focused===false)return events;
      for(const command of ['previous','next','left','right','up','down','activate'])
        if(sample.pressed.includes(names[command]))step(command,events);
      return events;
    },
    /** A tap or click in client CSS pixels: the nearest target under the point is focused and activated. */
    pointer(point){
      if(!plain(point)||!finite(point.x)||!finite(point.y))throw new TypeError('Pointer position');
      const events=[];
      const hit=focusable().filter(item=>point.x>=item.target.left&&point.x<=item.target.left+item.target.width&&
        point.y>=item.target.top&&point.y<=item.target.top+item.target.height)
        .sort((a,b)=>a.depth-b.depth||byOrder(a,b))[0];
      if(!hit)return events;
      move(hit.id,'pointer',events);
      events.push({type:'activate',id:hit.id});
      return events;
    },
    /**
     * Focus a target by its identifier, and activate it unless told otherwise:
     * how a screen reader or a switch goes to one, with no key and no point.
     */
    choose(id,{activate=true}={}){
      if(typeof id!=='string'||typeof activate!=='boolean')throw new TypeError('Chosen target');
      const events=[];
      if(!focusable().some(item=>item.id===id))return events;
      move(id,'direct',events);
      if(activate)events.push({type:'activate',id});
      return events;
    },
    /** What a host mirrors into its accessible UI: focus order first, then what is only announced. */
    describe(){
      const ring=focusable();
      const row=item=>({id:item.id,role:item.role,label:item.label,disabled:item.disabled,hidden:item.state!=='visible',focused:item.id===focused,...(item.role==='checkbox'?{checked:item.checked===true}:{})});
      return {format:UI_ANCHOR_FORMAT,focused,
        focusOrder:ring.map((item,index)=>({...row(item),position:index+1,of:ring.length,x:item.x,y:item.y,target:{...item.target}})),
        others:items.filter(item=>!ring.includes(item)).map(row)};
    },
    snapshot:()=>({format:UI_ANCHOR_FORMAT,focused}),
    restore(saved){
      if(!plain(saved)||saved.format!==UI_ANCHOR_FORMAT||(saved.focused!==null&&typeof saved.focused!=='string'))throw new TypeError('Focus snapshot');
      focused=saved.focused;
    },
  };
}
