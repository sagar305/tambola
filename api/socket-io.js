// Vercel entry: the same game server, run as a WebSocket function. Rooms are kept in Redis.
import { createHousie } from '../server/app.js';

export default createHousie().server;
