import { api, coords, distance, el, googleMap, link, mapLinks } from './lib.js';
/* global L, Hls */

const LIST_LIMIT = 150;
const info = document.getElementById('info');
const listNode = document.getElementById('camera-list');
const statusNode = document.getElementById('camera-status');
const filterInput = document.getElementById('camera-filter');
const resultsNode = document.getElementById('place-results');

let map, clusters, here, openGlobe;
let cameras = [];
let hlsGrant = '';
let selected = null;
let stopFeed = () => {};
/** Identifies the latest selection, so a slow answer never fills a newer one. */
let selection = 0;

export function showCameras(globe) {
  openGlobe = globe;
  if (map) return map.invalidateSize();
  map = L.map('map', { worldCopyJump: true, minZoom: 2 }).setView([30, -20], 2);
  const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap contributors',
  }).addTo(map);
  const satellite = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 19, attribution: 'Imagery © Esri and its suppliers' },
  );
  L.control.layers({ Street: street, Satellite: satellite }, null, { collapsed: false }).addTo(map);
  clusters = L.markerClusterGroup({
    chunkedLoading: true,
    maxClusterRadius: 50,
    iconCreateFunction: (cluster) => {
      const size = 26 + 5 * String(cluster.getChildCount()).length;
      return L.divIcon({
        className: 'cluster', iconSize: [size, size], html: String(cluster.getChildCount()),
      });
    },
  }).addTo(map);
  map.on('click', ({ latlng }) => {
    const point = latlng.wrap();
    showPlace({ lat: point.lat, lon: point.lng }, { move: false });
  });
  map.on('moveend', renderList);
  loadCameras();
}

async function loadCameras() {
  statusNode.textContent = 'Loading public cameras. The first load asks dozens of agencies and can take up to a minute.';
  try {
    const response = await fetch('/api/cctv/sources');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    hlsGrant = payload.hlsGrant ?? '';
    cameras = payload.sources.filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon));
    if (!cameras.length) throw new Error('no feeds answered');
    renderMarkers();
    renderList();
  } catch (error) {
    statusNode.replaceChildren(
      `Could not load cameras (${error.message}). `,
      el('button', { onclick: loadCameras }, 'Try again'),
    );
  }
}

function matching() {
  const words = filterInput.value.toLowerCase().split(/\s+/).filter(Boolean);
  return cameras.filter((c) => {
    const text = `${c.name} ${c.city} ${c.provider}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function renderMarkers() {
  clusters.clearLayers();
  clusters.addLayers(matching().map((camera) =>
    L.marker([camera.lat, camera.lon], {
      title: camera.name,
      icon: L.divIcon({ className: 'cam', iconSize: [16, 16] }),
    }).on('click', () => showPlace(camera, { camera, move: false }))));
}

function renderList() {
  if (!cameras.length) return;
  const bounds = map.getBounds();
  const center = map.getCenter();
  const inView = matching()
    .filter((c) => bounds.contains([c.lat, c.lon]))
    .map((camera) => ({ camera, away: center.distanceTo([camera.lat, camera.lon]) }))
    .sort((a, b) => a.away - b.away);
  statusNode.textContent = inView.length
    ? `${inView.length.toLocaleString()} of ${cameras.length.toLocaleString()} cameras in view` +
      (inView.length > LIST_LIMIT ? `, nearest ${LIST_LIMIT} listed` : '')
    : 'No cameras in this view. Zoom out, move the map, or clear the filter.';
  listNode.replaceChildren(...inView.slice(0, LIST_LIMIT).map(({ camera }) =>
    el('li', {}, el('button', {
      'aria-current': camera === selected ? 'true' : null,
      onclick: () => showPlace(camera, { camera }),
    }, camera.name, el('small', {}, [camera.city, camera.provider].filter(Boolean).join(' · '))))));
}

let filterTimer;
filterInput.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    if (!cameras.length) return;
    renderMarkers();
    const found = matching();
    if (filterInput.value.trim() && found.length)
      map.fitBounds(found.map((c) => [c.lat, c.lon]), { maxZoom: 13, padding: [40, 40] });
    renderList();
  }, 250);
});

document.getElementById('place-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  resultsNode.replaceChildren(el('li', { className: 'fine' }, 'Searching…'));
  try {
    const query = document.getElementById('place-input').value;
    const { results } = await api(`/search?q=${encodeURIComponent(query)}`);
    if (results.length === 1) {
      resultsNode.replaceChildren();
      return showPlace(results[0]);
    }
    resultsNode.replaceChildren(...(results.length
      ? results.map((place) => el('li', {}, el('button', {
          onclick: () => { resultsNode.replaceChildren(); showPlace(place); },
        }, place.name)))
      : [el('li', { className: 'fine' }, 'No place found. Check the spelling or add a country.')]));
  } catch (error) {
    resultsNode.replaceChildren(el('li', { className: 'error' }, error.message));
  }
});

/** Show everything known about a point, and the camera there when one is chosen. */
export function showPlace(point, { camera = null, move = true } = {}) {
  const current = ++selection;
  const isCurrent = () => current === selection;
  stopFeed();
  stopFeed = () => {};
  selected = camera;
  here ??= L.marker([0, 0], { icon: L.divIcon({ className: 'here', iconSize: [20, 20] }), interactive: false });
  here.setLatLng([point.lat, point.lon]).addTo(map);
  if (move) map.setView([point.lat, point.lon], Math.max(map.getZoom(), 13));
  renderList();

  const place = el('p', {}, 'Looking up the address…');
  const police = el('section', {}, el('h3', {}, 'Police contact'), el('p', { className: 'fine' }, 'Looking up stations…'));
  info.replaceChildren(
    el('h2', {}, camera?.name ?? 'Selected area'),
    camera ? feed(camera) : '',
    el('section', {}, place, el('p', { className: 'fine' }, coords(point))),
    police,
    el('section', {}, el('h3', {}, 'Google Maps'), googleMap(point), mapLinks(point),
      el('button', { onclick: () => openGlobe(point) }, 'Show on globe')),
    camera ? '' : nearby(point),
    camera ? source(camera) : '',
  );
  info.scrollTop = 0;

  const query = `?lat=${point.lat}&lon=${point.lon}`;
  const placeRequest = api(`/place${query}`);
  placeRequest.then(
    (result) => { if (isCurrent()) place.textContent = result.name || 'No address at this point.'; },
    (error) => { if (isCurrent()) place.replaceChildren(el('span', { className: 'error' }, error.message)); },
  );
  Promise.allSettled([api(`/police${query}`), placeRequest]).then(([stations, area]) => {
    if (isCurrent()) police.replaceChildren(...policeRows(stations, area.value));
  });
}

function policeRows(result, area) {
  const where = [area?.city, area?.state, area?.country].filter(Boolean).join(', ');
  const search = link('Look up the non-emergency number on Google',
    `https://www.google.com/search?q=${encodeURIComponent(`${where} police non-emergency phone number`)}`);
  const rows = [el('h3', {}, 'Police contact')];
  if (area?.emergency)
    rows.push(el('p', {}, 'Emergency in ', area.country, ': ', el('strong', {}, area.emergency)));
  if (area?.nonEmergency)
    rows.push(el('p', {}, 'Not an emergency: ', el('strong', {}, area.nonEmergency)));
  if (result.status === 'rejected')
    return [...rows, el('p', { className: 'error' }, result.reason.message), where ? search : ''];

  const { stations, source: from, note } = result.value;
  if (note) rows.push(el('p', { className: 'error' }, note));
  // Always the nearest station, then the nearest ones that list a number.
  const withPhone = stations.filter((s) => s.phone);
  const shown = new Set([...stations.slice(0, 1), ...withPhone.slice(0, 2)]);
  for (const station of shown) {
    rows.push(el('div', { className: 'station' },
      station.phone ? el('span', { className: 'phone' }, station.phone) : '',
      el('span', {}, station.name, station.phone ? '' : ' (no number listed)'),
      el('span', { className: 'fine' },
        [distance(station.distanceM) + ' away', station.address].filter(Boolean).join(' · ')),
      station.website ? link('Website', station.website) : ''));
  }
  if (!stations.length) rows.push(el('p', {}, 'No police station is listed within 30 km.'));
  else if (!withPhone.length) rows.push(el('p', {}, 'No station within 30 km has a phone number listed.'));
  rows.push(el('p', { className: 'fine' },
    `Listed on ${from}. A station nearby may not be the one that covers this address.`));
  if (where) rows.push(search);
  return rows;
}

function nearby(point) {
  const origin = L.latLng(point.lat, point.lon);
  const near = cameras
    .map((camera) => ({ camera, away: origin.distanceTo([camera.lat, camera.lon]) }))
    .sort((a, b) => a.away - b.away)
    .slice(0, 5);
  if (!near.length) return '';
  return el('section', {}, el('h3', {}, 'Nearest public cameras'),
    el('ul', { className: 'plain rows' }, near.map(({ camera, away }) =>
      el('li', {}, el('button', { onclick: () => showPlace(camera, { camera }) },
        camera.name, el('small', {}, `${distance(away)} away · ${camera.provider}`))))));
}

function source(camera) {
  return el('section', {}, el('h3', {}, 'Source'),
    el('p', {}, camera.provider || 'Unknown operator'),
    camera.license ? el('p', { className: 'fine' }, camera.license) : '',
    camera.sourceUrl ? link('Operator page', camera.sourceUrl) : '');
}

/** The camera's picture or stream, through the engine's proxy for registered feeds. */
function feed(camera) {
  const id = encodeURIComponent(camera.id);
  const caption = el('figcaption', {}, 'Connecting…');
  const type = camera.feedType;

  if (['hls', 'mp4', 'webm'].includes(type)) {
    const lease = crypto.randomUUID();
    const url = `/api/cctv/media/${id}?grant=${encodeURIComponent(hlsGrant)}&lease=${lease}`;
    const video = el('video', { muted: true, autoplay: true, controls: true, playsInline: true });
    const failed = () => { caption.textContent = 'The live stream is not available right now.'; };
    video.addEventListener('playing', () => { caption.textContent = 'Live video'; });
    let player;
    if (type === 'hls') {
      player = new Hls();
      player.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) failed(); });
      player.loadSource(url);
      player.attachMedia(video);
    } else {
      video.addEventListener('error', failed);
      video.src = url;
    }
    stopFeed = () => {
      player?.destroy();
      video.removeAttribute('src');
      video.load();
      if (type === 'hls') fetch(url, { method: 'DELETE' }).catch(() => {});
    };
    return el('figure', { className: 'feed' }, video, caption);
  }

  const image = el('img', { alt: `View from ${camera.name}` });
  if (type === 'mjpeg') {
    image.addEventListener('load', () => { caption.textContent = 'Live video'; });
    image.addEventListener('error', () => { caption.textContent = 'The live stream is not available right now.'; });
    image.src = `/api/cctv/media/${id}`;
    stopFeed = () => { image.src = ''; };
    return el('figure', { className: 'feed' }, image, caption);
  }

  image.hidden = true;
  const every = Math.max(10_000, camera.frameRefreshMs || 15_000);
  let objectUrl, timer;
  let stopped = false;
  const refresh = async () => {
    try {
      const response = await fetch(`/api/cctv/frame/${id}?ts=${Math.floor(Date.now() / every)}`);
      if (!response.ok) throw new Error();
      // The proxy answers with a drawn placeholder when the operator's feed is down.
      const live = response.headers.get('X-CCTV-Source') === 'upstream-image';
      const blob = await response.blob();
      if (stopped) return;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      image.hidden = !live;
      if (live) image.src = objectUrl = URL.createObjectURL(blob);
      caption.textContent = live
        ? `Still picture, checked ${new Date().toLocaleTimeString()}, again every ${Math.round(every / 1000)} s`
        : "This camera's feed is not answering right now.";
    } catch {
      if (!stopped) caption.textContent = "This camera's feed is not answering right now.";
    }
    if (!stopped) timer = setTimeout(refresh, every);
  };
  refresh();
  stopFeed = () => {
    stopped = true;
    clearTimeout(timer);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
  return el('figure', { className: 'feed' }, image, caption);
}
