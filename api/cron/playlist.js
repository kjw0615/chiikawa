import { timingSafeEqual } from 'node:crypto';
import { getPlaylist } from '../../lib/playlist-service.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.statusCode = 405; return res.end(); }
  const secret = process.env.CRON_SECRET;
  if (!secret) { res.statusCode = 503; return res.end('CRON_SECRET is not configured'); }
  const expected = Buffer.from(`Bearer ${secret}`), supplied = Buffer.from(req.headers.authorization || '');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) { res.statusCode = 401; return res.end('Unauthorized'); }
  try {
    const data = await getPlaylist();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = data.configured && !data.stale && data.source === 'youtube' ? 200 : 503;
    res.end(JSON.stringify({ ok: res.statusCode === 200, count: data.items.length, updatedAt: data.updatedAt, nextRefreshAt: data.nextRefreshAt }));
  } catch { res.statusCode = 503; res.end('Playlist refresh failed'); }
}
