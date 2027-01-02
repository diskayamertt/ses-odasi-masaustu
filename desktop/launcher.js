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
  try { localStorage.setItem('sedir-theme', preference); } catch {}
  scheme.addEventListener('change', render);
  render();
})();


const byId = id => document.getElementById(id);
const start = byId('start');
const stop = byId('stop');
const link = byId('link');
const form = byId('join');
const feedback = byId('feedback');

// Ad burada bir kez yazılır, odaların hepsinde hazır gelir.
const userName = byId('user-name');
const nameKey = 'sedir-name';
const showNote = () => { byId('name-note').textContent = userName.value.trim() ? 'Kaydedildi. Odalara bu adla girersin.' : 'Yazdığın ad kaydedilir, her girişte yeniden sorulmaz.'; };
userName.value = window.sedirDesktop.prefs[nameKey] ?? '';
showNote();
userName.addEventListener('input', () => {
  window.sedirDesktop.savePref(nameKey, userName.value.trim());
  showNote();
});

window.rooms.onStatus(({ message, busy, active, reopen }) => {
  byId('status').textContent = message;
  start.disabled = busy || (active && !reopen);
  start.textContent = reopen ? 'Odama dön' : 'Sunucuyu başlat';
  stop.disabled = !busy && !active;
});
window.rooms.onUpdate(({ version, message, action }) => {
  byId('version').textContent = 'Sürüm ' + version;
  byId('update').hidden = !message;
  byId('update-text').textContent = message;
  byId('update-run').hidden = !action;
  byId('update-run').textContent = action;
  byId('update-run').disabled = false;
});
byId('update-run').addEventListener('click', async () => {
  byId('update-run').disabled = true;
  try { await window.rooms.update(); } catch { byId('update-text').textContent = 'Güncelleme başlatılamadı. Uygulamayı kapatıp yeniden aç.'; }
  byId('update-run').disabled = false;
});
start.addEventListener('click', () => window.rooms.start().catch(error => {
  byId('status').textContent = error.message;
}));
stop.addEventListener('click', () => window.rooms.stop().catch(error => {
  byId('status').textContent = error.message;
}));
function showSaved(list) {
  byId('saved').hidden = !list.length;
  byId('saved-list').replaceChildren(...list.map(href => {
    const url = new URL(href);
    const row = document.createElement('li');
    const name = document.createElement('span');
    // Aynı sunucuda birden çok oda olabilir; kodun başı onları ayırır.
    name.textContent = url.hostname.replace('.onrender.com', '') + ' · ' + url.searchParams.get('oda').slice(0, 4);
    const open = document.createElement('button');
    open.className = 'primary';
    open.textContent = 'Odaya gir';
    open.addEventListener('click', async () => {
      open.disabled = true;
      byId('saved-status').textContent = 'Oda açılıyor…';
      let message = '';
      try { await window.rooms.join(href); }
      catch (error) { message = error.message.replace(/^.*?Error: /, ''); }
      byId('saved-status').textContent = message;
      open.disabled = false;
    });
    const forget = document.createElement('button');
    forget.textContent = 'Listeden çıkar';
    forget.addEventListener('click', () => void window.rooms.forget(href));
    row.append(name, open, forget);
    return row;
  }));
}
window.rooms.onSaved(showSaved);
void window.rooms.saved().then(showSaved);
byId('paste').addEventListener('click', async () => {
  try { link.value = await window.rooms.paste(); link.focus(); }
  catch { feedback.textContent = 'Pano okunamadı. Bağlantıyı kendin yapıştırabilirsin.'; }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  feedback.textContent = 'Oda açılıyor…';
  try {
    await window.rooms.join(link.value);
    feedback.textContent = '';
  } catch (error) {
    feedback.textContent = error.message.replace(/^.*?Error: /, '');
  } finally {
    button.disabled = false;
  }
});
