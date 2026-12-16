import type { AppState } from '../types';
import { importUrlKey, makeBookmark } from './bookmark';
import { byteLen } from './chunks';
import { estimateBytes, SYNC_QUOTA, validateState } from './storage';
import { PALETTE } from './palette';
import { getHost } from './utils';

export async function capacity(state: AppState, device: boolean) {
  const bytes = device ? byteLen(JSON.stringify(state)) : await estimateBytes(state);
  const settings = byteLen(JSON.stringify({ ...state.settings, lastSyncedAt: Date.now() })) + 'mn:settings'.length;
  const error = device ? '' : settings > 8192 ? '设置与文件夹映射超过单项 8 KB，请切换本机模式'
    : bytes > SYNC_QUOTA ? '超过同步容量，请先清理回收站、重复书签或切换本机模式' : '';
  return { bytes, settings, error };
}

export function parseHtml(text: string, state: AppState) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const now = Date.now();
  const groups = [...state.groups];
  const paths = new Map(groups.map(g => [JSON.stringify([g.parentId ?? null, g.name]), g.id]));
  const folders = new Map<Element, string | null>();
  for (const dl of doc.querySelectorAll('dl')) {
    const parent = dl.parentElement?.closest('dl');
    const parentId = parent ? folders.get(parent) ?? null : null;
    const heading = dl.previousElementSibling;
    const name = heading?.tagName === 'H3' && heading.textContent?.trim();
    if (!name) { folders.set(dl, parentId); continue; }
    const path = JSON.stringify([parentId, name]);
    let id = paths.get(path);
    if (!id) {
      id = crypto.randomUUID();
      groups.push({ id, name, parentId, order: now + groups.length, createdAt: now, color: PALETTE[groups.length % PALETTE.length] });
      paths.set(path, id);
    }
    folders.set(dl, id);
  }
  const links = Array.from(doc.querySelectorAll('a[href]'));
  const items = links.flatMap((a, i) => {
    const url = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(url)) return [];
    const groupId = folders.get(a.closest('dl') ?? a) ?? null;
    return [makeBookmark({ title: a.textContent?.trim() || getHost(url), url, groupId }, state.settings, now + i)];
  });
  return { items, groups: groups.slice(state.groups.length), unsupported: links.length - items.length };
}

export async function previewImport(base: AppState, input: AppState, source: string, device: boolean, skipped = 0, unsupported = 0) {
  const key = (url: string) => importUrlKey(url, base.settings);
  const urls = new Set(base.bookmarks.map(b => key(b.url)));
  const replace = source !== 'HTML' && source !== 'Chrome';
  const items = replace ? input.bookmarks : input.bookmarks.slice(base.bookmarks.length);
  let added = 0;
  const accepted = items.filter(b => {
    const url = key(b.url);
    if (urls.has(url)) { skipped++; return false; }
    urls.add(url);
    added++;
    return true;
  });
  const next = validateState(source === 'HTML' ? { ...input, bookmarks: [...base.bookmarks, ...accepted] } : input);
  const groups = new Set(base.groups.map(g => g.id));
  const newGroups = next.groups.filter(g => !groups.has(g.id)).length;
  const removed = base.groups.length + newGroups - next.groups.length;
  return { base, next, source, replace, added, skipped, unsupported, newGroups, removed, ...await capacity(next, device) };
}

export type ImportPreview = Awaited<ReturnType<typeof previewImport>>;
