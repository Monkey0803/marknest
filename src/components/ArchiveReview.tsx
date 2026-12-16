import { useMemo, useState } from 'react';
import type { Bookmark } from '../types';
import { canArchive, lastActivity } from '../lib/health';
import BookmarkReview from './BookmarkReview';

interface Props {
  bookmarks: Bookmark[];
  days: number;
  onArchive: (ids: string[], archive: boolean) => void;
}

export default function ArchiveReview({ bookmarks, days, onArchive }: Props) {
  const [restore, setRestore] = useState(false);
  const { cold, archived } = useMemo(() => {
    const now = Date.now();
    return {
      cold: bookmarks.filter(b => canArchive(b, days, now)).sort((a, b) => lastActivity(a) - lastActivity(b)),
      archived: bookmarks.filter(b => b.archived),
    };
  }, [bookmarks, days]);
  const items = restore ? archived : cold;
  return (
    <>
      <div className="archive-actions">
        <button className={`btn btn--sm ${restore ? 'btn--ghost' : 'btn--primary'}`}
          aria-pressed={!restore} onClick={() => setRestore(false)}>待归档（{cold.length}）</button>
        <button className={`btn btn--sm ${restore ? 'btn--primary' : 'btn--ghost'}`}
          aria-pressed={restore} onClick={() => setRestore(true)}>已归档（{archived.length}）</button>
      </div>
      {!items.length && <p className="hint">{restore ? '暂无归档书签' : days ? '没有符合条件的书签' : '设置天数后可预览待归档书签'}</p>}
      <BookmarkReview key={restore ? 'restore' : days} items={items}
        detail={b => lastActivity(b) ? new Date(lastActivity(b)).toLocaleDateString('zh-CN') : ''}
        action={restore ? '取回' : '归档'} onApply={ids => onArchive(ids, !restore)} />
    </>
  );
}
