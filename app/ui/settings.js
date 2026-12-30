import { el } from './lib.js';

const FIELDS = [
  ['ANTHROPIC_API_KEY', 'Anthropic API key', 'Estimates where a photo was taken from the scene.'],
  ['GOOGLE_MAPS_API_KEY', 'Google Maps API key', 'Photorealistic 3D globe. Also finds police phone numbers when Places API (New) is enabled for it.'],
  ['CESIUM_ION_TOKEN', 'Cesium ion token', 'Another way to get the 3D globe; free for personal use.'],
  ['MAPILLARY_CLIENT_TOKEN', 'Mapillary token', 'Street-level photos on the globe.'],
  ['OPENAI_API_KEY', 'OpenAI API key', "Voice control on the globe."],
  ['AISSTREAM_API_KEY', 'AISStream API key', 'Live ships on the globe.'],
];

export async function initSettings() {
  const form = document.getElementById('keys');
  const status = document.getElementById('keys-status');
  if (!window.gov) {
    status.textContent = 'Keys can be saved in the desktop app. Here, set them as environment variables.';
    return;
  }
  const render = (saved) => form.replaceChildren(
    ...FIELDS.map(([name, label, help]) => el('div', { className: 'stack' },
      el('label', {}, `${label}${saved[name] ? ' (saved)' : ''}`,
        el('input', {
          name, type: 'password', autocomplete: 'off', spellcheck: false,
          placeholder: saved[name] ? 'Leave empty to keep the saved key' : '',
        })),
      el('span', { className: 'fine' }, help),
      saved[name] ? el('button', {
        type: 'button', style: 'justify-self:start', onclick: () => save({ [name]: '' }),
      }, `Remove ${label}`) : '')),
    el('button', { className: 'primary', style: 'justify-self:start' }, 'Save keys'),
  );
  async function save(values) {
    status.textContent = 'Saving. The window reloads when the new keys are active…';
    try {
      await window.gov.saveKeys(values);
    } catch {
      status.textContent = 'The keys could not be saved.';
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].filter(([, value]) => value.trim()));
    if (Object.keys(values).length) save(values);
    else status.textContent = 'Paste a key first.';
  });
  render(await window.gov.savedKeys());
}
