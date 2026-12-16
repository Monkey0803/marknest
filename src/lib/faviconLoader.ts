/** 仅在卡片接近视口后排队，卸载、超时和加载失败都释放名额。 */
const pending = new Set<() => void>();
let active = 0;
const limit = 6;

function pump() {
  while (active < limit && pending.size) {
    const start = pending.values().next().value!;
    pending.delete(start);
    start();
  }
}

export function loadFavicon(img: HTMLImageElement, src: string, complete: (ok: boolean) => void) {
  let running = false;
  let timer: number;
  const release = () => {
    pending.delete(start);
    if (!running) return;
    running = false;
    img.onload = img.onerror = null;
    window.clearTimeout(timer);
    active--;
    pump();
  };
  const start = () => {
    running = true;
    active++;
    img.onload = () => { release(); complete(true); };
    img.onerror = () => { release(); complete(false); };
    timer = window.setTimeout(() => {
      img.removeAttribute('src');
      release();
      complete(false);
    }, 6000);
    img.src = src;
  };
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    pending.add(start);
    pump();
  }, { root: img.closest('.bookmark-list'), rootMargin: '160px' });
  observer.observe(img);
  return () => {
    observer.disconnect();
    if (running) img.removeAttribute('src');
    release();
  };
}
