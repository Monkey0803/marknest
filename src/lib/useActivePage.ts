import { useEffect, useState } from 'react';
import { openPageLookup } from './sidebar';

/** 使用同一份标签页快照生成活动页面和切换入口，不保存浏览记录。 */
export function useActivePage(enabled: boolean) {
  const [snapshot, setSnapshot] = useState(() => ({
    active: null as { id?: number; url: string } | null, findOpen: openPageLookup([]),
  }));
  useEffect(() => {
    const tabs = globalThis.chrome?.tabs;
    if (!enabled || !tabs?.query || !tabs.onActivated || !tabs.onUpdated) return;
    let sequence = 0;
    const refresh = async () => {
      const request = ++sequence;
      try {
        const [all, [current]] = await Promise.all([
          tabs.query({}), tabs.query({ active: true, currentWindow: true }),
        ]);
        if (request !== sequence) return;
        setSnapshot({
          active: current ? { id: current.id, url: current.url ?? '' } : null,
          findOpen: openPageLookup(all, current?.windowId),
        });
      } catch {
        if (request === sequence) setSnapshot({ active: null as { id?: number; url: string } | null, findOpen: openPageLookup([]) });
      }
    };
    const updated = (_id: number, info: chrome.tabs.TabChangeInfo) => {
      if (info.url !== undefined) void refresh();
    };
    const events = [tabs.onActivated, tabs.onCreated, tabs.onRemoved, tabs.onAttached, tabs.onDetached, tabs.onReplaced];
    for (const event of events) event?.addListener(refresh);
    tabs.onUpdated.addListener(updated);
    void refresh();
    return () => {
      sequence++;
      for (const event of events) event?.removeListener(refresh);
      tabs.onUpdated.removeListener(updated);
    };
  }, [enabled]);
  return snapshot;
}
