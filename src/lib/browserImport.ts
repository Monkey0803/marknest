import type { AppState, Bookmark, Group } from '../types';
import { bookmarkUrl, makeBookmark } from './bookmark';
import { PALETTE } from './palette';
import { getHost, uid } from './utils';

export const readBrowserBookmarks = () =>
  new Promise<chrome.bookmarks.BookmarkTreeNode[]>((resolve, reject) => {
    const api = (globalThis as { chrome?: typeof chrome }).chrome?.bookmarks;
    if (!api || typeof api.getTree !== 'function') {
      reject(new Error('MISSING_BOOKMARKS_PERMISSION'));
      return;
    }
    let settled = false;
    const ok = (nodes?: chrome.bookmarks.BookmarkTreeNode[]) => {
      if (settled) return;
      settled = true;
      resolve(nodes ?? []);
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    try {
      // 同时兼容两种调用风格：老版本只走回调，新版本可能只返回 Promise
      const maybePromise = api.getTree((nodes) => {
        const lastError = chrome.runtime?.lastError;
        if (lastError) fail(new Error(lastError.message || 'BOOKMARKS_API_ERROR'));
        else ok(nodes);
      }) as unknown as Promise<chrome.bookmarks.BookmarkTreeNode[]> | undefined;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(ok).catch(fail);
      }
    } catch (err) {
      fail(err);
    }
  });

/** 供设置页配置文件夹映射：提取浏览器书签树里的文件夹节点（无 url 即文件夹） */
export async function loadBrowserFolders(): Promise<{ id: string; title: string }[]> {
  const tree = await readBrowserBookmarks();
  const out: { id: string; title: string }[] = [];
  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.url) continue;
      out.push({ id: node.id, title: `${'　'.repeat(Math.min(depth, 6))}${node.title || '未命名文件夹'}` });
      if (node.children) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return out;
}

/** Chrome 固定容器默认平铺，显式指定的分组映射优先。 */
export function isBrowserRoot(id: string) {
  return ['0', '1', '2', '3'].includes(id);
}

export function mergeBrowserTree(state: AppState, tree: chrome.bookmarks.BookmarkTreeNode[]) {
  const { settings } = state;
  const now = Date.now();
  const items: Bookmark[] = [];
  const groups: Group[] = [];
  const folderMap = { ...settings.browserSync.folderMap };
  const groupIds = new Set(state.groups.map(g => g.id));
  const key = (parent: string | null, name: string) => JSON.stringify([parent, name]);
  const pool = new Map(state.groups.map(g => [key(g.parentId, g.name), g.id]));
  const knownIds = new Set(state.bookmarks.map(b => b.browserId));
  // 只忽略路径末尾斜杠，保留业务参数和片段中的斜杠。
  const urlKey = (url: string) => bookmarkUrl(url, settings).replace(/^([^?#]*?)\/+([?#]|$)/, '$1$2');
  const urls = new Set(state.bookmarks.map(b => urlKey(b.url)));
  let mapped = false;
  let skipped = 0;
  let unsupported = 0;

  function visit(node: chrome.bookmarks.BookmarkTreeNode, parentId: string | null) {
    if (node.url) {
      if (!/^https?:\/\//i.test(node.url)) { unsupported++; return; }
      const address = urlKey(node.url);
      if (knownIds.has(node.id) || urls.has(address)) { skipped++; return; }
      knownIds.add(node.id);
      urls.add(address);
      const bm = makeBookmark({
        title: node.title || getHost(node.url), url: node.url, groupId: parentId,
      }, settings, now + items.length);
      items.push({ ...bm, browserId: node.id });
      return;
    }
    const name = node.title.trim();
    let target = parentId;
    if (groupIds.has(folderMap[node.id])) {
      target = folderMap[node.id];
    } else if (name && !isBrowserRoot(node.id) && node.parentId !== '0') {
      const path = key(parentId, name);
      target = pool.get(path) ?? null;
      if (!target) {
        target = uid();
        groups.push({ id: target, name, color: PALETTE[groups.length % PALETTE.length],
          createdAt: now, order: now + groups.length, parentId });
        pool.set(path, target);
        groupIds.add(target);
      }
      folderMap[node.id] = target;
      mapped = true;
    }
    node.children?.forEach(child => visit(child, target));
  }
  tree.forEach(root => visit(root, null));
  const summary = { imported: items.length, skipped, unsupported, groups: groups.length };
  if (!mapped && !items.length) return { state, summary };
  return {
    summary,
    state: {
      ...state, bookmarks: [...state.bookmarks, ...items], groups: [...state.groups, ...groups],
      settings: { ...settings, browserSync: { ...settings.browserSync, folderMap, lastSyncedAt: now } },
    },
  };
}
