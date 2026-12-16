import type { Bookmark } from '../types';

export interface LinkCheckResult {
  id: string;
  url: string;
  ok: boolean;
  error?: string;
}

// 保留原有 8 秒单次请求上限。取消整轮时中断在途请求，不把取消计入失败。
async function checkOne(url: string, signal: AbortSignal) {
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 8000);
  try {
    const response = await fetch(url, {
      method: 'GET', mode: 'no-cors', redirect: 'follow', signal: ctrl.signal,
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
    await response.body?.cancel().catch(() => {});
    // 跨域 opaque 响应无法看到 HTTP 状态，只说明有响应。
    if (response.status >= 400) return { ok: false, error: `HTTP ${response.status}` };
    return { ok: true };
  } catch {
    signal.throwIfAborted();
    return { ok: false, error: ctrl.signal.aborted ? '超时' : '无法连接' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

/** 只合并完全相同的网址请求，进度与结果仍按书签计数。 */
export async function checkLinks(
  bookmarks: Bookmark[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<LinkCheckResult[]> {
  signal.throwIfAborted();
  const buckets = new Map<string, string[]>();
  let total = 0;
  for (const { id, url, deletedAt } of bookmarks) {
    if (deletedAt || !/^https?:\/\//i.test(url)) continue;
    const ids = buckets.get(url) ?? [];
    ids.push(id);
    buckets.set(url, ids);
    total++;
  }
  const queue = buckets.entries();
  const results: LinkCheckResult[] = [];
  onProgress(0, total);
  const worker = async () => {
    for (const [url, ids] of queue) {
      signal.throwIfAborted();
      const result = await checkOne(url, signal);
      signal.throwIfAborted();
      for (const id of ids) results.push({ id, url, ...result });
      onProgress(results.length, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, buckets.size) }, worker));
  return results;
}

/** 忽略已改网址、已删除或已锁定的记录，不覆盖此次未检查的书签。 */
export function currentResults(results: LinkCheckResult[], visible: Bookmark[]) {
  const urls = new Map(visible.filter(b => !b.deletedAt).map(b => [b.id, b.url]));
  return results.filter(r => urls.get(r.id) === r.url);
}

export function updateFailures(previous: string[], results: LinkCheckResult[]) {
  const ids = new Set(previous);
  for (const r of results) {
    if (r.ok) ids.delete(r.id);
    else ids.add(r.id);
  }
  return [...ids];
}

export function lastActivity(b: Bookmark) {
  return Math.max(b.visitedAt || 0, b.updatedAt || 0, b.createdAt || 0);
}

export function canArchive(b: Bookmark, days: number, now: number) {
  const last = lastActivity(b);
  return days > 0 && last > 0 && last <= now - days * 86400000 &&
    !b.archived && !b.deletedAt && !b.pinned && !b.readLater;
}

export function healthStats(bookmarks: Bookmark[]) {
  return {
    total: bookmarks.length,
    noTags: bookmarks.filter((b) => b.tags.length === 0).length,
    noDesc: bookmarks.filter((b) => !b.description.trim()).length,
  };
}

/** 本次编辑改变了网址或移入回收站时，旧网址的检测结果不再适用。 */
export function pruneFailures(before: Bookmark[], after: Bookmark[], ids: string[]) {
  if (!ids.length || before === after) return ids;
  const pending = new Set(ids);
  const old = new Map(before.filter(b => pending.has(b.id)).map(b => [b.id, b.url]));
  for (const b of after) {
    if (pending.has(b.id) && !b.deletedAt && (!old.has(b.id) || old.get(b.id) === b.url)) {
      pending.delete(b.id);
    }
  }
  return pending.size ? ids.filter(id => !pending.has(id)) : ids;
}
