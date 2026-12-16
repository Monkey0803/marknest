import { bytesToBase64 as encode, base64ToBytes as decode } from './chunks';
import type { AppState } from '../types';
import { validateState } from './storage';

const encoder = new TextEncoder();
async function keyFor(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!password) throw new Error('请输入备份口令');
  const source = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encrypt(state: AppState, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(state)));
  return JSON.stringify({ format: 'marknest-aes-v1', salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(data)) });
}

export async function decrypt(text: string, password: string) {
  try {
    const record = JSON.parse(text);
    if (record.format !== 'marknest-aes-v1') throw new Error();
    const key = await keyFor(password, decode(record.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(record.iv) }, key, decode(record.data));
    return validateState(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    throw new Error('口令错误或加密备份已损坏');
  }
}

export function endpoint(address: string) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.pathname.endsWith('/')) {
    throw new Error('请输入 HTTPS 文件地址，不含用户名或密码');
  }
  return url;
}

export function strongTag(tag: string | null) {
  return !!tag && /^"[^"]*"$/.test(tag);
}

export async function remoteFile(url: URL, user: string, secret: string, password: string) {
  const headers: Record<string, string> = user ? { Authorization: 'Basic ' + encode(encoder.encode(user + ':' + secret)) } : {};
  const request = (options: RequestInit) => fetch(url, {
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(60000), ...options,
  });
  const response = await request({ headers });
  if (!response.ok && response.status !== 404) throw new Error('WebDAV 读取失败 ' + response.status);
  const tag = response.headers.get('etag');
  const state = response.ok ? await decrypt(await response.text(), password) : undefined;
  return {
    state, tag,
    async upload(local: AppState, guardCurrent?: () => void | Promise<void>) {
      if (state && !strongTag(tag)) throw new Error('服务器没有提供强 ETag，已停止覆盖');
      const guard: Record<string, string> = state ? { 'If-Match': tag! } : { 'If-None-Match': '*' };
      const body = await encrypt(local, password);
      await guardCurrent?.();
      const result = await request({ method: 'PUT', body,
        headers: { ...headers, ...guard, 'Content-Type': 'application/json' } });
      if (result.status === 412) throw new Error('远端已变化，请重新比较');
      if (!result.ok) throw new Error('WebDAV 上传失败 ' + result.status);
    },
  };
}
