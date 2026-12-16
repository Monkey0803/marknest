import type { AppState, Bookmark } from '../types';
import { autoTagsFor, stripTrackingParams } from './features';

export interface NewBookmarkInput {
  title: string;
  url: string;
  description?: string;
  groupId?: string | null;
  tags?: string[];
  /** 网站图标地址（来自浏览器标签页 favIconUrl），为空时由展示层从域名推导 */
  favicon?: string;
}

export function bookmarkUrl(url: string, settings: AppState['settings']) {
  return settings.stripTracking ? stripTrackingParams(url.trim()) : url.trim();
}

export function makeBookmark(input: NewBookmarkInput, settings: AppState['settings'], now: number): Bookmark {
  const url = bookmarkUrl(input.url, settings);
  const tags = [...(input.tags ?? [])];
  const title = input.title.trim() || url;
  for (const tag of autoTagsFor(settings.autoTagRules, { tags, url, title })) {
    if (!tags.includes(tag)) tags.push(tag);
  }
  return {
    id: crypto.randomUUID(), title, url, tags, description: input.description?.trim() ?? '',
    groupId: input.groupId ?? null, favicon: input.favicon ?? '', createdAt: now,
    updatedAt: now, visitedAt: 0, visits: 0, pinned: false, order: now,
  };
}

/** 统一导入去重规则，保留业务参数和片段中的斜杠。 */
export function importUrlKey(url: string, settings: AppState['settings']) {
  return bookmarkUrl(url, settings).replace(/^([^?#]*?)\/+([?#]|$)/, '$1$2');
}

export function bookmarkIndex(items: Bookmark[], settings: AppState['settings']) {
  let index: Map<string, Bookmark> | undefined;
  return (url: string) => {
    if (!index) {
      index = new Map();
      for (const b of items) {
        if (b.deletedAt) continue;
        const key = importUrlKey(b.url, settings);
        if (!index.has(key)) index.set(key, b);
      }
    }
    return index.get(importUrlKey(url, settings));
  };
}

export function previewTabs<T extends { url: string }>(tabs: T[], lookup: (url: string) => Bookmark | undefined,
  settings: AppState['settings']) {
  const seen = new Set<string>();
  return tabs.map(tab => {
    const key = importUrlKey(tab.url, settings);
    const reason = lookup(tab.url) ? '已收藏' : seen.has(key) ? '重复标签页' : '';
    seen.add(key);
    return { tab, reason };
  });
}
