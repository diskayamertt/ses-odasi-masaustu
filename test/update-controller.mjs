import assert from 'node:assert/strict';
import { createUpdates } from '../desktop/update-controller.cjs';

function fixture() {
  const f = { version: '2.13.0', downloads: [], installs: [], allowed: true, checks: 0 };
  f.controller = createUpdates({
    current: '2.12.0',
    latest: async () => {
      f.checks++;
      if (f.offline) throw Error('offline');
      if (f.hang) return new Promise(() => {});
      return { version: f.version };
    },
    show: info => { f.info = info; },
    confirm: async () => f.allowed,
    download: async ({ version }) => {
      f.downloads.push(version);
      if (f.fail) throw Error('download failed');
      if (f.during) f.during();
      return { file: version };
    },
    install: async ({ version, file }) => { assert.equal(version, file); f.installs.push(version); },
    manual: assert.fail, onError: assert.fail,
  });
  return f;
}

{
  const f = fixture();
  f.version = '2.14.0';
  await Promise.all([f.controller.check(), f.controller.check()]);
  await f.controller.check();
  assert.deepEqual(f.downloads, ['2.14.0']);
  await Promise.all([f.info.run(), f.info.run()]);
  assert.deepEqual(f.installs, ['2.14.0']);
}
{
  const f = fixture();
  await f.controller.check();
  f.version = '2.14.0';
  await f.controller.check();
  assert.deepEqual(f.downloads, ['2.13.0', '2.14.0']);
  await f.info.run();
  assert.deepEqual(f.installs, ['2.14.0']);
}
{
  const f = fixture();
  await f.controller.check();
  f.version = '2.14.0';
  f.during = () => { f.version = '2.14.1'; };
  await f.info.run();
  assert.deepEqual(f.installs, ['2.14.1']);
}
for (const state of ['same', 'new', 'offline', 'hang']) {
  const f = fixture();
  await f.controller.check();
  if (state === 'new') f.version = '2.14.0';
  f[state] = true;
  assert.equal(await f.controller.verifyOnQuit(20), state === 'same');
  assert.deepEqual(f.downloads, ['2.13.0']);
}
{
  const f = fixture();
  await f.controller.check();
  f.allowed = false;
  await f.info.run();
  f.allowed = true;
  f.offline = true;
  await f.info.run();
  f.offline = false;
  f.version = '2.14.0';
  f.fail = true;
  await f.info.run();
  assert.equal(f.controller.hasPackage(), false);
  assert.deepEqual(f.installs, []);
  f.fail = false;
  f.version = '2.13.0';
  await f.controller.check();
  assert.equal(f.controller.hasPackage(), false);
  f.version = '2.14.0';
  await f.controller.check();
  await f.info.run();
  assert.deepEqual(f.installs, ['2.14.0']);
}
console.log('PASS: skip intermediate versions, recheck on install and exit, reject stale or unverified packages');
