// Bookmarks
// Reads ~/.casty/bookmarks.json, searchable via /b in the address bar

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile, updateJsonFile } from './config.js';

const bookmarkPath = join(homedir(), '.casty', 'bookmarks.json');

function bookmarkEntries(data) {
  // { "name": "url", ... } object format
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') return Object.entries(data).map(([name, url]) => ({ name, url }));
  return null;
}

export function loadBookmarks() {
  return (bookmarkEntries(loadJsonFile(bookmarkPath, [])) || []).filter(entry => typeof entry?.name === 'string' && entry.name
    && typeof entry.url === 'string' && entry.url);
}

export function addBookmark(name, url) {
  return updateJsonFile(bookmarkPath, [], data => {
    const entries = bookmarkEntries(data);
    if (!entries) throw new Error('Invalid bookmarks.json');
    if (entries.some(entry => entry?.url === url)) return data;
    return [...entries, { name, url }];
  });
}

export function removeBookmark({ name, url }) {
  return updateJsonFile(bookmarkPath, [], data => {
    const entries = bookmarkEntries(data);
    if (!entries) throw new Error('Invalid bookmarks.json');
    const index = entries.findIndex(entry => entry?.name === name && entry.url === url);
    if (index < 0) return data;
    const remaining = entries.filter((_, position) => position !== index);
    return Array.isArray(data) ? remaining : Object.fromEntries(remaining.map(entry => [entry.name, entry.url]));
  });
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
