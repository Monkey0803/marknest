import type { AppState, Bookmark } from '../types';
import { importUrlKey, makeBookmark } from './bookmark';
import { BROWSER_EVENTS_KEY, mergeBrowserEvents, type BrowserBmEvent } from './browserSync';
import { PENDING_ADD_KEY, type PendingAdd } from './storage';

/** 调用方与后台入队共用写锁。提交后才确认，重放时以网址和浏览器节点 ID 去重。 */
export async function consumeQueues(state: AppState, persist: (next: AppState) => Promise<void>, device = false) {
  const queue = device ? chrome.storage.local : chrome.storage.sync;
  const pending: PendingAdd[] = (await queue.get(PENDING_ADD_KEY))[PENDING_ADD_KEY] ?? [];
  const events: BrowserBmEvent[] = (await chrome.storage.local.get(BROWSER_EVENTS_KEY))[BROWSER_EVENTS_KEY] ?? [];
  if (!pending.length && !events.length) return;
  let next = state;
  if (events.length && state.settings.browserSync.enabled) {
    next = mergeBrowserEvents(state, events).state;
  }
  const known = new Set(next.bookmarks.filter(b => !b.deletedAt).map(b => importUrlKey(b.url, next.settings)));
  const additions: Bookmark[] = [];
  for (const item of pending) {
    if (!/^https?:\/\//i.test(item.url)) continue;
    const bm = makeBookmark(item, next.settings, item.createdAt || Date.now());
    const key = importUrlKey(bm.url, next.settings);
    if (known.has(key)) continue;
    known.add(key);
    additions.push(bm);
  }
  if (additions.length) next = { ...next, bookmarks: [...additions, ...next.bookmarks] };
  if (next !== state) await persist(next);
  // 同一浏览器内的入队已由写锁串行化。其他设备仍可能在此期间追加记录。
  if (pending.length) {
    const current: PendingAdd[] = (await queue.get(PENDING_ADD_KEY))[PENDING_ADD_KEY] ?? [];
    const remaining = current.filter(item => !pending.some(done =>
      done.createdAt === item.createdAt && done.url === item.url));
    if (remaining.length) await queue.set({ [PENDING_ADD_KEY]: remaining });
    else await queue.remove(PENDING_ADD_KEY);
  }
  if (events.length) await chrome.storage.local.remove(BROWSER_EVENTS_KEY);
}
