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

test('full mobility test supports pause, side selection, seeking, manual overrides and replay',
  {skip:!executablePath,timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:980,height:850}});
    const {outputFiles}=await build({
      entryPoints:[new URL('../examples/descent/people-controls.js',import.meta.url).pathname],
      bundle:true,format:'iife',globalName:'ui',write:false,
    });
    await page.addScriptTag({content:outputFiles[0].text});
    await page.evaluate(()=>{
      window.controls=ui.peopleControls({expressions:['rest']},
        {parent:document.body,frame:action=>{window.current=action;}});
      controls.sample(0);
    });
    const pose=t=>page.evaluate(t=>controls.sample(t),t);
    await page.locator('summary').click();
    await page.locator('#articulations').click();
    equal(await page.evaluate(()=>window.current),'articulations');
    equal((await pose(3)).reach,1);
    await page.locator('#settings').click();
    await page.locator('#side').selectOption('left');
    const moving=await pose(5.1);
    equal(moving.side,'left');
    ok(moving.fingers>.79&&moving.wrist>.6);
    await page.locator('#articulations').click();
    deepEqual(await pose(40),moving);
    await page.locator('#instant').fill('12');
    ok((await pose(42)).squat>.9);
    await page.locator('#articulations').click();
    const continued=await pose(42.4);
    await page.evaluate(()=>controls.pause(true));
    deepEqual(await pose(67),continued);
    await page.evaluate(()=>controls.pause(false));
    deepEqual(await pose(78),continued);
    equal((await pose(84.6)).reach,1);
    await page.locator('#loop').uncheck();
    await pose(99);
    equal(await page.locator('#articulations').textContent(),'Rejouer le test');
    await page.locator('#articulations').click();
    equal((await pose(102)).reach,1);
    await page.locator('#wrist').fill('-43');
    await page.locator('#elbow').fill('57');
    await page.locator('#side').selectOption('right');
    const manual=await pose(104);
    equal(manual.elbow,.57);
    equal(manual.wrist,-.43);
    equal(manual.side,'right');
    deepEqual(await pose(137),manual);
    ok(await page.locator('#playback').isHidden());
    await page.locator('#neutral').click();
    const rest=await pose(139);
    for(const key of ['elbow','wrist','neck','nod','spine','fingers','squat','reach'])equal(rest[key],0);
    await page.locator('[data-tool=lamp]').click();
    await page.locator('#articulations').click();
    const fresh=await pose(142);
    equal(fresh.reach,1);
    equal(fresh.tool,null);
    await page.locator('#grip').click();
    equal(await page.evaluate(()=>window.current),'hand');
    equal(await page.locator('#instant').getAttribute('max'),'8');
    ok((await pose(144)).fingers>.9);
    await page.locator('#instant').fill('5.8');
    equal((await pose(145)).pinch,1);
    await page.locator('#hand-settings').click();
    await page.locator('#pinch').fill('0');
    await page.locator('#index').fill('80');
    await page.locator('#pinky').fill('32');
    deepEqual((await pose(146)).digits,{index:.8,pinky:.32});
    await page.locator('#fingers').fill('40');
    equal((await pose(147)).digits,undefined);
    await page.locator('#neutral').click();
    equal((await pose(148)).pinch,0);
    await page.evaluate(()=>controls.dispose());
  });
