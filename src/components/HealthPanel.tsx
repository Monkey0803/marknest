import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bookmark } from '../types';
import { checkLinks, currentResults, healthStats, type LinkCheckResult } from '../lib/health';
import BookmarkReview from './BookmarkReview';

interface Props {
  bookmarks: Bookmark[];
  focus: boolean;
  onResult: (results: LinkCheckResult[]) => void;
  onRemove: (ids: string[]) => void;
}

export default function HealthPanel({ bookmarks, focus, onResult, onRemove }: Props) {
  const section = useRef<HTMLElement>(null);
  const job = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState('');
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState<LinkCheckResult[]>([]);
  const latest = useRef({ bookmarks, onResult });
  latest.current = { bookmarks, onResult };
  const stats = useMemo(() => healthStats(bookmarks), [bookmarks]);
  const errors = useMemo(() => new Map(currentResults(failed, bookmarks).map(r => [r.id, r.error])), [failed, bookmarks]);
  const retry = useMemo(() => bookmarks.filter(b => errors.has(b.id)), [bookmarks, errors]);

  const run = async (targets: Bookmark[]) => {
    if (job.current) return;
    if (!navigator.onLine) {
      setNote('当前离线，请联网后重试。已保留上次结果。');
      return;
    }
    const ctrl = new AbortController();
    job.current = ctrl;
    setNote('');
    try {
      const results = await checkLinks(targets, (done, total) => setProgress(`${done}/${total}`), ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!navigator.onLine) {
        setNote('网络已断开，未覆盖上次结果。');
        return;
      }
      const valid = currentResults(results, latest.current.bookmarks);
      const failures = valid.filter(r => !r.ok);
      setFailed(failures);
      if (valid.length) latest.current.onResult(valid);
      setNote(`已检测 ${valid.length} 条，${failures.length} 条待复查`);
    } catch {
      if (job.current === ctrl) setNote(ctrl.signal.aborted ? '已取消，保留上次结果。' : '检测中断，请稍后重试。');
    } finally {
      if (job.current === ctrl) {
        job.current = null;
        setProgress('');
      }
    }
  };

  useEffect(() => {
    const frame = focus ? requestAnimationFrame(() => {
      section.current?.scrollIntoView({ block: 'start' });
      void run(latest.current.bookmarks);
    }) : 0;
    return () => {
      cancelAnimationFrame(frame);
      job.current?.abort();
      job.current = null;
    };
  }, [focus]);

  return (
    <section className="data-section" ref={section}>
      <h3 className="data-section__title">书签健康</h3>
      <div className="health-stats">
        <span className="health-chip">共 {stats.total} 条</span>
        <span className="health-chip">无标签 {stats.noTags} 条</span>
        <span className="health-chip">无备注 {stats.noDesc} 条</span>
      </div>
      <p className="hint">只检测可见网页的连通性。跨域响应可能无法区分 404 和 200，超时或连接失败也可能是临时网络问题。</p>
      <div className="review-actions">
        {progress ? (
          <button className="btn btn--ghost btn--sm" onClick={() => job.current?.abort()}>取消检测（{progress}）</button>
        ) : (
          <>
            <button className="btn btn--ghost btn--sm" disabled={!bookmarks.length} onClick={() => void run(bookmarks)}>检测死链</button>
            {retry.length > 0 && <button className="btn btn--ghost btn--sm" onClick={() => void run(retry)}>仅重试待复查项</button>}
          </>
        )}
      </div>
      {note && <p className="hint" role="status">{note}</p>}
      {!progress && retry.length > 0 && (
        <BookmarkReview allowIgnore items={retry} detail={b => errors.get(b.id) || '待复查'} action="移入回收站" danger
          onApply={ids => {
            onRemove(ids);
            setNote('');
          }} />
      )}
    </section>
  );
}
