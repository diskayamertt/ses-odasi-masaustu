'use strict';

const {
  app, BrowserWindow, Menu, clipboard, desktopCapturer, dialog, ipcMain, net, session, shell, systemPreferences, utilityProcess, webContents,
} = require('electron');
const { roomClient } = require('./client.cjs');
const macUpdate = require('./mac-update.cjs');
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { randomBytes, createHmac } = require('node:crypto');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { readFileSync, writeFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

const tunnelDomain = /^[a-z0-9-]+\.trycloudflare\.com$/i;
// Buradaki odaların adresi değişmez; uygulama onları hatırlar.
const fixedDomain = /^[a-z0-9-]+\.onrender\.com$/i;
const launcherFile = join(__dirname, 'launcher.html');
const windows = new Map();
let activeRoom;
let opening = false;
let theme = null;
let previousBounds;
let lastStatus = { message: 'Sunucu kapalı.', busy: false };
const releases = 'https://github.com/diskayamertt/ses-odasi-masaustu/releases/latest';
const updateInterval = 5 * 60 * 1000;
const update = { message: '', action: '', run: null };
const addressTimeout = 30 * 60;
const simplePermissions = ['clipboard-sanitized-write', 'display-capture', 'fullscreen'];
let launcher;
let host;
let stopping = false;

function invite(value) {
  try {
    const url = new URL(value.trim());
    const id = url.searchParams.get('oda');
    const fixed = fixedDomain.test(url.host);
    if (url.protocol !== 'https:' || (!fixed && !tunnelDomain.test(url.host)) || url.username ||
        url.password || url.pathname !== '/') return null;
    // Sabit sunucunun ana adresi yeni oda açar.
    if (fixed && id === null) return new URL(url.origin);
    if (!/^[A-Za-z0-9_-]{16}$/.test(id ?? '')) return null;
    return new URL('/?oda=' + id, url.origin);
  } catch {
    return null;
  }
}

function allowed(contents, value, details) {
  return Boolean(contents && details.isMainFrame && windows.has(contents.id) && windows.get(contents.id) === originOf(value));
}

function originOf(value) {
  try { return new URL(value).origin; } catch { return ''; }
}

function configurePermissions() {
  const store = session.defaultSession;
  store.setPermissionCheckHandler((contents, kind, source, details) =>
    allowed(contents, source, details) &&
    (simplePermissions.includes(kind) || (kind === 'media' && ['audio', 'video', 'unknown'].includes(details.mediaType))));
  store.setPermissionRequestHandler((contents, kind, callback, details) => {
    if (!allowed(contents, details.requestingUrl ?? contents?.getURL(), details)) return callback(false);
    if (simplePermissions.includes(kind)) return callback(true);
    if (kind !== 'media' || details.mediaTypes?.length !== 1 || !['audio', 'video'].includes(details.mediaTypes[0])) {
      return callback(false);
    }
    if (process.platform !== 'darwin') return callback(true);
    systemPreferences.askForMediaAccess(details.mediaTypes[0] === 'video' ? 'camera' : 'microphone').then(callback, () => callback(false));
  });
  store.setDisplayMediaRequestHandler(async (request, callback) => {
    const contents = request.frame && webContents.fromFrame(request.frame);
    if (!contents || request.frame !== contents.mainFrame ||
        !allowed(contents, request.securityOrigin, { isMainFrame: true }) ||
        !request.userGesture || !request.videoRequested) {
      callback({});
      return;
    }
    // Sedir'in kendi sesi hariç bilgisayar sesi: arkadaşların kendilerini yankı olarak duymaz.
    const audio = request.audioRequested && process.platform === 'win32' ? 'loopbackWithoutChrome' : undefined;
    const picked = pickedSource;
    pickedSource = null;
    if (picked && Date.now() - picked.at < 10_000) {
      callback({ video: { id: picked.id, name: picked.name }, ...(audio && { audio }) });
      return;
    }
    try {
      const sources = (await desktopCapturer.getSources({
        types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 },
      })).slice(0, 12);
      const owner = BrowserWindow.fromWebContents(contents);
      if (!owner || owner.isDestroyed() || !sources.length) {
        callback({});
        return;
      }
      const { response } = await dialog.showMessageBox(owner, {
        type: 'question',
        title: 'Ekran paylaşımı',
        message: 'Paylaşacağın ekranı veya pencereyi seç.',
        buttons: [...sources.map(source => source.name), 'Vazgeç'],
        defaultId: sources.length,
        cancelId: sources.length,
        noLink: true,
      });
      callback(sources[response] ? { video: sources[response], ...(audio && { audio }) } : {});
    } catch {
      callback({});
    }
  }, { useSystemPicker: true });
}

// Odadaki yayın penceresinin listesi. Mac'te sistemin kendi seçicisi kullanılır.
let pickedSource = null;
let listedSources = new Map();
function captureSources(types) {
  let timer;
  return Promise.race([
    desktopCapturer.getSources({ types, thumbnailSize: { width: 400, height: 225 }, fetchWindowIcons: true }),
    new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Liste gecikti.')), 6000); }),
  ]).finally(() => clearTimeout(timer));
}

async function listSources() {
  const own = launcher.getMediaSourceId();
  // Yanıt vermeyen bir pencere bütün listeyi bekletebilir; o zaman en azından ekranlar gösterilir.
  const found = (await captureSources(['screen', 'window']).catch(() => captureSources(['screen']))).filter(source => source.id !== own && source.name);
  let screens = 0;
  const only = found.filter(source => source.id.startsWith('screen:')).length === 1;
  const list = found.map(source => {
    const screen = source.id.startsWith('screen:');
    return {
      id: source.id, kind: screen ? 'screen' : 'window',
      name: screen ? (only ? 'Ekranın tamamı' : 'Ekran ' + ++screens) : source.name,
      image: source.thumbnail.isEmpty() ? null : source.thumbnail.toJPEG(80),
      icon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toPNG() : null,
    };
  });
  listedSources = new Map(list.map(source => [source.id, source.name]));
  return list;
}

// Her açılışta adresi değişen oda sayfasının tercihleri burada saklanır.
const prefKeys = ['sedir-name', 'sedir-odalar', 'sedir-ses', 'sedir-yayin', 'sedir-yan', 'sedir-video-volume'];
const prefsFile = () => join(app.getPath('userData'), 'tercihler.json');
let prefs = {};
function loadPrefs() {
  try {
    const saved = JSON.parse(readFileSync(prefsFile(), 'utf8'));
    prefs = Object.fromEntries(prefKeys.filter(key => typeof saved[key] === 'string').map(key => [key, saved[key]]));
  } catch {}
}
function savePref(key, value) {
  if (!prefKeys.includes(key) || typeof value !== 'string' || value.length > 1000 || prefs[key] === value) return;
  prefs[key] = value;
  try { writeFileSync(prefsFile(), JSON.stringify(prefs)); } catch {}
}

// Electron sağ tık menüsünü kendisi açmaz.
function showContextMenu(contents, params) {
  const { editFlags, isEditable, linkURL, selectionText } = params;
  const paste = async () => {
    if (!isEditable) await contents.executeJavaScript("document.querySelector('#chat-text')?.focus()");
    contents.paste();
  };
  const items = [
    isEditable && { label: 'Kes', enabled: editFlags.canCut, click: () => contents.cut() },
    (isEditable || selectionText) && { label: 'Kopyala', enabled: Boolean(selectionText), click: () => contents.copy() },
    (isEditable || activeRoom) && { label: isEditable ? 'Yapıştır' : 'Mesaj kutusuna yapıştır', click: () => void paste() },
    isEditable && { label: 'Tümünü seç', enabled: editFlags.canSelectAll, click: () => contents.selectAll() },
    /^https?:/.test(linkURL) && { label: 'Bağlantıyı kopyala', click: () => clipboard.writeText(linkURL) },
  ].filter(Boolean);
  if (!items.length) return;
  Menu.buildFromTemplate(items).popup({ window: launcher });
}

function makeWindow(options = {}, preload, preferences = {}) {
  const win = new BrowserWindow({
    backgroundColor: '#191b2a', title: 'Sedir', titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {trafficLightPosition:{x:14,y:12}} :
      {titleBarOverlay:{height:38,color:'#10111c',symbolColor:'#f4f4fc'}}),
    ...options,
    webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true, ...preferences },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return win;
}

function releaseRoom() {
  const room = activeRoom;
  if (!room) return;
  activeRoom = null;
  windows.delete(room.id);
  if (room.owner) room.owner.room = null;
  room.client?.close();
}

async function goHome() {
  if (!launcher || launcher.isDestroyed() || !activeRoom) return;
  const win = launcher;
  const owner = activeRoom.owner;
  releaseRoom();
  if (owner && host === owner) status('Sunucu açık. Arkadaşların odada kalabilir.', false);
  if (win.isFullScreen()) win.setFullScreen(false);
  await win.loadFile(launcherFile);
  if (previousBounds && !win.isMaximized() && !win.isFullScreen()) win.setBounds(previousBounds);
  previousBounds = null;
}

async function openVoice(url, owner = null) {
  if (opening || activeRoom || !launcher) throw new Error('Önce açık odadan ayrıl.');
  opening = true;
  const win = launcher;
  let client;
  try {
    if (!owner) client = await roomClient(join(resources('hosted'), 'public'), url);
    if (win.isDestroyed() || (owner && host !== owner)) throw new Error('Oda kapandı.');
    const local = client?.url ?? url;
    const id = win.webContents.id;
    activeRoom = { id, owner, client, origin: local.origin, upstream: url.origin };
    windows.set(id, local.origin);
    if (owner) owner.room = win;
    if (!win.isMaximized() && !win.isFullScreen()) {
      previousBounds = win.getBounds();
      const { width, height } = require('electron').screen.getDisplayMatching(previousBounds).workAreaSize;
      win.setSize(Math.min(width, 1320), Math.min(height, 820));
      win.center();
    }
    await win.loadURL(local.href);
  } catch (error) {
    if (!win.isDestroyed() && activeRoom && activeRoom.id === win.webContents.id) await goHome();
    else client?.close();
    throw error;
  } finally { opening = false; }
}

const roomsFile = () => join(app.getPath('userData'), 'odalar.json');

async function savedRooms() {
  try {
    const list = JSON.parse(await readFile(roomsFile(), 'utf8'));
    return list.map(value => invite(value)).filter(url => url?.search && fixedDomain.test(url.host)).map(url => url.href);
  } catch { return []; }
}

async function saveRooms(list) {
  await writeFile(roomsFile(), JSON.stringify(list.slice(0, 10)));
  if (!activeRoom && launcher && !launcher.webContents.isDestroyed()) launcher.webContents.send('rooms:list', list.slice(0, 10));
}

async function rememberRoom(href) {
  try { await saveRooms([href, ...(await savedRooms()).filter(item => item !== href)]); } catch {}
}

// Ücretsiz sunucu boş kalınca uyur ve ilk istekle yaklaşık bir dakikada uyanır.
async function wakeServer(url) {
  const deadline = Date.now() + 150_000;
  while (true) {
    try {
      const response = await net.fetch(new URL('/health', url).href, { signal: AbortSignal.timeout(70_000) });
      if (response.ok && (await response.json()).ok === true) return;
    } catch {}
    if (Date.now() > deadline) throw new Error('Sunucu uyanmadı.');
    await delay(2000);
  }
}

// Sohbet bağlantılarını başkaları yazar; YouTube dışındakiler sorulmadan açılmaz.
async function openLink(win, target) {
  try {
    const url = new URL(target);
    if (!['https:', 'http:'].includes(url.protocol)) return;
    if (!/^https:\/\/(?:www\.youtube\.com|youtu\.be)$/.test(url.origin)) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: 'Bağlantıyı aç', message: url.host + ' tarayıcında açılsın mı?',
        detail: url.href.slice(0, 300), buttons: ['Aç', 'Vazgeç'], defaultId: 1, cancelId: 1, noLink: true,
      });
      if (response !== 0) return;
    }
    await shell.openExternal(url.href);
  } catch {}
}

function status(message, busy) {
  lastStatus = { message, busy };
  if (!activeRoom && launcher && !launcher.webContents.isDestroyed()) launcher.webContents.send('host:status', { message, busy, active: Boolean(host), reopen: Boolean(host?.url && !host.room) });
}

function waitForEvent(emitter, event, read, timeout, failures) {
  return new Promise((resolve, reject) => {
    function finish(error, value) {
      clearTimeout(timer);
      emitter.removeListener(event, onEvent);
      for (const name of failures) emitter.removeListener(name, onFailure);
      if (error) reject(error);
      else resolve(value);
    }
    function onEvent(input) {
      const value = read(input);
      if (value) finish(null, value);
    }
    function onFailure() {
      finish(new Error('Arka plan işlemi beklenmedik şekilde kapandı.'));
    }
    const timer = setTimeout(() => finish(new Error('Bağlantı zaman aşımına uğradı.')), timeout);
    emitter.on(event, onEvent);
    for (const name of failures) emitter.once(name, onFailure);
  });
}

function resources(name) {
  return app.isPackaged ? join(process.resourcesPath, name) : join(__dirname, name);
}

async function stopHost(message = 'Sunucu kapalı.') {
  const current = host;
  if (!current) return;
  host = null;
  current.abort.abort();
  if (activeRoom?.owner === current && !stopping) void goHome();
  current.tunnel?.kill();
  current.server?.kill();
  if (current.directory) await rm(current.directory, { recursive: true, force: true }).catch(() => {});
  status(message, false);
}

function checkHost(current) {
  if (host !== current) throw new Error('Sunucu durduruldu.');
}

// Ana ekrana dönmek tüneli kapatmaz.
async function openHostRoom(current) {
  await openVoice(current.url, current);
  if (host === current) status('Sunucu açık. Davet bağlantısını paylaşabilirsin.', false);
}

async function startHost() {
  if (activeRoom || opening) return;
  if (host) {
    if (host.room) host.room.focus();
    else if (host.url) await openHostRoom(host);
    return;
  }
  const current = { abort: new AbortController() };
  host = current;
  status('Yerel sunucu başlatılıyor…', true);
  try {
    current.server = utilityProcess.fork(join(resources('hosted'), 'server.mjs'), [], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ROOM_HOST_ONLY: '1', SEDIR_FX_DIR: join(app.getPath('userData'),'server-effects'), ROOM_SECRET: randomBytes(24).toString('hex') },
    });
    const port = await waitForEvent(current.server, 'message', entry => entry?.port, 10_000, ['exit']);
    checkHost(current);
    current.server.once('exit', () => {
      if (host === current) void stopHost('Yerel sunucu kapandı.');
    });
    const local = new URL('http://127.0.0.1:' + port);
    current.directory = await mkdtemp(join(tmpdir(), 'sedir-'));
    if (host !== current) {
      await rm(current.directory, { recursive: true, force: true });
      return;
    }
    const config = join(current.directory, 'config.yml');
    await writeFile(config, '{}\n');
    checkHost(current);
    status('Dışarıdan erişim bağlantısı hazırlanıyor…', true);
    const binary = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
    const tool = join(resources('tools'), binary);
    const tunnel = spawn(tool, [
      'tunnel', '--config', config, '--no-autoupdate', '--protocol', 'http2', '--url', local.origin,
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    current.tunnel = tunnel;
    let logs = '';
    tunnel.stderr.on('data', chunk => { logs = (logs + chunk.toString('utf8')).slice(-12_000); });
    tunnel.on('error', () => {
      if (host === current) void stopHost('Cloudflare tünel aracı çalıştırılamadı.');
    });
    tunnel.once('exit', () => {
      if (host === current) void stopHost('Dış bağlantı kapandı. Odayı yeniden başlat.');
    });
    const publicUrl = await waitForEvent(tunnel.stderr, 'data',
      () => logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0], 35_000, ['end']);
    const health = new URL('/health', publicUrl);
    const started = Date.now();
    // Cloudflare yeni adresi bazen dakikalar sonra yayınlar. Tüneli kapatıp yeniden
    // denemek beklemeyi baştan başlatır; bu yüzden aynı tünel açık tutulur.
    while (true) {
      checkHost(current);
      try {
        const signal = AbortSignal.any([current.abort.signal, AbortSignal.timeout(2500)]);
        const response = await net.fetch(health.href, { signal });
        if (response.ok && (await response.json()).ok === true) break;
      } catch {}
      const seconds = Math.round((Date.now() - started) / 1000);
      if (seconds >= addressTimeout) throw new Error('Cloudflare davet adresini 30 dakikada hazırlamadı. Biraz sonra yeniden başlat.');
      if (seconds >= 15) {
        const elapsed = seconds < 60 ? seconds + ' saniye' : Math.floor(seconds / 60) + ' dakika';
        status('Cloudflare davet adresini hazırlıyor (' + elapsed + ' geçti). Bu bazen 15 dakikayı bulabilir. Pencereyi açık tut, oda hazır olunca kendiliğinden açılır.', true);
      }
      await delay(seconds < 15 ? 800 : 5000, undefined, { signal: current.abort.signal });
    }
    local.searchParams.set('yayin', publicUrl);
    checkHost(current);
    current.url = local;
    await openHostRoom(current);
  } catch (error) {
    if (host === current) await stopHost(error.message);
  }
}

function showUpdate(changes = {}) {
  Object.assign(update, changes);
  if (launcher && !launcher.isDestroyed() && !launcher.webContents.isDestroyed()) {
    launcher.webContents.send('update:status', {
      version: app.getVersion(), message: update.message, action: update.action,
      percent: update.percent, hosting: Boolean(host),
    });
  }
}

async function confirmUpdate(later) {
  if (!windows.size && !host) return true;
  const { response } = await dialog.showMessageBox(launcher, {
    type: 'question', title: 'Güncelle', message: 'Güncelleme açık odandan çıkarır.',
    detail: (host ? 'Bu bilgisayarda açtığın oda herkes için kapanacak. ' : '') + later,
    buttons: ['Şimdi güncelle', 'Daha sonra'], defaultId: 1, cancelId: 1, noLink: true,
  });
  return response === 0;
}

function showProgress(percent) {
  const progress = Math.max(0, Math.min(100, Math.round(percent) || 0));
  showUpdate({ message: 'Yeni sürüm indiriliyor, %' + progress, percent: progress, action: '', run: null });
}

// Windows ve Mac aynı sürüm seçimi ve kurulum kontrolünü kullanır.
let verifyWindowsQuit;
function startUpdates() {
  if (!app.isPackaged) return;
  const { createUpdates } = require('./update-controller.cjs');
  const win = process.platform === 'win32';
  const updater = win ? require('electron-updater').autoUpdater : null;
  const manual = message => showUpdate({ message, percent: null, action: 'İndirme sayfasını aç',
    run: () => shell.openExternal(releases) });

  if (win) {
    updater.autoDownload = false;
    updater.on('download-progress', ({ percent }) => showProgress(percent));
    // checkForUpdates ve downloadUpdate hataları ayrıca Promise üzerinden gelir.
    updater.on('error', error => console.warn('Güncelleme:', error.message));
  }

  const updates = createUpdates({
    current: app.getVersion(), show: showUpdate, manual,
    async latest() {
      if (win) {
        const result = await updater.checkForUpdates();
        const info = result?.updateInfo;
        if (!info?.version || (info.tag && info.tag !== 'v' + info.version)) throw Error('Geçersiz sürüm');
        if (result.isUpdateAvailable === false && info.version !== app.getVersion()) throw Error('Sürüm kullanılamıyor');
        return info;
      }
      const response = await net.fetch('https://api.github.com/repos/diskayamertt/ses-odasi-masaustu/releases/latest',
        { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Error('GitHub sürüm bilgisi alınamadı');
      const release = await response.json();
      return { version: release.tag_name?.match(/^v(\d+\.\d+\.\d+)$/)?.[1], release };
    },
    async download({ version, release }) {
      if (win) {
        await updater.downloadUpdate();
        return {};
      }
      const asset = macUpdate.pickAsset(release, process.arch);
      const bundle = await macUpdate.installedBundle(process.execPath);
      if (!asset) return { manual: 'Sedir ' + version + ' çıktı.' };
      if (!bundle) return { manual: 'Sedir ' + version + ' çıktı. Kendiliğinden güncellenmesi için Sedir’i Uygulamalar klasörüne taşı.' };
      const dmg = await macUpdate.download(asset, join(app.getPath('userData'), 'guncelleme'), url => net.fetch(url), progress => {
        if (progress !== update.percent) showProgress(progress);
      });
      return { dmg, bundle };
    },
    confirm: () => confirmUpdate(win ? 'Ertelersen uygulama kapanırken yalnızca doğrulanan son sürüm kurulur.' :
      'Ertelersen yeni sürüm sonraki açılışta hazır bekler.'),
    async install({ dmg, bundle, version }) {
      if (win) {
        await stopHost();
        updater.quitAndInstall(true, true);
        return;
      }
      const work = await macUpdate.replace(dmg, bundle, version);
      macUpdate.reopenAfterExit(process.pid, bundle, work);
      stopping = true;
      await stopHost().catch(() => {});
      app.quit();
    },
    onError: ({ version }) => manual('Sedir ' + version + ' kendiliğinden kurulamadı. Paketi elle indir.'),
  });

  if (win) {
    verifyWindowsQuit = () => {
      // electron-updater kapanışta son indirilen dosyayı kurar. Doğrulayana kadar engelle.
      updater.autoInstallOnAppQuit = false;
      if (!updates.hasPackage()) return null;
      return updates.verifyOnQuit().then(valid => { updater.autoInstallOnAppQuit = valid; });
    };
  }
  void updates.check();
  setInterval(updates.check, updateInterval);
}

function showLauncher() {
  if (launcher && !launcher.isDestroyed()) return launcher.focus();
  launcher = makeWindow({ width: 610, height: 740, minWidth: 425, minHeight: 475 }, join(__dirname, 'preload.cjs'), { backgroundThrottling: false });
  const contents = launcher.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (activeRoom) void openLink(launcher, url);
    return { action: 'deny' };
  });
  for (const event of ['will-navigate', 'will-redirect']) {
    contents.on(event, e => e.preventDefault());
  }
  contents.on('context-menu', (_event, params) => showContextMenu(contents, params));
  contents.on('did-navigate-in-page', (_event, target, mainFrame) => {
    if (!mainFrame || !activeRoom || originOf(target) !== activeRoom.origin) return;
    const url = new URL(target);
    const code = url.searchParams.get('oda');
    if (!/^[A-Za-z0-9_-]{16}$/.test(code ?? '')) return;
    if (activeRoom.owner) activeRoom.owner.url = url;
    else {
      const saved = invite(activeRoom.upstream + '/?oda=' + code);
      if (saved && fixedDomain.test(saved.host)) void rememberRoom(saved.href);
    }
  });
  launcher.on('close', event => {
    if (!host?.url || stopping) return;
    const choice = dialog.showMessageBoxSync(launcher, {
      type: 'question', title: 'Sunucu açık', message: 'Bu pencereyi kapatırsan sunucu durur ve odadaki herkes düşer.',
      buttons: ['Sunucuyu durdur ve kapat', 'Açık kalsın'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (choice !== 0) event.preventDefault();
  });
  launcher.on('closed', () => { releaseRoom(); launcher = null; void stopHost(); });
  contents.on('did-finish-load', () => {
    contents.navigationHistory.clear();
    showUpdate();
    if (!activeRoom) {
      status(lastStatus.message, lastStatus.busy);
    }
  });
  void launcher.loadFile(launcherFile);
}

function launcherOnly(handler) {
  return (event, payload) => {
    if (!launcher || event.sender !== launcher.webContents ||
        event.senderFrame?.url !== pathToFileURL(launcherFile).href) throw new Error('İstek reddedildi.');
    return handler(payload);
  };
}

app.whenReady().then(() => {
  configurePermissions();
  loadPrefs();
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'}]) : null);
  const fs = require('node:fs');
  let localStore;
  const isRoom = event => activeRoom && event.sender === launcher?.webContents &&
    event.senderFrame === event.sender.mainFrame && originOf(event.senderFrame.url) === activeRoom.origin;
  ipcMain.handle('fx:profile', (event,name) => {
    if (!isRoom(event) || typeof name !== 'string' || name.length > 128) throw Error('İstek reddedildi.');
    const file = join(app.getPath('userData'),'effects.key');
    if (!fs.existsSync(file)) fs.writeFileSync(file,randomBytes(32),{mode:0o600,flag:'wx'});
    return createHmac('sha256',fs.readFileSync(file)).update(name).digest('hex');
  });
  ipcMain.handle('fx:local', (event,body) => {
    if (!isRoom(event)) throw Error('İstek reddedildi.');
    localStore ??= require(join(resources('hosted'),'fx-store.cjs'))(join(app.getPath('userData'),'local-effects'));
    return localStore(body);
  });
  ipcMain.on('room:home', event => {
    if (event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame && activeRoom) void goHome();
  });
  ipcMain.on('ui:config', event => {
    event.returnValue = event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame
      ? { theme, platform: process.platform, version: app.getVersion(), prefs, picker: Boolean(activeRoom) && process.platform !== 'darwin', remote: activeRoom?.client ? activeRoom.upstream : null } : null;
  });
  ipcMain.on('ui:pref', (event, key, value) => {
    if (event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame) savePref(key, value);
  });
  ipcMain.handle('screen:sources', event => {
    if (!isRoom(event)) throw Error('İstek reddedildi.');
    return listSources();
  });
  ipcMain.handle('screen:choose', (event, id) => {
    if (!isRoom(event) || !listedSources.has(id)) throw Error('İstek reddedildi.');
    pickedSource = { id, name: listedSources.get(id), at: Date.now() };
  });
  ipcMain.on('ui:theme', (event, value, mode) => {
    if (event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame &&
        ['light','dark','system'].includes(value)) {
      theme = value;
      if (process.platform !== 'darwin') launcher.setTitleBarOverlay({
        color: mode === 'light' ? '#f2f3fb' : '#10111c',
        symbolColor: mode === 'light' ? '#20223a' : '#f4f4fc', height:38,
      });
    }
  });
  ipcMain.handle('host:start', launcherOnly(startHost));
  ipcMain.handle('host:stop', launcherOnly(() => stopHost()));
  ipcMain.handle('host:paste', launcherOnly(() => clipboard.readText()));
  ipcMain.handle('host:join', launcherOnly(async raw => {
    if (host && !host.url) throw new Error('Önce sunucunun açılmasını bekle veya durdur.');
    const url = invite(raw);
    if (!url) throw new Error('Geçerli bir odaya ait HTTPS davet bağlantısı gir.');
    const fixed = fixedDomain.test(url.host);
    try {
      if (fixed) await wakeServer(url);
      await openVoice(url);
    } catch {
      throw new Error(fixed ? 'Odaya ulaşılamadı. İnternetini ve bağlantıyı kontrol et.' :
        'Odaya ulaşılamadı. Odayı açan kişinin uygulaması açık olmalı.');
    }
  }));
  ipcMain.handle('rooms:list', launcherOnly(savedRooms));
  ipcMain.handle('rooms:forget', launcherOnly(async href => saveRooms((await savedRooms()).filter(item => item !== href))));
  let applying = false;
  async function runUpdate() {
    if (applying || !update.run) return;
    applying = true;
    try { await update.run(); } finally { applying = false; }
  }
  ipcMain.handle('update:run', launcherOnly(runUpdate));
  ipcMain.handle('room:update', event => {
    if (!isRoom(event)) throw Error('İstek reddedildi.');
    return runUpdate();
  });
  showLauncher();
  startUpdates();
  app.on('activate', showLauncher);
}).catch(() => dialog.showErrorBox('Sedir', 'Uygulama başlatılamadı.'));

let waitingForQuit = false;
app.on('before-quit', event => {
  if (waitingForQuit) return event.preventDefault();
  if (stopping) return;
  const verify = verifyWindowsQuit?.();
  if (!host && !verify) return;
  event.preventDefault();
  waitingForQuit = stopping = true;
  void Promise.allSettled([verify, stopHost()]).then(() => {
    waitingForQuit = false;
    app.quit();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
