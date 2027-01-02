'use strict';

// Davet sunucusundan yalnızca JSON al. HTML, JS ve ses işlemcisi kurulu
// sürümden gelir. Bu geçici dinleyici yalnızca loopback üzerinde çalışır.
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { once } = require('node:events');

const files = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['simge.svg', 'image/svg+xml'],
  ['rnnoise.wasm', 'application/wasm'],
  ...['board.js', 'share.js', 'rooms.js', 'app.js', 'video.js', 'chat.js', 'voice.js', 'cues.js', 'okey.js', 'okey-rules.mjs']
    .map(file => [file, 'text/javascript']),
]);
const routes = /^\/api\/(join|leave|poll|ice|signal|watch|chat|okey|media|hide|silence|mute|effects)$/;

async function roomClient(root, remote) {
  const upstream = remote.origin;
  let origin;
  const server = createServer(async (req, res) => {
    const respond = (code, body, type = 'application/json') => {
      if (res.destroyed) return;
      res.writeHead(code, {
        'Cache-Control': 'no-store', 'Content-Type': type,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'microphone=(self), camera=(self)',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; frame-src https://www.youtube-nocookie.com; img-src 'self' https://i.ytimg.com; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      });
      res.end(body);
    };
    try {
      if ('http://' + req.headers.host !== origin) return respond(403, '{}');
      const path = req.url.split('?')[0];
      if (req.method === 'GET') {
        const file = path === '/' ? 'index.html' : path.slice(1);
        if (!files.has(file)) return respond(404, '{}');
        return respond(200, await readFile(join(root, file)), files.get(file));
      }
      if (req.method !== 'POST' || !routes.test(path) || req.headers.origin !== origin ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') return respond(403, '{}');
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if ((size += chunk.length) > (path === '/api/effects' ? 1105000 : 65536)) { req.resume(); return respond(413, '{}'); }
        chunks.push(chunk);
      }
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      const response = await fetch(upstream + path, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: Buffer.concat(chunks), signal: AbortSignal.any([abort.signal, AbortSignal.timeout(75000)]),
      });
      if (!response.headers.get('content-type')?.includes('application/json')) {
        await response.body?.cancel();
        throw new Error('JSON bekleniyor');
      }
      respond(response.status, JSON.stringify(await response.json()));
    } catch {
      respond(502, JSON.stringify({ error: 'Oda sunucusuna ulaşılamadı. Bağlantını kontrol et.' }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  const url = new URL(remote.search, origin + '/');
  return { url, close() {
    server.close();
    // Ayrılırken yollanan son bildirimin tamamlanmasına izin ver.
    setTimeout(() => server.closeAllConnections(), 1800).unref();
  }};
}
module.exports = { roomClient };
