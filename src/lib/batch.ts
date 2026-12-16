import type { Bookmark } from '../types';

export type BatchRule =
  | { field: 'description'; value: string }
  | { field: 'url'; from: string; to: string }
  | { field: 'title'; find: string; replace: string; prefix: string; suffix: string };

export interface BatchChange {
  id: string;
  field: BatchRule['field'];
  before: string;
  after: string;
}

export function previewBatch(items: Bookmark[], rule: BatchRule) {
  const changes: BatchChange[] = [];
  let invalid = 0;
  const { field } = rule;
  for (const item of items) {
    if (item.deletedAt) continue;
    const before = item[field];
    let after: string;
    if (rule.field === 'description') {
      after = rule.value.trim();
    } else if (rule.field === 'url') {
      const from = rule.from.trim();
      if (!from || !before.startsWith(from)) continue;
      after = rule.to.trim() + before.slice(from.length);
      if (!/^https?:\/\//i.test(after) || !URL.canParse(after)) { invalid++; continue; }
    } else {
      const title = rule.find ? before.split(rule.find).join(rule.replace) : before;
      after = rule.prefix + title + rule.suffix;
      if (!after.trim()) { invalid++; continue; }
    }
    if (before !== after) changes.push({ id: item.id, field, before, after });
  }
  return { changes, invalid };
}

/** 提交时只修改预览中的字段；若原值已有变化，整批保留供用户重新核对。 */
export function applyBatch(items: Bookmark[], changes: BatchChange[], now: number) {
  const byId = new Map(changes.map(change => [change.id, change]));
  let applied = 0;
  const next = items.map(item => {
    const change = byId.get(item.id);
    if (!change || item.deletedAt || item[change.field] !== change.before) return item;
    applied++;
    return { ...item, [change.field]: change.after, updatedAt: now,
      ...(change.field === 'url' ? { favicon: '' } : {}) };
  });
  return applied === changes.length ? next : null;
}

export function selectRange(items: Bookmark[], selected: ReadonlySet<string>, anchor: string | null, id: string) {
  const next = new Set(selected);
  const start = anchor ? items.findIndex(b => b.id === anchor) : -1;
  const end = start >= 0 ? items.findIndex(b => b.id === id) : -1;
  if (start < 0 || end < 0) {
    if (next.has(id)) next.delete(id);
    else next.add(id);
  } else {
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) next.add(items[i].id);
  }
  return next;
}

export function invertSelection(items: Bookmark[], selected: ReadonlySet<string>) {
  return new Set(items.filter(b => !selected.has(b.id)).map(b => b.id));
}
