import { useRef } from 'react';
import type { Bookmark, Group } from '../types';
import { getHost } from '../lib/utils';
import { useModalFocus } from '../lib/useModalFocus';
import { Favicon } from './BookmarkRow';
import { IconClose, IconCopy, IconExternal, IconPencil, IconPin, IconReadingList, IconTrash } from './Icons';

interface Props {
  item: Bookmark;
  modal: boolean;
  groups: Group[];
  paths: Map<string, string>;
  onClose: () => void;
  onOpen: (item: Bookmark) => void;
  onEdit: (item: Bookmark) => void;
  onCopyLink: (item: Bookmark) => void;
  onMoveToGroup: (id: string, group: string | null) => void;
  onTogglePin: (item: Bookmark) => void;
  onToggleReadLater: (item: Bookmark) => void;
  onDelete: (item: Bookmark) => void;
  onTagClick: (tag: string) => void;
}

function date(value: number) {
  return value ? new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }) : '暂无记录';
}

export default function BookmarkDetails({ item, modal, groups, paths, onClose, onOpen, onEdit,
  onCopyLink, onMoveToGroup, onTogglePin, onToggleReadLater, onDelete, onTagClick }: Props) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(modal, ref, onClose);
  const panel = <aside className="bookmark-details" aria-label="书签详情" ref={ref} tabIndex={-1}
    role={modal ? 'dialog' : undefined} aria-modal={modal || undefined} onMouseDown={e => e.stopPropagation()}>
    <header><strong>书签详情</strong>
      <button className="icon-btn" aria-label="关闭详情" onClick={onClose}><IconClose size={16} /></button>
    </header>
    <div className="detail-body">
      <div className="detail-site"><Favicon bm={item} />{getHost(item.url)}</div>
      <h2>{item.title || item.url}</h2>
      <div className="detail-url"><span>{item.url}</span>
        <button className="icon-btn" aria-label="复制链接" title="复制链接" onClick={() => onCopyLink(item)}><IconCopy size={15}/></button>
      </div>
      <div className="detail-actions">
        <button className="btn btn--primary" onClick={() => onOpen(item)}><IconExternal size={14}/>打开网页</button>
        <button className="btn btn--ghost" onClick={() => onEdit(item)}><IconPencil size={14}/>编辑</button>
      </div>
      <div className="detail-actions">
        <button className="btn btn--ghost" aria-pressed={item.pinned} onClick={() => onTogglePin(item)}><IconPin size={14}/>{item.pinned ? '取消置顶' : '置顶'}</button>
        <button className="btn btn--ghost" aria-pressed={!!item.readLater} onClick={() => onToggleReadLater(item)}>
          <IconReadingList size={14}/>{item.readLater ? '移出清单' : '稍后阅读'}</button>
      </div>
      <label className="detail-field">所属分组
        <select value={item.groupId ?? ''} onChange={e => onMoveToGroup(item.id, e.target.value || null)}>
          <option value="">未分组</option>
          {groups.map(g => <option key={g.id} value={g.id}>{paths.get(g.id) || g.name}</option>)}
        </select>
      </label>
      <h3>标签</h3>
      <div className="detail-tags">{item.tags.length ? item.tags.map(tag =>
        <button key={tag} className="tag-pill" onClick={() => onTagClick(tag)}># {tag}</button>) : '暂无标签'}</div>
      <h3>备注</h3>
      <p>{item.description || '暂无备注'}</p>
      <dl>
        <dt>收藏时间</dt><dd>{date(item.createdAt)}</dd>
        <dt>最近修改</dt><dd>{date(item.updatedAt)}</dd>
        <dt>最近访问</dt><dd>{date(item.visitedAt)}</dd>
        <dt>访问次数</dt><dd>{item.visits}</dd>
      </dl>
      <button className="btn btn--ghost detail-delete" onClick={() => onDelete(item)}><IconTrash size={14}/>移入回收站</button>
    </div>
  </aside>;
  return modal ? <div className="modal-backdrop" onMouseDown={onClose}>{panel}</div> : panel;
}
