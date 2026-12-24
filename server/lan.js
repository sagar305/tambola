import { networkInterfaces } from 'node:os';

// This computer's Wi-Fi or Ethernet address, e.g. 192.168.1.5. Null if there is none.
export function lanAddress() {
  const found = Object.entries(networkInterfaces())
    .flatMap(([name, list]) => list.map((a) => ({ ...a, name })))
    .filter((a) => a.family === 'IPv4' && !a.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address));
  const best = found.find((a) => /^(en|eth|wl|wi-?fi)/i.test(a.name)) ?? found[0];
  return best?.address ?? null;
}
