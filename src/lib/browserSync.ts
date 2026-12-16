import { pruneFailures } from './health';
/**
 * 浏览器书签增量同步（前端侧）
 * ---------------------------------------------------------------------------
 * service worker 在 public/background.js 里监听 chrome.bookmarks 的增删改事件，
 * 把变更写入 local 队列 mn:browser-events；这里负责消费队列并合并进应用状态。
 * 增量事件在 worker 端已做去重与限长，前端按 browserId 识别同源书签，避免重复。
 */

import type { AppState, Bookmark, Group } from '../types';
import { groupSubtreeIds, uid } from './utils';
import { bookmarkUrl, makeBookmark } from './bookmark';
import { isBrowserRoot } from './browserImport';

export const BROWSER_EVENTS_KEY = 'mn:browser-events';

export type BrowserBmEvent =
  | { type: 'created'; nodeId: string; title: string; url: string; parentId: string | null; at: number }
  | { type: 'changed'; nodeId: string; title?: string; url?: string; at: number }
  /** 删除事件；文件夹删除时 descendantIds 携带被一并删除的后代书签 id */
  | { type: 'removed'; nodeId: string; descendantIds?: string[]; at: number }
  | { type: 'moved'; nodeId: string; parentId: string | null; at: number };

export interface MergeResult {
  state: AppState;
  added: number;
  updated: number;
  removed: number;
}

/**
 * 把浏览器事件合并进应用状态。
 * - created：按 browserId 去重，父文件夹映射为分组（syncFolders 开启时）；
 * - changed：按 browserId 找到书签，更新标题/网址；
 * - moved：更新归属分组；
 * - removed：软删除进回收站（syncRemovals）或彻底移除。
 */
export function mergeBrowserEvents(state: AppState, events: BrowserBmEvent[]): MergeResult {
  const { settings } = state;
  const { syncFolders, syncRemovals } = settings.browserSync;
  const folderMap = { ...settings.browserSync.folderMap };
  const groups = new Map(state.groups.map(g => [g.id, g]));
  const byBrowserId = new Map<string, Bookmark>();
  for (const bm of state.bookmarks) if (bm.browserId) byBrowserId.set(bm.browserId, bm);
  // 旧备份可能有多个本地条目关联同一节点，更新时只替换索引命中的那一条。
  const indexed = new Set(byBrowserId.values());
  const created: Bookmark[] = [];
  let added = 0;
  let updated = 0;
  let removed = 0;
  let foldersChanged = false;
  const now = Date.now();

  const createFolder = (id: string, name: string, parentId: string | null) => {
    const group: Group = {
      id: uid(), name, color: '#8a8f98', createdAt: now,
      order: now + groups.size, parentId,
    };
    groups.set(group.id, group);
    folderMap[id] = group.id;
    foldersChanged = true;
    return group.id;
  };

  const groupForParent = (id: string | null): string | null => {
    if (!syncFolders || !id) return null;
    if (groups.has(folderMap[id])) return folderMap[id];
    return isBrowserRoot(id) ? null : createFolder(id, '浏览器书签', null);
  };

  for (const ev of events) {
    const bm = byBrowserId.get(ev.nodeId);
    const folder = groups.get(folderMap[ev.nodeId]);
    if (ev.type === 'created') {
      if (bm) continue;
      if (!ev.url) {
        if (!syncFolders || folder || isBrowserRoot(ev.nodeId)) continue;
        createFolder(ev.nodeId, ev.title || '浏览器文件夹', groupForParent(ev.parentId));
        continue;
      }
      if (!/^https?:\/\//i.test(ev.url)) continue;
      const item = makeBookmark({
        url: ev.url, title: ev.title || ev.url, groupId: groupForParent(ev.parentId),
      }, settings, now + added);
      const next = { ...item, browserId: ev.nodeId };
      created.push(next);
      indexed.add(next);
      byBrowserId.set(ev.nodeId, next);
      added++;
    } else if (ev.type === 'changed') {
      if (bm) {
        const title = ev.title ?? bm.title;
        const url = ev.url && /^https?:\/\//i.test(ev.url) ? bookmarkUrl(ev.url, settings) : bm.url;
        if (title === bm.title && url === bm.url) continue;
        byBrowserId.set(ev.nodeId, { ...bm, title, url, updatedAt: now });
      } else if (syncFolders && folder && ev.title !== undefined && folder.name !== ev.title) {
        groups.set(folder.id, { ...folder, name: ev.title });
      } else continue;
      updated++;
    } else if (ev.type === 'moved') {
      if (!syncFolders || (!bm && !folder)) continue;
      const parentId = groupForParent(ev.parentId);
      if (bm) {
        if (bm.groupId === parentId) continue;
        byBrowserId.set(ev.nodeId, { ...bm, groupId: parentId, updatedAt: now });
      } else if (folder) {
        if (folder.parentId === parentId || (parentId && groupSubtreeIds([...groups.values()], folder.id).has(parentId))) continue;
        groups.set(folder.id, { ...folder, parentId });
      }
      updated++;
    } else if (ev.type === 'removed') {
      for (const id of [ev.nodeId, ...(ev.descendantIds ?? [])]) {
        if (Object.hasOwn(folderMap, id)) {
          delete folderMap[id];
          foldersChanged = true;
        }
        const item = byBrowserId.get(id);
        if (!item || (syncRemovals && item.deletedAt)) continue;
        if (syncRemovals) byBrowserId.set(id, { ...item, deletedAt: now, updatedAt: now });
        else byBrowserId.delete(id);
        removed++;
      }
    }
  }

  if (!foldersChanged && !added && !updated && !removed) return { state, added, updated, removed };
  // 用节点索引依次合并同批事件，最后按原顺序一次性生成列表。
  const bookmarks: Bookmark[] = [];
  for (const item of [...created.reverse(), ...state.bookmarks]) {
    const latest = item.browserId && indexed.has(item) ? byBrowserId.get(item.browserId) : item;
    if (latest) bookmarks.push(latest);
  }
  return {
    state: {
      ...state, bookmarks, groups: [...groups.values()],
      settings: {
        ...settings, browserSync: { ...settings.browserSync, folderMap, lastSyncedAt: now },
        healthMonitor: { ...settings.healthMonitor,
          deadIds: pruneFailures(state.bookmarks, bookmarks, settings.healthMonitor.deadIds) },
      },
    },
    added, updated, removed,
  };
}
