import { pinyin } from 'pinyin-pro';
import type { Bookmark } from '../types';

// Index contiguous Chinese runs separately so initials never cross field boundaries.
function phonetics(text: string) {
  return Array.from(text.matchAll(/\p{Script=Han}+/gu), ([word]) => {
    const parts = pinyin(word, { toneType: 'none', type: 'array' });
    return { word, parts, full: parts.join(''), initials: parts.map(s => s[0]).join('') };
  });
}
type Index = ReturnType<typeof phonetics>;
const cache = new WeakMap<Bookmark, { text: string; index: Index }>();

function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length > b.length) return near(b, a);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

export function approximate(text: string, term: string, item?: Bookmark) {
  if (/^\p{Script=Han}{4,32}$/u.test(term)) {
    return text.match(/\p{Script=Han}+/gu)?.find(word => near(term, word)) ?? '';
  }
  if (!/^[a-z]{2,64}$/.test(term)) return '';
  let entry = item && cache.get(item);
  if (!entry || entry.text !== text) {
    entry = { text, index: phonetics(text) };
    if (item) cache.set(item, entry);
  }
  for (const { word, parts, full, initials } of entry.index) {
    const chars = [...word];
    const first = initials.indexOf(term);
    if (first >= 0) return chars.slice(first, first + term.length).join('');
    if (!full.includes(term)) continue;
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      if (full.startsWith(term, offset)) {
        let end = i, length = 0;
        while (end < parts.length && length < term.length) length += parts[end++].length;
        return chars.slice(i, end).join('');
      }
      offset += parts[i].length;
    }
  }
  if (term.length < 4) return '';
  return text.match(/[a-z]+/gi)?.find(w => near(term, w.toLowerCase())) ?? '';
}

export function relevance(b: Bookmark, terms: string[], now: number) {
  const title = b.title.toLowerCase();
  const score = terms.reduce((sum, term) => sum + (title === term ? 100 :
    title.startsWith(term) ? 85 : title.includes(term) ? 75 :
    b.tags.some(t => t.toLowerCase() === term) ? 70 :
    approximate(title, term).match(/\p{Script=Han}/u) ? 65 :
    b.url.toLowerCase().includes(term) ? 55 : 35), 0);
  return score + Math.min(8, Math.log2(1 + (b.visits || 0))) +
    (b.visitedAt ? 6 / (1 + Math.max(0, now - b.visitedAt) / 604800000) : 0);
}

export function rankResults(items: Bookmark[], terms: string[]) {
  if (!terms.length) return items;
  const now = Date.now();
  const scores = new Map(items.map(b => [b, relevance(b, terms, now)]));
  return [...items].sort((a, b) => scores.get(b)! - scores.get(a)!);
}
