import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// Sahte mikrofonlarla: ses iki süzgeçten geçip ulaşır, herkes için susturma sesi keser, isteyen geri açar.
const port = 3400 + Math.floor(Math.random() * 250);
const base = 'http://127.0.0.1:' + port + '/';
const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) }, stdio: 'ignore' });
const shots = process.env.SHOTS;
// Mikrofon yerine fan gürültüsü: süzgeç kapalıyken duyulur, güçlüyken silinir.
const folder = mkdtempSync(join(tmpdir(), 'sedir-'));
const wav = Buffer.alloc(44 + 48_000 * 2 * 4);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48_000, 24); wav.writeUInt32LE(96_000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let at = 44, low = 0; at < wav.length; at += 2) {
  low += (Math.random() - 0.5 - low) * 0.1;
  wav.writeInt16LE(Math.round(low * 9000), at);
}
writeFileSync(join(folder, 'fan.wav'), wav);
const problems = [];
let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(base)).ok) break; } catch {}
    assert.ok(i < 150, 'Sunucu açılır');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL, args: [
    '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + join(folder, 'fan.wav'), '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const enter = async (name, url, viewport) => {
    const page = await (await browser.newContext({ viewport, permissions: ['microphone'] })).newPage();
    page.on('pageerror', error => problems.push(name + ': ' + error.message));
    page.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(name + ': ' + message.text()); });
    // Çalınan bildirim sesleri, notalarından tanınır.
    await page.addInitScript(() => {
      window.heard = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) { window.heard.push(this.frequency.value); return start.apply(this, args); };
    });
    await page.goto(url);
    await page.evaluate(() => { document.querySelector('[name="noise"][value="off"]').click(); });
    await page.locator('#name').fill(name);
    await page.locator('#join').click();
    await page.locator('#room').waitFor();
    return page;
  };
  const loudest = page => page.evaluate(async () => {
    const context = new AudioContext();
    const meter = context.createAnalyser();
    context.createMediaStreamSource(document.querySelector('#audio audio').srcObject).connect(meter);
    await context.resume();
    const data = new Float32Array(meter.fftSize);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      await new Promise(resolve => setTimeout(resolve, 40));
      meter.getFloatTimeDomainData(data);
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
    }
    await context.close();
    return peak;
  });
  const muted = page => page.locator('#audio audio').first().evaluate(audio => audio.muted);
  const ada = await enter('Ada', base, { width: 1440, height: 860 });
  // Üst üste gelen aynı ses bir kez çalınır; iki giriş ayrı duyulsun diye ilkinin bitmesi beklenir.
  await ada.waitForFunction(() => window.heard.length === 3);
  await ada.waitForTimeout(800);
  const ece = await enter('Ece', ada.url(), { width: 390, height: 780 });
  for (const page of [ada, ece]) await page.getByText('Ses bağlantısı açık', { exact: true }).waitFor({ timeout: 15_000 });
  await ada.waitForTimeout(1500);
  const heard = page => page.evaluate(() => window.heard.splice(0).join());
  const notes = { on: '523,784', off: '784,523', join: '392,523,659', leave: '659,523,392' };
  // Ada kendi girişini ve Ece'ninkini, Ece yalnızca kendi girişini duyar.
  assert.equal(await heard(ada), notes.join + ',' + notes.join);
  assert.equal(await heard(ece), notes.join);
  await ece.locator('#mic').click();
  await ece.waitForTimeout(800);
  assert.equal(await heard(ece), notes.off);
  await ece.locator('#mic').click();
  await ece.waitForTimeout(800);
  assert.equal(await heard(ece), notes.on);
  assert.equal(await heard(ada), '', 'Başkasının mikrofonu ses çıkarmaz');
  const loudness = await ada.evaluate(() => Promise.all(Object.keys(cueNotes).map(async name => {
    const context = new OfflineAudioContext(1, 48_000, 48_000);
    drawCue(context, name, 0);
    const data = (await context.startRendering()).getChannelData(0);
    return Math.max(...data.map(Math.abs));
  })));
  await heard(ada);
  for (const level of loudness) assert.ok(level > 0.04 && level < 0.1, 'Bildirim kısık ama duyulur: ' + loudness);
  const before = await loudest(ada);
  assert.ok(before > 0.02 && before < 0.6, 'Ece duyulur: ' + before);

  // Ada, Ece'yi herkes için susturur: Ece'nin sesi hiç gönderilmez.
  await ada.getByRole('button', { name: /^Ece/ }).click();
  if (shots) await ada.screenshot({ path: shots + '/menu.png' });
  await ada.getByRole('button', { name: 'Herkes için sustur' }).click();
  await ece.getByText('Ada seni herkes için susturdu.').waitFor();
  await ada.locator('#people', { hasText: 'herkes için susturuldu' }).waitFor();
  assert.equal(await muted(ada), true);
  await ada.waitForTimeout(600);
  const after = await loudest(ada);
  assert.ok(after < 0.002, 'Susturulan gönderilmez: ' + after);
  if (shots) await ece.screenshot({ path: shots + '/susturuldu.png' });

  // Susturulan kişi kendini açabilir.
  await ece.locator('#unsilence').click();
  await ece.locator('#silenced').waitFor({ state: 'hidden' });
  await ada.waitForFunction(() => !document.querySelector('#audio audio').muted);
  await ada.waitForTimeout(600);
  assert.ok(await loudest(ada) > 0.02, 'Ses geri gelir');
  // Başkası da açabilir.
  await ada.getByRole('button', { name: 'Herkes için sustur' }).click();
  await ece.locator('#silenced').waitFor();
  await ada.getByRole('button', { name: 'Herkes için sesini aç' }).click();
  await ece.locator('#silenced').waitFor({ state: 'hidden' });
  // Yalnızca bende sustur karşıdakini etkilemez.
  await ada.getByRole('button', { name: 'Yalnızca bende sustur' }).click();
  assert.equal(await muted(ada), true);
  assert.equal(await ece.locator('#silenced').isVisible(), false);
  await ada.getByRole('button', { name: 'Bende sesini aç' }).click();
  assert.equal(await muted(ada), false);
  await ada.keyboard.press('Escape');

  // Güçlü süzgeç konuşurken açılır: gürültü silinir, hata çıkmaz, mikrofon açık kalır.
  await ece.getByRole('button', { name: 'Ses ve yayın ayarları' }).click();
  await ece.getByText('Güçlü', { exact: true }).click();
  if (shots) await ece.screenshot({ path: shots + '/ayarlar.png' });
  await ece.keyboard.press('Escape');
  await ada.waitForTimeout(2500);
  const strong = await loudest(ada);
  assert.ok(strong < before / 3, 'Güçlü süzgeç çalışır: ' + before + ' → ' + strong);
  assert.equal(await ece.locator('#mic').evaluate(button => button.classList.contains('kapali')), false);
  // Yumuşatma kapatılınca ham ses çalınır.
  await ada.evaluate(() => { document.querySelector('#soften').click(); });
  await ada.waitForTimeout(300);
  assert.equal(await ada.locator('#audio audio').first().evaluate(audio => !audio.paused && audio.srcObject.getAudioTracks().length === 1), true);
  // Ayrılan kendinde, kalan da onda çıkış sesini duyar; ayar kapalıyken ses çıkmaz.
  await heard(ece);
  await heard(ada);
  await ece.locator('#leave').click();
  await ada.waitForTimeout(800);
  assert.equal(await heard(ece), notes.leave);
  assert.equal(await heard(ada), notes.leave);
  await ada.evaluate(() => { document.querySelector('#cues').click(); });
  await ada.locator('#mic').click();
  await ada.waitForTimeout(300);
  assert.equal(await heard(ada), '');
  assert.deepEqual(problems, []);
  console.log('PASS: processed voice, room mute and unmute, local mute, noise filter, quiet cues.', { before, after, strong, loudness });
} finally {
  await browser?.close();
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
