import { expect, it } from 'vitest';
import { applyBatch, invertSelection, previewBatch, selectRange } from '../src/lib/batch';
import { makeBookmark } from '../src/lib/bookmark';
import { compileFolders, matchesQuery, parseSearchQuery, toggleSearchFlag } from '../src/lib/features';
import { defaultState } from '../src/lib/storage';
import { highlightSegments } from '../src/lib/utils';

const settings = defaultState().settings;
const bookmark = (title: string) => makeBookmark({
  title, description: 'Visual guide', url: 'https://docs.example.test/start', tags: ['Design System'],
}, settings, 1);

it('matches words across fields, supports phrases and shares smart folder search semantics', () => {
  const item = bookmark('Keyboard manual');
  const ctx = { groupPathText: new Map() };
  const query = 'guide KEYBOARD tag:"Design System" domain:example.test';
  const folder = { id: 's', name: 'Docs', color: '', order: 0, createdAt: 1, query };
  expect(matchesQuery(item, parseSearchQuery(query), ctx)).toBe(true);
  expect(matchesQuery(item, compileFolders([folder]).get('s')!, ctx)).toBe(true);
  expect(matchesQuery(item, parseSearchQuery('"guide keyboard"'), ctx)).toBe(false);
  expect(matchesQuery(item, parseSearchQuery('tag:'), ctx)).toBe(false);
});

it('toggles both localized and English flags without editing quoted words', () => {
  const query = 'tag:"未读 文档" "unread"';
  expect(toggleSearchFlag(query + ' UNREAD 未读', 'unread')).toBe(query);
  expect(parseSearchQuery(toggleSearchFlag(query, 'unread'))).toMatchObject({
    unread: true, tags: ['未读 文档'], terms: ['unread'],
  });
});

it('preserves all text when highlight ranges overlap', () => {
  const segments = highlightSegments('Abcdef abc', ['abc', 'cde']);
  expect(segments.map(s => s.text).join('')).toBe('Abcdef abc');
  expect(segments.filter(s => s.hit).map(s => s.text).join('')).toBe('Abcdeabc');
});

it('selects ranges in displayed order, including unseen rows, and inverts within the filter', () => {
  const items = Array.from({ length: 320 }, (_, i) => bookmark(String(i)));
  const selected = selectRange(items, new Set(), items[319].id, items[24].id);
  expect(selected.size).toBe(296);
  expect(invertSelection(items, selected)).toEqual(new Set(items.slice(0, 24).map(b => b.id)));
  expect(selectRange(items.slice(0, 2), new Set(), items[319].id, items[1].id)).toEqual(new Set([items[1].id]));
});

it('previews only valid changed addresses and invalidates the affected favicon', () => {
  const items = [bookmark('A'), { ...bookmark('B'), url: 'https://other.test/' }];
  const rule = { field: 'url', from: 'https://docs.', to: 'https://help.' } as const;
  const { changes } = previewBatch(items, rule);
  expect(changes).toHaveLength(1);
  expect(previewBatch(items, { ...rule, to: 'file:///' })).toEqual({ changes: [], invalid: 1 });
  const result = applyBatch(items, changes, 42)!;
  expect(result[0]).toMatchObject({ url: 'https://help.example.test/start', updatedAt: 42, favicon: '' });
  expect(result[1]).toBe(items[1]);
});

it('skips empty titles, unchanged descriptions and trash', () => {
  const items = [bookmark('A'), { ...bookmark('B'), deletedAt: 1 }];
  expect(previewBatch(items, { field: 'title', find: 'A', replace: ' ', prefix: '', suffix: '' }))
    .toEqual({ changes: [], invalid: 1 });
  expect(previewBatch(items, { field: 'description', value: 'Visual guide' }).changes).toHaveLength(0);
  expect(previewBatch(items, { field: 'description', value: '' }).changes).toHaveLength(1);
});

it('rejects stale edits atomically and preserves unrelated updates', () => {
  const items = [bookmark('A'), bookmark('B')];
  const { changes } = previewBatch(items, { field: 'description', value: 'new' });
  expect(applyBatch([items[0]], changes, 2)).toBeNull();
  expect(applyBatch([items[0], { ...items[1], description: 'remote' }], changes, 2)).toBeNull();
  expect(items[0].description).toBe('Visual guide');
  expect(applyBatch([{ ...items[0], title: 'remote' }, items[1]], changes, 2)?.[0].title).toBe('remote');
});
