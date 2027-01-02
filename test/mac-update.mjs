import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mac = createRequire(import.meta.url)('../desktop/mac-update.cjs');
const folder = mkdtempSync(join(tmpdir(), 'sedir-guncelleme-'));
const sh = (command, ...args) => execFileSync(command, args).toString().trim();
const until = async (check, text) => {
  for (let i = 0; i < 150; i++) {
    const value = check();
    if (value) return value;
    await new Promise(done => setTimeout(done, 200));
  }
  assert.fail(text);
};
let body = randomBytes(3_000_000);
let hits = 0;
const server = createServer((_req, res) => { hits += 1; res.end(body); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const get = () => fetch('http://127.0.0.1:' + server.address().port);
let pid;
try {
  // Yalnızca bu deponun, özeti belli, doğru işlemcili paketi seçilir.
  const url = 'https://github.com/diskayamertt/ses-odasi-masaustu/releases/download/v9.8.7/Sedir-9.8.7-mac-arm64.dmg';
  const digest = createHash('sha256').update(body).digest('hex');
  const entry = { name: 'Sedir-9.8.7-mac-arm64.dmg', size: body.length, digest: 'sha256:' + digest, browser_download_url: url };
  const pick = changes => mac.pickAsset({ tag_name: 'v9.8.7', assets: [{ ...entry, ...changes }] }, 'arm64');
  const asset = pick();
  assert.deepEqual([asset.version, asset.digest], ['9.8.7', digest]);
  for (const bad of [{ digest: null }, { browser_download_url: url.replace('github.com', 'example.com') }, { size: 1e10 }]) assert.equal(pick(bad), null);
  assert.equal(mac.pickAsset({ tag_name: 'v9.8.7', assets: [entry] }, 'x64'), null);

  const progress = [];
  const file = await mac.download(asset, folder, get, value => progress.push(value));
  assert.equal(progress.at(-1), 100);
  assert.ok(readFileSync(file).equals(body));
  await mac.download(asset, folder, get, () => {});
  assert.equal(hits, 1, 'A finished download is reused');
  body = Buffer.from(body); body[5] ^= 1;
  writeFileSync(file, 'bozuk');
  await assert.rejects(mac.download(asset, folder, get, () => {}), /doğrulanamadı/);
  assert.equal(await mac.installedBundle('/Volumes/Sedir/Sedir.app/Contents/MacOS/Sedir'), null);
  console.log('PASS: Mac update choice, checksum, progress and reuse.');

  if (process.platform === 'darwin' && process.argv[2]) {
    const dmg = resolve(process.argv[2]);
    const version = dmg.match(/Sedir-(\d+\.\d+\.\d+)-/)[1];
    const home = join(folder, 'Uygulamalar');
    const bundle = join(home, 'Sedir.app');
    const binary = join(bundle, 'Contents/MacOS/Sedir');
    const mount = join(folder, 'dmg');
    mkdirSync(mount);
    sh('hdiutil', 'attach', dmg, '-nobrowse', '-readonly', '-mountpoint', mount);
    sh('ditto', join(mount, 'Sedir.app'), bundle);
    sh('hdiutil', 'detach', mount, '-force');
    const running = () => { try { return Number(sh('pgrep', '-f', '^' + sh('realpath', binary) + '$').split('\n')[0]); } catch { return 0; } };
    sh('open', bundle);
    pid = await until(running, 'The installed app opens');
    assert.equal(await mac.installedBundle(binary), bundle);
    const marker = join(bundle, 'Contents/eski-surum');
    writeFileSync(marker, '');

    await assert.rejects(mac.replace(dmg, bundle, '0.0.1'), /Beklenmeyen/);
    assert.ok(existsSync(marker), 'A wrong package leaves the old app in place');
    assert.deepEqual(readdirSync(home), ['Sedir.app']);

    const work = await mac.replace(dmg, bundle, version);
    assert.ok(!existsSync(marker), 'The new app is in place');
    sh('codesign', '--verify', '--deep', '--strict', bundle);
    assert.doesNotMatch(sh('xattr', '-r', bundle), /quarantine/);
    mac.reopenAfterExit(pid, bundle, work);
    process.kill(pid);
    const old = pid;
    pid = await until(() => { const now = running(); return now !== old && now; }, 'The new app reopens');
    await new Promise(done => setTimeout(done, 3000));
    assert.equal(running(), pid, 'The new app stays open');
    assert.deepEqual(readdirSync(home), ['Sedir.app'], 'The old app is cleaned up');
    console.log('PASS: a running Mac app is replaced by the real package and reopens.');
  }
} finally {
  server.close();
  if (pid) try { process.kill(pid); } catch {}
  rmSync(folder, { recursive: true, force: true });
}
