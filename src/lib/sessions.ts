import { deviceRecords } from './device';
import { getHost } from './utils';

export interface SessionTab {
  title: string;
  url: string;
  windowId: number;
  active: boolean;
  pinned?: boolean;
  groupId?: number;
}
export interface OpenTab extends SessionTab {
  id: number;
  favIconUrl: string;
}
export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
  tabs: SessionTab[];
  groups: Pick<chrome.tabGroups.TabGroup, 'id' | 'color' | 'collapsed' | 'title'>[];
}

export function webAddress(url?: string) {
  if (!url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return '';
  const parsed = new URL(url);
  return parsed.username || parsed.password ? '' : parsed.href;
}

export function sessionTab(t: chrome.tabs.Tab): SessionTab[] {
  const url = webAddress(t.pendingUrl || t.url);
  if (!url || t.incognito) return [];
  return [{ title: t.title || getHost(url), url, active: t.active, pinned: t.pinned, windowId: t.windowId, groupId: t.groupId }];
}

export function restorePlan(tabs: SessionTab[], open: string[]) {
  const seen = new Set(open.map(webAddress));
  const windows = new Map<number, SessionTab[]>();
  for (const tab of tabs) {
    const url = webAddress(tab.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const rows = windows.get(tab.windowId) ?? [];
    rows.push({ ...tab, url });
    windows.set(tab.windowId, rows);
  }
  return [...windows.values()];
}

const key = 'workspaces:v1';
export async function readWorkspaces(): Promise<Workspace[]> {
  return await deviceRecords.get(key) ?? [];
}
export function editWorkspaces(change: (rows: Workspace[]) => Workspace[]) {
  return navigator.locks.request('mn:workspaces', async () => {
    const next = change(await readWorkspaces());
    await deviceRecords.put(key, next);
    return next;
  });
}

export async function captureWorkspace(name: string, tabs: SessionTab[], metadata: boolean): Promise<Workspace> {
  const groups: Workspace['groups'] = [];
  const ids = new Set(tabs.map(t => t.groupId).filter((id): id is number => id != null && id >= 0));
  if (metadata && ids.size && await chrome.permissions.request({ permissions: ['tabGroups'] })) {
    for (const id of ids) {
      const group = await chrome.tabGroups.get(id);
      groups.push({ id, title: group.title, color: group.color, collapsed: group.collapsed });
    }
  }
  return { id: crypto.randomUUID(), name, createdAt: Date.now(), groups,
    tabs: tabs.map(({ title, url, active, windowId, pinned, groupId }) =>
      ({ title, url, active, windowId, pinned, groupId })) };
}

export async function recentlyClosed(): Promise<Workspace[]> {
  const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 25 });
  return sessions.flatMap(s => {
    const tabs = (s.window?.tabs ?? (s.tab ? [s.tab] : [])).flatMap(sessionTab);
    if (!tabs.length) return [];
    return [{ id: s.window?.sessionId || s.tab?.sessionId || crypto.randomUUID(),
      createdAt: s.lastModified * 1000, name: s.window ? '已关闭窗口 · ' + tabs[0].title : tabs[0].title,
      tabs, groups: [] }];
  });
}

export async function restoreWorkspace(session: Workspace) {
  return navigator.locks.request('mn:restore-tabs', async () => {
    const open = await chrome.tabs.query({});
    const plan = restorePlan(session.tabs, open.filter(t => !t.incognito).map(t => t.pendingUrl || t.url || ''));
    let opened = 0, failed = 0, warnings = 0;
    for (const tabs of plan) {
      let windowId: number | undefined;
      let active: number | undefined;
      const groups = new Map<number, number[]>();
      for (const tab of tabs) {
        try {
          let created: chrome.tabs.Tab | undefined;
          if (windowId == null) {
            const win = await chrome.windows.create({ url: tab.url, focused: false });
            windowId = win?.id;
            created = win?.tabs?.[0];
            if (windowId == null) throw new Error();
          } else created = await chrome.tabs.create({ windowId, url: tab.url, active: false });
          opened++;
          if (created?.id == null) { warnings++; continue; }
          const id = created.id;
          if (tab.active) active = id;
          if (tab.pinned) await chrome.tabs.update(id, { pinned: true }).catch(() => warnings++);
          else if (tab.groupId != null && tab.groupId >= 0) {
            const ids = groups.get(tab.groupId) ?? [];
            ids.push(id);
            groups.set(tab.groupId, ids);
          }
        } catch { failed++; }
      }
      for (const [original, ids] of groups) {
        try {
          const group = await chrome.tabs.group({ tabIds: ids as [number, ...number[]], createProperties: { windowId } });
          const meta = session.groups.find(g => g.id === original);
          if (meta) await chrome.tabGroups.update(group, { color: meta.color, title: meta.title, collapsed: meta.collapsed });
        } catch { warnings++; }
      }
      if (active != null) await chrome.tabs.update(active, { active: true }).catch(() => warnings++);
    }
    return { opened, skipped: session.tabs.length - opened - failed, failed, warnings };
  });
}
