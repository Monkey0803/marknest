import type { AppState } from '../types';
import { digest } from './chunks';
import { DamagedData, loadState, saveState, validateState, VersionChanged, type CloudState } from './storage';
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
export async function transaction<T>(run: (store: IDBObjectStore) => IDBRequest<T>, write = false) {
  const database = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = database.transaction('records', write ? 'readwrite' : 'readonly');
    let request: IDBRequest<T>;
    try { request = run(tx.objectStore('records')); }
    catch (error) { tx.abort(); reject(error); return; }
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

function rows() { return IDBKeyRange.bound('row:', 'row;', false, true); }
// 固定按 ID 分桶，新建和拖动不改变已有记录的桶。5 万条时每桶平均约 98 条。
function buckets(state?: AppState) {
  const result = new Map<number, AppState['bookmarks']>();
  for (const item of state?.bookmarks ?? []) {
    let hash = 2166136261;
    for (let i = 0; i < item.id.length; i++) hash = Math.imul(hash ^ item.id.charCodeAt(i), 16777619);
    const index = hash & 511;
    const list = result.get(index);
    if (list) list.push(item);
    else result.set(index, [item]);
  }
  return result;
}
let cached: DeviceCopy | undefined;

async function rawLibrary() {
  const header = await deviceRecords.get(LIBRARY);
  const items = await transaction(s => s.getAll(rows()));
  return { header, items };
}

// 所有读写共用 mn:sync 锁。旧版内嵌书签在下次写入时转换。
export async function loadDevice(): Promise<DeviceCopy> {
  const { header, items } = await rawLibrary();
  try {
    if (!header) throw new Error();
    const state = { ...header.state };
    if (header.ids) {
      const entries = items.flat();
      const byId = new Map(entries.map(item => [item.id, item]));
      if (entries.length !== header.ids.length) throw new Error();
      state.bookmarks = header.ids.map((id: string) => byId.get(id));
    }
    if (header.revision !== await digest([state, header.baseline])) throw new Error();
    const result = { revision: header.revision, baseline: header.baseline, state: validateState(state) };
    cached = header.ids ? result : undefined;
    return result;
  } catch {
    cached = undefined;
    throw new DamagedData('broken:' + await digest([header, items]));
  }
}

async function writeLibrary(input: AppState, baseline: string, previous?: DeviceCopy,
  quarantine?: Awaited<ReturnType<typeof rawLibrary>>) {
  const state = validateState(input);
  const revision = await digest([state, baseline]);
  const { bookmarks, ...metadata } = state;
  const before = buckets(previous?.state);
  const changes = buckets(state);
  for (const [index, values] of changes) {
    if (JSON.stringify(before.get(index)) === JSON.stringify(values)) changes.delete(index);
    before.delete(index);
  }
  await transaction(store => {
    if (quarantine) store.put(quarantine, 'quarantine:' + crypto.randomUUID());
    if (!previous) store.delete(rows());
    for (const id of before.keys()) store.delete('row:' + id);
    for (const [index, values] of changes) store.put(values, 'row:' + index);
    return store.put({ state: metadata, ids: bookmarks.map(b => b.id), baseline, revision }, LIBRARY);
  }, true);
  cached = { state, revision, baseline };
  return cached;
}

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
  if (expected.startsWith('broken:')) {
    const raw = await rawLibrary();
    if ('broken:' + await digest([raw.header, raw.items]) !== expected) throw new VersionChanged();
    // 不信任已损坏的同步基线，避免覆盖其他设备的新版本。
    await writeLibrary(state, 'recovered', undefined, raw);
    const restored = await loadDevice();
    await signal(restored);
    return restored;
  }
  const header = await deviceRecords.get(LIBRARY);
  if (header?.revision !== expected) throw new VersionChanged();
  const current = cached?.revision === expected ? cached : await loadDevice();
  const saved = await writeLibrary(state, current.baseline, header.ids ? current : undefined);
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
    await writeLibrary(state, revision);
    const saved = await loadDevice();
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
