import { expect, it, vi } from 'vitest';
import { buildV3Payload, decodeChunks } from '../src/lib/chunks';
import { compileFolders, createPageLookup, matchesQuery, searchText } from '../src/lib/features';
import { makeBookmark } from '../src/lib/bookmark';
import { defaultState } from '../src/lib/storage';

it('prioritizes exact matches and preserves port, query and hash routes', () => {
  const state = defaultState();
  const urls = ['https://x.test/a/', 'https://x.test/a', 'https://x.test/a#/one'];
  const items = urls.map(url => makeBookmark({ url, title: url }, state.settings, 1));
  const find = createPageLookup(items);
  expect(find(urls[1])).toBe(items[1]);
  expect(find('http://www.x.test/a?utm_source=one')).toBe(items[0]);
  expect(find('https://x.test/a?different=1')).toBeUndefined();
  expect(find('https://x.test:9000/a')).toBeUndefined();
  expect(find('https://x.test/a#/two')).toBeUndefined();
  expect(find('http://www.x.test/a#/one')).toBe(items[2]);
  expect(createPageLookup(items.slice(2))(urls[1])).toBeUndefined();
});

it('shares search text across folder queries without retaining changed group names', () => {
  const item = makeBookmark({ url: 'https://x.test', title: 'Design', groupId: 'g', tags: ['UI'] }, defaultState().settings, 1);
  const ctx = { groupPathText: new Map([['g', 'Work']]), text: new Map() };
  const queries = compileFolders([{ id: 's', name: 'test', color: '', order: 0, createdAt: 0, query: 'design tag:ui domain:x.test group:work' }]);
  expect(matchesQuery(item, queries.get('s')!, ctx)).toBe(true);
  expect(ctx.text.get(item)).toBe(searchText(item, ctx));
  expect(searchText(item, { groupPathText: new Map() })).not.toContain('work');
});

it('reuses unchanged compressed chunks and invalidates changed content', async () => {
  const state = defaultState();
  state.bookmarks = Array.from({ length: 500 }, (_, i) =>
    makeBookmark({ title: '书签 ' + i, url: 'https://test.local/' + i }, state.settings, i));
  const original = await buildV3Payload(state);
  const Original = CompressionStream
  const spy = vi.fn((format: CompressionFormat) => new Original(format))
  vi.stubGlobal('CompressionStream', spy);
  try {
    expect(await buildV3Payload(state)).toEqual(original);
    expect(spy).not.toHaveBeenCalled();
    state.bookmarks[0].title = '更新 0';
    const edited = await buildV3Payload(state);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await decodeChunks(edited.bmChunks, true)).toEqual(state.bookmarks);
  } finally {
    vi.unstubAllGlobals();
  }
});
