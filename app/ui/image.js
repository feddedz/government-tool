import { api, coords, el, link, mapLinks } from './lib.js';
/* global exifr, Tesseract */

const SITES = [
  ['Google Lens', 'https://images.google.com/'],
  ['Bing', 'https://www.bing.com/visualsearch'],
  ['Yandex', 'https://yandex.com/images/'],
  ['TinEye', 'https://tineye.com/'],
];
const findings = document.getElementById('findings');
const preview = document.getElementById('preview');
const drop = document.getElementById('drop');
const estimate = document.getElementById('estimate');
const copyStatus = document.getElementById('copy-status');

let onPlace;
let bitmap = null;
/** Identifies the latest image, so results for an earlier one are dropped. */
let job = 0;
let previewUrl;

export function initImage(options) {
  onPlace = options.onPlace;
  document.getElementById('file').addEventListener('change', (event) => {
    if (event.target.files[0]) load(event.target.files[0]);
    event.target.value = '';
  });
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); drop.click(); }
  });
  // Dropping anywhere works; without this the window would open the file instead.
  document.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('over');
  });
  document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) drop.classList.remove('over'); });
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('over');
    if (!document.getElementById('image').hidden && event.dataTransfer.files[0]) load(event.dataTransfer.files[0]);
  });
  document.addEventListener('paste', (event) => {
    const file = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (file && !document.getElementById('image').hidden) load(file);
  });
  document.getElementById('reverse').append(...SITES.map(([name, url]) =>
    el('button', { onclick: () => reverseSearch(name, url) }, name)));
  estimate.addEventListener('click', runEstimate);
}

function section(title, ...content) {
  return el('section', {}, el('h3', {}, title), ...content);
}

/** A section that shows progress, then its result or what went wrong. */
function pending(title, message, current, work) {
  const node = section(title, el('p', { className: 'fine', role: 'status' }, message));
  Promise.resolve().then(work).then(
    (content) => { if (current === job) node.replaceChildren(el('h3', {}, title), ...[content].flat()); },
    (error) => {
      if (current === job)
        node.replaceChildren(el('h3', {}, title), el('p', { className: 'error' }, error.message));
    },
  );
  return node;
}

async function load(file) {
  const current = ++job;
  let decoded;
  try {
    decoded = await createImageBitmap(file);
  } catch {
    if (current === job)
      findings.replaceChildren(el('p', { className: 'error' },
        `${file.name || 'That file'} could not be opened as an image. Try a JPEG, PNG or WebP copy.`));
    return;
  }
  if (current !== job) return;
  bitmap = decoded;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  preview.src = previewUrl = URL.createObjectURL(file);
  preview.alt = file.name || 'Chosen image';
  preview.hidden = false;
  document.getElementById('drop-text').hidden = true;
  document.getElementById('image-actions').hidden = false;
  copyStatus.textContent = '';
  findings.replaceChildren(
    pending('Location stored in the file', 'Reading metadata…', current, () => gps(file)),
    pending('Text in the picture', 'Reading signs and lettering…', current, readText),
    pending('File details', 'Reading…', current, () => details(file)),
    pending('Edit check', 'Comparing compression…', current, errorLevels),
  );
}

function pointButtons(point) {
  return [
    el('div', { className: 'row wrap' },
      el('button', { onclick: () => onPlace(point) }, 'Cameras and police contact here')),
    mapLinks(point),
  ];
}

async function gps(file) {
  const found = await exifr.gps(file).catch(() => null);
  if (!Number.isFinite(found?.latitude) || !Number.isFinite(found?.longitude))
    return el('p', {}, 'No GPS position. Most sites and messaging apps remove it when a photo is shared.');
  const point = { lat: found.latitude, lon: found.longitude };
  return [el('p', {}, `The camera recorded ${coords(point)}.`), ...pointButtons(point)];
}

async function details(file) {
  const [tags, digest] = await Promise.all([
    exifr.parse(file, { gps: false, xmp: true, iptc: true }).catch(() => null),
    file.arrayBuffer().then((data) => crypto.subtle.digest('SHA-256', data)),
  ]);
  const rows = [
    ['File', file.name || 'Pasted image'],
    ['Size', `${bitmap.width} × ${bitmap.height}, ${(file.size / 1024).toFixed(0)} KB, ${file.type || 'unknown type'}`],
    ['SHA-256', [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')],
  ];
  for (const [name, value] of Object.entries(tags ?? {})) {
    if (value instanceof Date) rows.push([name, value.toLocaleString()]);
    else if (['string', 'number', 'boolean'].includes(typeof value) && value !== '')
      rows.push([name, String(value).slice(0, 300)]);
  }
  return [
    tags ? '' : el('p', {}, 'The file carries no camera metadata.'),
    el('dl', {}, rows.flatMap(([name, value]) => [el('dt', {}, name), el('dd', {}, value)])),
  ];
}

let reader;
async function readText() {
  const canvas = draw(2400);
  reader ??= Tesseract.createWorker('eng', 1, {
    workerPath: '/gov/vendor/tesseract/worker.min.js',
    corePath: '/gov/vendor/tesseract-core',
    langPath: '/gov/vendor/tesseract-lang',
    workerBlobURL: false,
  });
  let result;
  try {
    result = await (await reader).recognize(canvas, {}, { blocks: true });
  } catch (error) {
    reader = undefined;
    throw new Error('The text reader could not start.', { cause: error });
  }
  const lines = (result.data.blocks ?? [])
    .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
    .filter((line) => line.confidence > 60 && /[\p{L}\p{N}]{2}/u.test(line.text))
    .map((line) => line.text.trim());
  if (!lines.length) return el('p', {}, 'No readable Latin-alphabet text found.');
  return [
    el('pre', {}, lines.join('\n')),
    link('Search this text on Google Maps',
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lines.join(' ').slice(0, 200))}`),
  ];
}

function draw(maxSide) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', {
    width: Math.max(1, Math.round(bitmap.width * scale)),
    height: Math.max(1, Math.round(bitmap.height * scale)),
  });
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) =>
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be processed.'))), type, quality));

/** Error level analysis: re-save as JPEG and amplify what changed. */
async function errorLevels() {
  const canvas = draw(1600);
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  const before = context.getImageData(0, 0, width, height);
  context.drawImage(await createImageBitmap(await toBlob(canvas, 'image/jpeg', 0.9)), 0, 0);
  const after = context.getImageData(0, 0, width, height);
  for (let i = 0; i < before.data.length; i += 4)
    for (let c = 0; c < 3; c++)
      after.data[i + c] = Math.min(255, Math.abs(before.data[i + c] - after.data[i + c]) * 18);
  context.putImageData(after, 0, 0);
  canvas.className = 'ela';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Error level map of the image');
  return [
    el('p', {}, 'A pasted-in area can stand out brighter or darker than similar surfaces around it. Sharp edges are always bright, and a re-saved photo shows little, so treat this as a hint, not proof.'),
    canvas,
  ];
}

async function reverseSearch(name, url) {
  try {
    const png = toBlob(draw(1600), 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    copyStatus.textContent = `Image copied. Paste it into ${name}.`;
  } catch {
    copyStatus.textContent = `Could not copy the image. Upload the file on ${name} instead.`;
  }
  window.open(url, '_blank', 'noopener');
}

function runEstimate() {
  if (!bitmap) return;
  const current = job;
  document.getElementById('estimate-result')?.remove();
  estimate.disabled = true;
  const node = pending('Location estimate', 'Studying the scene. This can take a minute or two…', current, async () => {
    try {
      const blob = await toBlob(draw(2000), 'image/jpeg', 0.9);
      const data = await new Promise((resolve, reject) => {
        const file = new FileReader();
        file.onload = () => resolve(file.result.split(',')[1]);
        file.onerror = () => reject(new Error('The image could not be read.'));
        file.readAsDataURL(blob);
      });
      return estimateRows(await api('/geolocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaType: 'image/jpeg', data, hint: document.getElementById('hint').value }),
      }));
    } finally {
      estimate.disabled = false;
    }
  });
  node.id = 'estimate-result';
  findings.prepend(node);
  findings.scrollTop = 0;
}

function estimateRows(answer) {
  return [
    el('p', {}, answer.summary),
    ...answer.candidates.map((c) => el('div', { className: 'candidate' },
      el('strong', {}, `${c.place}, ${c.country}`),
      el('span', { className: 'fine' }, `${c.confidence} confidence · within about ${c.radius_km} km of ${coords(c)}`),
      el('ul', {}, c.evidence.map((clue) => el('li', {}, clue))),
      ...pointButtons(c))),
    answer.visible_text.length ? el('p', {}, `Text seen: ${answer.visible_text.join(' · ')}`) : '',
    answer.search_queries.length
      ? el('p', { className: 'links' }, 'To confirm: ', answer.search_queries.slice(0, 5).map((query) =>
          link(query, `https://www.google.com/search?q=${encodeURIComponent(query)}`)))
      : '',
    el('p', { className: 'fine' }, 'An estimate from visual clues. Check it against Street View before relying on it.'),
  ];
}
