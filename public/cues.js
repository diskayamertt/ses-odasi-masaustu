'use strict';

// Kısa bildirim sesleri: açılan ve gelen yükselir, kapanan ve giden alçalır.
// Her nota: frekans, başlangıç ve süre (saniye). Konuşmanın altında kalsın diye kısık çalınır.
const cueNotes = {
  micOn: [[523, 0, 0.09], [784, 0.075, 0.14]],
  micOff: [[784, 0, 0.09], [523, 0.075, 0.14]],
  join: [[392, 0, 0.16], [523, 0.1, 0.16], [659, 0.2, 0.3]],
  leave: [[659, 0, 0.16], [523, 0.1, 0.16], [392, 0.2, 0.3]],
};
const cueLevel = 0.06;

function drawCue(context, name, at = context.currentTime) {
  for (const [frequency, start, length] of cueNotes[name]) {
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = 'sine';
    tone.frequency.value = frequency;
    // Yumuşak giriş ve sönüş, tık sesini önler.
    gain.gain.setValueAtTime(0, at + start);
    gain.gain.linearRampToValueAtTime(cueLevel, at + start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + start + length);
    tone.connect(gain).connect(context.destination);
    tone.start(at + start);
    tone.stop(at + start + length + 0.02);
  }
}

// Odanınkinden ayrı ses yolu: ayrılınca çalan ses, oda kapanırken kesilmez.
let cueContext = null;
const cueTimes = {};
function playCue(name, output = '') {
  if (performance.now() - (cueTimes[name] ?? -1000) < 700) return;
  cueTimes[name] = performance.now();
  try {
    cueContext ??= new AudioContext();
    // Seçilen hoparlör ya da kulaklık; açılamazsa varsayılandan çalar.
    if (cueContext.setSinkId && (cueContext.sinkId ?? '') !== output) void cueContext.setSinkId(output).catch(() => {});
    const play = () => drawCue(cueContext, name, cueContext.currentTime + 0.02);
    if (cueContext.state === 'running') play();
    else void cueContext.resume().then(play).catch(() => {});
  } catch {}
}
