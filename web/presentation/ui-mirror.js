// The elements a focus ring is mirrored into, so that it can be used without
// being seen. An element stays the same as long as its anchor does: a screen
// reader says what has changed, and nothing else.
const TAGS={button:'button',link:'a',checkbox:'input',status:'span',label:'span'};

/**
 * `stage` is the element of the drawing area. `label` names it. `position`
 * makes the words for a place in the order, or nothing. `onChoose(id, event, cause)`
 * is called for a click, a tap or a screen reader that activates an element.
 * `cause` is 'pointer' for a pointing event and 'direct' otherwise.
 * `onFocus(id)` is called when something other than this mirror moved focus to one.
 */
export function createAnchorMirror(stage,{label,position=(at,of)=>`${at} of ${of}`,onChoose,onFocus}={}){
  if(typeof stage?.append!=='function'||typeof label!=='string'||!label.trim())throw new TypeError('A mirror needs its stage and a name for it');
  if([position,onChoose,onFocus].some(f=>f!==undefined&&typeof f!=='function'))throw new TypeError('Mirror callbacks');
  const page=stage.ownerDocument, held=new Map();
  let focused=null, moving=false;
  const before={role:stage.getAttribute('role'),label:stage.getAttribute('aria-label'),tab:stage.getAttribute('tabindex')};
  // Letters and arrows are for the application, not for the shortcuts of a reader. Orca gives them away on a control of
  // a tool bar, and not on one of an application alone: the controls are both. One stop for Tab, the other keys within.
  stage.setAttribute('role','application');stage.setAttribute('aria-label',label);stage.tabIndex=0;
  const controls=page.createElement('div'), words=page.createElement('div');
  controls.setAttribute('role','toolbar');
  stage.append(controls,words);
  const owner=event=>{for(let at=event.target;at&&at!==stage;at=at.parentNode)if(held.get(at.id)?.element===at)return at.id;return undefined;};
  const settle=()=>{
    const target=focused===null?undefined:held.get(focused)?.element;
    if(target&&page.activeElement!==target){moving=true;try{target.focus({preventScroll:true});}finally{moving=false;}}
  };
  const click=event=>{
    const id=owner(event);
    if(id!==undefined){
      // The box is ticked when its anchor says so, and a link leads nowhere by itself.
      event.preventDefault();
      // PointerEvent clicks name their pointing device; with no device identified,
      // choose the target by identity rather than infer one from coordinates.
      // Some AT clicks have detail 1 and coordinates (Gecko), so count alone
      // is only a fallback for older MouseEvent clicks without pointerType.
      const cause=typeof event.pointerType==='string'?(event.pointerType===''?'direct':'pointer'):(event.detail>0?'pointer':'direct');
      onChoose?.(id,event,cause);
    }
    // Beside the targets, or on one that was refused, the browser has taken the focus away.
    settle();
  };
  // A primary pointer chooses at click, not at the earlier native focus default.
  // Cancelling that default leaves click available; the mirror settles focus after
  // onChoose. Compatibility mousedown covers browsers which focus on that event.
  // No timer or pending pointer can suppress keyboard or programmatic focus.
  const pointer=event=>{
    if(event.button===0&&event.isPrimary!==false&&['button','link','checkbox'].includes(held.get(owner(event))?.role))event.preventDefault();
  };
  const focusin=event=>{const id=owner(event);if(!moving&&id!==undefined&&id!==focused)onFocus?.(id);};
  const listeners={click,focusin,pointerdown:pointer,mousedown:pointer};
  for(const [name,heard] of Object.entries(listeners))stage.addEventListener(name,heard);
  const set=(element,name,value)=>{
    if(value===undefined||value===false)element.removeAttribute(name);
    else if(element.getAttribute(name)!==String(value))element.setAttribute(name,String(value));
  };
  const make=item=>{
    const element=page.createElement(TAGS[item.role]);
    element.id=item.id;
    if(item.role==='button')element.type='button';
    if(item.role==='checkbox')element.type='checkbox';
    if(item.role==='link')element.setAttribute('href','#'+item.id);
    if(item.role==='status')element.setAttribute('role','status');
    return element;
  };
  return {
    /** Take a description of the ring. Returns the identifiers whose element was made, moved or removed. */
    update(description){
      const {focusOrder,others}=description, rows=[...focusOrder,...others], touched=[], present=new Map(rows.map(({id,role})=>[id,role]));
      for(const [id,{element,role}] of held)if(present.get(id)!==role){element.remove();held.delete(id);touched.push(id);}
      const last=new Map([[controls,null],[words,null]]), stop=description.focused??focusOrder[0]?.id;
      for(const item of rows){
        let entry=held.get(item.id);
        if(!entry){entry={element:make(item),role:item.role};held.set(item.id,entry);if(!touched.includes(item.id))touched.push(item.id);}
        const {element}=entry, spoken=item.role==='status'||item.role==='label', place=spoken?words:controls, usable=item.position!==undefined;
        if(spoken){if(element.textContent!==item.label)element.textContent=item.label;}
        else{
          set(element,'aria-label',item.label);
          set(element,'aria-description',usable?position(item.position,item.of)||undefined:undefined);
          if('disabled' in element)element.disabled=item.disabled;else set(element,'aria-disabled',item.disabled);
          if(item.role==='checkbox')element.checked=item.checked===true;
          element.tabIndex=item.id===stop?0:-1;
        }
        // Out of view, a status is still said; the rest is not there.
        element.hidden=item.hidden&&item.role!=='status';
        if(usable){
          const {left,top,width,height}=item.target;
          Object.assign(element.style,{position:'fixed',boxSizing:'border-box',margin:'0',left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
        }
        // An element that is in its place is not moved: moving one takes the focus away from it.
        const after=last.get(place), next=after?after.nextSibling:place.firstChild;
        if(next!==element){place.insertBefore(element,next);if(!touched.includes(item.id))touched.push(item.id);}
        last.set(place,element);
      }
      const lost=focused!==null&&description.focused===null;
      focused=description.focused;
      // The way in is the target in focus, else the first one; the stage when there is none, for a reader may say
      // nothing of a stage one lands on.
      stage.tabIndex=stop===undefined?0:-1;
      // Focus that is lost stays in the application, and is said by its name.
      if(lost)stage.focus({preventScroll:true});else settle();
      return touched;
    },
    element:id=>held.get(id)?.element,
    /** Removes what it made and leaves the stage as it was. */
    dispose(){
      controls.remove();words.remove();held.clear();
      for(const [name,heard] of Object.entries(listeners))stage.removeEventListener(name,heard);
      set(stage,'role',before.role??undefined);set(stage,'aria-label',before.label??undefined);set(stage,'tabindex',before.tab??undefined);
    },
  };
}
