import type { AppState } from '../types';
import { stripTrackingParams } from './features';
import { accessibleLibrary } from './visibility';

export type FollowMode = 'jump' | 'highlight' | 'off';

export interface SidebarPosition {
  group: string;
  collapsed: string[];
  anchor?: { id: string; offset: number };
}

export function sidebarPosition(state: AppState, raw: string | null): SidebarPosition {
  const fallback = { group: 'all', collapsed: [] };
  try {
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    const groups = new Set(state.groups.map(g => g.id));
    const group = saved.group;
    if (!groups.has(group) && !['all', 'ungrouped', 'recent', 'recent-added', 'read-later'].includes(group)
        && !state.settings.smartFolders.some(f => f.id === group)) return fallback;
    const { lockedGroupIds, visibleBookmarks } = accessibleLibrary(state, new Set());
    if (lockedGroupIds.has(group)) return fallback;
    const collapsed = Array.isArray(saved.collapsed) ? saved.collapsed.filter((id: string) => groups.has(id) && !lockedGroupIds.has(id)) : [];
    const anchor = saved.anchor;
    return { group, collapsed, anchor: Number.isFinite(anchor?.offset) && visibleBookmarks.some(b => b.id === anchor.id)
      ? { id: anchor.id, offset: anchor.offset } : undefined };
  } catch {
    return fallback;
  }
}

export interface OpenPage {
  id: number;
  windowId: number;
  current: boolean;
  url: string;
}

/** 切换标签时保留业务参数、协议、端口与片段；只容忍追踪参数变化。 */
export function openPageLookup(tabs: chrome.tabs.Tab[], windowId?: number) {
  const exact = new Map<string, OpenPage>();
  const clean = new Map<string, OpenPage>();
  const priority = (page: OpenPage) => page.current ? 2 : page.windowId === windowId ? 1 : 0;
  for (const tab of tabs) {
    if (tab.id == null || !tab.url || !/^https?:\/\//i.test(tab.url)) continue;
    const page = { id: tab.id, windowId: tab.windowId, current: tab.active && tab.windowId === windowId, url: tab.url };
    const add = (map: Map<string, OpenPage>, key: string) => {
      const previous = map.get(key);
      if (!previous || priority(page) > priority(previous)) map.set(key, page);
    };
    add(exact, tab.url);
    add(clean, stripTrackingParams(tab.url));
  }
  return (url: string) => exact.get(url) ?? clean.get(stripTrackingParams(url));
}

/** 预留 320px 内容区和分隔条实际占用的 4px，缩窗不覆盖用户偏好。 */
export function sidebarBounds(width: number, preferred: number, wide: boolean) {
  const min = 130;
  const max = Math.max(min, Math.min(360, width - 324));
  const fallback = wide ? 224 : 150;
  const current = Number.isFinite(preferred) && preferred >= min ? preferred : fallback;
  return { min, max, width: Math.min(current, max) };
}
