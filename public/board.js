'use strict';

// Her profilin anahtarı cihazında kalır. Sunucu yalnızca kendi kapsamına ait
// erişim belirtecini ve şifreli kayıtları görür. Oda adı bir kimlik bilgisi değildir.
function createEffectBoard(el) {
  const utf8 = new TextEncoder();
  const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2,'0')).join('');
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  let current, generation = 0;
  const message = (state, text) => { if (state === current) el.fxMessage.textContent = text; };
  function base64(bytes) {
    let binary = '';
    for (let i=0; i<bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }
  async function browserStorage({op,key,id,label,data}) {
    if (op === 'info') return {scope:'browser'};
    return new Promise((resolve,reject) => {
      const request = indexedDB.open('sedir-effects',1);
      request.onupgradeneeded = () => request.result.createObjectStore('audio');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('audio','readwrite');
        const table = tx.objectStore('audio');
        const query = op === 'list' ? table.getAll(IDBKeyRange.bound(key+':',key+':~')) :
          op === 'get' ? table.get(key+':'+id) : op === 'delete' ? table.delete(key+':'+id) :
          table.add({id,label,data},key+':'+id);
        tx.oncomplete = () => {
          db.close();
          resolve(op === 'list' ? {items:query.result} : query.result);
        };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }
  async function storage(state) {
    const name = state.name.normalize('NFC').toLocaleLowerCase('tr');
    let secret;
    if (window.sedirDesktop) secret = await window.sedirDesktop.profile(name);
    else {
      const profile = 'sedir-fx:' + name;
      secret = localStorage.getItem(profile) || hex(random(32));
      localStorage.setItem(profile,secret);
    }
    let send = body => call(state,'effects',body);
    let info;
    try { info = await send({op:'info'}); }
    catch (err) { if (err.status !== 404) throw err; }
    const remote = Boolean(info?.scope);
    if (!remote) {
      send = window.sedirDesktop?.localEffects || browserStorage;
      info = await send({op:'info'});
    }
    const master = await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const derive = async purpose => new Uint8Array(await crypto.subtle.sign('HMAC',master,utf8.encode(purpose + ':' + info.scope)));
    const key = hex(await derive('access'));
    const aes = await crypto.subtle.importKey('raw',await derive('audio'),'AES-GCM',false,['encrypt','decrypt']);
    async function seal(bytes,tag) {
      const iv = random(12);
      const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(tag)},aes,bytes);
      const result = new Uint8Array(12+cipher.byteLength);
      result.set(iv); result.set(new Uint8Array(cipher),12);
      return base64(result);
    }
    async function open(input,tag) {
      const bytes = Uint8Array.from(atob(input),c=>c.charCodeAt(0));
      return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:utf8.encode(tag)},aes,bytes.slice(12));
    }
    return {remote,seal,open,request:body=>send({...body,key})};
  }

  // Dosya eklenirken tek kanallı 24 kHz PCM'e dönüştür. Orijinal dosya ve etiketleri gönderilmez.
  async function samples(state,file) {
    if (file.size > 4*1024*1024) throw Error('Dosya 4 MB sınırını aşıyor.');
    const audio = await state.context.decodeAudioData(await file.arrayBuffer());
    if (audio.duration > 12 || !audio.length) throw Error('En fazla 12 saniyelik bir ses seç.');
    const offline = new OfflineAudioContext(1,Math.ceil(audio.duration*24000),24000);
    const node = offline.createBufferSource();
    node.buffer = audio;
    node.connect(offline.destination);
    node.start();
    const signal = (await offline.startRendering()).getChannelData(0);
    return Int16Array.from(signal,v=>Math.round(Math.min(1,Math.max(-1,v))*32767));
  }
  function stop(state) {
    ++generation;
    const fx = state?.effect;
    if (!fx) return;
    state.effect = null;
    fx.source.onended = null;
    if (fx.started) fx.source.stop();
    fx.monitor.pause();
    fx.monitor.srcObject = null;
    fx.monitorStream.stream.getTracks().forEach(t=>t.stop());
    if (fx.destination) {
      try { state.musicSource?.node.disconnect(fx.destination); } catch {}
      fx.destination.stream.getTracks().forEach(t=>t.stop());
      if (isActive(state)) void syncAllTracks(state);
    }
    fx.source.disconnect();
    fx.gain.disconnect();
    fx.button.classList.remove('playing');
    el.fxStop.disabled = true;
    message(state,'');
  }
  async function play(state,item,preview,button) {
    stop(state);
    const seq = generation;
    const ctx = state.context;
    try {
      if (!preview && myself(state)?.silenced) throw Error('Odada susturuldun. Yalnızca önizleme yapabilirsin.');
      message(state,'Ses hazırlanıyor…');
      await ctx.resume();
      const store = await state.board;
      if (!item.pcm) {
        const entry = await store.request({op:'get',id:item.id});
        item.pcm = new Int16Array(await store.open(entry.data,item.id+':sound'));
      }
      if (seq !== generation || current !== state) return;
      const buffer = ctx.createBuffer(1,item.pcm.length,24000);
      buffer.copyToChannel(Float32Array.from(item.pcm,x=>x/32768),0);
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      source.buffer = buffer;
      gain.gain.value = Number(el.fxVolume.value)/100;
      const monitor = new Audio();
      monitor.muted = state.deaf;
      if (sound.output && monitor.setSinkId) await monitor.setSinkId(sound.output);
      if (seq !== generation || current !== state) return;
      const monitorStream = ctx.createMediaStreamDestination();
      source.connect(gain).connect(monitorStream);
      monitor.srcObject = monitorStream.stream;
      const destination = preview ? null : ctx.createMediaStreamDestination();
      const fx = state.effect = {source,gain,monitor,monitorStream,destination,button,id:item.id};
      el.fxStop.disabled = false;
      if (destination) {
        gain.connect(destination);
        state.musicSource?.node.connect(destination);
        await syncAllTracks(state);
      }
      if (state.effect !== fx) return;
      await monitor.play();
      if (state.effect !== fx) return;
      source.onended = () => { if (state.effect === fx) stop(state); };
      button.classList.add('playing');
      message(state,(preview ? 'Önizleme · ' : 'Odada çalıyor · ') + item.name);
      source.start(ctx.currentTime + .08);
      fx.started = true;
    } catch (err) {
      if (seq === generation && state === current) { stop(state); message(state,err.message); }
    }
  }
  function paint(state) {
    if (current !== state) return;
    el.fxCount.textContent = state.pads.length + ' / 16';
    el.fxList.replaceChildren();
    for (const item  of state.pads) {
      const card = document.createElement('div');
      card.className = 'fx-card';
      const make = (text,title,icon) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label',title);
        if (icon) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
          svg.setAttribute('class','ikon');
          const use = document.createElementNS(svg.namespaceURI,'use');
          use.setAttribute('href','#i-'+icon);
          svg.append(use);
          button.append(svg);
        }
        button.append(text);
        card.append(button);
        return button;
      };
      const send = make(item.name,'Odada çal · '+item.name,'wave');
      send.onclick = () => void play(state,item,false,send);
      const listen = make('Dinle','Önizle · '+item.name,'headphones');
      listen.onclick = () => void play(state,item,true,listen);
      const remove = make('Sil','Sil · '+item.name);
      remove.onclick = async () => {
        if (remove.textContent === 'Sil') {
          remove.textContent = 'Emin misin?';
          setTimeout(()=>{remove.textContent='Sil';},3500);
          return;
        }
        remove.disabled = true;
        try {
          if (state.effect?.id === item.id) stop(state);
          const store = await state.board;
          await store.request({op:'delete',id:item.id});
          state.pads = state.pads.filter(p=>p!==item);
          paint(state);
          message(state,'Efekt silindi.');
        } catch (err) { message(state,err.message); remove.disabled=false; }
      };
      el.fxList.append(card);
    }
  }
  async function load(state) {
    el.fxSave.disabled = true;
    el.fxLocation.textContent = 'Panel açılıyor…';
    try {
      const store = await (state.board = storage(state));
      const {items} = await store.request({op:'list'});
      const pads = await Promise.all(items.map(async ({id,label}) => ({
        id,name:new TextDecoder().decode(await store.open(label,id+':name')),
      })));
      if (state !== current) return;
      state.pads = pads;
      el.fxLocation.textContent = (store.remote ? 'Sunucuda · ' : 'Bu cihazda · ') + state.name;
      paint(state);
      el.fxSave.disabled = false;
    } catch (err) {
      state.board = null;
      if (state !== current) return;
      el.fxLocation.textContent = 'Panel açılamadı';
      message(state,err.message + ' Paneli kapatıp tekrar aç.');
    }
  }
  el.fxPanel.addEventListener('toggle', event => {
    if (event.newState === 'open' && current && !current.board) void load(current);
  });
  el.fxFile.onchange = () => {
    const file = el.fxFile.files[0];
    el.fxFilename.textContent = file?.name || 'Ses dosyası seç';
    el.fxName.value = file?.name.replace(/\.[^.]*$/,'').slice(0,32) || '';
  };
  el.fxAdd.onsubmit = async event => {
    event.preventDefault();
    const state = current, file = el.fxFile.files[0], name = el.fxName.value.trim();
    if (!state?.board || !file || el.fxSave.disabled) return;
    if (!name) return message(state,'Efekt adı yaz.');
    if (state.pads.length >= 16) return message(state,'Panel dolu. Bir efekt silerek yer aç.');
    el.fxSave.disabled = true;
    try {
      message(state,'Kaydediliyor…');
      const store = await state.board;
      const pcm = await samples(state,file);
      const id = hex(random(16));
      const label = await store.seal(utf8.encode(name),id+':name');
      const data = await store.seal(pcm.buffer,id+':sound');
      if (state !== current) return;
      await store.request({op:'add',id,label,data});
      if (state !== current) return;
      state.pads.push({name,id,pcm});
      el.fxAdd.reset();
      el.fxFile.onchange();
      paint(state);
      message(state,'Efekt kaydedildi.');
    } catch (err) { message(state,err.message); }
    finally { if (state === current) el.fxSave.disabled = false; }
  };
  el.fxVolume.oninput = () => {
    el.fxLevel.value = el.fxVolume.value + '%';
    if (current?.effect) current.effect.gain.gain.value = Number(el.fxVolume.value)/100;
  };
  el.fxStop.onclick = () => stop(current);
  return {
    enter(state) { current = state; state.pads = []; },
    leave(state) {
      stop(state);
      current = null;
      if (el.fxPanel.matches(':popover-open')) el.fxPanel.hidePopover();
      el.fxList.replaceChildren();
      el.fxAdd.reset();
      el.fxFile.onchange();
      el.fxMessage.textContent = el.fxCount.textContent = '';
    },
  };
}
