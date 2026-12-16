import { useEffect, useRef, useState } from 'react';
import { captureWorkspace, editWorkspaces, readWorkspaces, recentlyClosed, restoreWorkspace,
  type SessionTab, type Workspace } from '../lib/sessions';
import { useModalFocus } from '../lib/useModalFocus';
import { IconClose } from './Icons';

export default function SessionDialog({ tabs, onClose }: { tabs: SessionTab[]; onClose: () => void }) {
  const modal = useRef<HTMLDivElement>(null);
  useModalFocus(true, modal, onClose);
  const [saved, setSaved] = useState<Workspace[]>([]);
  const [recent, setRecent] = useState<Workspace[]>();
  const [name, setName] = useState('');
  const [metadata, setMetadata] = useState(true);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const groupCount = new Set(tabs.map(t => t.groupId).filter(id => id != null && id >= 0)).size;

  useEffect(() => {
    let live = true;
    const refresh = () => readWorkspaces().then(rows => { if (live) setSaved(rows); })
      .catch(() => setNotice('读取本机会话失败'));
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, []);

  useEffect(() => {
    if (!recent || !chrome.sessions?.onChanged) return;
    const refresh = () => { void recentlyClosed().then(setRecent).catch(() => setRecent(undefined)); };
    chrome.sessions.onChanged.addListener(refresh);
    return () => chrome.sessions?.onChanged?.removeListener(refresh);
  }, [recent]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNotice('正在处理…');
    try { setNotice(await action()); }
    catch { setNotice('操作失败，请检查浏览器权限和本机存储空间后重试。'); }
    finally { setBusy(false); }
  }

  function row(s: Workspace, local: boolean) {
    return <article className="session-row" key={s.id}>
      <details>
        <summary>{s.name}</summary>
        <ol>{s.tabs.map((tab, i) => <li key={i}>{tab.title}<small>{tab.url}</small></li>)}</ol>
      </details>
      <small>{new Date(s.createdAt).toLocaleString()} · {s.tabs.length} 页 · {new Set(s.tabs.map(t => t.windowId)).size} 个窗口</small>
      <div className="review-actions">
        <button className="btn btn--primary btn--sm" onClick={() => run(async () => {
          if (s.tabs.length > 25 && !confirm('此会话有 ' + s.tabs.length + ' 个标签页，继续恢复？')) return '已取消恢复';
          const r = await restoreWorkspace(s);
          return `已打开 ${r.opened} 页 · 跳过 ${r.skipped} 页 · 失败 ${r.failed} 页` +
            (r.warnings ? '，部分分组或置顶状态未恢复' : '');
        })}>恢复会话</button>
        {local && <>
          <button className="btn btn--ghost btn--sm" onClick={() => run(async () => {
            const title = prompt('会话名称', s.name)?.trim();
            if (!title) return '已取消重命名';
            setSaved(await editWorkspaces(rows => rows.map(r => r.id === s.id ? { ...r, name: title } : r)));
            return '已重命名';
          })}>重命名</button>
          <button className="btn btn--ghost btn--sm" onClick={() => run(async () => {
            if (!confirm('删除会话「' + s.name + '」？已打开的标签页不会关闭。')) return '已取消删除';
            setSaved(await editWorkspaces(rows => rows.filter(r => r.id !== s.id)));
            return '已删除会话';
          })}>删除</button>
        </>}
      </div>
    </article>;
  }

  return <div className="modal-backdrop" onMouseDown={onClose}>
    <div className="modal modal--wide" role="dialog" aria-label="工作会话" aria-modal="true" ref={modal}
      tabIndex={-1} onMouseDown={e => e.stopPropagation()}>
      <header className="modal__head"><h2 className="modal__title">工作会话</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><IconClose size={16}/></button></header>
      <div className="modal__body data-body">
        {notice && <div role="status" className="notice">{notice}</div>}
        <fieldset className="session-form" disabled={busy}>
          <strong>保存当前范围 · {tabs.length} 页</strong>
          <input className="input" placeholder="会话名称，例如：产品调研" aria-label="会话名称" maxLength={100}
            value={name} onChange={e => setName(e.target.value)} />
          {groupCount > 0 && <label><input type="checkbox" checked={metadata} onChange={e => setMetadata(e.target.checked)} />
            读取 {groupCount} 个标签组的名称、颜色和折叠状态</label>}
          <p className="hint">仅在本机保存普通窗口的网页标题、网址及布局。会话独立于书签备份，卸载后会清除。</p>
          <button className="btn btn--primary" disabled={!tabs.length || !name.trim()} onClick={() => run(async () => {
            const item = await captureWorkspace(name.trim(), tabs, metadata);
            setSaved(await editWorkspaces(rows => [item, ...rows]));
            setName('');
            return metadata && item.groups.length < groupCount ? '已保存会话，未获标签组信息权限' : '已保存会话';
          })}>保存会话</button>
          <strong>已保存 · {saved.length}</strong>
          <p className="hint">恢复时按原窗口打开网页，跳过已打开和重复的网址。不会恢复表单、登录状态或浏览历史。</p>
          {saved.map(s => row(s, true))}
          <button className="btn btn--ghost" onClick={() => run(async () => {
            if (!await chrome.permissions.request({ permissions: ['sessions'] })) return '未获最近关闭记录权限';
            const rows = await recentlyClosed();
            setRecent(rows);
            return rows.length ? '已读取 Chrome 最近关闭记录' : '暂无可恢复网页';
          })}>{recent ? '刷新最近关闭' : '查看最近关闭'}</button>
          <p className="hint">由 Chrome 自动记录，最多读取最近 25 项，不另存浏览记录。</p>
          {recent?.map(s => row(s, false))}
        </fieldset>
      </div>
    </div>
  </div>;
}
