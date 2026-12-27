import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;

function tone() {
  const samples = 16_000 * 10;
  const wave = Buffer.alloc(44 + samples * 2);
  wave.write('RIFF');
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16_000, 24);
  wave.writeUInt32LE(32_000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wave.writeInt16LE(Math.round(1500 * Math.sin(i * Math.PI * 0.04)), 44 + i * 2);
  return wave;
}

// YouTube'a bağlanmadan, oynatıcının ileti düzenini taklit eder.
const fakePlayer = `<script>
  let time = Number(new URLSearchParams(location.search).get('start')), state = 2, ready = false;
  const post = (event, info) => parent.postMessage(JSON.stringify({ event, info }), '*');
  const report = () => post('infoDelivery', { currentTime: time, duration: 100, playerState: state });
  setInterval(() => { if (state === 1) time += 0.1; if (ready) report(); }, 100);
  addEventListener('message', ({ data }) => {
    const { event, func, args } = JSON.parse(data);
    if (event === 'listening' && !ready) { ready = true; post('onReady'); }
    if (func === 'playVideo') state = 1;
    if (func === 'pauseVideo') state = 2;
    if (func === 'seekTo') time = args[0];
    if (func === 'finish') state = 0;
  });
</script>`;

try {
  const [line] = await once(server.stdout, 'data');
  const base = String(line).match(/http:\/\/localhost:\d+/)[0].replace('localhost', '127.0.0.1');
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL, args: ['--autoplay-policy=no-user-gesture-required'] });
  const host = await browser.newPage();
  const guest = await browser.newPage();
  for (const page of [host, guest]) {
    page.setDefaultTimeout(10_000);
    await page.route('https://www.youtube-nocookie.com/**', route => route.fulfill({ contentType: 'text/html', body: fakePlayer }));
    page.on('pageerror', error => { console.error(error); process.exitCode = 1; });
  }
  await host.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      let frame = 0;
      const stream = canvas.captureStream(10);
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState !== 'live') {
          clearInterval(timer);
          return;
        }
        ctx.fillStyle = frame++ % 2 ? '#369889' : '#234955';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }, 100);
      return stream;
    } });
  });
  await host.goto(base);
  await host.locator('#name').fill('Ada');
  await host.locator('#listen').click();
  await host.locator('#room').waitFor({ state: 'visible' });
  await guest.goto(host.url());
  await guest.locator('#name').fill('Deniz');
  await guest.locator('#listen').click();
  for (const page of [host, guest]) {
    await page.getByText('Ses bağlantısı açık', { exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
  }
  await guest.getByRole('slider', { name: 'Ada ses seviyesi' }).fill('35');
  assert.equal(await guest.locator('#audio audio').first().evaluate(audio => audio.volume), 0.35);
  await host.locator('#screen').click();
  await guest.waitForFunction(() => document.querySelector('#screen-view').videoWidth >= 300, null, { timeout: 15_000 });
  await guest.locator('#live-badge').waitFor({ state: 'visible' });
  assert.equal(await guest.locator('#screen-view').evaluate(video => video.controls), false);
  await guest.locator('#expand-screen').click();
  await guest.waitForFunction(() => document.fullscreenElement?.id === 'stage');
  await guest.locator('#expand-screen').click();
  await guest.waitForFunction(() => !document.fullscreenElement);
  await guest.evaluate(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('denied')); });
  await guest.locator('#expand-screen').click();
  await guest.locator('#stage.dolu').waitFor();
  await guest.keyboard.press('Escape');
  assert.equal(await guest.locator('#stage.dolu').count(), 0);
  await host.locator('#screen').click();
  await guest.locator('#screen-panel').waitFor({ state: 'hidden' });

  // Sohbet: metin olarak gösterilir, satır içi HTML çalışmaz.
  await host.locator('#chat-text').fill('<b>selam</b>');
  await host.locator('#chat-text').press('Enter');
  await guest.locator('.mesaj-metin', { hasText: '<b>selam</b>' }).waitFor();

  // Video iki tarafta birlikte açılır, durur ve aynı konuma gider.
  const add = async (page, url) => {
    await page.locator('#youtube-url').fill(url);
    await page.locator('#link-form button').click();
  };
  await add(host, 'https://example.com/watch?v=Abcdef12345');
  await host.getByText('Bu bir YouTube bağlantısı değil.').waitFor();
  await add(host, 'https://youtu.be/Abcdef12345?si=test');
  const frames = [];
  for (const page of [host, guest]) {
    await page.locator('#video-frame iframe[src*="/embed/Abcdef12345"]').waitFor();
    await page.locator('#video-play[aria-label="Duraklat"]').waitFor();
    frames.push(await (await page.locator('#video-frame iframe').elementHandle()).contentFrame());
  }
  await Promise.all(frames.map(frame => frame.waitForFunction('state === 1')));
  await guest.locator('#video-play').click();
  await Promise.all(frames.map(frame => frame.waitForFunction('state === 2')));
  await guest.locator('#video-seek').fill('60');
  await Promise.all(frames.map(frame => frame.waitForFunction('time === 60')));
  await guest.locator('#video-play').click();
  await Promise.all(frames.map(frame => frame.waitForFunction('state === 1 && time > 60')));
  const times = await Promise.all(frames.map(frame => frame.evaluate('time')));
  assert.ok(Math.abs(times[0] - times[1]) < 1.5, 'Players stay together: ' + times);
  // Oynatıcının kendisine tıklayıp durdurmak da odayı durdurur.
  await new Promise(resolve => setTimeout(resolve, 1700));
  await frames[0].evaluate('state = 2');
  await frames[1].waitForFunction('state === 2');
  // Biten video sıradakini bir kez başlatır.
  await guest.locator('#chat-text').fill('https://www.youtube.com/watch?v=Second12345');
  await guest.locator('#chat-text').press('Enter');
  await host.locator('.mesaj button').click();
  await add(host, 'https://www.youtube.com/shorts/Third123456');
  await host.locator('#queue li').nth(1).waitFor();
  await Promise.all(frames.map(frame => frame.evaluate('state = 0')));
  for (const page of [host, guest]) await page.locator('#video-frame iframe[src*="/embed/Second12345"]').waitFor();
  assert.equal(await host.locator('#queue li').count(), 1);
  // Yayın ve video birlikteyken sekmeyle geçilir.
  await host.locator('#screen').click();
  await guest.locator('#tab-screen').click();
  await guest.locator('#live-badge').waitFor();
  await host.locator('#screen').click();
  await guest.locator('#video-panel').waitFor();
  await host.locator('#video-stop').click();
  await guest.locator('#screen-empty').waitFor();

  await host.locator('#music-panel summary').click();
  await host.locator('#music-file').setInputFiles({ name: 'test-tone.wav', mimeType: 'audio/wav', buffer: tone() });
  await host.locator('#music-start').click();
  await guest.getByText('Ada ses dosyası çalıyor.', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  const audible = await guest.evaluate(async () => {
    const track = document.querySelectorAll('#audio audio')[1].srcObject.getAudioTracks()[0];
    const context = new AudioContext();
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const meter = context.createAnalyser();
    meter.fftSize = 512;
    source.connect(meter);
    const samples = new Float32Array(meter.fftSize);
    try {
      await context.resume();
      for (let attempt = 0; attempt < 35; attempt++) {
        meter.getFloatTimeDomainData(samples);
        const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
        if (peak > 0.004) return true;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    } finally {
      await context.close();
    }
  });
  assert.equal(audible, true, 'The remote music track contains audible samples');
  await host.locator('#music-stop').click();
  await guest.getByText('Ada ses dosyası çalıyor.', { exact: true }).waitFor({ state: 'hidden' });
  await guest.setViewportSize({ width: 390, height: 844 });
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS: volume, live stage, fullscreen and its fallback, chat, synchronized video and queue, remote music samples, and mobile layout.');
} finally {
  await browser?.close();
  server.kill();
}

