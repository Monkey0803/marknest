import type { AppState } from '../types';
import { groupSubtreeIds } from './utils';

export function accessibleLibrary(state: AppState, unlocked: ReadonlySet<string>) {
  const lockedGroupIds = new Set<string>();
  if (state.settings.pinHash) {
    for (const group of state.groups) {
      if (group.private && !unlocked.has(group.id)) {
        groupSubtreeIds(state.groups, group.id).forEach(id => lockedGroupIds.add(id));
      }
    }
  }
  const accessible = state.bookmarks.filter(b => !b.groupId || !lockedGroupIds.has(b.groupId));
  return {
    lockedGroupIds,
    visibleGroups: state.groups.filter(g => !lockedGroupIds.has(g.id)),
    visibleBookmarks: accessible.filter(b => !b.deletedAt),
    trash: accessible.filter(b => b.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!),
  };
}

export function updateTrash(state: AppState, unlocked: ReadonlySet<string>, ids: string[], purge: boolean) {
  const allowed = new Set(accessibleLibrary(state, unlocked).trash.map(b => b.id));
  const targets = new Set(ids.filter(id => allowed.has(id)));
  if (!targets.size) return state;
  const bookmarks = purge ? state.bookmarks.filter(b => !targets.has(b.id))
    : state.bookmarks.map(b => {
      if (!targets.has(b.id)) return b;
      const next = { ...b, updatedAt: Date.now() };
      delete next.deletedAt;
      return next;
    });
  return { ...state, bookmarks };
}
