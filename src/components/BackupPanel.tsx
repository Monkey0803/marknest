import HistoryPanel from './HistoryPanel';
import { useState } from 'react';
import type { BookmarkStore } from '../store/useBookmarkStore';
import type { AppState } from '../types';
import { isDraft } from '../lib/backups';
import { downloadFile } from '../lib/utils';
import { usePinGate } from './PinDialog';

export type Recovery = Pick<BookmarkStore, 'device' | 'state' | 'backupWarning' | 'sync' | 'backups' | 'blocked' | 'canRestore' | 'retry' | 'resolve'>;

export function exportBackup(state: AppState) {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadFile(JSON.stringify(state, null, 2), `marknest-${stamp}.json`, 'application/json');
}

function summary(state: AppState) {
  const deleted = state.bookmarks.filter(b => b.deletedAt).length;
  return `${state.bookmarks.length - deleted} 条书签 · ${state.groups.length} 个分组 · 回收站 ${deleted} 条`;
}

export default function BackupPanel({ recovery }: { recovery: Recovery }) {
  const { device, state, sync, backups, blocked, canRestore, retry, resolve } = recovery;
  const [selected, setSelected] = useState('');
  const { authorize, dialog } = usePinGate();
  const busy = sync.phase === 'syncing';
  const cloudAvailable = !blocked || sync.issue === 'conflict';
  return (
    <section className="data-section recovery">
      <h3 className="data-section__title">本地备份与恢复</h3>
      <p className={sync.issue ? 'form-error' : 'hint'} role="status">{sync.message}</p>
      {sync.issue && (
        <button className="btn btn--ghost btn--sm" onClick={() => void retry()}>
          {blocked ? '重新读取' : '重试同步'}
        </button>
      )}
      <p className="hint">当前快照和草稿用于异常恢复。包含私密分组与回收站，请妥善保存导出的文件。</p>
      {recovery.backupWarning && <p className="form-error">部分本地副本校验失败，已跳过。请导出仍可用的版本。</p>}
      {sync.issue === 'backup' && (state.bookmarks.length > 0 || state.groups.length > 0) && (
        <button className="btn btn--ghost btn--sm" onClick={() => authorize([state.settings.pinHash], () => exportBackup(state))}>
          导出当前内存中的数据
        </button>
      )}
      {!backups.length && <p className="hint">尚无可用的本地副本</p>}
      {backups.map(record => {
        const draft = isDraft(record);
        const hashes = [state.settings.pinHash, backups.find(b => !isDraft(b))?.state.settings.pinHash, record.state.settings.pinHash];
        const protectedData = hashes.some(Boolean);
        const selectionKey = [record.id, ...hashes].join('/');
        const open = selected === selectionKey;
        return (
          <div className="recovery__item" key={record.id}>
            <strong>{draft ? '未同步修改' : '完整快照'}</strong>
            <small>{new Date(record.at).toLocaleString('zh-CN')}</small>
            {(!protectedData || open) && <p className="hint">{summary(record.state)}</p>}
            {!open ? (
              <button className="btn btn--ghost btn--sm" onClick={() => authorize(hashes, () => setSelected(selectionKey))}>
                查看与恢复
              </button>
            ) : (
              <>
                <p className="hint">{cloudAvailable ? `当前数据 · ${summary(state)}` : '当前数据不可用，无法比较数量。'}</p>
                <div className="recovery__actions">
                  <button className="btn btn--ghost btn--sm" onClick={() => exportBackup(record.state)}>导出副本 JSON</button>
                  <button className="btn btn--primary btn--sm" disabled={!canRestore || busy || sync.phase === 'local'}
                    onClick={() => {
                      if (window.confirm(device ? '确认用该副本覆盖本机库？' : '确认使用该副本覆盖当前书签、分组、回收站和设置，并上传至 Chrome 同步存储？')) {
                        void resolve(record);
                      }
                    }}>恢复此版本</button>
                  {draft && sync.issue === 'conflict' && (
                    <button className="btn btn--danger btn--sm" onClick={() => {
                      if (window.confirm(device ? '确认放弃这份修改，保留本机库版本？' : '确认放弃这份未同步修改，保留云端版本？')) void resolve(record, true);
                    }}>{device ? '保留本机库版本' : '保留云端版本'}</button>
                  )}
                  <button className="btn btn--ghost btn--sm" onClick={() => setSelected('')}>收起</button>
                </div>
              </>
            )}
          </div>
        );
      })}
      <HistoryPanel recovery={recovery} />
      {dialog}
    </section>
  );
}
