import { readFile } from 'node:fs/promises';

export const PLAYLIST_ID = 'PLRU7nJfHLAe8';
export const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const SCHEDULE_LABEL = '매주 목요일 오전 9시 30분 (한국 시간)';
export function weeklySlot(time) {
  const date = new Date(time);
  date.setUTCHours(0, 30, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 3) % 7);
  if (date.getTime() > time) date.setUTCDate(date.getUTCDate() - 7);
  return date.getTime();
}
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);

export async function readSnapshot() {
  const source = await readFile(new URL('./public/episodes.js', import.meta.url), 'utf8');
  const content = source.match(/`([\s\S]*?)`/)?.[1];
  if (!content) throw new Error('Playlist snapshot missing');
  return content.trim().split('\n').map(line => {
    const [id, title] = line.trim().split('|'); return { id, title };
  }).filter(item => validId(item.id) && item.title);
}

export function createPlaylistService({ snapshot, apiKey = '', fetcher = fetch, now = Date.now, store = null }) {
  let live = null, updatedAt = null, retryAt = 0, pending = null;
  const cacheKey = `chiikawa:${PLAYLIST_ID}:weekly-v1`;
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
    const timestamp = now();
    if (store) await store.set(cacheKey, { items, updatedAt: timestamp }, { ttl: 30 * 24 * 60 * 60 });
    live = items; updatedAt = timestamp; retryAt = 0;
  }
  return async function getPlaylist() {
    const schedule = { refreshMs: REFRESH_MS, schedule: SCHEDULE_LABEL, nextRefreshAt: new Date(weeklySlot(now()) + REFRESH_MS).toISOString() };
    if (!apiKey) return { items: snapshot, source: 'snapshot', configured: false, updatedAt: null, stale: false, ...schedule };
    if (store) {
      try {
        const saved = await store.get(cacheKey);
        if (Array.isArray(saved?.items) && saved.items.length && saved.items.every(item => validId(item.id) && typeof item.title === 'string') && Number.isFinite(saved.updatedAt) && (!updatedAt || saved.updatedAt > updatedAt)) {
          live = saved.items; updatedAt = saved.updatedAt;
        }
      } catch { /* Keep the last complete local result when cache reads fail. */ }
    }
    if ((!live || updatedAt < weeklySlot(now())) && now() >= retryAt) {
      if (!pending) pending = refresh().catch(() => { retryAt = now() + 60000; }).finally(() => { pending = null; });
      await pending;
    }
    return { items: live || snapshot, source: live ? 'youtube' : 'snapshot', configured: true, updatedAt: updatedAt !== null ? new Date(updatedAt).toISOString() : null, stale: !live || updatedAt < weeklySlot(now()), ...schedule };
  };
}
