import assert from 'node:assert/strict';
import { createTable } from '../okey.mjs';
import { bestMelds, extend, face, findPairs, grow, readMeld, standIns, readPair } from '../public/okey-rules.mjs';

// Renkler: 0 k, 1 m, 2 s, 3 t. Okey: renk 3, sayı 6.
const joker = { c: 3, n: 6 };
const t = (c, n, copy = 0) => copy * 52 + c * 13 + n - 1;
const J = t(3, 6);
const J2 = t(3, 6, 1);
const fake = 104;
const points = ids => readMeld(ids, joker)?.points ?? null;

assert.equal(points([t(0, 7), t(0, 8), t(0, 9)]), 24);
assert.equal(points([t(0, 9), t(0, 8), t(0, 7)]), 24, 'Ters dizilen seri');
assert.equal(points([t(0, 12), t(0, 13), t(0, 1)]), null, '12-13-1 geçmez');
assert.equal(points([t(0, 1), t(0, 2), t(0, 3)]), 6);
assert.equal(points([t(0, 7), t(1, 7), t(2, 7)]), 21);
assert.equal(points([t(0, 7), t(1, 7), t(1, 7, 1)]), null, 'Aynı renk iki kez olmaz');
assert.equal(points([t(0, 12), t(0, 13), J]), 36, 'Okey 13’ün ardına değil öne gelir');
assert.equal(points([t(0, 5), J, t(0, 7)]), 18);
assert.equal(points([t(3, 5), fake, t(3, 7)]), 18, 'Sahte okey okeyin sayısıdır');
assert.equal(points([t(0, 5), fake, t(0, 7)]), null, 'Sahte okey joker değildir');
assert.equal(points([J, t(0, 13), J2]), 39);
assert.ok(readPair([t(0, 7), t(0, 7, 1)], joker) && readPair([t(0, 7), J], joker) && readPair([fake, 105], joker));
assert.equal(readPair([t(0, 7), t(1, 7)], joker), null);
const run = readMeld([t(0, 11), t(0, 12), t(0, 13)], joker);
assert.equal(extend(run, t(0, 1), joker), null);
assert.equal(extend(run, t(0, 10), joker).from, 10);
assert.equal(extend(run, J, joker).from, 10);
assert.equal(extend(readMeld([t(0, 7), t(1, 7), J], joker), t(2, 7), joker).tiles.length, 4);
assert.equal(extend(readPair([t(0, 7), t(0, 7, 1)], joker), J, joker), null);
assert.equal(findPairs([t(0, 7), t(0, 7, 1), J, t(1, 9), t(1, 3)], joker).length, 2);

// Okey, perde eksik olan rengi gösterir: iki mavi yan yana görünmez.
assert.deepEqual(standIns(readMeld([t(0, 13), t(1, 13), J], joker), joker)[2], { c: 2, n: 13 });
assert.deepEqual(standIns(readMeld([t(0, 13), t(1, 13), J, t(2, 13)], joker), joker)[2], { c: 3, n: 13 });
assert.deepEqual(standIns(readMeld([t(0, 5), J, t(0, 7)], joker), joker)[1], { c: 0, n: 6 });
assert.deepEqual(standIns(readPair([J, t(1, 9)], joker), joker)[0], { c: 1, n: 9 });
// Bir uca en çok 2, toplam 3 taş.
{
  let meld = { ...readMeld([t(0, 5), t(0, 6), t(0, 7)], joker), id: 1 };
  let added = {};
  const put = tile => { const next = grow(meld, tile, joker, added); if (next) { meld = { ...meld, ...next.meld }; added = next.added; } return Boolean(next); };
  assert.deepEqual([put(t(0, 8)), put(t(0, 9)), put(t(0, 10)), put(t(0, 4)), put(t(0, 3))], [true, true, false, true, false]);
  added = {};
  assert.equal(put(t(0, 10)), true, 'Sonraki turda sürer');
}

// Çözücü, küçük ellerde kaba kuvvetle aynı sonucu vermeli.
let seed = 7;
const random = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * max); };
const sample = (count, from) => { const pool = [...from]; return Array.from({ length: count }, () => pool.splice(random(pool.length), 1)[0]); };
function brute(ids) {
  const melds = [];
  for (let mask = 1; mask < 1 << ids.length; mask += 1) {
    // Okeyler sona alınır: 9-okey-okey, 9-10-11 diye en yüksek okunur.
    const chosen = ids.filter((_, index) => mask >> index & 1).sort((a, b) => face(a, joker).wild - face(b, joker).wild || face(a, joker).n - face(b, joker).n);
    const meld = chosen.length <= 7 && readMeld(chosen, joker);
    if (meld) melds.push([mask, meld.points]);
  }
  const go = (used, from) => { let best = 0; for (let i = from; i < melds.length; i += 1) if (!(used & melds[i][0])) best = Math.max(best, melds[i][1] + go(used | melds[i][0], i + 1)); return best; };
  return go(0, 0);
}
const narrow = Array.from({ length: 104 }, (_, id) => id).filter(id => face(id, joker).n >= 4 && face(id, joker).n <= 9);
for (let i = 0; i < 250; i += 1) {
  const ids = sample(10, i % 2 ? [...narrow, J, J2, fake] : narrow).filter((id, index, all) => all.indexOf(id) === index);
  const best = bestMelds(ids, joker);
  assert.equal(best.points, brute(ids), 'En iyi el: ' + ids);
  assert.ok(!best.melds.includes(null) && new Set(best.melds.flatMap(meld => meld.tiles)).size === best.used);
}

// Botlar tam oyun oynar; her hamlede 106 taşın hepsi yerinde olmalı.
const stats = { opened: 0, hands: 0, drawn: 0, turns: 0, slowest: 0, fines: 0, pairs: 0 };
for (const folding of [true, false]) {
  for (let game = 0; game < 30; game += 1) {
    const room = createTable({ onChange() {}, random, botTime: 1e6, turnTime: 1e6, breakTime: 1e6 });
    const { table, seats, botStep, deal, act } = room.inspect;
    const me = { id: 'a', token: 'x', name: 'Ada' };
    act(me, { action: 'sit', seat: 0 });
    act(me, { action: 'set', folding, hands: 5 });
    act(me, { action: 'start' });
    let steps = 0;
    while (table.phase !== 'over') {
      assert.ok(++steps < 5000, 'Oyun biter');
      if (table.phase === 'between') { deal(); continue; }
      const before = performance.now();
      const fines = seats.reduce((sum, seat) => sum + seat.fines, 0);
      const history = table.history.length;
      botStep();
      stats.slowest = Math.max(stats.slowest, performance.now() - before);
      const all = [table.indicator, ...table.stock, ...seats.flatMap(seat => [...seat.hand, ...seat.pile]), ...table.melds.flatMap(meld => meld.tiles)];
      assert.equal(new Set(all).size, 106);
      assert.equal(all.length, 106);
      if (table.phase === 'play' && table.stage === 'draw') assert.ok(seats.every(seat => seat.hand.length && seat.hand.length <= 21));
      if (table.history.length > history) {
        stats.hands += 1;
        stats.opened += seats.filter(seat => seat.opened).length;
        if (table.result.winner === null) stats.drawn += 1;
        else if (seats[table.result.winner].opened === 'pairs') stats.pairs += 1;
        assert.ok(table.result.scores.every(Number.isInteger));
      } else if (seats.reduce((sum, seat) => sum + seat.fines, 0) > fines) stats.fines += 1;
      stats.turns += 1;
    }
    assert.equal(table.hand, 5);
    assert.equal(table.history.length, 5);
    room.close();
  }
}

// Her dağıtımda gösterge masada durur, eşinden oyunda 1 tane kalır; okeyden yalnızca 2, sahte okeyden 2 tane vardır.
{
  const room = createTable({ onChange() {}, random, botTime: 1e6, turnTime: 1e6, breakTime: 1e6 });
  const { table, seats, deal } = room.inspect;
  const seen = new Set();
  for (let i = 0; i < 2000; i += 1) {
    deal();
    const inPlay = [...table.stock, ...seats.flatMap(seat => seat.hand)];
    const shown = face(table.indicator, { c: -1, n: 0 });
    assert.ok(table.indicator < 104, "Sahte okey gösterge olmaz");
    assert.deepEqual(table.joker, { c: shown.c, n: shown.n === 13 ? 1 : shown.n + 1 });
    assert.equal(inPlay.length, 105);
    assert.ok(!inPlay.includes(table.indicator));
    assert.equal(inPlay.filter(id => id % 52 === table.indicator % 52 && id < 104).length, 1);
    assert.equal(inPlay.filter(id => face(id, table.joker).wild).length, 2);
    assert.equal(inPlay.filter(id => face(id, table.joker).fake).length, 2);
    assert.equal(table.stock.length, 20);
    seen.add(table.joker.c * 13 + table.joker.n);
  }
  assert.equal(seen.size, 52, "Her taş okey olabilir");
  room.close();
}

// Kurallar: açılış sınırı, katlama, yandan alma, işlek ve okey cezası, bitiş puanları.
function setup(folding, hands, pot = false) {
  const room = createTable({ onChange() {}, random: max => max - 1, botTime: 1e6, turnTime: 1e6, breakTime: 1e6 });
  const { table, seats, act } = room.inspect;
  const players = seats.map((_, index) => ({ id: 'p' + index, token: 't' + index, name: 'P' + index }));
  players.forEach((player, seat) => act(player, { action: 'sit', seat }));
  act(players[0], { action: 'set', folding, hands: 1, pot, teams: false });
  act(players[0], { action: 'start' });
  seats.forEach((seat, index) => { seat.hand = [...hands[index]]; });
  Object.assign(table, { joker, turn: 0, stage: 'discard', melds: [] });
  return { room, table, seats, play: (player, action, more) => act(players[player], { action, ...more }) };
}
const high = [[t(0, 11), t(0, 12), t(0, 13)], [t(1, 11), t(1, 12), t(1, 13)], [t(2, 9), t(2, 10), t(2, 11)]];
const other = [[t(0, 11, 1), t(0, 12, 1), t(0, 13, 1)], [t(1, 11, 1), t(1, 12, 1), t(1, 13, 1)], [t(2, 9, 1), t(2, 10, 1), t(2, 11, 1)]];
for (const folding of [true, false]) {
  const game = setup(folding, [[...high.flat(), t(3, 1), t(3, 9)], [...other.flat(), t(0, 10), t(3, 2)], [t(0, 3), t(0, 4)], [J, t(1, 2)]]);
  const { table, seats, play } = game;
  assert.throws(() => play(1, 'draw'), /Sıra sende değil/);
  assert.throws(() => play(0, 'lay', { groups: high.slice(0, 2) }), /en az 101/);
  play(0, 'lay', { groups: high });
  assert.equal(table.points, folding ? 103 : 101);
  assert.throws(() => play(0, 'lay', { groups: [[t(3, 1), t(3, 9)]] }), /kalmalı/);
  play(0, 'discard', { tile: t(3, 1) });
  play(1, 'take');
  assert.throws(() => play(1, 'discard', { tile: t(3, 2) }), /geri bırak/);
  if (folding) assert.throws(() => play(1, 'lay', { groups: other }), /en az 103/);
  else assert.throws(() => play(1, 'lay', { groups: other }), /Yandan aldığın/);
  play(1, 'return');
  table.stock.push(t(2, 1));
  play(1, 'draw');
  assert.throws(() => play(1, 'add', { tile: t(0, 10), meld: 1 }), /önce elini aç/);
  play(1, 'discard', { tile: t(0, 10) });
  assert.equal(seats[1].fines, 101, 'İşlek taş cezası açmamış oyuncuya da yazılır');
  table.stock.push(t(2, 2));
  play(2, 'draw');
  play(2, 'discard', { tile: t(2, 2) });
  assert.equal(seats[2].fines, 0);
  table.stock.push(t(2, 4));
  play(3, 'draw');
  play(3, 'discard', { tile: J });
  assert.equal(seats[3].fines, 101, 'Okey atma cezası');
  assert.throws(() => play(0, 'take'), /okey alınamaz/);
  table.stock.push(t(0, 10, 1));
  play(0, 'draw');
  play(0, 'add', { tile: t(0, 10, 1), meld: 1 });
  play(0, 'discard', { tile: t(3, 9) });
  assert.equal(table.phase, 'over');
  assert.deepEqual(table.result.scores, [-101, 303, 202, 303]);
  // Kimse başkasının elini ya da ortadaki taşları göremez.
  assert.equal(JSON.stringify(Object.keys(game.room.view('izleyici'))).includes('hand'), true);
  assert.deepEqual(game.room.view('izleyici').rack, []);
  game.room.close();
}
// Çanak: okeyle bitiren birikeni alır, düz bitiren alamaz.
for (const last of [J, t(3, 9)]) {
  const game = setup(true, [[last], [t(1, 2)], [t(1, 4)], [t(1, 5)]], true);
  Object.assign(game.seats[0], { opened: 'sets' });
  assert.equal(game.table.pot, 101);
  game.table.pot = 303;
  game.play(0, 'discard', { tile: last });
  const won = last === J;
  assert.deepEqual([game.table.result.scores[0], game.table.pot, game.table.history[0].won], won ? [-505, 0, 303] : [-101, 303, 0]);
  game.room.close();
}
// Taş biterse açan elindekini, çift açan iki katını, açmayan 202 yazar.
{
  const game = setup(true, [[t(1, 2), t(1, 9)], [t(1, 4)], [t(1, 5), J], [t(1, 7)]]);
  Object.assign(game.seats[0], { opened: 'sets' });
  Object.assign(game.seats[2], { opened: 'pairs' });
  game.table.stock = [];
  game.play(0, 'discard', { tile: t(1, 9) });
  game.play(1, 'draw');
  assert.deepEqual([game.table.phase, game.table.result.winner, ...game.table.result.scores], ['over', null, 2, 202, 212, 202]);
  game.room.close();
}
// Çiftten bitme: diğer çift açan dört kat, seri açan iki kat, açmayan 404.
{
  const pairs = Array.from({ length: 5 }, (_, i) => [t(0, i + 1), t(0, i + 1, 1)]);
  const game = setup(true, [[...pairs.flat(), t(3, 9)], [t(1, 2)], [t(1, 4), J], [t(1, 5)]]);
  Object.assign(game.seats[1], { opened: 'pairs' });
  Object.assign(game.seats[2], { opened: 'sets' });
  game.play(0, 'lay', { groups: pairs });
  assert.equal(game.table.pairs, 6);
  game.play(0, 'discard', { tile: t(3, 9) });
  assert.deepEqual(game.table.result.scores, [-202, 8, 210, 404]);
  game.room.close();
}
// Ayrılanın yerine bot geçer, dönünce yerini geri alır; izleyen kimsenin taşını görmez.
{
  const game = setup(true, [[t(0, 1)], [t(0, 2)], [t(0, 3)], [t(0, 4)]]);
  game.room.leave({ id: 'p2', token: 't2' });
  assert.equal(game.room.view('p0').seats[2].bot, true);
  assert.ok(!JSON.stringify(game.room.view('p0')).includes('"rack":[2]'));
  game.room.restore({ id: 'yeni', name: 'P2' }, 't2');
  assert.deepEqual(game.room.view('yeni').rack, [t(0, 3)]);
  game.room.close();
}
console.log('PASS: 101 rules, solver, scoring, bots and seats.', JSON.stringify({ ...stats, slowest: Math.round(stats.slowest) + 'ms' }));
