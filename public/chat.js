'use strict';

function createChat({ el, send, addVideo, isVisible }) {
  const groupWindow = 5 * 60_000;
  const time = new Intl.DateTimeFormat('tr', { hour: '2-digit', minute: '2-digit' });
  let last = null;
  let cursor = 0;
  let unread = 0;
  let divider = null;

  const atBottom = () => el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 60;
  const seen = () => isVisible() && !document.hidden && atBottom();

  function showUnread() {
    document.title = unread && !isVisible() || unread && document.hidden ? '(' + unread + ') Sedir' : 'Sedir';
    for (const badge of [el.chatBadge, el.sideBadge]) {
      badge.hidden = !unread;
      badge.textContent = String(unread);
    }
    el.chatJump.hidden = !unread || atBottom();
    el.chatJump.textContent = unread + ' yeni mesaj';
  }

  function markSeen() {
    if (!unread || !seen()) return;
    unread = 0;
    showUnread();
  }

  function toBottom() {
    el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
  }

  function fillText(node, text) {
    const videos = [];
    for (const part of text.split(/(https?:\/\/[^\s<>"]+)/)) {
      if (!/^https?:\/\//.test(part)) {
        node.append(part);
        continue;
      }
      const link = document.createElement('a');
      link.href = part;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = part;
      node.append(link);
      if (isYoutube(part)) videos.push(part);
    }
    return videos;
  }

  function build(message) {
    const row = document.createElement('li');
    if (message.system) {
      row.className = 'olay';
      row.textContent = message.name + ' ' + message.text;
      last = null;
      return row;
    }
    row.className = 'mesaj';
    const grouped = last && last.from === message.from && message.at - last.at < groupWindow;
    if (!grouped) {
      row.classList.add('ilk');
      const seat = document.createElement('span');
      seat.className = 'minder renk-' + message.seat % 6;
      seat.setAttribute('aria-hidden', 'true');
      seat.textContent = initial(message.name);
      const head = document.createElement('p');
      head.className = 'mesaj-ad';
      const name = document.createElement('strong');
      name.className = 'yazi-' + message.seat % 6;
      name.textContent = message.name;
      const at = document.createElement('time');
      at.dateTime = new Date(message.at).toISOString();
      at.textContent = time.format(message.at);
      head.append(name, ' ', at);
      row.append(seat, head);
    }
    const text = document.createElement('p');
    text.className = 'mesaj-metin';
    text.title = time.format(message.at);
    const videos = fillText(text, message.text);
    row.append(text);
    for (const url of videos.slice(0, 1)) {
      const add = document.createElement('button');
      add.type = 'button';
      add.textContent = 'Sıraya ekle';
      add.addEventListener('click', async () => {
        add.disabled = true;
        const error = await addVideo(url);
        el.chatStatus.textContent = error ?? '';
        add.disabled = false;
      });
      row.append(add);
    }
    last = message;
    return row;
  }

  function resizeInput() {
    el.chatText.style.height = 'auto';
    el.chatText.style.height = Math.min(el.chatText.scrollHeight + 2, 130) + 'px';
  }

  // Sağ tık: seçim yoksa mesajın tamamı seçilir, boş yerde yazı kutusuna geçilir. Menüyü uygulama ya da tarayıcı açar.
  el.chatScroll.addEventListener('contextmenu', event => {
    const selection = getSelection();
    if (!selection.isCollapsed && selection.containsNode(event.target, true)) return;
    const text = event.target.closest('li')?.querySelector('.mesaj-metin');
    if (text) selection.selectAllChildren(text);
    else el.chatText.focus();
  });
  el.chatScroll.addEventListener('scroll', () => { markSeen(); showUnread(); });
  document.addEventListener('visibilitychange', markSeen);
  el.chatJump.addEventListener('click', () => { toBottom(); markSeen(); });
  el.chatText.addEventListener('input', resizeInput);
  el.chatText.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    el.chatForm.requestSubmit();
  });
  let sending = false;
  el.chatForm.addEventListener('submit', async event => {
    event.preventDefault();
    const text = el.chatText.value.trim();
    if (!text || sending) return;
    sending = true;
    el.chatText.value = '';
    resizeInput();
    const error = await send(text);
    sending = false;
    // Gönderilemeyen yazı kaybolmasın; bu sırada yazılanı da koru.
    if (error) {
      el.chatText.value = [text, el.chatText.value].filter(Boolean).join('\n');
      resizeInput();
    } else toBottom();
    el.chatStatus.textContent = error ? 'Gönderilemedi. ' + error : '';
  });

  return {
    get cursor() { return cursor; },
    // Sunucu yeniden başladıysa mesaj numaraları baştan başlar; ekrandaki mesajlar kalır.
    restart() { cursor = 0; },
    opened() { toBottom(); markSeen(); showUnread(); },
    receive(messages, selfId) {
      const fresh = messages.filter(message => message.id > cursor);
      if (!fresh.length) return;
      const firstLoad = cursor === 0;
      const follow = firstLoad || atBottom();
      const wasSeen = firstLoad || seen();
      for (const message of fresh) {
        cursor = message.id;
        const counts = !wasSeen && !message.system && message.from !== selfId;
        if (counts && !unread) {
          divider?.remove();
          divider = document.createElement('li');
          divider.className = 'yeni-cizgi';
          divider.textContent = 'Yeni';
          el.messages.append(divider);
          last = null;
        }
        if (counts) unread += 1;
        el.messages.append(build(message));
      }
      while (el.messages.children.length > 400) el.messages.firstElementChild.remove();
      el.chatEmpty.hidden = true;
      if (follow) toBottom();
      showUnread();
    },
    reset() {
      last = divider = null;
      cursor = unread = 0;
      el.messages.replaceChildren();
      el.chatEmpty.hidden = false;
      el.chatText.value = '';
      el.chatStatus.textContent = '';
      showUnread();
    },
  };
}
