'use strict';

// Oda listesi ve oda adları. Adlar, sunucu unutursa geri verilsin diye bu cihazda da saklanır.
function createRooms({ el, remember, drawIcon, move, rename }) {
  const inputs = [...el.roomsForm.querySelectorAll('input')];
  const key = 'sedir-odalar';
  const rows = [];
  let shown = [];
  let opened = [];

  function saved() {
    try {
      const list = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(list) ? list.filter(each => each && typeof each.id === 'string') : [];
    } catch { return []; }
  }

  function save(id, names, namedAt) {
    const list = saved();
    if (list.some(each => each.id === id && each.namedAt >= namedAt)) return;
    try { remember(key, JSON.stringify([{ id, names, namedAt }, ...list.filter(each => each.id !== id)].slice(0, 4))); } catch {}
  }

  function row(index) {
    const node = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('strong');
    const count = document.createElement('span');
    count.className = 'sayi';
    const people = document.createElement('small');
    button.append(drawIcon('sound'), name, count, people);
    button.addEventListener('click', () => move(index));
    node.append(button);
    el.roomsList.append(node);
    return { button, name, count, people };
  }

  function render(state) {
    shown = state.rooms;
    el.roomsPanel.hidden = !shown.length;
    shown.forEach((room, index) => {
      const { button, name, count, people } = rows[index] ??= row(index);
      const here = index === state.channel;
      const names = room.people.map(person => person.name).join(', ');
      name.textContent = room.name;
      count.textContent = room.people.length || '';
      people.textContent = here ? '' : index === state.wanted ? 'Geçiliyor…' : names;
      button.toggleAttribute('aria-current', here);
      if (here) button.setAttribute('aria-current', 'true');
      button.setAttribute('aria-disabled', String(state.wanted !== null));
      button.title = here ? room.name + ' · buradasın' : room.name + ' odasına geç' + (names ? ' · ' + names : '');
      button.setAttribute('aria-label', button.title);
    });
  }

  el.roomsEdit.addEventListener('click', () => {
    opened = shown.map(room => room.name);
    inputs.forEach((input, index) => { input.value = opened[index] ?? ''; });
    el.roomsError.textContent = '';
    el.roomsDialog.showModal();
    inputs[0].select();
  });
  el.roomsClose.addEventListener('click', () => el.roomsDialog.close());
  el.roomsForm.addEventListener('submit', async event => {
    event.preventDefault();
    el.roomsSave.disabled = true;
    try {
      await rename(inputs.map((input, index) => input.value.trim() === opened[index] ? null : input.value));
      el.roomsDialog.close();
    } catch (error) {
      el.roomsError.textContent = error.status ? error.message : 'Adlar kaydedilemedi. Tekrar dene.';
    } finally { el.roomsSave.disabled = false; }
  });

  return {
    render,
    close() { el.roomsDialog.close(); },
    // Yeni oda açarken en son kullandığın adlar gelir.
    remembered(id) {
      const entry = id === null ? saved()[0] : saved().find(each => each.id === id);
      return entry ? { names: entry.names, namedAt: entry.namedAt } : {};
    },
    // Eski sürümdeki sunucu oda listesi göndermez; o zaman liste gizli kalır.
    update(state, result) {
      state.rooms = result.rooms ?? [];
      if (result.namedAt) save(state.room, state.rooms.map(room => room.name), result.namedAt);
      render(state);
    },
  };
}
