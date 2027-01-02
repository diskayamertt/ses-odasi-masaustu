import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createTable } from './okey.mjs';

import createStore from './fx-store.cjs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
const fxDir = process.env.SEDIR_FX_DIR || (!process.env.RENDER && resolve(homedir(), '.sedir', 'effects'));
let effects;
function fxStore() {
  if (!fxDir) return null;
  try { return effects ??= createStore(fxDir); }
  catch { return null; }
}

const limit = 6;
const hostOnly = process.env.ROOM_HOST_ONLY === '1';
// Varsa oda kodları bu anahtarla imzalanır; sunucu yeniden başlasa da eski davetler geçerli kalır.
const roomSecret = process.env.ROOM_SECRET;
const timeout = 45_000;
const rooms = new Map();
const sessions = new Map();
const joins = new Map();
const assets = new Map();
const chatHistory = 200;
const queueLimit = 20;
for (const [route, file, type] of [
  ['/', 'index.html', 'text/html'],
  ['/style.css', 'style.css', 'text/css'],
  ['/board.js', 'board.js', 'text/javascript'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/video.js', 'video.js', 'text/javascript'],
  ['/chat.js', 'chat.js', 'text/javascript'],
  ['/okey.js', 'okey.js', 'text/javascript'],
  ['/voice.js', 'voice.js', 'text/javascript'],
  ['/share.js', 'share.js', 'text/javascript'],
  ['/cues.js', 'cues.js', 'text/javascript'],
  ['/simge.svg', 'simge.svg', 'image/svg+xml'],
  ['/rnnoise.wasm', 'rnnoise.wasm', 'application/wasm'],
  ['/rnnoise-lisans.txt', 'rnnoise-lisans.txt', 'text/plain'],
  ['/okey-rules.mjs', 'okey-rules.mjs', 'text/javascript'],
]) {
  assets.set(route, { body: await readFile(new URL('./public/' + file, import.meta.url)), type });
}

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  // YouTube gömülü oynatıcı kaynak adresi ister. Yalnızca köken gider, davet kodu gitmez.
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'microphone=(self), camera=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; frame-src https://www.youtube-nocookie.com; img-src 'self' https://i.ytimg.com; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function json(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readBody(req, maxSize = 65_536) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw error(415, 'JSON isteği bekleniyor.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSize) {
      req.resume();
      throw error(413, 'İstek çok büyük.');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw error(400, 'Geçersiz istek.');
}

function watchState({ watch }) {
  const { current, playing, version, queue } = watch;
  return { current, playing, version, queue, position: watchPosition(watch) };
}

function watchPosition({ playing, position, at }) {
  return playing ? position + (Date.now() - at) / 1000 : position;
}

function snapshot(member, chatCursor) {
  const { room } = member;
  return {
    now: Date.now(),
    people: [...room.members.values()].map(({ id, name, seat, muted, silenced, screen, screenSince, music, hide }) =>
      ({ id, name, seat, muted, silenced, screen, screenSince, music, hide })),
    watch: watchState(room),
    okey: room.okey?.view(member.id) ?? null,
    messages: room.messages.filter(message => message.id > chatCursor),
    revision: room.revision,
    capacity: limit,
    signals: member.signals,
  };
}

function notify(room) {
  room.revision += 1;
  wake(room);
}

function wake(room) {
  for (const member of room.members.values()) member.poll?.finish();
}

function remove(member) {
  const { room } = member;
  sessions.delete(member.token);
  room.members.delete(member.id);
  member.poll?.finish(true);
  room.okey?.leave(member);
  if (room.members.size) notify(room);
  else {
    room.okey?.close();
    rooms.delete(room.id);
  }
}

setInterval(() => {
  const now = Date.now();
  for (const member of sessions.values()) {
    if (now - member.seen > timeout) remove(member);
  }
  for (const [ip, entry] of joins) {
    if (now - entry.since > 60_000) joins.delete(ip);
  }
}, 5_000).unref();

function roomTag(seed) {
  return createHmac('sha256', roomSecret).update(seed).digest().subarray(0, 6);
}

function newRoomId() {
  if (!roomSecret) return randomBytes(12).toString('base64url');
  const seed = randomBytes(6);
  return Buffer.concat([seed, roomTag(seed)]).toString('base64url');
}

function isOwnRoom(id) {
  if (!roomSecret || typeof id !== 'string' || !/^[\w-]{16}$/.test(id)) return false;
  const bytes = Buffer.from(id, 'base64url');
  return timingSafeEqual(bytes.subarray(6), roomTag(bytes.subarray(0, 6)));
}

function openRoom(id) {
  const room = { id, epoch: randomBytes(6).toString('hex'), revision: 0, members: new Map(), messages: [], messageId: 0, entryId: 0, okey: null,
    watch: { current: null, playing: false, position: 0, at: 0, version: 0, queue: [] } };
  rooms.set(id, room);
  return room;
}

function join(req, body) {
  const ip = process.env.RENDER ? req.headers['x-forwarded-for']?.split(',').pop()?.trim() : req.socket.remoteAddress;
  const entry = joins.get(ip) ?? { since: Date.now(), count: 0 };
  joins.set(ip, entry);
  if (++entry.count > 45 || sessions.size >= 500) throw error(429, 'Sunucu yoğun. Biraz sonra tekrar dene.');
  const name = typeof body.name === 'string' ? body.name.trim().replace(/[\u0000-\u001f\u007f]/g, '') : '';
  if (!name || name.length > 24) throw error(400, '1–24 karakterlik bir ad yaz.');
  // Bağlantısı kopan kişi geri gelince eski kaydı yer kaplamasın ve odada iki kez görünmesin.
  const previous = sessions.get(body.previous);
  let room;
  if (body.room === null) {
    room = openRoom(newRoomId());
  } else {
    room = rooms.get(body.room) ?? (isOwnRoom(body.room) ? openRoom(body.room) : null);
    if (!room) throw error(404, 'Oda kapanmış veya davet bağlantısı geçersiz.');
    const returning = previous?.room === room;
    if (room.members.size - (returning ? 1 : 0) >= limit) throw error(409, 'Bu oda dolu. En fazla ' + limit + ' kişi katılabilir.');
  }
  if (previous?.room === room) {
    sessions.delete(previous.token);
    room.members.delete(previous.id);
    room.okey?.leave(previous);
    previous.poll?.finish(true);
  }
  const taken = new Set([...room.members.values()].map(member => member.seat));
  let seat = 0;
  while (taken.has(seat)) seat += 1;
  const member = {
    room, name, seat, id: randomBytes(8).toString('hex'), token: randomBytes(24).toString('base64url'),
    muted: body.muted === true, silenced: previous?.room === room ? previous.silenced : null, screen: false, screenSince: 0, music: false, hide: { screen: false, music: false }, seen: Date.now(), signals: [], sequence: 0, recent: {}, poll: null, turn: null,
  };
  room.members.set(member.id, member);
  sessions.set(member.token, member);
  room.okey?.restore(member, body.previous);
  notify(room);
  return { id: member.id, token: member.token, room: room.id, epoch: room.epoch };
}

function poll(member, body, res) {
  if (Number.isSafeInteger(body.cursor) && body.cursor >= 0 && body.cursor <= member.sequence) {
    member.signals = member.signals.filter(signal => signal.sequence > body.cursor);
  }
  const chatCursor = Number.isSafeInteger(body.chat) && body.chat >= 0 ? body.chat : 0;
  member.poll?.finish();
  if (body.revision !== member.room.revision || member.signals.length || member.room.messageId > chatCursor) {
    json(res, 200, snapshot(member, chatCursor));
    return;
  }
  function finish(closed = false) {
    clearTimeout(timer);
    if (member.poll?.finish === finish) member.poll = null;
    json(res, closed ? 401 : 200, closed ? { error: 'Oturum sona erdi.' } : snapshot(member, chatCursor));
  }
  const timer = setTimeout(() => finish(), 12_000);
  member.poll = { finish };
  res.on('close', () => {
    clearTimeout(timer);
    if (member.poll?.finish === finish) member.poll = null;
  });
}

function youtubeVideo(value) {
  if (typeof value !== 'string' || value.length > 1024) return null;
  try {
    const link = new URL(value.trim());
    if (link.protocol !== 'https:' || link.port || link.username || link.password) return null;
    const short = link.hostname === 'youtu.be';
    if (!short && !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(link.hostname)) return null;
    const match = link.pathname.match(short ? /^\/([\w-]{11})\/?$/ : /^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/);
    const video = match?.[1] ?? (link.pathname === '/watch' && !short ? link.searchParams.get('v') : null);
    if (/^[\w-]{11}$/.test(video ?? '')) return video;
  } catch {}
  return null;
}

function throttle(member, key, count, windowMs, message) {
  const now = Date.now();
  const recent = (member.recent[key] ?? []).filter(time => now - time < windowMs);
  if (recent.length >= count) throw error(429, message);
  member.recent[key] = [...recent, now];
}

async function fillTitle(room, entry) {
  try {
    const page = encodeURIComponent('https://www.youtube.com/watch?v=' + entry.video);
    const response = await fetch('https://www.youtube.com/oembed?format=json&url=' + page, { signal: AbortSignal.timeout(5000) });
    const { title } = response.ok ? await response.json() : {};
    if (typeof title !== 'string' || !title) return;
    entry.title = title.slice(0, 160);
    if (rooms.get(room.id) === room) notify(room);
  } catch {}
}

function setWatch(watch, changes) {
  Object.assign(watch, { at: Date.now(), version: watch.version + 1 }, changes);
}

function playNext(watch) {
  const current = watch.queue.shift() ?? null;
  setWatch(watch, { current, playing: Boolean(current), position: 0 });
}

function controlWatch(member, body) {
  const { room } = member;
  const { watch } = room;
  if (body.action === 'add') {
    const video = youtubeVideo(body.url);
    if (!video) throw error(400, 'Tek bir YouTube videosunun bağlantısını yapıştır.');
    if (watch.queue.length >= queueLimit) throw error(409, 'Sıra dolu. Önce birkaç video çıkar.');
    throttle(member, 'add', 5, 10_000, 'Yeni bir video eklemek için biraz bekle.');
    const entry = { key: ++room.entryId, video, title: '', by: member.name };
    watch.queue.push(entry);
    addMessage(member, watch.current ? 'sıraya video ekledi.' : 'video açtı.', true);
    if (!watch.current) playNext(watch);
    void fillTitle(room, entry);
  } else if (body.action === 'remove') {
    watch.queue = watch.queue.filter(entry => entry.key !== body.key);
  } else {
    // Eski videoya ait gecikmiş komutlar yenisini etkilemesin.
    if (!watch.current || watch.current.key !== body.key) return;
    throttle(member, 'watch', 20, 5_000, 'Çok hızlı. Biraz bekle.');
    if (body.action === 'play' || body.action === 'pause') {
      if (watch.playing === (body.action === 'play')) return;
      addMessage(member, watch.playing ? 'videoyu duraklattı.' : 'videoyu oynattı.', true);
      setWatch(watch, { position: watchPosition(watch), playing: body.action === 'play' });
    } else if (body.action === 'seek') {
      if (!Number.isFinite(body.position) || body.position < 0 || body.position > 86_400) throw error(400, 'Geçersiz konum.');
      setWatch(watch, { position: body.position });
    } else if (body.action === 'next') playNext(watch);
    else if (body.action === 'stop') {
      addMessage(member, 'videoyu kapattı.', true);
      setWatch(watch, { current: null, playing: false, position: 0, queue: [] });
    } else throw error(400, 'Geçersiz oynatma komutu.');
  }
  notify(room);
}

function controlOkey(member, body) {
  const { room } = member;
  throttle(member, 'okey', 40, 5_000, 'Çok hızlı. Biraz bekle.');
  if (body.action === 'open') {
    if (room.okey) return;
    room.okey = createTable({ onChange: () => notify(room) });
    addMessage(member, '101 Okey masası kurdu.', true);
    room.okey.act(member, { action: 'sit', seat: 0 });
  } else if (!room.okey) throw error(409, 'Masa kapanmış.');
  else if (body.action === 'close') {
    if (!room.okey.isIdle() && !room.okey.hasPlayer(member.id)) throw error(409, 'Oyun sürerken masayı yalnızca oynayanlar kapatabilir.');
    room.okey.close();
    room.okey = null;
    addMessage(member, '101 Okey masasını kapattı.', true);
    notify(room);
  } else room.okey.act(member, body);
}

function sendMessage(member, value) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim() : '';
  if (!text || text.length > 1000) throw error(400, '1–1000 karakterlik bir mesaj yaz.');
  throttle(member, 'chat', 8, 6_000, 'Çok hızlı yazıyorsun. Biraz bekle.');
  const { room } = member;
  addMessage(member, text);
  wake(room);
}

function addMessage({ room, id, name, seat }, text, system = false) {
  room.messages.push({ id: ++room.messageId, from: id, name, seat, text, system, at: Date.now() });
  if (room.messages.length > chatHistory) room.messages.shift();
}

function signal(member, body) {
  const target = member.room.members.get(body.to);
  if (!target || target === member) return;
  const { data } = body;
  const validDescription = ['offer', 'answer'].includes(data?.description?.type) &&
    typeof data.description.sdp === 'string' && data.description.sdp.length <= 40_000;
  const validCandidate = typeof data?.candidate?.candidate === 'string' && data.candidate.candidate.length <= 1_500;
  if (!validDescription && !validCandidate && data?.restart !== true) throw error(400, 'Geçersiz bağlantı mesajı.');
  if (target.signals.length >= 256) throw error(429, 'Bağlantı kuyruğu dolu.');
  target.signals.push({ from: member.id, data, sequence: ++target.sequence });
  target.poll?.finish();
}

async function iceServers(member) {
  const fallback = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }], relay: false };
  const { TURN_KEY_ID, TURN_API_TOKEN } = process.env;
  if (!TURN_KEY_ID || !TURN_API_TOKEN) return fallback;
  member.turn ??= (async () => {
    try {
      const response = await fetch(
        'https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(TURN_KEY_ID) + '/credentials/generate-ice-servers',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + TURN_API_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86_400 }), signal: AbortSignal.timeout(3500),
        },
      );
      if (!response.ok) return fallback;
      const { iceServers } = await response.json();
      if (!Array.isArray(iceServers) || !iceServers.length) return fallback;
      return { iceServers, relay: true };
    } catch {
      return fallback;
    }
  })();
  return member.turn;
}

const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET') {
      if (path === '/health') return json(res, 200, { ok: true });
      const asset = assets.get(path);
      if (!asset) return json(res, 404, { error: 'Sayfa bulunamadı.' });
      res.writeHead(200, { ...headers, 'Content-Type': asset.type + '; charset=utf-8' });
      return res.end(asset.body);
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) return json(res, 404, { error: 'Adres bulunamadı.' });
    if (req.headers['sec-fetch-site'] === 'cross-site') throw error(403, 'İstek reddedildi.');
    const body = await readBody(req, path === '/api/effects' ? 1_105_000 : 65_536);
    if (path === '/api/join') {
      if (hostOnly && body.room === null &&
          (req.headers.host !== '127.0.0.1:' + server.address().port || req.headers['cf-connecting-ip'])) {
        throw error(403, 'Bu bilgisayara katılmak için bir oda davet bağlantısı gerekiyor.');
      }
      return json(res, 200, join(req, body));
    }
    const member = sessions.get(body.token);
    if (!member) throw error(401, 'Oturum sona erdi.');
    member.seen = Date.now();
    if (path === '/api/effects') {
      throttle(member,'effects',60,60000,'Çok hızlı. Biraz bekle.');
      const store = fxStore();
      if (!store && body.op === 'info') return json(res,200,{scope:null});
      if (!store) throw error(503,'Efekt deposu kullanılamıyor.');
      return json(res,200,store(body));
    }
    if (path === '/api/poll') return poll(member, body, res);
    if (path === '/api/ice') return json(res, 200, await iceServers(member));
    if (path === '/api/leave') remove(member);
    else if (path === '/api/signal') signal(member, body);
    else if (path === '/api/watch') controlWatch(member, body);
    else if (path === '/api/chat') sendMessage(member, body.text);
    else if (path === '/api/okey') controlOkey(member, body);
    else if (path === '/api/media') {
      if (!['screen', 'music'].includes(body.kind) || typeof body.active !== 'boolean') {
        throw error(400, 'Geçersiz medya durumu.');
      }
      const active = [...member.room.members.values()].filter(person => person[body.kind]);
      if (body.kind === 'music' && body.active && !member.music && active.length) {
        throw error(409, 'Şu anda başka biri müzik paylaşıyor.');
      }
      if (body.kind === 'screen' && body.active && !member.screen) member.screenSince = Date.now();
      // Yeni yayın ya da dosya herkese açık başlar; önceki "bende kapat" seçimi sürmez.
      if (body.active && !active.length) {
        for (const person of member.room.members.values()) person.hide = { ...person.hide, [body.kind]: false };
      }
      member[body.kind] = body.active;
      notify(member.room);
    }
    else if (path === '/api/hide') {
      if (!['screen', 'music'].includes(body.kind) || typeof body.hidden !== 'boolean') throw error(400, 'Geçersiz izleme durumu.');
      throttle(member, 'hide', 20, 10_000, 'Çok hızlı. Biraz bekle.');
      member.hide = { ...member.hide, [body.kind]: body.hidden };
      notify(member.room);
    }
    else if (path === '/api/silence') {
      // Herkes herkesi susturabilir, susturulan dahil isteyen herkes yeniden açabilir.
      const target = member.room.members.get(body.id);
      if (!target || typeof body.silenced !== 'boolean') throw error(400, 'Bu kişi artık odada değil.');
      throttle(member, 'silence', 10, 10_000, 'Çok hızlı. Biraz bekle.');
      if (Boolean(target.silenced) !== body.silenced) {
        target.silenced = body.silenced ? member.name : null;
        addMessage(member, target === member ? (body.silenced ? 'kendini herkes için susturdu.' : 'kendi sesini yeniden açtı.') :
          (body.silenced ? target.name + ' adlı kişiyi herkes için susturdu.' : target.name + ' adlı kişinin sesini yeniden açtı.'), true);
        notify(member.room);
      }
    }
    else if (path === '/api/mute') {
      member.muted = body.muted === true;
      notify(member.room);
    } else throw error(404, 'Adres bulunamadı.');
    json(res, 200, { ok: true });
  } catch (err) {
    if (!err.status) console.error(err);
    json(res, err.status ?? 500, { error: err.status ? err.message : 'Sunucu hatası. Tekrar dene.' });
  }
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  process.parentPort?.postMessage({ port: server.address().port });
  console.log('Sedir hazır · http://localhost:' + server.address().port);
});

