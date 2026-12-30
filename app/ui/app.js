import { showCameras, showPlace } from './cameras.js';
import { initImage } from './image.js';
import { initPeople } from './people.js';
import { initSettings } from './settings.js';
import { el } from './lib.js';

const tabs = [...document.querySelectorAll('[role=tab]')];

export function openTab(name) {
  for (const tab of tabs) {
    const active = tab.id === `tab-${name}`;
    tab.setAttribute('aria-selected', active);
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (name === 'globe') showGlobe();
  if (name === 'cameras') showCameras(showGlobe);
}

/** Load the globe on first use; later calls only move it. */
function showGlobe(point) {
  const host = document.getElementById('globe');
  let frame = host.querySelector('iframe');
  if (frame && !point) return;
  const view = point ? `#lat=${point.lat}&lon=${point.lon}&alt=1500&heading=0&pitch=-90` : '';
  // A new query makes the engine start at the given view rather than ignore it.
  const src = `/${point ? `?at=${Date.now()}` : ''}${view}`;
  if (frame) frame.src = src;
  else {
    frame = el('iframe', { title: "God's Eye View globe", src, allow: 'fullscreen; microphone; autoplay' });
    host.append(frame);
  }
  if (point) openTab('globe');
}

for (const tab of tabs) {
  tab.addEventListener('click', () => openTab(tab.id.slice(4)));
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
    next.focus();
    openTab(next.id.slice(4));
  });
}

initImage({ onPlace: (point) => { openTab('cameras'); showPlace(point); } });
initPeople();
initSettings();
openTab('cameras');
