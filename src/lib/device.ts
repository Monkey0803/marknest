import type { AppState } from '../types';
import { digest } from './chunks';
import { loadState, saveState, validateState, VersionChanged, type CloudState } from './storage';
import { capacity } from './imports';

export const MODE = 'mn:device';
export const SIGNAL = 'mn:device-revision';
const LIBRARY = 'library';
let db: Promise<IDBDatabase> | undefined;

function open() {
  return db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('marknest-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { db = undefined; reject(request.error); };
  });
}

// Only resolve writes after commit, including quota failures at transaction end.
async function transaction<T>(run: (store: IDBObjectStore) => IDBRequest<T>, write = false) {
  const database = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = database.transaction('records', write ? 'readwrite' : 'readonly');
    const request = run(tx.objectStore('records'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

export const deviceRecords = {
  get: (key: string) => transaction(s => s.get(key)),
  put: (key: string, value: unknown) => transaction(s => s.put(value, key), true),
  remove: (key: string) => transaction(s => s.delete(key), true),
  backups: async () => {
    const list = await transaction(s => s.getAll(IDBKeyRange.bound('mn:', 'mn:\uffff')));
    return Object.fromEntries(list.map(r => [r.key, r]));
  },
};

export async function deviceMode() {
  return (await chrome.storage.local.get(MODE))[MODE] === true;
}

interface DeviceCopy extends CloudState { baseline: string }

async function checkedCopy(key: string): Promise<DeviceCopy> {
  const record = await deviceRecords.get(key);
  if (!record && key === 'migration') throw new Error('尚无迁移备份');
  if (!record || record.revision !== await digest([record.state, record.baseline])) {
    throw new Error('本机副本校验失败');
  }
  return { ...record, state: validateState(record.state) };
}

export const loadDevice = () => checkedCopy(LIBRARY);

async function copy(key: string, input: AppState, baseline: string) {
  const state = validateState(input);
  const revision = await digest([state, baseline]);
  await deviceRecords.put(key, { state, revision, baseline });
  const saved = await checkedCopy(key);
  if (saved.revision !== revision) throw new VersionChanged();
  return saved;
}

function signal(record: CloudState) {
  const { enabled, intervalHours } = record.state.settings.healthMonitor;
  return chrome.storage.local.set({ [MODE]: true, [SIGNAL]: record.revision, 'mn:alarm': { enabled, intervalHours } });
}

// Called under mn:sync, as are migration and queue processing.
export async function saveDevice(state: AppState, expected: string) {
  const current = await loadDevice();
  if (current.revision !== expected) throw new VersionChanged();
  const saved = await copy(LIBRARY, state, current.baseline);
  await signal(saved);
  return saved;
}

export const migrationBackup = () => checkedCopy('migration');

export async function migrate(device: boolean, revision: string, state: AppState, keepChrome = false) {
  if (device !== await deviceMode()) throw new VersionChanged();
  const cloud = await loadState();
  if (!device) {
    if (cloud.revision !== revision) throw new VersionChanged();
    await copy('migration', state, revision);
    const saved = await copy(LIBRARY, state, revision);
    if ((await loadState()).revision !== revision) throw new VersionChanged();
    await signal(saved);
    return;
  }
  const current = await loadDevice();
  if (current.revision !== revision) throw new VersionChanged();
  if (!keepChrome) {
    if (cloud.revision !== current.baseline) throw new Error('Chrome 版本已变化，请先导出本机备份，再选择保留 Chrome 版本。');
    const check = await capacity(state, false);
    if (check.error) throw new Error(check.error);
  }
  await copy('migration', state, revision);
  if (!keepChrome) {
    const saved = await saveState(state, cloud.revision);
    if ((await loadState()).revision !== saved.revision) throw new VersionChanged();
  }
  await chrome.storage.local.set({ [MODE]: false });
}
