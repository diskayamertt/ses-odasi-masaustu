'use strict';

const el = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [
  node.id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), node,
]));
const inviteId = () => new URL(location.href).searchParams.get('oda');
const publicHost = (() => {
  if (location.hostname !== '127.0.0.1') return null;
  const value = new URLSearchParams(location.search).get('yayin');
  return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(value ?? '') ? value : null;
})();
// Oyun sesi işlenmeden gitsin; odadaki konuşmalar yayına geri karışmasın.
const streamAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true };
const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const audioConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } };
let session = null;
let joining = false;

const initial = name => [...name][0].toLocaleUpperCase('tr');

function setButton(button, icon, label) {
  button.querySelector('use').setAttribute('href', '#i-' + icon);
  button.querySelector('span').textContent = label;
  button.title = label;
  button.setAttribute('aria-label', label);
}

const isMobile = matchMedia('(max-width: 759px)');
const chat = createChat({
  el,
  isVisible: () => !el.room.hidden && !document.fullscreenElement && !el.stage.classList.contains('dolu') &&
    (!isMobile.matches || el.room.dataset.pane === 'chat'),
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

function lobby(message = '') {
  const invited = inviteId() !== null;
  el.lobby.hidden = false;
  el.room.hidden = true;
  el.lobbyTitle.textContent = 'Sedirde yerin hazır.';
  el.lobbyDetail.textContent = invited ? 'Adını yaz ve davet edildiğin odaya katıl.' :
    'Altı kişilik oda. Konuş, ekranını yayınla, birlikte video izle.';
  el.join.textContent = invited ? 'Odaya katıl' : 'Oda aç';
  el.newRoom.hidden = !invited;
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

// Mikrofonu voice.js'ten geçirir. İşlemci açılamazsa ham ses gider, kimse sessiz kalmaz.
async function prepareVoice(state) {
  const { context, stream } = state;
  state.voice?.source.disconnect();
  state.voice?.node.disconnect();
  state.voice = null;
  if (!context?.audioWorklet || !stream) return;
  try {
    state.worklet ??= context.audioWorklet.addModule('/voice.js');
    await state.worklet;
    if (!isActive(state) || state.stream !== stream) return;
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'sedir-voice', { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1] });
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    source.connect(node).connect(destination);
    node.port.onmessage = () => {
      if (!isActive(state) || state.clipped) return;
      state.clipped = true;
      el.roomNote.textContent = 'Mikrofonun bağırınca tavana vuruyor. Bilgisayarının ses ayarlarından mikrofon giriş düzeyini biraz düşür.';
    };
    state.voice = { source, node, track: destination.stream.getAudioTracks()[0] };
  } catch (error) { console.warn('Ses dengeleme açılamadı.', error); }
}

function voiceTrack(state) {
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
  row.detail.textContent = [
    person.screen && 'yayında',
    person.music && 'dosya çalıyor',
    person.muted ? 'mikrofon kapalı' : row.speaking && 'konuşuyor',
  ].filter(Boolean).join(', ');
}

function updateMeters(state) {
  for (const [id, row] of state.rows) {
    const meter = id === state.id ? state.localMeter : state.peers.get(id)?.meter;
    if (!meter || row.person.muted || (id !== state.id && state.deaf)) {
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

function personRow(state, person) {
  const node = document.createElement('li');
  node.className = 'kisi';
  const seat = document.createElement('span');
  seat.className = 'minder renk-' + person.seat;
  seat.setAttribute('aria-hidden', 'true');
  seat.textContent = initial(person.name);
  const name = document.createElement('strong');
  name.textContent = person.name + (person.id === state.id ? ' (sen)' : '');
  const detail = document.createElement('small');
  node.append(seat, name, detail);
  if (person.id !== state.id) {
    const volume = document.createElement('input');
    volume.type = 'range';
    volume.min = '0';
    volume.max = '100';
    volume.value = String(Math.round((state.volumes.get(person.id) ?? 1) * 100));
    volume.title = 'Ses seviyesi, yalnızca sende';
    volume.setAttribute('aria-label', person.name + ' ses seviyesi');
    volume.addEventListener('input', () => {
      const level = Number(volume.value) / 100;
      state.volumes.set(person.id, level);
      const peer = state.peers.get(person.id);
      if (peer) peer.audio.volume = level;
    });
    node.append(volume);
  }
  return { node, detail, person, speaking: false };
}

function emptySeat() {
  const node = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bos-minder';
  button.title = 'Davet bağlantısını kopyala';
  button.setAttribute('aria-label', 'Boş yer, davet bağlantısını kopyala');
  const seat = document.createElement('span');
  seat.className = 'minder';
  seat.textContent = '+';
  const text = document.createElement('span');
  text.textContent = 'Boş yer';
  button.append(seat, text);
  button.addEventListener('click', () => void copyInvite());
  node.append(button);
  return node;
}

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
      el.people.insertBefore(row.node, el.people.querySelector('li:not(.kisi)'));
    }
    row.person = person;
    row.node.classList.toggle('sessiz', person.muted);
    personDetail(row);
  }
  const empty = [...el.people.querySelectorAll('li:not(.kisi)')];
  const needed = state.capacity - people.length;
  for (const node of empty.slice(needed)) node.remove();
  for (let i = empty.length; i < needed; i++) el.people.append(emptySeat());
  el.count.textContent = people.length + '/' + state.capacity;
}

function closePeer(peer) {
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
    peer.audio.muted = state.deaf;
    peer.music.muted = state.deaf || state.hidden.music;
    peer.screenAudio.muted = state.deaf || state.hidden.screen;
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

async function syncOutgoingTracks(state, peer) {
  const [voice, video, music, screenAudio] = peer.pc.getTransceivers();
  if (!screenAudio || peer.pc.signalingState === 'closed') return;
  for (const transceiver of [voice, video, music, screenAudio]) transceiver.direction = 'sendrecv';
  if (!peer.grouped) {
    // Aynı akışta olmaları görüntü ile sesi eş zamanlı tutar.
    const stream = new MediaStream();
    for (const { sender } of [video, screenAudio]) sender.setStreams?.(stream);
    peer.grouped = true;
  }
  await Promise.all([
    voice.sender.replaceTrack(voiceTrack(state)),
    video.sender.replaceTrack(hides(state, peer.id, 'screen') ? null : state.screenStream?.getVideoTracks()[0] ?? null),
    music.sender.replaceTrack(hides(state, peer.id, 'music') ? null : state.musicSource?.track ?? null),
    screenAudio.sender.replaceTrack(hides(state, peer.id, 'screen') ? null : state.screenStream?.getAudioTracks()[0] ?? null),
  ]);
}

function syncAllTracks(state) {
  return Promise.all([...state.peers.values()].map(peer =>
    runPeer(state, peer, () => syncOutgoingTracks(state, peer))));
}

function addPeer(state, id) {
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  const audio = createAudio(state, state.volumes.get(id) ?? 1);
  const music = createAudio(state, musicLevel());
  const screenAudio = createAudio(state, streamLevel());
  const peer = {
    id, pc, audio, music, screenAudio, grouped: false, slowFor: 0, initiator: state.id < id, screenStream: null,
    sending: Promise.resolve(), work: Promise.resolve(), pending: [], meter: null, problem: false,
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
    if (position === 1) {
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
      audio.srcObject = stream;
      peer.meter?.source.disconnect();
      peer.meter = audioMeter(state, stream);
      startPlayback(state, audio);
    }
  };
  if (peer.initiator) {
    for (const kind of ['audio', 'video', 'audio', 'audio']) pc.addTransceiver(kind, { direction: 'sendrecv' });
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
  const sharing = Boolean(state.screenStream);
  const owner = state.people.find(person => person.screen);
  const peers = sharing ? [...state.peers.values()].filter(peer => !hides(state, peer.id, 'screen')) : [state.peers.get(owner?.id)].filter(Boolean);
  let worst;
  for (const peer of peers) {
    const reports = await peer.pc.getStats().catch(() => new Map());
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
async function rejoin(state) {
  const access = await api('join', { name: state.name, room: state.room, muted: state.muted, previous: state.token },
    AbortSignal.any([state.abort.signal, AbortSignal.timeout(70_000)]));
  if (!isActive(state)) {
    leaveRequest(access);
    return;
  }
  for (const peer of state.peers.values()) closePeer(peer);
  state.peers.clear();
  for (const row of state.rows.values()) row.node.remove();
  state.rows.clear();
  if (access.epoch !== state.epoch) {
    chat.restart();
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

async function syncRoom(state) {
  let revision = -1;
  let cursor = 0;
  let failures = 0;
  while (isActive(state)) {
    try {
      const result = await api('poll', { token: state.token, revision, cursor, chat: chat.cursor },
        AbortSignal.any([state.abort.signal, AbortSignal.timeout(21_000)]));
      if (!isActive(state)) return;
      failures = 0;
      state.offline = false;
      state.clockOffset = result.now - Date.now();
      chat.receive(result.messages, state.id);
      if (revision !== result.revision) {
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
        const hideChanged = hideKey(state.people) !== hideKey(result.people);
        state.people = result.people;
        const self = state.people.find(person => person.id === state.id);
        if (self && !state.hideBusy) state.hidden = self.hide;
        state.capacity = result.capacity;
        renderPeople(state, result.people);
        video.update(result.watch);
        okey.update(result.okey, state.clockOffset);
        refreshMedia(state);
        if (hideChanged && (state.screenStream || state.musicSource)) void syncAllTracks(state);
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
  el.mic.classList.toggle('kapali', muted);
  el.sound.classList.toggle('kapali', state.deaf);
}

function roomUrl(room, forInvite = false) {
  const url = new URL('/', forInvite && publicHost ? publicHost : location.origin);
  if (!forInvite && publicHost) url.searchParams.set('yayin', publicHost);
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
      context = new Context();
      void context.resume().catch(() => {});
    }
    if (withMic) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      } catch (err) {
        throw new Error(micError(err));
      }
    }
    el.lobbyError.textContent = 'Odaya bağlanıyor…';
    const access = await api('join', { name: el.name.value, room: inviteId(), muted: !stream }, AbortSignal.timeout(70_000));
    const state = {
      ...access, name: el.name.value.trim(), context, stream, muted: !stream, deaf: false, offline: false,
      rows: new Map(), peers: new Map(), volumes: new Map(), people: [], capacity: 6, abort: new AbortController(), iceServers: stun,
      hidden: { screen: false, music: false }, hideBusy: false, view: null, sources: [], fresh: new Set(), clockOffset: 0,
    };
    session = state;
    state.localMeter = audioMeter(state, stream);
    await prepareVoice(state);
    if (!isActive(state)) return;
    context?.addEventListener('statechange', () => { if (isActive(state)) void syncAllTracks(state); });
    state.meterTimer = setInterval(() => updateMeters(state), 100);
    history.replaceState(null, '', roomUrl(state.room));
    try { localStorage.setItem('sedir-name', el.name.value.trim()); } catch {}
    el.lobby.hidden = true;
    el.room.hidden = false;
    el.manualInvite.hidden = true;
    el.roomNote.textContent = '';
    el.invite.textContent = 'Davet et';
    updateControls(state);
    el.musicFile.value = '';
    el.youtubeUrl.value = '';
    el.linkStatus.textContent = '';
    el.musicPanel.open = false;
    chat.reset();
    video.reset();
    showPane('chat');
    renderPeople(state, []);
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
  state.abort.abort();
  state.screenStream?.getTracks().forEach(track => track.stop());
  cleanMusic(state.musicSource);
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
  el.name.focus();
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
  const screenOwner = state.people.find(person => person.screen);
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
  el.okeyOpen.textContent = !okey.active ? '101 Okey' : view === 'okey' ? 'Masayı gizle' : okey.myTurn ? '101: sıra sende' : '101 masası';
  el.okeyOpen.classList.toggle('ana', okey.myTurn && view !== 'okey');
  el.paneOkey.hidden = view !== 'okey';
  if (view !== 'okey' && el.room.dataset.pane === 'okey') showPane('chat');
  const names = { okey: okey.myTurn && view !== 'okey' ? '101, sıra sende' : '101 Okey', screen: 'Yayın, ' + (state.screenStream ? 'sen' : screenOwner?.name ?? ''), video: 'Video' };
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
  if (!view || closed[view]) leaveFullscreen();
}

function showView(view) {
  if (!session) return;
  session.view = view;
  renderStage(session);
}

function updateLive(state) {
  const owner = state.people.find(person => person.screen);
  if (!owner) return;
  const seconds = (Date.now() + state.clockOffset - owner.screenSince) / 1000;
  el.liveTime.textContent = clockText(seconds);
  el.liveViewers.textContent = state.people.filter(person => person !== owner && !person.hide.screen).length + ' izleyici';
}

function refreshMedia(state) {
  if (!isActive(state)) return;
  const screenOwner = state.people.find(person => person.screen);
  applyMutes(state);
  const stream = state.screenStream ??
    (screenOwner && !state.hidden.screen && state.peers.get(screenOwner.id)?.screenStream || null);
  if (el.screenView.srcObject !== stream) {
    setStageLive(false);
    el.screenView.srcObject = stream;
    if (stream) void el.screenView.play().catch(() => {});
  }
  if (!stream) setStageLive(false);
  const sharing = Boolean(state.screenStream);
  el.screenTitle.textContent = sharing ? 'Sen yayındasın' : screenOwner ? screenOwner.name + ' yayında' : '';
  el.endScreen.hidden = !sharing;
  el.streamSound.hidden = el.hideScreen.hidden = sharing;
  const silent = sharing && !state.screenStream.getAudioTracks().length;
  el.sendSound.disabled = silent;
  el.soundNote.hidden = !silent;
  if (!stream) el.liveQuality.textContent = el.streamStats.textContent = '';
  setButton(el.screen, 'screen', sharing ? 'Yayını bitir' : 'Yayın başlat');
  el.screen.setAttribute('aria-pressed', String(sharing));
  el.screen.disabled = el.emptyScreen.disabled = Boolean(state.screenBusy || (!sharing &&
    (!navigator.mediaDevices?.getDisplayMedia || (screenOwner && screenOwner.id !== state.id))));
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
el.emptyVideo.addEventListener('click', () => {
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
  const { height, fps } = streamChoice();
  try { localStorage.setItem('sedir-yayin', JSON.stringify({ height, fps, sound: el.sendSound.checked })); } catch {}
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
  else void shareScreen(state);
}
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
el.leave.addEventListener('click', () => exit('', false));
window.addEventListener('pagehide', () => exit());
async function copyInvite() {
  const state = session;
  if (!state) return;
  const url = roomUrl(state.room, true);
  try {
    await navigator.clipboard.writeText(url);
    if (!isActive(state)) return;
    el.invite.textContent = 'Bağlantı kopyalandı';
    setTimeout(() => { el.invite.textContent = 'Davet et'; }, 2500);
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
el.mic.addEventListener('click', async () => {
  const state = session;
  if (!state) return;
  el.mic.disabled = true;
  el.roomNote.textContent = '';
  try {
    let track = state.stream?.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') {
      const stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      if (!isActive(state)) {
        stream.getTracks().forEach(item => item.stop());
        return;
      }
      state.stream?.getTracks().forEach(item => item.stop());
      state.stream = stream;
      state.localMeter?.source.disconnect();
      state.localMeter = audioMeter(state, stream);
      track = stream.getAudioTracks()[0];
      state.muted = true;
      await prepareVoice(state);
      await syncAllTracks(state);
    }
    if (!isActive(state)) return;
    state.muted = !state.muted;
    track.enabled = !state.muted;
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
  for (const name of ['height', 'fps']) {
    const option = el.streamSettings.querySelector(`[name="${name}"][value="${Number(saved[name])}"]`);
    if (option) option.checked = true;
  }
  el.sendSound.checked = saved.sound !== false;
} catch {}
lobby();
