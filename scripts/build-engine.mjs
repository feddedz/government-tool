/**
 * Fetch the pinned God's Eye View source, build its web app, and collect the
 * files its local API server needs at run time into build/engine.
 *
 * Needs git and Node 24. The result is plain JavaScript, so an engine built on
 * one OS runs on another.
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeFileTrace } from '@vercel/nft';

const root = fileURLToPath(new URL('..', import.meta.url));
const { repository, commit } = JSON.parse(
  await readFile(path.join(root, 'engine.json'), 'utf8'),
);
const src = path.join(root, '.engine');
const out = path.join(root, 'build', 'engine');

function run(command, args, options = {}) {
  console.log(`> ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: src,
    stdio: 'inherit',
    // npm and npx are .cmd shims on Windows, which need a shell.
    shell: process.platform === 'win32' && command !== 'git',
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed (${result.status ?? result.error})`);
  }
}

await mkdir(src, { recursive: true });
if (!existsSync(path.join(src, '.git'))) run('git', ['init', '-q']);
run('git', ['fetch', '-q', '--depth', '1', repository, commit]);
run('git', ['checkout', '-q', '--force', commit]);
run('npm', ['ci', '--no-audit', '--no-fund'], {
  env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1' },
});

// Keys are supplied by the desktop app when it runs, never baked into a build:
// the engine reads them from a global that /gov/runtime-keys.js sets.
await writeFile(
  path.join(src, 'gov.vite.config.mjs'),
  `import { createBrowserViteConfig } from './build/vite.js';
const config = createBrowserViteConfig({ command: 'build' });
for (const name of ['GOOGLE_MAPS_API_KEY', 'CESIUM_ION_TOKEN', 'MAPILLARY_CLIENT_TOKEN'])
  config.define['import.meta.env.' + name] = 'globalThis.__GOV_KEYS__.' + name;
export default config;
`,
);
run('npx', ['vite', 'build', '--config', 'gov.vite.config.mjs']);

const indexPath = path.join(src, 'dist', 'index.html');
const html = await readFile(indexPath, 'utf8');
const patched = html
  .replace(/<title>[^<]*<\/title>/, '<title>/government only</title>')
  .replace(/<head>/, '<head>\n  <script src="/gov/runtime-keys.js"></script>');
if (!patched.includes('runtime-keys.js')) throw new Error('index.html was not patched');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(src, 'dist'), path.join(out, 'dist'), { recursive: true });
await writeFile(path.join(out, 'dist', 'index.html'), patched);

// Trace what the API server imports, so the package ships that and not the
// engine's half-gigabyte of development dependencies.
const { fileList, warnings } = await nodeFileTrace(
  [
    'server/providers/local.js',
    'server/standalone/voiceTools.js',
    'server/standalone/api-not-found.js',
    'server/standalone/google-token-unavailable.js',
    // Loaded with createRequire, which the trace does not follow.
    'node_modules/ws/index.js',
  ].map((file) => path.join(src, file)),
  { base: src },
);
for (const warning of warnings) console.warn(`trace: ${warning.message.split('\n')[0]}`);
for (const file of fileList) {
  if (file.startsWith('dist')) continue;
  await cp(path.join(src, file), path.join(out, file), {
    recursive: true,
    dereference: true,
  });
}
// Read by path at run time, so the trace cannot see them.
for (const file of [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'DATA_SOURCES.md',
  'package.json',
  'config',
  'public/quebec-cameras.json',
  'src/data/local_data/cctv_ground_heights',
  'src/data/local_data/natural_earth',
]) {
  await cp(path.join(src, file), path.join(out, file), { recursive: true });
}
const count = (await readdir(out, { recursive: true })).length;
console.log(`Engine ready: ${count} entries in ${path.relative(root, out)}`);
