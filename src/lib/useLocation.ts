import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bookmark, Group } from '../types';
import type { FollowMode, SidebarPosition } from './sidebar';
import { groupPath } from './utils';
import { useActivePage } from './useActivePage';

interface Options {
  initial: SidebarPosition;
  mode: FollowMode;
  isOptions: boolean;
  groups: Group[];
  paused: () => boolean;
  findPage: (url: string) => Bookmark | null | undefined;
  resetFilters: () => void;
  reveal: (bm: Bookmark) => void;
  offer: (preset: { url: string; title: string }) => void;
  showToast: (message: string) => void;
  showAction: (message: string, label: string, run: () => void) => void;
}

export function useLocation({ initial, mode, isOptions, groups, paused, findPage,
  resetFilters, reveal, offer, showToast, showAction }: Options) {
  const revealBookmark = (bm: Bookmark) => {
    reveal(bm);
    setScrollRequest({ id: bm.id });
  };
  /** 高亮与单次滚动请求分离，避免持续高亮干扰键盘导航 */
  const [locatedId, setLocatedId] = useState<string | null>(null);
  const [scrollRequest, setScrollRequest] = useState<{ id: string; offset?: number } | null>(initial.anchor ?? null);
  const locateTimer = useRef<number | undefined>(undefined);
  const locationVersion = useRef(0);
  const { active, findOpen } = useActivePage(true);
  useEffect(() => {
    if (isOptions) return;
    locationVersion.current++;
    window.clearTimeout(locateTimer.current);
    const bm = active && mode !== 'off' ? findPage(active.url) : null;
    setLocatedId(bm?.id ?? null);
    setScrollRequest(prev => prev?.offset !== undefined ? prev : null);
    if (mode !== 'jump' || !bm || paused() || document.body.classList.contains('is-resizing') ||
        document.querySelector('[role="dialog"], .bm__more[aria-expanded="true"]')) return;
    revealBookmark(bm);
    // 只有页面或模式变化时才触发定位，避免用户手动切组后被拉回。
  }, [active?.id, active?.url, mode, isOptions]);

  /** 手动定位允许主动结束筛选，未命中时保留收藏入口。 */
  const locateBookmark = useCallback(async (url?: string, title?: string) => {
    const request = ++locationVersion.current;
    if (url === undefined) {
      if (!globalThis.chrome?.tabs?.query) {
        showToast('当前环境无法读取浏览器标签页');
        return;
      }
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (request !== locationVersion.current) return;
        url = tab?.url ?? '';
        title = tab?.title;
      } catch {
        if (request === locationVersion.current) showToast('读取当前标签页失败，请稍后再试');
        return;
      }
    }
    if (!/^https?:\/\//i.test(url)) {
      showToast('当前页面无法定位（仅支持普通网页）');
      return;
    }
    const bm = findPage(url);
    if (!bm) {
      const preset = { url, title: title ?? '' };
      showAction('当前页面尚未收藏', '去收藏', () => offer(preset));
      return;
    }
    resetFilters();
    revealBookmark(bm);
    setLocatedId(bm.id);
    window.clearTimeout(locateTimer.current);
    if (isOptions || mode === 'off') locateTimer.current = window.setTimeout(() => setLocatedId(null), 5000);
    const path = bm.groupId ? groupPath(groups, bm.groupId).map((g) => g.name).join(' / ') : '';
    showToast(`已定位到「${bm.title}」· ${path || '未分组'}`);
  }, [findPage, groups, reveal, resetFilters, offer, isOptions, mode, showAction, showToast]);

  useEffect(() => () => window.clearTimeout(locateTimer.current), []);
  return { findOpen, locateBookmark, locatedId, scrollRequest, setScrollRequest };
}
