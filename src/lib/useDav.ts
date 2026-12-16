import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookmarkStore } from '../store/useBookmarkStore';
import { applyDav, reviewDav, type Account, type Review } from './dav';
import type { Choices } from './davMerge';

export type DavController = ReturnType<typeof useDav>;

export function useDav(store: BookmarkStore) {
  const [account, setAccount] = useState<Account>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const { current, verifyDav, applyDav: commit, device, state, sync } = store;
  const active = useRef<Account>();
  const running = useRef(false);
  const stop = useCallback(() => {
    active.current = undefined;
    setAccount(undefined);
    setStatus('自动同步已停止');
  }, []);
  useEffect(() => {
    if (!device) stop();
    return () => { active.current = undefined; };
  }, [device, stop]);

  const run = useCallback(async (target: Account, manual?: { review: Review; choices: Choices; auto: boolean }) => {
    if (running.current) return;
    const start = current();
    const expected = manual?.review.local ?? start.state;
    const check = async () => {
      await verifyDav(expected);
      if (!manual && target !== active.current) throw new Error('自动同步已停止');
    };
    if (!manual && start.sync.phase !== 'synced') return;
    running.current = true;
    setBusy(true);
    setStatus('正在同步…');
    try {
      await check();
      const review = manual?.review ?? await reviewDav(expected, target);
      if (!manual && (!review.base || review.plan.unresolved.length)) {
        stop();
        throw new Error('自动同步暂停，请比较并处理冲突');
      }
      await applyDav(review, manual?.choices ?? new Map(), check, commit);
      if (manual) {
        active.current = manual.auto ? target : undefined;
        setAccount(active.current);
      }
      setStatus('同步完成');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '同步失败，请检查网络和权限');
      if (manual) throw error;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [current, commit, verifyDav, stop]);

  // Poll for other devices; debounce local writes until the normal durable save finishes.
  useEffect(() => {
    if (!account) return;
    const poll = () => void run(account);
    const interval = window.setInterval(poll, account.minutes * 60000);
    window.addEventListener('online', poll);
    return () => { clearInterval(interval); window.removeEventListener('online', poll); };
  }, [account, run]);
  useEffect(() => {
    if (!account || sync.phase !== 'synced') return;
    const timer = window.setTimeout(() => void run(account), 3000);
    return () => clearTimeout(timer);
  }, [state, account, sync.phase, run]);
  return { status, busy, enabled: !!account, stop, run, verifyDav };
}
