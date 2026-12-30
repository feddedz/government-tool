/**
 * The app's local server, on loopback only. It serves this app's pages under
 * /gov, the built God's Eye View globe at /, and the engine's own data API
 * under /api.
 */
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import connect from 'connect';
import { createGeolocator } from './geolocate.mjs';
import { parsePoint, UserError } from './net.mjs';
import { createPlaces } from './places.mjs';
import { createPolice, emergencyNumber } from './police.mjs';

const UI_DIR = fileURLToPath(new URL('../ui/', import.meta.url));
const require = createRequire(import.meta.url);
/** Exports maps hide package.json in some packages, so walk up from node_modules. */
const packageDir = (name) => {
  for (const base of require.resolve.paths(name)) {
    const dir = path.join(base, name);
    if (existsSync(path.join(dir, 'package.json'))) return dir;
  }
  throw new Error(`${name} is not installed`);
};
const VENDOR = {
  leaflet: path.join(packageDir('leaflet'), 'dist'),
  cluster: path.join(packageDir('leaflet.markercluster'), 'dist'),
  exifr: path.join(packageDir('exifr'), 'dist'),
  hls: path.join(packageDir('hls.js'), 'dist'),
  tesseract: path.join(packageDir('tesseract.js'), 'dist'),
  'tesseract-core': packageDir('tesseract.js-core'),
  'tesseract-lang': path.join(packageDir('@tesseract.js-data/eng'), '4.0.0_best_int'),
};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary',
};

const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://www.google.com https://maps.google.com",
  "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

/** The engine's own policy (its build/vite.js), except that this app may frame it. */
const GLOBE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' blob: https://www.youtube.com https://connect.facebook.net https://platform.twitter.com https://maps.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' blob: data: https: wss: ws:",
  "worker-src 'self' blob:", "child-src 'self' blob:",
  "frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com https://www.facebook.com https://platform.twitter.com",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

/** Serve files below `dir`; anything missing or outside it goes to `next`. */
function serveFiles(dir, { csp, cache = 'no-cache' } = {}) {
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let relative;
    try {
      relative = decodeURIComponent(req.url.split(/[?#]/, 1)[0]);
    } catch {
      return next();
    }
    if (relative.endsWith('/')) relative += 'index.html';
    const file = path.join(dir, relative);
    if (relative.includes('\0') || path.relative(dir, file).startsWith('..')) return next();
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return next();
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Content-Length': info.size,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    };
    if (csp && type.startsWith('text/html')) headers['Content-Security-Policy'] = csp;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
}

async function readJson(req, limit = 8_000_000) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? ''))
    throw new UserError('Expected a JSON request.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new UserError('That image is too large.', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UserError('The request was not valid JSON.', 400);
  }
}

/** Mount the engine's API middleware the way its own preview server does. */
async function mountEngine(app, httpServer, engineDir, dataDir) {
  const load = (file) => import(pathToFileURL(path.join(engineDir, file)).href);
  const [{ localProviderPlugins }, { standaloneVoiceTools }, { googleTokenUnavailablePlugin }, { apiNotFoundPlugin }] =
    await Promise.all([
      load('server/providers/local.js'),
      load('server/standalone/voiceTools.js'),
      load('server/standalone/google-token-unavailable.js'),
      load('server/standalone/api-not-found.js'),
    ]);
  const tools = standaloneVoiceTools();
  const plugins = [
    ...localProviderPlugins({
      realtime: { tools },
      gemini: { tools },
      nominatimStorageDir: path.join(dataDir, '.gev-cache', 'nominatim'),
    }),
    googleTokenUnavailablePlugin(),
    apiNotFoundPlugin(),
  ];
  const server = { middlewares: app, httpServer, config: { root: engineDir } };
  for (const plugin of plugins.flat(Infinity)) {
    const hook = plugin?.configurePreviewServer;
    const install = typeof hook === 'function' ? hook : hook?.handler;
    await install?.call(plugin, server);
  }
}

/**
 * Start the server.
 * @param {{port?: number, engineDir?: string, dataDir: string, env?: object, services?: object}} options
 */
export async function startServer({
  port = 0, engineDir, dataDir, env = process.env, services = {},
} = {}) {
  const app = connect();
  const httpServer = http.createServer(app);
  const places = services.places ?? createPlaces();
  const police = services.police ?? createPolice({
    googleKey: env.GOOGLE_MAPS_SERVER_API_KEY || env.GOOGLE_MAPS_API_KEY,
  });
  const geolocate = services.geolocate ?? createGeolocator({ apiKey: env.ANTHROPIC_API_KEY });

  // A website open in the person's browser can also reach this port. Refuse
  // other hosts (DNS rebinding) and any request another site started.
  app.use((req, res, next) => {
    const { port: actual } = httpServer.address();
    if (![`127.0.0.1:${actual}`, `localhost:${actual}`].includes(req.headers.host))
      return sendJson(res, 403, { error: 'Unknown host' });
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none')
      return sendJson(res, 403, { error: 'Cross-site request refused' });
    next();
  });

  const sameOriginOnly = (req, res, next) =>
    req.headers['sec-fetch-site'] === 'same-origin'
      ? next()
      : sendJson(res, 403, { error: 'Only this app may use this address' });

  // The globe's browser code needs these three itself; nothing else is sent.
  app.use('/gov/runtime-keys.js', (req, res) => sameOriginOnly(req, res, () => {
    const keys = Object.fromEntries(
      ['GOOGLE_MAPS_API_KEY', 'CESIUM_ION_TOKEN', 'MAPILLARY_CLIENT_TOKEN']
        .map((name) => [name, env[name] ?? '']),
    );
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    res.end(`globalThis.__GOV_KEYS__ = ${JSON.stringify(keys)};`);
  }));

  const pointOf = (url) => parsePoint(url.searchParams.get('lat'), url.searchParams.get('lon'));
  const routes = {
    'GET /search': async (url) => ({ results: await places.search(url.searchParams.get('q')) }),
    'GET /place': async (url) => {
      const place = await places.reverse(pointOf(url));
      return { ...place, emergency: emergencyNumber(place.countryCode) };
    },
    'GET /police': (url) => police.near(pointOf(url)),
    'POST /geolocate': async (_url, req) => geolocate(await readJson(req)),
  };
  app.use('/gov/api', (req, res) => sameOriginOnly(req, res, async () => {
    const url = new URL(req.url, 'http://localhost');
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return sendJson(res, 404, { error: 'Unknown address' });
    try {
      sendJson(res, 200, await route(url, req));
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      sendJson(res, error.status ?? 500, {
        error: error instanceof UserError ? error.message : 'Something went wrong in the app.',
      });
    }
  }));

  for (const [name, dir] of Object.entries(VENDOR))
    app.use(`/gov/vendor/${name}`, serveFiles(dir));
  app.use('/gov', serveFiles(UI_DIR, { csp: APP_CSP }));
  app.use('/gov', (_req, res) => sendJson(res, 404, { error: 'Not found' }));

  if (engineDir) {
    await mountEngine(app, httpServer, engineDir, dataDir);
    const dist = path.join(engineDir, 'dist');
    app.use(serveFiles(dist, { csp: GLOBE_CSP }));
  }
  app.use((_req, res) => sendJson(res, 404, { error: 'Not found' }));

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${httpServer.address().port}`,
    close: () => new Promise((resolve) => {
      httpServer.close(resolve);
      httpServer.closeAllConnections();
    }),
  };
}
