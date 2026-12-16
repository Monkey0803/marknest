import { useState } from 'react';
import type { AppState } from '../types';
import { capacity } from '../lib/imports';
import { migrationBackup } from '../lib/device';
import { downloadFile } from '../lib/utils';
import { decrypt, encrypt, endpoint, remoteFile } from '../lib/vault';
import { usePinGate } from './PinDialog';

export interface StorageProps {
  device: boolean;
  onSwitch: (expected: AppState, keepChrome?: boolean) => Promise<void>;
}

export default function StorageTools({ state, device, onSwitch, preview, saved, onExport }: StorageProps & {
  state: AppState;
  preview: (data: AppState, source: string) => Promise<void>;
  saved: boolean;
  onExport: () => void;
}) {
  const { authorize, dialog } = usePinGate();
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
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
  const transfer = (upload: boolean) => protectedRun(async () => {
    if (!password) throw new Error('请输入备份口令');
    const address = endpoint(url);
    if (!await chrome.permissions.request({ origins: ['https://' + address.hostname + '/*'] })) throw new Error('未获站点访问权限');
    const file = await remoteFile(address, user, secret, password);
    if (!upload) {
      if (!file.state) throw new Error('未找到远端文件');
      await preview(file.state, 'WebDAV');
      return;
    }
    const target = file.state ? `覆盖远端的 ${file.state.bookmarks.length} 条书签` : '创建远端文件';
    if (confirm(`上传本机完整加密副本（${state.bookmarks.length} 条），${target}？`)) {
      await file.upload(state);
      onExport();
      alert('WebDAV 已接受加密副本');
    }
  });
  return <section className="data-section">
    <h3 className="data-section__title">{device ? '仅本机 · IndexedDB' : 'Chrome 同步存储'}</h3>
    <p className="hint">{device ? '自动保存到此设备。卸载扩展会删除本机数据，请定期备份。' : '写入 Chrome 后，其他设备收到更新的时间由浏览器决定。'}</p>
    <fieldset disabled={busy} className="storage-tools">
      <button className="btn btn--ghost" disabled={!saved} onClick={() => change()}>{device ? '迁移到 Chrome' : '迁移到本机'}</button>
      {device && <button className="btn btn--ghost" disabled={!saved} onClick={() => change(true)}>切回并保留 Chrome 版本</button>}
      <button className="btn btn--ghost" onClick={() => protectedRun(async () => {
        const record = await migrationBackup();
        authorize([record.state.settings.pinHash], () => run(() => preview(record.state, '迁移备份')));
      })}>查看迁移前备份</button>
      <details>
        <summary>加密备份{device && '与 WebDAV 手动同步'}</summary>
        <p className="hint">完整副本包含私密分组和回收站。PIN 只锁定界面，备份口令独立且无法找回。关闭面板后清除输入。</p>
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
          <p className="hint">使用支持条件写入的 HTTPS WebDAV 文件。手动上传会替换整个远端副本，下载后可预览并撤销。</p>
          <input placeholder="https://…/marknest.json" value={url} onChange={e => setUrl(e.target.value)} />
          <input placeholder="WebDAV 用户名" value={user} onChange={e => setUser(e.target.value)} />
          <input type="password" autoComplete="off" placeholder="WebDAV 应用密码" value={secret} onChange={e => setSecret(e.target.value)} />
          <button className="btn btn--ghost" disabled={!saved} onClick={() => transfer(true)}>上传加密副本</button>
          <button className="btn btn--ghost" onClick={() => transfer(false)}>下载并比较</button>
        </>}
      </details>
      {message && <div className="notice" role="status">{message}</div>}
    </fieldset>
    {dialog}
  </section>;
}
