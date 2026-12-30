import { fetchJson, UserError } from './net.mjs';

const NOMINATIM = 'https://nominatim.openstreetmap.org';
/** The public instance allows at most one request a second. */
const SPACING_MS = 1100;

/** Place search and reverse lookup on OpenStreetMap's Nominatim. */
export function createPlaces({ fetchImpl = fetch, spacingMs = SPACING_MS } = {}) {
  const cache = new Map();
  let queue = Promise.resolve();

  function request(path) {
    if (cache.has(path)) return cache.get(path);
    const result = queue.then(() =>
      fetchJson('OpenStreetMap', NOMINATIM + path, { retryMs: spacingMs }, fetchImpl),
    );
    queue = result
      .catch(() => {})
      .then(() => new Promise((resolve) => setTimeout(resolve, spacingMs)));
    cache.set(path, result);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    result.catch(() => cache.delete(path));
    return result;
  }

  return {
    async search(query) {
      const text = String(query ?? '').trim().slice(0, 200);
      if (!text) throw new UserError('Type a place to search for.', 400);
      const coordinates = /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/.exec(text);
      if (coordinates && Math.abs(coordinates[1]) <= 90 && Math.abs(coordinates[2]) <= 180) {
        return [{ name: text, lat: Number(coordinates[1]), lon: Number(coordinates[2]) }];
      }
      const params = new URLSearchParams({ q: text, format: 'jsonv2', limit: '6' });
      const rows = await request(`/search?${params}`);
      return rows.map((row) => ({
        name: row.display_name,
        lat: Number(row.lat),
        lon: Number(row.lon),
      }));
    },

    /** Police stations in a box reaching about `km` from the point, with their OSM tags. */
    policeNear({ lat, lon }, km) {
      const up = km / 111;
      const across = Math.min(up / Math.max(Math.cos((lat * Math.PI) / 180), 0.1), 90);
      const params = new URLSearchParams({
        q: '[amenity=police]',
        viewbox: [lon - across, lat + up, lon + across, lat - up].map((n) => n.toFixed(4)).join(),
        bounded: '1',
        format: 'jsonv2',
        addressdetails: '1',
        extratags: '1',
        limit: '40',
      });
      return request(`/search?${params}`);
    },

    async reverse({ lat, lon }) {
      const params = new URLSearchParams({
        lat: lat.toFixed(5),
        lon: lon.toFixed(5),
        format: 'jsonv2',
        zoom: '16',
      });
      const row = await request(`/reverse?${params}`);
      const address = row.address ?? {};
      return {
        name: row.display_name ?? '',
        city:
          address.city ?? address.town ?? address.village ?? address.municipality ??
          address.county ?? '',
        state: address.state ?? '',
        country: address.country ?? '',
        countryCode: (address.country_code ?? '').toUpperCase(),
      };
    },
  };
}
