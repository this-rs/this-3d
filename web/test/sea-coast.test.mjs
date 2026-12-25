import test from 'node:test';
import {ok,equal} from 'node:assert/strict';
import {createCoast,bandHeight,gutter,depthBlock,coastBands} from '../presentation/sea-coast.js';

test('angular motion has bounded inverse range on both axes of every layer',()=>{
  const coast=createCoast();
  try{
    const {width,height,data}=coast.texture.image;
    const w=width/depthBlock,h=(bandHeight-2*gutter)/depthBlock;
    equal(height,2*coastBands.length*bandHeight);
    ok(Number.isInteger(w)&&Number.isInteger(h));
    for(const [band,{step}] of coastBands.entries()){
      const y0=height/2+band*bandHeight+gutter;
      let min=255,max=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=4*((y0+y)*width+x)+3;
        const code=data[i];
        min=Math.min(min,code);
        max=Math.max(max,code);
        if(x)ok(Math.abs(code-data[i-4])<=step+1);
        if(y)ok(Math.abs(code-data[i-4*width])<=step+1);
      }
      // Zero is reserved for missing data. A constant proxy radius would
      // satisfy the gradient constraint but remove local depth changes.
      ok(min>0&&max-min>step,'invalid parallax range in layer '+band);
    }
  }finally{coast.dispose();}
});
