import { expect, it } from 'vitest';
import { makeBookmark } from '../src/lib/bookmark';
import { compareDav } from '../src/lib/davMerge';
import { matchesQuery, parseSearchQuery } from '../src/lib/features';
import { approximate, relevance } from '../src/lib/search';
import { defaultState } from '../src/lib/storage';
import { groupCleanup, suggestGroups, suggestTags } from '../src/lib/suggestions';
import { accessibleLibrary } from '../src/lib/visibility';

function library() {
  const state = defaultState();
  state.groups = ['开发', '设计', '空分组'].map(name => ({ name, id: name, color: '', order: 1, parentId: null, createdAt: 1 }));
  state.bookmarks = ['哔哩哔哩', '苹果开发者', 'GitHub'].map((title, i) =>
    ({ ...makeBookmark({ title, url: 'https://one.test/' + i }, state.settings, Date.now()), id: String(i) }));
  return state;
}
const context = { groupPathText: new Map([['开发', '工作 / 开发']]) };
it('indexes full pinyin, initials and multiple fields with strict quoted phrases', () => {
  const [video, apple] = library().bookmarks;
  for (const term of ['blbl', 'bilibili', 'BLBL']) expect(matchesQuery(video, parseSearchQuery(term), context)).toBe(true);
  expect(approximate(apple.title, 'pgkf')).toBe('苹果开发');
  expect(matchesQuery(apple, parseSearchQuery('pgkf 最近一周 未分类'), context)).toBe(true);
  const edited = { ...apple, groupId: '开发', description: '文档', tags: ['移动'] };
  expect(matchesQuery(edited, parseSearchQuery('pgkf wd yd gz'), context)).toBe(true);
  expect(matchesQuery(edited, parseSearchQuery('未分类'), context)).toBe(false);
  expect(matchesQuery(edited, parseSearchQuery('"pgkf"'), context)).toBe(false);
  expect(matchesQuery({ ...apple, createdAt: 1 }, parseSearchQuery('最近一周'), context)).toBe(false);
});
it('allows a single typo or transposition without relaxing field constraints', () => {
  const github = library().bookmarks[2];
  for (const term of ['githb', 'githhub', 'githib', 'githbu']) {
    expect(matchesQuery(github, parseSearchQuery(term), context)).toBe(true);
  }
  for (const term of ['gixxub', '"githb"', 'tag:githb', 'domain:one.tset', 'gth']) {
    expect(matchesQuery(github, parseSearchQuery(term), context)).toBe(false);
  }
});
it('ranks exact titles before body hits, then rewards frequency and recency', () => {
  const b = library().bookmarks[2];
  const now = Date.now();
  const frequent = { ...b, visits: 50, visitedAt: now };
  const score = (item: typeof b) => relevance(item, ['github'], now);
  expect(score(frequent)).toBeGreaterThan(score(b));
  expect(score(b)).toBeGreaterThan(score({ ...frequent, title: 'Docs', description: 'GitHub' }));
});
it('recommends tags and groups from visible evidence only', () => {
  const state = library();
  state.settings.pinHash = 'hash';
  state.groups[1].private = true;
  Object.assign(state.bookmarks[0], { tags: ['视频'], groupId: '开发' });
  Object.assign(state.bookmarks[1], { tags: ['私密'], groupId: '设计' });
  const { visibleBookmarks: items, visibleGroups } = accessibleLibrary(state, new Set());
  expect(suggestTags(items, []).get('2')).toEqual(['视频']);
  expect(suggestGroups([items[0], { ...items[1], url: 'https://other.test', tags: ['视频'] }], visibleGroups).get('2')?.id).toBe('开发');
  expect(groupCleanup(state, visibleGroups).get('空分组')).toBeNull();
  state.settings.browserSync.folderMap = { '1': '空分组' };
  expect(groupCleanup(state, visibleGroups).size).toBe(0);
});
it('merges sibling names but protects parent and trash references', () => {
  const state = library();
  state.groups[1].name = '开 发';
  state.bookmarks[0].groupId = '开发';
  state.bookmarks[1].groupId = '设计';
  expect(groupCleanup(state, state.groups).get('设计')?.id).toBe('开发');
  state.bookmarks[1].deletedAt = 1;
  state.groups[0].parentId = '空分组';
  expect(groupCleanup(state, state.groups).size).toBe(0);
});

it('pairs independent libraries by union, preserving local browser bindings and settings', () => {
  const a = library(), b = library();
  b.bookmarks = [{ ...b.bookmarks[1], id: 'remote', browserId: 'chrome' }];
  b.settings.theme = 'dark';
  const plan = compareDav(a, b);
  expect(plan.materialize(a).bookmarks).toHaveLength(4);
  expect(plan.materialize(a).bookmarks[3].browserId).toBeUndefined();
  expect(plan.materialize(b).bookmarks[3].browserId).toBe('chrome');
  expect(plan.materialize(a).settings.theme).toBe(a.settings.theme);
});
it('automatically combines edits to different fields, visits and tags, and propagates deletions', () => {
  const base = library(), a = structuredClone(base), b = structuredClone(base);
  Object.assign(a.bookmarks[0], { title: 'local', tags: ['A'], visits: 2 });
  Object.assign(b.bookmarks[0], { description: 'remote', tags: ['B'], visits: 3 });
  b.bookmarks.splice(1, 1);
  const plan = compareDav(a, b, base);
  expect(plan.unresolved).toHaveLength(0);
  const next = plan.materialize(a);
  expect(next.bookmarks[0]).toMatchObject({ title: 'local', description: 'remote', tags: ['A', 'B'], visits: 5 });
  expect(next.bookmarks.map(x => x.id)).toEqual(['0', '2']);
  expect(compareDav(next, plan.materialize(b), next).differences).toHaveLength(0);
});
it('requires resolution of conflicting edits and deletion vs edit without dropping unrelated fields', () => {
  const base = library(), a = structuredClone(base), b = structuredClone(base);
  a.bookmarks[0].title = 'left';
  a.bookmarks[0].description = 'note';
  b.bookmarks[0].title = 'right';
  b.bookmarks[1].title = 'remote edit';
  a.bookmarks.splice(1, 1);
  const plan = compareDav(a, b, base);
  expect(plan.unresolved).toHaveLength(2);
  expect(() => plan.materialize(a)).toThrow('冲突');
  const next = compareDav(a, b, base, new Map([['bookmarks:0','remote'], ['bookmarks:1','local']])).materialize(a);
  expect(next.bookmarks[0]).toMatchObject({ title: 'right', description: 'note' });
  expect(next.bookmarks).toHaveLength(2);
});
it('blocks PIN changes, orphaned bookmarks and cyclic hierarchies', () => {
  const base = library(), a = structuredClone(base), b = structuredClone(base);
  b.settings.pinHash = 'other';
  expect(() => compareDav(a, b, base)).toThrow('PIN');
  delete b.settings.pinHash;
  a.groups[0].parentId = '设计';
  b.groups[1].parentId = '开发';
  expect(() => compareDav(a, b, base).materialize(a)).toThrow('层级');
  b.bookmarks[0].groupId = 'missing';
  expect(() => compareDav(a, b, base).materialize(a)).toThrow('缺失分组');
});

it('keeps strict filters and distinguishes quoted Chinese from typo-tolerant search', () => {
  const item = library().bookmarks[1];
  expect(matchesQuery(item, parseSearchQuery('苹果开法者'), context)).toBe(true);
  expect(matchesQuery(item, parseSearchQuery('"苹果开法者"'), context)).toBe(false);
  expect(matchesQuery(item, parseSearchQuery('pgkf domain:other.test'), context)).toBe(false);
});
it('prioritizes explicit tag rules, ignores archived or deleted candidates', () => {
  const items = library().bookmarks;
  items[0].tags = ['同站'];
  items[2].archived = true;
  const rules = [{ id: '1', createdAt: 0, kind: 'keyword' as const, pattern: '苹果', tags: ['规则'] }];
  expect([...suggestTags(items, rules)]).toEqual([['1', ['规则', '同站']]]);
  items[1].deletedAt = 1;
  expect(suggestTags(items, rules).size).toBe(0);
});
it('does not silently resolve trash versus edit or publish local-only browser identifiers', () => {
  const base = library(), a = structuredClone(base), b = structuredClone(base);
  a.bookmarks[0].deletedAt = Date.now();
  b.bookmarks[0].description = 'keep me';
  b.bookmarks[2].browserId = 'remote-browser';
  const plan = compareDav(a, b, base);
  expect(plan.differences.map(d => d.key)).toEqual(['bookmarks:0']);
  expect(plan.unresolved).toHaveLength(1);
  expect(compareDav(a, b, base, new Map([['bookmarks:0', 'remote']])).materialize(a).bookmarks[0].deletedAt).toBeUndefined();
});
