import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

// Tek davette üç oda: geçiş, sesin odaya ait kalması, adların hatırlanması ve sınırsız kişi.
async function start(port) {
  const server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ROOM_SECRET: 'test' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = await once(server.stdout, 'data');
  return { server, port: Number(String(line).match(/localhost:(\d+)/)[1]) };
}
let { server, port } = await start(0);
const base = `http://127.0.0.1:${port}/`;
const post = async (action, body) => {
  const response = await fetch(base + 'api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, ...(await response.json()) };
};
const look = token => post('poll', { token, revision: -1 });
const problems = [];
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  // Sunucu: sınır yok, odalar ayrı, geçişte eski kayıt kalmaz, geçersiz adlar reddedilir.
  const first = await post('join', { name: 'Kişi 0', room: null, muted: true });
  const crowd = [first];
  for (let i = 1; i < 12; i++) crowd.push(await post('join', { name: 'Kişi ' + i, room: first.room, muted: true }));
  assert.ok(crowd.every(person => person.status === 200), 'Twelve people fit');
  assert.equal((await look(first.token)).people.length, 12);
  await post('chat', { token: first.token, text: 'yalnız birinci oda' });
  const before = (await look(crowd[1].token)).people.find(person => person.name === 'Kişi 1').who;
  const moved = await post('join', { name: 'Kişi 1', room: first.room, channel: 2, previous: crowd[1].token, muted: true });
  assert.equal(moved.channel, 2);
  const there = await look(moved.token);
  assert.deepEqual([there.people.length, there.messages.length, there.people[0].who], [1, 0, before]);
  assert.deepEqual(there.rooms.map(room => room.people.length), [11, 0, 1]);
  assert.equal((await look(crowd[1].token)).status, 401, 'The old session ends');
  await post('signal', { token: moved.token, to: first.id, data: { restart: true } });
  assert.equal((await look(first.token)).signals.length, 0, 'No signalling between rooms');
  for (const names of [['', null, null], ['x'.repeat(25), null, null], ['a'], null, [1, null, null]]) {
    assert.equal((await post('rename', { token: first.token, names })).status, 400);
  }
  for (const person of [first, moved, ...crowd.slice(2)]) await post('leave', { token: person.token });
  assert.equal((await post('join', { name: 'x', room: null, names: ['<b>', 'B', 'C'], namedAt: Date.now() + 1e9 })).status, 200);

  const enter = async (name, url, viewport = { width: 1280, height: 800 }) => {
    const page = await (await browser.newContext({ viewport, permissions: ['microphone'] })).newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', error => problems.push(name + ': ' + error.message));
    await page.goto(url);
    await page.locator('#name').fill(name);
    await page.locator('#join').click();
    await page.locator('#room').waitFor();
    return page;
  };
  const row = (page, index) => page.locator('#rooms-list button').nth(index);
  const people = (page, count) => page.waitForFunction(count => document.querySelectorAll('#people li').length === count, count);
  const heard = (page, count) => page.waitForFunction(count => session.peers.size === count &&
    [...session.peers.values()].every(peer => peer.pc.connectionState === 'connected' && peer.audio.srcObject), count, { timeout: 20_000 });

  const ada = await enter('Ada', base);
  const invite = ada.url();
  const ece = await enter('Ece', invite);
  const can = await enter('Can', invite, { width: 390, height: 780 });
  await Promise.all([ada, ece, can].map(page => heard(page, 2)));

  // Adları bir kişi değiştirir, herkes görür.
  await ada.locator('#rooms-edit').click();
  for (const [index, name] of ['Sohbet', 'Oyun <b>', 'Müzik'].entries()) await ada.locator('#rooms-form input').nth(index).fill(name);
  await ada.locator('#rooms-save').click();
  await ada.locator('#rooms-dialog').waitFor({ state: 'hidden' });
  for (const page of [ece, can]) await page.locator('#rooms-list strong', { hasText: 'Oyun <b>' }).waitFor();

  // Ece'nin sesi kısılır; oda değişse de ayar onda kalır.
  await ada.evaluate(() => session.volumes.set(whoIs(session, [...session.peers.keys()].find(id => session.people.find(person => person.id === id).name === 'Ece')), 0.3));
  await ada.locator('#chat-text').fill('birinci odadan');
  await ada.keyboard.press('Enter');
  await ece.locator('#messages', { hasText: 'birinci odadan' }).waitFor();

  await row(ece, 1).click();
  await people(ece, 1);
  await Promise.all([people(ada, 2), people(can, 2), heard(ada, 1), heard(can, 1)]);
  assert.equal(await ece.evaluate(() => session.peers.size + document.querySelectorAll('#audio audio').length), 0, 'No voice reaches another room');
  assert.doesNotMatch(await ece.locator('#messages').innerText(), /birinci odadan/);
  await row(ada, 1).locator('small', { hasText: 'Ece' }).waitFor();

  await row(ada, 1).click();
  await Promise.all([heard(ada, 1), heard(ece, 1), people(can, 1)]);
  assert.equal(await ada.evaluate(() => [...session.peers.values()][0].audio.volume), 0.3, 'Personal volume follows the person');
  if (process.env.SHOTS) {
    await ada.screenshot({ path: process.env.SHOTS + '/odalar.png' });
    await can.screenshot({ path: process.env.SHOTS + '/odalar-telefon.png' });
    await ada.locator('#rooms-edit').click();
    await ada.screenshot({ path: process.env.SHOTS + '/oda-adlari.png' });
    await ada.locator('#rooms-close').click();
  }

  // Hızlı gidip gelme bağlantıyı bozmaz.
  for (const index of [0, 1, 2, 1]) {
    await row(ada, index).click();
    await ada.waitForFunction(index => session.wanted === null && session.channel === index, index);
  }
  await Promise.all([heard(ada, 1), heard(ece, 1)]);

  // Boş bellekle dönen sunucuda herkes kendi odasına, aynı adlarla döner.
  const closed = once(server, 'exit');
  server.kill();
  await closed;
  ({ server } = await start(port));
  await Promise.all([heard(ada, 1), heard(ece, 1)]);
  await ada.waitForFunction(() => session.channel === 1 && session.rooms[0].people.length === 1, null, { timeout: 20_000 });
  for (const page of [ada, ece, can]) assert.deepEqual(await page.locator('#rooms-list strong').allInnerTexts(), ['Sohbet', 'Oyun <b>', 'Müzik']);

  // Yeni oda açan, son adlarını yeniden yazmaz.
  await ada.goto(base);
  await ada.locator('#join').click();
  await ada.locator('#rooms-list strong', { hasText: 'Müzik' }).waitFor();
  assert.notEqual(ada.url(), invite);
  assert.deepEqual(problems, []);
  console.log('PASS: three rooms, switching, separate voice and chat, names kept after a restart, and no person limit.');
} finally {
  await browser.close();
  server.kill();
}
