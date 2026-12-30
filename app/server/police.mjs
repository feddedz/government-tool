import { distanceM, fetchJson } from './net.mjs';

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const PLACES_URL = 'https://places.googleapis.com/v1/places:searchNearby';

/** The number that reaches the police in an emergency, by country. */
const EMERGENCY = {
  US: '911', CA: '911', MX: '911', GB: '999', IE: '112', AU: '000', NZ: '111',
  JP: '110', KR: '112', CN: '110', HK: '999', SG: '999', IN: '112', BR: '190',
  ZA: '10111', IL: '100', CH: '117', NO: '112', IS: '112', TR: '112',
};
for (const code of (
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IT LV LT LU MT NL PL PT RO SK SI ES SE'
).split(' ')) EMERGENCY[code] = '112';

export const emergencyNumber = (countryCode) => EMERGENCY[countryCode] ?? null;

/** Police stations from an Overpass answer; tags follow the OSM `amenity=police` schema. */
export function stationsFromOverpass(payload) {
  return (payload.elements ?? []).flatMap((element) => {
    const lat = element.lat ?? element.center?.lat;
    const lon = element.lon ?? element.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const tags = element.tags ?? {};
    const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
    return [{
      name: tags.name ?? tags.operator ?? 'Police station',
      phone: tags.phone ?? tags['contact:phone'] ?? '',
      address: [street, tags['addr:city']].filter(Boolean).join(', '),
      website: tags.website ?? tags['contact:website'] ?? '',
      lat,
      lon,
    }];
  });
}

export function stationsFromGoogle(payload) {
  return (payload.places ?? []).map((place) => ({
    name: place.displayName?.text ?? 'Police station',
    phone: place.nationalPhoneNumber ?? place.internationalPhoneNumber ?? '',
    address: place.formattedAddress ?? '',
    website: place.websiteUri ?? '',
    lat: place.location?.latitude,
    lon: place.location?.longitude,
  })).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
}

/** Nearest first, one row per station, with its distance. */
export function rankStations(stations, point) {
  const seen = new Set();
  return stations
    .map((station) => ({ ...station, distanceM: Math.round(distanceM(point, station)) }))
    .sort((a, b) => a.distanceM - b.distanceM)
    .filter((station) => {
      // A station is often mapped as both a building and a point.
      const key = `${station.name}|${station.phone}|${station.lat.toFixed(3)}|${station.lon.toFixed(3)}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, 8);
}

/** Police stations near a point: Google Places when a key is set, else OpenStreetMap. */
export function createPolice({ googleKey, fetchImpl = fetch } = {}) {
  const cache = new Map();

  async function fromGoogle(point) {
    const payload = await fetchJson('Google Places', PLACES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleKey,
        'X-Goog-FieldMask': [
          'displayName', 'formattedAddress', 'nationalPhoneNumber',
          'internationalPhoneNumber', 'location', 'websiteUri',
        ].map((field) => `places.${field}`).join(','),
      },
      body: JSON.stringify({
        includedTypes: ['police'],
        maxResultCount: 8,
        rankPreference: 'DISTANCE',
        locationRestriction: {
          circle: { center: { latitude: point.lat, longitude: point.lon }, radius: 30_000 },
        },
      }),
    }, fetchImpl);
    return stationsFromGoogle(payload);
  }

  async function fromOverpass(point) {
    for (const radius of [8_000, 40_000]) {
      const query =
        `[out:json][timeout:20];nwr["amenity"="police"]` +
        `(around:${radius},${point.lat.toFixed(5)},${point.lon.toFixed(5)});out tags center 80;`;
      const payload = await fetchJson('OpenStreetMap (Overpass)', OVERPASS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }).toString(),
        timeoutMs: 25_000,
      }, fetchImpl);
      const stations = stationsFromOverpass(payload);
      if (stations.some((s) => s.phone) || radius === 40_000) return stations;
    }
    return [];
  }

  return {
    async near(point) {
      const key = `${point.lat.toFixed(3)},${point.lon.toFixed(3)}`;
      if (cache.has(key)) return cache.get(key);
      let result;
      let note = '';
      if (googleKey) {
        try {
          result = { source: 'Google Places', stations: rankStations(await fromGoogle(point), point) };
        } catch (error) {
          note = `${error.message} Showing OpenStreetMap results instead.`;
        }
      }
      result ??= {
        source: 'OpenStreetMap',
        stations: rankStations(await fromOverpass(point), point),
      };
      result.note = note;
      cache.set(key, result);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      return result;
    },
  };
}
