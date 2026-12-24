import { randomInt, randomUUID } from 'node:crypto';
import { PRIZES, makeTicket, newDraw, prizeAmounts, splitEvenly, ticketWins } from './game.js';

export const SPEEDS = [6, 8, 10, 15];
export const MAX_PLAYERS = 50;
export const MAX_PRICE = 1000;
const FIRST_CALL_MS = 5000;
const LAST_CLAIMS_MS = 30000; // time to claim after number 90

export class GameError extends Error {}

export class Room {
  constructor(code, { timeScale = 1 } = {}) {
    this.code = code;
    this.timeScale = timeScale;
    this.players = new Map(); // id -> player
    this.hostId = null;
    this.status = 'lobby'; // lobby | playing | ended
    this.speed = 8;
    this.ticketsEach = 1;
    this.price = 0; // play coins per ticket; 0 means no coins
    this.pot = null; // coins in the current or last game
    this.paused = false;
    this.draw = [];
    this.calledCount = 0;
    this.prizes = {};
    this.nextAt = null; // when the next number is due
    this.notices = []; // toasts to show everyone; sent once, never stored
  }

  // Rooms are stored as text so that any server instance can pick one up.
  serialize() {
    const { notices, ...rest } = this;
    return JSON.stringify({
      ...rest,
      players: [...this.players.values()].map((p) => ({ ...p, marks: [...p.marks] })),
    });
  }

  static parse(text) {
    const data = JSON.parse(text);
    const room = Object.assign(new Room(data.code), data);
    room.players = new Map(data.players.map((p) => [p.id, { ...p, marks: new Set(p.marks) }]));
    return room;
  }

  get called() {
    return this.draw.slice(0, this.calledCount);
  }

  // --- players ---

  addPlayer(name, sid) {
    if (this.players.size >= MAX_PLAYERS) throw new GameError('This room is full.');
    const taken = [...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (taken) throw new GameError('Someone in this room already uses that name.');
    const player = { id: String(randomInt(1e9)), token: randomUUID(), name, sid, seenAt: Date.now(), tickets: [], marks: new Set(), score: 0, change: 0 };
    this.players.set(player.id, player);
    this.hostId ??= player.id;
    return player;
  }

  findByToken(token) {
    return [...this.players.values()].find((p) => p.token === token);
  }

  connect(player, sid) {
    player.sid = sid;
    player.seenAt = Date.now();
  }

  removePlayer(player) {
    this.players.delete(player.id);
    if (this.hostId === player.id) this.passHost();
  }

  // Regular check-in from a server instance for the players connected to it.
  // Returns true if anything that players can see has changed.
  checkIn(sids, awayMs) {
    let changed = false;
    const now = Date.now();
    for (const [id, sid] of sids) {
      const p = this.players.get(id);
      if (!p || (p.sid && p.sid !== sid)) continue;
      if (!p.sid) changed = true;
      this.connect(p, sid);
    }
    for (const p of this.players.values()) {
      if (p.sid && now - p.seenAt > awayMs * 2) {
        p.sid = null; // its server stopped without saying so
        changed = true;
      }
    }
    const host = this.players.get(this.hostId);
    if (host && !host.sid && now - host.seenAt > awayMs && [...this.players.values()].some((p) => p.sid)) {
      this.passHost();
      changed = true;
    }
    return changed;
  }

  passHost() {
    const others = [...this.players.values()].filter((p) => p.id !== this.hostId);
    const next = others.find((p) => p.sid) ?? others[0];
    if (next) this.hostId = next.id;
    else if (!this.players.has(this.hostId)) this.hostId = null;
  }

  requireHost(player) {
    if (player.id !== this.hostId) throw new GameError('Only the host can do that.');
  }

  // --- game flow ---

  start() {
    if (this.status === 'playing') throw new GameError('The game is already running.');
    this.status = 'playing';
    this.paused = false;
    this.draw = newDraw();
    this.calledCount = 0;
    this.prizes = Object.fromEntries(PRIZES.map((p) => [p.id, { winners: [] }]));
    for (const p of this.players.values()) {
      p.tickets = Array.from({ length: this.ticketsEach }, makeTicket);
      p.marks = new Set();
    }
    const entrants = [...this.players.keys()];
    const cost = this.price * this.ticketsEach;
    const pool = cost * entrants.length;
    this.pot = { pool, cost, entrants, amounts: prizeAmounts(pool) };
    this.schedule(FIRST_CALL_MS);
  }

  // Pays the coins out once, when the game ends.
  settle() {
    const { pool, cost, entrants, amounts } = this.pot;
    const change = new Map(entrants.map((id) => [id, -cost]));
    const pay = (amount, ids) => {
      for (const [id, coins] of splitEvenly(amount, ids)) change.set(id, change.get(id) + coins);
    };
    let unclaimed = 0;
    for (const { id } of PRIZES) {
      if (this.prizes[id].winners.length) continue;
      unclaimed += amounts[id];
      amounts[id] = 0;
    }
    // Unclaimed coins go to 1st Full House, or back to everyone if nobody got it.
    if (this.prizes.full.winners.length) amounts.full += unclaimed;
    else if (pool) pay(unclaimed, entrants);
    for (const { id } of PRIZES) {
      if (amounts[id]) pay(amounts[id], this.prizes[id].winners.map((w) => w.id));
    }
    for (const p of this.players.values()) {
      p.change = change.get(p.id) ?? 0;
      p.score += p.change;
    }
  }

  schedule(ms) {
    this.nextAt = Date.now() + ms * this.timeScale;
  }

  // Calls the next number if it is due. Safe to call from several instances: only one call counts.
  advance() {
    if (this.status !== 'playing' || !this.nextAt || Date.now() < this.nextAt) return false;
    // After the last Full House the game runs until the next call is due, so other open prizes can still be claimed.
    if (this.fullHousesDone() || this.calledCount === 90) {
      this.end();
    } else {
      this.calledCount++;
      this.schedule(this.calledCount === 90 ? LAST_CLAIMS_MS : this.speed * 1000);
    }
    return true;
  }

  // Over when both are won, or when nobody but the 1st winner is left to win the 2nd.
  fullHousesDone() {
    const [first] = this.prizes.full.winners;
    if (!first) return false;
    if (this.prizes.full2.winners.length) return true;
    return ![...this.players.values()].some((p) => p.tickets.length && p.id !== first.id);
  }

  end() {
    this.nextAt = null;
    this.settle();
    this.status = 'ended';
    this.paused = false;
  }

  setPaused(paused) {
    if (this.status !== 'playing' || paused === this.paused) return;
    this.paused = paused;
    if (paused) this.nextAt = null;
    else this.schedule(this.calledCount === 90 ? LAST_CLAIMS_MS : 3000);
  }

  setOptions({ speed, ticketsEach, price }) {
    if (SPEEDS.includes(speed)) this.speed = speed; // applies from the next call
    if ([1, 2, 3].includes(ticketsEach) && this.status !== 'playing') this.ticketsEach = ticketsEach;
    if (Number.isInteger(price) && price >= 0 && price <= MAX_PRICE && this.status !== 'playing') this.price = price;
  }

  mark(player, number, on) {
    if (this.status !== 'playing') return;
    if (!player.tickets.some((t) => t.some((row) => row.includes(number)))) return;
    if (!on) {
      player.marks.delete(number);
      return;
    }
    if (!this.called.includes(number)) throw new GameError(`${number} has not been called yet.`);
    player.marks.add(number);
  }

  claim(player, prizeId) {
    if (this.status !== 'playing') throw new GameError('There is no game running.');
    const prize = Object.hasOwn(this.prizes, prizeId) ? this.prizes[prizeId] : null;
    if (!prize) throw new GameError('Unknown prize.');
    if (prizeId === 'full2' && !this.prizes.full.winners.length) throw new GameError('1st Full House is still open.');
    if (prizeId.startsWith('full') && this.prizes.full.winners[0]?.id === player.id) {
      throw new GameError('You already won 1st Full House.');
    }
    // Beaten to the 1st by a moment? The same tap counts for the 2nd.
    if (prizeId === 'full' && prize.winners.length && !this.prizes.full2.winners.length) {
      return this.claim(player, 'full2');
    }
    const { label } = PRIZES.find((p) => p.id === prizeId);
    if (prize.winners.some((w) => w.id === player.id)) throw new GameError(`You already won ${label}.`);
    // Claims are handled one at a time in the order they arrive, so the first valid one wins.
    if (prize.winners.length) {
      throw new GameError(`${prize.winners[0].name} claimed ${label} first.`);
    }
    if (!player.tickets.some((t) => ticketWins(t, prizeId, player.marks))) {
      this.notices.push({ kind: 'bogus', text: `${player.name} claimed ${label}, but it’s bogus!` });
      return false;
    }
    prize.winners.push({ id: player.id, name: player.name });
    this.notices.push({ kind: 'win', text: `${player.name} won ${label}!` });
    return true;
  }

  isOpenFor(player, prizeId) {
    if (this.status !== 'playing' || this.prizes[prizeId].winners.length) return false;
    if (prizeId !== 'full2') return true;
    const [first] = this.prizes.full.winners;
    return Boolean(first) && first.id !== player.id;
  }

  // --- what a player is allowed to see (never the upcoming draw or other tickets) ---

  viewFor(player) {
    const nextPool = this.price * this.ticketsEach * this.players.size;
    const nextAmounts = prizeAmounts(nextPool);
    return {
      code: this.code,
      status: this.status,
      paused: this.paused,
      speed: this.speed,
      ticketsEach: this.ticketsEach,
      price: this.price,
      nextPool,
      pool: this.pot?.pool ?? 0,
      called: this.called,
      msToNext: this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      prizes: PRIZES.map((p) => ({
        ...p,
        coins: this.pot?.amounts[p.id] ?? 0,
        nextCoins: nextAmounts[p.id],
        winners: this.prizes[p.id]?.winners ?? [],
        open: this.isOpenFor(player, p.id),
      })),
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        online: Boolean(p.sid),
        host: p.id === this.hostId,
        score: p.score,
        change: p.change,
      })),
      you: { id: player.id, host: player.id === this.hostId, tickets: player.tickets, marks: [...player.marks] },
    };
  }
}
