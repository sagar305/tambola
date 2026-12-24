import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { GameError, Room } from './room.js';
import { lanAddress } from './lan.js';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: easy to read out loud
const MAX_ROOMS = 500;
const EMPTY_ROOM_MS = 30 * 60 * 1000;
const HOST_AWAY_MS = 30 * 1000;

export function createHousie({ timeScale = 1 } = {}) {
  const app = express();
  app.get('/health', (_req, res) => res.send('ok'));
  // Lets a host playing on localhost share a link that works on other phones.
  app.get('/lan', (req, res) => {
    const local = ['localhost', '127.0.0.1'].includes(req.hostname);
    res.json({ address: local ? lanAddress() : null });
  });
  app.use(express.static(DIST));
  const server = createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 10_000 });
  const rooms = new Map();

  const sendState = (room) => {
    for (const p of room.players.values()) if (p.sid) io.to(p.sid).emit('state', room.viewFor(p));
  };
  const sendNotice = (room, notice) => {
    for (const p of room.players.values()) if (p.sid) io.to(p.sid).emit('notice', notice);
  };

  const createRoom = () => {
    if (rooms.size >= MAX_ROOMS) throw new GameError('The server is full right now. Try again later.');
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    const room = new Room(code, { onChange: sendState, onNotice: sendNotice, timeScale });
    rooms.set(code, room);
    return room;
  };

  const cleanName = (name) => {
    const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 16) : '';
    if (!n) throw new GameError('Enter your name first.');
    return n;
  };

  io.on('connection', (socket) => {
    let room = null;
    let player = null;

    // Every message gets a reply: { ok: true, ... } or { error }.
    const on = (event, fn) =>
      socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          reply({ ok: true, ...fn(data && typeof data === 'object' ? data : {}) });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(err);
          reply({ error: err instanceof GameError ? err.message : 'Something went wrong.' });
        }
      });

    const inRoom = (event, fn) =>
      on(event, (data) => {
        if (!room) throw new GameError('You are not in a room.');
        return fn(data);
      });

    const asHost = (event, fn) =>
      inRoom(event, (data) => {
        room.requireHost(player);
        fn(data);
        sendState(room);
      });

    const enter = (r, p) => {
      room = r;
      player = p;
      sendState(room);
      return { code: room.code, token: player.token };
    };

    const requireFree = () => {
      if (room) throw new GameError('You are already in a room.');
    };

    on('create', ({ name }) => {
      requireFree();
      const n = cleanName(name);
      const r = createRoom();
      return enter(r, r.addPlayer(n, socket.id));
    });

    on('join', ({ code, name }) => {
      requireFree();
      const r = rooms.get(String(code ?? '').trim().toUpperCase());
      if (!r) throw new GameError('No room with that code. Check it with the host.');
      return enter(r, r.addPlayer(cleanName(name), socket.id));
    });

    on('resume', ({ code, token }) => {
      requireFree();
      const r = rooms.get(String(code ?? ''));
      const p = r?.findByToken(token);
      if (!p) throw new GameError('That room has closed.');
      const oldSid = p.sid;
      r.reconnect(p, socket.id);
      if (oldSid) io.in(oldSid).disconnectSockets(true);
      return enter(r, p);
    });

    inRoom('leave', () => {
      const r = room;
      r.removePlayer(player);
      room = player = null;
      sendState(r);
    });

    asHost('start', () => room.start());
    asHost('end', () => room.status === 'playing' && room.end());
    asHost('pause', ({ paused }) => room.setPaused(Boolean(paused)));
    asHost('options', (options) => room.setOptions(options));

    inRoom('mark', ({ number, on: isOn }) => {
      room.mark(player, number, Boolean(isOn));
    });

    inRoom('claim', ({ prize }) => {
      const won = room.claim(player, prize);
      if (won) sendState(room);
      return { won };
    });

    socket.on('disconnect', () => {
      if (!room || player.sid !== socket.id) return;
      const r = room;
      const p = player;
      r.disconnect(p);
      sendState(r);
      if (r.hostId !== p.id) return;
      setTimeout(() => {
        if (p.sid || r.hostId !== p.id) return;
        r.passHost();
        sendState(r);
      }, HOST_AWAY_MS * timeScale).unref();
    });
  });

  setInterval(() => {
    for (const [code, r] of rooms) {
      if (r.emptySince && Date.now() - r.emptySince > EMPTY_ROOM_MS) {
        r.stopTimer();
        rooms.delete(code);
      }
    }
  }, 60_000).unref();

  return { server, io, rooms };
}
