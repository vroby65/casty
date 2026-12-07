// Address bar / search bar (always visible)
// Line 1 of the terminal always shows the current URL
// Alt+L to enter edit mode → Enter to navigate, Escape to cancel

import { showCursor, hideCursor } from './kitty.js';
import { loadConfig } from './config.js';
import { loadBookmarks, searchBookmarks } from './bookmarks.js';

function isLocalAddress(str) {
  return /^(?:localhost|127(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]|$)/i.test(str)
    || /^\[::1\](?::\d+)?(?:[/?#]|$)/i.test(str);
}

export function toURL(input) {
  if (isLocalAddress(input)) return 'http://' + input;
  // Check host:port before schemes: a dotted hostname is also a valid scheme token.
  if (/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}(?::\d+)?(?:[/?#]|$)/.test(input)) return 'https://' + input;
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) return input;

  // /b [query] → bookmark search
  const bm = input.match(/^\/b(?:\s+(.+))?$/);
  if (bm) {
    const results = searchBookmarks(bm[1] || '');
    if (results.length > 0) return results[0].url;
    return null; // No match
  }

  const config = loadConfig();
  return config.searchUrl + encodeURIComponent(input);
}

// East Asian Width (UAX #11) full-width detection
// Character display width (full-width=2, half-width=1)
function charWidth(cp) {
  if (
    (cp >= 0x1100 && cp <= 0x115F) ||  // Hangul Jamo
    (cp >= 0x2E80 && cp <= 0x303E) ||  // CJK Radicals Supplement, Symbols
    (cp >= 0x3040 && cp <= 0x33BF) ||  // Hiragana, Katakana, CJK Compatibility
    (cp >= 0x3400 && cp <= 0x4DBF) ||  // CJK Unified Ideographs Extension A
    (cp >= 0x4E00 && cp <= 0xA4CF) ||  // CJK Unified Ideographs, Yi Syllables
    (cp >= 0xAC00 && cp <= 0xD7FF) ||  // Hangul Syllables
    (cp >= 0xF900 && cp <= 0xFAFF) ||  // CJK Compatibility Ideographs
    (cp >= 0xFE30 && cp <= 0xFE6F) ||  // CJK Compatibility Forms, Small Forms
    (cp >= 0xFF01 && cp <= 0xFF60) ||  // Fullwidth Latin, Symbols
    (cp >= 0xFFE0 && cp <= 0xFFE6) ||  // Fullwidth Currency, Symbols
    (cp >= 0x20000 && cp <= 0x2FA1F)   // CJK Extensions B-F, Compatibility Supplement
  ) return 2;
  return 1;
}

// Truncate and pad by display width without splitting wide characters.
function padEndByWidth(str, totalW) {
  let text = '', width = 0;
  for (const ch of str) {
    const cw = charWidth(ch.codePointAt(0));
    if (width + cw > totalW) break;
    text += ch;
    width += cw;
  }
  return text + ' '.repeat(Math.max(0, totalW - width));
}

// String offsets for consecutive, non-overlapping pages on the dialog row.
function dialogPageStarts(text, bodyWidth) {
  const starts = [0];
  let offset = 0, used = 0;
  for (const ch of text) {
    const width = charWidth(ch.codePointAt(0));
    if (used && width && used + width > bodyWidth) {
      starts.push(offset);
      used = 0;
    }
    used += width;
    offset += ch.length;
  }
  return starts;
}

// Minimum message space beside the pager, from full to compact action labels.
const DIALOG_LABELS = [
  { alert: '[Enter/Esc] OK  ', confirm: '[Enter] OK  [Esc] Cancel  ', body: 8 },
  { alert: '↵/Esc Close ', confirm: '↵OK Esc:No ', body: 6 },
  { alert: '↵Close ', confirm: '↵OK Esc× ', body: 4 },
  { alert: 'Close ', confirm: 'OK/No ', body: 2 },
];

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const HOME_KEYS = new Set(['\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~']);
const END_KEYS = new Set(['\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~']);
const NAVIGATION = '[←] [→] [↻] [⌂] ';
const NAV_ACTIONS = ['back', 'forward', 'reload', 'home'];
const DIALOG_KEYS = '[Enter] OK  [Esc] Cancel';
const CLOSE = '[x]';
const NEW_TAB = { text: '[+] ', action: 'tab_new', width: 4 };
const MENU_BUTTON = ' [⋮]';
const BOOKMARK_BUTTON = ' [☆]';
const ADDRESS_BACKGROUND = '\x1b[48;5;240m';
export const TOOLBAR_ROWS = 3;

function singleLine(text) {
  return String(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
}

function tabTitle(tab) {
  return singleLine(tab.title || tab.url || '') || 'New tab';
}

function menuButtonText(item, width) {
  const label = item?.button?.label;
  return label && width >= label.length + 2 ? ' ' + label : '';
}

export class UrlBar {
  constructor(withTabs = false) {
    this.row = withTabs ? TOOLBAR_ROWS : 1;
    this.tabs = [];
    this.activeTab = null;
    this.currentUrl = '';
    this.editing = false;
    this.fieldLabel = null;
    this.bookmarked = false;
    this.menu = null;
    this.loading = false;
    this._spinIdx = 0;
    this._status = null;
    this._dialog = null;
    this.text = '';
    this.cursor = 0;
    this._scrollStart = 0; // Code-point index of the first visible character
    this.selectAll = false; // Select-all state
    this._resolve = null;
    this._dirty = true;     // Needs re-render
    this._spinTimer = null; // Spinner update interval
  }

  // Update current URL and re-render (if not editing)
  setUrl(url) {
    this.currentUrl = url;
    this.bookmarked = this.row === TOOLBAR_ROWS && loadBookmarks().some(bookmark => bookmark.url === url);
    this._dirty = true;
    if (!this.editing) this.render();
  }

  // Status message (downloads, etc.)
  setStatus(msg) { this._status = msg; this._dirty = true; }
  clearStatus() { this._status = null; this._dirty = true; }

  setLoading(loading) {
    if (this.loading === loading) return;
    this.loading = loading;
    this.render();
  }

  setDialog(dialog) {
    if (dialog) this.closeMenu();
    this.cancelEditing();
    // Page text must fit on one line and never reach the terminal as controls.
    const message = dialog && singleLine(dialog.message);
    this._dialog = dialog && {
      type: dialog.type, message, text: message, page: 0,
      width: [...message].reduce((width, ch) => width + charWidth(ch.codePointAt(0)), 0),
    };
    if (dialog?.type === 'prompt') this._startEditing(dialog.text);
    else this.render();
  }

  _layoutDialog(cols) {
    const dialog = this._dialog;
    if (dialog.cols === cols) return dialog;
    const type = dialog.type === 'alert' ? 'alert' : 'confirm';
    const anchor = dialog.starts?.[dialog.page] ?? 0;
    dialog.cols = cols;
    let digits = 1;
    for (;;) {
      const countWidth = 2 * digits + 2; // "n/N " with room for the largest n
      const labels = DIALOG_LABELS.find(label =>
        label[type].length + Math.min(dialog.width, countWidth + label.body) <= cols);
      const marker = dialog.type === 'alert' ? '!' : '?';
      dialog.label = labels?.[type] ?? (cols >= 1 + Math.min(dialog.width, 2) ? marker : '');
      const room = cols - dialog.label.length;
      dialog.arrows = room >= countWidth + 4 + 4; // "← " and " →", plus two wide characters
      const pagerWidth = dialog.arrows ? countWidth + 4 : room >= countWidth + 2 ? countWidth : 0;
      dialog.starts = dialog.width <= room ? [0] : dialogPageStarts(dialog.text, room - pagerWidth);
      const total = dialog.starts.length;
      // A wider counter can push the total across another power of ten.
      const needed = String(total).length;
      if (pagerWidth && needed > digits) {
        digits = needed;
        continue;
      }
      dialog.pagerWidth = total > 1 ? pagerWidth : 0;
      dialog.bodyWidth = room - dialog.pagerWidth;
      break;
    }
    dialog.page = dialog.starts.findLastIndex(start => start <= anchor);
    return dialog;
  }

  scrollDialog(str) {
    if (!this._dialog || this._dialog.type === 'prompt') return;
    const dialog = this._layoutDialog(process.stdout.columns || 80);
    const last = dialog.starts.length - 1;
    let page = dialog.page;
    if (str === '\x1b[C' || str === '\x1bOC') page = Math.min(last, page + 1);
    else if (str === '\x1b[D' || str === '\x1bOD') page = Math.max(0, page - 1);
    else if (HOME_KEYS.has(str)) page = 0;
    else if (END_KEYS.has(str)) page = last;
    if (page !== dialog.page) {
      dialog.page = page;
      this.render();
    }
  }

  // Render only if content changed (for frame callback)
  renderIfDirty() {
    if (!this._dirty) return;
    this.render();
  }

  // Render on line 1
  render() {
    this._dirty = false;
    this._updateSpinTimer();
    const cols = process.stdout.columns || 80;
    if (this.row === TOOLBAR_ROWS) {
      this._renderTitle(cols);
      this._renderTabs(cols);
    }
    const buttons = this._toolbarButtons(cols);
    const width = cols - buttons.length;
    const start = '\x1b[' + this.row + ';1H';
    if (!this.editing) {
      process.stdout.write(start + this._displayLine(width) + buttons + '\x1b[0m');
      this._renderMenu();
      return;
    }
    const view = this._editView(width);
    process.stdout.write(start + this._editLine(width, view) + buttons + '\x1b[0m\x1b[' + this.row + ';' + view.cursorCol + 'H');
  }

  setTabs(tabs, activeTab) {
    this.tabs = tabs;
    this.activeTab = activeTab;
    this.render();
  }

  _navigation(cols) {
    if (this.row !== TOOLBAR_ROWS || this._dialog || cols < NAVIGATION.length + 4) return '';
    return this.loading ? NAVIGATION.replace('↻', '×') : NAVIGATION;
  }

  navigationAt(col) {
    const cols = process.stdout.columns || 80;
    if (col > this._navigation(cols - this._toolbarButtons(cols).length).length || col % 4 === 0) return null;
    const action = NAV_ACTIONS[Math.floor((col - 1) / 4)];
    return action === 'reload' && this.loading ? 'stop' : action;
  }

  _toolbarButtons(cols) {
    if (this.row !== TOOLBAR_ROWS || this._dialog || cols < 12) return '';
    const star = this.bookmarked ? ' [★]' : BOOKMARK_BUTTON;
    return cols >= 16 ? star + MENU_BUTTON : MENU_BUTTON;
  }

  rightActionAt(col) {
    const cols = process.stdout.columns || 80;
    if (col <= cols - this._toolbarButtons(cols).length || col > cols) return null;
    return col > cols - MENU_BUTTON.length ? 'menu' : 'bookmark_page';
  }

  showMenu(title, items, index = 0) {
    this.closeMenu();
    this.menu = { title, items, index: Math.max(0, Math.min(index, items.length - 1)) };
    this._renderMenu();
  }

  _menuLayout() {
    const cols = process.stdout.columns || 80;
    const width = Math.min(37, cols);
    const height = Math.min(this.menu.items.length + 1, Math.max(0, (process.stdout.rows || 24) - this.row));
    const offset = Math.max(0, this.menu.index - height + 2);
    return { col: cols - width + 1, width, height, offset };
  }

  _renderMenu() {
    if (!this.menu) return;
    const { col, width, height, offset } = this._menuLayout();
    let output = '';
    for (let row = 0; row < height; row++) {
      const index = offset + row - 1;
      const item = this.menu.items[index];
      const style = row === 0 ? '\x1b[97m\x1b[48;5;239m' : index === this.menu.index
        ? '\x1b[97m\x1b[48;5;25m' : '\x1b[38;5;254m\x1b[48;5;236m';
      const label = ' ' + (row === 0 ? this.menu.title : singleLine(item.label));
      const shortcut = row && width >= 32 && item.shortcut ? item.shortcut + ' ' : '';
      const suffix = row ? menuButtonText(item, width) || shortcut : '';
      output += '\x1b[' + (this.row + 1 + row) + ';' + col + 'H' + style
        + padEndByWidth(label, width - suffix.length) + suffix;
    }
    if (output) process.stdout.write(output + '\x1b[0m');
  }

  closeMenu() {
    if (!this.menu) return;
    const { col, width, height } = this._menuLayout();
    this.menu = null;
    let output = '\x1b[0m';
    for (let row = 0; row < height; row++) {
      output += '\x1b[' + (this.row + 1 + row) + ';' + col + 'H' + ' '.repeat(width);
    }
    process.stdout.write(output);
  }

  moveMenu(delta) {
    const count = this.menu.items.length;
    this.menu.index = (this.menu.index + delta + count) % count;
    this._renderMenu();
  }

  menuItemAt(col, row) {
    const layout = this._menuLayout();
    const offset = row - this.row - 1;
    if (col < layout.col || col >= layout.col + layout.width || offset < 1 || offset >= layout.height) return null;
    const item = this.menu.items[layout.offset + offset - 1];
    const button = menuButtonText(item, layout.width);
    if (button && col > layout.col + layout.width - button.length) {
      return { ...item.button, value: item.value };
    }
    return item;
  }

  _tabItems(cols) {
    const room = cols - NEW_TAB.width;
    if (room < CLOSE.length) return [NEW_TAB];
    const width = Math.min(20, room);
    const visible = Math.floor(room / width);
    const active = this.tabs.findIndex(tab => tab.id === this.activeTab);
    const start = Math.max(0, active - visible + 1);
    return [NEW_TAB, ...this.tabs.slice(start, start + visible).map(tab => {
      const active = tab.id === this.activeTab;
      return { id: tab.id, width, active, text: (active ? ' * ' : '   ') + tabTitle(tab) };
    })];
  }

  tabAt(col) {
    for (const item of this._tabItems(process.stdout.columns || 80)) {
      if (col <= item.width) {
        if (item.id && col > item.width - CLOSE.length) return { id: item.id, action: 'tab_close' };
        return item;
      }
      col -= item.width;
    }
    return null;
  }

  titleCloseAt(col) {
    const cols = process.stdout.columns || 80;
    return cols >= CLOSE.length && col > cols - CLOSE.length && col <= cols;
  }

  _renderTitle(cols) {
    const tab = this.tabs.find(item => item.id === this.activeTab);
    const title = tab ? 'Casty — ' + tabTitle(tab) : 'Casty';
    const close = cols >= CLOSE.length ? CLOSE : '';
    process.stdout.write('\x1b[1;1H\x1b[97m\x1b[48;5;236m'
      + padEndByWidth(title, cols - close.length) + close + '\x1b[0m');
  }

  _renderTabs(cols) {
    const normal = '\x1b[38;5;250m\x1b[48;5;238m';
    let line = '\x1b[2;1H' + normal;
    let remaining = cols;
    for (const item of this._tabItems(cols)) {
      const width = Math.min(item.width, remaining);
      if (!width) break;
      let style = normal;
      if (item.id) style = item.active ? '\x1b[97m\x1b[48;5;25m' : '\x1b[38;5;235m\x1b[48;5;250m';
      const close = item.id ? CLOSE : '';
      line += style + padEndByWidth(item.text, width - close.length) + close;
      remaining -= width;
    }
    process.stdout.write(line + normal + ' '.repeat(remaining) + '\x1b[0m');
  }

  // Start/stop spinner timer (100ms interval instead of every frame)
  _updateSpinTimer() {
    if (this.loading && !this._spinTimer) {
      this._spinTimer = setInterval(() => { this._dirty = true; }, 100);
    } else if (!this.loading && this._spinTimer) {
      clearInterval(this._spinTimer);
      this._spinTimer = null;
    }
  }

  _displayLine(cols) {
    const style = '\x1b[38;5;254m' + ADDRESS_BACKGROUND;
    if (this._dialog && this._dialog.type !== 'prompt') {
      const dialog = this._layoutDialog(cols);
      const text = dialog.text.slice(dialog.starts[dialog.page], dialog.starts[dialog.page + 1]);
      let pager = '';
      if (dialog.pagerWidth) {
        const current = dialog.page + 1, total = dialog.starts.length;
        const left = dialog.arrows && current > 1 ? '← ' : '';
        const right = dialog.arrows && current < total ? ' →' : '';
        pager = `${left}${current}/${total}${right}`.padEnd(dialog.pagerWidth);
      }
      return style + dialog.label + pager + padEndByWidth(text, dialog.bodyWidth);
    }
    let prefix;
    if (this.loading) {
      prefix = ' ' + SPINNER[this._spinIdx++ % SPINNER.length] + ' ';
    } else {
      prefix = '   ';
    }
    const full = this._navigation(cols) + prefix + (this._status || this.currentUrl);
    return style + padEndByWidth(full, cols);
  }

  // Keep scrolling on character boundaries and share geometry with mouse input.
  _editView(cols) {
    const prompt = this._dialog?.type === 'prompt';
    let label = '';
    if (prompt) {
      const hint = cols >= 48 ? DIALOG_KEYS + '  ' : '';
      const labelWidth = Math.max(0, cols - Math.max(10, Math.ceil(cols / 3)) - 3);
      label = padEndByWidth(hint + this._dialog.message, labelWidth).trimEnd();
    }
    const marker = this.fieldLabel ? ' ' + this.fieldLabel + ': ' : ' > ';
    const prefix = (this._navigation(cols) + label + marker).slice(0, Math.max(0, cols - 1));
    const prefixWidth = [...prefix].reduce((width, ch) => width + charWidth(ch.codePointAt(0)), 0);
    const maxW = cols - prefixWidth;
    const chars = [...(prompt ? this.text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ') : this.text)];
    const offsets = [0];
    for (const ch of chars) offsets.push(offsets.at(-1) + charWidth(ch.codePointAt(0)));

    let start = Math.min(this._scrollStart, this.cursor);
    // Reveal more text after deletion or enlargement, leaving room for the cursor.
    while (start > 0 && offsets.at(-1) - offsets[start - 1] < maxW) start--;
    const cursorWidth = this.cursor < chars.length ? offsets[this.cursor + 1] - offsets[this.cursor] : 1;
    while (start < this.cursor && offsets[this.cursor] - offsets[start] > Math.max(0, maxW - cursorWidth)) start++;
    this._scrollStart = start;

    let end = start;
    while (end < chars.length && offsets[end + 1] - offsets[start] <= maxW) end++;
    return {
      prefix, prefixWidth, start, display: chars.slice(start, end).join(''),
      width: offsets[end] - offsets[start],
      cursorCol: prefixWidth + offsets[this.cursor] - offsets[start] + 1,
    };
  }

  _editLine(cols, { prefix, prefixWidth, display, width } = this._editView(cols)) {
    const pad = ' '.repeat(cols - prefixWidth - width);
    if (this.selectAll) {
      return `${ADDRESS_BACKGROUND}\x1b[97m${prefix}\x1b[7m${display}\x1b[27m${pad}`;
    }
    return `\x1b[97m${ADDRESS_BACKGROUND}${prefix}${display}${pad}`;
  }

  // col is a 1-based terminal column; either half of a wide character selects it.
  handleClick(col) {
    if (!this.editing) return;
    const total = process.stdout.columns || 80;
    const cols = total - this._toolbarButtons(total).length;
    const { prefixWidth, start, display } = this._editView(cols);
    const target = Math.max(0, Math.min(cols, col) - prefixWidth - 1);
    this.cursor = start;
    let width = 0;
    for (const ch of display) {
      const cw = charWidth(ch.codePointAt(0));
      if (width + cw > target) break;
      width += cw;
      this.cursor++;
    }
    this._deselect();
    this.render();
  }

  // Start editing mode (returns URL via Promise)
  startEditing({ text = this.currentUrl, label = null } = {}) {
    this.fieldLabel = label;
    this._startEditing(text);
    return new Promise(resolve => { this._resolve = resolve; });
  }

  _startEditing(text) {
    this.editing = true;
    this.selectAll = true;
    this.text = text;
    this.cursor = [...this.text].length;
    this._scrollStart = 0;
    showCursor();
    this.render();
  }

  cancelEditing() {
    if (this.editing) this._finishEditing(null);
  }

  // End editing mode
  _finishEditing(result) {
    this.editing = false;
    hideCursor();

    let value = result;
    if (result && !this.fieldLabel) {
      value = toURL(result);
      if (value === null) {
        // Bookmark not found
        this.setStatus('Bookmark not found');
        setTimeout(() => this.clearStatus(), 2000);
      }
    }

    this.fieldLabel = null;
    this.render();
    if (this._resolve) {
      this._resolve(value);
      this._resolve = null;
    }
  }

  // Clear selection
  _deselect() { this.selectAll = false; }

  // If selected, replace all on input/delete
  _clearIfSelected() {
    if (this.selectAll) {
      this.text = '';
      this.cursor = 0;
      this.selectAll = false;
    }
  }

  // Insert text (for paste)
  insertText(str) {
    if (!this.editing) return;
    this._clearIfSelected();
    const chars = [...this.text];
    const input = [...str];
    this.text = chars.slice(0, this.cursor).join('') + str + chars.slice(this.cursor).join('');
    this.cursor += input.length;
    this.render();
  }

  // Handle key input during editing (returns true if consumed)
  handleInput(str) {
    if (!this.editing) return false;

    // Enter → confirm
    if (str === '\r' || str === '\n') {
      const text = this.text.trim();
      this._finishEditing(this.fieldLabel ? text : text || null);
      return true;
    }

    // Escape → cancel
    if (str === '\x1b') {
      this._finishEditing(null);
      return true;
    }

    // Ctrl+C → cancel
    if (str === '\x03') {
      this._finishEditing(null);
      return true;
    }

    // Ctrl+U → clear all
    if (str === '\x15') {
      this.text = '';
      this.cursor = 0;
      this._deselect();
      this.render();
      return true;
    }

    // Ctrl+A → select all
    if (str === '\x01') {
      this.selectAll = true;
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Ctrl+E → move to end
    if (str === '\x05') {
      this._deselect();
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Ctrl+W → delete word
    if (str === '\x17') {
      this._clearIfSelected();
      const chars = [...this.text];
      const before = chars.slice(0, this.cursor).join('');
      const after = chars.slice(this.cursor).join('');
      const trimmed = before.replace(/\S+\s*$/, '');
      this.text = trimmed + after;
      this.cursor = [...trimmed].length;
      this.render();
      return true;
    }

    // Backspace
    if (str === '\x7f' || str === '\x08') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor > 0) {
        const chars = [...this.text];
        chars.splice(this.cursor - 1, 1);
        this.text = chars.join('');
        this.cursor--;
      }
      this.render();
      return true;
    }

    // Delete
    if (str === '\x1b[3~') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor < [...this.text].length) {
        const chars = [...this.text];
        chars.splice(this.cursor, 1);
        this.text = chars.join('');
      }
      this.render();
      return true;
    }

    // Left arrow → deselect and move to start
    if (str === '\x1b[D' || str === '\x1bOD') {
      if (this.selectAll) { this.cursor = 0; this._deselect(); }
      else if (this.cursor > 0) this.cursor--;
      this.render();
      return true;
    }

    // Right arrow → deselect and move to end
    if (str === '\x1b[C' || str === '\x1bOC') {
      if (this.selectAll) { this._deselect(); }
      else if (this.cursor < [...this.text].length) this.cursor++;
      this.render();
      return true;
    }

    // Home
    if (HOME_KEYS.has(str)) {
      this._deselect();
      this.cursor = 0;
      this.render();
      return true;
    }

    // End
    if (END_KEYS.has(str)) {
      this._deselect();
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Normal character input → replace all if selected
    if (!str.startsWith('\x1b') && str.charCodeAt(0) >= 32) {
      this._clearIfSelected();
      const chars = [...this.text];
      const input = [...str];
      this.text = chars.slice(0, this.cursor).join('') + str + chars.slice(this.cursor).join('');
      this.cursor += input.length;
      this.render();
      return true;
    }

    return true; // Consume all input while editing
  }
}
