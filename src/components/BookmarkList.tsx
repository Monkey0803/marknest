import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import type { Bookmark, ViewMode } from '../types';

interface Props {
  items: Bookmark[];
  query: string;
  compact: boolean;
  view: ViewMode;
  dragId: string | null;
  request: { id: string; offset?: number } | null;
  children: (bookmark: Bookmark) => ReactNode;
}

/** 按整行测量，卡片高度随备注、标签展开和窗口宽度变化。 */
export default function BookmarkList({ items, query, compact, view, dragId, request, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const measured = useRef({ width: 0, columns: 1, gap: 7 });
  const anchor = useRef<number | null>(null);
  const [layout, setLayout] = useState({ columns: 1, width: 0, gap: 7 });
  const { columns, width, gap } = layout;
  const large = items.length > 80;
  useLayoutEffect(() => {
    if (!large) return;
    const node = root.current!;
    const update = () => {
      const style = getComputedStyle(node);
      const columns = style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
      const width = node.clientWidth;
      const gap = parseFloat(style.rowGap);
      if (measured.current.width === width && measured.current.columns === columns && measured.current.gap === gap) return;
      const firstLayout = !measured.current.width;
      measured.current = { width, columns, gap };
      if (!firstLayout && width && node.scrollTop && anchor.current === null) {
        const top = node.getBoundingClientRect().top;
        const first = Array.from(node.querySelectorAll<HTMLElement>('.virtual-row'))
          .find(row => row.getBoundingClientRect().bottom > top);
        if (first) anchor.current = Number(first.dataset.index) * first.children.length;
      }
      setLayout(old => old.columns === columns && old.width === width && old.gap === gap
        ? old : { columns, width, gap });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [view, large, compact]);

  const positions = useMemo(() => large ? new Map(items.map((b, i) => [b.id, i])) : null, [items, large]);
  const dragRow = Math.floor((positions?.get(dragId ?? '') ?? -1) / columns);
  const rangeExtractor = useCallback((range: Range) => {
    const rows = defaultRangeExtractor(range);
    // 拖动期间保留源节点，跨屏滚动不会中断浏览器的原生拖放会话。
    if (dragRow >= 0 && !rows.includes(dragRow)) rows.push(dragRow);
    return rows;
  }, [dragRow]);
  const rows = useVirtualizer({
    enabled: large,
    count: large ? Math.ceil(items.length / columns) : 0,
    getScrollElement: () => root.current,
    getItemKey: useCallback((index: number) => items[index * columns].id, [items, columns]),
    estimateSize: () => view === 'grid' ? (compact ? 115 : 160) : (compact ? 68 : 100),
    gap, overscan: 5, rangeExtractor,
  });
  useLayoutEffect(() => {
    if (!large) return;
    rows.measure();
    if (anchor.current !== null) {
      rows.scrollToIndex(Math.floor(anchor.current / columns), { align: 'start' });
      anchor.current = null;
    }
  }, [width, columns, view, rows, large, compact]);

  // 先按索引挂载目标，再根据真实行高校准。用户接管滚动时立即停止校准。
  const handled = useRef<Props['request']>(null);
  const aligning = useRef(false);
  const previousQuery = useRef(query);
  useLayoutEffect(() => {
    // 新查询从第一条结果开始。清空查询时仍允许手动定位请求接管滚动。
    if (previousQuery.current !== query) {
      previousQuery.current = query;
      if (query) {
        aligning.current = false;
        handled.current = request;
        anchor.current = null;
        if (large) rows.scrollToOffset(0);
        else root.current!.scrollTop = 0;
        return;
      }
    }
    if (!request || (handled.current === request && !aligning.current)) return;
    const node = root.current!;
    const selector = `[data-bm-id="${CSS.escape(request.id)}"]`;
    if (positions) {
      const index = positions.get(request.id);
      if (!width || index === undefined) return;
      rows.scrollToIndex(Math.floor(index / columns), { align: request.offset === undefined ? 'center' : 'start' });
    } else if (!node.querySelector(selector)) return;
    handled.current = request;
    aligning.current = true;
    let frame = 0;
    let attempts = 0;
    const align = () => {
      const card = node.querySelector<HTMLElement>(selector);
      if (!card || !node.clientHeight) {
        if (++attempts < 40) schedule();
        return;
      }
      observer.observe(card);
      const rect = card.getBoundingClientRect();
      const delta = rect.top - node.getBoundingClientRect().top - (request.offset ?? (node.clientHeight - rect.height) / 2);
      if (Math.abs(delta) > 1) node.scrollBy({ top: delta, behavior: large || request.offset !== undefined ? 'instant' : 'smooth' });
    };
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(align);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    const content = node.querySelector('.virtual-list');
    if (content) observer.observe(content);
    const stop = () => {
      aligning.current = false;
      cleanup();
    };
    const cleanup = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      window.clearTimeout(settle);
      node.removeEventListener('wheel', stop);
      node.removeEventListener('pointerdown', stop);
    };
    const settle = window.setTimeout(schedule, 200);
    const timeout = window.setTimeout(stop, 800);
    node.addEventListener('wheel', stop, { passive: true });
    node.addEventListener('pointerdown', stop);
    return cleanup;
  }, [query, request, positions, width, columns, rows, items, large]);

  return (
    <div ref={root} className={`bookmark-list ${view === 'grid' ? 'bookmark-list--grid' : ''}`}>
      {!large ? items.map(children) : (
        <div className="virtual-list" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(row => (
            <div key={row.key} data-index={row.index} ref={rows.measureElement} className="virtual-row"
              style={{ top: row.start, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap }}>
              {items.slice(row.index * columns, (row.index + 1) * columns).map(children)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
