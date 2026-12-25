// Browser tools only. The standalone player does not import this module.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';

export const launch=()=>chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});

export async function inStudio(run){
  const bundle=buildSync({entryPoints:[resolve(import.meta.dirname,'studio.js')],bundle:true,
    minify:true,write:false,format:'iife',globalName:'Meridian'}).outputFiles[0].text;
  const browser=await launch();
  try{
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
    await page.addScriptTag({content:bundle});
    const result=await run(page,browser.version());
    assert.deepEqual(errors,[]);
    return result;
  }finally{await browser.close();}
}
