// Where rooms live. Memory suits one long-running server; Redis lets many short-lived
// instances (Vercel) share the same rooms.
import { Room } from './room.js';

const KEEP_SECONDS = 30 * 60; // a room nobody is using disappears after this
const MAX_MEMORY_ROOMS = 500;

// Both stores offer:
//   create(room)        -> false if that code is taken
//   update(code, fn)    -> runs fn(room) on the latest version, saves it, and returns { value, room, version }.
//                          Returns null if there is no such room. If fn throws, nothing is saved.
//                          fn may set room.save to 'skip' (nothing changed) or 'quiet' (save, but tell nobody).
//   listen(code, fn)    -> fn({ room, version, notices }) after every loud update, from any instance
//   unlisten(code)

export class MemoryStore {
  constructor() {
    this.rooms = new Map(); // code -> { text, version, usedAt }
    this.listeners = new Map();
    setInterval(() => {
      for (const [code, r] of this.rooms) if (Date.now() - r.usedAt > KEEP_SECONDS * 1000) this.rooms.delete(code);
    }, 60_000).unref();
  }

  async create(room) {
    if (this.rooms.has(room.code)) return false;
    if (this.rooms.size >= MAX_MEMORY_ROOMS) throw new Error('Too many rooms');
    this.rooms.set(room.code, { text: room.serialize(), version: 1, usedAt: Date.now() });
    return true;
  }

  async update(code, fn) {
    const entry = this.rooms.get(code);
    if (!entry) return null;
    const room = Room.parse(entry.text);
    const value = fn(room);
    const { save, notices } = takeExtras(room);
    if (save === 'skip') return { value, room, version: entry.version };
    entry.text = room.serialize();
    entry.version++;
    entry.usedAt = Date.now();
    if (save !== 'quiet') this.listeners.get(code)?.({ room, version: entry.version, notices });
    return { value, room, version: entry.version };
  }

  async listen(code, fn) {
    this.listeners.set(code, fn);
  }

  async unlisten(code) {
    this.listeners.delete(code);
  }

  async close() {}
}

// Saves only if nobody else saved since we read, so claims are always judged one at a time.
const SAVE = `
if redis.call('HGET', KEYS[1], 'v') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[2], 'room', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[4])
if ARGV[5] ~= '' then redis.call('PUBLISH', KEYS[1], ARGV[5]) end
return 1`;

const CREATE = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'v', '1', 'room', ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
return 1`;

export class RedisStore {
  static async open(url) {
    const { Redis } = await import('ioredis');
    return new RedisStore(new Redis(url), new Redis(url));
  }

  constructor(redis, subscriber) {
    this.redis = redis;
    this.subscriber = subscriber;
    this.listeners = new Map();
    this.queues = new Map(); // one update at a time per room on this instance, to avoid needless retries
    for (const c of [redis, subscriber]) c.on('error', (err) => console.error('Redis:', err.message));
    redis.defineCommand('saveRoom', { numberOfKeys: 1, lua: SAVE });
    redis.defineCommand('createRoom', { numberOfKeys: 1, lua: CREATE });
    subscriber.on('message', (key, message) => {
      const { text, version, notices } = JSON.parse(message);
      this.listeners.get(key)?.({ room: Room.parse(text), version, notices });
    });
  }

  key(code) {
    return `housie:${code}`;
  }

  async create(room) {
    return (await this.redis.createRoom(this.key(room.code), room.serialize(), KEEP_SECONDS)) === 1;
  }

  update(code, fn) {
    const run = (this.queues.get(code) ?? Promise.resolve()).then(() => this.tryUpdate(code, fn));
    const settled = run.catch(() => {});
    this.queues.set(code, settled);
    settled.then(() => this.queues.get(code) === settled && this.queues.delete(code));
    return run;
  }

  async tryUpdate(code, fn) {
    const key = this.key(code);
    for (let attempt = 0; attempt < 30; attempt++) {
      const [v, text] = await this.redis.hmget(key, 'v', 'room');
      if (!text) return null;
      const room = Room.parse(text);
      const value = fn(room);
      const { save, notices } = takeExtras(room);
      if (save === 'skip') return { value, room, version: Number(v) };
      const version = Number(v) + 1;
      const next = room.serialize();
      const message = save === 'quiet' ? '' : JSON.stringify({ text: next, version, notices });
      if (await this.redis.saveRoom(key, v, version, next, KEEP_SECONDS, message)) return { value, room, version };
      await new Promise((done) => setTimeout(done, Math.random() * 20));
    }
    throw new Error(`Room ${code} is too busy`);
  }

  async listen(code, fn) {
    this.listeners.set(this.key(code), fn);
    await this.subscriber.subscribe(this.key(code));
  }

  async unlisten(code) {
    this.listeners.delete(this.key(code));
    await this.subscriber.unsubscribe(this.key(code));
  }

  async close() {
    this.redis.disconnect();
    this.subscriber.disconnect();
  }
}

function takeExtras(room) {
  const { save, notices } = room;
  delete room.save;
  room.notices = [];
  return { save, notices };
}

export async function openStore(env = process.env) {
  const url = env.REDIS_URL || env.KV_URL;
  if (url) return RedisStore.open(url);
  // Without Redis, friends could land on different Vercel instances and never see each other.
  if (env.VERCEL) return null;
  return new MemoryStore();
}
