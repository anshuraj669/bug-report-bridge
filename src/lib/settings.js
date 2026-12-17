// Loads admin settings from KVS onto `config`. Every entry point (resolver, action, trigger)
// calls loadSettings() first; the result is cached for 30 s per runtime instance.

import { kvs } from '@forge/kvs';
import { applySettings, validateSettings, config, DEFAULTS } from '../config';

const KEY = 'settings';
const TTL_MS = 30 * 1000;
let loadedAt = 0;

export async function loadSettings(force = false) {
  if (!force && Date.now() - loadedAt < TTL_MS) return config;
  try {
    applySettings(await kvs.get(KEY));
    loadedAt = Date.now();
  } catch (e) {
    console.warn(`Could not load settings, using defaults: ${e.message}`);
  }
  return config;
}

/** Validate and save. Returns { saved, problems }. */
export async function saveSettings(input) {
  const { settings, problems } = validateSettings(input);
  if (problems.length) return { saved: false, problems };
  await kvs.set(KEY, { ...settings, updatedAt: new Date().toISOString() });
  await loadSettings(true);
  return { saved: true, problems: [] };
}

export async function resetSettings() {
  await kvs.delete(KEY);
  await loadSettings(true);
  return { reset: true };
}

/** Current editable settings, for the admin page. */
export async function currentSettings() {
  await loadSettings(true);
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = config[k];
  return out;
}
