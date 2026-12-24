import { createHousie } from './app.js';
import { lanAddress } from './lan.js';

const port = Number(process.env.PORT) || 3001;
createHousie().server.listen(port, () => {
  console.log(`Housie is running on http://localhost:${port}`);
  const address = lanAddress();
  if (address && !process.env.RENDER) console.log(`Friends on the same Wi-Fi: http://${address}:${port}`);
});
