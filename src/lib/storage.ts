/**
 * chrome.storage.sync 存储层
 * ---------------------------------------------------------------------------
 * Google 账户同步完全依赖 chrome.storage.sync：只要 Chrome 登录了 Google 账户，
 * 写入这里的数据会自动在所有设备间同步，无需任何后端或 OAuth 配置。
 *
 * 关键约束（Chrome 官方限制）：
 *   - 单个 key 的值最大 8KB（QUOTA_BYTES_PER_ITEM）
 *   - 总容量 100KB（QUOTA_BYTES）
 *
 * v2 存储格式（瘦身 + 压缩）：
 *   - favicon 字段不参与同步（读取端按域名经 Google 图标服务推导，本地缓存于 localStorage），
 *     这是同步数据里占比最大且可完全再生的字段；
 *   - 全量数据 gzip 压缩（CompressionStream）后 base64 切成 <6KB 分片存入
 *     `mn:data:N`，meta.format = 2 标识新格式；
 *   - 兼容读取 v1（明文分片 mn:bm:N / mn:gr:N），首次写入 v2 后清理旧分片。
 *
 * v3 存储格式（增量同步）：
 *   - 书签按 order 稳定排序后切成多个独立分组（每组 gzip 压缩，存 `mn:bg:N`）；
 *   - 写入前与云端现有分片逐 key 比对，只写变化的分片——单条书签的新增/编辑
 *     通常只写 1~2 个分片，大幅减少写入量，也避开 sync 的写入频率限制；
 *   - 分组（文件夹）数量少，整体压缩存 `mn:grp:N`；
 *   - 兼容读取 v1 / v2，首次写入 v3 后清理旧格式分片。
 *   两项压缩合计可把容量天花板提升到约 1000~2000 条书签。
 *
 * 分层存储的跨设备一致性：
 *   chrome.storage.local 不跨设备，因此归档书签若只写 local，在其它设备会「消失」，
 *   且一旦对方写入就把不含归档的快照固化。故归档书签同样参与 sync 分片（保证跨设备一致），
 *   local 另存一份完整副本作为兜底与离线浏览。
 */

import type { AppState, Bookmark, Group, Settings } from '../types';

import { buildV3Payload, byteLen, decodeChunks, digest } from './chunks';

const PREFIX = 'mn:';
export const META_KEY = `${PREFIX}meta`;
const SETTINGS_KEY = `${PREFIX}settings`;
const BM_PREFIX = `${PREFIX}bm:`;
const GR_PREFIX = `${PREFIX}gr:`;
const DATA_PREFIX = `${PREFIX}data:`;
const BG_PREFIX = `${PREFIX}bg:`;
const GRP_PREFIX = `${PREFIX}grp:`;
/** 右键菜单收藏的待处理队列：service worker 写入，前端消费后清空，避免在后台重复实现 v3 分片逻辑 */
export const PENDING_ADD_KEY = `${PREFIX}pending-add`;
/** chrome.storage.sync 总配额（字节） */
export const SYNC_QUOTA = 100_000;

interface Meta {
  checksum?: string;
  version: number;
  /** v2 压缩格式的分片数 */
  dataChunks?: number;
  /** v3 书签分组数 */
  bmGroups?: number;
  /** v3 分组（文件夹）数据分片数 */
  grpChunks?: number;
  /** 存储格式版本；缺省视为 1 */
  format?: number;
  updatedAt: number;
  deviceId: string;
  /** v1 遗留字段，读取旧数据时使用 */
  bmChunks?: number;
  grChunks?: number;
  /** 主题跟随迁移标记：存云端，避免各设备各自用 localStorage 误判 */
  themeMigrated?: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  compact: false,
  followMode: 'jump',
  rememberSidebar: true,
  theme: 'system',
  view: 'list',
  sort: 'manual',
  lastSyncedAt: 0,
  installedAt: Date.now(),
  stripTracking: true,
  browserSync: { enabled: false, lastSyncedAt: 0, syncFolders: true, syncRemovals: true, folderMap: {} },
  smartFolders: [],
  autoTagRules: [],
  healthMonitor: { enabled: false, intervalHours: 24, lastRunAt: 0, deadIds: [] },
  archive: { idleDays: 0, lastRunAt: 0 },
  shortcuts: {},
  searchHistory: [],
};

/** 深合并设置：老用户缺少的新字段用默认值补齐，嵌套对象逐字段补全 */
export function normalizeSettings(raw: Partial<Settings> | undefined): Settings {
  const d = DEFAULT_SETTINGS;
  const src = raw ?? {};
  return {
    ...d,
    ...src,
    followMode: src.followMode === 'off' || src.followMode === 'highlight' ? src.followMode : 'jump',
    compact: src.compact === true,
    rememberSidebar: src.rememberSidebar !== false,
    browserSync: {
      ...d.browserSync,
      ...(src.browserSync ?? {}),
      folderMap: src.browserSync?.folderMap && typeof src.browserSync.folderMap === 'object'
        ? src.browserSync.folderMap : {},
    },
    healthMonitor: { ...d.healthMonitor, ...(src.healthMonitor ?? {}) },
    archive: { ...d.archive, ...(src.archive ?? {}) },
    smartFolders: Array.isArray(src.smartFolders) ? src.smartFolders : [],
    autoTagRules: Array.isArray(src.autoTagRules) ? src.autoTagRules : [],
    shortcuts: src.shortcuts && typeof src.shortcuts === 'object' ? src.shortcuts : {},
    searchHistory: Array.isArray(src.searchHistory) ? src.searchHistory : [],
  };
}

export function defaultState(): AppState {
  return { bookmarks: [], groups: [], settings: normalizeSettings(undefined) };
}

/**
 * 分组数据修复：老版本没有 parentId 字段，或同步过程中出现指向已删除分组的父引用。
 * 统一补全 parentId 并断开非法/成环的父子关系，避免侧栏递归渲染出问题。
 */
export function normalizeGroups(raw: Group[]): Group[] {
  const byId = new Map(raw.map((g) => [g.id, g]));
  return raw.map((g) => {
    const pid = g.parentId ?? null;
    if (!pid || pid === g.id || !byId.has(pid)) return { ...g, parentId: null };
    // 断开环：向上追溯若遇到自己，则提升为顶层
    const seen = new Set<string>([g.id]);
    let cur: Group | undefined = byId.get(pid);
    while (cur) {
      if (seen.has(cur.id)) return { ...g, parentId: null };
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return { ...g, parentId: pid };
  });
}

/**
 * 估算完整状态写入 storage.sync 所需的字节数（按 v3 实际分组压缩流程计算）。
 * 异步：与真实写入同一套流程，预检不产生误判。
 */
export async function estimateBytes(state: AppState): Promise<number> {
  const { bmChunks, grpChunks } = await buildV3Payload(state);
  const dataBytes =
    bmChunks.reduce((s, c) => s + c.length, 0) +
    grpChunks.reduce((s, c) => s + c.length, 0);
  return dataBytes + (bmChunks.length + grpChunks.length) * 10 + byteLen(JSON.stringify(state.settings)) + 280;
}

/** 查询当前同步存储占用字节数（用于配额提示） */
export async function getUsage(): Promise<{ bytes: number; quota: number }> {
  const bytes = await chrome.storage.sync.getBytesInUse(null);
  return { bytes, quota: SYNC_QUOTA };
}

/** 同步诊断信息：扩展 ID（跨设备必须一致）+ 云端分区概览 */
export interface SyncDiagnostic {
  extensionId: string;
  bytes: number;
  quota: number;
  /** v3 为书签分组数；v2 为压缩分片数；v1 为明文分片数 */
  bmChunks: number;
  grChunks: number;
  /** 存储格式版本：3 = 分组压缩 + 增量写入 */
  format: number;
  updatedAt: number;
  deviceId: string;
}

export async function getDiagnostic(): Promise<SyncDiagnostic> {
  const [bytes, metaObj] = await Promise.all([
    chrome.storage.sync.getBytesInUse(null),
    chrome.storage.sync.get(META_KEY),
  ]);
  const meta = metaObj[META_KEY] as Meta | undefined;
  return {
    extensionId: chrome.runtime.id,
    bytes,
    quota: SYNC_QUOTA,
    bmChunks: meta?.bmGroups ?? meta?.dataChunks ?? meta?.bmChunks ?? 0,
    grChunks: meta?.grpChunks ?? meta?.grChunks ?? 0,
    format: meta?.format ?? 1,
    updatedAt: meta?.updatedAt ?? 0,
    deviceId: meta?.deviceId ?? '',
  };
}

/** 右键菜单收藏队列项（由 service worker 直接写入 PENDING_ADD_KEY，前端消费） */
export interface PendingAdd { url: string; title: string; favicon?: string; createdAt: number }

const chunkKey = /^mn:(?:bg|grp|bm|gr|data):\d+$/;
export function isLibraryKey(key: string) {
  return key === META_KEY || key === SETTINGS_KEY || chunkKey.test(key);
}

type Records = Record<string, unknown>;
export class DamagedData extends Error {
  constructor(readonly revision: string) { super('同步数据不完整或校验失败'); }
}
export class VersionChanged extends Error {}

function requireData(valid: unknown): asserts valid {
  if (!valid) throw new Error('数据格式不正确');
}

export function validateState(data: AppState): AppState {
  const { bookmarks, groups, settings } = data;
  requireData(Array.isArray(bookmarks) && Array.isArray(groups));
  requireData(settings && typeof settings === 'object' && !Array.isArray(settings));
  requireData(settings.pinHash == null || typeof settings.pinHash === 'string');
  for (const list of [groups, bookmarks]) {
    requireData(list.every(item => typeof item?.id === 'string' && item.id));
    requireData(new Set(list.map(item => item.id)).size === list.length);
  }
  requireData(groups.every(g => typeof g.name === 'string' && (g.parentId == null || typeof g.parentId === 'string')));
  requireData(bookmarks.every(b => typeof b.title === 'string' && typeof b.url === 'string' && b.url
    && (b.description == null || typeof b.description === 'string')
    && (b.favicon == null || typeof b.favicon === 'string')
    && (b.groupId == null || typeof b.groupId === 'string')
    && Array.isArray(b.tags) && b.tags.every(t => typeof t === 'string')));
  const normalized = normalizeSettings(settings);
  requireData(Array.isArray(normalized.healthMonitor.deadIds) && normalized.healthMonitor.deadIds.every(id => typeof id === 'string'));
  requireData(normalized.searchHistory.every(h => typeof h?.query === 'string'));
  requireData(Object.values(normalized.shortcuts).every(value => typeof value === 'string'));
  requireData(normalized.smartFolders.every(f => typeof f?.query === 'string'));
  requireData(normalized.autoTagRules.every(r => typeof r?.pattern === 'string' && Array.isArray(r.tags)));
  const compatible = bookmarks.map(b => ({
    ...b, description: b.description ?? '', favicon: b.favicon ?? '',
    visitedAt: b.visitedAt ?? 0, visits: b.visits ?? 0, pinned: b.pinned ?? false,
    updatedAt: b.updatedAt ?? b.createdAt ?? 0, order: b.order ?? b.createdAt ?? 0,
  }));
  return { bookmarks: compatible, groups: normalizeGroups(groups), settings: normalized };
}

async function readRecords() {
  const raw = await chrome.storage.sync.get(null);
  const data: Records = Object.fromEntries(Object.entries(raw).filter(([key]) => isLibraryKey(key)));
  return { data, revision: await digest(data) };
}

export interface CloudState {
  state: AppState;
  revision: string;
  empty?: boolean;
}

/** 读取全程无写入。完整校验后才向调用方交付数据。 */
export async function loadState(): Promise<CloudState> {
  const { data, revision } = await readRecords();
  if (!Object.keys(data).length) return { state: defaultState(), revision, empty: true };
  const meta = data[META_KEY] as Meta;
  const raw = data[SETTINGS_KEY] as Settings;
  const parts = (prefix: string, count?: number) => {
    requireData(count !== undefined && Number.isInteger(count) && count >= 0 && count <= 512);
    return Array.from({ length: count }, (_, i) => {
      const value = data[prefix + i];
      requireData(typeof value === 'string' && value);
      return value;
    });
  };
  try {
    requireData(meta && Number.isSafeInteger(meta.updatedAt));
    requireData(!meta.version || meta.version === 1 || meta.version === 2 || meta.version === 3);
    let bookmarks: Bookmark[], groups: Group[];
    if (meta.format === 3) {
      const bm = parts(BG_PREFIX, meta.bmGroups);
      const gr = parts(GRP_PREFIX, meta.grpChunks);
      if (meta.checksum !== undefined) {
        requireData(meta.updatedAt === raw?.lastSyncedAt && meta.checksum === await digest([bm, gr, raw]));
      }
      bookmarks = await decodeChunks(bm, true);
      groups = await decodeChunks(gr);
    } else if (meta.format === 2) {
      const payload = await decodeChunks(parts(DATA_PREFIX, meta.dataChunks));
      ({ bookmarks, groups } = payload);
    } else {
      requireData((meta.format ?? 1) === 1);
      const legacy = <T>(prefix: string, count?: number): T[] => {
        requireData(count !== undefined && Number.isInteger(count) && count >= 0 && count <= 512);
        return Array.from({ length: count }, (_, i) => {
          const items = data[prefix + i];
          requireData(Array.isArray(items));
          return items as T[];
        }).flat();
      };
      bookmarks = legacy(BM_PREFIX, meta.bmChunks);
      groups = legacy(GR_PREFIX, meta.grChunks);
    }
    const state = validateState({ bookmarks, groups, settings: raw });
    if (!meta.themeMigrated && state.settings.theme === 'light' && globalThis.localStorage?.getItem('mn:themeFollowMigrated') !== '1') {
      state.settings.theme = 'system';
    }
    state.settings.lastSyncedAt = meta.updatedAt;
    return { state, revision };
  } catch {
    throw new DamagedData(revision);
  }
}

/** 同一扩展各窗口由同步调度器串行写入。比对完整基线，避免覆盖已到达的新版本。 */
export async function saveState(input: AppState, expected: string): Promise<CloudState> {
  const state = validateState(input);
  const { bmChunks, grpChunks } = await buildV3Payload(state);
  const { data, revision } = await readRecords();
  if (revision !== expected) throw new VersionChanged();
  const old = data[META_KEY] as Meta | undefined;
  const now = Math.max(Date.now(), (Number.isSafeInteger(old?.updatedAt) ? old!.updatedAt : 0) + 1);
  const settings = { ...state.settings, lastSyncedAt: now };
  const meta: Meta = {
    version: 3, format: 3, updatedAt: now, themeMigrated: true,
    deviceId: old?.deviceId || crypto.randomUUID(),
    bmGroups: bmChunks.length, grpChunks: grpChunks.length,
    checksum: await digest([bmChunks, grpChunks, settings]),
  };
  const next: Records = { [SETTINGS_KEY]: settings, [META_KEY]: meta };
  bmChunks.forEach((part, i) => { next[BG_PREFIX + i] = part; });
  grpChunks.forEach((part, i) => { next[GRP_PREFIX + i] = part; });
  const changes = Object.fromEntries(Object.entries(next).filter(([key, value]) => data[key] !== value));
  const stale = Object.keys(data).filter(key => chunkKey.test(key) && !(key in next));
  await chrome.storage.sync.set(changes);
  const committed = await readRecords();
  if (committed.revision !== await digest({ ...data, ...changes })) throw new VersionChanged();
  if (stale.length) {
    try {
      await chrome.storage.sync.remove(stale);
    } catch {
      // 提交已经完成。旧片留待下次成功保存后清理。
      return { state: { ...state, settings }, revision: committed.revision };
    }
  }
  return { state: { ...state, settings }, revision: await digest(next) };
}
