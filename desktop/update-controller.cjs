'use strict';

// Tek bir denetim/indirme zinciri çalışır. Kurulum istekleri devam eden
// denetimi bekler ve onaydan sonra sürümü yeniden doğrular.
function createUpdates({ current, latest, download, show, confirm, install, manual, onError }) {
  let ready = null;
  let highest = current;
  let pending = null;
  let applying = false;
  let closing = false;
  const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

  function display(message) {
    show({ message: message || 'Sedir ' + ready.version + ' hazır.', percent: null,
      action: 'Güncelle ve yeniden başlat', run: apply });
  }

  async function refresh() {
    const release = await latest();
    const version = release.version;
    if (!/^\d+\.\d+\.\d+$/.test(version) || newer(highest, version)) throw Error('Sürüm doğrulanamadı.');
    if (closing || !newer(version, current)) return false;
    if (ready?.version === version) return true;
    highest = version;
    ready = null;
    show({ message: 'Sedir ' + version + ' indiriliyor.', percent: 0, action: '', run: null });
    const item = await download(release);
    if (closing) return false;
    if (item.manual) {
      manual(item.manual);
      return false;
    }
    ready = { ...item, version };
    display();
    return true;
  }

  function check() {
    if (closing) return Promise.resolve(false);
    if (!pending) {
      pending = refresh().catch(() => {
        if (!ready && !closing) show({ message: '', percent: null, action: '', run: null });
        return false;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  async function apply() {
    if (closing || applying || !ready) return;
    applying = true;
    try {
      if (!await confirm()) return;
      if (pending) await pending;
      // İndirme sırasında yeni yayın çıkarsa da ara paketi kurma.
      for (let attempt = 0; attempt < 3 && !closing; attempt++) {
        const before = ready;
        if (!await check()) {
          if (ready && !closing) display('Son sürüm doğrulanamadı. Tekrar dene.');
          return;
        }
        if (ready !== before) continue;
        closing = true;
        try { await install(ready); }
        catch (error) {
          closing = false;
          onError(ready, error);
        }
        return;
      }
    } finally { applying = false; }
  }

  // Windows kapanırken indirme başlatma. Ağ yavaşsa kapanışı bekletme.
  async function verifyOnQuit(timeout = 3000) {
    closing = true;
    if (!ready || applying) return false;
    let timer;
    try {
      const release = await Promise.race([
        pending ? pending.then(() => latest()) : latest(),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), timeout); }),
      ]);
      return Boolean(ready && release?.version === ready.version);
    } catch { return false; }
    finally { clearTimeout(timer); }
  }

  return { check: () => applying ? Promise.resolve(false) : check(), verifyOnQuit,
    hasPackage: () => Boolean(ready) && !closing };
}

module.exports = { createUpdates };
