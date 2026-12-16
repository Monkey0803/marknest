import { autoTagsFor } from './features';
import type { AppState, AutoTagRule, Bookmark, Group } from '../types';
import { getHost } from './utils';

export function groupRecommender(items: Bookmark[], groups: Group[]) {
  const byTag = new Map<string, Set<string>>();
  const byHost = new Map<string, Set<string>>();
  const byId = new Map(groups.map(g => [g.id, g]));
  for (const b of items) {
    if (!b.groupId || !byId.has(b.groupId) || b.deletedAt) continue;
    for (const tag of b.tags) {
      const ids = byTag.get(tag) ?? new Set<string>();
      ids.add(b.groupId);
      byTag.set(tag, ids);
    }
    const host = getHost(b.url);
    if (!host) continue;
    const ids = byHost.get(host) ?? new Set<string>();
    ids.add(b.groupId);
    byHost.set(host, ids);
  }
  return (b: Pick<Bookmark, 'url' | 'tags' | 'title'>) => {
    const ids = byHost.get(getHost(b.url));
    const byTags = new Set(b.tags.flatMap(t => [...(byTag.get(t) ?? [])]));
    const title = b.title.toLowerCase();
    const matches = ids?.size === 1 ? [byId.get([...ids][0])!] :
      byTags.size === 1 ? [byId.get([...byTags][0])!] :
      groups.filter(g => g.name.trim().length >= 2 && title.includes(g.name.trim().toLowerCase()));
    return matches.length === 1 ? matches[0] : undefined;
  };
}

export function suggestGroups(items: Bookmark[], groups: Group[]) {
  const recommend = groupRecommender(items, groups);
  const suggestions = new Map<string, Group>();
  for (const b of items) {
    if (b.groupId || b.deletedAt || b.archived) continue;
    const match = recommend(b);
    if (match) suggestions.set(b.id, match);
  }
  return suggestions;
}

export function tagRecommender(items: Bookmark[], rules: AutoTagRule[]) {
  const counts = new Map<string, Map<string, number>>();
  for (const b of items) {
    if (b.deletedAt || b.archived) continue;
    const host = getHost(b.url);
    if (!host) continue;
    const tags = counts.get(host) ?? new Map<string, number>();
    for (const tag of b.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    counts.set(host, tags);
  }
  return (b: Pick<Bookmark, 'url' | 'tags' | 'title'>) => {
    const site = [...(counts.get(getHost(b.url)) ?? [])].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
    return [...new Set([...autoTagsFor(rules, b), ...site])].filter(t => !b.tags.includes(t)).slice(0, 3);
  };
}

export function suggestTags(items: Bookmark[], rules: AutoTagRule[]) {
  const recommend = tagRecommender(items, rules);
  const result = new Map<string, string[]>();
  for (const b of items) {
    if (b.deletedAt || b.archived || b.tags.length) continue;
    const tags = recommend(b);
    if (tags.length) result.set(b.id, tags);
  }
  return result;
}

// Only merge sibling leaves. Never remove a parent, mapped browser folder, or group referenced by trash.
export function groupCleanup(state: AppState, visible: Group[]) {
  const protectedIds = new Set(Object.values(state.settings.browserSync.folderMap));
  const used = new Set<string>();
  for (const b of state.bookmarks) {
    if (!b.groupId) continue;
    used.add(b.groupId);
    if (b.deletedAt) protectedIds.add(b.groupId);
  }
  for (const g of state.groups) if (g.parentId) protectedIds.add(g.parentId);
  const canonical = new Map<string, Group>();
  const changes = new Map<string, Group | null>();
  for (const g of visible) {
    if (protectedIds.has(g.id) || g.private) continue;
    if (!used.has(g.id)) { changes.set(g.id, null); continue; }
    const key = JSON.stringify([g.parentId, g.name.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '')]);
    const target = canonical.get(key);
    if (target) changes.set(g.id, target);
    else canonical.set(key, g);
  }
  return changes;
}
