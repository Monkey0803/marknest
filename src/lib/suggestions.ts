import type { Bookmark, Group } from '../types';
import { getHost } from './utils';

export function suggestGroups(items: Bookmark[], groups: Group[]) {
  const byHost = new Map<string, Set<string>>();
  const byId = new Map(groups.map(g => [g.id, g]));
  for (const b of items) {
    if (!b.groupId || !byId.has(b.groupId) || b.deletedAt) continue;
    const host = getHost(b.url);
    if (!host) continue;
    const ids = byHost.get(host) ?? new Set<string>();
    ids.add(b.groupId);
    byHost.set(host, ids);
  }
  const suggestions = new Map<string, Group>();
  for (const b of items) {
    if (b.groupId || b.deletedAt || b.archived) continue;
    const ids = byHost.get(getHost(b.url));
    const title = b.title.toLowerCase();
    const matches = ids?.size === 1 ? [byId.get([...ids][0])!] :
      groups.filter(g => g.name.trim().length >= 2 && title.includes(g.name.trim().toLowerCase()));
    if (matches.length === 1) suggestions.set(b.id, matches[0]);
  }
  return suggestions;
}
