import { installPreview } from './browser.js';

const dist = new URL('../dist/', import.meta.url);
const params = new URLSearchParams(location.search);

async function load(name) {
  const response = await fetch(new URL(name, dist), { cache: 'no-store' });
  if (!response.ok) throw new Error(`${name} 加载失败（${response.status}）`);
  return response;
}

// 等待 React 实际挂载目标控件，避免在慢机器上依赖固定的点击延时。
function clickWhenReady(selector) {
  return new Promise(resolve => {
    const observer = new MutationObserver(click);
    function click() {
      const button = document.querySelector(selector);
      if (!button || button.disabled) return;
      observer.disconnect();
      button.click();
      resolve();
    }
    observer.observe(document.getElementById('root'), { childList: true, subtree: true, attributes: true });
    click();
  });
}

async function openScene() {
  const enabled = key => params.get(key) === '1';
  if (enabled('savemenu') || enabled('savemenunew') || params.get('view') === 'tabs') {
    await clickWhenReady('.sidebar [data-view="tabs"]');
    if (enabled('savemenu') || enabled('savemenunew')) await clickWhenReady('.tab-row__add');
    if (enabled('savemenunew')) await clickWhenReady('.save-menu__new');
    return;
  }
  const scenes = {
    groups: '.bottom-btn[title="管理分组"]',
    data: '.bottom-btn[title="数据与整理"]',
    newgroup: '.sidebar__add',
    dialog: '.topbar [aria-label="添加书签"]',
    settings: '.bottom-btn[title^="设置："]',
  };
  for (const [key, selector] of Object.entries(scenes)) {
    if (enabled(key)) return clickWhenReady(selector);
  }
}

async function start() {
  const manifest = await (await load('manifest.json')).json();
  const entry = location.pathname.endsWith('/options.html') ? manifest.options_page : manifest.side_panel.default_path;
  const html = await (await load(entry)).text();
  const page = new DOMParser().parseFromString(html, 'text/html');
  const modules = page.querySelectorAll('script[type=module][src]');
  const styles = page.querySelectorAll('link[rel=stylesheet][href]');
  if (!modules.length || !styles.length) throw new Error('构建入口缺少脚本或样式');
  const asset = (node, attr) => new URL(node.getAttribute(attr).replace(/^\//, ''), dist).href;
  installPreview(manifest, document.documentElement.dataset.theme === 'dark');
  await Promise.all([...styles].map(style => new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = asset(style, 'href');
    link.onload = resolve;
    link.onerror = () => reject(new Error('构建样式未找到'));
    document.head.append(link);
  })));
  for (const module of modules) await import(asset(module, 'src'));
  await openScene();
}

start().catch(error => {
  document.getElementById('root').textContent =
    `无法载入 Marknest 预览。请运行 npm run build 后使用 npm run demo。\n${error.message}`;
  console.error(error);
});
