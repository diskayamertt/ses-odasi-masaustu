import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { _electron as electron } from 'playwright';

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ROOM_SECRET: 'test' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let app;
try {
  const [line] = await once(server.stdout, 'data');
  const base = String(line).match(/http:\/\/localhost:\d+/)[0].replace('localhost','127.0.0.1');
  const { room } = await (await fetch(base + '/api/join', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({room:null,name:'Ada',muted:true}),
  })).json();
  app = await electron.launch({args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','desktop']});
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  const link = 'https://sedir-test.trycloudflare.com/?oda=' + room;
  await app.evaluate((_, base) => {
    const original = globalThis.fetch;
    globalThis.fetch = (target, opts) => {
      const url = new URL(target);
      if (url.hostname !== 'sedir-test.trycloudflare.com' || !url.pathname.startsWith('/api/')) throw Error('Beklenmeyen istek');
      return original(base + url.pathname, opts);
    };
  }, base);
  await page.waitForSelector('.window-strip');
  assert.equal(await app.evaluate(({Menu})=>Menu.getApplicationMenu()===null),true);
  await page.selectOption('.theme select','light');
  await page.fill('#link', link);
  await page.click('#join button[type=submit]');
  await page.waitForSelector('#lobby');
  await page.fill('#name','Mert');
  await page.click('#listen');
  await page.waitForSelector('#room');
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  assert.equal(await page.evaluate(()=>typeof window.rooms),'undefined');
  assert.equal(await page.evaluate(()=>roomUrl(session.room,true)),link);
  assert.equal(await page.getAttribute('html','data-theme'),'light');
  await page.selectOption('#room .theme select','dark');
  const notify = value => app.evaluate(({BrowserWindow}, payload) => {
    BrowserWindow.getAllWindows()[0].webContents.send('update:status',payload);
  },value);
  const badge = page.locator('#room-update');
  assert.equal(await badge.isVisible(),false);
  await notify({message:'Yeni sürüm indiriliyor, %65',percent:65,action:''});
  await badge.click();
  assert.equal(await badge.innerText(),'%65');
  assert.equal(await page.locator('#update-progress').evaluate(p=>p.value),65);
  assert.equal(await page.isVisible('#update-now'),false);
  await notify({message:'Sedir hazır.',action:'Güncelle ve yeniden başlat',hosting:true});
  await page.locator('#update-detail',{hasText:'herkes için kapanacak'}).waitFor();
  await page.click('#update-later');
  await page.locator('#update-panel').waitFor({state:'hidden'});
  await badge.click();
  assert.equal(await page.innerText('#update-now'),'Güncelle ve yeniden başlat');
  // Geliştirme çalıştırmasında kurulum yok. Yetkili IPC çağrısı yine de tamamlanmalı.
  await page.click('#update-now');
  await page.locator('#update-panel').waitFor({state:'hidden'});
  await notify({message:'',action:''});
  await badge.waitFor({state:'hidden'});
  console.log('PASS: update percentage, ready state, host warning, defer and room IPC');
  for (const field of ['#quick-input','#quick-output']) {
    await page.waitForSelector(field);
    await page.waitForSelector(field + ' option',{state:'attached'});
  }
  await page.click('#fx-open');
  await page.locator('#fx-location',{hasText:'Sunucuda'}).waitFor();
  await page.keyboard.press('Escape');
  await page.click('#leave');
  await page.waitForSelector('#link');
  assert.equal(await page.getAttribute('html','data-theme'),'dark');
  assert.equal(app.windows().length,1);
  console.log('PASS: one Electron window, bundled room UI, invite, devices, theme and return.');
} finally {
  server.kill();
  await app?.close();
}
