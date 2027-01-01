'use strict';

// 101 Okey ekranı. Sunucu masayı yönetir; burada yalnızca ıstakanın dizilişi tutulur.
function createOkey({ el, send, onChange }) {
  const { face, readMeld, readPair, grow, standIns, findPairs, bestMelds } = globalThis.okeyRules;
  const colors = ['kara', 'mavi', 'sari', 'kirmizi'];
  const colorNames = ['siyah', 'mavi', 'sarı', 'kırmızı'];
  const narrow = matchMedia('(max-width: 759px)');
  let game = null;
  let rack = [];
  let selected = null;
  let fresh = null;
  let risky = null;
  let drag = null;
  let busy = false;
  let clockOffset = 0;
  let message = '';
  let messageTimer = 0;
  let dealt = '';

  const make = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const columns = () => narrow.matches ? 12 : 16;
  const slots = () => narrow.matches ? 36 : 32;
  const myTurn = () => game?.phase === 'play' && game.you !== null && game.turn === game.you;
  const canPlay = () => myTurn() && game.stage === 'discard';

  function tell(text) {
    message = text;
    clearTimeout(messageTimer);
    if (text) messageTimer = setTimeout(() => { message = ''; renderBar(); }, 6000);
    renderBar();
  }

  async function act(action, more = {}) {
    if (busy) return false;
    busy = true;
    try {
      const error = await send({ action, ...more });
      if (error) tell(error);
      return !error;
    } finally { busy = false; }
  }

  // Masadaki okey, yerine geçtiği taşın rengi ve sayısıyla çizilir; sarı zemin ve yıldız onu belli eder.
  function tile(id, stands = null) {
    const own = face(id, game.joker);
    const { c, n } = stands ?? own;
    const node = make('span', 'tas tas-' + colors[c]);
    node.classList.toggle('tas-okey', own.wild);
    node.append(make('b', '', String(n)), make('i', '', own.wild ? '★' : own.fake ? '◎' : '●'));
    node.setAttribute('aria-label', (own.wild ? 'Okey' + (stands ? ', yerine geçtiği taş ' : ' ') : '') + colorNames[c] + ' ' + n + (own.fake ? ', sahte okey' : ''));
    return node;
  }

  function syncRack() {
    const key = game.history.length + ':' + game.indicator + ':' + game.you;
    if (key !== dealt) {
      dealt = key;
      rack = Array(slots()).fill(null);
      game.rack.forEach((id, index) => { rack[index] = id; });
      selected = fresh = risky = null;
      if (game.rack.length) arrange(false);
      return;
    }
    const held = new Set(game.rack);
    rack = rack.map(id => held.has(id) ? id : null);
    for (const id of game.rack) {
      if (rack.includes(id)) continue;
      // Çekilen taş dizilmiş perlere yapışmasın diye en sondaki boş yere konur.
      rack[rack.lastIndexOf(null)] = id;
      fresh = id;
    }
    if (!held.has(selected)) selected = null;
    if (!held.has(fresh)) fresh = null;
  }

  function groups() {
    const result = [];
    const width = columns();
    let current = [];
    rack.forEach((id, index) => {
      if (index % width === 0 && current.length) { result.push(current); current = []; }
      if (id !== null) current.push(id);
      else if (current.length) { result.push(current); current = []; }
    });
    if (current.length) result.push(current);
    return {
      melds: result.map(ids => readMeld(ids, game.joker)).filter(Boolean),
      pairs: result.map(ids => readPair(ids, game.joker)).filter(Boolean),
    };
  }

  function place(sets, loose) {
    const width = columns();
    const size = slots();
    const next = Array(size).fill(null);
    let at = 0;
    for (const set of sets) {
      if (at % width && at % width + set.length > width) at += width - at % width;
      if (at + set.length > size) { loose = [...set, ...loose]; continue; }
      set.forEach((id, index) => { next[at + index] = id; });
      at += set.length;
      if (at % width) at += 1;
    }
    // Boştaki taşlar perlerden uzak dursun diye sondan doldurulur.
    let end = size - 1;
    for (const id of [...loose].reverse()) {
      while (next[end] !== null) end -= 1;
      next[end--] = id;
    }
    rack = next;
  }

  function arrange(pairs) {
    const order = (a, b) => {
      const [one, two] = [face(a, game.joker), face(b, game.joker)];
      return two.wild - one.wild || one.c - two.c || one.n - two.n;
    };
    const sets = pairs ? findPairs(game.rack, game.joker) : bestMelds(game.rack, game.joker).melds.map(meld => meld.tiles);
    const used = new Set(sets.flat());
    place(sets, game.rack.filter(id => !used.has(id)).sort(order));
  }

  function move(id, slot) {
    const from = rack.indexOf(id);
    if (from < 0 || from === slot) return;
    const width = columns();
    if (rack[slot] !== null) {
      // Dolu yere bırakınca taşlar en yakın boşluğa doğru kayar.
      rack[from] = null;
      const row = Math.floor(slot / width);
      let gap = -1;
      for (let step = 1; step < width && gap < 0; step += 1) {
        for (const at of [slot + step, slot - step]) {
          if (gap < 0 && at >= 0 && at < rack.length && Math.floor(at / width) === row && rack[at] === null) gap = at;
        }
      }
      if (gap < 0) { rack[from] = rack[slot]; rack[slot] = id; return; }
      const step = gap > slot ? -1 : 1;
      for (let at = gap; at !== slot; at += step) rack[at] = rack[at + step];
    } else rack[from] = null;
    rack[slot] = id;
  }

  // Süren elin cezası henüz toplama girmemiştir.
  const fines = seat => game.phase === 'play' ? seat.fines : 0;
  const extendable = id => game.melds.some(meld => grow(meld, id, game.joker, game.added));

  async function discard(id) {
    if (!canPlay()) return tell(myTurn() ? 'Önce taş çek.' : 'Sıra sende değil.');
    const wild = face(id, game.joker).wild;
    if (game.rack.length > 1 && risky !== id && (wild || extendable(id))) {
      risky = id;
      return tell((wild ? 'Okey atmak' : 'Bu taş işlek, atmak') + ' 101 ceza yazar. Yine de atmak için bir daha bırak.');
    }
    risky = null;
    await act('discard', { tile: id });
  }

  function drop(id, target, point) {
    const slot = target?.closest('[data-slot]');
    const meld = target?.closest('[data-meld]');
    if (slot) move(id, Number(slot.dataset.slot));
    else if (meld) {
      const box = meld.getBoundingClientRect();
      if (!canPlay()) tell(myTurn() ? 'Önce taş çek.' : 'Sıra sende değil.');
      else void act('add', { tile: id, meld: Number(meld.dataset.meld), side: point && point.x < box.left + box.width / 2 ? 'start' : 'end' });
    } else if (target?.closest('#okey-drop')) void discard(id);
    selected = null;
    render();
  }

  const openedText = (seat, mine = false) => !seat.opened ? 'Açmadı' :
    seat.openedWith + (seat.opened === 'pairs' ? ' çift' : ' ile seri') + (mine ? ' açtın' : ' açtı');

  function renderSeat(node, index) {
    const seat = game.seats[index];
    node.classList.toggle('sirada', game.phase === 'play' && game.turn === index);
    node.classList.toggle('acti', Boolean(seat.opened));
    const score = seat.total + fines(seat) + ' puan' + (fines(seat) ? ' (ceza ' + seat.fines + ')' : '');
    node.replaceChildren(make('strong', '', seat.name), make('span', 'acilis', openedText(seat)),
      make('small', 'sayi', seat.count + ' taş'), make('small', 'sayi', score));
    if (seat.away) node.append(make('small', '', 'Yerine bot oynuyor'));
    // Oyun sürerken izleyen biri botun yerine geçebilir.
    if (seat.bot && game.you === null) {
      const sit = make('button', 'okey-otur', 'Yerine geç');
      sit.type = 'button';
      sit.addEventListener('click', () => void act('sit', { seat: index }));
      node.append(sit);
    }
  }

  // Sıra saat yönünün tersine döner: soldaki sana atar, sen sağdakine atarsın.
  function renderSeats() {
    const base = game.you ?? 0;
    const at = step => (base + step) % 4;
    renderSeat(el.okeyRight, at(1));
    renderSeat(el.okeyTop, at(2));
    renderSeat(el.okeyLeft, at(3));
    el.okeyBottom.hidden = game.you !== null;
    if (game.you === null) renderSeat(el.okeyBottom, base);
    for (const [pile, index] of [[el.okeyPileRight, at(1)], [el.okeyPileTop, at(2)]]) {
      const { top, name } = game.seats[index];
      pile.replaceChildren(...top === null ? [] : [tile(top)]);
      pile.title = name + ' son bunu attı';
    }
    const before = game.seats[at(3)];
    const usable = myTurn() && game.stage === 'draw' && before.top !== null;
    el.okeyTake.disabled = !usable;
    el.okeyTake.classList.toggle('alinir', usable);
    el.okeyTake.title = before.name + ' sana bunu attı';
    el.okeyTake.replaceChildren(make('small', '', game.you === null ? 'Son atılan' : 'Sana atılan'),
      before.top === null ? make('span', 'bos-tas') : tile(before.top), make('small', '', usable ? 'Al' : ''));
  }

  const blocks = () => el.okeyMelds.clientWidth >= 760 ? 2 : 1;

  function meldNode(meld) {
    const node = make('div', 'okey-per');
    node.dataset.meld = meld.id;
    node.title = game.seats[meld.seat].name + ' açtı';
    const stands = standIns(meld, game.joker);
    node.append(...meld.tiles.map((id, index) => tile(id, stands[index])));
    node.style.gridTemplateColumns = 'repeat(' + meld.tiles.length + ', 1fr)';
    node.classList.toggle('uyar', selected !== null && canPlay() && Boolean(game.seats[game.you].opened) &&
      Boolean(grow(meld, selected, game.joker, game.added)));
    node.addEventListener('click', event => { if (selected !== null) drop(selected, node, { x: event.clientX }); });
    return node;
  }

  function renderBoard() {
    const draw = myTurn() && game.stage === 'draw';
    el.okeyStock.disabled = !draw;
    el.okeyStock.classList.toggle('alinir', draw);
    el.okeyStock.querySelector('b').textContent = game.stock;
    el.okeyStock.title = game.stock ? 'Ortadan taş çek' : 'Taş kalmadı, eli bitir';
    el.okeyStock.querySelector('small').textContent = game.stock ? 'Çek' : 'Eli bitir';
    el.okeyIndicator.replaceChildren(tile(game.indicator));
    const joker = make('span', 'tas tas-okey tas-' + colors[game.joker.c]);
    joker.append(make('b', '', String(game.joker.n)), make('i', '', '★'));
    joker.setAttribute('aria-label', 'Okey: ' + colorNames[game.joker.c] + ' ' + game.joker.n);
    el.okeyJoker.replaceChildren(joker);

    // Her taş kendi sayısının sütununda durur; perler sığdıkları ilk satıra yerleşir.
    const columnsOfRows = Array.from({ length: blocks() }, () => []);
    for (const meld of game.melds) {
      if (meld.type === 'pair') continue;
      const length = meld.tiles.length;
      const from = meld.type === 'run' ? meld.from : Math.min(meld.n, 14 - length);
      const fits = row => row.melds.every(other => from > other.to + 1 || from + length < other.from);
      let target = null;
      for (const rows of columnsOfRows) target ??= rows.find(fits);
      if (!target) {
        target = { melds: [] };
        columnsOfRows.reduce((a, b) => b.length < a.length ? b : a).push(target);
      }
      target.melds.push({ from, to: from + length - 1, meld });
    }
    el.okeyMelds.replaceChildren(...columnsOfRows.map(rows => {
      const block = make('div', 'okey-blok');
      block.append(...rows.map(row => {
        const line = make('div', 'okey-sira');
        line.append(...row.melds.map(({ from, to, meld }) => {
          const node = meldNode(meld);
          node.style.gridColumn = from + ' / ' + (to + 1);
          return node;
        }));
        return line;
      }));
      return block;
    }));
    const pairs = game.melds.filter(meld => meld.type === 'pair');
    el.okeyPairs.replaceChildren(...pairs.map(meldNode));
    el.okeyPairBox.hidden = !pairs.length;
    el.okeyEmpty.hidden = game.melds.length > 0;
    el.okeyEmpty.textContent = 'Henüz kimse açmadı.';
  }

  function renderRack() {
    const width = columns();
    const { melds, pairs } = groups();
    const opened = game.seats[game.you].opened;
    const inMeld = new Set(opened === 'pairs' ? [] : melds.flatMap(meld => meld.tiles));
    const inPair = new Set(opened === 'sets' ? [] : pairs.flatMap(pair => pair.tiles));
    const focused = document.activeElement?.dataset?.tile;
    el.okeyRack.replaceChildren(...rack.map((id, slot) => {
      const node = make('li', 'yuva');
      node.dataset.slot = slot;
      node.classList.toggle('satir-sonu', (slot + 1) % width === 0);
      if (id === null) {
        node.addEventListener('click', () => { if (selected !== null) drop(selected, node); });
        return node;
      }
      const button = make('button', 'yuva-tas');
      button.type = 'button';
      button.dataset.tile = id;
      button.append(tile(id));
      button.setAttribute('aria-pressed', String(selected === id));
      button.classList.toggle('perde-var', inMeld.has(id));
      button.classList.toggle('ciftte', !inMeld.has(id) && inPair.has(id));
      button.classList.toggle('yeni-tas', fresh === id);
      node.append(button);
      return node;
    }));
    if (focused) el.okeyRack.querySelector('[data-tile="' + focused + '"]')?.focus({ preventScroll: true });

    const total = melds.reduce((sum, meld) => sum + meld.points, 0);
    const play = canPlay();
    const whole = melds.reduce((sum, meld) => sum + meld.tiles.length, 0) === game.rack.length - 1;
    el.okeyLay.hidden = opened === 'pairs';
    el.okeyLay.textContent = opened ? 'Yere aç' : 'Seri aç ' + total + '/' + game.points;
    el.okeyLay.disabled = !play || !melds.length || (!opened && total < game.points && !whole);
    el.okeyLayPairs.hidden = opened === 'sets';
    el.okeyLayPairs.textContent = opened ? 'Çift aç' : 'Çift aç ' + pairs.length + '/' + game.pairs;
    el.okeyLayPairs.disabled = !play || !pairs.length || (!opened && pairs.length < game.pairs);
    if (!opened && pairs.length < 3) el.okeyLayPairs.hidden = true;
    el.okeyReturn.hidden = game.taken === null;
    const { top, name } = { top: game.seats[game.you].top, name: game.seats[(game.you + 1) % 4].name };
    el.okeyDrop.replaceChildren(make('small', '', 'Taş at'), top === null ? make('span', 'bos-tas') : tile(top), make('small', '', ''));
    el.okeyDrop.title = 'Attığın taş ' + name + ' oyuncusuna gider';
    el.okeyDrop.classList.toggle('alinir', play);
  }

  function renderBar() {
    if (!game) return;
    const playing = game.phase === 'play';
    el.okeyInfo.textContent = Math.min(game.hand + (playing ? 1 : 0), game.hands) + '/' + game.hands + '. el' +
      (playing ? ' · Açış ' + game.points + ' ya da ' + game.pairs + ' çift' : '') + (game.usePot ? ' · Çanak ' + game.pot : '');
    const { event } = game;
    const who = event && event.seat !== null ? (event.seat === game.you ? 'Sen: ' : game.seats[event.seat].name + ' ') : '';
    const turn = !playing ? '' : myTurn() ? (game.stage === 'draw' ? 'Sıra sende: taş çek ya da yandan al.' :
      game.taken !== null ? 'Aldığın taşı kullan ya da geri bırak.' : 'Sıra sende: per aç, taş işle ya da bir taş at.') : '';
    el.okeyMessage.textContent = message || turn || (event ? who + event.text : '');
    el.okeyMessage.classList.toggle('uyari', Boolean(message));
    const away = game.you !== null && game.seats[game.you].away;
    el.okeyBack.hidden = !away || !playing;
    tick();
  }

  function renderScores() {
    const show = game.phase === 'between' || game.phase === 'over' || el.okeyScores.dataset.open === 'true';
    el.okeyScores.hidden = !show;
    if (!show) return;
    const finished = game.phase === 'over';
    // Eşlide karşılıklı oturanlar yan yana yazılır ve toplamları birleşir.
    const order = game.teams ? [0, 2, 1, 3] : [0, 1, 2, 3];
    const team = index => game.teams ? game.seats[index].total + game.seats[(index + 2) % 4].total : game.seats[index].total;
    const best = Math.min(...order.map(team));
    const winners = order.filter(index => team(index) === best).map(index => game.seats[index].name);
    el.okeyScoreTitle.textContent = finished ? 'Oyun bitti. Kazanan: ' + winners.join(game.teams && winners.length === 2 ? ' ve ' : ', ') : game.phase === 'between' ?
      (game.result.winner === null ? 'Kimse bitiremedi' : game.seats[game.result.winner].name + ' eli bitirdi') : 'Puan durumu';
    const row = (label, cells, tag = 'td', span = 1) => {
      const line = make('tr');
      const head = make('th', '', label);
      head.scope = 'row';
      line.append(head, ...cells.map(cell => {
        const node = make(tag, '', String(cell));
        if (tag === 'th') node.scope = 'col';
        if (span > 1) node.colSpan = span;
        return node;
      }));
      return line;
    };
    const total = row('Toplam', order.map(index => game.seats[index].total));
    const sums = game.teams ? row('Takım', [team(0), team(1)], 'td', 2) : total;
    sums.querySelectorAll('td').forEach((cell, index) => cell.classList.toggle('onde', game.history.length > 0 && team(game.teams ? index : order[index]) === best));
    total.classList.add('toplam');
    sums.classList.add('toplam');
    el.okeyTable.replaceChildren(row('El', order.map(index => game.seats[index].name), 'th'),
      ...game.history.map((entry, index) => row(String(index + 1), order.map(seat => entry.scores[seat] + (entry.won && entry.winner === seat ? ' (çanak)' : '')))), total, ...game.teams ? [sums] : []);
    el.okeyPot.textContent = game.usePot ? 'Çanakta ' + game.pot + ' puan var.' : '';
    el.okeyNext.hidden = game.you === null || game.phase === 'play';
    el.okeyNext.textContent = finished ? 'Yeniden oyna' : 'Sıradaki el';
    el.okeyLobbyBack.hidden = !finished || game.you === null;
    el.okeyScoreClose.hidden = game.phase !== 'play';
    el.okeyStand.hidden = game.you === null;
    tick();
  }

  function renderLobby() {
    el.okeyPlaces.replaceChildren(...game.seats.map((seat, index) => {
      const node = make('li');
      const mine = index === game.you;
      const button = make('button', seat.bot ? 'bos-yer' : mine ? 'benim-yer' : '', seat.bot ? 'Otur' : mine ? seat.name + ' (sen), kalk' : seat.name);
      button.type = 'button';
      button.disabled = !seat.bot && !mine;
      button.addEventListener('click', () => void (mine ? act('stand') : act('sit', { seat: index })));
      node.append(button, make('small', '', (game.teams ? 'Takım ' + (index % 2 + 1) + ' · ' : '') + (seat.bot ? 'Boş kalırsa ' + seat.name + ' oynar' : 'Hazır')));
      return node;
    }));
    const seated = game.you !== null;
    for (const input of el.okeySettings.elements) input.disabled = !seated;
    for (const [name, value] of [['folding', game.folding], ['teams', game.teams], ['pot', game.usePot]]) {
      for (const input of el.okeySettings.querySelectorAll('[name="' + name + '"]')) input.checked = (input.value === 'true') === value;
    }
    for (const input of el.okeySettings.querySelectorAll('[name="hands"]')) input.checked = Number(input.value) === game.hands;
    el.okeyStart.disabled = !seated;
    el.okeyStart.textContent = seated ? 'Oyunu başlat' : 'Oynamak için bir yere otur';
  }

  function render() {
    if (!game || drag?.moving) return;
    const lobby = game.phase === 'lobby';
    el.okeyLobby.hidden = !lobby;
    el.okeyGame.hidden = lobby;
    if (lobby) { renderLobby(); return; }
    renderSeats();
    renderBoard();
    const seated = game.you !== null;
    el.okeyMine.hidden = !seated;
    if (seated) {
      const own = game.seats[game.you];
      el.okeyMe.textContent = openedText(own, true) + ' · ' + (own.total + fines(own)) + ' puan' + (fines(own) ? ' (ceza ' + own.fines + ')' : '');
      el.okeyMine.classList.toggle('sirada', myTurn());
      renderRack();
    }
    renderBar();
    renderScores();
  }

  function tick() {
    if (!game?.deadline) { el.okeyClock.textContent = el.okeyWait.textContent = ''; return; }
    const seconds = Math.max(0, Math.ceil((game.deadline - Date.now() - clockOffset) / 1000));
    el.okeyClock.textContent = myTurn() ? seconds + ' sn' : '';
    el.okeyClock.classList.toggle('az-kaldi', seconds <= 15);
    el.okeyWait.textContent = game.phase === 'between' ? 'Sıradaki el ' + seconds + ' saniye sonra başlar.' : '';
  }
  setInterval(() => { if (!el.okeyPanel.hidden) tick(); }, 500);

  el.okeyRack.addEventListener('pointerdown', event => {
    const button = event.target.closest('[data-tile]');
    if (!button || event.button) return;
    drag = { id: Number(button.dataset.tile), button, x: event.clientX, y: event.clientY, moving: false, ghost: null, pointer: event.pointerId };
  });
  addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (!drag.moving) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.moving = true;
      const box = drag.button.getBoundingClientRect();
      drag.ghost = drag.button.firstElementChild.cloneNode(true);
      drag.ghost.classList.add('tasinan');
      drag.ghost.style.width = box.width + 'px';
      el.okeyPanel.append(drag.ghost);
      drag.button.classList.add('suruklenen');
    }
    drag.ghost.style.translate = event.clientX + 'px ' + event.clientY + 'px';
  });
  const stopDrag = event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { id, moving, ghost } = drag;
    drag = null;
    ghost?.remove();
    if (!moving) return;
    suppress = performance.now();
    if (event.type === 'pointerup') drop(id, document.elementFromPoint(event.clientX, event.clientY), { x: event.clientX });
    else render();
  };
  let suppress = -1000;
  addEventListener('pointerup', stopDrag);
  addEventListener('pointercancel', stopDrag);

  // Sürüklemeden de oynanır: taşa bas, sonra gideceği yere bas.
  el.okeyRack.addEventListener('click', event => {
    const button = event.target.closest('[data-tile]');
    if (!button || performance.now() - suppress < 100) return;
    const id = Number(button.dataset.tile);
    if (selected === id) selected = null;
    else if (selected !== null) { drop(selected, button); return; }
    else selected = id;
    render();
  });
  el.okeyDrop.addEventListener('click', () => {
    if (selected === null) tell('Önce atacağın taşı seç ya da buraya sürükle.');
    else drop(selected, el.okeyDrop);
  });
  el.okeyStock.addEventListener('click', () => void act('draw'));
  el.okeyTake.addEventListener('click', () => void act('take'));
  el.okeyReturn.addEventListener('click', () => void act('return'));
  el.okeyBack.addEventListener('click', () => void act('back'));
  el.okeyLay.addEventListener('click', () => void act('lay', { groups: groups().melds.map(meld => meld.tiles) }));
  el.okeyLayPairs.addEventListener('click', () => void act('lay', { groups: groups().pairs.map(pair => pair.tiles) }));
  el.okeySortSets.addEventListener('click', () => { arrange(false); render(); });
  el.okeySortPairs.addEventListener('click', () => { arrange(true); render(); });
  el.okeyStart.addEventListener('click', () => void act('start'));
  el.okeyNext.addEventListener('click', () => void act(game.phase === 'over' ? 'start' : 'next'));
  el.okeyLobbyBack.addEventListener('click', () => void act('lobby'));
  el.okeyShowScores.addEventListener('click', () => { el.okeyScores.dataset.open = String(el.okeyScores.dataset.open !== 'true'); renderScores(); });
  el.okeyScoreClose.addEventListener('click', () => { el.okeyScores.dataset.open = 'false'; renderScores(); });
  el.okeyStand.addEventListener('click', () => void act('stand'));
  for (const button of [el.okeyClose, el.okeyEnd]) button.addEventListener('click', () => void act('close'));
  el.okeySettings.addEventListener('submit', event => event.preventDefault());
  el.okeySettings.addEventListener('change', event => void act('set', event.target.name === 'hands' ?
    { hands: Number(event.target.value) } : { [event.target.name]: event.target.value === 'true' }));
  let shownBlocks = 1;
  new ResizeObserver(() => {
    if (!game?.joker || el.okeyPanel.hidden || blocks() === shownBlocks) return;
    shownBlocks = blocks();
    render();
  }).observe(el.okeyMelds);
  narrow.addEventListener('change', () => { if (game?.rack.length) { arrange(false); render(); } });

  return {
    get active() { return Boolean(game); },
    get myTurn() { return myTurn(); },
    get playing() { return game?.phase === 'play' && game.you !== null; },
    update(next, offset) {
      const wasTurn = myTurn();
      const phase = game?.phase;
      game = next;
      clockOffset = offset;
      if (!game) { dealt = ''; drag?.ghost?.remove(); drag = null; message = ''; }
      else {
        if (phase !== game.phase) el.okeyScores.dataset.open = 'false';
        if (game.joker) syncRack();
        if (!myTurn()) risky = null;
        if (wasTurn !== myTurn()) message = '';
        render();
      }
      onChange();
    },
    open: () => act('open'),
    reset() { game = null; dealt = ''; message = ''; },
  };
}
