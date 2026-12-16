import { useState } from 'react';
import type { Review } from '../lib/dav';
import type { Choices, Difference } from '../lib/davMerge';

const labels: Record<string, string> = {
  title: '标题', description: '备注', tags: '标签', url: '网址', groupId: '所属分组', parentId: '父分组',
  pinned: '置顶', order: '顺序', readLater: '稍后阅读', name: '分组名', color: '颜色',
  visitedAt: '访问时间', visits: '访问次数', deletedAt: '删除时间', updatedAt: '修改时间', createdAt: '创建时间',
  private: '私密', archived: '归档', favicon: '图标',
};
function describe(row: Difference['local'], fields: string[]) {
  if (!row) return '无此记录';
  if (fields.includes('记录')) return 'url' in row
    ? [row.url, row.description, row.tags.join('、'), row.deletedAt ? '回收站' : ''].filter(Boolean).join(' · ')
    : row.name + (row.private ? '（私密）' : '');
  return fields.map(k => {
    const value = Reflect.get(row, k);
    if (k === 'favicon') return value ? '自定义图标' : '默认图标';
    return (labels[k] ?? k) + '：' + (k.endsWith('At') && value ? new Date(value).toLocaleString() : JSON.stringify(value) ?? '无');
  }).join(' · ');
}

export default function DavReview({ review, disabled, submit, cancel }: {
  review: Review; disabled: boolean; submit: (choices: Choices, auto: boolean) => void; cancel: () => void;
}) {
  const [choices, setChoices] = useState<Choices>(new Map());
  const [auto, setAuto] = useState(false);
  const [limit, setLimit] = useState(30);
  const { differences, unresolved } = review.plan;
  const rows = [...unresolved, ...differences.filter(d => !d.conflicts.length)];
  return <section className="dav-review" aria-label="同步预览">
    <strong>{review.file.state ? '双向合并' : '新建加密副本'} · {differences.length} 项差异 · {unresolved.length} 项冲突</strong>
    <small>本机 {review.local.bookmarks.length} 条，远端 {review.remote.bookmarks.length} 条。同步书签、回收站和分组，保留各端设置。首次比较取两端并集，后续同步包含删除。</small>
    {rows.slice(0, limit).map(d => {
      const row = d.local ?? d.remote!;
      return <div key={d.key}>
        <strong>{'title' in row ? row.title || row.url : row.name}</strong>
        <small> · {d.conflicts.length ? '冲突' : d.direction === 'local' ? '本机 → 远端' : d.direction === 'remote' ? '远端 → 本机' : '自动合并'}</small>
        <p>本机 · {describe(d.local, d.fields)}</p>
        <p>远端 · {describe(d.remote, d.fields)}</p>
        {d.conflicts.length > 0 && <select aria-label="冲突处理" value={choices.get(d.key) ?? ''}
          onChange={e => setChoices(new Map(choices).set(d.key, e.target.value as 'local' | 'remote'))}>
          <option disabled value="">选择冲突项的来源</option>
          <option value="local">{d.local ? '保留本机' : '按本机删除'}</option>
          <option value="remote">{d.remote ? '采用远端' : '按远端删除'}</option>
        </select>}
      </div>;
    })}
    {rows.length > limit && <button className="btn btn--ghost" onClick={() => setLimit(limit + 50)}>显示更多差异</button>}
    {disabled && <p role="alert">本机数据已变化，请重新比较</p>}
    <label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />本页开启自动同步</label>
    <small>保存后及每 {review.account.minutes} 分钟同步。凭据仅留在本页内存，关闭或刷新页面后停止。遇到冲突暂停。</small>
    <button className="btn btn--primary" disabled={disabled || unresolved.some(d => !choices.has(d.key))}
      onClick={() => submit(choices, auto)}>确认同步</button>
    <button className="btn btn--ghost" onClick={cancel}>取消比较</button>
  </section>;
}
