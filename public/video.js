'use strict';

// Ortak video: herkes kendi YouTube oynatıcısını açar, sunucudaki konum ve durum izlenir.
// Oynatıcıyla postMessage üzerinden konuşulur; sayfaya üçüncü taraf betik yüklenmez.
const youtubeOrigin = 'https://www.youtube-nocookie.com';
const playing = 1;
const ended = 0;
const paused = 2;

function clockText(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const rest = String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + rest : minutes + ':' + rest;
}

function isYoutube(value) {
  try {
    return ['youtu.be', 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(new URL(value).hostname);
  } catch { return false; }
}

function createVideoRoom({ el, send, isDeaf, onChange }) {
  let watch = { current: null, playing: false, position: 0, version: -1, queue: [] };
  let receivedAt = 0;
  let player = null;
  let dragging = false;
  let hidden = false;

  const elapsed = since => (performance.now() - since) / 1000;
  const roomTime = () => watch.playing ? watch.position + elapsed(receivedAt) : watch.position;
  const playerTime = () => player.state === playing ? player.time + elapsed(player.timeAt) : player.time;

  function command(func, ...args) {
    player?.frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), youtubeOrigin);
  }

  function applyVolume() {
    command('setVolume', Number(el.videoVolume.value));
    command(isDeaf() ? 'mute' : 'unMute');
  }

  function destroy() {
    clearInterval(player?.hello);
    player = null;
    el.videoFrame.replaceChildren();
  }

  function load(entry) {
    destroy();
    const frame = document.createElement('iframe');
    frame.title = 'YouTube oynatıcısı';
    frame.allow = 'autoplay; encrypted-media';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    const url = new URL('/embed/' + entry.video, youtubeOrigin);
    url.search = new URLSearchParams({
      enablejsapi: '1', origin: location.origin, controls: '0', disablekb: '1', fs: '0', rel: '0', playsinline: '1',
      autoplay: watch.playing ? '1' : '0', start: String(Math.floor(roomTime())),
    });
    frame.src = url.href;
    const next = {
      frame, key: entry.key, ready: false, state: -1, time: 0, timeAt: performance.now(), duration: 0, live: false,
      error: false, finished: false, commandedAt: performance.now(), correctedAt: 0, loadedAt: performance.now(),
    };
    player = next;
    // Oynatıcı, "listening" iletisini alana kadar durum göndermez.
    next.hello = setInterval(() => {
      frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), youtubeOrigin);
    }, 250);
    el.videoFrame.replaceChildren(frame);
  }

  function setHidden(value) {
    hidden = value;
    if (hidden) destroy();
    else if (watch.current) load(watch.current);
    render();
    onChange();
  }

  function follow() {
    if (!player?.ready) return;
    player.commandedAt = performance.now();
    if (!player.live && Math.abs(playerTime() - roomTime()) > 0.7) command('seekTo', roomTime(), true);
    command(watch.playing ? 'playVideo' : 'pauseVideo');
  }

  function control(action, extra = {}) {
    if (watch.current) return send({ action, key: watch.current.key, ...extra });
  }

  function stateChanged(value) {
    if (value === player.state) return;
    player.state = value;
    if (value === ended && !player.finished) {
      player.finished = true;
      void control('next');
      return;
    }
    // Kullanıcı doğrudan oynatıcıya tıkladıysa odaya da yansıt.
    // Arka plana alınan mobil tarayıcının durdurması kullanıcı kararı sayılmaz.
    if (document.hidden || performance.now() - player.commandedAt < 1500) return;
    if (value === paused && watch.playing) void control('pause');
    if (value === playing && !watch.playing) void control('play');
  }

  window.addEventListener('message', event => {
    if (event.origin !== youtubeOrigin || !player || event.source !== player.frame.contentWindow) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (!player.ready) {
      player.ready = true;
      clearInterval(player.hello);
      command('addEventListener', 'onStateChange');
      command('addEventListener', 'onError');
      applyVolume();
      follow();
    }
    if (data.event === 'onError') {
      player.error = true;
      render();
    } else if (data.event === 'onStateChange') {
      stateChanged(Number(data.info));
    } else if (['initialDelivery', 'infoDelivery'].includes(data.event) && data.info) {
      const { info } = data;
      if (Number.isFinite(info.duration)) player.duration = info.duration;
      if (info.videoData) player.live = Boolean(info.videoData.isLive);
      if (Number.isFinite(info.currentTime)) {
        player.time = info.currentTime;
        player.timeAt = performance.now();
      }
      if (Number.isFinite(info.playerState)) stateChanged(info.playerState);
    }
  });

  function setPlayButton() {
    const label = watch.playing ? 'Duraklat' : 'Oynat';
    el.videoPlay.querySelector('use').setAttribute('href', watch.playing ? '#i-pause' : '#i-play');
    el.videoPlay.title = label;
    el.videoPlay.setAttribute('aria-label', label);
  }

  function render() {
    const { current, queue } = watch;
    if (current) {
      el.videoTitle.textContent = current.title || 'YouTube videosu';
      el.videoBy.textContent = current.by + ' açtı';
      el.videoLink.href = 'https://www.youtube.com/watch?v=' + current.video;
      el.videoError.hidden = !player?.error;
      el.videoFrame.hidden = Boolean(player?.error);
      setPlayButton();
    }
    el.videoNext.disabled = !queue.length;
    el.videoSkip.textContent = queue.length ? 'Sıradakine geç' : 'Videoyu kapat';
    el.queueEmpty.hidden = queue.length > 0;
    el.queue.replaceChildren(...queue.map(entry => {
      const row = document.createElement('li');
      const title = document.createElement('span');
      title.textContent = entry.title || 'YouTube videosu';
      const by = document.createElement('small');
      by.textContent = entry.by;
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.textContent = 'Kaldır';
      drop.setAttribute('aria-label', title.textContent + ', sıradan kaldır');
      drop.addEventListener('click', () => void send({ action: 'remove', key: entry.key }));
      row.append(title, by, drop);
      return row;
    }));
  }

  function tick() {
    if (!watch.current || !player) return;
    const length = player.duration;
    const now = player.ready && player.time > 0 && player.state === playing ? playerTime() : roomTime();
    el.videoSeek.disabled = player.live || !length;
    el.videoSeek.max = String(Math.floor(length));
    if (!dragging) {
      el.videoSeek.value = String(Math.floor(now));
      el.videoTime.textContent = player.live ? 'Canlı' : clockText(length ? Math.min(now, length) : now);
    }
    el.videoSeek.setAttribute('aria-valuetext', clockText(Number(el.videoSeek.value)));
    el.videoLength.textContent = player.live ? '' : clockText(length);

    const waiting = watch.playing && !player.error && player.state !== playing && performance.now() - player.loadedAt > 6000;
    el.videoBy.textContent = !player.ready ? 'Video hazırlanıyor…' :
      waiting && player.state === -1 ? 'Başlamadıysa oynatıcıya bir kez tıkla.' : watch.current.by + ' açtı';

    // Reklam ve arabellek yüzünden geride kalan oynatıcıyı odaya yetiştir.
    if (watch.playing && player.state === playing && !player.live && performance.now() - player.correctedAt > 5000 &&
        Math.abs(playerTime() - roomTime()) > 2) {
      player.correctedAt = player.commandedAt = performance.now();
      command('seekTo', roomTime(), true);
    }
  }

  el.videoPlay.addEventListener('click', () => void control(watch.playing ? 'pause' : 'play'));
  el.videoNext.addEventListener('click', () => void control('next'));
  el.videoSkip.addEventListener('click', () => void control('next'));
  el.videoStop.addEventListener('click', () => void control('stop'));
  el.videoSeek.addEventListener('input', () => {
    dragging = true;
    el.videoTime.textContent = clockText(Number(el.videoSeek.value));
  });
  el.videoSeek.addEventListener('change', async () => {
    await control('seek', { position: Number(el.videoSeek.value) });
    dragging = false;
  });
  el.videoVolume.addEventListener('input', () => {
    applyVolume();
    try { localStorage.setItem('sedir-video-volume', el.videoVolume.value); } catch {}
  });
  try { el.videoVolume.value = localStorage.getItem('sedir-video-volume') ?? '60'; } catch {}
  setInterval(tick, 500);

  return {
    applyVolume,
    setHidden,
    get current() { return watch.current; },
    get hidden() { return hidden; },
    update(next) {
      const changed = next.version !== watch.version;
      const previousKey = watch.current?.key;
      watch = next;
      receivedAt = performance.now();
      if (changed) {
        if (!watch.current) {
          destroy();
          hidden = false;
        } else if (hidden) destroy();
        else if (watch.current.key !== previousKey || !player) load(watch.current);
        else follow();
      }
      render();
      tick();
      onChange();
    },
    reset() {
      destroy();
      hidden = false;
      watch = { current: null, playing: false, position: 0, version: -1, queue: [] };
      render();
    },
  };
}
