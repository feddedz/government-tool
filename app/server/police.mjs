import { distanceM, fetchJson } from './net.mjs';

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

/** One non-emergency police number for the whole country, where there is one. */
const NON_EMERGENCY = { GB: '101', NZ: '105', AU: '131 444' };

export const policeNumbers = (countryCode) => ({
  emergency: EMERGENCY[countryCode] ?? null,
  nonEmergency: NON_EMERGENCY[countryCode] ?? null,
});

/** Police stations from Nominatim rows, which carry each place's OpenStreetMap tags. */
export function stationsFromOsm(rows) {
  return rows.map((row) => {
    const tags = row.extratags ?? {};
    const address = row.address ?? {};
    const street = [address.house_number, address.road].filter(Boolean).join(' ');
    return {
      name: row.name || tags.operator || 'Police station',
      phone: tags.phone ?? tags['contact:phone'] ?? '',
      address: [street, address.city ?? address.town ?? address.village].filter(Boolean).join(', '),
      website: tags.website ?? tags['contact:website'] ?? '',
      lat: Number(row.lat),
      lon: Number(row.lon),
    };
  }).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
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
    });
}

/** Police stations near a point: Google Places when a key is set, else OpenStreetMap. */
export function createPolice({ googleKey, places, fetchImpl = fetch } = {}) {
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

  /** Look wider only when nothing close by lists a phone number. */
  async function fromOsm(point) {
    const close = stationsFromOsm(await places.policeNear(point, 9));
    if (close.some((s) => s.phone)) return close;
    return [...close, ...stationsFromOsm(await places.policeNear(point, 30))];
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
        stations: rankStations(await fromOsm(point), point),
      };
      result.note = note;
      cache.set(key, result);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      return result;
    },
  };
}
