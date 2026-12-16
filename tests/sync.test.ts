import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { DamagedData, defaultState, loadState, saveState, VersionChanged } from '../src/lib/storage';
import { readBackups, isDraft } from '../src/lib/backups';
import { consumeQueues } from '../src/lib/pending';
import { makeBookmark } from '../src/lib/bookmark';
import { accessibleLibrary, updateTrash } from '../src/lib/visibility';
import { SyncController } from '../src/store/syncController';
import { createPageLookup } from '../src/lib/features';

function area() {
  const data: Record<string, any> = {};
  return {
    data,
    get: vi.fn(async (key: string | null) => structuredClone(key ? { [key]: data[key] } : data)),
    set: vi.fn(async (values: object) => { Object.assign(data, JSON.parse(JSON.stringify(values))); }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of [keys].flat()) delete data[key];
    }),
  };
}
let sync: ReturnType<typeof area>, local: ReturnType<typeof area>;
const listeners = new Set<Function>();
const stops: Array<() => void> = [];
function start() {
  const c = new SyncController();
  stops.push(c.start());
  return c;
}
const locks = new Map<string, Promise<unknown>>();
async function idle() {
  while (locks.size) await Promise.all([...locks.values()]);
}
beforeEach(() => {
  sync = area();
  local = area();
  vi.stubGlobal('chrome', { storage: { sync, local, onChanged: {
    addListener: (f: Function) => listeners.add(f), removeListener: (f: Function) => listeners.delete(f),
  } } });
  vi.stubGlobal('navigator', { locks: { request: (name: string, run: () => Promise<void>) => {
    const job = (locks.get(name) ?? Promise.resolve()).then(run);
    const end = job.catch(() => {}).finally(() => { if (locks.get(name) === end) locks.delete(name); });
    locks.set(name, end);
    return job;
  } } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  stops.splice(0).forEach(stop => stop());
  await idle();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function library() {
  const state = defaultState();
  state.settings.pinHash = 'pin';
  state.groups = ['private', 'child'].map((id, i) => ({
    id, name: id, private: !i, parentId: i ? 'private' : null, color: 'red', order: i, createdAt: 1,
  }));
  state.bookmarks = [0, 1, 2, 3].map(i => ({
    ...makeBookmark({ title: String(i), url: 'https://test.local/' + i }, state.settings, i + 1),
    groupId: i % 2 ? 'child' : null, archived: i === 0, deletedAt: i > 1 ? 1 : undefined,
  }));
  return state;
}
async function seed() {
  return saveState(library(), (await loadState()).revision);
}

it.each([1, 2, 3])('reads v%i and upgrades without deleting anything before commit', async format => {
  const s = library();
  if (format === 3) await saveState(s, (await loadState()).revision);
  else {
    sync.data['mn:meta'] = { format, updatedAt: 1, bmChunks: 1, grChunks: 1, dataChunks: 1 };
    sync.data['mn:settings'] = s.settings;
    if (format === 1) Object.assign(sync.data, { 'mn:bm:0': s.bookmarks, 'mn:gr:0': s.groups });
    else sync.data['mn:data:0'] = gzipSync(JSON.stringify(s)).toString('base64');
  }
  const cloud = await loadState();
  expect(cloud.state.bookmarks).toHaveLength(4);
  expect(cloud.state.groups).toEqual(s.groups);
  expect(sync.data['mn:meta'].format).toBe(format);
  const before = structuredClone(sync.data);
  sync.set.mockRejectedValueOnce(new Error('QUOTA_BYTES'));
  await expect(saveState(cloud.state, cloud.revision)).rejects.toThrow('QUOTA');
  expect(sync.data).toEqual(before);
  await saveState(cloud.state, cloud.revision);
  expect(sync.data['mn:meta'].checksum).toHaveLength(64);
  expect((await loadState()).state.bookmarks).toEqual(s.bookmarks);
});

it('round trips oversized legacy gzip streams followed by independent bookmarks', async () => {
  const state = library();
  state.bookmarks[0].description = randomBytes(25000).toString('base64');
  await saveState(state, (await loadState()).revision);
  expect(sync.data['mn:meta'].bmGroups).toBeGreaterThan(3);
  delete sync.data['mn:meta'].checksum;
  expect((await loadState()).state.bookmarks).toEqual(state.bookmarks);
});

it.each(['mn:settings', 'mn:bg:0', 'mn:grp:0', 'mn:meta'])('rejects missing %s and never overwrites a good snapshot', async key => {
  await seed();
  const c = start();
  await idle();
  const complete = structuredClone(local.data['mn:complete']);
  delete sync.data[key];
  await c.retry();
  expect(c.getSnapshot().sync.issue).toBe('damaged');
  c.commit(defaultState);
  await c.retry();
  expect(local.data['mn:complete']).toEqual(complete);
  expect(sync.set).toHaveBeenCalledTimes(1);
  await c.resolve(c.getSnapshot().backups[0]);
  expect((await loadState()).state.bookmarks).toHaveLength(4);
  expect(c.getSnapshot().blocked).toBe(false);
});

it('rejects valid gzip with a mismatched checksum and rejects stale writes', async () => {
  const saved = await seed();
  sync.data['mn:bg:0'] = gzipSync('[]').toString('base64');
  await expect(loadState()).rejects.toBeInstanceOf(DamagedData);
  await expect(saveState(defaultState(), saved.revision)).rejects.toBeInstanceOf(VersionChanged);
});

it('read errors and retry never write empty data or drain queues', async () => {
  sync.data['mn:pending-add'] = [{ url: 'https://test.local/', title: 'test', createdAt: 1 }];
  sync.get.mockRejectedValue(new Error('offline'));
  const c = start();
  await idle();
  await c.retry();
  expect(c.getSnapshot().sync.issue).toBe('read');
  expect(sync.set).not.toHaveBeenCalled();
  expect(sync.remove).not.toHaveBeenCalled();
  expect(local.set).not.toHaveBeenCalled();
});

it('preserves edits on failed uploads and after closing before debounce', async () => {
  const c = start();
  await idle();
  c.commit(library);
  await idle();
  sync.set.mockRejectedValueOnce(new Error('quota'));
  await c.retry();
  expect(c.getSnapshot().sync.issue).toBe('quota');
  stops.pop()!();
  const reopened = start();
  await idle();
  expect(reopened.getSnapshot().sync.issue).toBe('conflict');
  await reopened.resolve(reopened.getSnapshot().backups.find(isDraft)!);
  expect((await readBackups()).some(isDraft)).toBe(false);
  expect((await loadState()).state.bookmarks).toHaveLength(4);
});

it('preserves both windows until the user resolves a conflict', async () => {
  await seed();
  const a = start(), b = start();
  await idle();
  a.commit(s => ({ ...s, bookmarks: s.bookmarks.slice(0, 2) }));
  b.commit(s => ({ ...s, bookmarks: s.bookmarks.slice(0, 3) }));
  await idle();
  await a.retry();
  await b.retry();
  expect(b.getSnapshot().sync.issue).toBe('conflict');
  expect(b.getSnapshot().state.bookmarks).toHaveLength(2);
  const mine = b.getSnapshot().backups.find(isDraft)!;
  expect(mine.state.bookmarks).toHaveLength(3);
  await b.resolve(mine, true);
  expect(b.getSnapshot().state.bookmarks).toHaveLength(2);
  expect(b.getSnapshot().blocked).toBe(false);
});

it('processes a new remote notification received during loading', async () => {
  await seed();
  const c = start();
  await idle();
  const old = structuredClone(sync.data);
  await saveState(defaultState(), (await loadState()).revision);
  sync.get.mockImplementationOnce(async () => {
    listeners.forEach(fn => fn({ 'mn:meta': {} }, 'sync'));
    return old;
  });
  await c.retry();
  await idle();
  expect(c.getSnapshot().state.bookmarks).toHaveLength(0);
});

it('keeps pending adds and browser events on failure and deduplicates on replay', async () => {
  const state = defaultState();
  state.settings.browserSync.enabled = true;
  const pending = [{ url: 'https://test.local/new', title: 'new', createdAt: 1 }];
  const events = [{ type: 'created', nodeId: 'id', url: 'https://test.local/b', title: 'b', at: 1 }];
  sync.data['mn:pending-add'] = pending;
  local.data['mn:browser-events'] = events;
  let saved = state;
  await expect(consumeQueues(state, async next => { saved = next; throw Error('failed'); })).rejects.toThrow();
  expect(sync.data['mn:pending-add']).toEqual(pending);
  expect(local.data['mn:browser-events']).toEqual(events);
  expect(saved.bookmarks).toHaveLength(2);
  await consumeQueues(saved, async () => { throw Error('must not replay'); });
  expect(sync.data['mn:pending-add']).toBeUndefined();
  expect(local.data['mn:browser-events']).toBeUndefined();
});

it('filters private descendants from normal views, location and all trash actions', () => {
  const state = library();
  const locked = new Set<string>();
  const { visibleBookmarks, trash } = accessibleLibrary(state, locked);
  expect(visibleBookmarks).toHaveLength(1);
  expect(trash).toHaveLength(1);
  expect(createPageLookup(visibleBookmarks)('https://test.local/1')).toBeUndefined();
  expect(createPageLookup(visibleBookmarks)('https://test.local/0/?utm_source=test')).toBeTruthy();
  const ids = state.bookmarks.map(b => b.id);
  const purged = updateTrash(state, locked, ids, true);
  const restored = updateTrash(state, locked, ids, false);
  expect(purged.bookmarks).toHaveLength(3);
  for (const result of [purged, restored]) {
    expect(accessibleLibrary(result, locked).trash).toHaveLength(0);
    expect(accessibleLibrary(result, new Set(['private'])).trash).toEqual([state.bookmarks[3]]);
  }
});

it('retains the previous complete backup when local draft storage is full', async () => {
  await seed();
  const c = start();
  await idle();
  const before = structuredClone(local.data['mn:complete']);
  local.set.mockRejectedValueOnce(Error('local quota'));
  c.commit(s => ({ ...s, groups: [] }));
  await idle();
  expect(c.getSnapshot().sync.issue).toBe('backup');
  expect(c.getSnapshot().blocked).toBe(true);
  expect(local.data['mn:complete']).toEqual(before);
  expect(sync.set).toHaveBeenCalledTimes(1);
  await c.retry();
  expect(c.getSnapshot().sync.phase).toBe('synced');
  expect((await readBackups()).filter(isDraft)).toHaveLength(0);
  expect((await loadState()).state.groups).toEqual([]);
});

it('does not lose a newer edit while an older upload is finishing', async () => {
  const c = start();
  await idle();
  c.commit(library);
  await idle();
  sync.set.mockImplementationOnce(async payload => {
    Object.assign(sync.data, payload);
    c.commit(s => ({ ...s, bookmarks: s.bookmarks.slice(1) }));
  });
  await c.retry();
  await idle();
  expect((await readBackups()).find(isDraft)?.state.bookmarks).toHaveLength(3);
  await c.retry();
  expect((await loadState()).state.bookmarks).toHaveLength(3);
  expect((await readBackups()).some(isDraft)).toBe(false);
});

it('retains legacy archived data across subsequent reads without resurrecting purged items', async () => {
  await seed();
  const extra = { ...library().bookmarks[0], id: 'old' };
  local.data['mn:archive'] = [extra];
  const c = start();
  await idle();
  await c.retry();
  expect(c.getSnapshot().state.bookmarks).toHaveLength(5);
  c.commit(s => ({ ...s, bookmarks: s.bookmarks.filter(b => b.id !== 'old') }));
  await c.retry();
  await c.retry();
  expect(c.getSnapshot().state.bookmarks).toHaveLength(4);
});

it('rejects malformed records and normalizes missing legacy descriptions', async () => {
  const state = library();
  Object.assign(sync.data, {
    'mn:meta': { updatedAt: 1, bmChunks: 1, grChunks: 1 }, 'mn:settings': state.settings,
    'mn:bm:0': [{ ...state.bookmarks[0], description: undefined }], 'mn:gr:0': state.groups,
  });
  expect((await loadState()).state.bookmarks[0].description).toBe('');
  sync.data['mn:bm:0'][0].tags = 1;
  await expect(loadState()).rejects.toBeInstanceOf(DamagedData);
});

it('detects loss of all cloud keys and preserves the full local version', async () => {
  await seed();
  const c = start();
  await idle();
  Object.keys(sync.data).forEach(k => delete sync.data[k]);
  await c.retry();
  expect(c.getSnapshot().sync.issue).toBe('damaged');
  expect(c.getSnapshot().backups[0].state.bookmarks).toHaveLength(4);
  expect(sync.data).toEqual({});
});

it('rechecks the cloud version on confirmation and keeps a newer version', async () => {
  await seed();
  const c = start();
  await idle();
  const selected = c.getSnapshot().backups[0];
  const latest = await saveState(defaultState(), (await loadState()).revision);
  await c.resolve(selected);
  expect((await loadState()).revision).toEqual(latest.revision);
  expect(c.getSnapshot().state.bookmarks).toHaveLength(0);
});

it('keeps a newly arrived pending URL when acknowledging an earlier batch', async () => {
  const first = { url: 'https://example.test/?id=1', title: 'First', createdAt: 10 };
  const second = { ...first, url: 'https://example.test/?id=2', createdAt: 11 };
  sync.data['mn:pending-add'] = [first];
  await consumeQueues(defaultState(), async () => {
    sync.data['mn:pending-add'] = [first, second];
  });
  expect(sync.data['mn:pending-add']).toEqual([second]);
});

it('isolates corrupt local drafts and retains access to verified backups', async () => {
  await seed();
  const c = start();
  await idle();
  local.data['mn:draft:damaged'] = { state: defaultState() };
  await c.retry();
  expect(c.getSnapshot().backupWarning).toBe(true);
  expect(c.getSnapshot().backups).toHaveLength(1);
  expect(c.getSnapshot().backups[0].state.bookmarks).toHaveLength(4);
});

it('commits folder mapping cleanup before acknowledging the browser queue', async () => {
  const state = defaultState();
  state.settings.browserSync.enabled = true;
  state.settings.browserSync.folderMap = { '5': 'missing' };
  const events = [{ type: 'removed', nodeId: '5', at: 1 }];
  local.data['mn:browser-events'] = events;
  await expect(consumeQueues(state, async () => { throw Error('failed'); })).rejects.toThrow('failed');
  expect(local.data['mn:browser-events']).toEqual(events);
  let saved = state;
  await consumeQueues(state, async next => { saved = next; });
  expect(saved.settings.browserSync.folderMap).toEqual({});
  expect(local.data['mn:browser-events']).toBeUndefined();
});

it('preserves the v1.5.0 archive and private subtree through the first write and restart', async () => {
  const { default: fixture } = await import('./fixtures/v1.5.0.json');
  Object.assign(sync.data, structuredClone(fixture.sync));
  Object.assign(local.data, structuredClone(fixture.local));
  const controller = start();
  await idle();
  expect(sync.set).not.toHaveBeenCalled();
  const before = controller.getSnapshot().state;
  expect(before.bookmarks.find(b => b.id === 'b3')).toEqual(fixture.local['mn:archive'][0]);
  expect(before.settings).toMatchObject(fixture.sync['mn:settings']);
  expect(accessibleLibrary(before, new Set()).lockedGroupIds).toEqual(new Set(['g0', 'g1']));
  controller.commit(s => ({ ...s, settings: { ...s.settings, compact: true } }));
  await controller.retry();
  stops.pop()!();
  const reopened = start();
  await idle();
  const after = reopened.getSnapshot().state;
  expect(after.bookmarks).toEqual(before.bookmarks);
  expect(after.groups).toEqual(before.groups);
  expect(after.settings).toMatchObject({ ...before.settings, compact: true, lastSyncedAt: expect.any(Number) });
  expect(sync.data['mn:meta'].checksum).toHaveLength(64);
});

it('retries an interrupted upload without overwriting a newer remote revision', async () => {
  const initial = await seed();
  const controller = start();
  await idle();
  controller.commit(s => ({ ...s, settings: { ...s.settings, compact: true } }));
  sync.set.mockRejectedValueOnce(Error('offline'));
  await controller.retry();
  expect(controller.getSnapshot().sync.issue).toBe('write');
  const remote = await saveState({ ...initial.state, bookmarks: initial.state.bookmarks.slice(1) }, initial.revision);
  await controller.retry();
  expect(controller.getSnapshot().sync.issue).toBe('conflict');
  expect((await loadState()).revision).toEqual(remote.revision);
  const draft = controller.getSnapshot().backups.find(isDraft)!;
  expect(draft.state.settings.compact).toBe(true);
  expect(draft.state.bookmarks).toHaveLength(4);
  await controller.resolve(draft);
  expect((await loadState()).state.settings.compact).toBe(true);
  expect(controller.getSnapshot().sync.phase).toBe('synced');
});
