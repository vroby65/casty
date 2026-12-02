// Bookmarks
// Reads ~/.casty/bookmarks.json, searchable via /b in the address bar

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

const bookmarkPath = join(homedir(), '.casty', 'bookmarks.json');

// Load bookmarks (normalized to [{ name, url }, ...])
export function loadBookmarks() {
  const data = loadJsonFile(bookmarkPath, []);
  // { "name": "url", ... } object format
  const entries = Array.isArray(data) ? data
    : data && typeof data === 'object' ? Object.entries(data).map(([name, url]) => ({ name, url }))
      : [];
  return entries.filter(entry => typeof entry?.name === 'string' && entry.name
    && typeof entry.url === 'string' && entry.url);
}

// Search bookmarks by query (case-insensitive partial match on name/URL)
export function searchBookmarks(query) {
  const bookmarks = loadBookmarks();
  if (!query) return bookmarks;
  const q = query.toLowerCase();
  return bookmarks.filter(b =>
    b.name.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)
  );
}
