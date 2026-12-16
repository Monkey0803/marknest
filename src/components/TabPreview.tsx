import { useRef, useState } from 'react';
import type { Bookmark, Settings } from '../types';
import { previewTabs, type NewBookmarkInput } from '../lib/bookmark';
import type { OpenTab } from '../lib/sessions';
import { useModalFocus } from '../lib/useModalFocus';
import { IconClose } from './Icons';

export default function TabPreview({ tabs, lookup, settings, target, onSave, onClose }: {
  tabs: OpenTab[];
  lookup: (url: string) => Bookmark | undefined;
  settings: Settings;
  target: { id: string | null; name: string };
  onSave: (items: NewBookmarkInput[], groupName?: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(true, ref, onClose);
  const [exclude, setExclude] = useState(new Set<number>());
  const [create, setCreate] = useState(false);
  const [name, setName] = useState('');
  const rows = previewTabs(tabs, lookup, settings);
  const candidates = rows.filter(r => !r.reason);
  const selected = candidates.filter(r => !exclude.has(r.tab.id));
  return <div className="modal-backdrop" onMouseDown={onClose}>
    <div ref={ref} className="modal modal--wide" tabIndex={-1} aria-modal="true" role="dialog"
      aria-label="批量收藏预览" onMouseDown={e => e.stopPropagation()}>
      <header className="modal__head"><h2 className="modal__title">批量收藏预览</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><IconClose size={16}/></button></header>
      <div className="modal__body data-body">
        <strong>已选 {selected.length} 页 · 跳过 {tabs.length - candidates.length} 页</strong>
        <label><input type="checkbox" checked={create} onChange={e => setCreate(e.target.checked)} />将所选网页收藏到新分组</label>
        {create ? <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="新分组名称" maxLength={60}/>
          : <p className="hint">收藏到「{target.name}」</p>}
        <div className="review-list">
          {rows.map(({ tab, reason }) => <label className="health-list__row" key={tab.id}>
            <input type="checkbox" checked={!reason && !exclude.has(tab.id)} disabled={!!reason}
              onChange={e => {
                const next = new Set(exclude);
                if (e.target.checked) next.delete(tab.id); else next.add(tab.id);
                setExclude(next);
              }} />
            <span className="review-label" title={tab.url}><strong>{tab.title}</strong><small>{tab.url}</small></span>
            <small>{reason}</small>
          </label>)}
        </div>
        <button className="btn btn--primary" disabled={!selected.length || (create && !name.trim())}
          onClick={() => {
            onSave(selected.map(({ tab }) => ({ title: tab.title, url: tab.url, favicon: tab.favIconUrl,
              groupId: target.id })), create ? name.trim() : undefined);
            onClose();
          }}>确认收藏（{selected.length}）</button>
      </div>
    </div>
  </div>;
}
