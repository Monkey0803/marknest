import type { CapturePreset } from '../lib/pageCapture';
import { useCallback, useRef, useState } from 'react';
import type { Bookmark, Group } from '../types';
import type { BookmarkStore } from './useBookmarkStore';
import type { NewBookmarkInput } from '../lib/bookmark';
import type { OpenPage } from '../lib/sidebar';

export function useBookmarkActions(store: BookmarkStore, showToast: (message: string) => void, openData: () => void) {
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  /** 新建分组时挂到哪个父分组下（null = 顶层） */
  const [createParentId, setCreateParentId] = useState<string | null>(null);
  /** 对话框创建成功后的回调（各入口决定自动选中/收藏等后续动作） */
  const groupCreatedHandler = useRef<((group: Group) => void) | null>(null);
  const [bookmarkDialog, setBookmarkDialog] = useState<
    { editing: Bookmark | null; preset?: CapturePreset } | null
  >(null);
  const handleSaveBookmark = (data: {
    title: string; url: string; description: string; groupId: string | null; tags: string[];
  }) => {
    if (bookmarkDialog?.editing) {
      store.updateBookmark(bookmarkDialog.editing.id, data);
      showToast('书签已更新');
    } else {
      void store.addBookmark(data).then((bm) => {
        showToast(bm ? '书签已添加' : '同步空间不足：书签未能保存，请先清理或备份');
      });
    }
    setBookmarkDialog(null);
  };

  /** 所有入口统一请求新建分组：记录后续回调并打开对话框 */
  const requestCreateGroup = useCallback(
    (onDone?: (group: Group) => void, parentId: string | null = null) => {
      groupCreatedHandler.current = onDone ?? null;
      setCreateParentId(parentId);
      setCreateGroupOpen(true);
    },
    [],
  );

  /** 统一对话框提交：落库 → 通知各入口 → 关闭 */
  const handleGroupCreated = (name: string, color: string) => {
    const group = store.addGroup({ name, color, parentId: createParentId });
    const parentName = createParentId ? store.state.groups.find(g => g.id === createParentId)?.name : '';
    showToast(parentName ? `已在「${parentName}」下创建「${group.name}」` : `分组「${group.name}」已创建`);
    const done = groupCreatedHandler.current;
    groupCreatedHandler.current = null;
    setCreateParentId(null);
    setCreateGroupOpen(false);
    done?.(group);
  };

  const handleAddFromTab = async (input: NewBookmarkInput) => {
    const bm = await store.addBookmark(input);
    showToast(bm ? '已从标签页收藏' : '同步空间不足：该书签未能保存，请先清理或备份数据');
  };

  const handleAddManyFromTabs = async (inputs: NewBookmarkInput[], groupName?: string) => {
    const n = await store.addBookmarks(inputs, groupName);
    if (n > 0) showToast(`已收藏 ${n} 个标签页`);
    else if (n < 0) {
      showToast('同步空间不足：本次批量收藏会超出 100 KB 上限，请先导出备份并清理书签');
      openData();
    } else showToast('没有需要收藏的标签页');
  };

  const handleOpenTab = async (tabId: number, expected?: OpenPage) => {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (expected && tab.url !== expected.url) {
        showToast('该标签页已跳转，请重新选择');
        return;
      }
      await chrome.tabs.update(tabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch {
      showToast('无法切换标签页，可能已关闭');
    }
  };

  const closeGroup = () => {
    setCreateGroupOpen(false);
    setCreateParentId(null);
    groupCreatedHandler.current = null;
  };
  return { bookmarkDialog, setBookmarkDialog, handleSaveBookmark, createGroupOpen, createParentId,
    requestCreateGroup, handleGroupCreated, closeGroup, handleAddFromTab, handleAddManyFromTabs, handleOpenTab };
}
