import assert from 'node:assert/strict';

// İşlemci tarayıcı dışında, örnek örnek sınanır.
let Processor;
globalThis.sampleRate = 48_000;
globalThis.AudioWorkletProcessor = class { port = { sent: [], postMessage(value) { this.sent.push(value); } }; };
globalThis.registerProcessor = (_name, type) => { Processor = type; };
await import('data:text/javascript,' + encodeURIComponent(await (await import('node:fs/promises')).readFile(new URL('../public/voice.js', import.meta.url), 'utf8')));

const delay = 240;
const model = new WebAssembly.Module(await (await import('node:fs/promises')).readFile(new URL('../public/rnnoise.wasm', import.meta.url)));
function run(signal, options = {}) {
  const processor = new Processor({ processorOptions: options });
  const output = new Float32Array(signal.length);
  for (let at = 0; at + 128 <= signal.length; at += 128) {
    const part = new Float32Array(128);
    processor.process([[signal.subarray(at, at + 128)]], [[part]]);
    output.set(part, at);
  }
  return { output, sent: processor.port.sent };
}
// Konuşmaya benzeyen, harmonikli ve heceli ses.
const voice = (seconds, level) => Float32Array.from({ length: Math.round(seconds * sampleRate / 128) * 128 }, (_, i) => {
  const t = i / sampleRate;
  let sum = 0;
  for (let k = 1; k <= 12; k += 1) sum += Math.sin(2 * Math.PI * 150 * k * t + k) / k;
  return level * sum / 2.2 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t));
});
const peak = signal => signal.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
const rms = signal => 20 * Math.log10(Math.sqrt(signal.reduce((sum, sample) => sum + sample * sample, 0) / signal.length));
// Girişin en uygun katı çıkarılınca kalan: bozulma.
function distortion(input, output, from, to) {
  let cross = 0; let power = 0; let error = 0;
  for (let i = from; i < to; i += 1) { cross += input[i - delay] * output[i]; power += input[i - delay] ** 2; }
  for (let i = from; i < to; i += 1) error += (output[i] - cross / power * input[i - delay]) ** 2;
  return 10 * Math.log10(error / (cross * cross / power));
}

const calm = voice(6, 0.25);
const normal = run(calm);
const second = sampleRate;
const clean = distortion(calm, normal.output, 5 * second, 5 * second + 4800);
assert.ok(clean < -40, 'Normal konuşma bozulmaz: ' + clean.toFixed(1) + ' dB');

const whisper = voice(6, 0.04);
const raised = rms(run(whisper).output.subarray(5 * second)) - rms(whisper.subarray(5 * second));
assert.ok(raised > 8 && raised < 16, 'Kısık ses yükselir: ' + raised.toFixed(1) + ' dB');

// Kısık konuşurken kazanç yükselmişken ansızın bağırılır.
const shout = new Float32Array([...whisper, ...voice(2, 0.95), ...voice(4, 0.04)]);
const loud = run(shout);
assert.ok(peak(loud.output) <= 0.7001, 'Bağırış tavana çarpmaz: ' + peak(loud.output));
const bent = distortion(shout, loud.output, 7 * second, 7 * second + 4800);
assert.ok(bent < -18, 'Bağırış kırpılmadan kısılır: ' + bent.toFixed(1) + ' dB');
assert.equal(loud.sent.length, 0);

const broken = run(voice(2, 3).map(sample => Math.max(-1, Math.min(1, sample))));
assert.ok(broken.sent.includes('clipped') && peak(broken.output) <= 0.7001, 'Girişte kesilen ses bildirilir');
assert.ok(run(new Float32Array(48_000)).output.every(sample => sample === 0), 'Sessizlik sessiz kalır');
// Fan gibi sürekli gürültü susturulur.
let seed = 1;
let low = 0;
const hiss = Float32Array.from({ length: 480 * 128 * 4 }, () => { seed = (seed * 16807) % 2147483647; return (low += (seed / 2147483647 - 0.5 - low) * 0.1) * 0.3; });
const filtered = run(hiss, { noise: model });
const hush = rms(filtered.output.subarray(hiss.length / 2)) - rms(hiss);
assert.ok(hush < -20, 'Gürültü azalır: ' + hush.toFixed(1) + ' dB');
assert.deepEqual(filtered.sent, []);
// Dinleyen tarafta bağıran kısılır, normal ses olduğu gibi kalır.
const heard = run(shout, { role: 'listen' });
assert.ok(peak(heard.output) <= 0.4501);
const same = distortion(whisper, run(whisper, { role: 'listen' }).output, second, second + 4800);
assert.ok(same < -40, 'Kısık ses değişmez: ' + same);
console.log('PASS: voice levelling.', { normal: clean.toFixed(1), whisper: '+' + raised.toFixed(1), shoutPeak: peak(loud.output).toFixed(3), shout: bent.toFixed(1), noise: hush.toFixed(1) });
