import { browserTree, sampleLibrary, sampleTabs } from './fixtures.js';

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    emit: (...args) => listeners.forEach(fn => fn(...args)),
  };
}

function storageArea(name, initial, globalChanges) {
  const records = new Map(Object.entries(structuredClone(initial)));
  const onChanged = event();
  const entries = keys => {
    if (keys == null) return Object.fromEntries(records);
    const names = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const defaults = typeof keys === 'object' && !Array.isArray(keys) ? keys : {};
    return { ...defaults, ...Object.fromEntries(names.filter(k => records.has(k)).map(k => [k, records.get(k)])) };
  };
  const change = updates => {
    const changes = {};
    for (const [key, value] of updates) {
      const oldValue = records.get(key);
      if (JSON.stringify(oldValue) === JSON.stringify(value)) continue;
      if (value === undefined) records.delete(key);
      else records.set(key, structuredClone(value));
      changes[key] = { oldValue, newValue: value };
    }
    if (Object.keys(changes).length) {
      onChanged.emit(structuredClone(changes));
      globalChanges.emit(structuredClone(changes), name);
    }
  };
  return {
    onChanged,
    get: async keys => structuredClone(entries(keys)),
    set: async values => change(Object.entries(values)),
    remove: async keys => change([keys].flat().map(key => [key, undefined])),
    getBytesInUse: async keys => Object.entries(entries(keys)).reduce((sum, [key, value]) =>
      sum + new TextEncoder().encode(key + JSON.stringify(value)).length, 0),
  };
}

export function installPreview(manifest, dark) {
  const onChanged = event();
  const tabs = structuredClone(sampleTabs);
  const onActivated = event();
  const onCreated = event();
  function activate(id) {
    const tab = tabs.find(t => t.id === id);
    if (!tab) throw new Error('示例标签页已关闭');
    for (const t of tabs) if (t.windowId === tab.windowId) t.active = t.id === id;
    onActivated.emit({ tabId: id, windowId: tab.windowId });
    return { ...tab };
  }

  // 普通浏览器里 window.chrome 可能已存在，保留浏览器自带属性。
  Object.assign(window.chrome ??= {}, {
    runtime: {
      id: 'marknest-preview',
      getManifest: () => manifest,
      getURL: path => new URL(path, location.href).href,
    },
    storage: {
      sync: storageArea('sync', sampleLibrary(dark), onChanged),
      local: storageArea('local', {}, onChanged),
      onChanged,
    },
    tabs: {
      onActivated, onCreated, onRemoved: event(), onUpdated: event(),
      query: async ({ active, currentWindow } = {}) => structuredClone(tabs.filter(t =>
        (!currentWindow || t.windowId === 1) && (active === undefined || t.active === active))),
      get: async id => structuredClone(tabs.find(t => t.id === id)),
      update: async id => activate(id),
      create: async ({ url }) => {
        if (url === chrome.runtime.getURL('options.html')) {
          window.open(url, '_blank', 'noopener');
          return;
        }
        const tab = { id: tabs.length + 1, title: url, url, windowId: 1 };
        tabs.push(tab);
        onCreated.emit({ ...tab });
        return activate(tab.id);
      },
    },
    windows: {
      update: async id => ({ id }),
      create: async info => {
        const id = Math.max(...tabs.map(t => t.windowId)) + 1;
        for (const url of [info.url].flat()) {
          const tab = { id: tabs.length + 1, title: url, url, windowId: id, active: !tabs.some(t => t.windowId === id) };
          tabs.push(tab);
          onCreated.emit({ ...tab });
        }
        return { id };
      },
    },
    sidePanel: { open: async () => location.assign('./preview.html') },
    bookmarks: { getTree: async () => structuredClone(browserTree) },
  });
}
