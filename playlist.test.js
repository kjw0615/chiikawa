import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPlaylistService, REFRESH_MS, readSnapshot, weeklySlot } from './playlist.js';
import { fetchPublicPlaylist, parseInitialData, scanPlaylistPage } from './public-playlist.js';
import cronHandler from './api/cron/playlist.js';
const one = { id: 'kzAfNg6pAvI', title: '1화 · 푸딩' };
const two = { id: 'DPtH56UV3dQ', title: '2화 · 스핑크스' };
const old = item => ({ playlistVideoRenderer: { videoId: item.id, title: { runs: [{ text: item.title }] } } });
const modern = item => ({ lockupViewModel: { contentId: item.id, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: item.title } } } } });
const continuation = token => ({ continuationItemViewModel: { continuationCommand: { innertubeCommand: { continuationCommand: { token } } } } });
function pageResponse(items) { return { ok: true, text: async () => `<script>var ytInitialData = ${JSON.stringify({ contents: items })};</script><script>{"INNERTUBE_CLIENT_VERSION":"test-version"}</script>` }; }

test('public pages support old and new video structures and balanced JSON strings', () => {
 const data = parseInitialData(`<script>var ytInitialData = {"contents":[{"text":"brace } and quote \\\""}]};</script>`);
 assert.equal(data.contents.length, 1);
 const page = scanPlaylistPage([old(one), modern(two), continuation('next')]);
 assert.deepEqual(page.items, [one, two]); assert.deepEqual(page.tokens, ['next']);
});

test('public pagination reads all pages without a Google API key', async () => {
 const calls = [];
 const items = await fetchPublicPlaylist({ playlistId: 'PLRU7nJfHLAe8', fetcher: async (url, options) => {
  calls.push(String(url)); assert(!String(url).includes('key='));
  if (calls.length === 1) return pageResponse([modern(one), continuation('next')]);
  assert.equal(JSON.parse(options.body).continuation, 'next');
  return { ok: true, json: async () => ({ items: [modern(one), old(two)] }) };
 } });
 assert.deepEqual(items, [one, two]); assert.equal(calls.length, 2);
 assert(calls.every(url => url.startsWith('https://www.youtube.com/')));
});

test('failed or empty continuation rejects incomplete lists', async () => {
 for (const ok of [false,true]) await assert.rejects(fetchPublicPlaylist({playlistId:'test',fetcher:async url=> String(url).includes('/playlist?') ? pageResponse([old(one),continuation('next')]) : {ok,json:async()=>({})}}));
});

test('initial fetch failure retains bundled episodes; current snapshot includes newest supplied videos', async () => {
 const get = createPlaylistService({ snapshot:[one], loadPlaylist:async()=>{throw Error('unavailable');} });
 const result = await get(); assert.equal(result.stale,true);assert.deepEqual(result.items,[one]);
 const saved = await readSnapshot();assert.equal(saved.length,254);assert.equal(saved.at(-1).id,'WFL-LLx5mLQ');
});

test('concurrent requests share one refresh and existing episodes survive omissions', async () => {
 let clock=1000,calls=0;
 const get=createPlaylistService({snapshot:[one],now:()=>clock,loadPlaylist:async()=>{calls++;return [two];}});
 const [a,b]=await Promise.all([get(),get()]);assert.equal(calls,1);assert.deepEqual(a.items,[one,two]);assert.deepEqual(a,b);
 await get();assert.equal(calls,1);clock+=REFRESH_MS;await get();assert.equal(calls,2);
});

test('failed refresh preserves complete cache and backs off', async () => {
 let clock=1000,failing=false,calls=0;
 const get=createPlaylistService({snapshot:[one],now:()=>clock,loadPlaylist:async()=>{calls++;if(failing)throw Error('failed');return [two];}});
 await get();clock+=REFRESH_MS;failing=true;
 const result=await get();assert.equal(result.stale,true);assert.equal(result.items.length,2);
 const before=calls;await get();assert.equal(calls,before);
});

test('weekly boundary is Thursday 09:30 Korea time', () => {
 assert.equal(new Date(weeklySlot(Date.parse('2026-11-19T09:29:59+09:00'))).toISOString(),'2026-11-12T00:30:00.000Z');
 assert.equal(new Date(weeklySlot(Date.parse('2026-11-19T09:30:00+09:00'))).toISOString(),'2026-11-19T00:30:00.000Z');
});

test('new Vercel function instance reuses shared weekly cache', async () => {
 let clock=Date.parse('2026-11-18T18:00:00+09:00'),calls=0;const values=new Map();
 const options={snapshot:[one],now:()=>clock,store:{get:async k=>values.get(k),set:async(k,v)=>values.set(k,v)},loadPlaylist:async()=>{calls++;return [one,two];}};
 await createPlaylistService(options)();const next=createPlaylistService(options);await next();assert.equal(calls,1);
 clock=Date.parse('2026-11-19T09:30:00+09:00');await next();assert.equal(calls,2);
});

test('cron rejects missing configuration and unauthorized requests', async () => {
 const original=process.env.CRON_SECRET;
 try {
 const res=()=>({setHeader(){},end(body){this.body=body;}});
 delete process.env.CRON_SECRET;const missing=res();await cronHandler({method:'GET',headers:{}},missing);assert.equal(missing.statusCode,503);
 process.env.CRON_SECRET='test-secret';const invalid=res();await cronHandler({method:'GET',headers:{authorization:'Bearer wrong'}},invalid);assert.equal(invalid.statusCode,401);
 const method=res();await cronHandler({method:'POST',headers:{}},method);assert.equal(method.statusCode,405);
 }finally{if(original===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=original;}
});

test('Vercel schedule remains Thursday 00:30 UTC', async () => {
 const config=JSON.parse(await readFile(new URL('./vercel.json',import.meta.url),'utf8'));
 assert.deepEqual(config.crons,[{path:'/api/cron/playlist',schedule:'30 0 * * 4'}]);
});
