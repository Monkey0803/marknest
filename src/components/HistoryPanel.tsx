import { capacity } from '../lib/imports';
import { groupPath } from '../lib/utils';
import { useEffect, useMemo, useState } from 'react';
import { compareHistory, restorePart, type Selection, checkpoint, historyLimit, historyRecord, points, type Point } from '../lib/history';
import { snapshot, type Backup } from '../lib/backups';
import { validateState } from '../lib/storage';
import { decrypt } from '../lib/vault';
import { usePinGate } from './PinDialog';
import { exportBackup, type Recovery } from './BackupPanel';

export default function HistoryPanel({ recovery }: { recovery: Recovery }) {
  const { state, device, sync, backups, resolve, canRestore } = recovery;
  const [list, setList] = useState<Point[]>([]);
  const [limit, setLimit] = useState(historyLimit);
  const [selected, select] = useState<Backup>();
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const diff = useMemo(() => selected ? compareHistory(state, selected.state) : null, [state, selected]);
  const restore = async (part?: Selection) => {
    if (!selected) return;
    try {
      const target = part ? restorePart(state, selected.state, part) : selected.state;
      const check = await capacity(target, device);
      if (check.error) throw new Error(check.error);
      const prompt = part ? '恢复所选历史书签并补齐缺失分组？同 ID 书签会被替换，保留其他书签和现有分组。'
        : '用该副本覆盖当前库的书签、分组和设置？';
      if (confirm(prompt)) await resolve(selected, false, part, state);
    } catch (e) { setError(e instanceof Error ? e.message : '恢复失败'); }
  };
  const [password, setPassword] = useState('');
  const { authorize, dialog } = usePinGate();
  useEffect(() => {
    let active = true;
    navigator.locks.request('mn:sync', async () => {
      await checkpoint(device);
      const items = await points(device);
      if (active) setList(items);
    }).catch(() => setError('历史记录读取失败'));
    return () => { active = false; };
  }, [device, limit, backups]);

  const inspect = async (read: () => Promise<Backup>) => {
    setError('');
    select(undefined);
    try {
      const record = await read();
      authorize([state.settings.pinHash, ...backups.map(b => b.state.settings.pinHash), record.state.settings.pinHash],
        () => select(record));
    } catch { setError('无法读取副本，请检查口令和文件完整性'); }
  };
  const choose = (field: 'days' | 'mb', values: number[]) =>
    <select value={limit[field]} onChange={e => {
      const value = Number(e.target.value);
      if (value < limit[field] && !confirm('缩小范围会清理过期或超额的历史副本，继续？')) return;
      localStorage.setItem('mn:' + field, String(value));
      setLimit(historyLimit());
    }}>{values.map(n => <option key={n} value={n}>{n} {field === 'days' ? '天' : 'MB'}</option>)}</select>;

  return <details className="history-panel">
    <summary>历史备份与文件恢复（{list.length}）</summary>
    <p className="hint">每天首次修改前和重要操作前自动保存，按当前模式分别保留。历史副本仅存本机，未加密。</p>
    <label>保留 {choose('days', [7, 30])}</label> <label>空间 {choose('mb', [32, 128, 512])}</label>
    {list.map(point => <button className="btn btn--ghost btn--block" key={point.key}
      onClick={() => inspect(() => historyRecord(device, point.key))}>
      {point.reason} · {new Date(point.at).toLocaleString('zh-CN')}
    </button>)}
    {sync.issue === 'damaged' && <>
      <input type="password" placeholder="加密备份口令，普通 JSON 留空" value={password} onChange={e => setPassword(e.target.value)} />
      <label>读取恢复文件<input type="file" accept=".json" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void inspect(async () => {
          const text = await file.text();
          const data = password ? await decrypt(text, password) : validateState(JSON.parse(text));
          return snapshot('file', { state: data, revision: 'external' });
        });
      }} /></label>
    </>}
    {error && <p role="alert">{error}</p>}
    {selected && <div className="notice">
      <p>副本 {selected.state.bookmarks.length} 条书签 · {selected.state.groups.length} 个分组</p>
      {!recovery.blocked && diff && <p>整库恢复将新增 {diff.added} 条、更新 {diff.changed} 条、移除 {diff.removed} 条。</p>}
      <button className="btn btn--ghost" onClick={() => exportBackup(selected.state)}>导出此副本</button>
      <button className="btn btn--primary" disabled={!canRestore || ['local','syncing'].includes(sync.phase)}
        onClick={() => void restore()}>恢复完整书签库</button>
      {!recovery.blocked && sync.phase === 'synced' && state.settings.pinHash === selected.state.settings.pinHash && <>
        <input placeholder="查找历史书签或分组" value={search} onChange={e => setSearch(e.target.value)} />
        {search.trim() && <>
          {selected.state.groups.filter(g => g.name.includes(search)).slice(0, 10).map(g =>
            <button className="btn btn--ghost" key={g.id} onClick={() => void restore({ kind: 'group', id: g.id })}>
              恢复分组内容 · {groupPath(selected.state.groups, g.id).map(i => i.name).join(' / ')}
            </button>)}
          {selected.state.bookmarks.filter(b => b.title.includes(search) || b.url.includes(search)).slice(0, 10).map(b =>
            <button className="btn btn--ghost" key={b.id} title={b.url} onClick={() => void restore({ kind: 'bookmark', id: b.id })}>
              恢复书签 · {b.title || b.url}
            </button>)}
        </>}
      </>}
    </div>}
    {dialog}
  </details>;
}
