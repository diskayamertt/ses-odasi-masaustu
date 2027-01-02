'use strict';
// Tema tercihini bu cihazda sakla. Sistem seçiliyse işletim sistemini izle.
(() => {
  if (window.sedirDesktop) {
    const strip = document.querySelector('.window-strip');
    strip.hidden = false;
    strip.classList.toggle('mac', window.sedirDesktop.platform === 'darwin');
    strip.querySelector('small').textContent = 'v' + window.sedirDesktop.version;
  }
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const fields = document.querySelectorAll('.theme select');
  let preference = 'system';
  try { preference = localStorage.getItem('sedir-theme') || 'system'; } catch {}
  preference = window.sedirDesktop?.theme ?? preference;
  function render() {
    const mode = ['dark', 'light'].includes(preference) ? preference : scheme.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = mode;
    window.sedirDesktop?.setTheme(preference, mode);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#10111c' : '#f2f3fb');
    for (const field of fields) field.value = preference;
  }
  for (const field of fields) field.addEventListener('change', () => {
    preference = field.value;
    try { localStorage.setItem('sedir-theme', preference); } catch {}
    render();
  });
  scheme.addEventListener('change', render);
  render();
})();


// Masaüstünde oda her açılışta başka bir yerel adreste çalışır ve tarayıcı deposu boş gelir.
// Bu yüzden tercihler uygulamanın kendi dosyasında durur. Aygıt kimlikleri adrese bağlıdır, taşınmaz.
for (const [key, value] of Object.entries(window.sedirDesktop?.prefs ?? {})) {
  try {
    localStorage.setItem(key, key === 'sedir-ses' ? JSON.stringify({ ...JSON.parse(value), input: '', output: '' }) : value);
  } catch {}
}
function remember(key, value) {
  window.sedirDesktop?.savePref(key, value);
  localStorage.setItem(key, value);
}

const el = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [
  node.id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), node,
]));
const inviteId = () => new URL(location.href).searchParams.get('oda');
if (window.sedirDesktop?.onUpdate) {
  const desktop = window.sedirDesktop;
  const badge = el.roomUpdate, panel = el.updatePanel;
  function positionUpdate() {
    const rect = badge.getBoundingClientRect();
    panel.style.top = (rect.bottom + 8) + 'px';
    panel.style.right = Math.max(10, Math.min(innerWidth - 330, innerWidth - rect.right)) + 'px';
  }
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') positionUpdate();
  });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) positionUpdate();
  });
  desktop.onUpdate(({message, action, percent, hosting}) => {
    badge.hidden = !message;
    if (!message) {
      if (panel.matches(':popover-open')) panel.hidePopover();
      return;
    }
    const ready = Boolean(action);
    badge.classList.toggle('ready', ready);
    badge.title = badge.ariaLabel = el.updateMessage.textContent = message;
    badge.querySelector('span').textContent = ready ? 'Yeni sürüm' : '%' + percent;
    el.updateProgress.hidden = ready;
    el.updateProgress.value = percent ?? 0;
    el.updateNow.hidden = !ready;
    el.updateNow.textContent = action;
    el.updateDetail.textContent = !ready ? 'İndirme sürerken sohbete devam edebilirsin.'
      : action.startsWith('İndirme') ? 'Mac paketini GitHub üzerinden indirebilirsin.'
      : hosting ? 'Şimdi güncellersen bu bilgisayarda açtığın oda herkes için kapanacak.'
      : 'Şimdi güncellersen odadan ayrılırsın. ' + (desktop.platform === 'darwin' ? 'Ertelersen sonraki açılışta hazır bekler.' : 'Ertelersen uygulamayı kapatınca güncelleme kurulur.');
    if (panel.matches(':popover-open')) positionUpdate();
  });
  el.updateNow.onclick = async () => {
    el.updateNow.disabled = true;
    try { await desktop.update(); panel.hidePopover(); }
    catch { el.updateDetail.textContent = 'Güncelleme başlatılamadı. Tekrar dene.'; }
    finally { el.updateNow.disabled = false; }
  };
}
const publicHost = window.sedirDesktop?.remote ?? (() => {
  if (location.hostname !== '127.0.0.1') return null;
  const value = new URLSearchParams(location.search).get('yayin');
  return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(value ?? '') ? value : null;
})();
// Oyun sesi işlenmeden gitsin; odadaki konuşmalar yayına geri karışmasın.
const streamAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true };
const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }];
// Gürültü engelleme: off, normal (tarayıcının süzgeci) ya da strong (üstüne RNNoise).
const sound = { noise: 'strong', soften: true, cues: true, input: '', output: '' };
try {
  const saved = JSON.parse(localStorage.getItem('sedir-ses') ?? '{}');
  if (['off', 'normal', 'strong'].includes(saved.noise)) sound.noise = saved.noise;
  for (const key of ['input', 'output']) if (typeof saved[key] === 'string') sound[key] = saved[key];
  if (typeof saved.soften === 'boolean') sound.soften = saved.soften;
  if (typeof saved.cues === 'boolean') sound.cues = saved.cues;
} catch {}
const audioConstraints = (id = sound.input) => ({ audio: { ...(id && { deviceId: { exact: id } }), echoCancellation: true, noiseSuppression: sound.noise !== 'off', autoGainControl: false } });
const cue = name => { if (sound.cues) playCue(name, sound.output); };

// Bağlantısı kopup aynı adla dönen kişi için giriş çıkış sesi çalınmaz.
function peopleCues(state, before, now) {
  if (!before.length) {
    if (!state.greeted) cue('join');
    state.greeted = true;
    return;
  }
  const missing = (from, other) => from.some(person => person.id !== state.id &&
    !other.some(each => each.id === person.id || each.name === person.name));
  if (!state.deaf) {
    if (missing(now, before)) cue('join');
    if (missing(before, now)) cue('leave');
  }
  const was = before.find(person => person.id === state.id)?.silenced;
  const is = now.find(person => person.id === state.id)?.silenced;
  if (!state.muted && Boolean(was) !== Boolean(is)) cue(is ? 'micOff' : 'micOn');
}

let session = null;
let joining = false;

const initial = name => [...name][0].toLocaleUpperCase('tr');

function setButton(button, icon, label) {
  button.querySelector('use').setAttribute('href', '#i-' + icon);
  button.querySelector('span').textContent = button.dataset.kisa ?? label;
  button.title = label;
  button.setAttribute('aria-label', label);
}

const isMobile = matchMedia('(max-width: 759px)');
const rooms = createRooms({
  el, remember, drawIcon,
  move(target) {
    const state = session;
    if (!state || state.wanted !== null || target === state.channel) return;
    state.wanted = target;
    state.polling?.abort();
    rooms.render(state);
  },
  rename: names => call(session, 'rename', { names }),
});
const chat = createChat({
  el,
  isVisible: () => !el.room.hidden && !document.fullscreenElement && !el.stage.classList.contains('dolu') &&
    el.room.dataset.pane === 'chat' && (isMobile.matches || !el.room.classList.contains('yan-kapali')),
  addVideo,
  send: async text => {
    try { await call(session, 'chat', { text }); } catch (error) { return error.message; }
  },
});
const video = createVideoRoom({
  el,
  isDeaf: () => Boolean(session?.deaf),
  onChange: () => { if (session) renderStage(session); },
  send: async payload => {
    const state = session;
    if (!state) return;
    try { await call(state, 'watch', payload); } catch (error) { if (isActive(state)) el.roomNote.textContent = error.message; }
  },
});

const okey = createOkey({
  el,
  onChange: () => { if (session) renderStage(session); },
  send: async payload => {
    const state = session;
    if (!state) return 'Oda kapalı.';
    try { await call(state, 'okey', payload); } catch (error) { return error.message; }
  },
});

async function toggleOkey() {
  const state = session;
  if (!state) return;
  if (state.okeyHidden || !okey.active || state.view !== 'okey') {
    state.okeyHidden = false;
    state.view = 'okey';
    if (!okey.active && !await okey.open()) return;
    if (isMobile.matches) showPane('okey');
  } else {
    // Masa arkada sürer; düğme yeniden açar.
    state.okeyHidden = true;
    state.view = null;
  }
  if (isActive(state)) renderStage(state);
}

async function addVideo(url) {
  const state = session;
  if (!state) return 'Oda kapalı.';
  if (!isYoutube(url)) return 'Bu bir YouTube bağlantısı değil.';
  try {
    if (!video.current) state.view = 'video';
    await call(state, 'watch', { action: 'add', url });
  } catch (error) { return error.message; }
}

// Ad bir kez yazılır; sonraki girişlerde yalnızca gösterilir.
function showName(editing = false) {
  const name = el.name.value.trim();
  const known = Boolean(name) && !editing;
  el.knownName.hidden = !known;
  el.name.hidden = el.nameLabel.hidden = known;
  if (known) {
    el.knownName.querySelector('.minder').textContent = initial(name);
    el.knownName.querySelector('strong').textContent = name;
  }
  return known;
}
el.changeName.addEventListener('click', () => {
  showName(true);
  el.name.focus();
  el.name.select();
});

function lobby(message = '') {
  const invited = inviteId() !== null;
  el.lobby.hidden = false;
  el.room.hidden = true;
  el.lobbyTitle.textContent = invited ? 'Sohbete katıl' : 'Kendi odanı aç';
  const known = showName();
  el.lobbyDetail.textContent = invited ? (known ? 'Davet edildiğin odaya katıl.' : 'Adını yaz ve davet edildiğin odaya katıl.') :
    'Arkadaşlarınla konuş, ekranını paylaş veya birlikte video izle.';
  el.join.querySelector('span').textContent = invited ? 'Odaya katıl' : 'Oda aç';
  el.newRoom.hidden = !invited || Boolean(window.sedirDesktop);
  el.backHome.hidden = !window.sedirDesktop;
  el.lobbyError.textContent = message;
}

async function api(action, payload, signal = AbortSignal.timeout(8_000)) {
  const result = await fetch('/api/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal,
  });
  if (!result.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Sunucu hazırlanıyor. Biraz sonra tekrar dene.');
  }
  const data = await result.json();
  if (!result.ok) throw Object.assign(new Error(data.error), { status: result.status });
  return data;
}

function isActive(state) {
  return session === state && !state.abort.signal.aborted;
}

function call(state, action, payload = {}) {
  return api(action, { ...payload, token: state.token }, AbortSignal.any([state.abort.signal, AbortSignal.timeout(8_000)]));
}

function status(state) {
  if (!isActive(state)) return;
  const others = [...state.peers.values()];
  const connected = others.filter(peer => peer.pc.connectionState === 'connected').length;
  const failed = others.some(peer => peer.problem || peer.pc.connectionState === 'failed');
  const disconnected = others.some(peer => peer.pc.connectionState === 'disconnected');
  el.statusDot.classList.toggle('live', !state.offline && !failed && (!others.length || connected === others.length));
  el.status.textContent = state.offline ? 'Oda bağlantısı yeniden kuruluyor…' :
    failed ? 'Bir ses bağlantısı kurulamadı' :
    connected < others.length ? 'Ses bağlantısı kuruluyor…' :
    !others.length ? 'Davet bağlantısını paylaş' : 'Ses bağlantısı açık';
  el.retry.hidden = !failed && !disconnected;
}

function micError(err) {
  if (!navigator.mediaDevices?.getUserMedia) return 'Mikrofon için uygulamayı HTTPS veya localhost üzerinden aç.';
  if (err.name === 'NotAllowedError' || err.name === 'SecurityError') return 'Tarayıcıda mikrofon iznini aç veya mikrofonsuz devam et.';
  if (err.name === 'NotFoundError') return 'Mikrofon bulunamadı. Bir mikrofon bağla veya mikrofonsuz devam et.';
  return 'Mikrofon açılamadı. Cihazını kontrol et veya mikrofonsuz devam et.';
}

function audioMeter(state, stream) {
  if (!state.context || !stream?.getAudioTracks().length) return null;
  try {
    const source = state.context.createMediaStreamSource(stream);
    const analyser = state.context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    return { source, analyser, data: new Float32Array(analyser.fftSize), lastVoice: -1000 };
  } catch {
    return null;
  }
}

let noiseModel = null;
function noFilter() {
  console.warn('Gürültü süzgeci açılamadı.');
  el.roomNote.textContent = 'Güçlü gürültü engelleme açılamadı, standart süzgeç kullanılıyor.';
  return null;
}
function loadNoiseModel() {
  noiseModel ??= fetch('/rnnoise.wasm').then(response => response.arrayBuffer()).then(bytes => WebAssembly.compile(bytes))
    .catch(error => { noiseModel = null; throw error; });
  return noiseModel;
}

function loadWorklet(state) {
  state.worklet ??= state.context.audioWorklet.addModule('/voice.js');
  return state.worklet;
}

// Mikrofonu voice.js'ten geçirir. İşlemci açılamazsa ham ses gider, kimse sessiz kalmaz.
async function prepareVoice(state) {
  const { context, stream } = state;
  state.voice?.source.disconnect();
  state.voice?.node.disconnect();
  state.voice = null;
  if (!context?.audioWorklet || !stream) return;
  try {
    await loadWorklet(state);
    const noise = sound.noise === 'strong' ? await loadNoiseModel().catch(noFilter) : null;
    if (!isActive(state) || state.stream !== stream) return;
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'sedir-voice', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { role: 'send', noise },
    });
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    source.connect(node).connect(destination);
    node.port.onmessage = ({ data }) => {
      if (data === 'no-filter') noFilter();
      if (data !== 'clipped' || !isActive(state) || state.clipped) return;
      state.clipped = true;
      el.roomNote.textContent = 'Mikrofonun bağırınca tavana vuruyor. Bilgisayarının ses ayarlarından mikrofon giriş düzeyini biraz düşür.';
    };
    state.voice = { source, node, track: destination.stream.getAudioTracks()[0] };
  } catch (error) { console.warn('Ses dengeleme açılamadı.', error); }
}

const myself = state => state.people.find(person => person.id === state.id);

// Gelen konuşmayı dinleyenin tarafında da yumuşatır. Uzak ses ancak bir oynatıcıya da bağlıysa akar.
async function routeVoice(state, peer) {
  const { stream } = peer;
  if (!stream) return;
  const soft = sound.soften && state.context?.audioWorklet && state.context.state === 'running';
  if (soft && !peer.soft) {
    try {
      await loadWorklet(state);
      if (state.peers.get(peer.id) !== peer || peer.stream !== stream || peer.soft) return;
      const source = state.context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(state.context, 'sedir-voice', {
        channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { role: 'listen' },
      });
      const destination = state.context.createMediaStreamDestination();
      destination.channelCount = 1;
      source.connect(node).connect(destination);
      const pump = new Audio();
      pump.muted = true;
      pump.srcObject = stream;
      void pump.play().catch(() => {});
      peer.soft = { source, node, pump, stream: destination.stream };
    } catch (error) { console.warn('Gelen ses yumuşatılamadı.', error); }
  } else if (!soft) dropSoft(peer);
  const wanted = peer.soft?.stream ?? stream;
  if (peer.audio.srcObject === wanted) return;
  peer.audio.srcObject = wanted;
  startPlayback(state, peer.audio);
}

function dropSoft(peer) {
  if (!peer.soft) return;
  peer.soft.source.disconnect();
  peer.soft.node.disconnect();
  peer.soft.pump.srcObject = null;
  peer.soft = null;
}

function voiceTrack(state) {
  if (myself(state)?.silenced) return null;
  return state.voice && state.context.state === 'running' ? state.voice.track : state.stream?.getAudioTracks()[0] ?? null;
}

function setSpeaking(row, speaking) {
  if (row.speaking === speaking) return;
  row.speaking = speaking;
  row.node.classList.toggle('konusuyor', speaking);
  personDetail(row);
}

function personDetail(row) {
  const { person } = row;
  const quiet = session?.quiet.has(person.id);
  row.detail.textContent = [
    person.silenced && 'herkes için susturuldu',
    quiet && 'sende sessiz',
    person.screen && 'yayında',
    person.music && 'dosya çalıyor',
    !person.silenced && (person.muted ? 'mikrofon kapalı' : row.speaking && 'konuşuyor'),
  ].filter(Boolean).join(', ') || 'dinliyor';
  const sign = person.silenced ? 'ban' : quiet ? 'volume-off' : person.muted ? 'mic-off' : 'mic';
  row.sign.querySelector('use').setAttribute('href', '#i-' + sign);
  row.sign.classList.toggle('kapali', sign !== 'mic');
}

function updateMeters(state) {
  for (const [id, row] of state.rows) {
    const meter = id === state.id ? state.localMeter : state.peers.get(id)?.meter;
    if (!meter || row.person.muted || row.person.silenced || (id !== state.id && state.deaf)) {
      setSpeaking(row, false);
      continue;
    }
    meter.analyser.getFloatTimeDomainData(meter.data);
    let energy = 0;
    for (const sample of meter.data) energy += sample * sample;
    const now = performance.now();
    if (Math.sqrt(energy / meter.data.length) > 0.023) meter.lastVoice = now;
    setSpeaking(row, now - meter.lastVoice < 280);
  }
}

function drawIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ikon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'use'));
  svg.firstChild.setAttribute('href', '#i-' + name);
  return svg;
}

// Kişiye basınca ses düzeyi ve susturma menüsü açılır. Kendi satırın yalnızca bilgi gösterir.
function personRow(state, person) {
  const node = document.createElement('li');
  node.className = 'kisi';
  const own = person.id === state.id;
  const body = document.createElement(own ? 'div' : 'button');
  body.className = 'kisi-govde';
  const seat = document.createElement('span');
  seat.className = 'minder renk-' + person.seat % 6;
  seat.setAttribute('aria-hidden', 'true');
  seat.textContent = initial(person.name);
  const text = document.createElement('span');
  text.className = 'kisi-yazi';
  const name = document.createElement('strong');
  name.textContent = person.name + (own ? ' (sen)' : '');
  const detail = document.createElement('small');
  text.append(name, detail);
  const sign = drawIcon('mic');
  body.append(seat, text, sign);
  if (!own) {
    body.type = 'button';
    body.title = person.name + ' için ses ve susturma';
    body.setAttribute('aria-haspopup', 'true');
    body.addEventListener('click', () => openMenu(person.id, body));
  }
  node.append(body);
  return { node, detail, sign, person, speaking: false };
}

// Oda değiştirenin bağlantı kimliği yenilenir, `who` aynı kalır; ona verdiğin ses düzeyi kaybolmaz.
const whoIs = (state, id) => state.people.find(person => person.id === id)?.who ?? id;

let menuId = null;
function openMenu(id, anchor) {
  menuId = id;
  renderMenu();
  el.personMenu.showPopover();
  const from = anchor.getBoundingClientRect();
  const box = el.personMenu.getBoundingClientRect();
  const beside = innerWidth >= 1100;
  el.personMenu.style.left = Math.max(8, Math.min(beside ? from.right + 8 : from.left, innerWidth - box.width - 8)) + 'px';
  el.personMenu.style.top = Math.max(8, Math.min(beside ? from.top : from.bottom + 8, innerHeight - box.height - 8)) + 'px';
}

function renderMenu() {
  const person = session?.people.find(each => each.id === menuId);
  if (!person) {
    if (el.personMenu.matches(':popover-open')) el.personMenu.hidePopover();
    return;
  }
  el.menuName.textContent = person.name;
  el.menuVolume.value = String(Math.round((session.volumes.get(whoIs(session, person.id)) ?? 1) * 100));
  el.menuVolume.setAttribute('aria-label', person.name + ' ses seviyesi');
  const quiet = session.quiet.has(whoIs(session, person.id));
  setButton(el.menuQuiet, quiet ? 'volume' : 'volume-off', quiet ? 'Bende sesini aç' : 'Yalnızca bende sustur');
  setButton(el.menuSilence, person.silenced ? 'mic' : 'ban', person.silenced ? 'Herkes için sesini aç' : 'Herkes için sustur');
}
el.menuVolume.addEventListener('input', () => {
  if (!session) return;
  const level = Number(el.menuVolume.value) / 100;
  session.volumes.set(whoIs(session, menuId), level);
  const peer = session.peers.get(menuId);
  if (peer) peer.audio.volume = level;
});
el.menuQuiet.addEventListener('click', () => {
  if (!session) return;
  const who = whoIs(session, menuId);
  if (!session.quiet.delete(who)) session.quiet.add(who);
  applyMutes(session);
  renderPeople(session, session.people);
});
el.menuSilence.addEventListener('click', () => {
  const person = session?.people.find(each => each.id === menuId);
  if (person) void silence(person.id, !person.silenced);
});
el.unsilence.addEventListener('click', () => { if (session) void silence(session.id, false); });

function renderPeople(state, people) {
  const ids = new Set(people.map(person => person.id));
  for (const [id, row] of state.rows) {
    if (!ids.has(id)) {
      row.node.remove();
      state.rows.delete(id);
    }
  }
  for (const person of people) {
    let row = state.rows.get(person.id);
    if (!row) {
      row = personRow(state, person);
      state.rows.set(person.id, row);
      el.people.append(row.node);
    }
    row.person = person;
    row.node.classList.toggle('sessiz', person.muted || Boolean(person.silenced));
    personDetail(row);
  }
  if (menuId) renderMenu();
  el.count.textContent = people.length;
}

function closePeer(peer) {
  dropSoft(peer);
  peer.meter?.source.disconnect();
  peer.pc.close();
  peer.audio.srcObject = null;
  peer.audio.remove();
  peer.music.srcObject = null;
  peer.music.remove();
  peer.screenAudio.srcObject = null;
  peer.screenAudio.remove();
}

// Dosya ve yayın sesi (3. ve 4. bölüm) stereo gitsin; konuşma (1. bölüm) tek kanal ama yüksek kalitede.
function stereo(sdp) {
  return sdp.split(/(?=^m=)/m).map((section, index) => index === 0 || index === 2 ? section :
    section.replace(/^(a=rtpmap:(\d+) opus[^]*?a=fmtp:\2 [^\r\n]*)/m,
      index === 1 ? '$1;maxaveragebitrate=64000' : '$1;stereo=1;sprop-stereo=1;maxaveragebitrate=192000')).join('');
}

function outgoing(state, peer, data) {
  peer.sending = peer.sending.then(() => call(state, 'signal', { to: peer.id, data })).catch(() => {
    if (!isActive(state) || state.peers.get(peer.id) !== peer) return;
    peer.problem = true;
    status(state);
  });
  return peer.sending;
}

function runPeer(state, peer, operation) {
  peer.work = peer.work.then(operation).catch(() => {
    if (!isActive(state) || state.peers.get(peer.id) !== peer) return;
    peer.problem = true;
    status(state);
  });
  return peer.work;
}

async function sendDescription(state, peer, description) {
  await peer.pc.setLocalDescription({ type: description.type, sdp: stereo(description.sdp) });
  await outgoing(state, peer, { description: peer.pc.localDescription.toJSON() });
}

async function offer(state, peer, restart = false) {
  if (peer.pc.signalingState === 'have-local-offer' && restart) {
    await peer.pc.setLocalDescription({ type: 'rollback' });
  }
  if (peer.pc.signalingState !== 'stable') return;
  const description = await peer.pc.createOffer({ iceRestart: restart });
  await sendDescription(state, peer, description);
}

function createAudio(state, level) {
  const audio = document.createElement('audio');
  audio.autoplay = true;
  audio.muted = state.deaf;
  audio.volume = level;
  audio.playsInline = true;
  el.audio.append(audio);
  if (sound.output && audio.setSinkId) {
    void audio.setSinkId(sound.output).catch(() => {
      if (isActive(state)) el.deviceNote.textContent = 'Ses çıkışı açılamadı. Ayarlardan yeniden seç.';
    });
  }
  return audio;
}

function startPlayback(state, audio) {
  void audio.play().catch(() => {
    if (isActive(state) && !state.deaf) {
      el.roomNote.textContent = 'Tarayıcı sesi durdurdu. Sesi kapatıp yeniden aç.';
    }
  });
}

// Yayını ya da dosyayı kendinde kapatan kişiye o bölüm hiç gönderilmez.
function hides(state, id, kind) {
  return Boolean(state.people.find(person => person.id === id)?.hide[kind]);
}

function applyMutes(state) {
  for (const peer of state.peers.values()) {
    const person = state.people.find(each => each.id === peer.id);
    peer.audio.muted = state.deaf || Boolean(person?.silenced) || state.quiet.has(whoIs(state, peer.id));
    peer.music.muted = state.deaf || state.hidden.music || Boolean(person?.silenced) || state.quiet.has(whoIs(state, peer.id));
    peer.screenAudio.muted = state.deaf || state.hidden.screen || peer.id !== state.focusId;
  }
}

async function setHidden(state, kind, hidden) {
  if (state.hideBusy) return;
  state.hideBusy = true;
  const show = value => {
    state.hidden = { ...state.hidden, [kind]: value };
    if (kind === 'screen' && value && video.current && !video.hidden) state.view = 'video';
    refreshMedia(state);
  };
  show(hidden);
  try {
    await call(state, 'hide', { kind, hidden });
  } catch (error) {
    if (!isActive(state)) return;
    show(!hidden);
    el.roomNote.textContent = error.message;
  } finally {
    state.hideBusy = false;
  }
}

// Kamera durumu aynı WebRTC bağlantısında iletilir. Ekran paylaşımından bağımsızdır.
function announceCamera(state, peer) {
  if (peer.cameraChannel?.readyState === 'open') {
    peer.cameraChannel.send(state.cameraStream ? 'on' : 'off');
  }
}

function bindCameraChannel(state, peer, channel) {
  if (channel.label !== 'sedir-camera' || peer.cameraChannel) return channel.close();
  peer.cameraChannel = channel;
  channel.onopen = () => announceCamera(state, peer);
  if (channel.readyState === 'open') announceCamera(state, peer);
  channel.onmessage = event => {
    peer.cameraOn = event.data === 'on';
    renderCameras(state);
  };
  channel.onclose = () => {
    peer.cameraOn = false;
    renderCameras(state);
  };
}

function renderCameras(state) {
  if (!isActive(state)) return;
  const active = Boolean(state.cameraStream);
  const action = active ? 'Kamerayı kapat' : state.cameraRequest ? 'Kamera isteğini iptal et' : 'Kamerayı aç';
  el.camera.title = action;
  el.camera.setAttribute('aria-label', action);
  el.camera.setAttribute('aria-pressed', String(active));
  el.camera.querySelector('span').textContent = state.cameraRequest ? 'İptal' : 'Kamera';
  const feeds = new Map();
  if (active) feeds.set(state.id, ['Sen', state.cameraStream]);
  for (const person of state.people) {
    const peer = state.peers.get(person.id);
    if (peer?.cameraOn && peer.cameraStream) feeds.set(person.id, [person.name, peer.cameraStream]);
  }
  for (const tile of [...el.cameras.children]) {
    if (feeds.has(tile.dataset.id)) continue;
    tile.firstChild.srcObject = null;
    tile.remove();
  }
  for (const [id, [name, stream]] of feeds) {
    let tile = [...el.cameras.children].find(item => item.dataset.id === id);
    if (!tile) {
      tile = document.createElement('button');
      tile.type = 'button';
      tile.dataset.id = id;
      tile.classList.toggle('self', id === state.id);
      const preview = document.createElement('video');
      preview.muted = preview.autoplay = preview.playsInline = true;
      tile.append(preview, document.createElement('span'));
      tile.onclick = () => {
        if (document.fullscreenElement === tile) void document.exitFullscreen();
        else if (tile.requestFullscreen) void tile.requestFullscreen().catch(() => {});
        else preview.webkitEnterFullscreen?.();
      };
      el.cameras.append(tile);
    }
    tile.title = name + ' · Tam ekran';
    tile.lastChild.textContent = name;
    if (tile.firstChild.srcObject !== stream) tile.firstChild.srcObject = stream;
  }
  el.cameras.hidden = !feeds.size;
}

function stopCamera(state) {
  state.cameraRequest = null;
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.cameraStream = null;
  if (!isActive(state)) return;
  renderCameras(state);
  for (const peer of state.peers.values()) announceCamera(state, peer);
  void syncAllTracks(state);
}

async function toggleCamera(state) {
  if (!state || state.wanted != null) return;
  if (state.cameraStream || state.cameraRequest) return stopCamera(state);
  const request = state.cameraRequest = {};
  renderCameras(state);
  el.roomNote.textContent = '';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 } },
    });
    if (!isActive(state) || state.cameraRequest !== request || state.wanted != null) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') {
      stream.getTracks().forEach(item => item.stop());
      throw new Error();
    }
    state.cameraStream = stream;
    track.onended = () => {
      if (state.cameraStream === stream) stopCamera(state);
    };
    void syncAllTracks(state);
    for (const peer of state.peers.values()) announceCamera(state, peer);
  } catch (error) {
    if (isActive(state) && state.cameraRequest === request) {
      el.roomNote.textContent = error.name === 'NotAllowedError' ? 'Kamera izni verilmedi. Gizlilik ayarlarından izin verip tekrar dene.' :
        error.name === 'NotFoundError' ? 'Kamera bulunamadı.' : 'Kamera açılamadı. Başka bir uygulama kullanıyor olabilir.';
    }
  } finally {
    if (state.cameraRequest === request) {
      state.cameraRequest = null;
      renderCameras(state);
    }
  }
}

el.camera.addEventListener('click', () => void toggleCamera(session));

async function syncOutgoingTracks(state, peer) {
  const [voice, video, music, screenAudio, camera] = peer.pc.getTransceivers();
  if (!screenAudio || peer.pc.signalingState === 'closed') return;
  for (const transceiver of [voice, video, music, screenAudio]) transceiver.direction = 'sendrecv';
  if (camera) camera.direction = 'sendrecv';
  if (!peer.grouped) {
    // Aynı akışta olmaları görüntü ile sesi eş zamanlı tutar.
    const stream = new MediaStream();
    for (const { sender } of [video, screenAudio]) sender.setStreams?.(stream);
    peer.grouped = true;
  }
  await Promise.all([
    camera?.sender.replaceTrack(state.cameraStream?.getVideoTracks()[0] ?? null),
    voice.sender.replaceTrack(voiceTrack(state)),
    video.sender.replaceTrack(hides(state, peer.id, 'screen') ? null : state.screenStream?.getVideoTracks()[0] ?? null),
    music.sender.replaceTrack(hides(state, peer.id, 'music') || myself(state)?.silenced ? null :
      state.effect?.destination?.stream.getAudioTracks()[0] ?? state.musicSource?.track ?? null),
    screenAudio.sender.replaceTrack(hides(state, peer.id, 'screen') ? null : state.screenStream?.getAudioTracks()[0] ?? null),
  ]);
}

function syncAllTracks(state) {
  return Promise.all([...state.peers.values()].map(peer =>
    runPeer(state, peer, () => syncOutgoingTracks(state, peer))));
}

function addPeer(state, id) {
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  const audio = createAudio(state, state.volumes.get(whoIs(state, id)) ?? 1);
  const music = createAudio(state, musicLevel());
  const screenAudio = createAudio(state, streamLevel());
  const peer = {
    id, pc, audio, music, screenAudio, grouped: false, slowFor: 0, initiator: state.id < id, screenStream: null,
    sending: Promise.resolve(), work: Promise.resolve(), pending: [], meter: null, stream: null, soft: null, problem: false,
  };
  state.peers.set(id, peer);
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) void outgoing(state, peer, { candidate: candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      peer.problem = false;
      void tuneScreen(state);
    }
    status(state);
  };
  pc.ontrack = ({ track, transceiver }) => {
    const stream = new MediaStream([track]);
    const position = pc.getTransceivers().indexOf(transceiver);
    if (position === 4) {
      peer.cameraStream = stream;
      renderCameras(state);
    } else if (position === 1) {
      peer.screenStream = stream;
      track.addEventListener('unmute', () => refreshMedia(state));
      refreshMedia(state);
    } else if (position === 2) {
      music.srcObject = stream;
      startPlayback(state, music);
    } else if (position === 3) {
      screenAudio.srcObject = stream;
      startPlayback(state, screenAudio);
    } else if (position === 0) {
      dropSoft(peer);
      peer.stream = stream;
      peer.meter?.source.disconnect();
      peer.meter = audioMeter(state, stream);
      void routeVoice(state, peer);
    }
  };
  pc.ondatachannel = event => bindCameraChannel(state, peer, event.channel);
  if (peer.initiator) {
    bindCameraChannel(state, peer, pc.createDataChannel('sedir-camera'));
    for (const kind of ['audio', 'video', 'audio', 'audio', 'video']) pc.addTransceiver(kind, { direction: 'sendrecv' });
    void runPeer(state, peer, async () => {
      await syncOutgoingTracks(state, peer);
      await offer(state, peer);
    });
  }
}

function streamChoice() {
  const data = new FormData(el.streamSettings);
  const height = Number(data.get('height'));
  const fps = Number(data.get('fps'));
  return { height, fps, limitless: fps > 60, video: { width: { max: height * 16 / 9 }, height: { max: height }, frameRate: { ideal: fps, max: fps } } };
}

// İzleyicinin de açabildiği biçimler içinden ekran kartının kodladığı ilkini seçer.
async function pickCodec(codecs, video) {
  // İstenen hızı kodlayan yoksa bir alt hızda ekran kartı aranır; işlemci son çaredir.
  for (const framerate of [video.framerate, 120, 60, 30].filter((rate, index) => !index || rate < video.framerate)) {
    for (const type of ['video/H265', 'video/AV1', 'video/H264']) {
      for (const codec of codecs.filter(item => item.mimeType === type)) {
        const contentType = type + (codec.sdpFmtpLine ? ';' + codec.sdpFmtpLine : '');
        const info = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { ...video, framerate, contentType } }).catch(() => null);
        if (info?.supported && info.smooth && info.powerEfficient) return codec;
      }
    }
  }
  return codecs.find(item => item.mimeType === 'video/H264');
}

// Üst sınırlar kaliteyi belirler; bağlantı yetmezse WebRTC hızı kendisi düşürür.
async function tuneScreen(state) {
  const track = state.screenStream?.getVideoTracks()[0];
  if (!track) return;
  const { fps } = streamChoice();
  const { width = 1920, height = 1080 } = track.getSettings();
  // 60 fps üstünde kareler birbirine çok benzer; yarım kat fazla hız yeter.
  const bitrate = Math.min(60_000_000, Math.round(width * height * Math.min(fps, 60) / 10 * (fps > 60 ? 1.5 : 1)));
  await Promise.all([...state.peers.values()].map(async peer => {
    const { pc } = peer;
    const sender = pc.getTransceivers()[1]?.sender;
    if (pc.connectionState !== 'connected' || !sender) return;
    const codec = await pickCodec(sender.getParameters().codecs ?? [], { width, height, bitrate, framerate: fps }).catch(() => null);
    const apply = codec => {
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) return;
      Object.assign(parameters.encodings[0], { maxBitrate: bitrate, maxFramerate: fps }, codec && { codec });
      parameters.degradationPreference = peer.slowFor >= 5 ? 'maintain-framerate' : 'maintain-resolution';
      return sender.setParameters(parameters);
    };
    // Biçim seçimini desteklemeyen tarayıcıda sınırlar yine uygulanır.
    await apply(codec).catch(() => apply()).catch(() => {});
  }));
}

async function changeStream(state) {
  const track = state.screenStream?.getVideoTracks()[0];
  if (!track) return;
  try {
    await track.applyConstraints(streamChoice().video);
    for (const peer of state.peers.values()) peer.slowFor = 0;
    await tuneScreen(state);
  } catch {
    if (isActive(state)) el.roomNote.textContent = 'Yayın kalitesi değiştirilemedi. Yayını yeniden başlat.';
  }
}

// Önce tam çözünürlük denenir. 60 fps ya da sınırsız seçiliyken bir izleyiciye giden kare hızı 5 saniye
// düşük kalırsa o izleyici için çözünürlük feda edilir; hareketsiz ekran buna sayılmaz.
function keepSmooth(state, peer, reports) {
  if (peer.slowFor >= 5 || streamChoice().fps < 60) return;
  const video = [...reports.values()].filter(report => report.kind === 'video');
  const source = video.find(report => report.type === 'media-source')?.framesPerSecond ?? 0;
  const sent = video.find(report => report.type === 'outbound-rtp')?.framesPerSecond ?? 0;
  peer.slowFor = source >= 30 && sent < Math.min(source, 60) * 0.75 ? peer.slowFor + 1 : 0;
  if (peer.slowFor === 5) void tuneScreen(state);
}

async function readStats(state) {
  const owner = focused(state);
  const sharing = owner?.id === state.id;
  const peers = sharing ? [...state.peers.values()].filter(peer => !hides(state, peer.id, 'screen')) : [state.peers.get(owner?.id)].filter(Boolean);
  let worst;
  for (const peer of peers) {
    const screen = peer.pc.getTransceivers()[1];
    if (!screen) continue;
    const reports = await (sharing ? screen.sender : screen.receiver).getStats().catch(() => new Map());
    if (sharing) keepSmooth(state, peer, reports);
    for (const report of reports.values()) {
      if (report.type !== (sharing ? 'outbound-rtp' : 'inbound-rtp') || report.kind !== 'video' || !report.frameWidth) continue;
      const bytes = report.bytesSent ?? report.bytesReceived;
      const last = peer.lastStats;
      peer.lastStats = { bytes, time: report.timestamp };
      const speed = last && bytes >= last.bytes ? (bytes - last.bytes) * 8 / (report.timestamp - last.time) / 1000 : null;
      if (!worst || (report.framesPerSecond ?? 0) < (worst.report.framesPerSecond ?? 0)) worst = { report, speed };
    }
  }
  if (!isActive(state)) return;
  const { report, speed } = worst ?? {};
  const fps = Math.round(report?.framesPerSecond ?? 0);
  el.liveQuality.textContent = report ? Math.min(report.frameWidth, report.frameHeight) + 'p ' + fps + ' fps' : '';
  const limit = { bandwidth: 'İnternet hızı kaliteyi sınırlıyor.', cpu: 'Bilgisayarın hızı kaliteyi sınırlıyor.' }[report?.qualityLimitationReason];
  el.streamStats.textContent = !report ? (sharing ? 'Odada izleyen olunca yayın hızı burada görünür.' : '') : [
    (sharing ? 'Giden: ' : 'Gelen: ') + report.frameWidth + '×' + report.frameHeight + ', ' + fps + ' fps' +
      (speed === null ? '' : ', ' + speed.toFixed(1).replace('.', ',') + ' Mb/sn') + '.',
    report.powerEfficientEncoder !== undefined && 'Görüntüyü ' + (report.powerEfficientEncoder ? 'ekran kartı' : 'işlemci') + ' hazırlıyor.',
    limit,
  ].filter(Boolean).join(' ');
}

async function receive(state, peer, data) {
  if (data.restart === true) {
    if (peer.initiator) await offer(state, peer, true);
    return;
  }
  if (data.description) {
    await peer.pc.setRemoteDescription(data.description);
    for (const candidate of peer.pending.splice(0)) {
      await peer.pc.addIceCandidate(candidate).catch(() => {});
    }
    if (data.description.type === 'offer') {
      await syncOutgoingTracks(state, peer);
      await sendDescription(state, peer, await peer.pc.createAnswer());
    }
  } else if (data.candidate) {
    if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
    else peer.pending.push(data.candidate);
  }
}

// Kopan kişi giriş ekranına atılmaz: aynı odaya aynı adla kendiliğinden geri girer.
// Mikrofon, yayın ve çalan dosya açık kalır; yalnızca oda bağlantısı yeniden kurulur.
async function rejoin(state, channel = state.channel) {
  const access = await api('join', { name: state.name, room: state.room, channel, muted: state.muted, previous: state.token, ...rooms.remembered(state.room) },
    AbortSignal.any([state.abort.signal, AbortSignal.timeout(70_000)]));
  if (!isActive(state)) {
    leaveRequest(access);
    return;
  }
  for (const peer of state.peers.values()) closePeer(peer);
  state.peers.clear();
  renderCameras(state);
  for (const row of state.rows.values()) row.node.remove();
  state.rows.clear();
  if (access.epoch !== state.epoch) {
    if (channel === state.channel) chat.restart();
    else chat.reset();
    video.reset();
    okey.reset();
  }
  Object.assign(state, access, { people: [], hidden: { screen: false, music: false } });
  for (const [kind, source] of [['screen', state.screenStream], ['music', state.musicSource]]) {
    if (!source) continue;
    try { await call(state, 'media', { kind, active: true }); }
    catch (error) {
      if (!isActive(state)) return;
      // Bu arada başkası yayına başladıysa onunki sürer.
      if (error.status === 409) await stopMedia(state, kind);
      else throw error;
    }
  }
}

async function changeRoom(state) {
  const target = state.wanted;
  const sharing = state.screenStream || state.musicSource || state.cameraStream;
  stopCamera(state);
  // Yayın ve dosya sesi, oda değişince kendiliğinden başka kişilere gitmesin.
  if (state.screenStream) await stopMedia(state, 'screen');
  if (state.musicSource) await stopMedia(state, 'music');
  if (!isActive(state)) return;
  try {
    await rejoin(state, target);
    if (!isActive(state)) return;
    el.roomNote.textContent = sharing ? 'Oda değiştirdiğin için paylaşımın durdu.' : '';
    if (!state.deaf) cue('join');
  } catch (error) {
    if (isActive(state)) el.roomNote.textContent = error.status ? error.message : 'Oda değiştirilemedi. Tekrar dene.';
  } finally {
    state.wanted = null;
    if (isActive(state)) rooms.render(state);
  }
}

async function syncRoom(state) {
  let revision = -1;
  let cursor = 0;
  let failures = 0;
  while (isActive(state)) {
    if (state.wanted !== null) {
      await changeRoom(state);
      revision = -1;
      cursor = 0;
      continue;
    }
    state.polling = new AbortController();
    try {
      const result = await api('poll', { token: state.token, revision, cursor, chat: chat.cursor },
        AbortSignal.any([state.abort.signal, state.polling.signal, AbortSignal.timeout(21_000)]));
      if (!isActive(state)) return;
      failures = 0;
      state.offline = false;
      state.clockOffset = result.now - Date.now();
      chat.receive(result.messages, state.id);
      if (revision !== result.revision) {
        const before = state.people;
        const wasSilenced = Boolean(myself(state)?.silenced);
        state.people = result.people;
        const ids = new Set(result.people.filter(person => person.id !== state.id).map(person => person.id));
        for (const [id, peer] of state.peers) {
          if (!ids.has(id)) {
            state.peers.delete(id);
            closePeer(peer);
          }
        }
        for (const id of ids) {
          if (!state.peers.has(id)) addPeer(state, id);
        }
        const hideKey = people => people.map(({ id, hide }) => id + hide.screen + hide.music).join();
        const hideChanged = hideKey(before) !== hideKey(result.people);
        peopleCues(state, before, result.people);
        const self = state.people.find(person => person.id === state.id);
        if (self && !state.hideBusy) state.hidden = self.hide;
        rooms.update(state, result);
        renderPeople(state, result.people);
        video.update(result.watch);
        okey.update(result.okey, state.clockOffset);
        refreshMedia(state);
        updateControls(state);
        if ((hideChanged && (state.screenStream || state.musicSource || state.effect)) || wasSilenced !== Boolean(myself(state)?.silenced)) void syncAllTracks(state);
        revision = result.revision;
      }
      for (const message of result.signals) {
        const peer = state.peers.get(message.from);
        if (peer) void runPeer(state, peer, () => receive(state, peer, message.data));
        cursor = message.sequence;
      }
      status(state);
    } catch (err) {
      if (!isActive(state)) return;
      if (state.wanted !== null) continue;
      state.offline = true;
      status(state);
      if (err.status === 401) {
        try {
          await rejoin(state);
          if (!isActive(state)) return;
          revision = -1;
          cursor = 0;
          failures = 0;
          continue;
        } catch (error) {
          if (!isActive(state)) return;
          if ([404, 409].includes(error.status)) {
            exit(error.message);
            return;
          }
        }
      }
      // İnternet ya da sunucu uzun süre gelmezse yaklaşık 15 dakika sonra bırakılır.
      if (++failures > 100) {
        exit('Odaya uzun süre ulaşılamadı. Bağlantın gelince tekrar katılabilirsin.');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(10_000, 850 * failures)));
    }
  }
}

function updateControls(state) {
  const muted = !state.stream || state.muted;
  setButton(el.mic, muted ? 'mic-off' : 'mic', muted ? 'Mikrofonu aç' : 'Mikrofonu kapat');
  setButton(el.sound, state.deaf ? 'sound-off' : 'sound', state.deaf ? 'Sesi aç' : 'Sesi kapat');
  const silencer = myself(state)?.silenced;
  el.silenced.hidden = !silencer;
  if (silencer) {
    el.silenced.querySelector('span').textContent = silencer === el.name.value.trim() ? 'Kendini herkes için susturdun.' : silencer + ' seni herkes için susturdu.';
    setButton(el.mic, 'ban', 'Susturuldun, sesini aç');
  }
  el.mic.classList.toggle('kapali', muted || Boolean(silencer));
  el.sound.classList.toggle('kapali', state.deaf);
}

function roomUrl(room, forInvite = false) {
  const url = new URL('/', forInvite && publicHost ? publicHost : location.origin);
  if (!forInvite && publicHost && !window.sedirDesktop?.remote) url.searchParams.set('yayin', publicHost);
  url.searchParams.set('oda', room);
  return url.href;
}

async function enter(withMic) {
  if (joining || !el.joinForm.reportValidity()) return;
  if (!window.RTCPeerConnection) {
    el.lobbyError.textContent = 'Bu tarayıcı sesli görüşmeyi desteklemiyor.';
    return;
  }
  joining = true;
  el.join.disabled = el.listen.disabled = true;
  el.lobbyError.textContent = withMic ? 'Mikrofon izni bekleniyor…' : 'Odaya bağlanıyor…';
  let stream = null;
  let context = null;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (Context) {
      context = new Context({ sampleRate: 48_000 });
      void context.resume().catch(() => {});
    }
    if (withMic) {
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia(audioConstraints());
        } catch (error) {
          if (!sound.input || !['NotFoundError', 'OverconstrainedError'].includes(error.name)) throw error;
          sound.input = '';
          saveDevices();
          stream = await navigator.mediaDevices.getUserMedia(audioConstraints());
        }
      } catch (err) {
        throw new Error(micError(err));
      }
    }
    el.lobbyError.textContent = 'Odaya bağlanıyor…';
    const access = await api('join', { name: el.name.value, room: inviteId(), muted: !stream, ...rooms.remembered(inviteId()) }, AbortSignal.timeout(70_000));
    const state = {
      channel: 0, ...access, name: el.name.value.trim(), context, stream, muted: !stream, deaf: false, offline: false,
      rows: new Map(), peers: new Map(), volumes: new Map(), quiet: new Set(), people: [], rooms: [], wanted: null, polling: null, abort: new AbortController(), iceServers: stun,
      hidden: { screen: false, music: false }, hideBusy: false, view: null, sources: [], fresh: new Set(), clockOffset: 0,
    };
    session = state;
    watchInput(state, stream);
    el.deviceNote.textContent = '';
    void listDevices(state);
    state.localMeter = audioMeter(state, stream);
    await prepareVoice(state);
    if (!isActive(state)) return;
    context?.addEventListener('statechange', () => { 
      if (!isActive(state)) return;
      void syncAllTracks(state);
      for (const peer of state.peers.values()) void routeVoice(state, peer);
    });
    state.meterTimer = setInterval(() => updateMeters(state), 100);
    history.replaceState(null, '', roomUrl(state.room));
    try { remember('sedir-name', el.name.value.trim()); } catch {}
    el.lobby.hidden = true;
    el.room.hidden = false;
    effectBoard?.enter(state);
    el.manualInvite.hidden = true;
    el.roomNote.textContent = '';
    updateControls(state);
    el.musicFile.value = '';
    el.youtubeUrl.value = '';
    el.linkStatus.textContent = '';
    el.musicPanel.open = false;
    chat.reset();
    video.reset();
    showPane('chat');
    renderPeople(state, []);
    rooms.render(state);
    refreshMedia(state);
    status(state);
    el.invite.focus();
    const ice = await api('ice', { token: state.token }, AbortSignal.any([state.abort.signal, AbortSignal.timeout(5000)]))
      .catch(() => ({ iceServers: stun, relay: false }));
    if (!isActive(state)) return;
    state.iceServers = ice.iceServers;
    state.relay = ice.relay;
    void syncRoom(state);
  } catch (err) {
    stream?.getTracks().forEach(track => track.stop());
    context?.close().catch(() => {});
    lobby(err.message || 'Odaya bağlanılamadı.');
  } finally {
    joining = false;
    el.join.disabled = el.listen.disabled = false;
  }
}

function leaveRequest(state) {
  const body = new Blob([JSON.stringify({ token: state.token })], { type: 'application/json' });
  if (!navigator.sendBeacon?.('/api/leave', body)) {
    void fetch('/api/leave', { method: 'POST', body, keepalive: true }).catch(() => {});
  }
}

function exit(message = '', keepInvite = true) {
  const state = session;
  if (!state) return;
  session = null;
  stopCamera(state);
  for (const preview of el.cameras.querySelectorAll('video')) preview.srcObject = null;
  el.cameras.replaceChildren();
  el.cameras.hidden = true;
  state.abort.abort();
  share?.close();
  rooms.close();
  state.screenStream?.getTracks().forEach(track => track.stop());
  effectBoard?.leave(state);
  cleanMusic(state.musicSource);
  el.alternates.replaceChildren();
  el.screenView.srcObject = null;
  setStageLive(false);
  leaveFullscreen();
  chat.reset();
  video.reset();
  okey.reset();
  leaveRequest(state);
  clearInterval(state.meterTimer);
  for (const peer of state.peers.values()) closePeer(peer);
  state.localMeter?.source.disconnect();
  state.stream?.getTracks().forEach(track => track.stop());
  state.context?.close().catch(() => {});
  el.people.replaceChildren();
  if (!keepInvite) history.replaceState(null, '', publicHost ? '/?yayin=' + encodeURIComponent(publicHost) : '/');
  lobby(message);
  (el.name.hidden ? el.join : el.name).focus();
}

function streamLevel() {
  return Number(el.streamVolume.value) / 100;
}

function applyStreamVolume() {
  const level = streamLevel();
  const label = level ? 'Yayın sesini kapat' : 'Yayın sesini aç';
  setButton(el.streamMute, level ? 'volume' : 'volume-off', label);
  if (session) for (const peer of session.peers.values()) peer.screenAudio.volume = level;
}

function musicLevel() {
  return Number(el.musicVolume.value) / 100;
}

function setStageLive(live) {
  el.liveBadge.hidden = !live;
  el.screenWaiting.hidden = live;
}

function renderStage(state) {
  const screenOwner = focused(state);
  const sources = [(state.screenStream || screenOwner) && 'screen', video.current && 'video', okey.active && !state.okeyHidden && 'okey'].filter(Boolean);
  for (const source of sources) {
    if (!state.sources.includes(source)) state.fresh.add(source);
  }
  state.sources = sources;
  // Yeni kaynak görüntüyü zorla değiştirmez, yalnızca sekmesinde belirir.
  if (!sources.includes(state.view) && !(state.view && !sources.length)) state.view = sources[0] ?? null;
  const view = sources.length ? state.view : null;
  const closed = { screen: state.hidden.screen && !state.screenStream, video: video.hidden };
  state.fresh.delete(view);
  el.stageTabs.hidden = sources.length < 2;
  el.okeyPanel.hidden = view !== 'okey';
  el.room.classList.toggle('oyunda', view === 'okey');
  setButton(el.okeyOpen, 'okey', !okey.active ? '101 Okey oyna' : view === 'okey' ? '101 masasını gizle' : okey.myTurn ? '101 masası, sıra sende' : '101 masasını göster');
  el.okeyOpen.setAttribute('aria-pressed', String(view === 'okey'));
  el.okeyOpen.classList.toggle('dikkat', okey.myTurn && view !== 'okey');
  el.videoOpen.setAttribute('aria-pressed', String(view === 'video'));
  el.paneOkey.hidden = view !== 'okey';
  if (view !== 'okey' && el.room.dataset.pane === 'okey') showPane('chat');
  const names = { okey: okey.myTurn && view !== 'okey' ? '101, sıra sende' : '101 Okey', screen: publishers(state).length > 1 ? publishers(state).length + ' yayın' : 'Yayın, ' + (state.screenStream ? 'sen' : screenOwner?.name ?? ''), video: 'Video' };
  for (const [source, tab] of [['screen', el.tabScreen], ['video', el.tabVideo], ['okey', el.tabOkey]]) {
    tab.textContent = names[source] + (closed[source] ? ' (kapalı)' : state.fresh.has(source) ? ' (yeni)' : '');
    tab.setAttribute('aria-pressed', String(view === source));
  }
  el.screenPanel.hidden = view !== 'screen' || closed.screen;
  el.videoPanel.hidden = view !== 'video' || closed.video;
  el.stageClosed.hidden = !closed[view];
  if (closed[view]) {
    el.closedText.textContent = view === 'screen' ? screenOwner.name + ' yayında. Yayın sende kapalı.' : 'Video odada açık, sende kapalı.';
    el.reopen.querySelector('span').textContent = view === 'screen' ? 'Yayını izle' : 'Videoyu aç';
  }
  el.screenEmpty.hidden = Boolean(view);
  if ((!view || closed[view]) && !el.cameras.contains(document.fullscreenElement)) leaveFullscreen();
}

function showView(view) {
  if (!session) return;
  session.view = view;
  renderStage(session);
}

function updateLive(state) {
  const owner = focused(state);
  if (!owner) return;
  const seconds = (Date.now() + state.clockOffset - owner.screenSince) / 1000;
  el.liveTime.textContent = clockText(seconds);
  el.liveViewers.textContent = state.people.filter(person => person !== owner && !person.hide.screen).length + ' izleyici';
}

function publishers(state) {
  const remote = state.people.filter(p => p.screen && p.id !== state.id && !state.hidden.screen);
  if (state.screenStream) remote.push(myself(state) ?? { id: state.id, name: 'Sen' });
  return remote;
}

function focused(state) {
  const list = publishers(state);
  return list.find(p => p.id === state.focusId) ?? list[0] ?? state.people.find(p => p.screen && p.id !== state.id);
}

function showAlternates(state, others) {
  const box = el.alternates;
  box.hidden = !others.length;
  el.screens.classList.toggle('multi', Boolean(others.length));
  for (const tile of [...box.children]) {
    if (!others.some(person => person.id === tile.dataset.id)) {
      tile.querySelector('video').srcObject = null;
      tile.remove();
    }
  }
  for (const person of others) {
    let tile = [...box.children].find(button => button.dataset.id === person.id);
    if (!tile) {
      tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'alternate';
      tile.dataset.id = person.id;
      const preview = document.createElement('video');
      preview.autoplay = preview.muted = preview.playsInline = true;
      const label = document.createElement('span');
      label.textContent = person.id === state.id ? 'Sen · Büyüt' : person.name + ' · Dinle';
      tile.append(preview, label);
      tile.onclick = () => {
        state.focusId = person.id;
        refreshMedia(state);
        el.alternates.querySelector('button')?.focus({ preventScroll: true });
      };
      box.append(tile);
    }
    const preview = tile.querySelector('video');
    const stream = person.id === state.id ? state.screenStream : state.peers.get(person.id)?.screenStream ?? null;
    if (preview.srcObject !== stream) {
      preview.srcObject = stream;
      if (stream) void preview.play().catch(() => {});
    }
  }
}

function refreshMedia(state) {
  if (!isActive(state)) return;
  renderCameras(state);
  const owners = publishers(state);
  const screenOwner = focused(state);
  state.focusId = screenOwner?.id;
  const stream = screenOwner?.id === state.id ? state.screenStream :
    screenOwner && !state.hidden.screen ? state.peers.get(screenOwner.id)?.screenStream ?? null : null;
  showAlternates(state, owners.filter(p => p.id !== state.focusId));
  applyMutes(state);
  if (el.screenView.srcObject !== stream) {
    setStageLive(false);
    el.screenView.srcObject = stream;
    if (stream) void el.screenView.play().catch(() => {});
  }
  if (!stream) setStageLive(false);
  const sharing = Boolean(state.screenStream);
  el.screenTitle.textContent = screenOwner?.id === state.id ? 'Sen yayındasın' : screenOwner ? screenOwner.name + ' yayında' : '';
  el.endScreen.hidden = !sharing;
  el.streamSound.hidden = screenOwner?.id === state.id;
  el.hideScreen.hidden = sharing;
  el.hideScreen.title = owners.length > 1 ? 'Tüm yayınları bende kapat' : 'Yayını bende kapat';
  el.hideScreen.setAttribute('aria-label', el.hideScreen.title);
  const silent = sharing && !state.screenStream.getAudioTracks().length;
  el.sendSound.disabled = silent;
  el.soundNote.hidden = !silent;
  if (!stream) el.liveQuality.textContent = el.streamStats.textContent = '';
  setButton(el.screen, 'screen', sharing ? 'Yayını bitir' : 'Yayın başlat');
  el.screen.setAttribute('aria-pressed', String(sharing));
  el.screen.disabled = el.emptyScreen.disabled = Boolean(state.screenBusy || (!sharing && !navigator.mediaDevices?.getDisplayMedia));
  if (!navigator.mediaDevices?.getDisplayMedia) el.screen.title = 'Bu tarayıcı ekran paylaşımını desteklemiyor.';
  renderStage(state);
  updateLive(state);

  const musicOwner = state.people.find(person => person.music);
  el.musicStatus.textContent = state.musicSource ? 'Dosyan odaya çalıyor.' :
    musicOwner ? musicOwner.name + ' ses dosyası çalıyor.' + (state.hidden.music ? ' Sende kapalı.' : '') : '';
  el.hideMusic.hidden = !musicOwner || musicOwner.id === state.id;
  el.hideMusic.textContent = state.hidden.music ? 'Bende aç' : 'Bende kapat';
  el.musicStart.disabled = Boolean(state.musicBusy || state.musicSource ||
    (musicOwner && musicOwner.id !== state.id) || !state.context || !el.musicFile.files.length);
  el.musicStop.disabled = !state.musicSource || Boolean(state.musicBusy);
}

// Tam ekrana kapsayıcı girer, böylece yayın bilgisi ve video kontrolleri de görünür.
// Tarayıcı izin vermezse uygulama penceresini dolduran görünüm kullanılır.
async function toggleFullscreen() {
  if (document.fullscreenElement || el.stage.classList.contains('dolu')) return leaveFullscreen();
  try {
    await el.stage.requestFullscreen();
  } catch {
    el.stage.classList.add('dolu');
    fullscreenChanged();
  }
}

function leaveFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  if (el.stage.classList.contains('dolu')) {
    el.stage.classList.remove('dolu');
    fullscreenChanged();
  }
}

function fullscreenChanged() {
  const active = Boolean(document.fullscreenElement) || el.stage.classList.contains('dolu');
  const label = active ? 'Tam ekrandan çık' : 'Tam ekran';
  setButton(el.expandScreen, 'full', label);
  el.expandVideo.title = label;
  el.expandVideo.setAttribute('aria-label', label);
  wakeStage();
}

let idleTimer;
function wakeStage() {
  el.stage.classList.remove('bosta');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => el.stage.classList.add('bosta'), 3000);
}

async function stopMedia(state, kind) {
  const busyKey = kind === 'screen' ? 'screenBusy' : 'musicBusy';
  const previousBusy = state[busyKey];
  state[busyKey] = true;
  if (kind === 'screen') {
    state.screenStream?.getTracks().forEach(track => track.stop());
    state.screenStream = null;
  } else {
    cleanMusic(state.musicSource);
    state.musicSource = null;
  }
  refreshMedia(state);
  try {
    await Promise.all([
      call(state, 'media', { kind, active: false }),
      syncAllTracks(state),
    ]);
  } catch (error) {
    if (isActive(state)) el.roomNote.textContent = error.message;
  } finally {
    state[busyKey] = previousBusy;
    refreshMedia(state);
  }
}

async function shareScreen(state) {
  if (state.screenBusy) return;
  state.screenBusy = true;
  refreshMedia(state);
  let stream;
  let claimed = false;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: el.sendSound.checked && streamAudio, systemAudio: 'include', video: streamChoice().video,
    });
    const track = stream.getVideoTracks()[0];
    if (track) track.contentHint = 'motion';
    if (!track || track.readyState !== 'live' || !isActive(state)) return;
    await call(state, 'media', { kind: 'screen', active: true });
    claimed = true;
    if (!isActive(state) || track.readyState !== 'live') return;
    track.addEventListener('ended', () => {
      if (isActive(state) && state.screenStream === stream) void stopMedia(state, 'screen');
    }, { once: true });
    state.screenStream = stream;
    state.view = 'screen';
    await syncAllTracks(state);
    // Seçim penceresi açıkken ayar değişmiş olabilir.
    await changeStream(state);
  } catch (error) {
    if (isActive(state)) {
      el.roomNote.textContent = ['NotAllowedError', 'AbortError'].includes(error.name) ?
        'Ekran paylaşımı iptal edildi veya ekran izni verilmedi.' : error.message;
    }
  } finally {
    if (state.screenStream !== stream) {
      stream?.getTracks().forEach(track => track.stop());
      if (claimed && isActive(state) && !state.screenStream) {
        void call(state, 'media', { kind: 'screen', active: false }).catch(() => {});
      }
    }
    state.screenBusy = false;
    refreshMedia(state);
  }
}

function cleanMusic(source) {
  if (!source) return;
  source.player.pause();
  source.player.removeAttribute('src');
  source.player.load();
  source.node.disconnect();
  source.monitor.disconnect();
  source.track.stop();
  URL.revokeObjectURL(source.url);
}

async function shareMusic(state, file) {
  if (!file || state.musicBusy || state.musicSource || !state.context) return;
  state.musicBusy = true;
  refreshMedia(state);
  let source;
  let claimed = false;
  try {
    const player = new Audio();
    const node = state.context.createMediaElementSource(player);
    const destination = state.context.createMediaStreamDestination();
    const monitor = state.context.createGain();
    monitor.gain.value = 0;
    node.connect(destination);
    node.connect(monitor);
    if (sound.output && state.context.setSinkId) await state.context.setSinkId(sound.output);
    monitor.connect(state.context.destination);
    const url = URL.createObjectURL(file);
    source = { player, node, monitor, url, track: destination.stream.getAudioTracks()[0] };
    void state.context.resume().catch(() => {});
    player.src = url;
    await player.play();
    if (!isActive(state)) return;
    if (player.ended) throw new Error('Dosya çalmaya başlamadan sona erdi.');
    player.pause();
    player.currentTime = 0;
    await call(state, 'media', { kind: 'music', active: true });
    claimed = true;
    if (!isActive(state)) return;
    player.addEventListener('ended', () => {
      if (isActive(state) && state.musicSource === source) void stopMedia(state, 'music');
    }, { once: true });
    player.addEventListener('error', () => {
      if (isActive(state) && state.musicSource === source) {
        el.roomNote.textContent = 'Ses dosyası oynatılamadı.';
        void stopMedia(state, 'music');
      }
    }, { once: true });
    state.musicSource = source;
    if (state.effect?.destination) node.connect(state.effect.destination);
    monitor.gain.value = state.deaf ? 0 : musicLevel();
    await syncAllTracks(state);
    if (state.musicSource === source) await player.play();
  } catch (error) {
    if (isActive(state)) {
      el.roomNote.textContent = error.name === 'NotSupportedError' ? 'Bu dosya oynatılamadı. MP3 veya WAV dosyası dene.' : error.message;
      if (source && state.musicSource === source) {
        await stopMedia(state, 'music');
        source = null;
        claimed = false;
      }
    }
  } finally {
    if (state.musicSource !== source) {
      cleanMusic(source);
      if (claimed && isActive(state)) {
        void call(state, 'media', { kind: 'music', active: false }).catch(() => {});
      }
    }
    state.musicBusy = false;
    refreshMedia(state);
  }
}

el.linkForm.addEventListener('submit', async event => {
  event.preventDefault();
  const state = session;
  if (!state) return;
  const button = el.linkForm.querySelector('button');
  button.disabled = true;
  const error = await addVideo(el.youtubeUrl.value.trim());
  button.disabled = false;
  if (!isActive(state)) return;
  el.linkStatus.textContent = error ?? '';
  if (!error) el.youtubeUrl.value = '';
});

// Yan bölüm gizlenince perdeye ve 101 masasına yer açılır.
function setSide(open) {
  el.room.classList.toggle('yan-kapali', !open);
  const label = open ? 'Sohbeti gizle' : 'Sohbeti göster';
  el.sideToggle.title = label;
  el.sideToggle.setAttribute('aria-label', label);
  try { remember('sedir-yan', open ? 'acik' : 'kapali'); } catch {}
  if (open && el.room.dataset.pane === 'chat') chat.opened();
}
el.sideToggle.addEventListener('click', () => setSide(el.room.classList.contains('yan-kapali')));

function showPane(pane) {
  el.room.dataset.pane = pane;
  el.paneChat.setAttribute('aria-pressed', String(pane === 'chat'));
  el.paneQueue.setAttribute('aria-pressed', String(pane === 'queue'));
  el.paneOkey.setAttribute('aria-pressed', String(pane === 'okey'));
  if (pane === 'chat') chat.opened();
}
el.paneChat.addEventListener('click', () => showPane('chat'));
el.paneQueue.addEventListener('click', () => showPane('queue'));
el.tabScreen.addEventListener('click', () => showView('screen'));
el.tabVideo.addEventListener('click', () => showView('video'));
el.tabOkey.addEventListener('click', () => showView('okey'));
el.paneOkey.addEventListener('click', () => showPane('okey'));
el.okeyOpen.addEventListener('click', () => void toggleOkey());
el.emptyOkey.addEventListener('click', () => void toggleOkey());
el.okeyFull.addEventListener('click', () => void toggleFullscreen());
el.hideScreen.addEventListener('click', () => { if (session) void setHidden(session, 'screen', true); });
el.hideMusic.addEventListener('click', () => { if (session) void setHidden(session, 'music', !session.hidden.music); });
el.hideVideo.addEventListener('click', () => {
  if (!session) return;
  if (session.sources.includes('screen') && !session.hidden.screen) session.view = 'screen';
  video.setHidden(true);
});
el.reopen.addEventListener('click', () => {
  if (!session) return;
  if (session.view === 'screen') void setHidden(session, 'screen', false);
  else video.setHidden(false);
});
for (const button of [el.emptyVideo, el.videoOpen]) button.addEventListener('click', () => {
  if (button === el.videoOpen && session?.sources.includes('video')) showView('video');
  setSide(true);
  showPane('queue');
  el.youtubeUrl.focus();
});

el.screenView.addEventListener('playing', () => {
  if (session && el.screenView.srcObject && el.screenView.videoWidth > 0) setStageLive(true);
});
// Canlı yayın duraklatılamaz: tarayıcının video menüsü ve medya tuşları devre dışı.
el.screenView.addEventListener('contextmenu', event => event.preventDefault());
el.screenView.addEventListener('pause', () => {
  if (session && el.screenView.srcObject) void el.screenView.play().catch(() => {});
});
el.screenView.addEventListener('dblclick', () => void toggleFullscreen());
el.expandScreen.addEventListener('click', () => void toggleFullscreen());
el.expandVideo.addEventListener('click', () => void toggleFullscreen());
document.addEventListener('fullscreenchange', fullscreenChanged);
for (const name of ['pointermove', 'pointerdown', 'focusin']) el.stage.addEventListener(name, wakeStage);
document.addEventListener('keydown', event => {
  if (!session || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape' && el.stage.classList.contains('dolu')) leaveFullscreen();
  if (event.key.toLowerCase() === 'f' && !event.repeat && (!el.screenPanel.hidden || !el.videoPanel.hidden || !el.okeyPanel.hidden) &&
      !event.target.closest('input, textarea')) void toggleFullscreen();
});
setInterval(() => {
  if (!session) return;
  updateLive(session);
  if (!el.screenPanel.hidden || session.screenStream) void readStats(session);
}, 1000);

el.streamSettings.addEventListener('submit', event => event.preventDefault());
el.streamSettings.addEventListener('change', event => {
  if ([el.inputDevice, el.outputDevice].includes(event.target)) return; 
  if (event.target === el.cues) {
    sound.cues = el.cues.checked;
    try { remember('sedir-ses', JSON.stringify(sound)); } catch {}
    cue('micOn');
    return;
  }
  if (event.target.name === 'noise' || event.target === el.soften) {
    sound.noise = new FormData(el.streamSettings).get('noise');
    sound.soften = el.soften.checked;
    void applySound();
    return;
  }
  const { height, fps } = streamChoice();
  try { remember('sedir-yayin', JSON.stringify({ height, fps, sound: el.sendSound.checked })); } catch {}
  if (!session?.screenStream) return;
  if (event.target === el.sendSound) {
    for (const track of session.screenStream.getAudioTracks()) track.enabled = el.sendSound.checked;
  } else void changeStream(session);
});
let lastVolume = 100;
el.streamVolume.addEventListener('input', applyStreamVolume);
el.streamMute.addEventListener('click', () => {
  if (streamLevel()) {
    lastVolume = el.streamVolume.value;
    el.streamVolume.value = 0;
  } else el.streamVolume.value = lastVolume;
  applyStreamVolume();
});

function toggleScreen() {
  const state = session;
  if (!state || state.screenBusy) return;
  el.roomNote.textContent = '';
  if (state.screenStream) void stopMedia(state, 'screen');
  else if (share) share.open();
  else void shareScreen(state);
}
// Tarayıcılar ve Mac kendi seçim penceresini açar.
const share = window.sedirDesktop?.sources ? createShare({
  el, desktop: window.sedirDesktop, start: () => { if (session && !session.screenStream) void shareScreen(session); },
}) : null;
for (const button of [el.screen, el.emptyScreen, el.endScreen]) button.addEventListener('click', toggleScreen);
el.musicFile.addEventListener('change', () => session && refreshMedia(session));
el.musicStart.addEventListener('click', () => {
  if (!session) return;
  el.roomNote.textContent = '';
  void shareMusic(session, el.musicFile.files[0]);
});
el.musicStop.addEventListener('click', () => {
  if (session) void stopMedia(session, 'music');
});
el.musicVolume.addEventListener('input', () => {
  if (!session) return;
  const level = musicLevel();
  for (const peer of session.peers.values()) peer.music.volume = level;
  if (session.musicSource) session.musicSource.monitor.gain.value = session.deaf ? 0 : level;
});

el.joinForm.addEventListener('submit', event => {
  event.preventDefault();
  void enter(true);
});
el.listen.addEventListener('click', () => void enter(false));
el.backHome.onclick = () => window.sedirDesktop?.home();
el.leave.addEventListener('click', () => {
  cue('leave');
  exit('', Boolean(window.sedirDesktop));
  window.sedirDesktop?.home();
});
window.addEventListener('pagehide', () => exit());
async function copyInvite() {
  const state = session;
  if (!state) return;
  const url = roomUrl(state.room, true);
  try {
    await navigator.clipboard.writeText(url);
    if (!isActive(state)) return;
    const text = el.invite.querySelector('span');
    text.textContent = 'Bağlantı kopyalandı';
    setTimeout(() => { text.textContent = 'Davet et'; }, 2500);
  } catch {
    if (!isActive(state)) return;
    el.manualInvite.hidden = false;
    el.inviteUrl.value = url;
    el.inviteUrl.select();
    el.inviteUrl.focus();
  }
}
el.invite.addEventListener('click', () => void copyInvite());
el.sound.addEventListener('click', () => {
  const state = session;
  if (!state) return;
  state.deaf = !state.deaf;
  if (state.effect) state.effect.monitor.muted = state.deaf;
  void state.context?.resume().catch(() => {});
  applyMutes(state);
  for (const peer of state.peers.values()) {
    for (const audio of [peer.audio, peer.music, peer.screenAudio]) {
      if (!state.deaf && audio.srcObject) startPlayback(state, audio);
    }
  }
  if (state.musicSource) state.musicSource.monitor.gain.value = state.deaf ? 0 : musicLevel();
  video.applyVolume();
  el.roomNote.textContent = '';
  updateControls(state);
});
function saveDevices() {
  try { remember('sedir-ses', JSON.stringify(sound)); } catch {}
}

function watchInput(state, stream) {
  stream?.getAudioTracks()[0]?.addEventListener('ended', () => {
    if (!isActive(state) || state.stream !== stream) return;
    if (!state.muted) cue('micOff');
    state.muted = true;
    sound.input = '';
    saveDevices();
    updateControls(state);
    void call(state, 'mute', { muted: true }).catch(() => {});
    void listDevices(state);
    el.roomNote.textContent = 'Mikrofon bağlantısı kesildi. Yeniden açmak için mikrofon düğmesine bas.';
  }, { once: true });
}

async function routeOutput(state, id) {
  const targets = [...el.audio.querySelectorAll('audio')];
  if (state.effect) targets.push(state.effect.monitor);
  if (state.context?.setSinkId) targets.push(state.context);
  const results = await Promise.allSettled(targets.map(target => target.setSinkId(id)));
  if (results.some(result => result.status === 'rejected')) throw new Error('Ses çıkışı seçilemedi.');
}

// İki görünüm de aynı aygıt listesini ve aynı hata yönetimini kullanır.
function syncRack() {
  for (const [quick, select] of [[el.quickInput, el.inputDevice], [el.quickOutput, el.outputDevice]]) {
    quick.replaceChildren(...Array.from(select.options, o => o.cloneNode(true)));
    quick.value = select.value;
    quick.disabled = select.disabled;
    quick.title = quick.selectedOptions[0]?.textContent || '';
  }
  const ask = el.refreshDevices.dataset.ask === 'true';
  el.quickAction.textContent = ask ? 'Mikrofon izni ver' : 'Sesi dene';
  el.quickAction.disabled = ask ? el.refreshDevices.disabled : el.testOutput.disabled;
  el.quickNote.textContent = el.deviceNote.textContent || el.deviceHelp.textContent;
}
for (const [quick, select] of [[el.quickInput, el.inputDevice], [el.quickOutput, el.outputDevice]]) {
  quick.onchange = async () => {
    quick.disabled = true;
    select.value = quick.value;
    try { await select.onchange(); }
    finally { syncRack(); }
  };
}
el.quickAction.onclick = async () => {
  el.quickAction.disabled = true;
  try {
    const action = el.refreshDevices.dataset.ask === 'true' ? el.refreshDevices : el.testOutput;
    await action.onclick();
  } finally { syncRack(); }
};
async function listDevices(state) {
  if (!state) return;
  if (!navigator.mediaDevices?.enumerateDevices) {
    el.deviceHelp.textContent = 'Ses aygıtları için HTTPS veya masaüstü uygulamasını kullan.';
    el.inputDevice.disabled = el.outputDevice.disabled = el.refreshDevices.disabled = true;
    syncRack();
    return;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (!isActive(state)) return;
    for (const [kind, select, name] of [['input', el.inputDevice, 'Mikrofon'], ['output', el.outputDevice, 'Hoparlör']]) {
      const available = devices.filter(d => d.kind === 'audio' + kind && d.deviceId && d.deviceId !== 'default');
      select.replaceChildren(new Option('Sistem varsayılanı', ''));
      available.forEach((d, i) => select.add(new Option(d.label || name + ' ' + (i + 1), d.deviceId)));
      if (sound[kind] && !available.some(d => d.deviceId === sound[kind]) && available.length) {
        sound[kind] = '';
        saveDevices();
        if (kind === 'output') await routeOutput(state, '');
      }
      select.value = available.some(d => d.deviceId === sound[kind]) ? sound[kind] : '';
    }
    el.outputDevice.disabled = !HTMLMediaElement.prototype.setSinkId;
    const ask = !state.stream && !devices.some(d => d.kind === 'audioinput' && d.label && d.deviceId);
    el.refreshDevices.textContent = ask ? 'Mikrofon izni ver' : 'Listeyi yenile';
    el.refreshDevices.dataset.ask = String(ask);
    el.deviceHelp.textContent = [
      ask ? 'Aygıt adlarını görmek için mikrofon izni ver. Sesin odaya iletilmez.' : '',
      el.outputDevice.disabled ? 'Bu tarayıcı çıkış seçimini desteklemiyor. Sistem ses ayarlarını kullan.' :
        el.outputDevice.options.length === 1 ? 'Yalnızca varsayılan çıkış görünüyor. Aygıt bağlantısını ve site izinlerini kontrol et.' : ''
    ].filter(Boolean).join(' ');
  } catch { el.deviceNote.textContent = 'Ses aygıtları listelenemedi.'; }
  finally { syncRack(); }
}

navigator.mediaDevices?.addEventListener('devicechange', () => void listDevices(session));
el.streamSettings.addEventListener('toggle', event => {
  if (event.newState === 'open') {
    el.deviceNote.textContent = '';
    el.streamSettings.scrollTop = 0;
    void listDevices(session);
  }
});
for (const trigger of document.querySelectorAll('[popovertarget="stream-settings"]:not([popovertargetaction])')) {
  trigger.addEventListener('click', () => el.streamSettings.classList.toggle('quick', trigger === el.devices));
}
el.refreshDevices.onclick = async () => {
  const state = session;
  if (!state) return;
  el.refreshDevices.disabled = true;
  el.deviceNote.textContent = '';
  try {
    if (el.refreshDevices.dataset.ask === 'true' && !state.stream) {
      const probe = await navigator.mediaDevices.getUserMedia({audio: true});
      try { await listDevices(state); }
      finally { probe.getTracks().forEach(t => t.stop()); }
    } else await listDevices(state);
  } catch (err) { el.deviceNote.textContent = micError(err); }
  finally { el.refreshDevices.disabled = false; syncRack(); }
};
el.testOutput.onclick = async () => {
  // Tek bir yerel deneme sesi. WebRTC göndericisine hiçbir iz eklenmez.
  const test = new Audio();
  const context = session?.context;
  if (!context) return;
  el.testOutput.disabled = true;
  try {
    await context.resume();
    if (sound.output) await test.setSinkId(sound.output);
    const destination = context.createMediaStreamDestination();
    test.srcObject = destination.stream;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.connect(gain).connect(destination);
    const at = context.currentTime + .05;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(.08, at + .03);
    gain.gain.linearRampToValueAtTime(0, at + .5);
    tone.onended = () => {
      test.srcObject = null;
      destination.stream.getTracks().forEach(t => t.stop());
      tone.disconnect();
      gain.disconnect();
    };
    tone.start(at);
    tone.stop(at + .65);
    await test.play();
    el.deviceNote.textContent = 'Deneme sesi yalnızca sende çalar.';
  } catch { el.deviceNote.textContent = 'Deneme sesi çalınamadı. Çıkışı ve izinleri kontrol et.'; }
  finally { el.testOutput.disabled = false; syncRack(); }
};
el.inputDevice.onchange = async () => {
  const state = session;
  if (!state) return;
  const id = el.inputDevice.value;
  el.inputDevice.disabled = true;
  try {
    if (state.stream) await openMic(state, id);
    if (!isActive(state)) return;
    sound.input = id;
    saveDevices();
    el.deviceNote.textContent = state.stream ? 'Mikrofon değiştirildi.' : 'Mikrofonu açtığında seçimin kullanılacak.';
  } catch (error) {
    el.inputDevice.value = sound.input;
    el.deviceNote.textContent = micError(error);
  } finally { el.inputDevice.disabled = false; syncRack(); }
};
el.outputDevice.onchange = async () => {
  const state = session;
  if (!state) return;
  const old = sound.output;
  sound.output = el.outputDevice.value;
  el.outputDevice.disabled = true;
  try {
    await routeOutput(state, sound.output);
    saveDevices();
    el.deviceNote.textContent = 'Oda sesi seçilen çıkışa yönlendirildi.';
  } catch {
    sound.output = el.outputDevice.value = old;
    await routeOutput(state, old).catch(() => {});
    el.deviceNote.textContent = 'Ses çıkışı değiştirilemedi. Aygıt iznini kontrol et.';
  } finally { el.outputDevice.disabled = false; syncRack(); }
};

async function openMic(state, id = sound.input) {
  const request = state.micRequest = Symbol();
  const stream = await navigator.mediaDevices.getUserMedia(audioConstraints(id));
  if (!isActive(state) || request !== state.micRequest) {
    stream.getTracks().forEach(item => item.stop());
    return;
  }
  state.stream?.getTracks().forEach(item => item.stop());
  state.stream = stream;
  watchInput(state, stream);
  if (el.refreshDevices.dataset.ask === 'true') void listDevices(state);
  stream.getAudioTracks()[0].enabled = !state.muted;
  state.localMeter?.source.disconnect();
  state.localMeter = audioMeter(state, stream);
  await prepareVoice(state);
  await syncAllTracks(state);
}

// Ayar değişince mikrofon yeni süzgeçle yeniden açılır; kapalı mikrofon kapalı kalır.
async function applySound() {
  try { remember('sedir-ses', JSON.stringify(sound)); } catch {}
  const state = session;
  if (!state) return;
  for (const peer of state.peers.values()) void routeVoice(state, peer);
  if (state.stream?.getAudioTracks()[0]?.readyState !== 'live') return;
  try { await openMic(state); }
  catch (error) { if (isActive(state)) el.roomNote.textContent = micError(error); }
}

async function silence(id, silenced) {
  const state = session;
  if (!state) return;
  try { await call(state, 'silence', { id, silenced }); }
  catch (error) { if (isActive(state)) el.roomNote.textContent = error.message; }
}

el.mic.addEventListener('click', async () => {
  const state = session;
  if (!state) return;
  el.mic.disabled = true;
  el.roomNote.textContent = '';
  try {
    let track = state.stream?.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') {
      state.muted = true;
      await openMic(state);
      track = state.stream?.getAudioTracks()[0];
    }
    if (!isActive(state)) return;
    // Susturulan kişi mikrofona basınca sesini herkese yeniden açar.
    const silenced = Boolean(myself(state)?.silenced);
    if (silenced) await call(state, 'silence', { id: state.id, silenced: false });
    state.muted = silenced ? false : !state.muted;
    track.enabled = !state.muted;
    cue(state.muted ? 'micOff' : 'micOn');
    updateControls(state);
    await call(state, 'mute', { muted: state.muted });
  } catch (err) {
    if (isActive(state)) el.roomNote.textContent = state.stream ? err.message : micError(err);
  } finally {
    el.mic.disabled = false;
  }
});
el.retry.addEventListener('click', () => {
  const state = session;
  if (!state) return;
  for (const peer of state.peers.values()) {
    if (!peer.problem && !['failed', 'disconnected'].includes(peer.pc.connectionState)) continue;
    peer.problem = false;
    if (peer.initiator) void runPeer(state, peer, () => offer(state, peer, true));
    else void outgoing(state, peer, { restart: true });
  }
  el.roomNote.textContent = state.relay ? 'Ses bağlantısı yeniden deneniyor.' :
    'Ses bağlantısı yeniden deneniyor. Kısıtlı ağlarda TURN gerekebilir.';
  status(state);
});

try { el.name.value = localStorage.getItem('sedir-name') ?? localStorage.getItem('ses-odasi-name') ?? ''; } catch {}
try {
  const saved = JSON.parse(localStorage.getItem('sedir-yayin') ?? '{}');
  el.streamSettings.querySelector(`[name="noise"][value="${sound.noise}"]`).checked = true;
  el.soften.checked = sound.soften;
  el.cues.checked = sound.cues;
  if (localStorage.getItem('sedir-yan') === 'kapali') setSide(false);
  for (const name of ['height', 'fps']) {
    const option = el.streamSettings.querySelector(`[name="${name}"][value="${Number(saved[name])}"]`);
    if (option) option.checked = true;
  }
  el.sendSound.checked = saved.sound !== false;
} catch {}
const effectBoard = typeof createEffectBoard === 'function' ? createEffectBoard(el) : null;
if (!effectBoard) el.fxOpen.hidden = true;
lobby();
