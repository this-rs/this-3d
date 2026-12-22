// JSON values in fewer bytes, and back to the same values: every number is kept
// to the bit, every key and string whole. A value is one byte that says what
// follows it, and often is the value.
//
//   00–3f  the integer 0 to 63          80–bf  a word of WORDS
//   40–4f  the integer −1 to −16        d0     a string: length, UTF-8
//   50–5f  an array of 0 to 15 values   d1     a string met before in this value: its rank
//   60–6f  an object of 0 to 15 pairs   d2 d3 d4  null, true, false
//   70–7f  a word of WORDS from the 65th
//   d5     an integer: zigzag           d6 d7  a 32-bit, a 64-bit float, little-endian
//   d8–db  a decimal: its integer over 10, 100, 1 000, 10 000
//   dc dd  a longer array, object: its size
//
// Lengths, ranks and integers are base 128, low part first.
const WORDS=['v','k','run','tick','document','from','to','first','window','reason','command','before','receipt','key','state','rows','gone','base',
  'hello','welcome','cmd','need','rcpt','view','seen','refuse','version','evicted','oversize',
  'actor','move','jump','observedAt','commands','events','despawned','id','position','rotation','velocity','spin','asleep','fall','blocked','grounded','ceilingHit',
  'launched','unsupported','disabled','below-world','outside-world','host-request','wrenches','body','atTick','force','torque','generation',
  'spawns','spawned','despawns','like','sensorEvents','sensor','kind','enter','exit','transit','motors','joint','work','boxResizes','halfExtents',
  'format','actors','bodies','born','boxes','this.visible/1'];
const RANK=new Map(WORDS.map((word,rank)=>[word,rank]));
if(WORDS.length>80||RANK.size!==WORDS.length)throw new Error('Compact words');
const MAX_DEPTH=16, MAX_SIZE=1<<20;
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const scratch=new DataView(new ArrayBuffer(8));

/** A value of JSON — no undefined, no NaN — after the bytes of `head`. */
export function packValue(value,head=[]){
  let bytes=new Uint8Array(256), size=0;
  const room=more=>{if(size+more>bytes.length){const wider=new Uint8Array(Math.max(bytes.length*2,size+more));wider.set(bytes);bytes=wider;}};
  const put=byte=>{room(1);bytes[size++]=byte;};
  const count=n=>{while(n>=128){put(n%128+128);n=Math.floor(n/128);}put(n);};
  const float=(n,wide)=>{room(9);put(wide?0xd7:0xd6);if(wide)scratch.setFloat64(0,n,true);else scratch.setFloat32(0,n,true);for(let i=0;i<(wide?8:4);i++)bytes[size++]=scratch.getUint8(i);};
  const met=new Map();
  const text=string=>{
    const rank=RANK.get(string);
    if(rank!==undefined)return put(rank<64?0x80+rank:0x70+rank-64);
    if(met.has(string)){put(0xd1);return count(met.get(string));}
    met.set(string,met.size);
    const utf8=encoder.encode(string);
    put(0xd0);count(utf8.length);room(utf8.length);bytes.set(utf8,size);size+=utf8.length;
  };
  const number=n=>{
    if(!Number.isFinite(n))throw new TypeError('Not a JSON number');
    if(Number.isInteger(n)&&Math.abs(n)<2**51&&!Object.is(n,-0)){
      if(n>=0&&n<64)return put(n);
      if(n<0&&n>=-16)return put(0x3f-n);
      put(0xd5);return count(n>=0?n*2:-n*2-1);
    }
    if(Math.fround(n)===n)return float(n,false);
    // What a person wrote with a few decimals.
    for(let digits=1,ten=10;digits<=4;digits++,ten*=10){
      const whole=Math.round(n*ten);
      if(Math.abs(whole)<1<<20&&whole/ten===n){put(0xd7+digits);return count(whole>=0?whole*2:-whole*2-1);}
    }
    float(n,true);
  };
  const write=(v,depth)=>{
    if(depth>MAX_DEPTH)throw new RangeError('Compact value too deep');
    if(v===null)return put(0xd2);
    if(v===true||v===false)return put(v?0xd3:0xd4);
    if(typeof v==='number')return number(v);
    if(typeof v==='string')return text(v);
    if(Array.isArray(v)){
      if(v.length<16)put(0x50+v.length);else{put(0xdc);count(v.length);}
      for(const item of v)write(item===undefined?null:item,depth+1);
      return;
    }
    if(typeof v!=='object')throw new TypeError('Not a JSON value');
    const pairs=Object.entries(v).filter(([,item])=>item!==undefined);
    if(pairs.length<16)put(0x60+pairs.length);else{put(0xdd);count(pairs.length);}
    for(const [key,item] of pairs){text(key);write(item,depth+1);}
  };
  for(const byte of head)put(byte);
  write(value,0);
  return bytes.slice(0,size);
}

/** Reads one value that fills `bytes` from `start` on. Throws on anything else. */
export function unpackValue(bytes,start=0){
  let at=start;
  const wrong=()=>{throw new TypeError('Not a compact value');};
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const next=()=>at<bytes.length?bytes[at++]:wrong();
  const count=()=>{
    let n=0,unit=1;
    for(let part=0;part<8;part++,unit*=128){
      const byte=next();
      n+=(byte&127)*unit;
      if(byte<128){if(!Number.isSafeInteger(n)||(byte===0&&part>0))wrong();return n;}
    }
    return wrong();
  };
  const whole=()=>{const n=count();return n%2?-(n+1)/2:n/2;};
  const size=()=>{const n=count();return n>MAX_SIZE||n>bytes.length-at?wrong():n;};
  const met=[];
  const text=tag=>{
    if(tag>=0x80&&tag<0xc0)return WORDS[tag-0x80]??wrong();
    if(tag>=0x70&&tag<0x80)return WORDS[tag-0x70+64]??wrong();
    if(tag===0xd1)return met[count()]??wrong();
    if(tag!==0xd0)return wrong();
    const length=size(), string=decoder.decode(bytes.subarray(at,at+length));
    at+=length;met.push(string);
    return string;
  };
  const array=(length,depth)=>{const out=[];for(let i=0;i<length;i++)out.push(read(depth+1));return out;};
  const object=(pairs,depth)=>{
    const out={};
    for(let i=0;i<pairs;i++){
      const key=text(next());
      if(key==='__proto__'||Object.hasOwn(out,key))wrong();
      out[key]=read(depth+1);
    }
    return out;
  };
  const read=depth=>{
    if(depth>MAX_DEPTH)wrong();
    const tag=next();
    if(tag<0x40)return tag;
    if(tag<0x50)return 0x3f-tag;
    if(tag<0x60)return array(tag-0x50,depth);
    if(tag<0x70)return object(tag-0x60,depth);
    if(tag<0xc0||tag===0xd0||tag===0xd1)return text(tag);
    if(tag===0xd2)return null;
    if(tag===0xd3||tag===0xd4)return tag===0xd3;
    if(tag===0xd5)return whole();
    if(tag===0xd6||tag===0xd7){
      const wide=tag===0xd7, length=wide?8:4;
      if(bytes.length-at<length)wrong();
      const n=wide?view.getFloat64(at,true):view.getFloat32(at,true);
      at+=length;
      return Number.isFinite(n)?n:wrong();
    }
    if(tag>=0xd8&&tag<=0xdb)return whole()/10**(tag-0xd7);
    if(tag===0xdc)return array(size(),depth);
    if(tag===0xdd)return object(size(),depth);
    return wrong();
  };
  const value=read(0);
  return at===bytes.length?value:wrong();
}
