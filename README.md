# Housie with friends

Live Housie (Tambola) for up to 50 players per room. React + Vite client, Node + Express + Socket.IO server, one deploy.

## Run it

```bash
npm install
npm run build
npm start          # http://localhost:3001
```

Friends on the same Wi-Fi can open the address printed in the terminal, or use the invite link from the lobby.

For development, `npm run dev` runs the server on 3001 and Vite on 5173. `npm test` plays full games with simulated players.

## Deploy on Vercel

1. In Vercel, import this repo. The settings come from `vercel.json`.
2. In the project, open Storage, add **Upstash for Redis** (region Mumbai) and connect it to the project. This adds `REDIS_URL` or `KV_URL`; keep the default variable names.
3. Redeploy so the game picks it up.

Redis is required on Vercel because players can land on different instances. Connections are cut after about 13 minutes (`maxDuration` 800, Pro plan); the game reconnects by itself. On the Hobby plan, set `maxDuration` to 300 in `vercel.json`.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render, choose New, then Blueprint, and pick the repo. `render.yaml` holds the settings.
3. Open the URL, create a room and tap "Invite on WhatsApp".

## Deploy on Netlify

Uses Netlify Server (`netlify/server/index.mjs`, `netlify.toml`). Push to GitHub and import the repo in Netlify, or run `npx netlify-cli@latest deploy --build --prod`. Drag and drop of `dist` alone will not work: the game needs its server.

## Other hosts

Any host that runs a long-lived Node process works. Plain serverless functions do not, because rooms live in memory. Run a single instance: a restart closes all rooms. Set `REDIS_URL` to keep rooms in Redis instead.

## Rules

- Tickets: 3 rows by 9 columns, 5 numbers per row, with numbers from 1 to 90 placed at random. The host picks 1 to 3 tickets each.
- Numbers are called on a timer. Players tap them; an uncalled number cannot be marked.
- A claim counts only if you have tapped every number it needs, on one ticket.
- The first valid claim to reach the server wins the prize alone, even if two players tap on the same number.
- There are two Full Houses, won by two different players. The game ends at the next call after the 2nd.

## Play coins

The host can set coins per ticket (0 to 1000, 0 is off). The pool splits 10% each to Early Five, Four Corners and the three lines, 30% to 1st Full House and 20% to 2nd Full House.

- Rounding goes to 1st Full House.
- Unclaimed prizes go to the 1st Full House winner, or back to everyone if the game ends without one.
- Scores add up across games in the same room. Coins have no cash value.

## Code

- `server/game.js`: tickets, draw and prize patterns
- `server/room.js`: one room's players, timing and claims
- `server/store.js`: keeps rooms in memory or Redis
- `server/app.js`: socket events
- `client/src/voice.js`: Hindi and English calling
- `client/src/useHousie.js`: connection and state
