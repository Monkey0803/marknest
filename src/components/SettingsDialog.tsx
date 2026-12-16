import ArchiveReview from './ArchiveReview';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  ArchiveConfig, AutoTagRule, Bookmark, BrowserSyncState, Group, HealthMonitor, Settings,
} from '../types';
import { SHORTCUT_ACTIONS, hashPin, keyComboFromEvent } from '../lib/features';
import { useModalFocus } from '../lib/useModalFocus';
import { uid } from '../lib/utils';
import {
  IconClose, IconWand, IconTabs, IconArchive, IconAlert, IconKeyboard, IconSliders, IconLock,
  IconPlus, IconTrash, IconRefresh,
} from './Icons';

type Tab = 'storage' | 'general' | 'autotag' | 'browsersync' | 'health' | 'archive' | 'shortcuts' | 'privacy';

interface Props {
  open: boolean;
  device: boolean;
  onData: () => void;
  settings: Settings;
  groups: Group[];
  bookmarks: Bookmark[];
  failureCount: number;
  onClose: () => void;
  onPatch: (patch: Partial<Settings>) => void;
  onArchive: (ids: string[], archive: boolean) => void;
  onRunHealthCheck: () => void;
  onSetPin: (hash: string | undefined) => void;
  /** 读取浏览器书签文件夹树，返回 [{ id, title }]，用于配置文件夹映射 */
  onLoadBrowserFolders: () => Promise<{ id: string; title: string }[]>;
}

export default function SettingsDialog({
  open, device, onData, settings, groups, bookmarks, failureCount, onClose, onPatch,
  onArchive, onRunHealthCheck, onSetPin, onLoadBrowserFolders,
}: Props) {
  const modalRef = useRef<HTMLDivElement>(null);
  useModalFocus(open, modalRef, onClose);
  const [tab, setTab] = useState<Tab>('general');
  const [newRule, setNewRule] = useState<{ kind: 'domain' | 'keyword'; pattern: string; tags: string }>({ kind: 'domain', pattern: '', tags: '' });
  const [pinInput, setPinInput] = useState('');
  const [recording, setRecording] = useState<string | null>(null);
  const [browserFolders, setBrowserFolders] = useState<{ id: string; title: string }[]>([]);
  const [folderLoadError, setFolderLoadError] = useState('');

  // 打开设置时按需加载浏览器文件夹，供映射配置使用；失败只在本区提示，不影响其它设置
  useEffect(() => {
    if (!open || tab !== 'browsersync') return;
    let alive = true;
    onLoadBrowserFolders()
      .then((list) => { if (alive) { setBrowserFolders(list); setFolderLoadError(''); } })
      .catch(() => { if (alive) setFolderLoadError('无法读取浏览器书签，请确认已授予「书签」权限'); });
    return () => { alive = false; };
  }, [open, tab, onLoadBrowserFolders]);

  if (!open) return null;

  const patchBrowserSync = (patch: Partial<BrowserSyncState>) =>
    onPatch({ browserSync: { ...settings.browserSync, ...patch } });
  const patchHealth = (patch: Partial<HealthMonitor>) =>
    onPatch({ healthMonitor: { ...settings.healthMonitor, ...patch } });
  const patchArchive = (patch: Partial<ArchiveConfig>) =>
    onPatch({ archive: { ...settings.archive, ...patch } });

  const addRule = () => {
    const pattern = newRule.pattern.trim();
    const tags = newRule.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
    if (!pattern || tags.length === 0) return;
    const rule: AutoTagRule = { id: uid(), kind: newRule.kind, pattern, tags, createdAt: Date.now() };
    onPatch({ autoTagRules: [...settings.autoTagRules, rule] });
    setNewRule({ ...newRule, pattern: '', tags: '' });
  };

  const tabs: { id: Tab; label: string; section?: string; icon: ReactNode }[] = [
    { id: 'general', section: '使用偏好', label: '外观与导航', icon: <IconSliders size={14} /> },
    { id: 'shortcuts', label: '快捷键', icon: <IconKeyboard size={14} /> },
    { id: 'autotag', section: '自动整理', label: '自动标签', icon: <IconWand size={14} /> },
    { id: 'health', label: '死链巡检', icon: <IconAlert size={14} /> },
    { id: 'archive', label: '闲置归档', icon: <IconArchive size={14} /> },
    { id: 'storage', section: '数据与隐私', label: '存储与备份', icon: <IconArchive size={14} /> },
    { id: 'browsersync', label: '浏览器同步', icon: <IconTabs size={14} /> },
    { id: 'privacy', label: '私密分组', icon: <IconLock size={14} /> },
  ];

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div ref={modalRef} tabIndex={-1} className="modal modal--wide settings-modal" role="dialog" aria-modal="true" aria-label="设置" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <h2 className="modal__title">设置</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><IconClose size={18} /></button>
        </div>
        <div className="settings-layout">
          <nav className="settings-nav" role="tablist" aria-label="设置分类"
            onKeyDown={e => {
              const current = tabs.findIndex(t => t.id === tab);
              const next: Record<string, number> = {
                ArrowRight: current + 1, ArrowDown: current + 1, ArrowLeft: current - 1, ArrowUp: current - 1,
                Home: 0, End: tabs.length - 1,
              };
              if (!Object.hasOwn(next, e.key)) return;
              e.preventDefault();
              const index = (next[e.key] + tabs.length) % tabs.length;
              setTab(tabs[index].id);
              e.currentTarget.querySelectorAll('button')[index].focus();
            }}>
            {tabs.map((t) => (
              <button key={t.id} data-section={t.section} className={`settings-nav__item ${tab === t.id ? 'is-active' : ''}`} onClick={() => setTab(t.id)}
                id={`settings-${t.id}`} role="tab" aria-selected={tab === t.id}
                tabIndex={tab === t.id ? 0 : -1} aria-controls="settings-panel">
                {t.icon}{t.label}
              </button>
            ))}
          </nav>
          <div key={tab} className="settings-body" role="tabpanel" id="settings-panel" aria-labelledby={`settings-${tab}`}>
            {tab === 'storage' && <>
              <h3>存储与备份</h3>
              <div className="storage-summary">
                <strong>{device ? '仅本机 · IndexedDB' : 'Chrome 同步存储'}</strong>
                <p className="hint">{device ? '书签保存在当前浏览器配置中。卸载前请导出完整备份。' : 'Chrome 负责在登录同一账户并开启同步的设备间传递更新。'}</p>
                <button className="btn btn--primary" onClick={onData}>管理存储与备份</button>
              </div>
              <p className="hint">在「数据与整理」中切换存储模式、查看历史版本或导出加密备份。本机模式还支持 WebDAV 比较与自动同步。</p>
              <h3>浏览器书签</h3>
              <p className="hint">跟随 Chrome 原生书签的变更与书签库的存储模式独立。</p>
              <button className="btn btn--ghost" onClick={() => setTab('browsersync')}>配置浏览器同步</button>
            </>}
            {tab === 'general' && (
              <>
                <h3>外观与导航</h3>
                <label className="toggle-row follow-setting">
                  <span><strong>主题</strong><small>侧栏和管理工作台共用</small></span>
                  <select aria-label="主题" value={settings.theme} onChange={e => onPatch({ theme: e.target.value as Settings['theme'] })}>
                    <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
                  </select>
                </label>
                <label className="toggle-row follow-setting">
                  <span><strong>书签布局</strong></span>
                  <select aria-label="书签布局" value={settings.view} onChange={e => onPatch({ view: e.target.value as Settings['view'] })}>
                    <option value="list">列表</option><option value="grid">网格</option>
                  </select>
                </label>
                <label className="toggle-row">
                  <span><strong>紧凑模式</strong><small>缩小卡片间距，标题和备注各显示一行</small></span>
                  <input type="checkbox" checked={settings.compact} onChange={e => onPatch({ compact: e.target.checked })} />
                </label>
                <label className="toggle-row follow-setting">
                  <span><strong>侧栏自动定位</strong><small>切换网页时的行为，手动定位始终可用</small></span>
                  <select aria-label="侧栏自动定位" value={settings.followMode} onChange={e => onPatch({ followMode: e.target.value as Settings['followMode'] })}>
                    <option value="jump">跳转并高亮</option>
                    <option value="highlight">仅高亮</option>
                    <option value="off">关闭</option>
                  </select>
                </label>
                <label className="toggle-row">
                  <span><strong>记住侧栏位置</strong><small>在本机恢复分组、折叠状态和阅读位置。自动跳转优先。</small></span>
                  <input type="checkbox" checked={settings.rememberSidebar} onChange={e => onPatch({ rememberSidebar: e.target.checked })} />
                </label>
                <label className="toggle-row">
                  <span><strong>清理追踪参数</strong><small>收藏时自动移除 utm_*、fbclid 等参数，不影响去重与正常 query</small></span>
                  <input type="checkbox" checked={settings.stripTracking} onChange={(e) => onPatch({ stripTracking: e.target.checked })} />
                </label>
                <p className="hint hint--foot">设置自动保存到当前书签库。可在「数据与整理」中查看或切换存储模式。</p>
              </>
            )}

            {tab === 'autotag' && (
              <>
                <h3>自动打标签规则</h3>
                <p className="hint">收藏书签时按域名或关键词命中规则，自动追加标签。</p>
                <div className="rule-add">
                  <select value={newRule.kind} onChange={(e) => setNewRule({ ...newRule, kind: e.target.value as 'domain' | 'keyword' })}>
                    <option value="domain">域名</option>
                    <option value="keyword">关键词</option>
                  </select>
                  <input value={newRule.pattern} onChange={(e) => setNewRule({ ...newRule, pattern: e.target.value })} placeholder={newRule.kind === 'domain' ? 'github.com' : '设计'} aria-label="匹配值" />
                  <input value={newRule.tags} onChange={(e) => setNewRule({ ...newRule, tags: e.target.value })} placeholder="标签，多个用逗号" aria-label="标签" />
                  <button className="btn btn--primary btn--sm" onClick={addRule}><IconPlus size={13} /> 添加</button>
                </div>
                <div className="rule-list">
                  {settings.autoTagRules.length === 0 ? <p className="rb-empty">还没有规则</p> : settings.autoTagRules.map((r) => (
                    <div key={r.id} className="rule-row">
                      <span className="rule-kind">{r.kind === 'domain' ? '域名' : '关键词'}</span>
                      <code>{r.pattern}</code>
                      <span className="rule-arrow">→</span>
                      <div className="rule-tags">{r.tags.map((t) => <em key={t}>{t}</em>)}</div>
                      <button className="icon-btn icon-btn--sm" title="删除" aria-label="删除规则" onClick={() => onPatch({ autoTagRules: settings.autoTagRules.filter((x) => x.id !== r.id) })}><IconTrash size={13} /></button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === 'browsersync' && (
              <>
                <h3>浏览器书签增量同步</h3>
                <label className="toggle-row">
                  <span><strong>开启自动同步</strong><small>浏览器书签新增/改名/移动/删除时自动合并进 Marknest</small></span>
                  <input type="checkbox" checked={settings.browserSync.enabled} onChange={(e) => patchBrowserSync({ enabled: e.target.checked })} />
                </label>
                <label className="toggle-row">
                  <span><strong>同步文件夹为分组</strong><small>关闭后，浏览器中的移动和文件夹改名不会改变已有分组。</small></span>
                  <input type="checkbox" checked={settings.browserSync.syncFolders} onChange={(e) => patchBrowserSync({ syncFolders: e.target.checked })} />
                </label>
                <label className="toggle-row">
                  <span><strong>删除同步到回收站</strong><small>开启时可从回收站还原。关闭后，浏览器删除的书签也会从 Marknest 永久删除。</small></span>
                  <input type="checkbox" checked={settings.browserSync.syncRemovals} onChange={(e) => patchBrowserSync({ syncRemovals: e.target.checked })} />
                </label>

                <div className="folder-map">
                  <h4>文件夹映射</h4>
                  <p className="hint">把浏览器文件夹绑定到指定分组，增量同步时书签会进入对应分组。全量导入优先沿用已有映射，未映射的文件夹按层级匹配或新建分组。</p>
                  {folderLoadError && <p className="hint hint--error">{folderLoadError}</p>}
                  {groups.length === 0 && <p className="hint">还没有分组，请先到主界面新建一个分组。</p>}
                  {Object.entries(settings.browserSync.folderMap).map(([browserId, groupId]) => (
                    <div className="folder-map__row" key={browserId}>
                      <span className="folder-map__name" title={browserId}>
                        {browserFolders.find((f) => f.id === browserId)?.title || `文件夹 ${browserId}`}
                      </span>
                      <span className="folder-map__arrow">→</span>
                      <select
                        value={groupId}
                        onChange={(e) => {
                          const next = { ...settings.browserSync.folderMap };
                          if (e.target.value) next[browserId] = e.target.value;
                          else delete next[browserId];
                          patchBrowserSync({ folderMap: next });
                        }}
                      >
                        <option value="">不映射</option>
                        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                    </div>
                  ))}
                  {browserFolders
                    .filter((f) => !settings.browserSync.folderMap[f.id])
                    .map((f) => (
                      <div className="folder-map__row" key={f.id}>
                        <span className="folder-map__name" title={f.id}>{f.title}</span>
                        <span className="folder-map__arrow">→</span>
                        <select
                          value=""
                          disabled={groups.length === 0}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            patchBrowserSync({ folderMap: { ...settings.browserSync.folderMap, [f.id]: e.target.value } });
                          }}
                        >
                          <option value="">新增映射…</option>
                          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                      </div>
                    ))}
                </div>
                <p className="hint hint--foot">
                  {settings.browserSync.lastSyncedAt
                    ? `上次合并：${new Date(settings.browserSync.lastSyncedAt).toLocaleString('zh-CN')}`
                    : '尚未同步。开启后，浏览器书签的改动会在扩展打开时自动合并。'}
                </p>
              </>
            )}

            {tab === 'health' && (
              <>
                <h3>死链巡检</h3>
                <label className="toggle-row">
                  <span><strong>开启定期巡检</strong><small>后台定时提示检测死链，打开扩展时可执行检测并在数据面板查看结果</small></span>
                  <input type="checkbox" checked={settings.healthMonitor.enabled} onChange={(e) => patchHealth({ enabled: e.target.checked })} />
                </label>
                <label className="field">
                  <span>检测间隔（小时）</span>
                  <input type="number" min={1} max={720} value={settings.healthMonitor.intervalHours} onChange={(e) => patchHealth({ intervalHours: Math.max(1, Number(e.target.value) || 1) })} />
                </label>
                <button className="btn btn--ghost btn--sm" onClick={onRunHealthCheck}><IconRefresh size={13} /> 立即检测并查看结果</button>
                {settings.healthMonitor.lastRunAt > 0 && (
                  <p className="hint">上次检测：{new Date(settings.healthMonitor.lastRunAt).toLocaleString('zh-CN')}，{failureCount} 个可见链接待复查</p>
                )}
              </>
            )}

            {tab === 'archive' && (
              <>
                <h3>闲置归档</h3>
                <p className="hint">按收藏、编辑和在 Marknest 内访问的最近日期筛选。置顶和稍后阅读不参与归档。归档只添加标记，仍可浏览、同步和取回，不释放同步空间。</p>
                <label className="field">
                  <span>未活动天数（0 表示关闭归档）</span>
                  <input type="number" min={0} value={settings.archive.idleDays} onChange={(e) => patchArchive({ idleDays: Math.max(0, Number(e.target.value) || 0) })} />
                </label>
                <ArchiveReview bookmarks={bookmarks} days={settings.archive.idleDays} onArchive={onArchive} />
                {settings.archive.lastRunAt > 0 && <p className="hint">上次归档：{new Date(settings.archive.lastRunAt).toLocaleString('zh-CN')}</p>}
              </>
            )}

            {tab === 'shortcuts' && (
              <>
                <h3>快捷键自定义</h3>
                <p className="hint">点击右侧按键后直接按下新组合键（支持 Mod/Alt/Shift）。Mod = ⌘（Mac）或 Ctrl（Win）。</p>
                <div className="shortcut-editor">
                  {SHORTCUT_ACTIONS.map((a) => {
                    const combo = settings.shortcuts[a.id] ?? a.default;
                    return (
                      <div key={a.id} className="shortcut-edit-row">
                        <span>{a.label}</span>
                        <button
                          className={`keycap ${recording === a.id ? 'is-recording' : ''}`}
                          onKeyDown={(e) => {
                            e.preventDefault();
                            // 阻断冒泡：否则录制 Mod+K 等组合键时，App 的全局 window keydown
                            // 会同时执行对应动作（打开快速切换面板/搜索等）。
                            e.stopPropagation();
                            // Escape 取消录制，不写入绑定
                            if (e.key === 'Escape') { setRecording(null); return; }
                            const combo2 = keyComboFromEvent(e);
                            if (!combo2) return;
                            onPatch({ shortcuts: { ...settings.shortcuts, [a.id]: combo2 } });
                            setRecording(null);
                          }}
                          onClick={() => setRecording(recording === a.id ? null : a.id)}
                          tabIndex={recording === a.id ? 0 : -1}
                          autoFocus={recording === a.id}
                        >
                          {recording === a.id ? '按下组合键…' : combo}
                        </button>
                      </div>
                    );
                  })}
                  <button className="btn btn--ghost btn--sm" onClick={() => onPatch({ shortcuts: {} })}>恢复默认</button>
                </div>
              </>
            )}

            {tab === 'privacy' && (
              <>
                <h3>私密分组</h3>
                <p className="hint">把分组标记为私密后，需要输入 PIN 才能查看其中的书签。PIN 仅做轻量哈希，用于防止他人误看，不是安全级加密。</p>
                <label className="field">
                  <span>{settings.pinHash ? '修改 PIN' : '设置 PIN'}</span>
                  <input type="password" value={pinInput} onChange={(e) => setPinInput(e.target.value)} placeholder="输入 4-12 位 PIN" />
                </label>
                <div className="archive-actions">
                  <button className="btn btn--primary btn--sm" disabled={pinInput.length < 4} onClick={() => { onSetPin(hashPin(pinInput)); setPinInput(''); }}>
                    {settings.pinHash ? '更新 PIN' : '设置 PIN'}
                  </button>
                  {settings.pinHash && <button className="btn btn--ghost btn--sm" onClick={() => { onSetPin(undefined); setPinInput(''); }}>取消 PIN</button>}
                </div>
                <p className="hint hint--foot">设置 PIN 后，在分组设置里可把单个分组标记为私密。</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
