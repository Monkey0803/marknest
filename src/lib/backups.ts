import { deviceRecords } from './device';
import type { AppState } from '../types';
import { validateState, VersionChanged, type CloudState } from './storage';
import { digest } from './chunks';

const COMPLETE = 'mn:complete';
export const DRAFT = 'mn:draft:';
const ARCHIVE = 'mn:archive';

export interface Backup {
  reason?: string;
  key: string;
  id: string;
  at: number;
  revision: string;
  state: AppState;
}

export function snapshot(key: string, { revision, state }: CloudState): Backup {
  return { key, id: crypto.randomUUID(), revision, at: Date.now(), state };
}

async function checked(record: Backup) {
  return { ...record, checksum: await digest(record) };
}

export async function readBackups(onDamaged?: () => void, device = false): Promise<Backup[]> {
  const values = device ? await deviceRecords.backups() : await chrome.storage.local.get(null);
  const records: Backup[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (key !== COMPLETE && !key.startsWith(DRAFT)) continue;
    try {
      const { checksum, ...record } = value as Backup & { checksum: string };
      if (key !== record.key || !record.id || !record.revision || !Number.isFinite(record.at)
          || checksum !== await digest(record)) throw new Error('本地备份校验失败');
      records.push({ ...record, state: validateState(record.state) });
    } catch {
      // 单份损坏不能阻止提取其余已校验的本地副本。
      onDamaged?.();
    }
  }
  return records.sort((a, b) => b.at - a.at);
}

/** 旧版归档只在首次升级时补回。之后以完整快照为准，避免复活已永久删除的条目。 */
export async function preserveLocalData(cloud: CloudState, previous?: Backup) {
  const state = cloud.state;
  if (previous?.revision === cloud.revision) {
    cloud.state = previous.state;
    return;
  }
  let localBookmarks = previous?.state.bookmarks;
  if (!localBookmarks) {
    const legacy = (await chrome.storage.local.get(ARCHIVE))[ARCHIVE];
    if (!Array.isArray(legacy) || !legacy.length) return;
    if (cloud.empty) throw new Error('未找到云端数据，已保留旧版归档');
    localBookmarks = validateState({ ...state, bookmarks: legacy }).bookmarks.filter(b => b.archived);
    const ids = new Set(state.bookmarks.map(b => b.id));
    state.bookmarks = state.bookmarks.concat(localBookmarks.filter(b => !ids.has(b.id)));
  }
  const icons = new Map(localBookmarks.map(b => [b.id, b]));
  state.bookmarks = state.bookmarks.map(b => {
    const local = icons.get(b.id);
    return !b.favicon && local?.url === b.url && local.favicon ? { ...b, favicon: local.favicon } : b;
  });
}

export async function saveComplete(cloud: CloudState, device = false): Promise<Backup> {
  const record = snapshot(COMPLETE, cloud);
  if (device) await deviceRecords.put(COMPLETE, await checked(record));
  else await chrome.storage.local.set({
    [COMPLETE]: await checked(record),
    [ARCHIVE]: cloud.state.bookmarks.filter(b => b.archived),
  });
  return record;
}

export function writeDraft(record: Backup, device = false, current = () => true) {
  return navigator.locks.request(record.key, async () => {
    if (!current()) return;
    if (device) await deviceRecords.put(record.key, await checked(record));
    else await chrome.storage.local.set({ [record.key]: await checked(record) });
  });
}

/** 每个同时编辑的窗口各保留一个未同步版本，只有确认的版本能被清除。 */
export function removeDraft(record: Backup, device = false) {
  return navigator.locks.request(record.key, async () => {
    const current = device ? await deviceRecords.get(record.key) : (await chrome.storage.local.get(record.key))[record.key];
    if (current?.id !== record.id) throw new VersionChanged();
    if (device) await deviceRecords.remove(record.key);
    else await chrome.storage.local.remove(record.key);
  });
}

export const isDraft = (record: Backup) => record.key.startsWith(DRAFT);
