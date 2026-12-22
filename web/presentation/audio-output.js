// What the cues of the sampler sound like through Web Audio: one gain a side
// for each source, and nothing else. The host owns the context, which a
// browser starts on a gesture only, and the sounds.

/**
 * `destination` is where the sound goes, the speakers unless told otherwise.
 * `glide` is the time in seconds a level takes to change, all but a hundredth:
 * a step in the middle of a sound is heard as a click.
 */
export function createAudioOutput(context,{destination=context?.destination,glide=.02}={}){
  if(typeof context?.createChannelMerger!=='function'||typeof destination!=='object'||destination===null)throw new TypeError('An audio output needs an audio context');
  if(typeof glide!=='number'||!(glide>=0&&glide<=1))throw new RangeError('Glide of 0 to 1 second');
  const voices=new Map(), sides=context.createChannelMerger(2);
  sides.connect(destination);
  const level=(param,value)=>{
    if(glide)param.setTargetAtTime(value,context.currentTime,glide/Math.log(100));
    else param.setValueAtTime(value,context.currentTime);
  };
  const leave=id=>{
    const voice=voices.get(id);
    if(!voice)return false;
    voice.node.disconnect(voice.one);
    for(const node of [voice.one,voice.left,voice.right])node.disconnect();
    return voices.delete(id);
  };
  return {
    /** Give a source its sound. It is made one channel, for its place decides what each side hears, and is silent until its first cue. */
    attach(id,node){
      if(typeof id!=='string'||!id||typeof node?.connect!=='function')throw new TypeError('A source needs its identifier and an audio node');
      leave(id);
      const one=context.createGain(), left=context.createGain(), right=context.createGain();
      one.channelCount=1;one.channelCountMode='explicit';
      left.gain.value=right.gain.value=0;
      node.connect(one);one.connect(left);one.connect(right);
      left.connect(sides,0,0);right.connect(sides,0,1);
      voices.set(id,{node,one,left,right,told:[0,0]});
    },
    /** Take a source out. Its node goes on, connected to whatever else the host connected it to. */
    detach:leave,
    /** Set the levels of `sampleSpatialAudio`. A source that has no cue is silent; a cue that has no source says nothing. */
    apply(cues){
      if(!Array.isArray(cues))throw new TypeError('Audio cues');
      const by=new Map(cues.map(cue=>[cue.id,cue]));
      for(const [id,voice] of voices){
        const {left=0,right=0}=by.get(id)??{};
        if(![left,right].every(value=>typeof value==='number'&&value>=0&&value<=1))throw new RangeError(id+': levels');
        if(voice.told[0]===left&&voice.told[1]===right)continue;
        level(voice.left.gain,left);level(voice.right.gain,right);voice.told=[left,right];
      }
    },
    get sources(){return [...voices.keys()];},
    dispose(){for(const id of [...voices.keys()])leave(id);sides.disconnect();},
  };
}
