import { checkpoint, historyRecord, restorePart, type Selection } from '../lib/history';
import { deviceMode, deviceRecords, loadDevice, migrate, MODE, saveDevice, SIGNAL } from '../lib/device';
import { pruneFailures } from '../lib/health';
import type { AppState, SyncStatus } from '../types';
import {
  defaultState, loadState, saveState, DamagedData, VersionChanged,
  isLibraryKey, PENDING_ADD_KEY,
} from '../lib/storage';
import {
  DRAFT, isDraft, readBackups, removeDraft, saveComplete, snapshot,
  preserveLocalData, writeDraft, type Backup,
} from '../lib/backups';
import { consumeQueues } from '../lib/pending';
import { BROWSER_EVENTS_KEY } from '../lib/browserSync';

interface View {
  device: boolean;
  state: AppState;
  ready: boolean;
  sync: SyncStatus;
  backups: Backup[];
  blocked: boolean;
  backupWarning?: boolean;
  canRestore: boolean;
}

type Issue = NonNullable<SyncStatus['issue']>;
const messages: Record<Issue, string> = {
  read: '无法读取云端数据，已暂停写入。请重新读取。',
  damaged: '云端数据不完整或校验失败，已暂停写入。可重新读取或从本机恢复。',
  backup: '本地备份读写失败，原有副本已保留。请检查本机存储空间并重试。',
  conflict: '发现未同步修改。请选择恢复本地版本或保留云端版本。',
  quota: '同步容量不足。请导出备份并清理书签后重试。',
  write: '上传失败，本地修改已保留。请稍后重试。',
  queue: '待处理书签尚未同步，已保留队列。请稍后重试。',
};

/** 一个窗口一个编辑草稿。所有窗口和后台队列共享同一把同步锁。 */
export class SyncController {
  private view: View = {
    device: false, state: defaultState(), ready: false, blocked: true, backups: [], canRestore: false,
    sync: { phase: 'syncing', message: '正在读取云端数据', lastSyncedAt: 0 },
  };
  private readonly subscribers = new Set<() => void>();
  private readonly key = DRAFT + crypto.randomUUID();
  private revision = '';
  private draft?: Backup;
  private disk?: Promise<boolean>;
  private timer?: ReturnType<typeof setTimeout>;
  private refreshPending = false;
  private active = false;
  private migrating = false;
  private readonly windowLock = "mn:window:" + crypto.randomUUID();

  getSnapshot = () => this.view;
  subscribe = (notify: () => void) => {
    this.subscribers.add(notify);
    return () => { this.subscribers.delete(notify); };
  };
  private publish(change: Partial<View>) {
    this.view = { ...this.view, ...change };
    this.subscribers.forEach(fn => fn());
  }
  private status(phase: SyncStatus['phase'], message: string, issue?: Issue): SyncStatus {
    if (this.view.device) {
      message = message.replaceAll('云端', '本机库').replaceAll('上传', '保存').replaceAll('同步', '保存');
    }
    return { phase, message, issue, lastSyncedAt: this.view.state.settings.lastSyncedAt };
  }
  private fail(issue: Issue, blocked: boolean, error?: unknown) {
    if (error) console.warn('Marknest', issue, error);
    if (blocked) clearTimeout(this.timer);
    this.publish({
      ready: true, blocked, canRestore: !!this.revision && issue !== 'read',
      sync: this.status('error', messages[issue], issue),
    });
  }

  start = () => {
    this.active = true;
    const savePending = () => {
      if (!this.draft || this.view.backups.some(b => b.id === this.draft?.id)) return;
      try { localStorage.setItem('mn:closing:' + this.key, JSON.stringify({ device: this.view.device, draft: this.draft })); }
      catch { /* 大库继续依赖已启动的异步草稿写入 */ }
    };
    globalThis.addEventListener?.('pagehide', savePending);
    let release: (() => void) | undefined;
    if ('query' in navigator.locks) {
      const lifetime = new Promise<void>(resolve => { release = resolve; });
      void navigator.locks.request(this.windowLock, () => lifetime);
    }
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[MODE] && changes[MODE].newValue !== this.view.device) {
        location.reload();
        return;
      }
      if ((this.view.device && area === 'local' && (changes[SIGNAL] || changes[PENDING_ADD_KEY]?.newValue))
          || (!this.view.device && area === 'sync' && (Object.keys(changes).some(isLibraryKey) || changes[PENDING_ADD_KEY]?.newValue))
          || (area === 'local' && (changes[BROWSER_EVENTS_KEY]?.newValue ||
            Object.keys(changes).some(k => k.startsWith(DRAFT) && !changes[k].newValue)))) {
        this.requestRead();
      }
    };
    chrome.storage.onChanged.addListener(changed);
    this.requestRead();
    return () => {
      globalThis.removeEventListener?.('pagehide', savePending);
      release?.();
      this.active = false;
      clearTimeout(this.timer);
      chrome.storage.onChanged.removeListener(changed);
    };
  };

  private requestRead() {
    // 当前读取开始后收到的事件会另排一次，确保读取期间的最后一次更新不被漏掉。
    if (this.refreshPending) return;
    this.refreshPending = true;
    void navigator.locks.request('mn:sync', async () => {
      this.refreshPending = false;
      if (this.active) await this.read();
    });
  }

  private async read() {
    let stage: Issue = 'backup';
    try {
      const device = await deviceMode();
      if (this.view.ready && this.revision && device !== this.view.device) return location.reload();
      if (device !== this.view.device) this.publish({ device });
      let backupWarning = false;
      if (globalThis.localStorage) {
        for (const key of Object.keys(localStorage).filter(k => k.startsWith('mn:closing:'))) {
          let entry;
          try { entry = JSON.parse(localStorage.getItem(key)!); }
          catch { backupWarning = true; continue; }
          if (!entry?.draft || typeof entry.draft.key !== 'string') { backupWarning = true; continue; }
          const { device: mode, draft } = entry;
          if (mode !== device || key !== 'mn:closing:' + draft.key || !draft.key.startsWith(DRAFT)) continue;
          await writeDraft(draft, device);
          localStorage.removeItem(key);
        }
      }
      const backups = await readBackups(() => { backupWarning = true; }, device);
      const complete = backups.find(b => !isDraft(b));
      this.publish({ backups, backupWarning });
      stage = 'read';
      const cloud = device ? await loadDevice() : await loadState();
      if (cloud.empty && (complete || this.revision && this.revision !== cloud.revision)) {
        throw new DamagedData(cloud.revision);
      }
      stage = 'backup';
      if (!device) await preserveLocalData(cloud, complete);
      const pending = this.draft;
      if (pending && !(await this.disk)) throw new Error('未能保存本地修改');
      if (!cloud.empty && complete?.revision !== cloud.revision) await saveComplete(cloud, device);
      const latest = await readBackups(undefined, this.view.device);
      if (pending !== this.draft) {
        this.requestRead();
        return;
      }
      if (pending && cloud.revision === this.revision && latest.some(b => b.id === pending.id)) {
        if (this.view.blocked) {
          this.publish({ blocked: false, ready: true, backups: latest, sync: this.status('local', '本地修改待同步') });
          // 暂停时已取消定时上传。基线与草稿均核对通过后，沿用当前同步锁继续提交。
          await this.flushLocked();
        }
        return;
      }
      this.revision = cloud.revision;
      this.draft = undefined;
      clearTimeout(this.timer);
      this.publish({ state: cloud.state, ready: true, backups: latest, canRestore: true });
      if (latest.some(isDraft)) {
        this.fail('conflict', true);
        return;
      }
      this.publish({ blocked: false, sync: this.status('synced', device ? '仅保存在此设备' : '已读取 Chrome 同步存储') });
      stage = 'queue';
      await consumeQueues(cloud.state, async next => {
        if (this.draft) throw new Error('正在编辑，稍后重试');
        await this.upload(next);
      }, device);
    } catch (error) {
      if (error instanceof DamagedData) {
        this.revision = error.revision;
        this.fail('damaged', true);
      } else if (error instanceof VersionChanged) {
        this.requestRead();
      } else {
        this.fail(stage, stage !== 'queue', error);
      }
    }
  }

  commit = (update: (state: AppState) => AppState, reason?: string) => {
    if (this.view.blocked || this.migrating) return;
    let state = update(this.view.state);
    if (state === this.view.state) return;
    const monitor = state.settings.healthMonitor;
    if (monitor === this.view.state.settings.healthMonitor) {
      const deadIds = pruneFailures(this.view.state.bookmarks, state.bookmarks, monitor.deadIds);
      if (deadIds !== monitor.deadIds) {
        state = { ...state, settings: { ...state.settings, healthMonitor: { ...monitor, deadIds } } };
      }
    }
    const draft = snapshot(this.key, { state, revision: this.revision });
    if (reason || this.draft?.reason) draft.reason = reason || this.draft?.reason;
    this.draft = draft;
    this.publish({ state, sync: this.status('local', '正在保存本地修改') });
    this.disk = this.persistDraft(draft);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 180);
  };

  private async persistDraft(record: Backup) {
    try {
      await writeDraft(record, this.view.device, () => this.draft === record);
      if (record === this.draft) globalThis.localStorage?.removeItem('mn:closing:' + this.key);
      if (record === this.draft) {
        this.publish({
          backups: [record, ...this.view.backups.filter(b => b.key !== this.key)],
          sync: this.view.blocked ? this.view.sync : this.status('local', '本地修改待同步'),
        });
      }
      return true;
    } catch (error) {
      if (record === this.draft) this.fail('backup', true, error);
      return false;
    }
  }

  private async upload(state: AppState, source?: Backup) {
    const { device } = this.view;
    if (await deviceMode() !== device) throw new VersionChanged();
    const previous = this.view.backups.find(b => !isDraft(b));
    if (previous && previous.revision === this.revision) {
      const major = source?.key.startsWith('history:') || source?.key === 'file' || source && source.key !== this.key;
      const bulk = previous.state.bookmarks.length !== state.bookmarks.length
        && Math.abs(previous.state.bookmarks.length - state.bookmarks.length) > 1;
      await checkpoint(device, previous, major ? '恢复前' : source?.reason || (bulk ? '批量修改前' : undefined));
    }
    const saved = await (device ? saveDevice : saveState)(state, this.revision);
    this.revision = saved.revision;
    const complete = await saveComplete(saved, device);
    if (source && isDraft(source) && (source.key !== this.key || !this.draft || source.id === this.draft.id)) {
      await removeDraft(source, device);
    }
    if (this.draft && this.draft.id !== source?.id) {
      this.publish({ backups: [complete, ...this.view.backups.filter(isDraft)] });
      return;
    }
    this.draft = undefined;
    const backups = await readBackups(undefined, this.view.device);
    if (this.draft) return;
    this.publish({ state: saved.state, backups, ready: true, blocked: false, canRestore: true });
    if (backups.some(isDraft)) this.fail('conflict', true);
    else this.publish({ sync: this.status('synced', device ? '已保存到本机' : '已提交到 Chrome 同步存储') });
  }

  private flush = () => navigator.locks.request('mn:sync', this.flushLocked);

  private flushLocked = async () => {
    const draft = this.draft;
    if (!draft || this.view.blocked || !(await this.disk) || draft !== this.draft) return;
    this.publish({ sync: this.status('syncing', '正在同步本地修改') });
    try {
      const local = this.view.device ? { [draft.key]: await deviceRecords.get(draft.key) } : await chrome.storage.local.get(draft.key);
      if (draft !== this.draft) return;
      if (local[draft.key]?.id !== draft.id) throw new VersionChanged();
      await this.upload(draft.state, draft);
    } catch (error) {
      if (error instanceof VersionChanged) await this.read();
      else if (this.revision !== draft.revision) this.fail('backup', true, error);
      else this.fail(/quota/i.test(String(error)) ? 'quota' : 'write', false, error);
    }
  };

  verifyDav = async (expected: AppState) => {
    const header = await deviceRecords.get('library');
    if (!await deviceMode() || this.revision !== header?.revision || !this.active || this.migrating ||
        this.view.state !== expected || this.view.blocked || this.view.sync.phase !== 'synced' || this.draft) {
      throw new Error('本机库已变化或待保存，请重新比较');
    }
  };

  applyDav = async (expected: AppState, next: AppState) => {
    if (!this.view.device || this.view.state !== expected || this.view.sync.phase !== 'synced'
        || this.view.blocked || this.migrating || this.draft) throw new Error('本机库已变化，请重新比较');
    this.commit(() => next, 'WebDAV 合并前');
    await this.flush();
    if (this.view.blocked || this.draft || this.view.sync.phase !== 'synced') throw new Error('本机保存未完成，请检查恢复面板');
  };

  switchMode = async (expected: AppState, keepChrome = false) => navigator.locks.request('mn:sync', async () => {
    const { device, blocked, sync, state } = this.view;
    if (blocked || state !== expected || sync.phase !== 'synced' || this.draft) throw new Error('请等待保存完成并重新预览');
    this.migrating = true;
    try {
      const locks = await navigator.locks.query();
      if (locks.held?.some(lock => lock.name?.startsWith('mn:window:') && lock.name !== this.windowLock)) {
        throw new Error('还有其他 Marknest 窗口打开，请关闭后重试');
      }
      for (const local of [true, false]) {
        if ((await readBackups(undefined, local)).some(isDraft)) throw new Error('请先处理未保存的草稿');
      }
      await checkpoint(device, this.view.backups.find(b => !isDraft(b)), '迁移前');
      await migrate(device, this.revision, state, keepChrome);
      location.reload();
    } catch (error) {
      this.migrating = false;
      throw error;
    }
  });

  quotaDeny = () => this.fail('quota', false);

  retry = async () => {
    if (this.view.sync.issue === 'backup' && this.draft && !(await this.disk)) {
      this.disk = this.persistDraft(this.draft);
      if (!await this.disk) return;
    }
    if (!this.view.blocked && this.draft) {
      clearTimeout(this.timer);
      return this.flush();
    }
    return navigator.locks.request('mn:sync', () => this.read());
  };

  resolve = (record: Backup, discard = false, part?: Selection, expected?: AppState) => navigator.locks.request('mn:sync', async () => {
    if (expected && this.view.state !== expected) return;
    if (!this.view.canRestore || this.view.sync.phase === 'syncing' || this.view.sync.phase === 'local') return;
    this.publish({ blocked: true, sync: this.status('syncing', '正在核对备份与云端版本') });
    try {
      const selected = record.key.startsWith('history:') ? await historyRecord(this.view.device, record.key)
        : record.key === 'file' ? record : (await readBackups(undefined, this.view.device)).find(b => b.id === record.id);
      if (!selected) throw new VersionChanged();
      if (discard) {
        if (!isDraft(selected) || (await (this.view.device ? loadDevice() : loadState())).revision !== this.revision) throw new VersionChanged();
        await removeDraft(selected, this.view.device);
        if (this.draft?.id === selected.id) this.draft = undefined;
      } else {
        const next = part ? restorePart(this.view.state, selected.state, part) : selected.state;
        await this.upload(next, selected);
      }
      await this.read();
    } catch (error) {
      if (error instanceof VersionChanged) await this.read();
      else this.fail(/quota/i.test(String(error)) ? 'quota' : 'backup', true, error);
    }
  });
}
