// A sound output with nothing behind it but a recorder: PulseAudio playing
// into a null sink, whose monitor gives back what would have been heard.
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';

export const RATE = 48_000;
/** Starts a server for the programs run with `env`, which needs an XDG_RUNTIME_DIR of its own. */
export function openSound(env) {
  return spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '--log-level=error',
    '-L', 'module-native-protocol-unix', '-L', `module-null-sink sink_name=out rate=${RATE} channels=2 format=float32le`], {env, stdio: 'ignore'});
}
export async function soundReady(env) {
  for (let k = 0; ; k++) try { await promisify(execFile)('pactl', ['info'], {env}); return; } catch (error) { if (k > 60) throw error; await new Promise(done => setTimeout(done, 100)); }
}
/** Records the output for `seconds`: two channels of samples between −1 and 1. */
export async function record(env, seconds) {
  const size = Math.round(seconds * RATE) * 8, parts = [];
  let held = 0;
  const child = spawn('parec', ['--device=out.monitor', '--format=float32le', '--rate=' + RATE, '--channels=2', '--latency-msec=20'], {env, stdio: ['ignore', 'pipe', 'ignore']});
  await new Promise((ok, fail) => { child.once('error', fail); child.stdout.on('data', chunk => { parts.push(chunk); held += chunk.length; if (held >= size) ok(); }); child.once('exit', () => fail(new Error('parec stopped'))); });
  child.removeAllListeners('exit'); child.kill();
  const bytes = Buffer.concat(parts).subarray(0, size), samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const channel = shift => Float32Array.from({length: samples.length / 2}, (_, k) => samples[2 * k + shift]);
  return {left: channel(0), right: channel(1)};
}
