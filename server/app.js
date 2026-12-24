import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { GameError, Room } from './room.js';
import { openStore } from './store.js';
import { lanAddress } from './lan.js';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: easy to read out loud
const HOST_AWAY_MS = 30 * 1000;
const CHECK_IN_MS = 15 * 1000;

export function createHousie({ timeScale = 1, store: givenStore } = {}) {
  const app = express();
  app.get('/health', (_req, res) => res.send('ok'));
  // Lets a host playing on localhost share a link that works on other phones.
  app.get('/lan', (req, res) => {
    const local = ['localhost', '127.0.0.1'].includes(req.hostname);
    res.json({ address: local ? lanAddress() : null });
  });
  app.use(express.static(DIST));
  const server = createServer(app);
  // Hosts mount this server under different paths, so accept the socket wherever it arrives.
  server.on('upgrade', (req) => {
    const query = req.url.indexOf('?');
    req.url = `/socket.io/${query < 0 ? '' : req.url.slice(query)}`;
  });
  const io = new Server(server, { maxHttpBufferSize: 10_000, transports: ['websocket'] });

  const storeReady = givenStore ? Promise.resolve(givenStore) : openStore();
  storeReady.catch((err) => console.error(err));
  const getStore = async () => {
    const store = await storeReady;
    if (!store) throw new GameError('Setup needed: connect a Redis database to this Vercel project, then redeploy.');
    return store;
  };

  // --- rooms with players connected to this instance ---

  const local = new Map(); // code -> { members: Map(socket -> playerId), latest, timer, joining, ready }

  const show = (entry, socket, id) => {
    const player = entry.latest?.room.players.get(id);
    if (player) socket.emit('state', entry.latest.room.viewFor(player));
  };

  const setTimer = (code, entry) => {
    clearTimeout(entry.timer);
    const { status, nextAt } = entry.latest.room;
    if (status !== 'playing' || !nextAt) return;
    entry.timer = setTimeout(async () => {
      try {
        const done = await (await getStore()).update(code, (room) => {
          if (!room.advance()) room.save = 'skip';
        });
        if (done && local.get(code) === entry) remember(code, entry, done);
      } catch (err) {
        console.error(err);
        if (local.get(code) === entry) entry.timer = setTimeout(() => setTimer(code, entry), 1000);
      }
    }, Math.max(0, nextAt - Date.now()));
  };

  // Keeps the newest version we have seen, whichever way it reached us.
  const remember = (code, entry, { room, version }) => {
    if (entry.latest && version < entry.latest.version) return false;
    entry.latest = { room, version };
    setTimer(code, entry);
    return true;
  };

  const onRoomChange = (code, entry, change) => {
    if (remember(code, entry, change)) {
      for (const [socket, id] of entry.members) {
        const player = change.room.players.get(id);
        if (player?.sid && player.sid !== socket.id) socket.disconnect(true); // opened in another tab
        else show(entry, socket, id);
      }
    }
    for (const notice of change.notices) for (const socket of entry.members.keys()) socket.emit('notice', notice);
  };

  const watch = (code) => {
    let entry = local.get(code);
    if (!entry) {
      entry = { members: new Map(), latest: null, timer: null, joining: 0 };
      local.set(code, entry);
      entry.ready = getStore().then((store) => store.listen(code, (change) => onRoomChange(code, entry, change)));
    }
    return entry;
  };

  const unwatchIfEmpty = (code) => {
    const entry = local.get(code);
    if (!entry || entry.members.size || entry.joining) return;
    clearTimeout(entry.timer);
    local.delete(code);
    getStore().then((store) => store.unlisten(code)).catch((err) => console.error(err));
  };

  const cleanName = (name) => {
    const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 16) : '';
    if (!n) throw new GameError('Enter your name first.');
    return n;
  };

  io.on('connection', (socket) => {
    let code = null;
    let playerId = null;
    let entering = false;

    // Every message gets a reply: { ok: true, ... } or { error }.
    const on = (event, fn) =>
      socket.on(event, async (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          reply({ ok: true, ...(await fn(data && typeof data === 'object' ? data : {})) });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(err);
          reply({ error: err instanceof GameError ? err.message : 'Something went wrong.', closed: err.closed });
        }
      });

    const closed = () => Object.assign(new GameError('That room has closed.'), { closed: true });

    // Runs fn(room, player) on the latest version of this socket's room.
    const inRoom = async (fn) => {
      if (!code) throw new GameError('You are not in a room.');
      const id = playerId;
      const done = await (await getStore()).update(code, (room) => {
        const player = room.players.get(id);
        if (!player) throw closed();
        return fn(room, player);
      });
      if (!done) throw closed();
      return done.value;
    };

    const asHost = (event, fn) =>
      on(event, async (data) => {
        await inRoom((room, player) => {
          room.requireHost(player);
          fn(room, data);
        });
      });

    // Joins through fn(room) => player, then starts sending this socket the room's updates.
    const enter = async (roomCode, fn, missing) => {
      if (code || entering) throw new GameError('You are already in a room.');
      entering = true;
      const entry = watch(roomCode);
      entry.joining++; // keeps the room watched while someone is on the way in
      try {
        await entry.ready;
        const done = await (await getStore()).update(roomCode, fn);
        if (!done) throw missing;
        const player = done.value;
        code = roomCode;
        playerId = player.id;
        entry.members.set(socket, playerId);
        remember(code, entry, done);
        show(entry, socket, playerId);
        if (!socket.connected) await drop();
        return { code, token: player.token };
      } finally {
        entering = false;
        entry.joining--;
        unwatchIfEmpty(roomCode);
      }
    };

    const forget = () => {
      const old = code;
      local.get(old)?.members.delete(socket);
      code = playerId = null;
      unwatchIfEmpty(old);
    };

    const drop = async () => {
      if (!code) return;
      const [roomCode, id] = [code, playerId];
      forget();
      await (await getStore()).update(roomCode, (room) => {
        const player = room.players.get(id);
        if (player?.sid === socket.id) player.sid = null;
        else room.save = 'skip';
      });
    };

    on('create', async ({ name }) => {
      const n = cleanName(name);
      const store = await getStore();
      let roomCode;
      do roomCode = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      while (!(await store.create(new Room(roomCode, { timeScale }))));
      return enter(roomCode, (room) => room.addPlayer(n, socket.id), closed());
    });

    on('join', ({ code: typed, name }) => {
      const n = cleanName(name);
      const roomCode = String(typed ?? '').trim().toUpperCase();
      const missing = new GameError('No room with that code. Check it with the host.');
      if (!/^[A-Z]{4}$/.test(roomCode)) throw missing;
      return enter(roomCode, (room) => room.addPlayer(n, socket.id), missing);
    });

    on('resume', ({ code: roomCode, token }) => {
      if (!/^[A-Z]{4}$/.test(String(roomCode))) throw closed();
      return enter(
        roomCode,
        (room) => {
          const player = room.findByToken(token);
          if (!player) throw closed();
          room.connect(player, socket.id);
          return player;
        },
        closed()
      );
    });

    on('leave', async () => {
      await inRoom((room, player) => room.removePlayer(player));
      forget();
    });

    asHost('start', (room) => room.start());
    asHost('end', (room) => room.status === 'playing' && room.end());
    asHost('pause', (room, { paused }) => room.setPaused(Boolean(paused)));
    asHost('options', (room, options) => room.setOptions(options));

    on('mark', async ({ number, on: isOn }) => {
      await inRoom((room, player) => {
        room.mark(player, number, Boolean(isOn));
        room.save = 'quiet'; // only this player's own ticket changed
      });
    });

    on('claim', async ({ prize }) => ({ won: await inRoom((room, player) => room.claim(player, prize)) }));

    socket.on('disconnect', () => drop().catch((err) => console.error(err)));
  });

  setInterval(async () => {
    for (const [code, entry] of local) {
      const sids = [...entry.members].map(([socket, id]) => [id, socket.id]);
      if (!sids.length) continue;
      try {
        await (await getStore()).update(code, (room) => {
          if (!room.checkIn(sids, HOST_AWAY_MS * timeScale)) room.save = 'quiet';
        });
      } catch (err) {
        console.error(err);
      }
    }
  }, CHECK_IN_MS * timeScale).unref();

  return { server, io };
}
