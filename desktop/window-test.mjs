import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

// Testler kendi profilini kullanır, kullanıcının ayarlarına dokunmaz.
const profile = mkdtempSync(join(tmpdir(), 'sedir-test-'));
const shots = process.env.SHOTS;

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ROOM_SECRET: 'test' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let app;
let board;
try {
  const [line] = await once(server.stdout, 'data');
  const base = String(line).match(/http:\/\/localhost:\d+/)[0].replace('localhost','127.0.0.1');
  const { room } = await (await fetch(base + '/api/join', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({room:null,name:'Ada',muted:true}),
  })).json();
  app = await electron.launch({executablePath:process.env.ELECTRON,args:['--no-sandbox','--user-data-dir='+profile,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',process.env.SEDIR_APP ?? 'desktop']});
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
  const shot = async name => { if (shots) await page.screenshot({ path: shots + '/' + name + '.png' }); };
  await page.fill('#user-name','  Mert ');
  await shot('w-acilis');
  await page.fill('#link', link);
  await page.click('#join button[type=submit]');
  await page.waitForSelector('#lobby');
  // Ana ekranda yazılan ad odada hazır gelir, istenirse değişir.
  assert.equal(await page.innerText('#known-name strong'),'Mert');
  assert.equal(await page.isVisible('#name'),false);
  await shot('w-giris');
  await page.click('#change-name');
  await page.fill('#name','Mert Can');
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
  // Yayın açma penceresi: kaynaklar listelenir, kalite seçilir ve yayın başlar.
  // Windows'ta gerçek ekranlarla çalışır. Linux sanal ekranında sistemin listesi arada bir yanıt vermez;
  // orada pencere örnek kaynaklarla sınanır, sistemin yanıtı yalnızca kayda yazılır.
  const fake = process.platform !== 'win32' || process.env.FAKE_SOURCES === '1';
  if (fake) {
    console.log('Sistemin kaynak listesi:',await app.evaluate(async ({desktopCapturer,nativeImage}) => {
      const out = [];
      for (const types of [['screen'],['screen','window'],['screen','window']]) {
        const from = Date.now();
        const result = await Promise.race([
          desktopCapturer.getSources({types,thumbnailSize:{width:400,height:225},fetchWindowIcons:true}).then(list=>list.map(s=>s.id),error=>'hata: '+error.message),
          new Promise(done=>setTimeout(done,3000,'yanıt yok')),
        ]);
        out.push([types.join('+'),Date.now()-from,result]);
      }
      const thumbnail = nativeImage.createFromBitmap(Buffer.alloc(400*225*4,140),{width:400,height:225});
      desktopCapturer.getSources = async () => [
        {id:'screen:0:0',name:'Screen 1',thumbnail,appIcon:null},{id:'window:1:0',name:'Oyun',thumbnail,appIcon:null},
      ];
      return JSON.stringify(out);
    }));
    await page.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = async options => {
        window.asked = options.video.frameRate.max;
        const canvas = document.createElement('canvas');
        canvas.getContext('2d').fillRect(0,0,9,9);
        return canvas.captureStream(5);
      };
    });
  }
  await page.click('#screen');
  await page.locator('#share-sources label').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.kaynak-resim').width > 300);
  assert.equal(await page.locator('#share-sources input').first().isChecked(),true);
  await page.locator('#share-form').getByText('60',{exact:true}).click();
  await shot('w-yayin');
  await page.click('#share-windows');
  await shot('w-pencereler');
  const own = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].getMediaSourceId());
  assert.ok(!(await page.evaluate(()=>[...document.querySelectorAll('#share-sources input')].map(i=>i.value))).includes(own),'Kendi penceresi listelenmez');
  await page.keyboard.press('Escape');
  await page.locator('#share-dialog').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>session.screenStream ?? null),null);
  // Art arda hızlı açıp kapatmak listeyi takmaz.
  for (let i = 0; i < 3; i++) await page.evaluate(() => { document.querySelector('#screen').click(); document.querySelector('#share-dialog').close(); });
  await page.click('#screen');
  await page.locator('#share-sources label').first().waitFor();
  await page.locator('#share-form').getByText('60',{exact:true}).click();
  await page.click('#share-start');
  await page.waitForFunction(() => session.screenStream?.getVideoTracks()[0]?.readyState === 'live');
  assert.equal(await page.evaluate(()=>streamChoice().fps),60);
  if (fake) assert.equal(await page.evaluate(()=>window.asked),60);
  await page.click('#screen');
  await page.waitForFunction(() => !session.screenStream);
  console.log('PASS: share window, thumbnails, quality and ' + (fake ? 'start with sample sources' : 'real capture'));

  // Sağ tık menüsü. Menü açılmadan yakalanır, pano sonunda geri konur.
  board = await app.evaluate(({Menu,clipboard}) => {
    Menu.prototype.popup = function () { globalThis.lastMenu = this; };
    return clipboard.readText();
  });
  const menu = async (target, label) => {
    await app.evaluate(() => { globalThis.lastMenu = null; });
    // Electron menü kapanana dek tıklamayı onaylamayabilir; sonucu menüden izle.
    void page.locator(target).first().click({button:'right',timeout:3000}).catch(()=>{});
    for (let i = 0; i < 40; i++) {
      const labels = await app.evaluate((_, pick) => {
        const items = globalThis.lastMenu?.items;
        if (!items) return null;
        items.find(item => item.label === pick && item.enabled)?.click();
        return items.map(item => item.label);
      },label);
      if (labels) { assert.ok(labels.includes(label),label + ' menüde: ' + labels); await page.waitForTimeout(250); return labels; }
      await page.waitForTimeout(50);
    }
    assert.fail('Menü açılmadı: ' + target + ' ' + await page.evaluate(()=>String(getSelection()) + '|' + document.activeElement.id));
  };
  await page.fill('#chat-text','Selam https://example.com/a dostum');
  await page.keyboard.press('Enter');
  await page.locator('.mesaj-metin').waitFor();
  await menu('.mesaj-metin','Kopyala');
  assert.equal((await app.evaluate(({clipboard})=>clipboard.readText())).trim(),'Selam https://example.com/a dostum');
  await menu('#chat-text','Yapıştır');
  assert.equal((await page.inputValue('#chat-text')).trim(),'Selam https://example.com/a dostum');
  await page.fill('#chat-text','');
  await menu('.mesaj-metin a','Bağlantıyı kopyala');
  await menu('.mesaj-metin','Mesaj kutusuna yapıştır');
  assert.equal(await page.inputValue('#chat-text'),'https://example.com/a');
  await menu('#chat-text','Tümünü seç');
  await menu('#chat-text','Kes');
  assert.equal(await page.inputValue('#chat-text'),'');
  console.log('PASS: right-click copy, cut, paste and link');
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
  // Yeni yerel adreste bile ad ve yayın ayarı hatırlanır.
  assert.equal(await page.inputValue('#user-name'),'Mert Can');
  await menu('#link','Yapıştır');
  await page.fill('#link', link);
  await page.click('#join button[type=submit]');
  await page.waitForSelector('#lobby');
  assert.equal(await page.innerText('#known-name strong'),'Mert Can');
  await page.click('#listen');
  await page.waitForSelector('#room');
  assert.equal(await page.evaluate(()=>streamChoice().fps),60);
  assert.equal(await page.evaluate(()=>session.name),'Mert Can');
  console.log('PASS: name and settings survive a new room address');
  console.log('PASS: one Electron window, bundled room UI, invite, devices, theme and return.');
} finally {
  server.kill();
  if (board !== undefined) await app.evaluate(({clipboard},text)=>clipboard.writeText(text),board).catch(()=>{});
  await app?.close();
  rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
