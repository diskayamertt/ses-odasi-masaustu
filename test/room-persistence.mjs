import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

async function withServer(secret, run) {
  const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', ROOM_SECRET: secret };
  const server = spawn(process.execPath, ['server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [line] = await once(server.stdout, 'data');
    const base = 'http://127.0.0.1:' + String(line).match(/localhost:(\d+)/)[1];
    return await run(async room => {
      const response = await fetch(base + '/api/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', room, muted: true }),
      });
      return { status: response.status, ...(await response.json()) };
    });
  } finally { server.kill(); }
}

const room = await withServer('anahtar', async join => (await join(null)).room);
assert.match(room, /^[\w-]{16}$/);
await withServer('anahtar', async join => {
  const again = await join(room);
  assert.deepEqual([again.status, again.room], [200, room], 'The invite survives a restart');
  const forged = (room[0] === 'A' ? 'B' : 'A') + room.slice(1);
  for (const id of [forged, 'AAAAAAAAAAAAAAAA', '', 'x', 5, {}]) assert.equal((await join(id)).status, 404, 'Unknown room ' + id);
});
await withServer('baska', async join => assert.equal((await join(room)).status, 404));
await withServer('', async join => assert.equal((await join(room)).status, 404, 'Temporary rooms stay temporary'));
console.log('PASS: permanent invites survive restarts and cannot be forged.');
