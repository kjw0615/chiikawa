import { readFile } from 'node:fs/promises';

export const PLAYLIST_ID = 'PLRU7nJfHLAe8';
export const REFRESH_MS = 10 * 60 * 1000;
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);

export async function readSnapshot() {
  const source = await readFile(new URL('./public/episodes.js', import.meta.url), 'utf8');
  const content = source.match(/`([\s\S]*?)`/)?.[1];
  if (!content) throw new Error('Playlist snapshot missing');
  return content.trim().split('\n').map(line => {
    const [id, title] = line.trim().split('|'); return { id, title };
  }).filter(item => validId(item.id) && item.title);
}

export function createPlaylistService({ snapshot, apiKey = '', fetcher = fetch, now = Date.now }) {
  let live = null, updatedAt = null, retryAt = 0, pending = null;
  async function refresh() {
    const items = [], seen = new Set(), tokens = new Set();
    let pageToken = '';
    do {
      if (tokens.has(pageToken)) throw new Error('Repeated page token');
      tokens.add(pageToken);
      const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
      url.search = new URLSearchParams({ part: 'snippet,status', playlistId: PLAYLIST_ID, maxResults: '50', key: apiKey, ...(pageToken ? { pageToken } : {}) });
      const response = await fetcher(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('YouTube request failed');
      const data = await response.json();
      if (!Array.isArray(data.items)) throw new Error('Invalid playlist response');
      for (const item of data.items) {
        const id = item.snippet?.resourceId?.videoId, title = item.snippet?.title;
        if (!validId(id) || typeof title !== 'string' || !title.trim() || seen.has(id) || item.status?.privacyStatus === 'private' || ['Private video', 'Deleted video'].includes(title)) continue;
        seen.add(id); items.push({ id, title: title.replace(/^.*?\)\s*(?=\d+화)/, '').replace(/(\d+화)_/, '$1 · ') });
      }
      pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
    } while (pageToken);
    if (!items.length) throw new Error('Empty playlist response');
    // Publish only a complete fetch; failed later pages must not truncate the list.
    live = items; updatedAt = now(); retryAt = updatedAt + REFRESH_MS;
  }
  return async function getPlaylist() {
    if (!apiKey) return { items: snapshot, source: 'snapshot', configured: false, updatedAt: null, stale: false, refreshMs: REFRESH_MS };
    if (now() >= retryAt) {
      if (!pending) pending = refresh().catch(() => { retryAt = now() + 60000; }).finally(() => { pending = null; });
      await pending;
    }
    return { items: live || snapshot, source: live ? 'youtube' : 'snapshot', configured: true, updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null, stale: !live || now() >= updatedAt + REFRESH_MS, refreshMs: REFRESH_MS };
  };
}
