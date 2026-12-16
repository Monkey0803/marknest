import { useMemo, useState } from 'react';
import type { AppState, Bookmark, Group } from '../types';
import { canArchive } from '../lib/health';
import { stripTrackingParams } from '../lib/features';
import { findDuplicateTags, getHost, groupPath } from '../lib/utils';
import { groupCleanup, suggestGroups, suggestTags } from '../lib/suggestions';
import BookmarkReview from './BookmarkReview';

export interface OrganizeProps {
  state: AppState;
  visibleBookmarks: Bookmark[];
  visibleGroups: Group[];
  onArchive: (ids: string[]) => void;
  onApply: (base: AppState, next: AppState, label: string, organize?: boolean) => boolean;
}

async function pageTitle(address: string) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || !await chrome.permissions.request({ origins: ['https://' + url.hostname + '/*'] })) {
    throw new Error('需要 HTTPS 站点权限');
  }
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) throw new Error('网页无法访问');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '';
  try {
    while (html.length < 131072) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      const title = html.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1].trim();
      if (title) return new DOMParser().parseFromString('<title>' + title + '</title>', 'text/html').title.slice(0, 512);
    }
  } finally { await reader.cancel(); }
  throw new Error('未找到网页标题');
}

export default function Organize({ state, visibleBookmarks, visibleGroups, onApply, onArchive }: OrganizeProps) {
  const [picked, setPicked] = useState(new Map<string, Group | null>());
  const [ignored, setIgnored] = useState(new Set<string>());
  const [titles, setTitles] = useState(new Map<string, string>());
  const [limit, setLimit] = useState(30);
  const [message, setMessage] = useState('');
  const days = state.settings.archive.idleDays || 90;
  const { groups, tags, idle, cleaned, renamed, unusual, cleanup } = useMemo(() => {
    const groups = suggestGroups(visibleBookmarks, visibleGroups);
    const tags = suggestTags(visibleBookmarks, state.settings.autoTagRules);
    const cleanup = groupCleanup(state, visibleGroups);
    const canonical = new Map(findDuplicateTags(visibleBookmarks).flatMap(g =>
      g.members.slice(1).map(m => [m.tag, g.canonical] as const)));
    const renamed = new Map<string, string[]>(), cleaned = new Map<string, string>();
    const unusual: Bookmark[] = [], idle: Bookmark[] = [];
    const now = Date.now();
    for (const b of visibleBookmarks) {
      if (canArchive(b, days, now)) idle.push(b);
      if (b.tags.some(t => canonical.has(t))) renamed.set(b.id, [...new Set(b.tags.map(t => canonical.get(t) ?? t))]);
      if (/^https?:\/\//i.test(b.url) && b.url.includes('?')) {
        const url = stripTrackingParams(b.url);
        if (url !== b.url) cleaned.set(b.id, url);
      }
      if (!b.title.trim() || b.title === b.url || /^(untitled|新标签页|无标题|new tab)$/i.test(b.title.trim())) unusual.push(b);
    }
    return { groups, tags, idle, cleaned, renamed, unusual, cleanup };
  }, [state, visibleBookmarks, visibleGroups, days]);

  const update = (ids: string[], patch: (b: Bookmark) => Partial<Bookmark>, label: string) => {
    const chosen = new Set(ids);
    const bookmarks = state.bookmarks.map(b => chosen.has(b.id) ? { ...b, ...patch(b), updatedAt: Date.now() } : b);
    onApply(state, { ...state, bookmarks }, label + ' · ' + ids.length + ' 条', true);
  };
  const changes = visibleGroups.filter(g => cleanup.has(g.id) && !ignored.has(g.id));
  const selected = changes.filter(g => picked.get(g.id) === cleanup.get(g.id));
  const applyGroups = () => {
    const ids = new Set(selected.map(g => g.id));
    const groups = state.groups.filter(g => !ids.has(g.id));
    const bookmarks = state.bookmarks.map(b => b.groupId && ids.has(b.groupId)
      ? { ...b, groupId: cleanup.get(b.groupId)!.id, updatedAt: Date.now() } : b);
    onApply(state, { ...state, groups, bookmarks }, '已整理分组 ' + ids.size + ' 个', true);
  };
  return <section className="data-section">
    <h3 className="data-section__title">整理建议</h3>
    <p className="hint">根据同站书签、标签与标题推荐分组，按自动标签规则和同站使用频率推荐标签。勾选后才会修改，可撤销。</p>
    <BookmarkReview allowIgnore items={visibleBookmarks.filter(b => groups.has(b.id))}
      detail={b => '→ ' + groups.get(b.id)!.name} action="应用分组"
      onApply={ids => update(ids, b => ({ groupId: groups.get(b.id)!.id }), '已整理分组')} />
    <BookmarkReview allowIgnore items={visibleBookmarks.filter(b => tags.has(b.id))}
      detail={b => '+ ' + tags.get(b.id)!.join('、')} action="添加标签"
      onApply={ids => update(ids, b => ({ tags: tags.get(b.id)! }), '已添加标签')} />
    <BookmarkReview allowIgnore items={visibleBookmarks.filter(b => renamed.has(b.id))}
      detail={b => b.tags.join('、') + ' → ' + renamed.get(b.id)!.join('、')} action="合并标签"
      onApply={ids => update(ids, b => ({ tags: renamed.get(b.id)! }), '已合并标签')} />
    <BookmarkReview allowIgnore items={visibleBookmarks.filter(b => cleaned.has(b.id))}
      detail={b => '→ ' + cleaned.get(b.id)} action="清理追踪参数"
      onApply={ids => update(ids, b => ({ url: cleaned.get(b.id)!, favicon: '' }), '已清理网址')} />
    {unusual.length > 0 && <details>
      <summary>异常标题 · {unusual.length} 条</summary>
      <p className="hint">默认建议使用域名。重新获取会访问对应 HTTPS 网页，结果确认后才写入。</p>
      {unusual.filter(b => b.url.startsWith('https:')).slice(0, limit).map(b =>
        <button key={b.id} title={b.url} className="btn btn--ghost btn--sm" onClick={async () => {
          setMessage('读取中…');
          try {
            const title = await pageTitle(b.url);
            setTitles(old => new Map(old).set(b.url, title));
            setMessage('已更新预览');
          } catch { setMessage('未能获取标题，请检查站点权限或手动编辑'); }
        }}>重新获取 · {b.url.slice(8, 36)}</button>)}
      {unusual.filter(b => b.url.startsWith('https:')).length > limit &&
        <button className="btn btn--ghost btn--sm" onClick={() => setLimit(limit + 30)}>显示更多网址</button>}
      <p role="status">{message}</p>
      <BookmarkReview allowIgnore items={unusual} detail={b => '→ ' + (titles.get(b.url) || getHost(b.url))}
        action="更新标题" onApply={ids => update(ids, b => ({ title: titles.get(b.url) || getHost(b.url) }), '已更新标题')} />
    </details>}
    {changes.length > 0 && <details>
      <summary>空分组与相似分组 · {changes.length} 个</summary>
      {changes.map(g => <label key={g.id} className="health-list__row">
        <input type="checkbox" checked={picked.get(g.id) === cleanup.get(g.id)} onChange={e => {
          const next = new Map(picked);
          if (e.target.checked) next.set(g.id, cleanup.get(g.id) ?? null); else next.delete(g.id);
          setPicked(next);
        }} />
        {groupPath(visibleGroups, g.id).map(x => x.name).join(' / ')} → {cleanup.get(g.id)?.name ?? '删除空分组'}
      </label>)}
      <button className="btn btn--primary btn--sm" disabled={!selected.length} onClick={applyGroups}>应用分组清理</button>
      <button className="btn btn--ghost btn--sm" disabled={!selected.length} onClick={() => {
        setIgnored(new Set([...ignored, ...selected.map(g => g.id)])); setPicked(new Map());
      }}>本次忽略</button>
    </details>}
    <p className="hint">{days} 天未使用 {idle.length} 条 · 已排除置顶和稍后阅读。</p>
    <BookmarkReview allowIgnore items={idle} detail={() => '可归档'} action="归档" onApply={onArchive} />
  </section>;
}
