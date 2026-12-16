import { retain, restorePart, compareHistory } from '../src/lib/history';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultState } from '../src/lib/storage';
import { makeBookmark } from '../src/lib/bookmark';
import { capacity, previewImport } from '../src/lib/imports';
import { suggestGroups } from '../src/lib/suggestions';
import { decrypt, encrypt, endpoint, remoteFile } from '../src/lib/vault';

afterEach(() => vi.unstubAllGlobals());

function library() {
  const state = defaultState();
  state.groups = ['Docs', 'Work'].map(name => ({ name, id: name, color: '', order: 0, createdAt: 1, parentId: null }));
  state.bookmarks = ['https://one.test/', 'https://one.test/b', 'https://two.test/'].map((url, i) =>
    makeBookmark({ url, title: i === 2 ? 'Work news' : 'Page', groupId: i ? null : 'Docs' }, state.settings, i));
  return state;
}

it('previews duplicate URLs without mutating the library, and preserves full backups', async () => {
  const base = library();
  const newItem = { ...base.bookmarks[0], id: 'dup', url: 'https://one.test/?utm_source=a' };
  const input = { ...base, bookmarks: [...base.bookmarks, newItem] };
  const html = await previewImport(base, input, 'HTML', false);
  expect(html.skipped).toBe(1);
  expect(html.next.bookmarks).toHaveLength(3);
  const json = await previewImport(base, input, 'JSON', false);
  expect(json.next.bookmarks).toHaveLength(4);
  expect(base.bookmarks).toHaveLength(3);
});

it('blocks oversized settings only in Chrome mode', async () => {
  const state = library();
  state.settings.browserSync.folderMap = { folder: '测'.repeat(4000) };
  expect((await capacity(state, false)).error).toMatch(/8 KB/);
  expect((await capacity(state, true)).error).toBe('');
});

it('suggests by site or title, ignoring ambiguous sites, archived and already assigned items', () => {
  const { bookmarks, groups } = library();
  const result = suggestGroups(bookmarks, groups);
  expect([...result.values()].map(g => g.name)).toEqual(['Docs', 'Work']);
  bookmarks.push({ ...bookmarks[0], id: 'other', groupId: 'Work' });
  bookmarks[2].archived = true;
  expect(suggestGroups(bookmarks, groups).size).toBe(0);
});

it('authenticates encrypted backups and rejects incorrect passwords and altered data', async () => {
  const state = library();
  const text = await encrypt(state, 'test-key');
  expect(text).not.toContain('one.test');
  expect(await decrypt(text, 'test-key')).toEqual(state);
  await expect(decrypt(text, 'wrong')).rejects.toThrow();
  const record = JSON.parse(text);
  record.data = (record.data[0] === 'A' ? 'B' : 'A') + record.data.slice(1);
  await expect(decrypt(JSON.stringify(record), 'test-key')).rejects.toThrow();
});

it('prevents WebDAV overwrite on revision conflict and forbids URL credentials', async () => {
  expect(() => endpoint('http://test.local/b')).toThrow();
  expect(() => endpoint('https://me:pass@test.local/b')).toThrow();
  const state = library();
  const response = new Response(await encrypt(state, 'pw'), { headers: { etag: '"rev"' } });
  const fetch = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(new Response(null, { status: 412 }));
  vi.stubGlobal('fetch', fetch);
  const file = await remoteFile(endpoint('https://test.local/b'), 'name', 'secret', 'pw');
  expect(file.state).toEqual(state);
  await expect(file.upload(state)).rejects.toThrow('远端已变化');
  expect(fetch.mock.calls[1][1].headers['If-Match']).toBe('"rev"');
  expect(fetch.mock.calls[1][1].redirect).toBe('error');
});

it('creates a new encrypted WebDAV file conditionally and refuses weak validators', async () => {
  const state = library();
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const address = endpoint('https://dav.test/library');
  const file = await remoteFile(address, '', '', 'pw');
  await file.upload(state);
  expect(fetch.mock.calls[1][1].headers['If-None-Match']).toBe('*');
  const text = fetch.mock.calls[1][1].body;
  expect(await decrypt(text, 'pw')).toEqual(state);
  fetch.mockResolvedValueOnce(new Response(text, { headers: { etag: 'W/"rev"' } }));
  const weak = await remoteFile(address, '', '', 'pw');
  await expect(weak.upload(state)).rejects.toThrow('强 ETag');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('retains newest snapshots within age and byte limits', () => {
  const now = Date.now();
  const list = [0, 2, 8, 31].map(days => ({
    id: String(days), key: String(days), reason: 'test', size: 10, at: now - days * 86400000,
  }));
  expect(retain(list, now, 7, 100)).toEqual(list.slice(0, 2));
  expect(retain(list, now, 30, 100)).toEqual(list.slice(0, 3));
  expect(retain(list, now, 30, 15)).toEqual(list.slice(0, 1));
});

it('compares revisions and restores one item or a subtree without deleting unrelated edits', () => {
  const old = library();
  old.groups[1].parentId = 'Docs';
  old.bookmarks[1].groupId = 'Work';
  const live = defaultState();
  live.bookmarks = [{ ...old.bookmarks[2], title: 'edited' }];
  expect(compareHistory(live, old)).toEqual({ added: 2, changed: 1, removed: 0 });
  const item = restorePart(live, old, { kind: 'bookmark', id: old.bookmarks[1].id });
  expect(item.groups).toHaveLength(2);
  expect(item.bookmarks).toHaveLength(2);
  const group = restorePart(live, old, { kind: 'group', id: 'Docs' });
  expect(group.bookmarks).toHaveLength(3);
  expect(group.bookmarks[0].title).toBe('edited');
  expect(live.bookmarks).toHaveLength(1);
  old.settings.pinHash = 'other';
  expect(() => restorePart(live, old, { kind: 'group', id: 'Docs' })).toThrow();
});
