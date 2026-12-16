import type { SyncStatus } from '../types';
import { relativeTime } from '../lib/utils';
import { IconCloudCheck, IconCloudOff, IconCloud, IconArchive } from './Icons';

interface Props {
  device: boolean;
  sync: SyncStatus;
  onRefresh: () => void;
}

export default function SyncBadge({ device, sync, onRefresh }: Props) {
  const error = sync.phase === 'error';
  const syncing = sync.phase === 'syncing';
  const pending = sync.phase === 'local';
  const label = sync.issue === 'quota' ? '容量不足' : sync.issue === 'queue' ? '等待重试'
    : sync.issue === 'write' ? (device ? '保存失败' : '上传失败') : '同步异常';
  const Icon = error ? IconCloudOff : device ? IconArchive : syncing || pending ? IconCloud : IconCloudCheck;
  const saving = pending && sync.message.startsWith('正在');
  const text = error ? label
    : device ? (pending || syncing ? '保存中' : '仅本机')
    : saving ? '保存中' : pending ? '待同步' : syncing ? '同步中' : 'Chrome 存储';

  return (
    <button
      type="button"
      className={`sync-badge sync-badge--${sync.phase}`}
      disabled={syncing}
      onClick={onRefresh}
      title={`${sync.message} · 点击重试`}
      aria-label={`同步状态：${sync.message}，点击重试`}
    >
      <span className="sync-badge__dot" />
      <Icon size={14} />
      <span className="sync-badge__label">
        {text}
        {!device && sync.phase === 'synced' && sync.lastSyncedAt > 0 &&
          <span className="sync-badge__time"> · {relativeTime(sync.lastSyncedAt)}</span>}
      </span>
    </button>
  );
}
