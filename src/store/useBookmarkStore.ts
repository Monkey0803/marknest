import { canArchive, updateFailures, type LinkCheckResult } from '../lib/health';
import { applyBatch, type BatchChange } from '../lib/batch';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AppState, Bookmark, Group, Settings, SortMode, ThemeMode, ViewMode } from '../types';
import { validateState } from '../lib/storage';
import { importUrlKey, makeBookmark, type NewBookmarkInput } from '../lib/bookmark';
import { capacity } from '../lib/imports';
import { accessibleLibrary, updateTrash } from '../lib/visibility';
import { uid } from '../lib/utils';
import { SyncController } from './syncController';

export interface NewGroupInput {
  name: string;
  color?: string;
  /** 父分组 id；不传或 null 表示顶层分组 */
  parentId?: string | null;
}

export function useBookmarkStore() {
  const [controller] = useState(() => new SyncController());
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { commit } = controller;
  useEffect(controller.start, [controller]);

  const addItems = useCallback(async (inputs: NewBookmarkInput[], groupName?: string) => {
    if (!inputs.length) return [];
    const now = Date.now();
    const group: Group | undefined = groupName?.trim() ? {
      id: uid(), name: groupName.trim(), createdAt: now, order: now, color: '#6a9bcc', parentId: null,
    } : undefined;
    // 压缩预检期间可能收到其他窗口的更新，始终针对同一个基线检查并提交。
    for (;;) {
      const { state, device, blocked } = controller.getSnapshot();
      if (blocked) return null;
      const { settings } = state;
      const visible = settings.pinHash ? accessibleLibrary(state, new Set()).visibleBookmarks : state.bookmarks;
      const known = new Set(visible.filter(b => !b.deletedAt).map(b => importUrlKey(b.url, settings)));
      const items = inputs.flatMap((input, i) => {
        const key = importUrlKey(input.url, settings);
        if (known.has(key)) return [];
        known.add(key);
        return [makeBookmark(group ? { ...input, groupId: group.id } : input, settings, now + i)];
      });
      if (!items.length) return [];
      if (!group && items.some(b => b.groupId && !state.groups.some(g => g.id === b.groupId))) return null;
      const next = { ...state, groups: group ? [...state.groups, group] : state.groups,
        bookmarks: [...items, ...state.bookmarks] };
      if (!device) {
        const check = await capacity(next, false);
        if (controller.getSnapshot().state !== state) continue;
        if (check.error) {
          controller.quotaDeny();
          return null;
        }
      }
      if (controller.getSnapshot().blocked) return null;
      commit(() => next);
      return items;
    }
  }, [commit, controller]);

  const addBookmark = useCallback(async (input: NewBookmarkInput): Promise<Bookmark | null> =>
    (await addItems([input]))?.[0] ?? null, [addItems]);

  const addBookmarks = useCallback(async (inputs: NewBookmarkInput[], groupName?: string) =>
    (await addItems(inputs, groupName))?.length ?? -1, [addItems]);

  const updateBookmark = useCallback(
    (id: string, patch: Partial<Bookmark>) => {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id ? { ...b, ...patch, updatedAt: Date.now() } : b,
        ),
      }));
    },
    [commit],
  );

  /** 软删除：进入回收站，7 天后由用户手动清空；撤销仍可完整恢复 */
  const deleteBookmark = useCallback(
    (id: string) => {
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id ? { ...b, deletedAt: b.deletedAt ?? now, updatedAt: now } : b,
        ),
      }));
    },
    [commit],
  );

  /* ------------------------- 批量操作 ------------------------- */
  /** 批量软删除（进入回收站） */
  const deleteBookmarks = useCallback(
    (ids: string[]) => {
      const set = new Set(ids);
      const now = Date.now();
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          set.has(b.id) ? { ...b, deletedAt: b.deletedAt ?? now, updatedAt: now } : b,
        ),
      }), '批量修改前');
    },
    [commit],
  );

  /* ------------------------- 回收站 ------------------------- */
  const changeTrash = useCallback((ids: string[], unlocked: ReadonlySet<string>, purge: boolean) => {
    commit(prev => updateTrash(prev, unlocked, ids, purge), purge ? '永久删除前' : '还原前');
  }, [commit]);

  /** 批量改分组：只改归属，保持顺序 */
  const moveBookmarksToGroup = useCallback(
    (ids: string[], groupId: string | null) => {
      const set = new Set(ids);
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          set.has(b.id) ? { ...b, groupId, updatedAt: Date.now() } : b,
        ),
      }), '批量修改前');
    },
    [commit],
  );

  /** 批量追加标签（自动去重） */
  const addTagToBookmarks = useCallback(
    (ids: string[], tag: string) => {
      const t = tag.trim();
      if (!t) return;
      const set = new Set(ids);
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          set.has(b.id) && !b.tags.includes(t)
            ? { ...b, tags: [...b.tags, t], updatedAt: Date.now() }
            : b,
        ),
      }), '批量修改前');
    },
    [commit],
  );

  const editBookmarks = useCallback((changes: BatchChange[]) => {
    const { state, blocked } = controller.getSnapshot();
    if (blocked || !changes.length) return false;
    const bookmarks = applyBatch(state.bookmarks, changes, Date.now());
    if (!bookmarks) return false;
    commit(prev => ({ ...prev, bookmarks }), '批量修改前');
    return state;
  }, [controller, commit]);

  /** 重命名标签；若目标标签已存在则等价于合并 */
  const renameTag = useCallback(
    (from: string, to: string, allowed: ReadonlySet<string>) => {
      const name = to.trim();
      if (!name || name === from) return;
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) => {
          if (!allowed.has(b.id) || !b.tags.includes(from)) return b;
          const tags = Array.from(new Set(b.tags.map((t) => (t === from ? name : t))));
          return { ...b, tags, updatedAt: Date.now() };
        }),
      }));
    },
    [commit],
  );

  const deleteTag = useCallback(
    (tag: string, allowed: ReadonlySet<string>) => {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          allowed.has(b.id) && b.tags.includes(tag)
            ? { ...b, tags: b.tags.filter((t) => t !== tag), updatedAt: Date.now() }
            : b,
        ),
      }));
    },
    [commit],
  );

  const togglePin = useCallback(
    (id: string) => {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id ? { ...b, pinned: !b.pinned, updatedAt: Date.now() } : b,
        ),
      }));
    },
    [commit],
  );

  const visitBookmark = useCallback(
    (id: string, url: string) => {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id
            ? {
                ...b,
                visits: b.visits + 1,
                visitedAt: Date.now(),
                // 打开阅读清单里的书签即视为已读，自动移出清单
                ...(b.readLater ? { readLater: false, readAt: Date.now() } : {}),
              }
            : b,
        ),
      }));
      chrome.tabs.create({ url });
    },
    [commit],
  );

  /** 加入 / 移出阅读清单（移出时记录已读时间） */
  const setReadLater = useCallback(
    (id: string, flag: boolean) => {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id
            ? { ...b, readLater: flag, readAt: flag ? undefined : Date.now(), updatedAt: Date.now() }
            : b,
        ),
      }));
    },
    [commit],
  );

  /** 拖拽重排：把 fromId 移动到 targetId 之前（或分组） */
  const moveBookmark = useCallback(
    (fromId: string, targetId: string | null, groupId: string | null) => {
      commit((prev) => {
        const from = prev.bookmarks.find((b) => b.id === fromId);
        if (!from) return prev;
        const others = prev.bookmarks.filter((b) => b.id !== fromId);
        let insertAt = others.length;
        if (targetId) {
          const idx = others.findIndex((b) => b.id === targetId);
          if (idx >= 0) insertAt = idx;
        }
        const moved: Bookmark = { ...from, groupId, updatedAt: Date.now() };
        const next = [...others];
        next.splice(insertAt, 0, moved);
        // 重算 order，保证手动排序稳定
        const reindexed = next.map((b, i) => ({ ...b, order: i }));
        return { ...prev, bookmarks: reindexed };
      });
    },
    [commit],
  );

  /* --------------------------- 分组操作 --------------------------- */
  const addGroup = useCallback(
    (input: NewGroupInput) => {
      const now = Date.now();
      const group: Group = {
        id: uid(),
        name: input.name.trim() || '新建分组',
        color: input.color ?? '#6a9bcc',
        createdAt: now,
        order: now,
        parentId: input.parentId ?? null,
      };
      commit((prev) => ({ ...prev, groups: [...prev.groups, group] }));
      return group;
    },
    [commit],
  );

  const updateGroup = useCallback(
    (id: string, patch: Partial<Group>) => {
      commit((prev) => ({
        ...prev,
        groups: prev.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
      }));
    },
    [commit],
  );

  /**
   * 整组移动：把分组挂到另一个分组下（parentId 为 null 表示移到顶层）。
   * 会拒绝「移动到自己」和「移动到自己的子分组」这两种会形成环的操作。
   * 返回是否真正执行，便于调用方给出提示。
   */
  const moveGroup = useCallback(
    (id: string, parentId: string | null): boolean => {
      const groups = controller.getSnapshot().state.groups;
      const self = groups.find((g) => g.id === id);
      if (!self) return false;
      if (parentId === id) return false;
      if (parentId) {
        if (!groups.some((g) => g.id === parentId)) return false;
        // 目标在任何后代里都会成环
        const isDescendant = (() => {
          const seen = new Set<string>();
          let cur = groups.find((g) => g.id === parentId);
          while (cur && !seen.has(cur.id)) {
            if (cur.id === id) return true;
            seen.add(cur.id);
            cur = cur.parentId ? groups.find((g) => g.id === cur!.parentId) : undefined;
          }
          return false;
        })();
        if (isDescendant) return false;
      }
      if (self.parentId === parentId) return true;
      commit((prev) => {
        const siblings = prev.groups.filter((g) => g.parentId === parentId && g.id !== id);
        const nextOrder = siblings.reduce((max, g) => Math.max(max, g.order), 0) + 1;
        return {
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === id ? { ...g, parentId, order: nextOrder } : g,
          ),
        };
      });
      return true;
    },
    [commit],
  );

  const deleteGroup = useCallback(
    (id: string) => {
      commit((prev) => {
        const target = prev.groups.find((g) => g.id === id);
        const fallbackParent = target?.parentId ?? null;
        return {
          ...prev,
          groups: prev.groups
            .filter((g) => g.id !== id)
            // 子分组上提一层，避免删父级时把整棵子树一起弄丢
            .map((g) => (g.parentId === id ? { ...g, parentId: fallbackParent } : g)),
          // 组内书签上提到父分组（顶层分组则回到未分组），不删除数据
          bookmarks: prev.bookmarks.map((b) =>
            b.groupId === id
              ? { ...b, groupId: fallbackParent, updatedAt: Date.now() }
              : b,
          ),
        };
      });
    },
    [commit],
  );

  /* --------------------------- 分层存储 --------------------------- */
  const recordHealth = useCallback((results: LinkCheckResult[]) => {
    commit(prev => {
      const monitor = prev.settings.healthMonitor;
      const deadIds = updateFailures(monitor.deadIds, results);
      return { ...prev, settings: { ...prev.settings,
        healthMonitor: { ...monitor, lastRunAt: Date.now(), deadIds },
      } };
    });
  }, [commit]);

  const changeArchive = useCallback((ids: string[], archive: boolean, unlocked: ReadonlySet<string>) => {
    const { state, blocked } = controller.getSnapshot();
    if (blocked) return;
    const now = Date.now();
    const selected = new Set(ids);
    const config = state.settings.archive;
    const targets = new Set(accessibleLibrary(state, unlocked).visibleBookmarks
      .filter(b => selected.has(b.id) && (archive ? canArchive(b, config.idleDays, now) : b.archived))
      .map(b => b.id));
    if (!targets.size) return;
    commit(prev => ({
      ...prev,
      bookmarks: prev.bookmarks.map(b => {
        if (!targets.has(b.id)) return b;
        if (archive) return { ...b, archived: true };
        const next = { ...b };
        delete next.archived;
        return next;
      }),
      settings: archive ? { ...prev.settings, archive: { ...config, lastRunAt: now } } : prev.settings,
    }));
    return { previous: state, count: targets.size };
  }, [controller, commit]);

  /* --------------------------- 设置操作 --------------------------- */
  const setSetting = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) => {
      commit((prev) => ({ ...prev, settings: { ...prev.settings, [key]: value } }));
    },
    [commit],
  );

  /**
   * 设置/清除 PIN。清除时必须原子地抹掉所有分组的 private 标记，
   * 否则分组仍被判定为锁定，而 pinHash 已不存在 → verifyPin 恒失败 → 书签永久打不开。
   * 修改 PIN（非清除）时只更新哈希，解锁会话由调用方清空。
   */
  const setPin = useCallback(
    (hash: string | undefined) => {
      commit((prev) => ({
        ...prev,
        settings: { ...prev.settings, pinHash: hash },
        groups: hash === undefined
          ? prev.groups.map((g) => (g.private ? { ...g, private: false } : g))
          : prev.groups,
      }));
    },
    [commit],
  );

  const setTheme = useCallback(
    (theme: ThemeMode) => setSetting('theme', theme),
    [setSetting],
  );
  const setView = useCallback((view: ViewMode) => setSetting('view', view), [setSetting]);
  const setSort = useCallback((sort: SortMode) => setSetting('sort', sort), [setSetting]);

  const importData = useCallback(
    (data: AppState) => {
      // 外部 JSON 可能来自旧版本，分组层级需要修复后才能安全渲染
      commit(() => validateState(data), '替换书签库前');
    },
    [commit],
  );

  return {
    ...view,
    retry: controller.retry,
    resolve: controller.resolve,
    addBookmark,
    addBookmarks,
    updateBookmark,
    deleteBookmark,
    deleteBookmarks,
    changeTrash,
    moveBookmarksToGroup,
    addTagToBookmarks,
    editBookmarks,
    renameTag,
    deleteTag,
    togglePin,
    visitBookmark,
    setReadLater,
    moveBookmark,
    addGroup,
    updateGroup,
    deleteGroup,
    moveGroup,
    setTheme,
    setView,
    setSort,
    setSetting,
    setPin,
    importData,
    switchMode: controller.switchMode,
    verifyDav: controller.verifyDav,
    applyDav: controller.applyDav,
    current: controller.getSnapshot,
    changeArchive,
    recordHealth,
    manifestVersion: chrome.runtime.getManifest().version,
  };
}

export type BookmarkStore = ReturnType<typeof useBookmarkStore>;
