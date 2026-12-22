// The render contract in the browser one is reading this with: the same scenes,
// the same thresholds and the same code as in CI, on this machine's graphics.
import {createStage} from './stage.mjs';
import {renderWitness} from './witness.mjs';

const WORDS = {
  en: {title: 'Render contract', lead: 'Forty small scenes drawn by this machine, each pixel compared with what the law of matter and light says and with the ray tracer.', run: 'Run', again: 'Run again', copy: 'Copy the report', copied: 'Copied',
    at: name => `Drawing: ${name}`, good: seconds => `All within the contract, in ${seconds} s.`, bad: 'Out of the contract: '},
  fr: {title: 'Contrat de rendu', lead: 'Quarante petites scènes dessinées par cette machine. Chaque pixel est comparé à ce que dit la loi de la matière et de la lumière, et au lancer de rayons.', run: 'Lancer', again: 'Relancer', copy: 'Copier le rapport', copied: 'Copié',
    at: name => `En cours : ${name}`, good: seconds => `Tout est dans le contrat, en ${seconds} s.`, bad: 'Hors du contrat : '},
};
const say = WORDS[(new URLSearchParams(location.search).get('lang') ?? document.documentElement.dataset.lang ?? navigator.language ?? 'en').slice(0, 2)] ?? WORDS.en, at = id => document.getElementById(id);
document.documentElement.lang = say === WORDS.fr ? 'fr' : 'en'; document.title = say.title;
for (const id of ['title', 'lead', 'run', 'copy']) at(id).textContent = say[id];
const folder = document.documentElement.dataset.references ?? '../../../crates/optics/tests/fixtures/', stage = createStage(at('view'), at('depth'));
const files = {scenes: 'lit-reference-scenes.json', tracer: 'lit-reference-tracer.json', matters: 'matter-reference.json', motion: 'perspective-motion.json'};
const breath = () => new Promise(done => { const wait = setTimeout(done, 60); requestAnimationFrame(() => { clearTimeout(wait); done(); }); });

/** Runs it all and says how it went: `{ok, seconds, machine, measures | error}`. */
async function run({only, gpu} = {}) {
  at('run').disabled = true; at('said').dataset.state = ''; at('report').hidden = true;
  const names = new Map(), started = performance.now(), machine = {agent: navigator.userAgent, platform: navigator.userAgentData?.platform ?? navigator.platform, cores: navigator.hardwareConcurrency, renderer: null};
  let told;
  try {
    const references = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, name]) => [key, await (await fetch(folder + name)).json()])));
    for (const {name, scene} of [...references.scenes.frames, references.scenes.kinds, references.scenes.glass, ...references.matters.frames, ...references.scenes.finishes]) names.set(JSON.stringify(scene), name);
    const call = async (method, ...args) => {
      const name = method === 'mount' && names.get(JSON.stringify(args[0]));
      if (name) at('said').textContent = say.at(name);
      await breath();
      const answer = await stage[method](...args);
      if (answer?.renderer) { machine.renderer ??= answer.renderer; at('machine').textContent = answer.renderer; }
      return answer;
    };
    const measures = await renderWitness(call, references, {only, gpu});
    told = {ok: true, seconds: Math.round((performance.now() - started) / 100) / 10, machine, measures};
  } catch (error) { told = {ok: false, seconds: Math.round((performance.now() - started) / 100) / 10, machine, error: String(error?.message ?? error)}; }
  try { await stage.dispose(); } catch { /* it failed while it was drawing */ }
  at('said').textContent = told.ok ? say.good(told.seconds) : say.bad + told.error; at('said').dataset.state = told.ok ? 'good' : 'bad';
  at('report').textContent = JSON.stringify(told); at('report').hidden = at('copy').hidden = false; at('run').textContent = say.again; at('run').disabled = false;
  dispatchEvent(new CustomEvent('contract', {detail: told}));
  return told;
}
at('run').addEventListener('click', () => run());
at('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(at('report').textContent); } catch { const range = document.createRange(); range.selectNodeContents(at('report')); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand?.('copy'); }
  at('copy').textContent = say.copied; setTimeout(() => { at('copy').textContent = say.copy; }, 1500);
});
window.renderContractPage = {run};
