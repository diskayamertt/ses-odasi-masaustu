'use strict';

const byId = id => document.getElementById(id);
const start = byId('start');
const stop = byId('stop');
const link = byId('link');
const form = byId('join');
const feedback = byId('feedback');

window.rooms.onStatus(({ message, busy, active }) => {
  byId('status').textContent = message;
  start.disabled = busy || active;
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
