import { getPlaylist } from '../lib/playlist-service.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method)) { res.statusCode = 405; return res.end(); }
  try {
    const data = await getPlaylist();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = 200; res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
  } catch { res.statusCode = 503; res.end(JSON.stringify({ error: 'Playlist temporarily unavailable' })); }
}
