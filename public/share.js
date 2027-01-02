'use strict';

// Masaüstünde yayın açma penceresi: ekranlar ve pencereler küçük resimleriyle seçilir.
// Resimler tuvale çizilir; içerik güvenliği kuralı gömülü resim adreslerine izin vermez.
function createShare({ el, desktop, start }) {
  let list = [];
  let kind = 'screen';
  let chosen = null;
  let round = 0;

  async function paint(canvas, bytes) {
    if (!bytes?.length) return;
    try {
      const image = await createImageBitmap(new Blob([bytes]));
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      image.close();
    } catch {}
  }

  function choose(id) {
    chosen = id;
    el.shareStart.disabled = !id;
  }

  function render() {
    for (const [name, tab] of [['screen', el.shareScreens], ['window', el.shareWindows]]) {
      tab.setAttribute('aria-pressed', String(name === kind));
      tab.querySelector('span').textContent = String(list.filter(source => source.kind === name).length);
    }
    const shown = list.filter(source => source.kind === kind);
    if (!shown.some(source => source.id === chosen)) choose(kind === 'screen' ? shown[0]?.id ?? null : null);
    el.shareSources.replaceChildren(...shown.map(source => {
      const card = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'source';
      input.value = source.id;
      input.checked = source.id === chosen;
      input.addEventListener('change', () => choose(source.id));
      const picture = document.createElement('canvas');
      picture.className = 'kaynak-resim';
      void paint(picture, source.image);
      const caption = document.createElement('span');
      if (source.icon?.length) {
        const icon = document.createElement('canvas');
        icon.className = 'kaynak-simge';
        void paint(icon, source.icon);
        caption.append(icon);
      }
      const name = document.createElement('b');
      name.textContent = source.name;
      caption.append(name);
      card.title = source.name;
      card.append(input, picture, caption);
      card.addEventListener('dblclick', () => { choose(source.id); void begin(); });
      return card;
    }));
    el.shareNote.textContent = shown.length ? '' : kind === 'screen' ? 'Ekran bulunamadı. Listeyi yenile.' : 'Açık pencere yok. Simge durumundaki pencereyi önce aç, sonra listeyi yenile.';
  }

  async function load() {
    const current = ++round;
    el.shareNote.textContent = 'Ekranlar ve pencereler hazırlanıyor…';
    el.shareRefresh.disabled = true;
    try {
      const sources = await desktop.sources();
      if (current !== round) return;
      list = sources;
      render();
    } catch {
      if (current === round) el.shareNote.textContent = 'Liste alınamadı. Yeniden dene.';
    } finally {
      if (current === round) el.shareRefresh.disabled = false;
    }
  }

  const field = (form, name, value) => form.querySelector(`[name="${name}"][value="${value}"]`);

  async function begin() {
    if (!chosen || !el.shareDialog.open) return;
    el.shareStart.disabled = true;
    const data = new FormData(el.shareForm);
    field(el.streamSettings, 'height', data.get('share-height')).checked = true;
    field(el.streamSettings, 'fps', data.get('share-fps')).checked = true;
    el.sendSound.checked = el.shareSound.checked;
    el.streamSettings.dispatchEvent(new Event('change'));
    try {
      await desktop.chooseSource(chosen);
      el.shareDialog.close();
      start();
    } catch {
      el.shareNote.textContent = 'Bu pencere kapanmış. Listeden başka birini seç.';
      void load();
    }
  }

  for (const [name, tab] of [['screen', el.shareScreens], ['window', el.shareWindows]]) {
    tab.addEventListener('click', () => { kind = name; render(); });
  }
  el.shareRefresh.addEventListener('click', () => void load());
  for (const button of [el.shareCancel, el.shareClose]) button.addEventListener('click', () => el.shareDialog.close());
  el.shareForm.addEventListener('submit', event => { event.preventDefault(); void begin(); });
  // Kapanınca bekleyen liste yok sayılır ve ekran görüntüleri bellekte tutulmaz.
  el.shareDialog.addEventListener('close', () => {
    if (el.shareDialog.open) return; // Kapanıp hemen yeniden açıldıysa yeni listeye dokunma.
    round += 1;
    list = [];
    el.shareSources.replaceChildren();
  });

  return {
    open() {
      if (el.shareDialog.open) return;
      const data = new FormData(el.streamSettings);
      field(el.shareForm, 'share-height', data.get('height')).checked = true;
      field(el.shareForm, 'share-fps', data.get('fps')).checked = true;
      el.shareSound.checked = el.sendSound.checked;
      el.shareSources.replaceChildren();
      kind = 'screen';
      choose(null);
      el.shareDialog.showModal();
      void load();
    },
    close() { if (el.shareDialog.open) el.shareDialog.close(); },
  };
}
