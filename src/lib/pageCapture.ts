import { webAddress } from './sessions';

export interface CapturePreset {
  url: string;
  title: string;
  tabId?: number;
  groupId?: string | null;
}

// Runs in the top frame's isolated world. Never collect inputs or page body text.
export function readPage(expected: string, selection: boolean) {
  if (location.href !== expected) return null;
  if (selection) return window.getSelection()?.toString().trim().slice(0, 4000) ?? '';
  return (document.querySelector<HTMLMetaElement>('meta[name="description" i]')?.content.trim() ||
    document.querySelector<HTMLMetaElement>('meta[property="og:description" i]')?.content.trim() || '').slice(0, 1000);
}

function preference(address: string) {
  return 'mn:capture:' + new URL(address).origin;
}

export function autoDescription(address: string) {
  return !!webAddress(address) && localStorage.getItem(preference(address)) === '1';
}

export function disableDescription(address: string) {
  localStorage.removeItem(preference(address));
}

export async function capturePage(tabId: number, address: string, mode: 'auto' | 'description' | 'selection') {
  const url = webAddress(address);
  if (!url || !chrome.permissions) return '';
  const site = new URL(url);
  const key = preference(address);
  const access = { permissions: ['scripting'], origins: [site.protocol + '//' + site.hostname + '/*'] };
  if (mode === 'auto') {
    if (!autoDescription(address) || !await chrome.permissions.contains(access)) return '';
  } else if (!await chrome.permissions.request(access)) throw new Error('未授权读取网页，仍可手动填写');
  const tab = await chrome.tabs.get(tabId);
  if (tab.incognito || tab.url !== url || tab.pendingUrl) throw new Error('网页已变化，请重新选择');
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId }, func: readPage, args: [url, mode === 'selection'],
  });
  if (frame?.result == null) throw new Error('网页已变化，请重新选择');
  if (mode === 'description') localStorage.setItem(key, '1');
  return frame.result;
}
