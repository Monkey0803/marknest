import { mergeBrowserTree, readBrowserBookmarks } from '../lib/browserImport';
import { capacity, parseHtml, previewImport, type ImportPreview } from '../lib/imports';
import StorageTools, { type StorageProps } from './StorageTools';
import Organize, { type OrganizeProps } from './Organize';
import { useEffect, useRef, useState } from 'react';
import type { AppState } from '../types';
import { exportToHtml, relativeTime } from '../lib/utils';
import { downloadFile } from '../lib/utils';
import BackupPanel, { exportBackup, type Recovery } from './BackupPanel';
import { usePinGate } from './PinDialog';
import { validateState, getDiagnostic, type SyncDiagnostic } from '../lib/storage';
import { useModalFocus } from '../lib/useModalFocus';
import HealthPanel from './HealthPanel';
import type { LinkCheckResult } from '../lib/health';
import { IconClose, IconDownload, IconUpload, IconSparkle, IconCloudCheck, IconFolderPlus, IconMerge } from './Icons';

/** 预设分组模板：一键套用常用分组结构（已存在的同名分组会跳过） */
const TEMPLATES: { id: string; name: string; groups: string[] }[] = [
  { id: 'content', name: '内容创作', groups: ['灵感收集', '写作素材', '工具与平台', '发布渠道'] },
  { id: 'learn', name: '学习计划', groups: ['待学清单', '学习中', '参考资料', '笔记与总结'] },
  { id: 'work', name: '项目工作', groups: ['需求文档', '设计资源', '开发工具', '会议与协作'] },
  { id: 'life', name: '日常生活', groups: ['购物清单', '旅行计划', '美食收藏', '健康运动'] },
];

/** 上次导出备份的时间（localStorage，本地记录不参与同步） */
const LAST_EXPORT_KEY = 'mn:lastExportAt';
function readLastExportAt(): number {
  return Number(localStorage.getItem(LAST_EXPORT_KEY)) || 0;
}

interface Props extends StorageProps, OrganizeProps {
  center: boolean;
  onCenter: () => void;
  recovery: Recovery;
  startImport: boolean;
  /** 重复书签的冗余条数 */
  duplicateCount: number;
  /** 重复组数 */
  duplicateGroupCount: number;
  onClose: () => void;
  /** 打开逐组审阅式智能去重对话框 */
  onOpenDedupe: () => void;
  onTrash: () => void;
  /** 健康检查里按 id 删除书签（由调用方带撤销提示） */
  onDeleteBookmarks: (ids: string[]) => void;
  /** 套用分组模板：新建缺失的分组，由调用方返回实际创建数 */
  onApplyTemplate: (names: string[]) => number;
  /** 打开后自动滚动到「书签健康」区并触发一次检测（死链角标/巡检提醒入口） */
  focusHealth?: boolean;
  /** 检测结果回写全局 deadIds，供顶栏角标统一消费 */
  onHealthResult: (results: LinkCheckResult[]) => void;
}

export default function DataDialog({
  dav, center, onCenter, recovery, startImport, state, visibleBookmarks, visibleGroups, duplicateCount, duplicateGroupCount, onClose, device, onSwitch, onApply, onArchive,
  onOpenDedupe, onTrash, onDeleteBookmarks, onApplyTemplate,
  focusHealth, onHealthResult,
}: Props) {
  const { authorize, dialog } = usePinGate();
  const [message, setMessage] = useState('');
  const [permIssue, setPermIssue] = useState<'permission' | 'unknown' | null>(null);
  const [diag, setDiag] = useState<SyncDiagnostic | null>(null);
  const files = useRef<HTMLElement>(null);
  const title = center ? '整理中心' : '数据与整理';
  const jump = (target: HTMLElement | null) => {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  };
  const jsonRef = useRef<HTMLInputElement>(null);
  const htmlRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, modalRef, onClose);

  useEffect(() => {
    if (device) return;
    let alive = true;
    getDiagnostic()
      .then((d) => { if (alive) setDiag(d); })
      .catch(() => { if (alive) setDiag(null); });
    return () => { alive = false; };
  }, [device]);

  const requestId = useRef(0);
  const [plan, setPlan] = useState<ImportPreview>();
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof capacity>>>();
  useEffect(() => {
    let active = true;
    capacity(state, device).then(c => { if (active) setUsage(c); }).catch(() => setUsage(undefined));
    return () => { active = false; };
  }, [state, device]);
  useEffect(() => {
    if (plan || message) modalRef.current?.querySelector('.modal__body')?.scrollTo(0, 0);
  }, [plan, message]);
  useEffect(() => {
    if (startImport) void doImportBrowser();
  }, [startImport]);
  const preview = async (next: AppState, source: string, skipped = 0, unsupported = 0) => {
    const id = ++requestId.current;
    const candidate = await previewImport(state, next, source, device, skipped, unsupported);
    if (id !== requestId.current) return;
    setPlan(candidate);
    setMessage('');
  };

  const handleJson = async (file: File | undefined) => {
    if (!file) return;
    setPlan(undefined);
    try {
      const data = JSON.parse(await file.text()) as AppState;
      const checked = validateState(data);
      await preview(checked, 'JSON');
    } catch {
      setMessage('导入失败：JSON 文件格式不正确');
    }
  };

  const handleHtml = async (file: File | undefined) => {
    if (!file) return;
    setPlan(undefined);
    try {
      const { items, groups, unsupported } = parseHtml(await file.text(), { ...state, groups: visibleGroups });
      await preview({ ...state, groups: [...state.groups, ...groups], bookmarks: [...state.bookmarks, ...items] }, 'HTML', 0, unsupported);
    } catch {
      setMessage('导入失败：HTML 文件格式不正确');
    }
  };

  const doExportJson = () => {
    exportBackup(state);
    markExported();
    setMessage('已导出 JSON 备份');
  };

  const doExportHtml = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(exportToHtml(visibleBookmarks, visibleGroups), `marknest-${stamp}.html`, 'text/html');
    setMessage('已导出 HTML 书签文件');
  };

  const doImportBrowser = async () => {
    setPlan(undefined);
    setMessage('正在读取浏览器书签…');
    setPermIssue(null);
    try {
      const result = mergeBrowserTree(state, await readBrowserBookmarks());
      await preview(result.state, 'Chrome', result.summary.skipped, result.summary.unsupported);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const noPermission = /MISSING_BOOKMARKS_PERMISSION|permission|权限|undefined|getTree/i.test(detail);
      setPermIssue(noPermission ? 'permission' : 'unknown');
      setMessage(
        noPermission
          ? '读取浏览器书签失败：扩展还没有「书签」权限'
          : `读取浏览器书签失败：${detail || '未知错误'}`,
      );
    }
  };

  const copyId = async () => {
    if (!diag) return;
    try {
      await navigator.clipboard.writeText(diag.extensionId);
      setMessage('扩展 ID 已复制，可粘贴到另一台设备对比');
    } catch {
      setMessage(`扩展 ID：${diag.extensionId}`);
    }
  };

  /* 备份提醒：从未导出或超过 30 天未导出时提示 */
  const lastExportAt = readLastExportAt();
  const exportDays = lastExportAt ? Math.floor((Date.now() - lastExportAt) / 86400000) : -1;
  const backupDue = exportDays === -1 || exportDays >= 30;

  const markExported = () => localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()));

  const applyTemplate = (t: typeof TEMPLATES[number]) => {
    const created = onApplyTemplate(t.groups);
    setMessage(created > 0 ? `已按「${t.name}」模板创建 ${created} 个分组` : `「${t.name}」模板的分组已全部存在`);
  };

  return (
    <>
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        className={center ? 'modal modal--wide modal--organize' : 'modal modal--wide'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <h2 className="modal__title">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal__body data-body">
          {!center && <>
          {message && <div className="notice" role="status">{message}</div>}
          {plan && <section className="data-section import-preview" role="region" aria-label="导入预览">
            <h3 className="data-section__title">{plan.source} 导入预览</h3>
            <p>新增 {plan.added} 条 · 重复 {plan.skipped} 条（{plan.replace ? '保留' : '跳过'}） · 忽略非网页 {plan.unsupported} 条</p>
            <p>新增分组 {plan.newGroups} 个 · 移除 {plan.removed} 个 · 预计 {(plan.bytes / 1024).toFixed(1)} KB</p>
            {plan.replace && <p className="quota__tip">将覆盖全部数据和设置，原有 {state.bookmarks.length} 条将替换为 {plan.next.bookmarks.length} 条。请先备份。</p>}
            {plan.error && <p role="alert">{plan.error}</p>}
            {plan.base !== state && <p role="alert">书签库已变化，请重新预览。</p>}
            <button className="btn btn--primary" disabled={!!plan.error || plan.base !== state}
              onClick={() => authorize([state.settings.pinHash, plan.next.settings.pinHash], () => {
                if (onApply(plan.base, plan.next, '已导入 ' + plan.source)) setPlan(undefined);
                else setMessage('数据已变化，请重新预览');
              })}>确认导入</button>
            <button className="btn btn--ghost" onClick={() => setPlan(undefined)}>取消导入</button>
          </section>}
          <div className="data-quick">
            <button className="btn btn--primary" onClick={doImportBrowser}><IconDownload size={16} />导入 Chrome 现有书签</button>
            <button className="btn btn--ghost" onClick={() => jump(files.current)}><IconUpload size={14} />文件导入导出</button>
            <button className="btn btn--ghost" onClick={onCenter}><IconSparkle size={14} />整理与巡检</button>
          </div>
          <p className="hint">导入前可以预览分组、重复网址和预计占用。</p>
          {usage && <section className="data-section">
            <h3 className="data-section__title">容量估算</h3>
            <p className="hint">书签库 {(usage.bytes / 1024).toFixed(1)} KB · 其中设置与映射 {(usage.settings / 1024).toFixed(1)} KB</p>
            {usage.error && <p className="quota__tip">{usage.error}</p>}
            <button className="btn btn--ghost btn--sm" onClick={onTrash}>检查回收站</button>
            {duplicateCount > 0 && <button className="btn btn--ghost btn--sm" onClick={onOpenDedupe}>审阅 {duplicateCount} 条重复书签</button>}
          </section>}
          <StorageTools {...{ state, device, onSwitch, preview, dav }} saved={recovery.sync.phase === 'synced'} onExport={markExported} />
          <BackupPanel recovery={recovery} />

          {!device && <section className="data-section">
            <h3 className="data-section__title">同步诊断</h3>
            {diag ? (
              <div className="diag-box">
                <div className="diag-row">
                  <span className="diag-row__k">扩展 ID</span>
                  <button className="diag-id" onClick={() => void copyId()} title="点击复制">
                    {diag.extensionId}
                  </button>
                </div>
                <div className="diag-row">
                  <span className="diag-row__k">云端书签</span>
                  <span className="diag-row__v">{visibleBookmarks.length} 条可见书签 · {diag.bmChunks} 组 · {diag.format >= 3 ? '分组压缩 + 增量' : diag.format === 2 ? 'gzip 压缩' : 'v1 明文'}</span>
                </div>
                <div className="diag-row">
                  <span className="diag-row__k">云端分组</span>
                  <span className="diag-row__v">{state.groups.length} 个 · {diag.grChunks} 个分片</span>
                </div>
                <div className="diag-row">
                  <span className="diag-row__k">存储占用</span>
                  <span className="diag-row__v">{(diag.bytes / 1024).toFixed(1)} KB / 100 KB</span>
                </div>
                <div className="diag-row">
                  <span className="diag-row__k">最后写入</span>
                  <span className="diag-row__v">{diag.updatedAt ? relativeTime(diag.updatedAt) : '—'}</span>
                </div>
                {(() => {
                  const pct = Math.min(100, Math.round((diag.bytes / diag.quota) * 100));
                  const warn = pct >= 80;
                  return (
                    <div className="quota">
                      <div className="quota__head">
                        <span>同步容量</span>
                        <span className={warn ? 'quota__pct is-warn' : 'quota__pct'}>{pct}%</span>
                      </div>
                      <div className="quota__track">
                        <div
                          className={`quota__fill ${warn ? 'is-warn' : ''}`}
                          style={{ width: `${Math.max(2, pct)}%` }}
                        />
                      </div>
                      {warn && (
                        <p className="quota__tip">
                          已用超过 80%，接近 Chrome 同步上限（100 KB）。建议导出 JSON 备份，或清理重复/无用的书签。
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <p className="hint">正在读取同步诊断信息…</p>
            )}
            <div className="diag-tip">
              <IconCloudCheck size={15} />
              <p>
                <strong>跨设备同步的三个前提：</strong>
                ① 两台设备的扩展 ID 必须<strong>完全相同</strong>（用上方 ID 对比）；
                ② Chrome 已登录<strong>同一个 Google 账户</strong>并开启同步；
                ③ 等待 1–2 分钟让 Google 服务器下发变更。ID 不同是最常见的不同步原因。
              </p>
            </div>
          </section>}

          <section ref={files} tabIndex={-1} className="data-section">
            <h3 className="data-section__title">备份与迁移</h3>
            <div className="data-grid">
              <button className="data-action" onClick={() => authorize([state.settings.pinHash], doExportJson)}>
                <IconDownload size={18} />
                <span>导出 JSON 备份</span>
                <small>完整数据，可再次导入</small>
              </button>
              <button className="data-action" onClick={() => jsonRef.current?.click()}>
                <IconUpload size={18} />
                <span>导入 JSON</span>
                <small>覆盖当前全部数据</small>
              </button>
              <button className="data-action" onClick={() => { markExported(); doExportHtml(); }}>
                <IconDownload size={18} />
                <span>导出 HTML</span>
                <small>通用书签格式</small>
              </button>
              <button className="data-action" onClick={() => htmlRef.current?.click()}>
                <IconUpload size={18} />
                <span>导入 HTML</span>
                <small>从其他浏览器迁移</small>
              </button>
            </div>
            {backupDue && (
              <div className="notice notice--warn" role="status">
                <strong>该备份了。</strong>
                <span>
                  {exportDays === -1
                    ? '还没有导出过备份。'
                    : `距离上次备份已 ${exportDays} 天。`}
                  建议导出一份 JSON 存到本地或网盘，万一同步数据被覆盖也能找回。
                </span>
              </div>
            )}
            <input
              ref={jsonRef} type="file" accept="application/json,.json" hidden
              onChange={(e) => { void handleJson(e.target.files?.[0]); e.target.value = ''; }}
            />
            <input
              ref={htmlRef} type="file" accept="text/html,.html" hidden
              onChange={(e) => { void handleHtml(e.target.files?.[0]); e.target.value = ''; }}
            />
          </section>

          <div>
            {permIssue === 'permission' && (
              <div className="notice notice--warn" role="alert">
                <strong>扩展缺少「书签」权限。</strong>
                <span>
                  打开 <code>chrome://extensions</code> → 找到 Marknest → 点「重新加载」；
                  若是从商店/CRX 安装，需先确认新版权限。重载后再点上面的按钮即可。
                </span>
              </div>
            )}
            {permIssue === 'unknown' && (
              <div className="notice notice--warn" role="alert">
                读取失败。可先在 Chrome 的「书签管理器」里导出 HTML，再用上面的「导入 HTML」迁移。
              </div>
            )}
          </div>

          <section className="data-section">
            <h3 className="data-section__title">分组模板</h3>
            <div className="template-grid">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  className="data-action data-action--row"
                  onClick={() => applyTemplate(t)}
                  title={`创建：${t.groups.join('、')}`}
                >
                  <IconFolderPlus size={16} />
                  <span>{t.name}</span>
                  <small>{t.groups.join(' · ')}</small>
                </button>
              ))}
            </div>
            <p className="hint">已存在的同名分组会自动跳过，不会重复创建。</p>
          </section>

          </>}
          {center && <div className="organize-center">
            <div className="health-stats">
              <span className="health-chip">可见书签 <b>{visibleBookmarks.length}</b></span>
              <span className="health-chip">重复 <b>{duplicateCount}</b></span>
              <span className="health-chip">未分类 <b>{visibleBookmarks.filter(b => !b.groupId).length}</b></span>
              <span className="health-chip">无标签 <b>{visibleBookmarks.filter(b => !b.tags.length).length}</b></span>
            </div>
            <Organize {...{ state, visibleBookmarks, visibleGroups, onArchive, onApply }} />
            <HealthPanel bookmarks={visibleBookmarks} focus={!!focusHealth}
              onResult={onHealthResult} onRemove={onDeleteBookmarks} />

            <section className="data-section">
              <h3 className="data-section__title">智能去重</h3>
              {duplicateCount === 0 ? (
                <p className="hint"><IconSparkle size={13} /> 没有发现重复书签，很整洁。</p>
              ) : (
                <div className="dup-box">
                  <p>发现 {duplicateGroupCount} 组重复，共 {duplicateCount} 条冗余。可按网址指纹识别追踪参数、协议与尾斜杠差异，逐组选择保留项并合并标签与备注。</p>
                  <button className="btn btn--primary btn--sm" onClick={onOpenDedupe}>
                    <IconMerge size={14} /> 打开智能去重
                  </button>
                </div>
              )}
            </section>
          </div>}
        </div>
      </div>
    </div>
    {dialog}
    </>
  );
}
