import { readFile } from 'node:fs/promises';
import { fetchPublicPlaylist } from './public-playlist.js';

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

export function createPlaylistService({ snapshot, fetcher = fetch, now = Date.now, store = null, loadPlaylist = () => fetchPublicPlaylist({ playlistId: PLAYLIST_ID, fetcher }) }) {
  let live = null, updatedAt = null, retryAt = 0, pending = null;
  const cacheKey = `chiikawa:${PLAYLIST_ID}:public-weekly-v1`;
  async function refresh() {
    const fetched = await loadPlaylist();
    if (!Array.isArray(fetched) || !fetched.length || !fetched.every(item => validId(item.id) && typeof item.title === 'string' && item.title.trim())) throw new Error('Invalid playlist response');
    // Additions only: don't lose known episodes if YouTube removes or omits an entry.
    const merged = new Map((live || snapshot).map(item => [item.id, item]));
    for (const item of fetched) merged.set(item.id, item);
    const items = [...merged.values()];
    // Publish only a complete fetch; failed later pages must not truncate the list.
    const timestamp = now();
    if (store) await store.set(cacheKey, { items, updatedAt: timestamp }, { ttl: 30 * 24 * 60 * 60 });
    live = items; updatedAt = timestamp; retryAt = 0;
  }
  return async function getPlaylist() {
    const schedule = { refreshMs: REFRESH_MS, schedule: SCHEDULE_LABEL, nextRefreshAt: new Date(weeklySlot(now()) + REFRESH_MS).toISOString() };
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
