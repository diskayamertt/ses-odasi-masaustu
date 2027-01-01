// 101 Okey taş kuralları. Sunucu hamleleri bununla denetler, tarayıcı ıstakayı bununla dizer.
// Taşlar 0–105: her renkten ikişer takım 1–13, son ikisi sahte okey. Okey: { c: renk, n: sayı }.
export const openingPoints = 101;
export const openingPairs = 5;

export function face(id, joker) {
  if (id >= 104) return { ...joker, wild: false, fake: true };
  const c = Math.floor((id % 52) / 13);
  const n = id % 13 + 1;
  return { c, n, wild: c === joker.c && n === joker.n, fake: false };
}

function asSet(ids, joker) {
  if (ids.length < 3 || ids.length > 4) return null;
  const real = ids.map(id => face(id, joker)).filter(tile => !tile.wild);
  if (!real.length || real.some(tile => tile.n !== real[0].n) || new Set(real.map(tile => tile.c)).size !== real.length) return null;
  return { type: 'set', n: real[0].n, tiles: [...ids], points: real[0].n * ids.length };
}

// 1 yalnızca 2'nin altında kullanılır; 12-13-1 geçmez.
function asRun(ids, joker) {
  if (ids.length < 3 || ids.length > 13) return null;
  const tiles = ids.map(id => face(id, joker));
  const first = tiles.findIndex(tile => !tile.wild);
  if (first < 0) return null;
  const { c } = tiles[first];
  const from = tiles[first].n - first;
  if (from < 1 || from + ids.length - 1 > 13) return null;
  if (tiles.some((tile, index) => !tile.wild && (tile.c !== c || tile.n !== from + index))) return null;
  return { type: 'run', c, from, tiles: [...ids], points: ids.length * (2 * from + ids.length - 1) / 2 };
}

function sortRun(ids, joker) {
  const wild = ids.filter(id => face(id, joker).wild);
  const real = ids.filter(id => !face(id, joker).wild).sort((a, b) => face(a, joker).n - face(b, joker).n);
  const result = [];
  for (const id of real) {
    if (result.length) {
      let gap = face(id, joker).n - face(real[real.indexOf(id) - 1], joker).n - 1;
      while (gap-- > 0 && wild.length) result.push(wild.pop());
    }
    result.push(id);
  }
  while (wild.length) {
    const last = face(real.at(-1), joker).n;
    if (last + (result.length - 1 - result.indexOf(real.at(-1))) < 13) result.push(wild.pop());
    else result.unshift(wild.pop());
  }
  return result;
}

// Oyuncunun yan yana koyduğu taşlar; okeyin yeri belirsizse yüksek sayılan okunuş seçilir.
export function readMeld(ids, joker) {
  if (ids.length < 3 || ids.every(id => face(id, joker).wild)) return null;
  const run = asRun(ids, joker) ?? asRun([...ids].reverse(), joker) ?? asRun(sortRun(ids, joker), joker);
  const set = asSet(ids, joker);
  return !run || set?.points > run.points ? set : run;
}

export function readPair(ids, joker) {
  if (ids.length !== 2) return null;
  const [a, b] = ids.map(id => face(id, joker));
  return a.wild || b.wild || (a.c === b.c && a.n === b.n) ? { type: 'pair', tiles: [...ids] } : null;
}

// Masadaki pere eklenebiliyorsa perin yeni hâli. Çiftler uzamaz.
export function extend(meld, id, joker, side = 'end') {
  if (meld.type === 'set') return asSet([...meld.tiles, id], joker);
  if (meld.type !== 'run') return null;
  const ends = [asRun([...meld.tiles, id], joker), asRun([id, ...meld.tiles], joker)];
  return side === 'start' ? ends[1] ?? ends[0] : ends[0] ?? ends[1];
}

// Bir turda aynı perin bir ucuna en çok 2, iki ucuna toplam 3 taş işlenir.
// added: o tur işlenenler, { perNo: { start, end } }.
export function grow(meld, id, joker, added = {}, side = 'end') {
  const done = added[meld.id] ?? { start: 0, end: 0 };
  if (done.start + done.end >= 3) return null;
  for (const at of side === 'start' ? ['start', 'end'] : ['end', 'start']) {
    if (done[at] >= 2) continue;
    const grown = extend(meld, id, joker, at);
    const placed = grown?.type === 'run' && grown.from < meld.from ? 'start' : 'end';
    if (grown && (grown.type === 'set' || placed === at)) return { meld: grown, added: { ...added, [meld.id]: { ...done, [at]: done[at] + 1 } } };
  }
  return null;
}

// Masadaki okeyin yerine geçtiği taşlar. Grupta eksik renklerden biri gösterilir.
export function standIns(meld, joker) {
  const tiles = meld.tiles.map(id => face(id, joker));
  const free = [0, 1, 2, 3].filter(c => !tiles.some(tile => !tile.wild && tile.c === c));
  return tiles.map((tile, index) => {
    if (!tile.wild) return null;
    if (meld.type === 'run') return { c: meld.c, n: meld.from + index };
    if (meld.type === 'set') return { c: free.shift(), n: meld.n };
    const mate = tiles[1 - index];
    return { c: mate.c, n: mate.n };
  });
}

export function handPoints(ids, joker) {
  return ids.reduce((sum, id) => sum + (face(id, joker).wild ? 101 : face(id, joker).n), 0);
}

export function findPairs(ids, joker) {
  const groups = new Map();
  const wild = [];
  for (const id of ids) {
    const tile = face(id, joker);
    if (tile.wild) { wild.push(id); continue; }
    const key = tile.c * 13 + tile.n;
    groups.set(key, [...groups.get(key) ?? [], id]);
  }
  const pairs = [...groups.values()].filter(group => group.length === 2);
  const single = [...groups.values()].filter(group => group.length === 1).map(group => group[0])
    .sort((a, b) => face(b, joker).n - face(a, joker).n);
  while (wild.length && single.length) pairs.push([single.shift(), wild.pop()]);
  if (wild.length === 2) pairs.push(wild);
  return pairs;
}

// Eldeki taşlardan en yüksek sayıyı (ya da en çok taşı) tutan perler.
// En küçük taştan başlanır: taş ya boşta kalır ya da en küçük üyesi olduğu perlere girer.
export function bestMelds(ids, joker, goal = 'points') {
  const counts = new Uint8Array(52);
  const stacks = Array.from({ length: 52 }, () => []);
  const wilds = [];
  for (const id of ids) {
    const tile = face(id, joker);
    if (tile.wild) { wilds.push(id); continue; }
    const at = (tile.n - 1) * 4 + tile.c;
    counts[at] += 1;
    stacks[at].push(id);
  }
  const value = (points, tiles) => goal === 'tiles' ? tiles * 1000 + points : points * 100 + tiles;
  const memo = new Map();
  const nothing = { score: 0, meld: null, next: null };

  function solve(start, wild) {
    let at = start;
    while (at < 52 && !counts[at]) at += 1;
    if (at === 52) return nothing;
    let key = String.fromCharCode(at, wild);
    for (let i = at; i < 52; i += 4) key += String.fromCharCode(counts[i] + 3 * (counts[i + 1] ?? 0) + 9 * (counts[i + 2] ?? 0) + 27 * (counts[i + 3] ?? 0));
    const known = memo.get(key);
    if (known) return known;
    const c = at % 4;
    const n = (at - c) / 4 + 1;

    counts[at] -= 1;
    let best = solve(at, wild);
    const attempt = (slots, used, points) => {
      for (const slot of slots) counts[slot] -= 1;
      const next = solve(at, wild - used);
      for (const slot of slots) counts[slot] += 1;
      const score = next.score + value(points, slots.length + 1 + used);
      if (score > best.score) best = { score, meld: { slots: [at, ...slots], used, n, c }, next };
    };

    const mates = [];
    for (let other = c + 1; other < 4; other += 1) if (counts[at - c + other]) mates.push(at - c + other);
    for (let mask = 0; mask < 1 << mates.length; mask += 1) {
      const chosen = mates.filter((_, index) => mask >> index & 1);
      for (let used = 0; used <= wild; used += 1) {
        const size = 1 + chosen.length + used;
        if (size === 3 || size === 4) attempt(chosen, used, n * size);
      }
    }
    for (let before = 0; before <= wild && n - before >= 1; before += 1) {
      const slots = [];
      let used = before;
      for (let number = n + 1; number <= 13 && number - n + before < 5; number += 1) {
        const slot = (number - 1) * 4 + c;
        if (counts[slot]) slots.push(slot);
        else if (++used > wild) break;
        const from = n - before;
        const size = number - from + 1;
        if (size >= 3) attempt([...slots], used, size * (from + number) / 2);
      }
      // Öne konan okeyler tek başına da seriyi tamamlar: 11*-12*-13
      if (before === 2) attempt([], 2, 3 * (n - 1));
    }
    counts[at] += 1;
    memo.set(key, best);
    return best;
  }

  const melds = [];
  for (let node = solve(0, wilds.length); node.meld; node = node.next) {
    const { slots, used } = node.meld;
    const tiles = slots.map(slot => stacks[slot].pop());
    for (let i = 0; i < used; i += 1) tiles.push(wilds.pop());
    melds.push(readMeld(tiles, joker));
  }
  return { melds, points: melds.reduce((sum, meld) => sum + meld.points, 0), used: melds.reduce((sum, meld) => sum + meld.tiles.length, 0) };
}

globalThis.okeyRules = { openingPoints, openingPairs, face, readMeld, readPair, extend, grow, standIns, handPoints, findPairs, bestMelds };
