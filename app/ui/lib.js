/** Build an element. Strings become text, so data from the network is never markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== ''));
  return node;
}

export async function api(path, options) {
  const response = await fetch(`/gov/api${path}`, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `The app answered HTTP ${response.status}.`);
  return body;
}

/** A link that opens in the system browser; only web addresses are accepted. */
export function link(text, url) {
  return /^https?:\/\//i.test(url) ? el('a', { href: url, target: '_blank', rel: 'noopener' }, text) : text;
}

export const coords = ({ lat, lon }) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

export function distance(metres) {
  return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

export function mapLinks(point) {
  const at = `${point.lat},${point.lon}`;
  return el('p', { className: 'links' },
    link('Open in Google Maps', `https://www.google.com/maps/search/?api=1&query=${at}`),
    link('Street View', `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${at}`));
}

export function googleMap(point, zoom = 15) {
  return el('iframe', {
    className: 'gmap',
    title: 'Google Maps view of this area',
    src: `https://www.google.com/maps?q=${point.lat},${point.lon}&z=${zoom}&output=embed`,
    referrerPolicy: 'no-referrer',
  });
}
