// Reads the same public playlist pages as a signed-out browser.
// YouTube may change these page structures; failures must preserve the last complete list.
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);
const cleanTitle = title => title.replace(/^.*?\)\s*(?=\d+화)/, '').replace(/(\d+화)_/, '$1 · ');

export function parseInitialData(html) {
  const match = /(?:var\s+)?ytInitialData\s*=\s*/.exec(html);
  if (!match) throw new Error('Playlist page data missing');
  const start = match.index + match[0].length;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  throw new Error('Incomplete playlist page data');
}

export function scanPlaylistPage(root) {
  const items = [], tokens = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    const old = value.playlistVideoRenderer;
    const modern = value.lockupViewModel;
    const id = old?.videoId || (modern?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? modern.contentId : null);
    const title = old?.title?.simpleText || old?.title?.runs?.map(run => run.text).join('') || modern?.metadata?.lockupMetadataViewModel?.title?.content;
    if (validId(id) && typeof title === 'string' && title.trim() && old?.isPlayable !== false && !['Private video', 'Deleted video'].includes(title)) items.push({ id, title: cleanTitle(title) });
    const continuation = value.continuationItemRenderer?.continuationEndpoint?.continuationCommand
      || value.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand;
    if (typeof continuation?.token === 'string') tokens.push(continuation.token);
    for (const child of Object.values(value)) visit(child);
  }
  visit(root);
  return { items, tokens };
}

export async function fetchPublicPlaylist({ playlistId, fetcher = fetch }) {
  const url = new URL('https://www.youtube.com/playlist');
  url.search = new URLSearchParams({ list: playlistId, hl: 'ko' });
  const first = await fetcher(url, { signal: AbortSignal.timeout(12000) });
  if (!first.ok) throw new Error('Playlist page unavailable');
  const html = await first.text();
  const data = parseInitialData(html);
  let page = scanPlaylistPage(data.contents);
  if (!page.items.length) throw new Error('No public videos on playlist page');
  const clientVersion = html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1];
  const videos = new Map(page.items.map(item => [item.id, item]));
  const seen = new Set();
  while (page.tokens.length) {
    const token = page.tokens[0];
    if (!clientVersion || seen.has(token) || seen.size >= 20) throw new Error('Invalid playlist pagination');
    seen.add(token);
    // This is the public website's pagination request, not Google YouTube Data API.
    const next = await fetcher('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion, hl: 'ko', gl: 'KR' } }, continuation: token })
    });
    if (!next.ok) throw new Error('Playlist next page unavailable');
    page = scanPlaylistPage(await next.json());
    if (!page.items.length) throw new Error('Incomplete playlist pagination');
    for (const item of page.items) videos.set(item.id, item);
  }
  return [...videos.values()];
}
