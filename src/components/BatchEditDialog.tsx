import { previewBatch, type BatchChange, type BatchRule } from '../lib/batch';
import type { Bookmark } from '../types';
import { useRef, useState } from 'react';
import { useModalFocus } from '../lib/useModalFocus';
import { IconClose, IconEdit } from './Icons';

type Mode = 'desc' | 'url' | 'rename';

interface Props {
  items: Bookmark[];
  onClose: () => void;
  onApply: (changes: BatchChange[]) => void;
}

export default function BatchEditDialog({ items, onClose, onApply }: Props) {
  const modalRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, modalRef, onClose);
  const [confirmClear, setConfirmClear] = useState(false);
  const [mode, setMode] = useState<Mode>('desc');
  const [desc, setDesc] = useState('');
  const [urlFrom, setUrlFrom] = useState('http://');
  const [urlTo, setUrlTo] = useState('https://');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');

  const rule: BatchRule = mode === 'desc' ? { field: 'description', value: desc }
    : mode === 'url' ? { field: 'url', from: urlFrom, to: urlTo }
    : { field: 'title', find, replace, prefix, suffix };
  const { changes, invalid } = previewBatch(items, rule);
  const clearing = mode === 'desc' && !desc.trim() && changes.length > 0;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div ref={modalRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label="批量编辑" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <h2 className="modal__title"><IconEdit size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />批量编辑 {items.length} 个书签</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><IconClose size={18} /></button>
        </div>
        <div className="modal__body">
          <div className="tabs-inline" role="tablist">
            <button className={mode === 'desc' ? 'is-active' : ''} onClick={() => setMode('desc')}>改备注</button>
            <button className={mode === 'url' ? 'is-active' : ''} onClick={() => setMode('url')}>替换网址</button>
            <button className={mode === 'rename' ? 'is-active' : ''} onClick={() => setMode('rename')}>重命名</button>
          </div>

          {mode === 'desc' && (
            <label className="field">
              <span>新备注（留空则清空所有选中项的备注）</span>
              <textarea value={desc} onChange={(e) => { setDesc(e.target.value); setConfirmClear(false); }} rows={4} placeholder="输入备注内容…" autoFocus />
            </label>
          )}
          {mode === 'url' && (
            <>
              <p className="hint">只替换以「原前缀」开头的网址，其余保持不变。</p>
              <label className="field"><span>原前缀</span><input value={urlFrom} onChange={(e) => setUrlFrom(e.target.value)} placeholder="http://" autoFocus /></label>
              <label className="field"><span>新前缀</span><input value={urlTo} onChange={(e) => setUrlTo(e.target.value)} placeholder="https://" /></label>
            </>
          )}
          {mode === 'rename' && (
            <>
              <label className="field"><span>查找（留空则不加替换）</span><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="要替换的文字" autoFocus /></label>
              <label className="field"><span>替换为</span><input value={replace} onChange={(e) => setReplace(e.target.value)} placeholder="新文字" /></label>
              <label className="field"><span>标题前缀</span><input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="可选" /></label>
              <label className="field"><span>标题后缀</span><input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="可选" /></label>
            </>
          )}
          <section className="batch-preview" aria-label="修改预览">
            <strong aria-live="polite">将修改 {changes.length} 项，跳过 {items.length - changes.length} 项</strong>
            {invalid > 0 && <p className="hint hint--error">{invalid} 项{mode === 'url' ? '网址不符合 HTTP 或 HTTPS 格式' : '标题为空'}，已跳过</p>}
            {changes.slice(0, 3).map(change => (
              <div key={change.id}>
                <del title={change.before}>{change.before || '（空）'}</del>
                <ins title={change.after}>{change.after || '（清空）'}</ins>
              </div>
            ))}
            {changes.length > 3 && <small>仅展示前 3 项变更</small>}
            {clearing && <label><input type="checkbox" checked={confirmClear} onChange={e => setConfirmClear(e.target.checked)} /> 确认清空以上 {changes.length} 条备注</label>}
          </section>
        </div>
        <div className="modal__foot">
          <button className="btn btn--ghost" onClick={onClose}>取消</button>
          <button className="btn btn--primary" disabled={!changes.length || (clearing && !confirmClear)} onClick={() => onApply(changes)}>应用到 {changes.length} 个书签</button>
        </div>
      </div>
    </div>
  );
}
