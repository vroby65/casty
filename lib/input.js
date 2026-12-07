// Input event handling
// Receives keyboard/mouse events via stdin raw mode and forwards them to Chrome via CDP

import { toKeyName } from './keys.js';
import { toURL, UrlBar } from './urlbar.js';
import { HintMode } from './hints.js';
import { loadConfig, PREFERENCES, readPreferences, savePreference } from './config.js';
import { addBookmark, loadBookmarks, removeBookmark } from './bookmarks.js';
import { mouseTraceFile, traceMouse } from './trace.js';

// SGR mouse button codes
const MOUSE_BTN_LEFT    = 0;
const MOUSE_BTN_MOTION  = 35;  // Motion without button (mode 1003)
const MOUSE_BUTTONS = [
  { name: 'left', mask: 1 },
  { name: 'middle', mask: 4 },
  { name: 'right', mask: 2 },
];
const MOUSE_SCROLL_UP   = 64;
const MOUSE_SCROLL_DOWN = 65;
const SCROLL_DELTA      = 100; // px

// OSC 52 clipboard response timeout
const CLIPBOARD_TIMEOUT = 1000; // ms

// Status message display duration
const STATUS_DISPLAY_MS = 2000;

const BROWSER_MENU = [
  { label: 'New tab', action: 'tab_new', shortcut: 'Ctrl+T' },
  { label: 'Close tab', action: 'tab_close', shortcut: 'Ctrl+W' },
  { label: 'History ›', action: 'history' },
  { label: 'Downloads ›', action: 'downloads' },
  { label: 'Bookmarks ›', action: 'bookmarks' },
  { label: 'Find in page', action: 'find', shortcut: 'Ctrl+F' },
  { label: 'Copy', action: 'copy', shortcut: 'Alt+C' },
  { label: 'Paste', action: 'paste', shortcut: 'Ctrl+V' },
  { label: 'Reload', action: 'reload', shortcut: 'Ctrl+R' },
  { label: 'Reload without cache', action: 'hard_reload', shortcut: 'Shift+F5' },
  { label: 'Home', action: 'home', shortcut: 'Alt+Home' },
  { label: 'Preferences ›', action: 'preferences' },
  { label: 'Exit', action: 'quit', shortcut: 'Ctrl+Q' },
];
const BACK_TO_MENU = { label: '‹ Main menu', action: 'menu' };

// 1003 reports motion without a pressed button, which browser hover requires.
// Override via config.json: "mouseMode": 1002 or 1003
const TERM_PROGRAM = (process.env.TERM_PROGRAM || '').toLowerCase();
const PIXEL_MOUSE = TERM_PROGRAM === 'ghostty' && !process.env.TMUX;

function detectMouseMode() {
  const config = loadConfig();
  return Number(config.mouseMode) === 1002 ? 1002 : 1003;
}

export const mouseMode = detectMouseMode();
export const mouseFormat = PIXEL_MOUSE ? 'pixels' : 'cells';

// Enable mouse events (SGR 1006 format)
export function enableMouse() {
  traceMouse('mouse-mode', { tracking: mouseMode, format: mouseFormat, termProgram: TERM_PROGRAM, tmux: !!process.env.TMUX });
  process.stdout.write(`\x1b[?${mouseMode}h\x1b[?1006h${PIXEL_MOUSE ? '\x1b[?1016h' : ''}`);
}

// Disable mouse events
export function disableMouse() {
  process.stdout.write(`\x1b[?${mouseMode}l\x1b[?1006l${PIXEL_MOUSE ? '\x1b[?1016l' : ''}`);
}

// Aim at the terminal cell centre, expressed in viewport CSS pixels.
export function cellToPixel(col, row, cellWidth, cellHeight, zoom = 1, toolbarRows = 1) {
  return {
    x: (col - 0.5) * cellWidth / zoom,
    y: (row - toolbarRows - 0.5) * cellHeight / zoom,
  };
}

// SGR-pixel coordinates are relative to the terminal grid, including the URL bar.
export function pixelToViewport(x, y, cellHeight, zoom = 1, toolbarRows = 1) {
  return { x: x / zoom, y: (y - toolbarRows * cellHeight) / zoom };
}

// Send mouse event via CDP
async function dispatchMouse(client, type, x, y, button = 'left', clickCount = 0, buttons = 0) {
  traceMouse('pointer-send', { type, x, y, button, buttons });
  try {
    await client.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount, buttons });
    traceMouse('pointer-done', { type });
  } catch (err) {
    traceMouse('pointer-error', { type, message: err.message });
    throw err;
  }
}

// Send scroll event via CDP
async function dispatchScroll(client, x, y, deltaX, deltaY) {
  traceMouse('pointer-send', { type: 'mouseWheel', x, y, deltaX, deltaY });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });
  traceMouse('pointer-done', { type: 'mouseWheel' });
}

// CDP modifiers bitmask: Alt=1, Ctrl=2, Meta=4, Shift=8
function modifierBits({ alt = false, ctrl = false, meta = false, shift = false } = {}) {
  return (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
}

// Send key event via CDP
async function dispatchKey(client, { key, code, keyCode, text, modifiers = 0 }) {
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
  await client.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  if (text) {
    await client.send('Input.dispatchKeyEvent', { type: 'char', text, key, code, modifiers });
  }
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

// ── Key mapping (terminal escape sequences → CDP key info) ──

const SPECIAL_KEYS = {
  '\x1b[A':  { key: 'ArrowUp',    code: 'ArrowUp',    keyCode: 38 },
  '\x1b[B':  { key: 'ArrowDown',  code: 'ArrowDown',  keyCode: 40 },
  '\x1b[C':  { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  '\x1b[D':  { key: 'ArrowLeft',  code: 'ArrowLeft',  keyCode: 37 },
  '\x1b[H':  { key: 'Home',       code: 'Home',       keyCode: 36 },
  '\x1b[F':  { key: 'End',        code: 'End',        keyCode: 35 },
  '\x1b[5~': { key: 'PageUp',     code: 'PageUp',     keyCode: 33 },
  '\x1b[6~': { key: 'PageDown',   code: 'PageDown',   keyCode: 34 },
  '\x1b[3~': { key: 'Delete',     code: 'Delete',     keyCode: 46 },
  '\x7f':    { key: 'Backspace',  code: 'Backspace',  keyCode: 8,  text: '\x08' },
  '\x08':    { key: 'Backspace',  code: 'Backspace',  keyCode: 8,  text: '\x08' },
  '\r':      { key: 'Enter',      code: 'Enter',      keyCode: 13, text: '\r' },
  '\n':      { key: 'Enter',      code: 'Enter',      keyCode: 13, text: '\r' },
  '\t':      { key: 'Tab',        code: 'Tab',        keyCode: 9,  text: '\t' },
  '\x1b':    { key: 'Escape',     code: 'Escape',     keyCode: 27 },
  ' ':       { key: ' ',          code: 'Space',      keyCode: 32, text: ' ' },
  '\x1bOP':   { key: 'F1',  code: 'F1',  keyCode: 112 },
  '\x1bOQ':   { key: 'F2',  code: 'F2',  keyCode: 113 },
  '\x1bOR':   { key: 'F3',  code: 'F3',  keyCode: 114 },
  '\x1bOS':   { key: 'F4',  code: 'F4',  keyCode: 115 },
  '\x1b[15~': { key: 'F5',  code: 'F5',  keyCode: 116 },
  '\x1b[17~': { key: 'F6',  code: 'F6',  keyCode: 117 },
  '\x1b[18~': { key: 'F7',  code: 'F7',  keyCode: 118 },
  '\x1b[19~': { key: 'F8',  code: 'F8',  keyCode: 119 },
  '\x1b[20~': { key: 'F9',  code: 'F9',  keyCode: 120 },
  '\x1b[21~': { key: 'F10', code: 'F10', keyCode: 121 },
  '\x1b[23~': { key: 'F11', code: 'F11', keyCode: 122 },
  '\x1b[24~': { key: 'F12', code: 'F12', keyCode: 123 },
};

// Ctrl+Key (0x01-0x1A) → exclude collisions with Backspace/Tab/Enter
const CTRL_KEYS = {};
const CTRL_EXCLUDE = new Set([2, 7, 8, 12]); // C, H(BS), I(Tab), M(Enter)
for (let i = 0; i < 26; i++) {
  if (CTRL_EXCLUDE.has(i)) continue;
  const char = String.fromCharCode(i + 1);
  const letter = String.fromCharCode(i + 97);
  const upper = letter.toUpperCase();
  CTRL_KEYS[char] = {
    key: letter,
    code: `Key${upper}`,
    keyCode: upper.charCodeAt(0),
    modifiers: modifierBits({ ctrl: true }),
  };
}

// Base key info for modifier+key combinations
const MOD_SUFFIX = {
  'A': { key: 'ArrowUp',    code: 'ArrowUp',    keyCode: 38 },
  'B': { key: 'ArrowDown',  code: 'ArrowDown',  keyCode: 40 },
  'C': { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  'D': { key: 'ArrowLeft',  code: 'ArrowLeft',  keyCode: 37 },
  'H': { key: 'Home',       code: 'Home',       keyCode: 36 },
  'F': { key: 'End',        code: 'End',        keyCode: 35 },
};

const MOD_TILDE = {
  '3':  { key: 'Delete',   code: 'Delete',   keyCode: 46 },
  '5':  { key: 'PageUp',   code: 'PageUp',   keyCode: 33 },
  '6':  { key: 'PageDown', code: 'PageDown',  keyCode: 34 },
  '15': { key: 'F5',  code: 'F5',  keyCode: 116 },
  '17': { key: 'F6',  code: 'F6',  keyCode: 117 },
  '18': { key: 'F7',  code: 'F7',  keyCode: 118 },
  '19': { key: 'F8',  code: 'F8',  keyCode: 119 },
  '20': { key: 'F9',  code: 'F9',  keyCode: 120 },
  '21': { key: 'F10', code: 'F10', keyCode: 121 },
  '23': { key: 'F11', code: 'F11', keyCode: 122 },
  '24': { key: 'F12', code: 'F12', keyCode: 123 },
};

// macOS Option+char → base char map (US keyboard layout)
const MAC_OPTION_MAP = {
  'å': 'a', '∫': 'b', 'ç': 'c', '∂': 'd',
  'ƒ': 'f', '©': 'g', '˙': 'h', '∆': 'j',
  '˚': 'k', '¬': 'l', 'µ': 'm', 'ø': 'o',
  'π': 'p', 'œ': 'q', '®': 'r', 'ß': 's', '†': 't',
  '√': 'v', '∑': 'w', '≈': 'x', '¥': 'y', 'Ω': 'z',
};

function modBitsFromParam(p) {
  const n = p - 1;
  return modifierBits({ shift: !!(n & 1), alt: !!(n & 2), ctrl: !!(n & 4) });
}

// Pre-compiled regexes for parseInput (hot path)
const RE_MOD_ARROW = /^\x1b\[1;(\d+)([A-H])$/;
const RE_MOD_TILDE = /^\x1b\[(\d+);(\d+)~$/;
const RE_SGR_REPORT = /^\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])$/;

// Parse escape sequence into key info (with modifiers)
function parseInput(str) {
  // Exact match for special keys
  const special = SPECIAL_KEYS[str];
  if (special) return { ...special, modifiers: 0 };

  // Ctrl+Key (0x01-0x1A)
  if (str.length === 1 && CTRL_KEYS[str]) return CTRL_KEYS[str];

  // Modified arrows: ESC [ 1 ; <mod> <A-H>
  let m = str.match(RE_MOD_ARROW);
  if (m) {
    const info = MOD_SUFFIX[m[2]];
    if (info) return { ...info, modifiers: modBitsFromParam(parseInt(m[1], 10)) };
  }

  // Modified special keys: ESC [ <num> ; <mod> ~
  m = str.match(RE_MOD_TILDE);
  if (m) {
    const info = MOD_TILDE[m[1]];
    if (info) return { ...info, modifiers: modBitsFromParam(parseInt(m[2], 10)) };
  }

  // Alt+char: ESC + single char (not ESC [ or ESC O sequences)
  if (str.length === 2 && str[0] === '\x1b' && str[1] !== '[' && str[1] !== 'O') {
    const ch = str[1];
    return {
      key: ch,
      code: `Key${ch.toUpperCase()}`,
      keyCode: ch.toUpperCase().charCodeAt(0),
      modifiers: modifierBits({ alt: true }),
    };
  }

  // macOS Option+char: arrives as Unicode char → convert to alt+char
  if (str.length === 1 && MAC_OPTION_MAP[str]) {
    const ch = MAC_OPTION_MAP[str];
    return {
      key: ch,
      code: `Key${ch.toUpperCase()}`,
      keyCode: ch.toUpperCase().charCodeAt(0),
      modifiers: modifierBits({ alt: true }),
    };
  }

  // Normal characters
  if (!str.startsWith('\x1b') && str.length >= 1) return 'text';

  return undefined;
}

// ── OSC 52 clipboard ──

// Write to clipboard via OSC 52
function clipboardWrite(text) {
  const b64 = Buffer.from(text).toString('base64');
  process.stdout.write(`\x1b]52;c;${b64}\x07`);
}

// Read from clipboard via OSC 52
function clipboardRead() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  const timeout = setTimeout(() => {
    process.stdin.removeListener('data', onData);
    resolve(null);
  }, CLIPBOARD_TIMEOUT);

  let buf = '';
  const onData = (data) => {
    buf += data.toString();
    // OSC 52 response: ESC ] 52 ; c ; <base64> ESC \ or BEL
    const m = buf.match(/\x1b\]52;c;([A-Za-z0-9+/=]*?)(?:\x1b\\|\x07)/);
    if (m) {
      clearTimeout(timeout);
      process.stdin.removeListener('data', onData);
      resolve(Buffer.from(m[1], 'base64').toString());
    }
  };
  process.stdin.on('data', onData);

  // Request clipboard read
  process.stdout.write('\x1b]52;c;?\x07');
  return promise;
}

// Get selected text via CDP
async function getSelection(client) {
  try {
    const { result } = await client.send('Runtime.evaluate', {
      expression: 'window.getSelection().toString()',
    });
    return result.value || '';
  } catch { return ''; }
}

// ── casty action execution ──

async function getHistoryEntry(client, delta) {
  const { currentIndex, entries } = await client.send('Page.getNavigationHistory');
  return entries[currentIndex + delta];
}

// ── Main ──

// Track currentUrl locally (replacement for page.url())
// bindings: { "ctrl+q": "quit", "alt+left": "back", "alt+l": "url_bar", ... }
export function startInputHandling(events, cellWidth, cellHeight, zoom, bindings, pauseRender, forceCapture, tabs) {
  process.stdin.setRawMode(true);
  process.stdin.resume();

  // Mutable cell dimensions (updated on resize via updateCellSize)
  let _cellW = cellWidth;
  let _cellH = cellHeight;
  let _zoom = zoom;

  const keyToAction = bindings;
  const urlBar = new UrlBar(Boolean(tabs));
  const activeClient = () => tabs ? tabs.client() : events;
  const dialogs = new WeakMap();
  const downloads = new Map();
  const hintMode = new HintMode(forceCapture);

  // Capture after user input — immediate + delayed for Chrome rendering lag
  const INPUT_CAPTURE_DELAY = 150; // ms
  let _captureTimer = null;
  let _hoverTimer = null;
  let _hoverSettleTimer = null;
  function captureAfterInput() {
    forceCapture();
    clearTimeout(_captureTimer);
    _captureTimer = setTimeout(forceCapture, INPUT_CAPTURE_DELAY);
  }

  function scheduleHoverCapture() {
    // Refresh during motion, then again after the final pointer update settles.
    clearTimeout(_hoverSettleTimer);
    _hoverSettleTimer = setTimeout(() => {
      _hoverSettleTimer = null;
      traceMouse('hover-capture', { phase: 'settled' });
      forceCapture();
    }, INPUT_CAPTURE_DELAY);
    if (_hoverTimer) return;
    _hoverTimer = setTimeout(() => {
      _hoverTimer = null;
      traceMouse('hover-capture', { phase: 'motion' });
      forceCapture();
    }, 80);
  }

  function cancelHoverCapture() {
    clearTimeout(_hoverTimer);
    clearTimeout(_hoverSettleTimer);
    _hoverTimer = null;
    _hoverSettleTimer = null;
  }

  // Throttled mouse motion (mode 1003 generates events for every pixel)
  let pendingMotion = null;
  let motionInFlight = false;
  let pointerEpoch = 0;
  let pressedButtons = 0;
  let lastClickButton = null;
  let lastClickTime = 0, lastClickX = 0, lastClickY = 0, lastClickCount = 0;
  let _motionTimer = null;
  const MOTION_INTERVAL = 16; // ms (~60fps)
  function flushMotion() {
    if (pendingMotion && !motionInFlight) {
      const { x, y } = pendingMotion;
      const epoch = pointerEpoch;
      pendingMotion = null;
      motionInFlight = true;
      dispatchMouse(activeClient(), 'mouseMoved', x, y, 'none')
        .then(() => { if (epoch === pointerEpoch) scheduleHoverCapture(); }, () => {})
        .finally(() => { motionInFlight = false; });
    }
  }
  _motionTimer = setInterval(flushMotion, MOTION_INTERVAL);

  // Track current URL locally
  let currentUrl = '';
  let mainFrameId = null;

  // Build rawBindings for macOS Option key (macOS only)
  // On Linux, ESC+char collides with Alt+char byte sequences
  const rawBindings = {};
  if (process.platform === 'darwin') {
    const MAC_OPTION_ARROWS = { 'alt+left': '\x1bb', 'alt+right': '\x1bf' };
    for (const [keyName, action] of Object.entries(bindings)) {
      const m = keyName.match(/^alt\+([a-z])$/);
      if (m) {
        const optChar = Object.entries(MAC_OPTION_MAP).find(([, v]) => v === m[1]);
        if (optChar) rawBindings[optChar[0]] = action;
      }
      if (MAC_OPTION_ARROWS[keyName]) {
        rawBindings[MAC_OPTION_ARROWS[keyName]] = action;
      }
    }
  }

  // Get initial URL from navigation history
  urlBar.setLoading(true);
  activeClient().send('Page.getNavigationHistory').then(({ currentIndex, entries }) => {
    if (!currentUrl && entries[currentIndex]) {
      currentUrl = entries[currentIndex].url;
      urlBar.setUrl(currentUrl);
    }
  }).catch(() => {});

  // Update URL bar on page navigation (CDP events)
  events.on('Page.frameNavigated', ({ frame }) => {
    // Frame without parentId = main frame
    if (!frame.parentId) {
      mainFrameId = frame.id;
      currentUrl = frame.url;
      urlBar.setUrl(currentUrl);
    }
  });

  // Loading complete
  events.on('Page.loadEventFired', () => urlBar.setLoading(false));
  events.on('loadingChanged', loading => urlBar.setLoading(loading));
  events.on('Page.navigatedWithinDocument', ({ frameId, url }) => {
    if (frameId !== mainFrameId) return;
    currentUrl = url;
    urlBar.setUrl(url);
  });
  events.on('tabsChanged', (items, active) => urlBar.setTabs(items, active));
  events.on('tabSelected', ({ id, url, loading = false }) => {
    pointerEpoch++;
    pendingMotion = null;
    pressedButtons = 0;
    cancelHoverCapture();
    urlBar.cancelEditing();
    if (hintMode.active) void hintMode.handleInput('\x1b');
    mainFrameId = id;
    currentUrl = url;
    urlBar.closeMenu();
    urlBar.setLoading(loading);
    urlBar.clearStatus();
    urlBar.setDialog(dialogs.get(activeClient()) ?? null);
    urlBar.setUrl(url);
  });

  // Download handling (CDP events)
  events.on('Browser.downloadWillBegin', ({ guid, suggestedFilename }) => {
    const name = suggestedFilename.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
    downloads.set(guid, { name, state: 'in progress' });
    urlBar.setStatus(`Downloading: ${name}`);
  });
  events.on('Browser.downloadProgress', ({ guid, state }) => {
    const download = downloads.get(guid);
    if (download && state !== 'inProgress') download.state = state;
    if (state === 'completed') {
      urlBar.setStatus('Download complete');
      setTimeout(() => urlBar.clearStatus(), 3000);
    } else if (state === 'canceled') {
      urlBar.setStatus('Download canceled');
      setTimeout(() => urlBar.clearStatus(), 3000);
    }
  });

  async function loadPage(client, method, params) {
    urlBar.setLoading(true);
    try {
      const result = await client.send(method, params);
      if ((result?.errorText || result?.isDownload) && client === activeClient()) urlBar.setLoading(false);
    } catch (error) {
      if (client === activeClient()) urlBar.setLoading(false);
      throw error;
    }
  }

  function editField(options) {
    pointerEpoch++;
    pendingMotion = null;
    cancelHoverCapture();
    pauseRender();
    // Keep the input queue available to deliver the editor's keystrokes.
    return urlBar.startEditing(options).finally(() => {
      pauseRender(false);
      forceCapture();
    });
  }

  let feedbackTimer;
  function showStatus(message) {
    clearTimeout(feedbackTimer);
    urlBar.setStatus(message.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim());
    urlBar.render();
    feedbackTimer = setTimeout(() => {
      urlBar.clearStatus();
      urlBar.render();
    }, STATUS_DISPLAY_MS);
  }

  function showPreferences() {
    const config = readPreferences();
    urlBar.showMenu('Preferences', [BACK_TO_MENU, ...PREFERENCES.map(setting => {
      const value = config[setting.key];
      const choice = setting.choices?.find(([option]) => option === value);
      return {
        label: setting.label + ' › ' + (choice?.[1] ?? (value || 'Automatic')),
        action: 'preference', value: setting,
      };
    })]);
  }

  function applyPreference(setting, value) {
    try {
      savePreference(setting, value);
      showPreferences();
      showStatus(setting.live ? 'Preference saved' : 'Saved. Restart Casty to apply.');
    } catch (error) {
      showStatus('Preference not saved: ' + error.message);
    }
  }

  function showBookmarks(index = 0) {
    const items = loadBookmarks().map(bookmark => ({
      label: bookmark.name, action: 'bookmark', value: bookmark,
      button: { label: '[D]', action: 'delete_bookmark' },
    }));
    urlBar.showMenu('Bookmarks', [
      BACK_TO_MENU, { label: 'Bookmark this page', action: 'bookmark_page', shortcut: 'Ctrl+D' }, ...items,
    ], index);
  }

  // Execute action
  async function execAction(action, client, value) {
    if (action === 'quit') { process.emit('SIGINT'); return true; }
    if (tabs && action === 'tab_new') { await tabs.open(); return true; }
    if (tabs && action === 'tab_close') { await tabs.close(); return true; }
    if (tabs && (action === 'tab_previous' || action === 'tab_next')) {
      await tabs.cycle(action === 'tab_previous' ? -1 : 1);
      return true;
    }
    if (action === 'menu' && tabs) {
      pendingMotion = null;
      cancelHoverCapture();
      urlBar.showMenu('Casty', BROWSER_MENU);
      return true;
    }
    if (action === 'history') {
      const { entries, currentIndex } = await client.send('Page.getNavigationHistory');
      if (client !== activeClient()) return true;
      urlBar.showMenu('History in this tab', [BACK_TO_MENU, ...entries.map((entry, index) => ({
        label: (index === currentIndex ? '• ' : '') + (entry.title || entry.url),
        action: index === currentIndex ? null : 'history_entry', value: entry.id,
      })).reverse()]);
      return true;
    }
    if (action === 'bookmarks') {
      showBookmarks();
      return true;
    }
    if (action === 'delete_bookmark') {
      const index = urlBar.menu.items.findIndex(item => item.value === value);
      try {
        const removed = removeBookmark(value);
        showBookmarks(index);
        urlBar.setUrl(urlBar.currentUrl);
        showStatus(removed ? 'Bookmark removed' : 'Bookmark already removed');
      } catch (error) { showStatus('Bookmark not removed: ' + error.message); }
      return true;
    }
    if (action === 'bookmark_page') {
      const url = urlBar.currentUrl;
      if (!url || url === 'about:blank') {
        showStatus('Open a page to bookmark it');
        return true;
      }
      const title = urlBar.tabs.find(tab => tab.id === urlBar.activeTab)?.title || url;
      try {
        const added = addBookmark(title, url);
        urlBar.setUrl(url);
        showStatus(added ? 'Bookmark added' : 'Page already bookmarked');
      } catch (error) { showStatus('Bookmark not saved: ' + error.message); }
      return true;
    }
    if (action === 'preferences') {
      showPreferences();
      return true;
    }
    if (action === 'preference') {
      const setting = value;
      const current = readPreferences()[setting.key];
      if (setting.choices) {
        urlBar.showMenu(setting.label, [
          { label: '‹ Preferences', action: 'preferences' },
          ...setting.choices.map(([option, label]) => ({
            label: (option === current ? '• ' : '') + label,
            action: 'save_preference', value: { setting, option },
          })),
        ]);
      } else {
        void editField({ label: setting.label, text: String(current ?? '') }).then(edited => {
          if (edited !== null) applyPreference(setting, edited);
        });
      }
      return true;
    }
    if (action === 'save_preference') {
      applyPreference(value.setting, value.option);
      return true;
    }
    if (action === 'downloads') {
      const items = [...downloads.values()].reverse().map(({ name, state }) => ({ label: `[${state}] ${name}` }));
      urlBar.showMenu('Downloads this session', [BACK_TO_MENU, ...(items.length ? items : [{ label: 'No downloads yet' }])]);
      return true;
    }
    if (action === 'history_entry' || action === 'bookmark') {
      if (action === 'history_entry') await loadPage(client, 'Page.navigateToHistoryEntry', { entryId: value });
      else await loadPage(client, 'Page.navigate', { url: value.url });
      return true;
    }
    if (action === 'reload' || action === 'hard_reload') {
      await loadPage(client, 'Page.reload', { ignoreCache: action === 'hard_reload' });
      return true;
    }
    if (action === 'stop' && urlBar.loading) {
      await client.send('Page.stopLoading');
      if (client === activeClient()) {
        urlBar.setLoading(false);
        captureAfterInput();
      }
      return true;
    }
    if (action === 'url_bar' || action === 'find') {
      const options = action === 'find' ? { text: '', label: 'Find' } : undefined;
      void editField(options).then(async (value) => {
        if (!value) return;
        if (action === 'find') {
          const { result } = await client.send('Runtime.evaluate', {
            expression: `window.find(${JSON.stringify(value)}, false, false, true)`, returnByValue: true,
          });
          if (client !== activeClient()) return;
          if (!result?.value) {
            urlBar.setStatus('Text not found');
            setTimeout(() => urlBar.clearStatus(), STATUS_DISPLAY_MS);
          }
          captureAfterInput();
        } else {
          await loadPage(client, 'Page.navigate', { url: value });
        }
      }).catch(e => console.error('casty: address bar error:', e.message));
      return true;
    }
    if (action === 'home') {
      const { homeUrl } = loadConfig();
      await loadPage(client, 'Page.navigate', { url: toURL(homeUrl) || homeUrl });
      return true;
    }
    if (action === 'back' || action === 'forward') {
      const entry = await getHistoryEntry(client, action === 'back' ? -1 : 1);
      if (entry) {
        await loadPage(client, 'Page.navigateToHistoryEntry', { entryId: entry.id });
      }
      return true;
    }
    if (action === 'copy') {
      const text = await getSelection(client);
      if (text) {
        clipboardWrite(text);
        urlBar.setStatus(`Copied: ${text.slice(0, 40)}${text.length > 40 ? '...' : ''}`);
        setTimeout(() => urlBar.clearStatus(), STATUS_DISPLAY_MS);
      }
      return true;
    }
    if (action === 'paste') {
      const text = await clipboardRead();
      if (text) {
        await client.send('Input.insertText', { text });
        captureAfterInput();
      }
      return true;
    }
    if (action === 'hints') {
      await hintMode.start(client);
      return true;
    }
    return false;
  }

  // ESC prefix buffer: when ESC arrives alone, wait for subsequent chars.
  // On Linux terminals, Alt+Key arrives as ESC + Key (2 bytes), but async
  // handler delays can split them. 50ms is sufficient even over SSH without
  // noticeable input lag.
  // On macOS, rawBindings handle Option key directly, so this buffer
  // is primarily relevant on Linux.
  let escBuf = '';
  let escTimer = null;
  const ESC_TIMEOUT = 50; // ms
  const inputQueue = [];
  let processingInput = false;
  let quitRequested = false;
  let menuPress = false;
  const CONTINUOUS_MAX_AGE = 150; // Discard reports delayed by a busy renderer.

  // Preserve only the first matching release for each press Chrome received.
  // Some terminals send the release in the same read as the opening press.
  function deferDialogRelease(dialog, report) {
    if (report?.[4] !== 'm') return;
    const cb = +report[1] & ~28;
    const button = MOUSE_BUTTONS[cb];
    if (!button || !(dialog.heldButtons & button.mask)) return;
    dialog.heldButtons &= ~button.mask;
    dialog.releases.push({
      releaseClient: dialog.client, button, col: +report[2], row: +report[3],
      count: cb === MOUSE_BTN_LEFT ? dialog.clickCount : 1, buttons: dialog.heldButtons,
    });
  }

  events.on('Page.javascriptDialogOpening', ({ type, message, defaultPrompt }, client = activeClient()) => {
    const dialog = {
      type, message: message || (type === 'beforeunload' ? 'Leave this page?' : ''),
      text: defaultPrompt ?? '', replying: false, client, releases: [],
      heldButtons: client === activeClient() ? pressedButtons : 0,
      clickCount: lastClickCount,
    };
    dialogs.set(client, dialog);
    if (client !== activeClient()) return;
    // Keep already-paired releases if another dialog opens before they run.
    const queuedReleases = inputQueue.filter(input => input.releaseClient);
    for (const input of inputQueue) deferDialogRelease(dialog, input.str?.match(RE_SGR_REPORT));
    inputQueue.splice(0, inputQueue.length, ...queuedReleases);
    pointerEpoch++;
    pendingMotion = null;
    cancelHoverCapture();
    urlBar.setDialog(dialog);
  });
  events.on('Page.javascriptDialogClosed', (data, client = activeClient()) => {
    const dialog = dialogs.get(client);
    if (!dialog) return;
    dialogs.delete(client);
    inputQueue.push(...dialog.releases);
    if (client === activeClient()) {
      urlBar.setDialog(null);
      captureAfterInput();
    }
    void drainInput();
  });

  function toolbarPosition(col, row) {
    return PIXEL_MOUSE
      ? { col: Math.floor((col - 1) / _cellW) + 1, row: Math.floor(row / _cellH) + 1 }
      : { col, row };
  }

  async function drainInput() {
    if (processingInput) return;
    processingInput = true;
    try {
      while (inputQueue.length) {
        const input = inputQueue.shift();
        if (input.kind === 'wheel' && Date.now() - input.time > CONTINUOUS_MAX_AGE) {
          traceMouse('input-discarded', { kind: input.kind, age: Date.now() - input.time });
          continue;
        }
        try {
          if (input.releaseClient) {
            const { releaseClient, col, row, button, count, buttons } = input;
            const dialog = dialogs.get(releaseClient);
            if (dialog) {
              dialog.heldButtons &= ~button.mask;
              dialog.releases.push(input);
              continue;
            }
            const { x, y } = PIXEL_MOUSE
              ? pixelToViewport(col, row, _cellH, _zoom, urlBar.row)
              : cellToPixel(col, row, _cellW, _cellH, _zoom, urlBar.row);
            if (releaseClient === activeClient()) pressedButtons &= ~button.mask;
            await dispatchMouse(releaseClient, 'mouseReleased', x, y, button.name, count, buttons);
          } else {
            await handleInput(input.str);
          }
        } catch (e) { console.error('casty: input error:', e.message); }
      }
    } finally { processingInput = false; }
  }

  function queueInput(str) {
    if (quitRequested) return;
    const client = activeClient();
    const dialog = dialogs.get(client);
    // A dialog can block the CDP input command already being processed.
    if (dialog && (str === '\r' || str === '\n' || str === '\x1b')) {
      if (!dialog.replying) {
        dialog.replying = true;
        const accept = dialog.type === 'alert' || str !== '\x1b';
        const params = { accept };
        if (accept && dialog.type === 'prompt') params.promptText = dialog.text;
        client.send('Page.handleJavaScriptDialog', params).catch(e => {
          dialog.replying = false;
          console.error('casty: dialog error:', e.message);
        });
      }
      return;
    }
    const key = parseInput(str);
    const action = rawBindings[str] || (key && key !== 'text' && keyToAction[toKeyName(key)]);
    const mouse = str.match(RE_SGR_REPORT);
    const cb = mouse ? +mouse[1] & ~28 : -1;
    const click = cb === MOUSE_BTN_LEFT && mouse[4] === 'M' && +mouse[2] > 0 && +mouse[3] > 0
      ? toolbarPosition(+mouse[2], +mouse[3]) : null;
    const closeWindow = tabs && click?.row === 1 && urlBar.titleCloseAt(click.col);
    // Quitting must work even while Chrome is stalled.
    if (str === '\x03' || action === 'quit' || closeWindow) {
      quitRequested = true;
      inputQueue.length = 0;
      pendingMotion = null;
      process.emit('SIGINT');
      return;
    }
    if (dialog) {
      deferDialogRelease(dialog, mouse);
      if (dialog.replying) return;
      if (dialog.type !== 'prompt') {
        if (!mouse) urlBar.scrollDialog(str);
        return;
      }
      if (mouse) {
        if (click?.row === urlBar.row) urlBar.handleClick(click.col);
      } else if (action === 'copy') {
        clipboardWrite(urlBar.text);
      } else if (action === 'paste') {
        void clipboardRead().then(text => {
          if (!text || client !== activeClient() || dialogs.get(client) !== dialog || dialog.replying) return;
          urlBar.insertText(text);
          dialog.text = urlBar.text;
        });
      } else {
        urlBar.handleInput(str);
        dialog.text = urlBar.text;
      }
      return;
    }
    if (urlBar.loading && !urlBar.editing && !urlBar.menu && !hintMode.active
        && (action === 'stop' || (click?.row === urlBar.row && urlBar.navigationAt(click.col) === 'stop'))) {
      // Stopping must work while a navigation command is still waiting for Chrome.
      void execAction('stop', client).catch(error => console.error('casty: stop error:', error.message));
      return;
    }
    const kind = cb === 64 || cb === 65 ? 'wheel' : cb >= 32 && cb <= 35 ? 'motion' : null;
    const input = { str, kind, time: Date.now() };
    // Keep the latest continuous report, including a reversed wheel direction.
    // Presses, releases, and keys remain ordered and are never coalesced.
    if (kind) {
      for (let i = inputQueue.length - 1; i >= 0 && inputQueue[i].kind; i--) {
        if (inputQueue[i].kind === kind) {
          inputQueue.splice(i, 1);
          break;
        }
      }
    }
    inputQueue.push(input);
  }

  function enqueueInput(str) {
    // A single stdin chunk can contain both mouse reports and keyboard input.
    // Tokenize before queueing so a trackpad burst cannot hide a following key.
    const tokens = str.match(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[<\d+;-?\d+;-?\d+[Mm]|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO.|\x1b[^\[O]|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+/g) || [];
    for (const token of tokens) queueInput(token);
    void drainInput();
  }

  process.stdin.on('data', (data) => {
    let str = escBuf + data.toString();
    escBuf = '';
    clearTimeout(escTimer);
    escTimer = null;

    // Hold incomplete CSI/SS3 sequences, including split mouse and Home/End reports.
    const lastEsc = str.lastIndexOf('\x1b');
    if (lastEsc >= 0 && /^\x1b(?:O|\[[<\d;\-]*)?$/.test(str.slice(lastEsc))) {
      escBuf = str.slice(lastEsc);
      str = str.slice(0, lastEsc);
      escTimer = setTimeout(() => {
        escTimer = null;
        const buf = escBuf;
        escBuf = '';
        enqueueInput(buf);
      }, ESC_TIMEOUT);
    }

    if (str) enqueueInput(str);
  });

  async function selectMenuItem(item, client) {
    if (!item || (item.action && item.action !== 'delete_bookmark')) urlBar.closeMenu();
    if (item?.action) await execAction(item.action, client, item.value);
  }

  async function handleInput(str) {
    const client = activeClient();
    if (mouseTraceFile) {
      for (const report of str.matchAll(/\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])/g)) {
        traceMouse('mouse-report', { button: +report[1], x: +report[2], y: +report[3], release: report[4] === 'm', editing: urlBar.editing, hints: hintMode.active });
      }
    }
    // Ghostty pixel reports include the toolbar.
    const report = str.match(RE_SGR_REPORT);
    const col = +report?.[2], row = +report?.[3];
    const { col: toolbarCol, row: toolbarRow } = toolbarPosition(col, row);
    const leftClick = report && (+report[1] & ~28) === MOUSE_BTN_LEFT && col > 0 && row > 0;
    if (leftClick) {
      if (report[4] === 'm' && menuPress) {
        menuPress = false;
        return;
      }
      if (report[4] === 'M') menuPress = false;
    }
    if (urlBar.menu) {
      if (report) {
        if (leftClick && report[4] === 'M') {
          menuPress = true;
          await selectMenuItem(urlBar.menuItemAt(toolbarCol, toolbarRow), client);
        } else if ((+report[1] & ~28) === MOUSE_SCROLL_UP) urlBar.moveMenu(-1);
        else if ((+report[1] & ~28) === MOUSE_SCROLL_DOWN) urlBar.moveMenu(1);
      } else {
        const key = parseInput(str);
        if (key?.key === 'Escape' || rawBindings[str] === 'menu'
            || (key && key !== 'text' && keyToAction[toKeyName(key)] === 'menu')) urlBar.closeMenu();
        else if (key?.key === 'ArrowUp') urlBar.moveMenu(-1);
        else if (key?.key === 'ArrowDown') urlBar.moveMenu(1);
        else if (key?.key === 'Enter' || key?.key === 'ArrowRight') {
          await selectMenuItem(urlBar.menu.items[urlBar.menu.index], client);
        } else if (key?.key === 'Delete') {
          const item = urlBar.menu.items[urlBar.menu.index];
          if (item?.button) await selectMenuItem({ ...item.button, value: item.value }, client);
        }
      }
      return;
    }
    if (tabs && leftClick && toolbarRow === 2 && report[4] === 'M') {
      const item = urlBar.tabAt(toolbarCol);
      if (item) {
        if (hintMode.active) await hintMode.handleInput('\x1b');
        urlBar.cancelEditing();
        if (item.action === 'tab_close') await tabs.close(item.id);
        else if (item.action) await execAction(item.action, client);
        else await tabs.select(item.id);
      }
      return;
    }
    if (tabs && leftClick && toolbarRow === urlBar.row && report[4] === 'M') {
      const action = urlBar.rightActionAt(toolbarCol) || urlBar.navigationAt(toolbarCol);
      if (action) {
        menuPress = action === 'menu';
        if (hintMode.active) await hintMode.handleInput('\x1b');
        urlBar.cancelEditing();
        await execAction(action === 'reload' && (+report[1] & 4) ? 'hard_reload' : action, client);
        return;
      }
    }
    // Hint mode active → route all input to hint mode
    if (hintMode.active) {
      await hintMode.handleInput(str);
      return;
    }

    // A page click leaves address editing and continues to the browser.
    if (urlBar.editing && leftClick && report[4] === 'M' && toolbarRow > urlBar.row) {
      urlBar.cancelEditing();
    }

    // URL bar editing → handle copy/paste here, rest goes to URL bar
    if (urlBar.editing) {
      if (report) {
        if (leftClick && report[4] === 'M' && toolbarRow === urlBar.row) {
          urlBar.handleClick(toolbarCol);
        }
        return;
      }
      const r = parseInput(str);
      const kn = r && r !== 'text' ? toKeyName(r) : null;
      const act = kn ? keyToAction[kn] : rawBindings[str];
      if (['menu', 'reload', 'hard_reload', 'find', 'bookmark_page'].includes(act)) {
        urlBar.cancelEditing();
        await execAction(act, client);
        return;
      }
      if (act === 'paste') {
        const text = await clipboardRead();
        if (text) urlBar.insertText(text);
        return;
      }
      if (act === 'copy') {
        if (urlBar.text) {
          clipboardWrite(urlBar.text);
          urlBar.setStatus('Copied');
          setTimeout(() => urlBar.clearStatus(), 1500);
        }
        return;
      }
      urlBar.handleInput(str);
      return;
    }

    // SGR cell/pixel mouse event: ESC [ < Cb ; Cx ; Cy M/m
    //   Cb: 0=left click, 32=drag, 64/65=scroll up/down
    //   M=press, m=release
    const mouseRe = /\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])/g;
    let match;
    let hadMouse = false;
    let captureMouseInput = false;

    while ((match = mouseRe.exec(str)) !== null) {
      hadMouse = true;
      const cb = parseInt(match[1]) & ~28;
      const col = parseInt(match[2]);
      const row = parseInt(match[3]);
      const release = match[4] === 'm';
      const motion = cb >= 32 && cb <= 35;
      const { x, y } = PIXEL_MOUSE
        ? pixelToViewport(col, row, _cellH, _zoom, urlBar.row)
        : cellToPixel(col, row, _cellW, _cellH, _zoom, urlBar.row);
      if (!motion) {
        pendingMotion = null;
        cancelHoverCapture();
      }

      if (leftClick && toolbarRow === urlBar.row && !release) {
        await execAction(urlBar.navigationAt(toolbarCol) || 'url_bar', client);
        return;
      }
      if (tabs && col > 0 && row > 0 && toolbarRow <= urlBar.row
          && !(release && (pressedButtons & (MOUSE_BUTTONS[cb]?.mask || 0)))) return;

      if (cb === MOUSE_SCROLL_UP) {
        await dispatchScroll(client, x, y, 0, -SCROLL_DELTA);
        captureMouseInput = true;
      } else if (cb === MOUSE_SCROLL_DOWN) {
        await dispatchScroll(client, x, y, 0, SCROLL_DELTA);
        captureMouseInput = true;
      } else if (MOUSE_BUTTONS[cb]) {
        const { name: button, mask } = MOUSE_BUTTONS[cb];
        if (release) {
          pressedButtons &= ~mask;
          await dispatchMouse(client, 'mouseReleased', x, y, button, cb === MOUSE_BTN_LEFT ? lastClickCount : 1, pressedButtons);
        } else {
          // Detect double/triple click by timing and position
          const now = Date.now();
          const MULTI_CLICK_MS = 400;
          const MULTI_CLICK_PX = 5;
          if (cb === MOUSE_BTN_LEFT && cb === lastClickButton && now - lastClickTime < MULTI_CLICK_MS
              && Math.abs(x - lastClickX) < MULTI_CLICK_PX
              && Math.abs(y - lastClickY) < MULTI_CLICK_PX) {
            lastClickCount = Math.min(lastClickCount + 1, 3);
          } else {
            lastClickCount = 1;
          }
          lastClickTime = now;
          lastClickButton = cb;
          lastClickX = x;
          lastClickY = y;
          pressedButtons |= mask;
          await dispatchMouse(client, 'mousePressed', x, y, button, lastClickCount, pressedButtons);
        }
        captureMouseInput = true;
      } else if (motion) {
        if (cb === MOUSE_BTN_MOTION) pressedButtons = 0;
        const held = MOUSE_BUTTONS[cb & 3];
        // Only a press received by casty can start a browser drag. Terminals
        // can report motion with a stale button state after focus changes.
        if (held && (pressedButtons & held.mask)) {
          await dispatchMouse(client, 'mouseMoved', x, y, held.name, 0, pressedButtons);
          captureMouseInput = true;
        } else {
          pendingMotion = { x, y };
        }
      }
    }

    if (hadMouse) {
      if (captureMouseInput) captureAfterInput();
      return;
    }

    // Check raw input bindings directly (macOS Option+char)
    if (rawBindings[str]) {
      await execAction(rawBindings[str], client);
      return;
    }

    // Check bindings via parseInput
    const result = parseInput(str);
    if (result && result !== 'text') {
      const keyName = toKeyName(result);
      const action = keyToAction[keyName];
      if (action && await execAction(action, client)) return;
    }

    // Ctrl+C fallback
    if (str === '\x03') {
      process.emit('SIGINT');
      return;
    }

    // Not a casty action → pass through to Chrome
    if (result === 'text') {
      await client.send('Input.insertText', { text: str });
      captureAfterInput();
    } else if (result) {
      await dispatchKey(client, result);
      captureAfterInput();
    }
  }

  // Allow updating cell dimensions after resize
  urlBar.updateCellSize = (w, h, nextZoom) => {
    traceMouse('mouse-geometry', { cellWidth: w, cellHeight: h, zoom: nextZoom });
    pointerEpoch++;
    for (let i = inputQueue.length - 1; i >= 0; i--) {
      if (inputQueue[i].kind) inputQueue.splice(i, 1);
    }
    pendingMotion = null;
    cancelHoverCapture();
    _cellW = w;
    _cellH = h;
    _zoom = nextZoom;
  };

  return urlBar;
}
