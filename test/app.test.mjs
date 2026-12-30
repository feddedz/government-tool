import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createKeyStore } from '../app/keys.mjs';
import { createGeolocator } from '../app/server/geolocate.mjs';
import { distanceM, parsePoint } from '../app/server/net.mjs';
import { createPlaces } from '../app/server/places.mjs';
import { createPolice, policeNumbers, stationsFromOsm } from '../app/server/police.mjs';
import { startServer } from '../app/server/server.mjs';
import { peopleSearchUrl } from '../app/ui/people-urls.js';

const AUSTIN = { lat: 30.2672, lon: -97.7431 };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('points are validated', () => {
  assert.deepEqual(parsePoint('30.5', '-97'), { lat: 30.5, lon: -97 });
  for (const [lat, lon] of [['', '1'], [null, '1'], ['91', '0'], ['0', '181'], ['x', '0']])
    assert.throws(() => parsePoint(lat, lon), /not a valid/);
  assert.ok(Math.abs(distanceM({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111_195) < 100);
});

const osm = (name, lat, phone) => ({
  name, lat: String(lat), lon: '-97.743', address: { house_number: '1', road: 'Main St', city: 'Austin' },
  extratags: phone ? { phone } : null,
});
const osmPlaces = (answer) => createPlaces({ spacingMs: 0, fetchImpl: async (url) => json(answer(new URL(url).searchParams)) });

test('police: OSM stations come nearest first, without duplicates', async () => {
  const rows = [osm('North', 30.3, '+1 512 555 0100'), osm('Main', 30.268), osm('Main', 30.268)];
  assert.equal(stationsFromOsm(rows)[1].address, '1 Main St, Austin');
  let calls = 0;
  const police = createPolice({ places: osmPlaces(() => { calls++; return rows; }) });
  const result = await police.near(AUSTIN);
  assert.deepEqual(result.stations.map((s) => [s.name, s.phone]), [['Main', ''], ['North', '+1 512 555 0100']]);
  assert.equal(result.source, 'OpenStreetMap');
  await police.near(AUSTIN);
  assert.equal(calls, 1, 'answers are cached, and a listed phone needs no wider search');
});

test('police: widens the search when no nearby station lists a phone', async () => {
  const heights = [];
  const police = createPolice({ places: osmPlaces((params) => {
    const [, top, , bottom] = params.get('viewbox').split(',').map(Number);
    heights.push(Math.round((top - bottom) * 111));
    return [osm('Main', 30.268)];
  }) });
  assert.equal((await police.near(AUSTIN)).stations.length, 1);
  assert.deepEqual(heights, [18, 60]);
});

test('police: Google is used with a key, and its failure falls back to OSM', async () => {
  let request;
  const google = createPolice({ googleKey: 'k', fetchImpl: async (url, options) => {
    request = { url, options };
    return json({ places: [{ displayName: { text: 'APD' }, nationalPhoneNumber: '(512) 555-0111', location: { latitude: 30.26, longitude: -97.74 } }] });
  } });
  assert.equal((await google.near(AUSTIN)).stations[0].phone, '(512) 555-0111');
  assert.equal(request.options.headers['X-Goog-Api-Key'], 'k');
  const fallback = createPolice({ googleKey: 'k', places: osmPlaces(() => []), fetchImpl: async () => json({}, 403) });
  const result = await fallback.near(AUSTIN);
  assert.equal(result.source, 'OpenStreetMap');
  assert.match(result.note, /403/);
});

test('police numbers are only given for listed countries', () => {
  assert.deepEqual(policeNumbers('US'), { emergency: '911', nonEmergency: null });
  assert.deepEqual(policeNumbers('GB'), { emergency: '999', nonEmergency: '101' });
  assert.deepEqual(policeNumbers('XX'), { emergency: null, nonEmergency: null });
});

test('places: coordinates need no request; one server error is retried; failures are not cached', async () => {
  let calls = 0;
  const places = createPlaces({ spacingMs: 0, fetchImpl: async () => (++calls <= 2 ? json({}, 500) : json([{ display_name: 'Austin', lat: '30.2', lon: '-97.7' }])) });
  assert.deepEqual(await places.search('30.2, -97.7'), [{ name: '30.2, -97.7', lat: 30.2, lon: -97.7 }]);
  assert.equal(calls, 0);
  await assert.rejects(places.search('Austin'), /HTTP 500/);
  assert.equal(calls, 2);
  assert.equal((await places.search('Austin'))[0].lat, 30.2);
});

test('people search addresses', () => {
  assert.equal(peopleSearchUrl('name', { name: ' Jane  Doe ', where: 'Austin, TX' }),
    'https://www.truepeoplesearch.com/results?name=Jane+Doe&citystatezip=Austin%2C+TX');
  assert.equal(peopleSearchUrl('phone', { phone: '+1 (512) 555-0100' }),
    'https://www.truepeoplesearch.com/resultphone?phoneno=%28512%29555-0100');
  assert.match(peopleSearchUrl('address', { street: '1 Main St', where: '78701' }), /resultaddress\?streetaddress=1\+Main\+St&citystatezip=78701/);
  assert.throws(() => peopleSearchUrl('name', { name: 'Jane' }), /first and last/);
  assert.throws(() => peopleSearchUrl('phone', { phone: '123' }), /10-digit/);
});

test('geolocate: sends the image, drops impossible points, reports refusals', async () => {
  const candidate = { place: 'Lisbon', country: 'Portugal', lat: 38.7, lon: -9.1, radius_km: 5, confidence: 'high', evidence: ['tram'] };
  let request;
  let reply = { stop_reason: 'end_turn', parsed_output: { summary: 's', candidates: [candidate, { ...candidate, lat: 400 }], visible_text: [], search_queries: [] } };
  const client = { beta: { messages: { parse: async (body) => { request = body; return reply; } } } };
  const geolocate = createGeolocator({ client });
  const image = { mediaType: 'image/jpeg', data: 'AAAA', hint: 'summer' };
  assert.equal((await geolocate(image)).candidates.length, 1);
  assert.equal(request.messages[0].content[0].source.data, 'AAAA');
  assert.match(request.messages[0].content[1].text, /summer/);
  assert.equal(request.output_config.format.type, 'json_schema');
  reply = { stop_reason: 'refusal', parsed_output: null };
  await assert.rejects(geolocate(image), /declined/);
  await assert.rejects(geolocate({ ...image, mediaType: 'text/html' }), /JPEG/);
  await assert.rejects(createGeolocator({})(image), /API key/);
});

test('keys: encrypted at rest, merged, removable, unknown names ignored', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gov-keys-'));
  const file = path.join(dir, 'keys.bin');
  const flip = (buffer) => Buffer.from(buffer).map((b) => b ^ 0x5a);
  const crypto = { isEncryptionAvailable: () => true, encryptString: (s) => flip(Buffer.from(s)), decryptString: (b) => flip(b).toString() };
  try {
    const store = createKeyStore(file, crypto);
    store.save({ OPENAI_API_KEY: ' secret ', PATH: '/evil' });
    store.save({ CESIUM_ION_TOKEN: 'tok' });
    assert.ok(!readFileSync(file).includes('secret'));
    const reopened = createKeyStore(file, crypto);
    assert.deepEqual(reopened.all(), { OPENAI_API_KEY: 'secret', CESIUM_ION_TOKEN: 'tok' });
    reopened.save({ OPENAI_API_KEY: '' });
    assert.deepEqual(reopened.saved(), { CESIUM_ION_TOKEN: true });
    assert.throws(() => reopened.save({ OPENAI_API_KEY: 'a\nb' }), /valid/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

let server;
before(async () => {
  server = await startServer({ dataDir: tmpdir(), env: { CESIUM_ION_TOKEN: 'browser', ANTHROPIC_API_KEY: 'server-only' } });
});
after(() => server.close());

test('server: other sites and hosts are refused, and server keys stay on the server', async () => {
  const get = (url, site) => fetch(server.url + url, { headers: site ? { 'Sec-Fetch-Site': site } : {} });
  const keys = await get('/gov/runtime-keys.js', 'same-origin');
  const text = await keys.text();
  assert.match(text, /browser/);
  assert.doesNotMatch(text, /server-only/);
  for (const site of ['cross-site', 'same-site', 'none', undefined])
    assert.equal((await get('/gov/runtime-keys.js', site)).status, 403);
  assert.equal((await get('/gov/api/search?q=1,1', 'cross-site')).status, 403);
  assert.equal((await get('/gov/api/police?lat=99&lon=0', 'same-origin')).status, 400);
});

test('server: pages load and paths cannot leave their folder', async () => {
  const page = await fetch(`${server.url}/gov/`);
  assert.match(await page.text(), /<title>\/government only<\/title>/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  for (const attempt of ['/gov/%2e%2e/main.js', '/gov/..%2fkeys.mjs', '/gov/vendor/exifr/..%2f..%2fpackage.json', '/gov/%00'])
    assert.equal((await fetch(server.url + attempt)).status, 404, attempt);
  assert.equal((await fetch(`${server.url}/gov/vendor/tesseract-lang/eng.traineddata.gz`)).status, 200);
});
