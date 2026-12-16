import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { sidebarBounds } from './sidebar';
import { useModalFocus } from './useModalFocus';

const widthKey = 'mn:sidebarWidth';

export function useSidebarLayout(wide: boolean) {
  const layoutRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [available, setAvailable] = useState(window.innerWidth);
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem(widthKey)));
  const drag = useRef<{ x: number; width: number; latest: number } | null>(null);
  const { min, max, width } = sidebarBounds(available, preferred, wide);
  useModalFocus(drawerOpen, drawerRef, () => setDrawerOpen(false));

  useLayoutEffect(() => {
    const node = layoutRef.current!;
    const measure = () => {
      setAvailable(node.clientWidth);
      if (window.innerWidth > 470) setDrawerOpen(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => document.body.classList.remove('is-resizing'), []);

  function save(value: number) {
    setPreferred(value);
    if (value) localStorage.setItem(widthKey, String(value));
    else localStorage.removeItem(widthKey);
  }
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)));

  const separator = {
    tabIndex: 0, 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': width,
    onDoubleClick: () => save(0),
    onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
      const targets: Record<string, number> = {
        ArrowLeft: clamp(width - 10), ArrowRight: clamp(width + 10), Home: min, End: max, Enter: 0,
      };
      if (!Object.hasOwn(targets, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      save(targets[e.key]);
    },
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button !== 0 || !e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, width, latest: width };
      document.body.classList.add('is-resizing');
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      drag.current.latest = clamp(drag.current.width + e.clientX - drag.current.x);
      setPreferred(drag.current.latest);
    },
    onLostPointerCapture() {
      const state = drag.current;
      drag.current = null;
      document.body.classList.remove('is-resizing');
      if (state && state.latest !== state.width) save(state.latest);
    },
  };

  return { layoutRef, drawerRef, drawerOpen, setDrawerOpen, width, separator };
}
