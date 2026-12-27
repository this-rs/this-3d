// A deterministic event-order control for the mirror. This models (but does
// not implement) the native pointer/mouse focus default: browser qualification
// remains the real touchscreen/keyboard/AX test in ui-anchors-browser.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnchorMirror} from '../presentation/ui-mirror.js';
import {createFocusRing,projectAnchors} from '../presentation/ui-anchors.js';

class Element {
  constructor(page,tag){this.ownerDocument=page;this.tagName=tag;this.children=[];this.attributes=new Map();this.listeners=new Map();this.style={};this.parentNode=null;this.id='';this.disabled=false;}
  get firstChild(){return this.children[0]??null;}
  get nextSibling(){return this.parentNode?.children[this.parentNode.children.indexOf(this)+1]??null;}
  append(...elements){for(const e of elements)this.insertBefore(e,null);}
  insertBefore(e,next){e.remove();const i=next?this.children.indexOf(next):this.children.length;this.children.splice(i,0,e);e.parentNode=this;}
  remove(){if(this.parentNode){const a=this.parentNode.children;a.splice(a.indexOf(this),1);this.parentNode=null;}}
  getAttribute(k){return this.attributes.get(k)??null;}
  setAttribute(k,v){this.attributes.set(k,String(v));}
  removeAttribute(k){this.attributes.delete(k);}
  addEventListener(k,f){this.listeners.set(k,f);}
  removeEventListener(k,f){if(this.listeners.get(k)===f)this.listeners.delete(k);}
  fire(type,details={}){const e={target:this,button:0,isPrimary:true,timeStamp:this.ownerDocument.now,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...details};for(let at=this;at;at=at.parentNode)at.listeners.get(type)?.(e);return e;}
  focus(){if(this.ownerDocument.activeElement===this)return;this.ownerDocument.activeElement=this;this.fire('focusin');}
}
function fixture(){
  const page={now:0,activeElement:null,createElement(tag){return new Element(this,tag);}}, stage=page.createElement('div'),ring=createFocusRing({wrap:false}), log=[];
  const mirror=createAnchorMirror(stage,{label:'Board',onChoose:(id,event,cause)=>record(cause==='pointer'?ring.pointer({x:event.clientX,y:event.clientY}):ring.choose(id)),onFocus:id=>record(ring.choose(id,{activate:false}))});
  function record(events){log.push(...events);mirror.update(ring.describe());}
  record(ring.update(projectAnchors([{id:'a',label:'A',position:[-.5,0,0],role:'button'},{id:'b',label:'B',position:[.5,0,0],role:'button'},{id:'status',label:'Score',position:[0,.5,0],role:'status'}],{viewProjection:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],rect:{left:0,top:0,width:400,height:200}})));
  const at=id=>mirror.element(id), point=id=>ring.describe().focusOrder.find(a=>a.id===id);
  at('a').focus();log.length=0;
  return {page,stage,ring,log,mirror,at,point,record};
}
function primaryDefault(target,type,details={}){const e=target.fire(type,details);if(!e.defaultPrevented)target.focus();return e;}
const direct=(from,to)=>({type:'focus',from,to,cause:'direct'});
const choice=(from,to)=>[{type:'focus',from,to,cause:'pointer'},{type:'activate',id:to}];

test('a delayed native compatibility focus may not add a direct choice before a tap',()=>{
  const {page,ring,log,at,point}=fixture(), b=at('b');
  // Touch does not focus until the compatibility mouse default after its up.
  b.fire('pointerdown');
  b.fire('pointerup');page.now=701;
  primaryDefault(b,'mousedown');
  const p=point('b');b.fire('click',{detail:1,clientX:p.x,clientY:p.y});
  assert.deepEqual(log,choice('a','b'));assert.equal(ring.focused,'b');assert.equal(page.activeElement,b);
});
test('programmatic focus while another pointer is down is still direct',()=>{
  const {page,log,at}=fixture();
  at('a').fire('pointerdown');page.now=1;at('b').focus();
  assert.deepEqual(log,[direct('a','b')]);
});
test('cancelled primary pointer does not move focus or swallow the next direct focus',()=>{
  const {page,ring,log,at}=fixture(),b=at('b');
  primaryDefault(b,'pointerdown');b.fire('pointercancel');
  assert.equal(ring.focused,'a');assert.equal(page.activeElement,at('a'));assert.deepEqual(log,[]);
  page.now=1;b.focus();assert.deepEqual(log,[direct('a','b')]);
});
test('background and secondary pointers keep their defaults',()=>{
  const {stage,at}=fixture();assert.equal(stage.fire('pointerdown').defaultPrevented,false);
  assert.equal(at('b').fire('pointerdown',{button:2}).defaultPrevented,false);
  assert.equal(at('b').fire('pointerdown',{isPrimary:false}).defaultPrevented,false);
  assert.equal(at('status').fire('pointerdown').defaultPrevented,false);
  assert.equal(at('b').fire('contextmenu',{button:2}).defaultPrevented,false);
});
test('drag from a target to the background does not choose either',()=>{
  const {page,stage,ring,log,at}=fixture();
  primaryDefault(at('b'),'pointerdown');
  stage.fire('pointermove');stage.fire('pointerup');stage.fire('click',{detail:1,clientX:200,clientY:20});
  assert.deepEqual(log,[]);assert.equal(ring.focused,'a');assert.equal(page.activeElement,at('a'));
});
test('keyboard and assistive direct click still select once and dispose removes listeners',()=>{
  const {page,stage,ring,log,at,record,mirror}=fixture();
  record(ring.apply({pressed:['ui.next']}));assert.equal(page.activeElement,at('b'));assert.equal(log.length,1);
  log.length=0;at('a').fire('click',{detail:0});assert.deepEqual(log,[direct('b','a'),{type:'activate',id:'a'}]);assert.equal(page.activeElement,at('a'));
  mirror.dispose();assert.equal(stage.listeners.size,0);
});

test('Gecko accessibility action with positive detail and coordinates is direct',()=>{
  const {log,at,point,page}=fixture(),b=at('b'),p=point('b');
  primaryDefault(b,'mousedown',{detail:1,buttons:0,mozInputSource:0});
  b.fire('mouseup',{detail:1,buttons:0,mozInputSource:0});
  b.fire('click',{detail:1,pointerType:'',pointerId:0,buttons:0,mozInputSource:0,clientX:p.x,clientY:p.y});
  assert.deepEqual(log,[direct('a','b'),{type:'activate',id:'b'}]);assert.equal(page.activeElement,b);
});
test('nonpointing click chooses its named target, even with misleading coordinates',()=>{
  const {log,at,point}=fixture(),p=point('a');
  at('b').fire('click',{detail:1,pointerType:'',clientX:p.x,clientY:p.y});
  assert.deepEqual(log,[direct('a','b'),{type:'activate',id:'b'}]);
});
test('pointing mouse, touch and pen use geometry, with or without click count',()=>{
  for(const pointerType of ['mouse','touch','pen'])for(const detail of [0,1]){
    const {log,at,point}=fixture(),p=point('b');
    at('b').fire('click',{pointerType,detail,clientX:p.x,clientY:p.y});
    assert.deepEqual(log,choice('a','b'),pointerType+' '+detail);
  }
});
test('legacy MouseEvent fallback keeps both the geometric and direct choices',()=>{
  const {log,at,point}=fixture(),b=at('b'),p=point('b');
  b.fire('click',{detail:1,clientX:p.x,clientY:p.y});assert.deepEqual(log,choice('a','b'));
  log.length=0;at('a').fire('click',{detail:0,clientX:p.x,clientY:p.y});
  assert.deepEqual(log,[direct('b','a'),{type:'activate',id:'a'}]);
});
test('Blink accessibility focus first, then synthesized pointing click, activates once',()=>{
  const {log,at,point}=fixture(),b=at('b'),p=point('b');
  b.focus();
  b.fire('pointerdown',{detail:0,pointerType:'mouse',buttons:1});b.fire('pointerup',{detail:0,pointerType:'mouse',buttons:0});
  b.fire('click',{detail:1,pointerType:'mouse',buttons:1,clientX:p.x,clientY:p.y});
  assert.deepEqual(log,[direct('a','b'),{type:'activate',id:'b'}]);
});

test('two-argument callbacks still receive the original id and event',()=>{
  const {stage,ring,mirror}=fixture();mirror.dispose();
  const calls=[];
  const old=createAnchorMirror(stage,{label:'Board',onChoose(id,event){calls.push([id,event]);}});
  old.update(ring.describe());const event=old.element('b').fire('click',{detail:0});
  assert.equal(calls.length,1);assert.equal(calls[0][0],'b');assert.equal(calls[0][1],event);
  old.dispose();
});
