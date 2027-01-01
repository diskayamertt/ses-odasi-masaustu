import { randomInt } from 'node:crypto';
import { bestMelds, face, findPairs, grow, handPoints, openingPairs, openingPoints, readMeld, readPair } from './public/okey-rules.mjs';

// 101 Okey masası. Taşlar yalnızca sunucuda durur; herkese sadece kendi eli gönderilir.
const botNames = ['Bot Lale', 'Bot Çınar', 'Bot Nar', 'Bot Defne'];
const penalty = 101;

const refuse = (message, status = 409) => Object.assign(new Error(message), { status });
const without = (hand, ids) => hand.filter(id => !ids.includes(id));

export function createTable({ onChange, random = randomInt, turnTime = 75_000, botTime = 900, breakTime = 20_000 }) {
  const seats = botNames.map(() => ({ member: null, name: '', away: false, left: null, hand: [], opened: null, openedWith: 0, openedNow: false, pile: [], fines: 0 }));
  const table = { phase: 'lobby', folding: true, teams: false, usePot: true, pot: 0, added: {}, hands: 5, hand: 0, starter: 0, turn: 0, stage: 'draw', stock: [], melds: [], meldId: 0,
    indicator: 0, joker: null, taken: null, points: openingPoints, pairs: openingPairs, history: [], result: null, event: null, eventId: 0, deadline: 0 };
  let timer = null;

  const isBot = seat => !seat.member || seat.away;
  const nameOf = index => seats[index].member ? seats[index].name : botNames[index];
  const people = () => seats.filter(seat => seat.member);
  const say = (seat, text, fine = false) => { table.event = { id: ++table.eventId, seat, text, fine }; };

  function changed() {
    schedule();
    onChange();
  }

  function schedule() {
    clearTimeout(timer);
    timer = null;
    table.deadline = 0;
    // Masada kimse kalmadıysa botlar kendi aralarında oynamaz, oyun birini bekler.
    if (!people().length) return;
    let wait;
    if (table.phase === 'between') wait = breakTime;
    else if (table.phase === 'play') wait = isBot(seats[table.turn]) ? botTime : turnTime;
    else return;
    table.deadline = Date.now() + wait;
    timer = setTimeout(() => {
      try {
        if (table.phase === 'between') deal();
        else if (isBot(seats[table.turn])) botStep();
        else {
          seats[table.turn].away = true;
          say(table.turn, 'süresi doldu, yerine bot oynuyor.');
        }
      } catch (error) {
        console.error(error);
        table.phase = 'over';
      }
      changed();
    }, wait);
    timer.unref?.();
  }

  function deal() {
    const tiles = Array.from({ length: 106 }, (_, id) => id);
    for (let i = tiles.length - 1; i > 0; i -= 1) {
      const j = random(i + 1);
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    const at = tiles.findIndex(id => id < 104);
    [table.indicator] = tiles.splice(at, 1);
    const shown = { c: Math.floor((table.indicator % 52) / 13), n: table.indicator % 13 + 1 };
    table.joker = { c: shown.c, n: shown.n % 13 + 1 };
    seats.forEach((seat, index) => Object.assign(seat, {
      hand: tiles.splice(0, index === table.starter ? 22 : 21), opened: null, openedWith: 0, openedNow: false, pile: [], fines: 0,
    }));
    Object.assign(table, { phase: 'play', turn: table.starter, stage: 'discard', stock: tiles, melds: [], taken: null, added: {},
      points: openingPoints, pairs: openingPairs, result: null });
    // Çanağa her el 101 puan girer; okeyle, çiftten ya da elden bitiren birikeni alır.
    if (table.usePot) table.pot += 101;
    say(table.starter, 'oyuna başlıyor.');
  }

  function nextTurn() {
    seats[table.turn].openedNow = false;
    table.turn = (table.turn + 1) % 4;
    table.stage = 'draw';
    table.taken = null;
    table.added = {};
  }

  function finish(winner, last) {
    const { joker } = table;
    let scores;
    let won = 0;
    if (winner === null) {
      // Ortada yalnızca 20 taş kaldığından ellerin çoğu bitmeden taş tükenir; herkes elindekini yazar.
      scores = seats.map(seat => seat.fines + (seat.opened ? handPoints(seat.hand, joker) * (seat.opened === 'pairs' ? 2 : 1) : 202));
    } else {
      const own = seats[winner];
      const once = own.openedNow && seats.every(seat => seat === own || !seat.opened) ? 2 : 1;
      const withJoker = face(last, joker).wild ? 2 : 1;
      const withPairs = own.opened === 'pairs' ? 2 : 1;
      const factor = once * withJoker * withPairs;
      scores = seats.map(seat => seat.fines + (
        seat === own ? -101 * factor :
        seat.opened ? handPoints(seat.hand, joker) * factor * (seat.opened === 'pairs' ? 2 : 1) :
        202 * once * Math.max(withJoker, withPairs)));
      if (factor > 1) {
        won = table.pot;
        scores[winner] -= won;
        table.pot = 0;
      }
    }
    table.hand += 1;
    table.starter = (table.starter + 1) % 4;
    table.result = { winner, scores, won, hands: seats.map(seat => [...seat.hand]) };
    table.history.push({ winner, scores, won });
    table.phase = table.hand >= table.hands ? 'over' : 'between';
    if (winner === null) say(null, 'Kimse bitiremedi. Herkes elindekini yazdı.');
    else say(winner, won ? 'eli bitirdi, çanaktaki ' + won + ' puanı aldı.' : 'eli bitirdi.');
  }

  function draw(seat) {
    if (!table.stock.length) return finish(null);
    const id = table.stock.pop();
    seat.hand.push(id);
    table.stage = 'discard';
    say(table.turn, 'ortadan taş çekti.');
    return id;
  }

  const neighbour = () => seats[(table.turn + 3) % 4];

  function take(seat) {
    const { pile } = neighbour();
    const id = pile.at(-1);
    if (id === undefined) throw refuse('Yanında alınacak taş yok.');
    if (face(id, table.joker).wild) throw refuse('Atılan okey alınamaz.');
    pile.pop();
    seat.hand.push(id);
    table.taken = id;
    table.stage = 'discard';
    say(table.turn, 'yandan taş aldı.');
  }

  function giveBack(seat) {
    seat.hand = without(seat.hand, [table.taken]);
    neighbour().pile.push(table.taken);
    table.taken = null;
    table.stage = 'draw';
  }

  function lay(seat, groups) {
    const ids = groups.flat();
    if (!groups.length || groups.length > 11) throw refuse('Önce ıstakada yan yana per diz.');
    if (new Set(ids).size !== ids.length || ids.some(id => !seat.hand.includes(id))) throw refuse('Bu taşlar elinde değil.');
    if (ids.length >= seat.hand.length) throw refuse('Atmak için elinde bir taş kalmalı.');
    const asPairs = groups[0].length === 2;
    const melds = groups.map(group => asPairs ? readPair(group, table.joker) : readMeld(group, table.joker));
    if (melds.includes(null)) throw refuse('Geçersiz per var.');
    const kind = asPairs ? 'pairs' : 'sets';
    if (seat.opened && seat.opened !== kind) {
      throw refuse(seat.opened === 'pairs' ? 'Çift açtın; yeni per açamazsın, yerdekilere işleyebilirsin.' : 'Seri açtın; çift açamazsın.');
    }
    if (!seat.opened) {
      const total = asPairs ? melds.length : melds.reduce((sum, meld) => sum + meld.points, 0);
      const needed = asPairs ? table.pairs : table.points;
      // Elindeki 21 taşın hepsini perleyen, toplamı ne olursa olsun bitirebilir.
      const whole = !asPairs && ids.length === seat.hand.length - 1;
      if (total < needed && !whole) throw refuse('Açmak için en az ' + needed + (asPairs ? ' çift' : ' sayı') + ' gerekiyor.');
      if (table.taken !== null && !ids.includes(table.taken)) throw refuse('Yandan aldığın taşı açtığın perlerde kullanmalısın.');
      if (table.folding) {
        if (asPairs) table.pairs = Math.max(table.pairs, total + 1);
        else table.points = Math.max(table.points, total + 1);
      }
      seat.opened = kind;
      seat.openedWith = total;
      seat.openedNow = true;
      say(table.turn, asPairs ? total + ' çift açtı.' : total + ' ile açtı.');
    } else say(table.turn, 'yeni per açtı.');
    for (const meld of melds) table.melds.push({ ...meld, id: ++table.meldId, seat: table.turn });
    seat.hand = without(seat.hand, ids);
    if (ids.includes(table.taken)) table.taken = null;
    // Dört oyuncu da çift açarsa işlenecek seri kalmaz, kimse bitiremez.
    if (seats.every(each => each.opened === 'pairs')) finish(null);
  }

  function add(seat, id, meldId, side) {
    if (!seat.opened) throw refuse('Taş işlemek için önce elini açmalısın.');
    if (!seat.hand.includes(id)) throw refuse('Bu taş elinde değil.');
    if (seat.hand.length < 2) throw refuse('Atmak için elinde bir taş kalmalı.');
    const at = table.melds.findIndex(meld => meld.id === meldId);
    const grown = at >= 0 && grow(table.melds[at], id, table.joker, table.added, side);
    if (!grown && at >= 0 && grow(table.melds[at], id, table.joker)) throw refuse('Bir turda aynı perin bir ucuna en çok 2, toplam 3 taş işlenir.');
    if (!grown) throw refuse('Bu taş o pere uymuyor.');
    table.melds[at] = { ...table.melds[at], ...grown.meld };
    table.added = grown.added;
    seat.hand = without(seat.hand, [id]);
    if (table.taken === id) table.taken = null;
    say(table.turn, 'taş işledi.');
  }

  const playable = id => table.melds.some(meld => grow(meld, id, table.joker, table.added));

  function discard(seat, id) {
    if (!seat.hand.includes(id)) throw refuse('Bu taş elinde değil.');
    if (table.taken !== null) throw refuse('Yandan aldığın taşı kullan ya da geri bırak.');
    seat.hand = without(seat.hand, [id]);
    seat.pile.push(id);
    if (!seat.hand.length) return finish(table.turn, id);
    const wild = face(id, table.joker).wild;
    if (wild || playable(id)) {
      seat.fines += penalty;
      say(table.turn, wild ? 'okey attı, 101 ceza.' : 'işlek taş attı, 101 ceza.', true);
    } else say(table.turn, 'taş attı.');
    nextTurn();
  }

  // En çok taşı yere indirir ama atacak bir taş bırakır.
  function largestMelds(hand) {
    const best = bestMelds(hand, table.joker, 'tiles');
    if (best.used < hand.length) return best;
    return hand.map(id => bestMelds(without(hand, [id]), table.joker, 'tiles')).reduce((a, b) => b.used > a.used ? b : a);
  }

  function opening(hand) {
    const { joker } = table;
    const pairs = findPairs(hand, joker).slice(0, Math.floor((hand.length - 1) / 2));
    let best = bestMelds(hand, joker);
    if (best.used === hand.length) best = largestMelds(hand);
    if (best.points >= table.points) return best.melds.map(meld => meld.tiles);
    if (best.used >= hand.length - 4) {
      const all = largestMelds(hand);
      if (all.used === hand.length - 1) return all.melds.map(meld => meld.tiles);
    }
    return pairs.length >= table.pairs ? pairs : null;
  }

  function wantsDiscard(seat, id) {
    if (id === undefined || face(id, table.joker).wild) return false;
    const hand = [...seat.hand, id];
    if (!seat.opened) return Boolean(opening(hand)?.flat().includes(id));
    if (playable(id) && hand.length > 1) return true;
    if (seat.opened === 'pairs') return findPairs(hand, table.joker).some(pair => pair.includes(id));
    return largestMelds(hand).melds.some(meld => meld.tiles.includes(id));
  }

  function chooseDiscard(seat) {
    const { joker } = table;
    const { hand } = seat;
    const pairs = findPairs(hand, joker);
    const best = bestMelds(hand, joker);
    const forPairs = seat.opened === 'pairs' || (!seat.opened && pairs.length >= 4 && best.points < 70);
    const kept = new Set((forPairs ? pairs : best.melds.map(meld => meld.tiles)).flat());
    const worth = id => {
      const tile = face(id, joker);
      if (tile.wild) return 1000;
      let score = (kept.has(id) ? 60 : 0) + (playable(id) ? 300 : 0) + tile.n * (seat.opened ? -0.6 : 0.15);
      if (forPairs) return score;
      const near = new Set();
      for (const other of hand) {
        if (other === id) continue;
        const mate = face(other, joker);
        if (mate.wild || near.has(mate.c * 14 + mate.n)) continue;
        near.add(mate.c * 14 + mate.n);
        if (mate.n === tile.n && mate.c !== tile.c) score += 2;
        if (mate.c === tile.c && Math.abs(mate.n - tile.n) === 1) score += 3;
        if (mate.c === tile.c && Math.abs(mate.n - tile.n) === 2) score += 1.5;
      }
      return score;
    };
    return hand.map(id => [worth(id), id]).reduce((a, b) => b[0] < a[0] ? b : a)[1];
  }

  function botStep() {
    const seat = seats[table.turn];
    if (table.stage === 'draw') {
      if (wantsDiscard(seat, neighbour().pile.at(-1))) take(seat);
      else draw(seat);
      return;
    }
    if (!seat.opened) {
      const groups = opening(seat.hand);
      if (groups) lay(seat, groups);
    }
    if (table.phase !== 'play') return;
    if (seat.opened) {
      const groups = seat.opened === 'pairs' ? findPairs(seat.hand, table.joker).slice(0, Math.floor((seat.hand.length - 1) / 2)) :
        largestMelds(seat.hand).melds.map(meld => meld.tiles);
      if (groups.length) lay(seat, groups);
      if (table.phase !== 'play') return;
      // Okey en sona kalır: tek taş kalırsa okeyle bitirmek iki kat yazdırır.
      let moved = true;
      while (moved && seat.hand.length > 1) {
        moved = false;
        const order = [...seat.hand].sort((a, b) => face(a, table.joker).wild - face(b, table.joker).wild);
        for (const id of order) {
          const meld = table.melds.find(each => grow(each, id, table.joker, table.added));
          if (!meld) continue;
          add(seat, id, meld.id);
          moved = true;
          break;
        }
      }
    }
    // Süresi dolan oyuncu yandan aldığı taşı kullanmadan bırakmış olabilir.
    if (table.taken !== null) {
      giveBack(seat);
      draw(seat);
      if (table.phase !== 'play') return;
    }
    discard(seat, chooseDiscard(seat));
  }

  function act(member, body) {
    const index = seats.findIndex(seat => seat.member === member.id);
    const seat = seats[index];
    const { action } = body;
    if (action === 'sit') {
      const target = Number.isInteger(body.seat) ? seats[body.seat] : null;
      if (!target || target.member) throw refuse('Bu yer dolu.');
      if (seat && table.phase !== 'lobby') throw refuse('Oyun sürerken yer değiştirilemez.');
      if (seat) Object.assign(seat, { member: null, name: '' });
      Object.assign(target, { member: member.id, name: member.name, away: false, left: null });
      return changed();
    }
    if (!seat) throw refuse('Önce masaya otur.');
    const wasAway = seat.away;
    seat.away = false;
    if (action === 'back') { if (wasAway) changed(); return; }
    if (action === 'stand') {
      Object.assign(seat, { member: null, name: '', left: null });
      return changed();
    }
    if (action === 'set' || action === 'start') {
      if (table.phase !== 'lobby' && table.phase !== 'over') throw refuse('Oyun zaten sürüyor.');
      if (action === 'set') {
        if (typeof body.folding === 'boolean') table.folding = body.folding;
        if (typeof body.teams === 'boolean') table.teams = body.teams;
        if (typeof body.pot === 'boolean') table.usePot = body.pot;
        if (Number.isInteger(body.hands) && body.hands >= 1 && body.hands <= 25) table.hands = body.hands;
      } else {
        Object.assign(table, { hand: 0, pot: 0, history: [], starter: random(4) });
        deal();
      }
      return changed();
    }
    if (action === 'lobby') {
      if (table.phase !== 'over') throw refuse('Oyun sürüyor.');
      Object.assign(table, { phase: 'lobby', result: null, event: null });
      return changed();
    }
    if (action === 'next') {
      if (table.phase === 'between') deal();
      return changed();
    }
    try {
      if (table.phase !== 'play') throw refuse('El bitti.');
      if (table.turn !== index) throw refuse('Sıra sende değil.');
      if (action === 'draw' || action === 'take') {
        if (table.stage !== 'draw') throw refuse('Taşını zaten çektin.');
        if (action === 'draw') draw(seat);
        else take(seat);
      } else {
        if (table.stage !== 'discard') throw refuse('Önce taş çek.');
        if (action === 'return') {
          if (table.taken === null) throw refuse('Geri bırakılacak taş yok.');
          giveBack(seat);
        } else if (action === 'lay') {
          const valid = Array.isArray(body.groups) && body.groups.every(group => Array.isArray(group) && group.length <= 13 && group.every(Number.isInteger));
          if (!valid) throw refuse('Geçersiz per.', 400);
          lay(seat, body.groups);
        } else if (action === 'add') add(seat, body.tile, body.meld, body.side);
        else if (action === 'discard') discard(seat, body.tile);
        else throw refuse('Geçersiz hamle.', 400);
      }
    } catch (error) {
      if (wasAway) changed();
      throw error;
    }
    // Aynı hamle içinde süre uzamaz; sıra ya da elin durumu değişince yeniden başlar.
    const { deadline } = table;
    changed();
    if (table.phase === 'play' && table.turn === index && !wasAway && deadline) keepDeadline(deadline);
  }

  // Oyuncu per açıp taş işlerken süre baştan başlamasın ama en az 20 saniyesi olsun.
  function keepDeadline(deadline) {
    const wait = Math.max(deadline - Date.now(), 20_000);
    clearTimeout(timer);
    table.deadline = Date.now() + wait;
    const index = table.turn;
    timer = setTimeout(() => {
      seats[index].away = true;
      say(index, 'süresi doldu, yerine bot oynuyor.');
      changed();
    }, wait);
    timer.unref?.();
  }

  return {
    act,
    close() { clearTimeout(timer); },
    hasPlayer: id => seats.some(seat => seat.member === id),
    isIdle: () => table.phase === 'lobby' || table.phase === 'over' || !people().length,
    leave(member) {
      const seat = seats.find(each => each.member === member.id);
      if (!seat) return;
      // Oyun sürüyorsa yerine bot geçer; aynı kişi bağlantısı gelince yerini geri alır.
      Object.assign(seat, { member: null, name: '', away: false, left: table.phase === 'lobby' ? null : member.token });
      changed();
    },
    restore(member, token) {
      const seat = token && seats.find(each => each.left === token && !each.member);
      if (!seat) return;
      Object.assign(seat, { member: member.id, name: member.name, left: null });
      changed();
    },
    view(memberId) {
      const you = seats.findIndex(seat => seat.member === memberId);
      const total = index => table.history.reduce((sum, row) => sum + row.scores[index], 0);
      return {
        phase: table.phase, folding: table.folding, teams: table.teams, usePot: table.usePot, pot: table.pot, added: table.added, hands: table.hands, hand: table.hand, turn: table.turn, stage: table.stage,
        starter: table.starter, stock: table.stock.length, indicator: table.indicator, joker: table.joker, melds: table.melds,
        points: table.points, pairs: table.pairs, history: table.history, result: table.result, event: table.event, deadline: table.deadline,
        you: you < 0 ? null : you, rack: you < 0 ? [] : seats[you].hand, taken: you === table.turn ? table.taken : null,
        seats: seats.map((seat, index) => ({
          member: seat.member, name: nameOf(index), bot: !seat.member, away: seat.away, count: seat.hand.length, opened: seat.opened, openedWith: seat.openedWith,
          fines: seat.fines, top: seat.pile.at(-1) ?? null, total: total(index),
        })),
      };
    },
    // Yalnızca sınamalar için.
    inspect: { table, seats, botStep, deal, act },
  };
}
