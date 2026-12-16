import type { AppState, Bookmark } from '../types';

const CHUNK_LIMIT = 6000; // 保守阈值，低于 8KB 官方上限
/** v3 书签分组的原始字节目标值：约 50 条/组，压缩后 base64 约 4~5KB（低于单 key 限制） */
const GROUP_RAW_LIMIT = 20_000;

/* ----------------------- gzip 压缩与 base64 ----------------------- */

async function gzipCompress(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function gunzipToText(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes.buffer as ArrayBuffer])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** 把字符串切成固定长度的分片（用于 base64 载荷） */
function chunkString(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/** 同步瘦身：favicon 由读取端推导，不占同步配额 */
function slimBookmarks(bookmarks: Bookmark[]): Bookmark[] {
  return bookmarks.map((b) => ({ ...b, favicon: '' }));
}

let lastCompressed = new Map<string, string>();
const encoder = new TextEncoder();
export const byteLen = (value: string) => encoder.encode(value).length;

/** v3 载荷：书签分组与分组（文件夹）数据的 base64 分片 */
interface V3Payload {
  bmChunks: string[];
  grpChunks: string[];
}

/**
 * 构建 v3 载荷：书签按 order 稳定排序、切组、逐组 gzip。
 * 新书签 order 最大、排在末尾 → 通常只影响最后一个分组，利于增量写入。
 */
export async function buildV3Payload(state: AppState): Promise<V3Payload> {
  // 归档书签也写入 sync：local 不跨设备，若归档只存 local，其它设备会看不到这些书签，
  // 且对方一旦写入就会把「不含归档」的快照固化，造成永久丢失。跨设备一致性优先于省配额。
  const slim = slimBookmarks(state.bookmarks)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

  // 仅保留上一轮的压缩结果。按序列化内容命中，预检与写入共用，避免误用旧数据。
  const previous = lastCompressed;
  const next = new Map<string, string>();
  const compress = async (raw: string) => {
    const encoded = previous.get(raw) ?? bytesToBase64(await gzipCompress(raw));
    if (next.size < 256 && raw.length < GROUP_RAW_LIMIT * 2) next.set(raw, encoded);
    return encoded;
  };
  const bmChunks: string[] = [];
  const pack = async (items: string[]): Promise<void> => {
    const encoded = await compress('[' + items.join(',') + ']');
    if (encoded.length <= CHUNK_LIMIT || items.length === 1) {
      bmChunks.push(...chunkString(encoded, CHUNK_LIMIT));
      return;
    }
    const mid = Math.ceil(items.length / 2);
    await pack(items.slice(0, mid));
    await pack(items.slice(mid));
  };

  // 方括号占 2 字节，每条记录之间再计 1 字节逗号，保持 v3 的分组边界。
  let batch: string[] = [];
  let bytes = 2;
  for (const bm of slim) {
    const raw = JSON.stringify(bm);
    bytes += byteLen(raw) + (batch.length ? 1 : 0);
    batch.push(raw);
    if (bytes >= GROUP_RAW_LIMIT) {
      await pack(batch);
      batch = [];
      bytes = 2;
    }
  }
  if (batch.length) await pack(batch);
  const grpChunks = chunkString(await compress(JSON.stringify(state.groups)), CHUNK_LIMIT);
  lastCompressed = next;
  return { bmChunks, grpChunks };
}

/** Chrome Storage 可能调整对象属性顺序。数组顺序及属性值必须参与校验。 */
export async function digest(data: unknown): Promise<string> {
  const json = JSON.stringify(data, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(json));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export async function decodeChunks(parts: string[], independent = false) {
  const unpack = async (encoded: string) => JSON.parse(await gunzipToText(base64ToBytes(encoded)));
  if (!independent) return parts.length ? unpack(parts.join('')) : [];
  const result: Bookmark[] = [];
  for (let i = 0; i < parts.length; i++) {
    // v3 超长单条书签在同一 gzip 流中切块，旧版未记录边界。完整流才能通过 gzip 校验。
    let encoded = parts[i];
    let batch;
    for (;;) {
      try {
        batch = await unpack(encoded);
        break;
      } catch (error) {
        if (parts[i].length !== CHUNK_LIMIT || i + 1 >= parts.length) throw error;
        encoded += parts[++i];
      }
    }
    if (!Array.isArray(batch)) throw new Error('无效的书签分片');
    result.push(...batch);
  }
  return result;
}
