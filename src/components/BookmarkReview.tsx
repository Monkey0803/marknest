import { useState } from 'react';
import type { Bookmark } from '../types';
import { getHost } from '../lib/utils';

interface Props {
  items: Bookmark[];
  detail: (item: Bookmark) => string;
  action: string;
  onApply: (ids: string[]) => void;
  danger?: boolean;
  allowIgnore?: boolean;
}

/** 勾选记录绑定当时的网址，列表变化后不把选择转移到新链接上。 */
export default function BookmarkReview({ items, detail, action, onApply, danger, allowIgnore }: Props) {
  const [ignored, setIgnored] = useState(new Set<string>());
  items = items.filter(b => !ignored.has(b.id));
  const [picked, setPicked] = useState(new Map<string, string>());
  const [limit, setLimit] = useState(30);
  const signature = (b: Bookmark) => JSON.stringify([b.url, detail(b)]);
  const selected = items.filter(b => picked.has(b.id) && picked.get(b.id) === signature(b));
  const all = selected.length === items.length;
  if (!items.length) return null;
  return (
    <div className="bookmark-review">
      <div className="review-actions">
        <button className="btn btn--ghost btn--sm" onClick={() =>
          setPicked(all ? new Map() : new Map(items.map(b => [b.id, signature(b)])))}>
          {all ? '取消全选' : `全选 ${items.length} 条`}
        </button>
        <button className={`btn btn--sm ${danger ? 'btn--danger' : 'btn--primary'}`}
          disabled={!selected.length} onClick={() => {
            onApply(selected.map(b => b.id));
            setPicked(new Map());
          }}>{action}（{selected.length}）</button>
        {allowIgnore && <button className="btn btn--ghost btn--sm" disabled={!selected.length}
          onClick={() => { setIgnored(new Set([...ignored, ...selected.map(b => b.id)])); setPicked(new Map()); }}>本次忽略</button>}
      </div>
      <div className="review-list">
        {items.slice(0, limit).map(b => (
          <label key={b.id} className="health-list__row">
            <input type="checkbox" checked={picked.get(b.id) === signature(b)} onChange={e => {
              const next = new Map(picked);
              if (e.target.checked) next.set(b.id, signature(b));
              else next.delete(b.id);
              setPicked(next);
            }} />
            <span className="review-label" title={b.url}>
              <strong>{b.title || getHost(b.url)}</strong>
              <small>{b.url}</small>
            </span>
            <small>{detail(b)}</small>
          </label>
        ))}
        {items.length > limit && <button className="btn btn--ghost btn--sm" onClick={() => setLimit(limit + 30)}>显示更多</button>}
      </div>
    </div>
  );
}
