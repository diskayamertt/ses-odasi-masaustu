import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ROOM_SECRET: 'test' },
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
  for (const page of [host, guest]) await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    devices.enumerateDevices = async () => [
      {kind:'audioinput', deviceId:'mic2', label:'USB mic'},
      {kind:'audiooutput', deviceId:'hp', label:'USB headset'},
    ];
    devices.getUserMedia = async ({ audio, video }) => {
      if (video) {
        if (audio !== false) throw new Error('Kamera mikrofonu tekrar açmamalı');
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const stream = canvas.captureStream(15);
        window.cameraTrack = stream.getVideoTracks()[0];
        const timer = setInterval(() => {
          if (stream.getVideoTracks()[0].readyState === 'ended') return clearInterval(timer);
          canvas.getContext('2d').fillRect(0, 0, 320, 180);
        }, 65);
        return stream;
      }
      window.requestedMic = audio.deviceId?.exact ?? '';
      window.fakeContext ??= new AudioContext();
      return window.fakeContext.createMediaStreamDestination().stream;
    };
    HTMLMediaElement.prototype.setSinkId = async function(id) { this.testOutput = id; };
    AudioContext.prototype.setSinkId = async function(id) { this.testOutput = id; };
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async options => {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      let frame = 0;
      const stream = canvas.captureStream(60);
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState !== 'live') {
          clearInterval(timer);
          return;
        }
        ctx.fillStyle = frame++ % 2 ? '#369889' : '#234955';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }, 1000 / 60);
      // Yalnızca sol kanal: yayın sesinin stereo ulaştığını da gösterir.
      const context = new AudioContext();
      const tone = context.createOscillator();
      const merger = context.createChannelMerger(2);
      const output = context.createMediaStreamDestination();
      tone.connect(merger, 0, 0);
      merger.connect(output);
      tone.start();
      if (options.audio) stream.addTrack(output.stream.getAudioTracks()[0]);
      window.captureOptions = options;
      const track = stream.getVideoTracks()[0];
      track.applyConstraints = async constraints => { window.lastConstraints = constraints; };
      return stream;
    } });
  });
  await host.goto(base);
  await host.locator('#lobby .theme select').selectOption('light');
  await host.reload();
  assert.equal(await host.locator('html').getAttribute('data-theme'), 'light');
  await host.locator('#name').fill('Ada');
  await host.locator('#listen').click();
  await host.locator('#room').waitFor({ state: 'visible' });
  await guest.goto(host.url());
  await guest.locator('#name').fill('Deniz');
  await guest.locator('#listen').click();
  for (const page of [host, guest]) {
    await page.getByText('Ses bağlantısı açık', { exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
  }
  await guest.getByRole('button', { name: /^Ada/ }).click();
  await guest.getByRole('slider', { name: 'Ada ses seviyesi' }).fill('35');
  await guest.keyboard.press('Escape');
  assert.equal(await guest.locator('#audio audio').first().evaluate(audio => audio.volume), 0.35);
  await host.locator('#screen').click();
  await guest.waitForFunction(() => document.querySelector('#screen-view').videoWidth >= 300, null, { timeout: 15_000 });
  await guest.locator('#live-badge').waitFor({ state: 'visible' });
  await host.locator('#camera').click();
  await guest.waitForFunction(() => document.querySelector('#cameras video')?.videoWidth === 320);
  await guest.locator('#camera').click();
  await host.waitForFunction(() => document.querySelector('#cameras button:not(.self) video')?.videoWidth === 320);
  assert.ok(await guest.locator('#screen-view').evaluate(v => v.videoWidth > 320));
  await host.locator('#camera').click();
  assert.equal(await host.evaluate(() => window.cameraTrack.readyState), 'ended');
  await guest.waitForFunction(() => document.querySelector('#cameras').childElementCount === 1);
  await guest.locator('#camera').click();
  await host.waitForFunction(() => document.querySelector('#cameras').hidden);
  assert.equal(await guest.locator('#screen-view').evaluate(video => video.controls), false);
  const asked = await host.evaluate(() => window.captureOptions);
  assert.deepEqual([asked.video.height.max, asked.video.frameRate.max, asked.audio.restrictOwnAudio], [1080, 240, true]);
  // Yayın sesi stereo gelir ve yalnızca izleyende kısılır.
  const channels = await guest.evaluate(async () => {
    const context = new AudioContext();
    const track = document.querySelectorAll('#audio audio')[2].srcObject.getAudioTracks()[0];
    const splitter = context.createChannelSplitter(2);
    context.createMediaStreamSource(new MediaStream([track])).connect(splitter);
    const meters = [0, 1].map(channel => {
      const meter = context.createAnalyser();
      splitter.connect(meter, channel);
      return meter;
    });
    await context.resume();
    await new Promise(resolve => setTimeout(resolve, 1200));
    const peaks = meters.map(meter => {
      const data = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(data);
      return Math.max(...data);
    });
    await context.close();
    return peaks;
  });
  assert.ok(channels[0] > 0.2 && channels[1] < channels[0] / 5, 'Stream sound is stereo: ' + channels);
  const streamVolume = () => guest.locator('#audio audio').nth(2).evaluate(audio => audio.volume);
  await guest.locator('#stream-volume').fill('40');
  assert.equal(await streamVolume(), 0.4);
  await guest.locator('#stream-mute').click();
  assert.equal(await streamVolume(), 0);
  await guest.locator('#stream-mute').click();
  assert.equal(await streamVolume(), 0.4);
  assert.equal(await host.locator('#stream-sound').isVisible(), false);
  await guest.locator('#screen').click();
  await host.waitForFunction(() => document.querySelector('#alternates video')?.videoWidth > 0);
  await guest.waitForFunction(() => document.querySelector('#alternates video')?.videoWidth > 0);
  await host.locator('.alternate').click();
  await host.locator('#screen-title', {hasText: 'Deniz'}).waitFor();
  await guest.locator('#screen').click();
  await host.locator('#alternates').waitFor({state:'hidden'});
  await guest.locator('#mic').click();
  await guest.locator('#mic').click();
  await guest.locator('#room .theme select').selectOption('dark');
  assert.equal(await guest.locator('html').getAttribute('data-theme'), 'dark');
  await guest.locator('#devices').click();
  await guest.locator('#refresh-devices').click();
  await guest.selectOption('#input-device','mic2');
  await guest.waitForFunction(() => window.requestedMic === 'mic2' && session.stream.getAudioTracks()[0].enabled === false);
  await guest.selectOption('#output-device','hp');
  await guest.waitForFunction(() => [...document.querySelectorAll('#audio audio')].every(a => a.testOutput === 'hp'));
  await guest.locator('#test-output').click();
  await guest.locator('#device-note',{hasText:'Deneme sesi yalnızca sende çalar.'}).waitFor();
  await guest.keyboard.press('Escape');
  // Ayarlar yayın sürerken gönderene uygulanır ve hatırlanır.
  await host.locator('#open-settings').click();
  await host.locator('#stream-settings').getByText('4K', { exact: true }).click();
  await host.locator('#stream-settings').getByText('30 fps', { exact: true }).click();
  await host.waitForFunction(() => window.lastConstraints?.height.max === 2160 && window.lastConstraints.frameRate.max === 30);
  await host.getByText('Giden: ').waitFor();
  assert.match(await host.evaluate(() => localStorage.getItem('sedir-yayin')), /"height":2160,"fps":30/);
  await host.locator('#stream-settings').getByText('1080p', { exact: true }).click();
  await host.locator('#stream-settings').getByText('60 fps', { exact: true }).click();
  await host.keyboard.press('Escape');
  await guest.locator('#live-quality', { hasText: 'fps' }).waitFor();

  // Yayını kendinde kapatana görüntü ve ses hiç gönderilmez; açınca geri gelir.
  const sent = kind => host.evaluate(kind => {
    const [, picture, file, sound] = [...session.peers.values()][0].pc.getTransceivers();
    return (kind === 'screen' ? [picture, sound] : [file]).every(({ sender }) => sender.track);
  }, kind);
  const waitSent = async (kind, value) => {
    for (let i = 0; i < 50 && await sent(kind) !== value; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await sent(kind), value);
  };
  await guest.locator('#hide-screen').click();
  await guest.getByText('Ada yayında. Yayın sende kapalı.').waitFor();
  await waitSent('screen', false);
  await host.getByText('0 izleyici').waitFor({ state: 'attached' });
  assert.equal(await guest.locator('#screen-panel').isVisible(), false);
  assert.equal(await host.locator('#live-badge').isVisible(), true);
  await guest.locator('#reopen').click();
  await waitSent('screen', true);
  await guest.locator('#live-badge').waitFor();
  await guest.waitForFunction(() => {
    const before = window.lastFrame;
    window.lastFrame = el.screenView.currentTime;
    return before > 0 && window.lastFrame > before;
  }, null, { polling: 300 });
  // Kapalıyken biten yayının yenisi açık başlar.
  await guest.locator('#hide-screen').click();
  await waitSent('screen', false);
  await host.locator('#screen').click();
  await guest.locator('#screen-empty').waitFor();
  await host.locator('#screen').click();
  await guest.locator('#live-badge').waitFor();
  await waitSent('screen', true);

  await guest.locator('#expand-screen').click();
  await guest.waitForFunction(() => document.fullscreenElement?.id === 'stage');
  // Ayarlar tam ekranda da açılır.
  await guest.locator('#open-settings').click();
  await guest.locator('#stream-settings').waitFor({ state: 'visible' });
  await guest.locator('#open-settings').click();
  await guest.locator('#stream-settings').waitFor({ state: 'hidden' });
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
    await page.locator('#pane-queue').click();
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
  // Videoyu kendinde kapatmak odayı etkilemez; yeniden açınca odanın konumuna gelir.
  await host.locator('#video-play').click();
  await frames[1].waitForFunction('state === 1');
  await host.locator('#hide-video').click();
  await host.getByText('Video odada açık, sende kapalı.').waitFor();
  assert.equal(await host.locator('#video-frame iframe').count(), 0);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(await frames[1].evaluate('state'), 1);
  await host.locator('#reopen').click();
  frames[0] = await (await host.locator('#video-frame iframe').elementHandle()).contentFrame();
  await frames[0].waitForFunction('state === 1 && time > 60');
  // Biten video sıradakini bir kez başlatır.
  await host.locator('#pane-chat').click();
  await guest.locator('#pane-chat').click();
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
  const hearRemote = () => guest.evaluate(async () => {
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
  const audible = await hearRemote();
  assert.equal(audible, true, 'The remote music track contains audible samples');
  await guest.locator('#hide-music').click();
  await waitSent('music', false);
  assert.equal(await guest.locator('#audio audio').nth(1).evaluate(audio => audio.muted), true);
  assert.equal(await guest.locator('#audio audio').nth(0).evaluate(audio => audio.muted), false);
  await guest.locator('#hide-music').click();
  await waitSent('music', true);
  assert.equal(await guest.locator('#audio audio').nth(1).evaluate(audio => audio.muted), false);
  await host.locator('#music-stop').click();
  await guest.getByText('Ada ses dosyası çalıyor.', { exact: true }).waitFor({ state: 'hidden' });
  await host.click('#fx-open');
  await host.locator('#fx-location',{hasText:'Sunucuda'}).waitFor();
  await host.setInputFiles('#fx-file',{ name:'Deneme.wav', mimeType:'audio/wav', buffer:tone() });
  await host.click('#fx-save');
  await host.locator('.fx-card').waitFor();
  await guest.click('#fx-open');
  await guest.locator('#fx-count',{hasText:'0 / 16'}).waitFor();
  assert.equal(await guest.locator('.fx-card').count(),0);
  await guest.keyboard.press('Escape');
  await host.getByRole('button',{name:'Önizle · Deneme'}).click();
  await host.locator('#fx-message',{hasText:'Önizleme'}).waitFor();
  await waitSent('music',false);
  await host.click('#fx-stop');
  await host.getByRole('button',{name:'Odada çal · Deneme'}).click();
  await host.locator('#fx-message',{hasText:'Odada çalıyor'}).waitFor();
  assert.ok(await hearRemote(),'remote effect audio');
  await host.click('#fx-stop');
  await waitSent('music',false);
  await host.keyboard.press('Escape');
  await host.reload();
  await host.click('#listen');
  await host.click('#fx-open');
  await host.getByRole('button',{name:'Odada çal · Deneme'}).waitFor();
  const removeEffect = host.getByRole('button',{name:'Sil · Deneme'});
  await removeEffect.click();
  await removeEffect.click();
  await host.locator('#fx-count',{hasText:'0 / 16'}).waitFor();
  console.log('PASS: server effect isolation, preview, live audio, restore and delete');
  await host.evaluate(() => {
    const capture = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = options => new Promise(resolve => {
      window.finishCamera = () => resolve(capture(options));
    });
  });
  await host.locator('#camera').click();
  await host.locator('#rooms-list button').nth(1).click();
  await host.waitForFunction(() => session.channel === 1 && session.wanted === null);
  await host.evaluate(() => window.finishCamera());
  await host.waitForFunction(() => window.cameraTrack.readyState === 'ended' && !session.cameraStream);
  assert.equal(await host.locator('#camera').getAttribute('aria-pressed'), 'false');
  console.log('PASS: simultaneous cameras, screen sharing, camera shutdown and late permission after room switch');
  await guest.setViewportSize({ width: 390, height: 844 });
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS: volume, live stage, stream quality settings, stereo stream sound, hiding a stream, video or file for yourself, fullscreen and its fallback, chat, synchronized video and queue, remote music samples, and mobile layout.');
} finally {
  await browser?.close();
  server.kill();
}

