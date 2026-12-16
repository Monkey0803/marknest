import type { AppState } from '../types';
import { digest } from './chunks';
import { deviceRecords } from './device';
import { compareDav, type Choices } from './davMerge';
import { decrypt, encrypt, remoteFile, strongTag } from './vault';

export interface Account { url: URL; user: string; secret: string; password: string; minutes: number }
export type Review = Awaited<ReturnType<typeof reviewDav>>;

export const davKey = async (url: URL, user: string) => 'dav:' + await digest([url.href, user]);

export async function reviewDav(local: AppState, account: Account) {
  const { url, user, secret, password } = account;
  const key = await davKey(url, user);
  const saved = await deviceRecords.get(key) as string | undefined;
  const file = await remoteFile(url, user, secret, password);
  if (file.state && !strongTag(file.tag)) throw new Error('服务器未提供强 ETag，无法安全同步');
  if (!file.state && saved) throw new Error('远端文件已消失，请核对地址或手动上传重新建立副本');
  const base = saved ? await decrypt(saved, password) : undefined;
  const remote = file.state ?? { ...local, groups: [], bookmarks: [] };
  const plan = compareDav(local, remote, base);
  return { local, remote, base, plan, file, account, key, saved };
}

// Serialize across extension windows. Check both the local snapshot and pairing
// token again after every asynchronous operation preceding a write.
export async function applyDav(review: Review, choices: Choices, check: () => Promise<void>,
  commit: (expected: AppState, next: AppState) => Promise<void>) {
  return navigator.locks.request('mn:dav', async () => {
    const { local, remote, base, key, saved, file, account } = review;
    if (await deviceRecords.get(key) !== saved) throw new Error('其他窗口已同步，请重新比较');
    await check();
    const plan = compareDav(local, remote, base, choices);
    const next = plan.materialize(local);
    if (plan.writeRemote || !file.state) {
      await file.upload(plan.materialize(remote), check);
    } else if (plan.writeLocal) {
      const current = await remoteFile(account.url, account.user, account.secret, account.password);
      if (!current.state || current.tag !== file.tag) throw new Error('远端已变化，请重新比较');
    }
    await check();
    if (plan.writeLocal) await commit(local, next);
    // Both sides may independently converge, including deleting the same item.
    if (!base || plan.differences.length || base.settings.pinHash !== next.settings.pinHash || compareDav(next, base).differences.length) {
      await deviceRecords.put(key, await encrypt(next, account.password));
    }
    localStorage.setItem('mn:dav:last', String(Date.now()));
  });
}
