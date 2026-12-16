import type { AppState } from '../types';
import { groupSubtreeIds } from './utils';
import type { Backup } from './backups';
import { byteLen, digest } from './chunks';
import { deviceRecords, transaction } from './device';
import { validateState } from './storage';

export interface Point {
  key: string;
  at: number;
  reason: string;
  size: number;
  id: string;
}
const prefix = (device: boolean) => 'history:' + (device ? 'device' : 'chrome');
export function historyLimit() {
  const days = Number(localStorage.getItem('mn:days')) === 30 ? 30 : 7;
  const mb = Number(localStorage.getItem('mn:mb'));
  return { days, mb: [32, 128, 512].includes(mb) ? mb : 128 };
}

export async function points(device: boolean): Promise<Point[]> {
  return await deviceRecords.get(prefix(device)) ?? [];
}

export function retain(list: Point[], now: number, days: number, bytes: number) {
  let used = 0;
  return list.filter(point => {
    if (point.at < now - days * 86400000 || used + point.size > bytes) return false;
    used += point.size;
    return true;
  });
}

// 调用者持有 mn:sync。索引和副本在同一事务内更新。
export async function checkpoint(device: boolean, previous?: Backup, reason?: string) {
  if (typeof indexedDB === 'undefined') return;
  const list = await points(device);
  const now = Date.now();
  const limit = historyLimit();
  let payload: { record: Backup; checksum: string } | undefined;
  if (previous && previous.id !== list[0]?.id && (reason || !list.length ||
      new Date(list[0].at).toDateString() !== new Date(now).toDateString())) {
    const key = prefix(device) + ':' + crypto.randomUUID();
    const size = byteLen(JSON.stringify(previous));
    if (size > limit.mb * 1048576) throw new Error('历史空间不足，请调高容量');
    payload = { record: previous, checksum: await digest(previous) };
    list.unshift({ key, size, at: now, id: previous.id, reason: reason || '每日备份' });
  }
  const keep = retain(list, now, limit.days, limit.mb * 1048576);
  if (!payload && keep.length === list.length) return;
  await transaction(store => {
    if (payload) store.put(payload, list[0].key);
    for (const p of list) if (!keep.includes(p) && p.key.startsWith(prefix(device) + ':')) store.delete(p.key);
    return store.put(keep, prefix(device));
  }, true);
}

export async function historyRecord(device: boolean, key: string): Promise<Backup> {
  const item = (await points(device)).find(p => p.key === key);
  const data = await deviceRecords.get(key);
  if (!item || data?.record?.id !== item.id || data.checksum !== await digest(data.record)) {
    throw new Error('历史副本已过期或损坏');
  }
  return { ...data.record, key, state: validateState(data.record.state) };
}

export type Selection = { kind: 'bookmark' | 'group'; id: string };

export function compareHistory(current: AppState, old: AppState) {
  const live = new Map(current.bookmarks.map(item => [item.id, item]));
  let added = 0, changed = 0;
  for (const item of old.bookmarks) {
    const existing = live.get(item.id);
    if (!existing) added++;
    else if (JSON.stringify(existing) !== JSON.stringify(item)) changed++;
    live.delete(item.id);
  }
  return { added, changed, removed: live.size };
}

export function restorePart(current: AppState, old: AppState, selection: Selection): AppState {
  if (current.settings.pinHash !== old.settings.pinHash) throw new Error('PIN 不同，请使用整库恢复');
  const groupIds = selection.kind === 'group' ? groupSubtreeIds(old.groups, selection.id) : new Set<string>();
  const picked = old.bookmarks.filter(b => selection.kind === 'bookmark'
    ? b.id === selection.id : b.groupId && groupIds.has(b.groupId));
  const oldGroups = new Map(old.groups.map(g => [g.id, g]));
  const groups = new Map(current.groups.map(g => [g.id, g]));
  const include = (id?: string | null) => {
    while (id && !groups.has(id)) {
      const source = oldGroups.get(id);
      if (!source) throw new Error('历史分组缺失');
      groups.set(id, source);
      id = source.parentId;
    }
  };
  groupIds.forEach(include);
  for (const b of picked) include(b.groupId);
  const bookmarks = new Map(current.bookmarks.map(b => [b.id, b]));
  for (const b of picked) bookmarks.set(b.id, b);
  return validateState({ ...current, groups: [...groups.values()], bookmarks: [...bookmarks.values()] });
}
