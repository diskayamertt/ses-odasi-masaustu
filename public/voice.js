// Mikrofon sesini ağa gitmeden önce dengeler. Tarayıcının otomatik kazancı sessizlikte
// yükselip ani bağırışta tavana çarptığı için kapalıdır; yerine bu işlemci çalışır.
const ceiling = 0.7; // −3 dB: ses kodlayıcının ekleyeceği küçük taşmalara yer bırakır.
const wanted = -20;
const mostBoost = 15;
const mostCut = -10;
const db = value => 20 * Math.log10(value + 1e-9);

class VoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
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
    if (now < -50 || loud < -50) return;
    const target = Math.min(mostBoost, Math.max(mostCut, wanted - loud));
    // Hecelerin doğal iniş çıkışı korunur; yalnızca belirgin fark düzeltilir.
    if (Math.abs(target - this.boost) < 2) return;
    this.boost += Math.max(-15 * seconds, Math.min(4 * seconds, target - this.boost));
  }

  process([[input]], [[output]]) {
    if (!input) return true;
    this.level(input);
    const goal = 10 ** (this.boost / 20);
    const step = (goal - this.gain) / input.length;
    for (let i = 0; i < input.length; i += 1) {
      const raw = input[i];
      // Ses daha bilgisayara girerken kesilmişse bunu hiçbir işlem düzeltemez; kullanıcıya bildirilir.
      this.flat = Math.abs(raw) > 0.985 ? this.flat + 1 : 0;
      if (this.flat === 3) this.hits += 1;
      this.gain += step;
      const sample = raw * this.gain;
      const need = Math.min(1, ceiling / (Math.abs(sample) + 1e-9));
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
