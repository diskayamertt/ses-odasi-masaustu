'use strict';

// Mac paketi Apple sertifikasıyla imzalı olmadığından sistemin güncelleyicisi çalışmaz.
// Yeni DMG'yi uygulama indirir, GitHub'ın verdiği özetle doğrular ve kendi yerine koyar.
const { execFile, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, constants } = require('node:fs');
const { access, mkdir, mkdtemp, open, readdir, rename, rm } = require('node:fs/promises');
const { basename, dirname, join, resolve } = require('node:path');
const { promisify } = require('node:util');

const source = 'https://github.com/diskayamertt/ses-odasi-masaustu/releases/download/';
const sizeLimit = 600 * 1024 * 1024;
const run = promisify(execFile);

function pickAsset(release, arch) {
  const version = release?.tag_name?.match(/^v(\d+\.\d+\.\d+)$/)?.[1];
  const name = 'Sedir-' + version + '-mac-' + arch + '.dmg';
  const asset = version && release.assets?.find(each => each.name === name);
  const digest = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1];
  if (!digest || asset.browser_download_url !== source + 'v' + version + '/' + name ||
      !(asset.size > 0 && asset.size <= sizeLimit)) return null;
  return { version, name, digest, size: asset.size, url: asset.browser_download_url };
}

// DMG içinden ya da macOS'in geçici kopyasından çalışan uygulama yerinde değiştirilemez.
async function installedBundle(execPath) {
  const bundle = resolve(execPath, '..', '..', '..');
  if (!bundle.endsWith('.app') || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return null;
  try {
    await Promise.all([bundle, dirname(bundle)].map(path => access(path, constants.W_OK)));
    return bundle;
  } catch { return null; }
}

async function digestOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Aynı paket bir kez iner; "Daha sonra" denirse sonraki açılışta diskten kullanılır.
async function download(asset, folder, fetch, onProgress) {
  await mkdir(folder, { recursive: true });
  for (const file of await readdir(folder)) {
    if (/^Sedir-.*\.dmg(\.yarim)?$/.test(file) && file !== asset.name) await rm(join(folder, file), { force: true });
  }
  const target = join(folder, asset.name);
  if (await digestOf(target).catch(() => '') === asset.digest) return target;
  const response = await fetch(asset.url);
  if (!response.ok || !response.body) throw new Error('İndirilemedi.');
  const partial = target + '.yarim';
  const hash = createHash('sha256');
  const file = await open(partial, 'w', 0o600);
  let done = 0;
  try {
    for await (const chunk of response.body) {
      done += chunk.length;
      if (done > asset.size) throw new Error('Paket beklenenden büyük.');
      hash.update(chunk);
      await file.writeFile(chunk);
      onProgress(Math.floor(done / asset.size * 100));
    }
  } finally { await file.close(); }
  if (done !== asset.size || hash.digest('hex') !== asset.digest) {
    await rm(partial, { force: true });
    throw new Error('Paket doğrulanamadı.');
  }
  await rename(partial, target);
  return target;
}

// Yeni sürümü eskisinin yanına açar, doğrular ve yer değiştirir. Hata olursa eskisi yerinde kalır.
async function replace(dmg, bundle, version) {
  const work = await mkdtemp(join(dirname(bundle), '.sedir-'));
  const mount = join(work, 'dmg');
  const fresh = join(work, 'yeni.app');
  const old = join(work, 'eski.app');
  try {
    await mkdir(mount);
    await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount]);
    try { await run('/usr/bin/ditto', [join(mount, 'Sedir.app'), fresh]); }
    finally { await run('/usr/bin/hdiutil', ['detach', mount, '-force']); }
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh]);
    const info = async key => (await run('/usr/bin/plutil', ['-extract', key, 'raw', join(fresh, 'Contents', 'Info.plist')])).stdout.trim();
    if (await info('CFBundleIdentifier') !== 'com.sedir.desktop' || await info('CFBundleShortVersionString') !== version) {
      throw new Error('Beklenmeyen paket.');
    }
    await rename(bundle, old);
    try { await rename(fresh, bundle); }
    catch (error) { await rename(old, bundle); throw error; }
  } catch (error) {
    // Eski sürüm geri konamadıysa tek kopyayı silme.
    const kept = await access(bundle).then(() => true, () => false);
    if (kept) await rm(work, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return work;
}

// Uygulama kapanınca eski sürümü siler ve yenisini açar.
function reopenAfterExit(pid, bundle, work) {
  if (!basename(work).startsWith('.sedir-') || dirname(work) !== dirname(bundle)) throw new Error('Geçersiz klasör.');
  const script = 'n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 150 ]; do sleep 0.2; n=$((n+1)); done; rm -rf "$3"; open "$2"';
  spawn('/bin/sh', ['-c', script, 'sedir', String(pid), bundle, work], { detached: true, stdio: 'ignore' }).unref();
}

module.exports = { pickAsset, installedBundle, download, replace, reopenAfterExit };
