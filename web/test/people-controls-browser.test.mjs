import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const executablePath=process.env.THIS_3D_CHROMIUM;
test('People controls follow real MP3 time, pause, stop, and never send custom dialogue to a remote voice',
  {skip:!executablePath,timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:412,height:850}});
    const requests=[];
    await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
    const {outputFiles}=await build({
      entryPoints:[new URL('../examples/descent/people-controls.js',import.meta.url).pathname],
      bundle:true,format:'iife',globalName:'ui',write:false,
    });
    await page.addScriptTag({content:outputFiles[0].text});
    const data=readFileSync(new URL('../examples/descent/materials/bonjour.mp3',import.meta.url),'base64');
    await page.evaluate(source=>{
      const synth={getVoices:()=>[{lang:'fr-FR',localService:false}],speak:()=>{throw Error('Remote voice');}};
      Object.defineProperty(window,'speechSynthesis',{value:synth});
      window.controls=ui.peopleControls({expressions:['rest','anger','joy','doubt'],
        play:(name,intensity,duration)=>{window.mood=name;window.parameters=[intensity,duration];}},
        {parent:document.body,source,frame:tool=>{window.frame=tool;}});
      window.controls.sample(0);
    },'data:audio/mpeg;base64,'+data);
    const open=()=>page.locator('summary').click();
    await open();
    await page.locator('#sequence').click();
    deepEqual(await page.evaluate(()=>[0,.45,2.6,3.8,5.2].map(t=>{
      controls.sample(t);return window.mood;
    })),['rest','anger','doubt','joy','rest']);
    await open();
    await page.locator('#mood').selectOption('joy');
    equal(await page.evaluate(()=>window.mood),'joy');
    await open();
    equal(await page.locator('#sequence').getAttribute('aria-pressed'),'false');
    await page.locator('#strength').fill('45');
    await page.locator('#duration').fill('84');
    deepEqual(await page.evaluate(()=>window.parameters),[.45,.84]);
    await page.locator('#mobility').click();
    equal(await page.evaluate(()=>window.frame),'reach');
    const arc=await page.evaluate(()=>[0,1.1,2.4,4.075,5.4].map(t=>Math.round(controls.sample(5.2+t).reach*100)));
    deepEqual(arc,[0,50,100,50,0]);
    await open();
    await page.locator('#reach').fill('57');
    equal(await page.evaluate(()=>controls.sample(5.2).reach),.57);
    await page.locator('[data-tool=mic]').click();
    equal(await page.evaluate(()=>controls.sample(5.2).reach),0);
    ok(await page.locator('#reach').isDisabled());
    equal(await page.evaluate(()=>window.frame),'mic');
    ok(!await page.locator('#line').isVisible());
    equal(await page.evaluate(()=>[.2,.4,.6,.8].map(t=>controls.sample(5.2+t)).at(-1).lift),1);
    await open();
    await page.locator('#speak').click();
    await page.waitForFunction(()=>controls.sample(1).text==='Bonjour');
    const first=await page.evaluate(()=>{controls.pause(true);return controls.sample(1);});
    equal(first.power,true);
    await page.waitForTimeout(140);
    equal(await page.evaluate(()=>controls.sample(1).elapsed),first.elapsed);
    await page.evaluate(()=>controls.pause(false));
    await page.waitForFunction(()=>controls.sample(2).text==='Tu viens avec moi');
    await open();
    await page.locator('#speak').click();
    equal(await page.evaluate(()=>controls.sample(2).power),false);
    await page.locator('#line').fill('Au revoir.');
    await page.locator('#speak').click();
    equal(await page.evaluate(()=>controls.sample(3).text),'Au revoir.');
    ok((await page.locator('#status').textContent()).includes('Articulation seule'));
    await page.evaluate(()=>controls.dispose());
    equal(await page.locator('#people-controls').count(),0);
    deepEqual(requests,[]);
  });
