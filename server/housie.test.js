import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as connect } from 'socket.io-client';
import { makeTicket, newDraw, prizeAmounts, ticketWins } from './game.js';
import { createHousie } from './app.js';
import { Room } from './room.js';

test('10,000 tickets all follow the rules', () => {
  let sortedRows = 0;
  for (let i = 0; i < 10_000; i++) {
    const t = makeTicket();
    for (const row of t) assert.equal(row.filter(Boolean).length, 5);
    for (let c = 0; c < 9; c++) assert.ok(t.some((r) => r[c]), 'no empty column');
    const nums = t.flat().filter(Boolean);
    assert.equal(new Set(nums).size, 15);
    assert.ok(nums.every((n) => n >= 1 && n <= 90));
    const row = t[0].filter(Boolean);
    if (row.every((n, j) => j === 0 || n > row[j - 1])) sortedRows++;
  }
  // 5 shuffled numbers are in order 1 time in 120 by pure chance.
  assert.ok(sortedRows < 200, `${sortedRows} sorted rows`);
});

test('the draw has every number from 1 to 90 once', () => {
  assert.deepEqual(newDraw().sort((a, b) => a - b), Array.from({ length: 90 }, (_, i) => i + 1));
});

test('prize patterns', () => {
  const t = makeTicket();
  const rows = t.map((r) => r.filter(Boolean));
  assert.ok(ticketWins(t, 'top', new Set(rows[0])));
  assert.ok(!ticketWins(t, 'top', new Set(rows[0].slice(1))));
  assert.ok(ticketWins(t, 'corners', new Set([rows[0][0], rows[0][4], rows[2][0], rows[2][4]])));
  assert.ok(ticketWins(t, 'early5', new Set([...rows[0].slice(0, 2), ...rows[1].slice(0, 3)])));
  assert.ok(!ticketWins(t, 'full', new Set([...rows[0], ...rows[1]])));
  assert.ok(ticketWins(t, 'full', new Set(rows.flat())));
});

test('coin split matches 10/10/10/10/10/30/20 and always adds up', () => {
  assert.deepEqual(prizeAmounts(250), { early5: 25, corners: 25, top: 25, middle: 25, bottom: 25, full: 75, full2: 50 });
  for (let pool = 0; pool < 3000; pool++) {
    assert.equal(Object.values(prizeAmounts(pool)).reduce((a, b) => a + b, 0), pool);
  }
});

function coinGame(winners) {
  const room = new Room('TEST', { onChange() {}, onNotice() {} });
  const ps = ['A', 'B', 'C', 'D', 'E'].map((n) => room.addPlayer(n, n));
  room.setOptions({ price: 50 });
  room.start();
  room.setOptions({ price: 999 }); // ignored during a game
  for (const [prize, who] of Object.entries(winners)) {
    room.prizes[prize].winners = who.map((i) => ({ id: ps[i].id, name: ps[i].name }));
  }
  room.end();
  const changes = ps.map((p) => p.change);
  assert.equal(changes.reduce((a, b) => a + b, 0), 0);
  return changes;
}

test('coins: claimed, unclaimed and abandoned prizes', () => {
  const all = { early5: [0], corners: [1], top: [1], middle: [2], bottom: [3], full: [4], full2: [0] };
  assert.deepEqual(coinGame(all), [25, 0, -25, -25, 25]);
  assert.deepEqual(coinGame({ early5: [0], full: [4] }), [-25, -50, -50, -50, 175]);
  assert.deepEqual(coinGame({}), [0, 0, 0, 0, 0]);
  assert.deepEqual(coinGame({ early5: [0] }), [20, -5, -5, -5, -5]);
});

async function setup(t, timeScale) {
  const { server, io, rooms } = createHousie({ timeScale });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const sockets = [];
  t.after(() => {
    for (const r of rooms.values()) r.stopTimer();
    sockets.forEach((s) => s.disconnect());
    io.close();
  });
  const client = async () => {
    const s = connect(url, { forceNew: true, reconnection: false });
    sockets.push(s);
    s.on('state', (state) => (s.state = state));
    await once(s, 'connect');
    s.ask = (event, data = {}) => new Promise((r) => s.emit(event, data, r));
    return s;
  };
  return { client, rooms };
}

const until = async (check, ms = 10_000) => {
  const stop = Date.now() + ms;
  while (!check()) {
    if (Date.now() > stop) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

test('four players play a full game to 2nd Full House', { timeout: 60_000 }, async (t) => {
  const { client } = await setup(t, 0.004);
  const host = await client();
  const { code } = await host.ask('create', { name: 'Host' });
  const all = [host];
  for (const name of ['Asha', 'Ravi', 'Meena']) {
    const s = await client();
    assert.ok((await s.ask('join', { code: code.toLowerCase(), name })).ok);
    all.push(s);
  }
  assert.match((await all[1].ask('start')).error, /Only the host/);
  await host.ask('start');
  await until(() => all.every((s) => s.state.status === 'playing'));

  for (const s of all) {
    s.on('state', async (st) => {
      if (st.status !== 'playing') return;
      const last = st.called.at(-1);
      if (last && st.you.tickets.flat(2).includes(last)) await s.ask('mark', { number: last, on: true });
      for (const p of st.prizes) {
        const marks = new Set(st.called);
        if (p.open && st.you.tickets.some((tk) => ticketWins(tk, p.id, marks))) s.ask('claim', { prize: p.id });
      }
    });
  }
  await until(() => host.state.status === 'ended', 50_000);
  for (const p of host.state.prizes) assert.ok(p.winners.length >= 1, `${p.id} has a winner`);
  const [first, second] = host.state.prizes.slice(-2).map((p) => p.winners[0].id);
  assert.notEqual(first, second);
});

test('bogus claims, early marks, late claims and first tap wins', async (t) => {
  const { client, rooms } = await setup(t, 1);
  const a = await client();
  const b = await client();
  const { code } = await a.ask('create', { name: 'A' });
  await b.ask('join', { code, name: 'B' });
  assert.match((await (await client()).ask('join', { code, name: 'b' })).error, /already uses/);
  await a.ask('start');
  const room = rooms.get(code);
  const [pa, pb] = [...room.players.values()];
  const top = pa.tickets[0][0].filter(Boolean);
  pb.tickets = pa.tickets;

  assert.match((await a.ask('mark', { number: top[0], on: true })).error, /not been called/);
  assert.deepEqual(await a.ask('claim', { prize: 'top' }), { ok: true, won: false });
  assert.match((await a.ask('claim', { prize: '__proto__' })).error, /Unknown/);

  room.draw = [...top, ...room.draw.filter((n) => !top.includes(n))];
  room.calledCount = 5;
  assert.equal((await a.ask('claim', { prize: 'top' })).won, false); // called but not tapped
  for (const s of [a, b]) for (const number of top) await s.ask('mark', { number, on: true });
  assert.equal((await a.ask('claim', { prize: 'top' })).won, true);
  assert.match((await b.ask('claim', { prize: 'top' })).error, /A claimed Top Line first/); // same number
  // Both tap at the same moment: exactly one winner.
  const both = await Promise.all([b, a].map((s) => s.ask('claim', { prize: 'early5' })));
  assert.equal(both.filter((r) => r.won).length, 1);
  assert.equal(room.prizes.early5.winners.length, 1);
});

test('two Full Houses go to two different players', () => {
  const room = new Room('TEST', { onChange() {}, onNotice() {} });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n, n));
  room.setOptions({ ticketsEach: 2 });
  room.start();
  room.stopTimer();
  room.calledCount = 89;
  const fill = (p) => (p.marks = new Set(p.tickets.flat(2).filter(Boolean)));
  [a, b, c].forEach(fill);

  assert.throws(() => room.claim(b, 'full2'), /still open/);
  assert.ok(room.claim(a, 'full'));
  assert.ok(!room.fullHousesDone());
  assert.throws(() => room.claim(a, 'full'), /already won/);
  assert.throws(() => room.claim(a, 'full2'), /already won/); // not even with a second ticket
  assert.equal(room.isOpenFor(a, 'full2'), false);
  assert.equal(room.isOpenFor(b, 'full2'), true);
  assert.ok(room.claim(b, 'full')); // a moment late for the 1st, so it counts as the 2nd
  assert.equal(room.prizes.full2.winners[0].name, 'B');
  assert.throws(() => room.claim(c, 'full'), /A claimed 1st Full House first/);
  assert.throws(() => room.claim(c, 'full2'), /B claimed 2nd Full House first/);
  assert.ok(room.fullHousesDone());
});

test('a solo game ends after 1st Full House', () => {
  const room = new Room('TEST', { onChange() {}, onNotice() {} });
  const a = room.addPlayer('A', 'A');
  room.start();
  room.stopTimer();
  a.marks = new Set(a.tickets.flat(2).filter(Boolean));
  assert.ok(room.claim(a, 'full'));
  room.tick();
  assert.equal(room.status, 'ended');
});

test('refresh keeps your ticket, host passes on, and nobody sees secrets', async (t) => {
  const { client, rooms } = await setup(t, 0.01);
  const a = await client();
  const b = await client();
  const { code, token } = await a.ask('create', { name: 'A' });
  await b.ask('join', { code, name: 'B' });
  await a.ask('start');
  await a.ask('pause', { paused: true });
  const ticket = JSON.stringify(a.state.you.tickets);
  a.disconnect();
  const a2 = await client();
  assert.ok((await a2.ask('resume', { code, token })).ok);
  await until(() => a2.state);
  assert.equal(JSON.stringify(a2.state.you.tickets), ticket);
  const seen = JSON.stringify(b.state);
  assert.ok(!seen.includes(token));
  assert.ok(!('draw' in b.state));

  a2.disconnect();
  await until(() => b.state.you.host);
  const late = await client();
  await late.ask('join', { code, name: 'Late' });
  await until(() => late.state);
  assert.deepEqual(late.state.you.tickets, []);
  await b.ask('leave');
  late.disconnect();
  await until(() => rooms.get(code).emptySince);
});
