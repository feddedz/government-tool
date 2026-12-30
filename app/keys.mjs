import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const KEY_NAMES = [
  'ANTHROPIC_API_KEY', 'GOOGLE_MAPS_API_KEY', 'CESIUM_ION_TOKEN',
  'MAPILLARY_CLIENT_TOKEN', 'OPENAI_API_KEY', 'AISSTREAM_API_KEY',
];

/** Keys in one file, encrypted with the operating system's own key store. */
export function createKeyStore(file, crypto) {
  let keys = {};
  try {
    const stored = JSON.parse(crypto.decryptString(readFileSync(file)));
    keys = Object.fromEntries(Object.entries(stored).filter(([name]) => KEY_NAMES.includes(name)));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Saved keys could not be read:', error.message);
  }
  return {
    all: () => ({ ...keys }),
    saved: () => Object.fromEntries(Object.keys(keys).map((name) => [name, true])),
    /** Merge in values; an empty value removes that key. */
    save(values) {
      if (!crypto.isEncryptionAvailable()) throw new Error('No encrypted storage on this system');
      const next = { ...keys };
      for (const name of KEY_NAMES) {
        if (typeof values?.[name] !== 'string') continue;
        const value = values[name].trim();
        if (/[\r\n\0]/.test(value) || value.length > 1000) throw new Error('Not a valid key');
        if (value) next[name] = value;
        else delete next[name];
      }
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, crypto.encryptString(JSON.stringify(next)), { mode: 0o600 });
      renameSync(`${file}.new`, file);
      keys = next;
    },
  };
}
