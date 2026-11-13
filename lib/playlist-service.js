import { readSnapshot, createPlaylistService } from '../playlist.js';

let service;
export async function getPlaylist() {
  if (!service) service = (async () => {
    const store = process.env.VERCEL ? (await import('@vercel/functions')).getCache() : null;
    return createPlaylistService({ snapshot: await readSnapshot(), apiKey: process.env.YOUTUBE_API_KEY || '', store });
  })().catch(error => { service = null; throw error; });
  return (await service)();
}
