/** Runs the local server in its own process, so heavy feeds never stall the window. */
import { startServer } from './server.mjs';

const { ENGINE_DIR, DATA_DIR } = process.env;
/** The globe keeps its settings per address, so use the same port when it is free. */
const PORT = 47811;
const options = { engineDir: ENGINE_DIR, dataDir: DATA_DIR };
try {
  const { url } = await startServer({ ...options, port: PORT }).catch((error) => {
    if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
    return startServer({ ...options, port: 0 });
  });
  process.parentPort.postMessage({ url });
} catch (error) {
  process.parentPort.postMessage({ error: error?.stack ?? String(error) });
}
