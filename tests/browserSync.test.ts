import { expect, it } from 'vitest';
import { mergeBrowserTree } from '../src/lib/browserImport';
import { mergeBrowserEvents, type BrowserBmEvent } from '../src/lib/browserSync';
import { defaultState } from '../src/lib/storage';

type Node = chrome.bookmarks.BookmarkTreeNode;
const folder = (id: string, title: string, children: Node[]): Node => ({ id, title, children });
const link = (id: string, url: string): Node => ({ id, title: id, url });
const tree = [folder('0', '', [folder('1', 'Bookmarks Bar', [
  folder('5', 'Work', [folder('6', 'Bookmarks Bar', [
    link('7', 'https://x.test/a/?utm_source=new'),
    link('8', 'https://x.test/a'),
    link('9', 'chrome://settings/'),
  ])]),
])])];
const imported = () => mergeBrowserTree(defaultState(), tree).state;
const remove: BrowserBmEvent = { type: 'removed', nodeId: '5', descendantIds: ['6', '7', '8', '9'], at: 1 };

it('filters non-web pages and deduplicates cleaned links while retaining named subfolders', () => {
  const { state, summary } = mergeBrowserTree(defaultState(), tree);
  expect(summary).toEqual({ imported: 1, skipped: 1, unsupported: 1, groups: 2 });
  expect(state.groups[1]).toMatchObject({ parentId: state.groups[0].id, name: 'Bookmarks Bar' });
  expect(state.bookmarks[0]).toMatchObject({ browserId: '7', groupId: state.groups[1].id, url: 'https://x.test/a/' });
  expect(mergeBrowserTree(state, tree).state).toBe(state);
  const raw = defaultState();
  raw.settings.stripTracking = false;
  expect(mergeBrowserTree(raw, tree).summary.imported).toBe(2);
});

it('keeps distinct business queries and hash routes', () => {
  const urls = ['?path=a', '?path=a/', '#/a', '#/a/'];
  const nodes = urls.map((suffix, i) => link(String(i + 10), 'https://x.test/a' + suffix));
  expect(mergeBrowserTree(defaultState(), nodes).summary.imported).toBe(4);
});

it('respects custom mappings, repairs missing ones even with no new books', () => {
  const state = imported();
  state.settings.browserSync.folderMap = { '5': 'missing' };
  const repaired = mergeBrowserTree(state, tree);
  expect(repaired.summary.imported).toBe(0);
  expect(repaired.state.settings.browserSync.folderMap).toEqual({ '5': state.groups[0].id, '6': state.groups[1].id });
  state.settings.browserSync.folderMap['6'] = state.groups[0].id;
  const next = mergeBrowserTree(state, [folder('6', 'New name', [link('10', 'https://x.test/b')])]);
  expect(next.state.bookmarks[1].groupId).toBe(state.groups[0].id);
  expect(next.summary.groups).toBe(0);
});

it('ignores unsupported links and keeps root-level links ungrouped', () => {
  const state = defaultState();
  const create = { type: 'created', parentId: '1', title: 'Link', at: 1 } as const;
  const result = mergeBrowserEvents(state, [
    { ...create, nodeId: '6', url: 'file:///tmp/test' },
    { ...create, nodeId: '7', url: 'https://x.test' },
  ]);
  expect(result.state.groups).toHaveLength(0);
  expect(result.state.bookmarks).toHaveLength(1);
  expect(result.state.bookmarks[0].groupId).toBeNull();
});

it('combines updates in order and avoids writing an unchanged replay', () => {
  const events: BrowserBmEvent[] = [
    { type: 'created', nodeId: '10', parentId: '5', title: 'New', url: 'https://x.test/new', at: 1 },
    { type: 'changed', nodeId: '10', url: 'https://x.test/b?utm_source=demo', at: 2 },
    { type: 'changed', nodeId: '10', title: 'Renamed', at: 3 },
    { type: 'moved', nodeId: '10', parentId: '6', at: 4 },
  ];
  const { state } = mergeBrowserEvents(imported(), events);
  expect(state.bookmarks[0]).toMatchObject({ groupId: state.groups[1].id, title: 'Renamed', url: 'https://x.test/b' });
  expect(mergeBrowserEvents(state, events).state).toBe(state);
});

it('preserves hierarchy when folder sync is disabled and prevents cycles when enabled', () => {
  const state = imported();
  const move: BrowserBmEvent = { type: 'moved', nodeId: '5', parentId: '6', at: 1 };
  expect(mergeBrowserEvents(state, [move]).state).toBe(state);
  state.settings.browserSync.syncFolders = false;
  expect(mergeBrowserEvents(state, [
    { ...move, nodeId: '7', parentId: '1' },
    { ...move, nodeId: '6', parentId: '1' },
    { type: 'changed', nodeId: '5', title: 'Changed', at: 2 },
  ]).state).toBe(state);
});

it('cleans descendant mappings, counts only real deletions and leaves trashed items unchanged on replay', () => {
  const state = imported();
  const result = mergeBrowserEvents(state, [remove]);
  expect(result.removed).toBe(1);
  expect(result.state.settings.browserSync.folderMap).toEqual({});
  expect(result.state.bookmarks[0].deletedAt).toBeTruthy();
  expect(mergeBrowserEvents(result.state, [remove]).state).toBe(result.state);
  expect(state.bookmarks[0].deletedAt).toBeUndefined();
  state.settings.browserSync.syncRemovals = false;
  expect(mergeBrowserEvents(state, [remove]).state.bookmarks).toHaveLength(0);
});

it('persists mapping-only removals without deleting local groups', () => {
  const state = imported();
  const result = mergeBrowserEvents(state, [{ type: 'removed', nodeId: '6', at: 1 }]);
  expect(result.removed).toBe(0);
  expect(result.state.groups).toEqual(state.groups);
  expect(result.state.settings.browserSync.folderMap).toEqual({ '5': state.groups[0].id });
});
