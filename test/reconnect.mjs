import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

async function start(port) {
  const server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ROOM_SECRET: 'test' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = await once(server.stdout, 'data');
  return { server, port: Number(String(line).match(/localhost:(\d+)/)[1]) };
}

let { server, port } = await start(0);
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
try {
  const enter = async (name, url) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(url);
    await page.locator('#name').fill(name);
    await page.locator('#listen').click();
    await page.locator('#room').waitFor();
    return page;
  };
  const count = (page, text) => page.locator('#count', { hasText: text }).waitFor({ timeout: 30_000 });
  const host = await enter('Ada', `http://127.0.0.1:${port}/`);
  const invite = host.url();
  const friend = await enter('Ece', invite);
  const third = await enter('Can', invite);
  await count(friend, '3/6');

  await host.close({ runBeforeUnload: false });
  await count(friend, '2/6');

  // Sunucu çöküp boş belleğiyle dönerse herkes aynı odada, birer kez görünür.
  const closed = once(server, 'exit');
  server.kill();
  await closed;
  await friend.waitForTimeout(4000);
  assert.equal(await friend.locator('#room').isVisible(), true, 'An outage does not eject anyone');
  ({ server } = await start(port));
  await Promise.all([count(friend, '2/6'), count(third, '2/6')]);
  await friend.waitForFunction(() => !document.querySelector('#status').textContent.includes('yeniden kuruluyor'), null, { timeout: 30_000 });
  await friend.waitForTimeout(2000);
  await count(friend, '2/6');
  assert.equal(friend.url(), invite);
  assert.match(await friend.locator('#people').innerText(), /Ece[^]*Can|Can[^]*Ece/);
  console.log('PASS: friends stay when the host leaves and return by themselves after a server restart.');
} finally {
  await browser.close();
  server.kill();
}
