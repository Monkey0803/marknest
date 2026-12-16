import { useMemo, useState } from 'react';
import type { AppState, Bookmark, Group } from '../types';
import { canArchive } from '../lib/health';
import { suggestGroups } from '../lib/suggestions';
import BookmarkReview from './BookmarkReview';

export interface OrganizeProps {
  state: AppState;
  visibleBookmarks: Bookmark[];
  visibleGroups: Group[];
  onArchive: (ids: string[]) => void;
  onApply: (base: AppState, next: AppState, label: string, organize?: boolean) => boolean;
}

export default function Organize({ state, visibleBookmarks, visibleGroups, onApply, onArchive }: OrganizeProps) {
  const [ignored, setIgnored] = useState(new Set<string>());
  const suggestions = useMemo(() => suggestGroups(visibleBookmarks, visibleGroups), [visibleBookmarks, visibleGroups]);
  const available = visibleBookmarks.filter(b => !b.archived && !b.groupId);
  const items = available.filter(b => suggestions.has(b.id) && !ignored.has(b.id));
  const days = state.settings.archive.idleDays || 90;
  const now = Date.now();
  const idle = visibleBookmarks.filter(b => canArchive(b, days, now));
  return <section className="data-section">
    <h3 className="data-section__title">整理建议</h3>
    <p className="hint">未分类 {available.length} 条 · 根据同站书签和标题建议分组，勾选后才会移动。</p>
    <BookmarkReview items={items} detail={b => '→ ' + suggestions.get(b.id)!.name} action="应用分组" onApply={ids => {
      const picked = new Set(ids);
      const bookmarks = state.bookmarks.map(b => picked.has(b.id)
        ? { ...b, groupId: suggestions.get(b.id)!.id, updatedAt: Date.now() } : b);
      onApply(state, { ...state, bookmarks }, `已整理 ${ids.length} 条书签`, true);
    }} />
    {items.length > 0 && <button className="btn btn--ghost btn--sm" onClick={() =>
      setIgnored(new Set(items.map(b => b.id)))}>本次忽略分组建议</button>}
    <p className="hint">{days} 天未使用 {idle.length} 条 · 已排除置顶和稍后阅读。</p>
    <BookmarkReview items={idle} detail={() => '可归档'} action="归档" onApply={onArchive} />
  </section>;
}
