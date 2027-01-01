import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const [line] = await once(server.stdout, 'data');
const base = 'http://127.0.0.1:' + String(line).match(/localhost:(\d+)/)[1];
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
const shots = process.env.SHOTS;
const problems = [];
try {
  const enter = async (name, url, viewport) => {
    const page = await (await browser.newContext({ viewport })).newPage();
    page.on('pageerror', error => problems.push(name + ': ' + error.message));
    page.on('console', message => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) problems.push(name + ': ' + message.text()); });
    await page.goto(url);
    await page.locator('#name').fill(name);
    await page.locator('#listen').click();
    await page.locator('#room').waitFor();
    return page;
  };
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: shots + '/' + name + '.png' }); };
  const fits = async page => assert.ok(await page.evaluate(() => {
    const panel = document.querySelector('#okey-panel');
    return panel.scrollWidth <= panel.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth;
  }), 'Oyun ekrana sığar');

  const ada = await enter('Ada', base, { width: 1320, height: 820 });
  const ece = await enter('Ece', ada.url(), { width: 390, height: 780 });
  const can = await enter('Can', ada.url(), { width: 1000, height: 640 });
  await ada.locator('#okey-open').click();
  await ada.locator('#okey-lobby').waitFor();
  await ada.getByText('Katlamasız', { exact: true }).click();
  await ada.locator('#okey-settings').getByText('1', { exact: true }).click();
  await ece.locator('#okey-lobby').waitFor();
  await ece.locator('#pane-okey').click();
  await ece.locator('#okey-places button').nth(1).click();
  await ada.locator('#okey-places', { hasText: 'Ece' }).waitFor();
  await ece.waitForFunction(() => document.querySelector('[name="folding"][value="false"]').checked && document.querySelector('[name="hands"][value="1"]').checked);
  await shot(ada, 'lobi');
  await ada.locator('#okey-start').click();
  await ada.locator('#okey-rack [data-tile]').first().waitFor();
  await can.locator('#okey-game').waitFor();
  assert.equal(await can.locator('#okey-mine').isVisible(), false, 'İzleyen taş görmez');
  assert.match(await ada.locator('#okey-info').textContent(), /1\/1\. el · Açış 101/);
  for (const page of [ada, ece, can]) await fits(page);

  // Taş sürüklenerek ıstakada yer değiştirir.
  const from = ada.locator('#okey-rack [data-tile]').first();
  const moved = await from.getAttribute('data-tile');
  const empty = ada.locator('#okey-rack .yuva:not(:has(button))').last();
  const slot = await empty.getAttribute('data-slot');
  const [a, b] = [await from.boundingBox(), await empty.boundingBox()];
  await ada.mouse.move(a.x + 10, a.y + 10);
  await ada.mouse.down();
  await ada.mouse.move(b.x + 10, b.y + 10, { steps: 5 });
  await ada.mouse.up();
  assert.equal(await ada.locator('[data-slot="' + slot + '"] [data-tile]').getAttribute('data-tile'), moved);
  await ada.locator('#okey-sort-sets').click();

  const started = Date.now();
  let shown = false;
  const over = page => page.locator('#okey-scores').isVisible();
  while (!await over(ada)) {
    assert.ok(Date.now() - started < 80_000, 'El biter');
    for (const page of [ada, ece]) {
      if (await over(page) || !await page.locator('#okey-mine.sirada').count()) continue;
      if (await page.locator('#okey-stock').isEnabled()) {
        await page.locator('#okey-stock').click();
        await page.waitForFunction(() => document.querySelector('#okey-stock').disabled);
      }
      if (await over(page)) continue;
      await page.locator('#okey-sort-sets').click();
      if (await page.locator('#okey-lay').isEnabled()) {
        const before = await page.locator('#okey-melds [data-meld]').count();
        await page.locator('#okey-lay').click();
        await page.waitForFunction(count => document.querySelectorAll('#okey-melds [data-meld]').length > count, before);
      }
      if (!shown && await ada.locator('#okey-melds [data-meld]').count() > 3) {
        shown = true;
        for (const colors of await ada.locator('#okey-melds [data-meld]').evaluateAll(nodes => nodes.map(node =>
          [...node.children].map(tile => [tile.className.match(/tas-(kara|mavi|sari|kirmizi)/)[1], tile.querySelector('b').textContent])))) {
          const group = colors.every(([, number]) => number === colors[0][1]);
          assert.equal(new Set(colors.map(([color]) => color)).size, group ? colors.length : 1, 'Renkler: ' + colors);
        }
        for (const [each, name] of [[ada, 'masa'], [ece, 'telefon'], [can, 'izleyen']]) { await fits(each); await shot(each, name); }
      }
      // İşlek taş ilk bırakışta yalnızca uyarır, ikincide atılır.
      const held = await page.locator('#okey-rack [data-tile]').count();
      const loose = page.locator('#okey-rack [data-tile]:not(.perde-var)');
      const id = await (await loose.count() ? loose : page.locator('#okey-rack [data-tile]')).last().getAttribute('data-tile');
      for (let attempt = 0; attempt < 2 && await page.locator('#okey-mine.sirada').count() && !await over(page); attempt += 1) {
        await page.locator('[data-tile="' + id + '"]').click();
        await page.locator('#okey-drop').click();
        await page.waitForTimeout(150);
      }
      await page.waitForFunction(count => document.querySelectorAll('#okey-rack [data-tile]').length < count || !document.querySelector('#okey-scores').hidden, held);
    }
    await ada.waitForTimeout(100);
  }
  assert.match(await ada.locator('#okey-score-title').textContent(), /Kazanan/);
  assert.equal(await ada.locator('#okey-table tr').count(), 3);
  const own = await ada.locator('#okey-table .toplam td').first().textContent();
  assert.ok((await ada.locator('#okey-me').textContent()).endsWith('· ' + own + ' puan'), 'Ceza iki kez sayılmaz');
  await shot(ada, 'puan');
  await shot(ece, 'puan-telefon');

  // Oyun ortasında ayrılanın yerine bot geçer, izleyen o yere oturabilir.
  await ada.locator('#okey-next').click();
  await ada.locator('#okey-scores').waitFor({ state: 'hidden' });
  await ece.close({ runBeforeUnload: false });
  await can.getByRole('button', { name: 'Yerine geç' }).first().click();
  await can.locator('#okey-rack [data-tile]').first().waitFor();
  await fits(can);
  await shot(can, 'yerine');
  await ada.locator('#okey-open').click();
  assert.equal(await ada.locator('#okey-panel').isVisible(), false);
  assert.equal(await ada.locator('#screen-empty').isVisible(), true);
  assert.deepEqual(problems, []);
  console.log('PASS: 101 lobby, seats, dragging, full hand, scores, spectators and phone layout.');
} finally {
  await browser.close();
  server.kill();
}
