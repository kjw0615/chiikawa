import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlaylistService, REFRESH_MS, readSnapshot } from './playlist.js';

const snapshot = [{ id: 'kzAfNg6pAvI', title: '1화 · 푸딩' }];
const item = (id, title) => ({ snippet: { resourceId: { videoId: id }, title }, status: { privacyStatus: 'public' } });
const response = data => ({ ok: true, json: async () => data });

test('snapshot works without an API key or an upstream request', async () => {
  const get = createPlaylistService({ snapshot, fetcher: () => { throw Error('must not fetch'); } });
  const result = await get();
  assert.equal(result.configured, false); assert.deepEqual(result.items, snapshot);
  const saved = await readSnapshot(); assert.equal(saved.length, 248);
});

test('all pages, deduplication, unavailable filtering, concurrent requests and cache', async () => {
  let clock = 1000, calls = 0;
  const get = createPlaylistService({ snapshot, apiKey: 'test-key', now: () => clock, fetcher: async url => {
    calls++;
    assert.equal(url.searchParams.get('maxResults'), '50');
    if (!url.searchParams.has('pageToken')) return response({ items: [item('kzAfNg6pAvI', '1화_푸딩')], nextPageToken: 'next' });
    return response({ items: [item('kzAfNg6pAvI', 'duplicate'), item('DPtH56UV3dQ', '2화_스핑크스'), item('iysnbOGpvAU', 'Deleted video')] });
  } });
  const [a, b] = await Promise.all([get(), get()]);
  assert.equal(calls, 2); assert.equal(a.items.length, 2); assert.deepEqual(a, b);
  assert.equal(a.items[1].title, '2화 · 스핑크스');
  await get(); assert.equal(calls, 2);
  clock += REFRESH_MS; await get(); assert.equal(calls, 4);
});

test('a failed later page keeps the last complete list and backs off', async () => {
  let clock = 1000, failing = false, calls = 0;
  const get = createPlaylistService({ snapshot, apiKey: 'test-key', now: () => clock, fetcher: async url => {
    calls++;
    if (failing) {
      if (url.searchParams.has('pageToken')) throw Error('network failed');
      return response({ items: [item('iysnbOGpvAU', '3화')], nextPageToken: 'broken' });
    }
    return response({ items: [item('DPtH56UV3dQ', '2화')] });
  } });
  assert.equal((await get()).items[0].id, 'DPtH56UV3dQ');
  failing = true; clock += REFRESH_MS;
  const failed = await get(); assert.equal(failed.stale, true); assert.equal(failed.items[0].id, 'DPtH56UV3dQ');
  const count = calls; await get(); assert.equal(calls, count);
});

test('initial API failure falls back without exposing credentials', async () => {
  const get = createPlaylistService({ snapshot, apiKey: 'secret-test-key', fetcher: async () => ({ ok: false }) });
  const result = await get(); assert.equal(result.stale, true); assert.equal(result.source, 'snapshot');
  assert.equal(JSON.stringify(result).includes('secret-test-key'), false);
});
