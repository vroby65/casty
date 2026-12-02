// Configuration
// Customizable via ~/.casty/config.json (falls back to defaults)

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { findChrome } from './chrome.js';

// Safely load and parse a JSON file (returns fallback on parse error or missing file)
export function loadJsonFile(filePath, fallback) {
  try { return JSON.parse(readFileSync(filePath, 'utf8')); }
  catch { return fallback; }
}

// Read the latest file before updating it and publish only a complete JSON document.
export function updateJsonFile(filePath, fallback, update) {
  let original;
  let target = filePath;
  try {
    target = realpathSync(filePath);
    original = JSON.parse(readFileSync(target, 'utf8'));
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    original = fallback;
  }
  const updated = update(original);
  if (updated === original) return false;

  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(updated, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, target);
  } finally { rmSync(temporary, { force: true }); }
  return true;
}

const configPath = join(homedir(), '.casty', 'config.json');

// Detect system locale (e.g. "en-US", "ja", "zh-CN")
function detectLocale() {
  // Environment variables first (Intl may lack ICU data and return en-US)
  const env = process.env.LANG || process.env.LC_ALL || process.env.LC_MESSAGES || '';
  const m = env.match(/^([a-z]{2})(?:[_-]([A-Z]{2}))?/);
  if (m) return m[2] ? `${m[1]}-${m[2]}` : m[1];
  // Fallback to Intl API
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (locale) return locale;
  } catch {}
  return 'en-US';
}

const DEFAULTS = {
  headlessShellPath: '', // Explicit external headless shell; empty uses the managed download
  homeUrl: 'https://github.com/vroby65/casty',
  searchUrl: 'https://www.google.com/search?q=',
  transport: 'auto', // 'auto' | 'file' | 'inline'
  format: 'auto',    // 'auto' | 'png' | 'jpeg'
  mouseMode: 1003,   // Track pointer motion as well as button presses
  media: false,      // Enable camera/mic via ffmpeg for WebRTC (requires ffmpeg)
  language: detectLocale(), // System locale (override: "en-US", "ja", etc.)
};

let _cache = null;

export const PREFERENCES = [
  { key: 'homeUrl', label: 'Home page', live: true },
  { key: 'searchUrl', label: 'Search URL', live: true },
  { key: 'language', label: 'Language' },
  { key: 'transport', label: 'Image transport', choices: [['auto', 'Automatic'], ['file', 'File'], ['inline', 'Inline']] },
  { key: 'format', label: 'Image format', choices: [['auto', 'Automatic'], ['png', 'PNG'], ['jpeg', 'JPEG (bcon only)']] },
  { key: 'mouseMode', label: 'Mouse tracking', choices: [[1003, 'Hover and drag'], [1002, 'Drag only']] },
  { key: 'media', label: 'Camera and microphone', choices: [[false, 'Off'], [true, 'On']] },
  { key: 'headlessShellPath', label: 'Headless shell path' },
];

export function readPreferences() {
  return { ...DEFAULTS, ...loadJsonFile(configPath, {}) };
}

export function loadConfig() {
  if (!_cache) _cache = readPreferences();
  return _cache;
}

export function savePreference(setting, value) {
  const { key, choices, live } = setting;
  if (choices) {
    if (!choices.some(([option]) => option === value)) throw new Error('Choose a listed value');
  } else if (key === 'homeUrl' || key === 'searchUrl') {
    const protocols = key === 'homeUrl' ? ['http:', 'https:', 'file:', 'about:'] : ['http:', 'https:'];
    let url;
    try { url = new URL(value); } catch { throw new Error('Enter a complete URL'); }
    if (!protocols.includes(url.protocol)) throw new Error('Unsupported URL scheme');
  } else if (key === 'language') {
    if (!value) throw new Error('Enter a language code, such as it-IT');
    try { value = Intl.getCanonicalLocales(value)[0]; }
    catch { throw new Error('Enter a language code, such as it-IT'); }
  } else if (key === 'headlessShellPath' && value) {
    try { findChrome(value); } catch { throw new Error('Enter the path to an executable headless shell'); }
  }
  updateJsonFile(configPath, {}, config => {
    if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error('Invalid config.json');
    return config[key] === value ? config : { ...config, [key]: value };
  });
  if (live) loadConfig()[key] = value;
}
