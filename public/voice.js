// Mikrofon sesini ağa gitmeden önce dengeler. Tarayıcının otomatik kazancı sessizlikte
// yükselip ani bağırışta tavana çarptığı için kapalıdır; yerine bu işlemci çalışır.
// Giden ses dengelenir; −3 dB tavan ses kodlayıcının ekleyeceği küçük taşmalara yer bırakır.
// Gelen ses yalnızca kısılır: bağıran, sesini dengelemeyen eski bir sürümde bile patlamaz.
const roles = {
  send: { ceiling: 0.7, wanted: -20, mostBoost: 15, mostCut: -10 },
  listen: { ceiling: 0.45, wanted: -20, mostBoost: 0, mostCut: -14 },
};
const db = value => 20 * Math.log10(value + 1e-9);

// RNNoise: klavye, fan ve sokak gürültüsünü konuşmadan ayırır. Ses bilgisayardan çıkmadan işlenir.
// 48 kHz'te 480 örneklik dilimlerle çalışır, 10 ms gecikme ekler.
class NoiseFilter {
  constructor(module) {
    let memory = null;
    const { c, d: start, f: create, g: allocate, j: run } = new WebAssembly.Instance(module, { a: {
      a: size => { try { memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536)); return 1; } catch { return 0; } },
      b: (to, from, count) => { new Uint8Array(memory.buffer).copyWithin(to, from, from + count); },
    } }).exports;
    memory = c;
    start();
    Object.assign(this, { memory, run, state: create(0), at: allocate(480 * 4), size: 480, index: 0, speech: 0 });
    this.ready = new Float32Array(480);
  }

  process(samples) {
    const heap = new Float32Array(this.memory.buffer, this.at, this.size);
    for (let i = 0; i < samples.length; i += 1) {
      heap[this.index] = samples[i] * 32768;
      samples[i] = this.ready[this.index];
      if (++this.index < this.size) continue;
      this.index = 0;
      this.speech = this.run(this.state, this.at, this.at);
      for (let k = 0; k < this.size; k += 1) this.ready[k] = heap[k] / 32768;
    }
  }
}

class VoiceProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions = {} } = {}) {
    super();
    Object.assign(this, roles[processorOptions.role ?? 'send']);
    this.filter = null;
    if (processorOptions.noise && sampleRate === 48_000) {
      try { this.filter = new NoiseFilter(processorOptions.noise); } catch { this.port.postMessage('no-filter'); }
    }
    this.cleaned = new Float32Array(128);
    this.length = Math.round(sampleRate * 0.005);
    this.delay = new Float32Array(this.length);
    this.average = new Float64Array(this.length).fill(1);
    this.total = this.length;
    // Pencerenin en küçük kazancı: artan sıralı kuyruk.
    this.size = this.length + 2;
    this.queue = new Float64Array(this.size);
    this.times = new Float64Array(this.size);
    this.head = this.tail = 0;
    this.envelope = 1;
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.12));
    this.time = 0;
    this.power = 0;
    this.boost = 0;
    this.gain = 1;
    this.flat = 0;
    this.hits = 0;
  }

  // Yavaş dengeleme: kısık konuşan duyulur, uzun süre bağıran kısılır. Sessizlikte kazanç değişmez.
  level(input) {
    const seconds = input.length / sampleRate;
    let sum = 0;
    for (const sample of input) sum += sample * sample;
    this.power += (sum / input.length - this.power) * Math.min(1, seconds / 1);
    const loud = db(Math.sqrt(this.power));
    const now = db(Math.sqrt(sum / input.length));
    // Gürültü konuşma sanılıp yükseltilmez.
    if (now < -50 || loud < -50 || this.filter?.speech < 0.6) return;
    const target = Math.min(this.mostBoost, Math.max(this.mostCut, this.wanted - loud));
    // Hecelerin doğal iniş çıkışı korunur; yalnızca belirgin fark düzeltilir.
    if (Math.abs(target - this.boost) < 2) return;
    this.boost += Math.max(-15 * seconds, Math.min(4 * seconds, target - this.boost));
  }

  process([[input]], [[output]]) {
    if (!input) return true;
    for (const raw of input) {
      // Ses daha bilgisayara girerken kesilmişse bunu hiçbir işlem düzeltemez; kullanıcıya bildirilir.
      this.flat = Math.abs(raw) > 0.985 ? this.flat + 1 : 0;
      if (this.flat === 3) this.hits += 1;
    }
    if (this.filter) {
      if (this.cleaned.length !== input.length) this.cleaned = new Float32Array(input.length);
      this.cleaned.set(input);
      this.filter.process(this.cleaned);
      input = this.cleaned;
    }
    this.level(input);
    const goal = 10 ** (this.boost / 20);
    const step = (goal - this.gain) / input.length;
    for (let i = 0; i < input.length; i += 1) {
      const raw = input[i];
      this.gain += step;
      const sample = raw * this.gain;
      const need = Math.min(1, this.ceiling / (Math.abs(sample) + 1e-9));
      while (this.head !== this.tail && this.queue[(this.tail + this.size - 1) % this.size] >= need) this.tail = (this.tail + this.size - 1) % this.size;
      this.queue[this.tail] = need;
      this.times[this.tail] = this.time;
      this.tail = (this.tail + 1) % this.size;
      if (this.times[this.head] <= this.time - this.length) this.head = (this.head + 1) % this.size;
      const held = this.queue[this.head];
      this.envelope = held < this.envelope ? held : this.envelope + (held - this.envelope) * this.release;
      const at = this.time % this.length;
      this.total += this.envelope - this.average[at];
      this.average[at] = this.envelope;
      const late = this.delay[at];
      this.delay[at] = sample;
      output[i] = late * this.total / this.length;
      this.time += 1;
    }
    if (this.hits >= 20) {
      this.hits = 0;
      this.port.postMessage('clipped');
    }
    return true;
  }
}
registerProcessor('sedir-voice', VoiceProcessor);
