/** Run the app's server without Electron, to work on the pages in a browser. */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = `${root}.data`;
mkdirSync(dataDir, { recursive: true });
// The engine writes its caches below the working directory.
process.chdir(dataDir);
const { startServer } = await import('../app/server/server.mjs');
const { url } = await startServer({
  port: Number(process.env.PORT) || 4180,
  engineDir: `${root}build/engine`,
  dataDir,
});
console.log(`${url}/gov/`);
