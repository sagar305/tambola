// Netlify Server entry: starts the same game server used locally, on Netlify's PORT.
import '../../server/index.js';

export const config = {
  region: 'fra', // Frankfurt is the closest region to India
  scale: { max: 1 }, // rooms live in memory, so everyone must reach the same instance
};
