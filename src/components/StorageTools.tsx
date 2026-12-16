import DavReview from './DavReview';
import type { DavController } from '../lib/useDav';
import { davKey, reviewDav, type Review } from '../lib/dav';
import { useState } from 'react';
import type { AppState } from '../types';
import { capacity } from '../lib/imports';
import { deviceRecords, migrationBackup } from '../lib/device';
import { downloadFile } from '../lib/utils';
import { decrypt, encrypt, endpoint, remoteFile, strongTag } from '../lib/vault';
import { usePinGate } from './PinDialog';

export interface StorageProps {
  dav: DavController;
  device: boolean;
  onSwitch: (expected: AppState, keepChrome?: boolean) => Promise<void>;
}

export default function StorageTools({ dav, state, device, onSwitch, preview, saved, onExport }: StorageProps & {
  state: AppState;
  preview: (data: AppState, source: string) => Promise<void>;
  saved: boolean;
  onExport: () => void;
}) {
  const { authorize, dialog } = usePinGate();
  const [password, setPassword] = useState('');
  const [review, setReview] = useState<Review>();
  const [minutes, setMinutes] = useState(() => Number(localStorage.getItem('mn:dav:minutes')) || 5);
  const [url, setUrl] = useState(() => localStorage.getItem('mn:dav:url') ?? '');
  const [user, setUser] = useState(() => localStorage.getItem('mn:dav:user') ?? '');
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (task: () => Promise<void>) => {
    setBusy(true);
    setMessage('正在处理…');
    task().then(() => setMessage('')).catch(e => setMessage(e.message || '数据已变化，请重试'))
      .finally(() => setBusy(false));
  };
  const protectedRun = (task: () => Promise<void>) => authorize([state.settings.pinHash], () => run(task));
  const change = (keep = false) => protectedRun(async () => {
    const size = await capacity(state, !device);
    if (!keep && size.error) throw new Error(size.error);
    const action = keep ? '放弃当前本机版本，重新使用 Chrome 中的数据'
      : device ? '用本机数据覆盖 Chrome 同步库' : '复制到本机，此后更改仅保存在此设备。原 Chrome 数据仍保留';
    if (confirm(`${state.bookmarks.length} 条书签 · ${state.groups.length} 个分组 · 约 ${Math.ceil(size.bytes / 1024)} KB\n${action}。将保留一份迁移前快照，替换上次迁移备份。请先关闭其他 Marknest 窗口。继续？`)) await onSwitch(state, keep);
  });
  const transfer = (mode: 'test' | 'compare' | 'upload' | 'download') => protectedRun(async () => {
    if (!password) throw new Error('请输入备份口令');
    const address = endpoint(url);
    if (!await chrome.permissions.request({ origins: ['https://' + address.hostname + '/*'] })) throw new Error('未获站点访问权限');
    if (mode === 'compare') {
      setReview(await reviewDav(state, { url: address, user, secret, password, minutes }));
      return;
    }
    const file = await remoteFile(address, user, secret, password);
    if (mode === 'test') {
      alert(!file.state ? '已连接，目标文件尚不存在' : strongTag(file.tag) ? '连接与解密成功，支持强 ETag' : '已连接，缺少强 ETag');
      return;
    }
    if (mode === 'download') {
      if (!file.state) throw new Error('未找到远端文件');
      await preview(file.state, 'WebDAV');
      return;
    }
    const target = file.state ? `覆盖远端的 ${file.state.bookmarks.length} 条书签` : '创建远端文件';
    if (confirm(`上传本机完整加密副本（${state.bookmarks.length} 条），${target}？`)) {
      await navigator.locks.request('mn:dav', async () => {
        await file.upload(state, () => dav.verifyDav(state));
        await deviceRecords.put(await davKey(address, user), await encrypt(state, password));
      });
      onExport();
      alert('WebDAV 已接受加密副本');
    }
  });
  return <section className="data-section">
    <h3 className="data-section__title">{device ? '仅本机 · IndexedDB' : 'Chrome 同步存储'}</h3>
    <p className="hint">{device ? '自动保存到此设备。卸载扩展会删除本机数据，请定期备份。' : '写入 Chrome 后，其他设备收到更新的时间由浏览器决定。'}</p>
    <fieldset disabled={busy || dav.busy} className="storage-tools">
      <button className="btn btn--ghost" disabled={!saved || dav.enabled} onClick={() => change()}>{device ? '迁移到 Chrome' : '迁移到本机'}</button>
      {device && <button className="btn btn--ghost" disabled={!saved || dav.enabled} onClick={() => change(true)}>切回并保留 Chrome 版本</button>}
      <button className="btn btn--ghost" onClick={() => protectedRun(async () => {
        const record = await migrationBackup();
        authorize([record.state.settings.pinHash], () => run(() => preview(record.state, '迁移备份')));
      })}>查看迁移前备份</button>
      <details>
        <summary>加密备份{device && '与 WebDAV 同步'}</summary>
        <p className="hint">完整副本包含私密分组和回收站。PIN 只锁定界面，备份口令独立且无法找回。仅开启自动同步时在当前页内存保留凭据。</p>
        <input type="password" autoComplete="off" placeholder="备份口令" value={password} onChange={e => setPassword(e.target.value)} />
        <button className="btn btn--ghost" disabled={!password} onClick={() => protectedRun(async () => {
          downloadFile(await encrypt(state, password), 'marknest.encrypted.json', 'application/json');
          onExport();
        })}>导出加密备份</button>
        <label>读取加密备份<input type="file" accept=".json" disabled={!password} onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) protectedRun(async () => preview(await decrypt(await file.text(), password), '加密备份'));
        }} /></label>
        {device && <>
          <div role="status">{dav.status} {dav.enabled && '· 自动同步中'}</div>
          {localStorage.getItem('mn:dav:last') && <small>本机上次合并 · {new Date(Number(localStorage.getItem('mn:dav:last'))).toLocaleString()}</small>}
          {dav.enabled && <button className="btn btn--ghost" onClick={dav.stop}>停止自动同步</button>}
          {!dav.enabled && !review && <>
          <p className="hint">使用支持条件写入的 HTTPS WebDAV 文件。手动上传会替换整个远端副本，下载后可预览并撤销。</p>
          <input placeholder="https://…/marknest.json" value={url} onChange={e => setUrl(e.target.value)} />
          <input placeholder="WebDAV 用户名" value={user} onChange={e => setUser(e.target.value)} />
          <input type="password" autoComplete="off" placeholder="WebDAV 应用密码" value={secret} onChange={e => setSecret(e.target.value)} />
          <label>自动同步间隔 <select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
            {[1, 5, 15, 30, 60].map(n => <option key={n} value={n}>{n} 分钟</option>)}
          </select></label>
          <button className="btn btn--ghost" onClick={() => {
            try {
              const address = endpoint(url);
              if (address.search) throw new Error('请移除查询参数后再保存');
              localStorage.setItem('mn:dav:url', address.href);
              localStorage.setItem('mn:dav:user', user);
              localStorage.setItem('mn:dav:minutes', String(minutes));
              setMessage('已保存地址、用户名和间隔，未保存密码或口令');
            } catch { setMessage('请使用不含查询参数的 HTTPS 文件地址'); }
          }}>保存服务器配置</button>
          <button className="btn btn--ghost" onClick={() => protectedRun(async () => {
            const address = endpoint(url);
            if (!confirm('清除本页的连接信息和此账户的本机比较基准？不会删除本机书签或远端文件。下次比较将按首次配对处理。')) return;
            const key = await davKey(address, user);
            await navigator.locks.request('mn:dav', async () => { await deviceRecords.remove(key); });
            for (const name of ['url', 'user', 'minutes', 'last']) localStorage.removeItem('mn:dav:' + name);
            setUrl(''); setUser(''); setPassword(''); setSecret(''); setMinutes(5);
          })}>清除配置与比较基准</button>
          <button className="btn btn--ghost" onClick={() => transfer('test')}>测试连接</button>
          <button className="btn btn--primary" disabled={!saved} onClick={() => transfer('compare')}>比较与同步</button>
          <button className="btn btn--ghost" disabled={!saved} onClick={() => transfer('upload')}>上传加密副本</button>
          <button className="btn btn--ghost" onClick={() => transfer('download')}>下载并比较</button>
          </>}
          {review && <DavReview review={review} disabled={!saved || review.local !== state}
            cancel={() => setReview(undefined)} submit={(choices, auto) => run(async () => {
              await dav.run(review.account, { review, choices, auto });
              setReview(undefined);
            })} />}
        </>}
      </details>
      {message && <div className="notice" role="status">{message}</div>}
    </fieldset>
    {dialog}
  </section>;
}
