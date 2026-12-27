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
