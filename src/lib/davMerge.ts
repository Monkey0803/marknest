import type { AppState, Bookmark, Group } from '../types';
import { validateState } from './storage';

type Row = Bookmark | Group;
type Side = 'local' | 'remote';
export type Choices = Map<string, Side>;
export interface Difference {
  key: string;
  scope: 'bookmarks' | 'groups';
  local?: Row;
  remote?: Row;
  fields: string[];
  conflicts: string[];
  direction: Side | 'both';
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fields = (a: Row, b: Row) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .filter(k => k !== 'browserId' && !equal(Reflect.get(a, k), Reflect.get(b, k)));
const same = (a?: Row, b?: Row) => a && b ? !fields(a, b).length : a === b;

// An absent baseline means first contact: keep independent IDs on both sides.
// Once paired, a missing ID represents a deletion, including delete/edit conflicts.
export function compareDav(local: AppState, remote: AppState, base?: AppState, choices: Choices = new Map()) {
  if ((local.settings.pinHash || '') !== (remote.settings.pinHash || '')) {
    throw new Error('两端私密 PIN 不一致，请先通过加密备份核对并统一 PIN');
  }
  const differences: Difference[] = [];
  const merge = <T extends Row>(scope: Difference['scope'], left: T[], right: T[], previous: T[]) => {
    const index = (rows: T[]) => new Map(rows.map(r => [r.id, r]));
    const l = index(left), r = index(right), old = index(previous);
    const result: T[] = [];
    for (const id of new Set([...l.keys(), ...r.keys()])) {
      const a = l.get(id), b = r.get(id), before = old.get(id);
      if (same(a, b)) { if (a) result.push(a); continue; }
      const key = scope + ':' + id;
      const diff: Difference = { key, scope, local: a, remote: b, fields: a && b ? fields(a, b) : ['记录'],
        conflicts: [], direction: 'both' };
      const pick = choices.get(key);
      let row: T | undefined;
      if (same(before, a)) { row = b; diff.direction = 'remote'; }
      else if (same(before, b)) { row = a; diff.direction = 'local'; }
      else if (!a || !b || !before || ('deletedAt' in a && !!a.deletedAt) !== ('deletedAt' in b && !!b.deletedAt)) {
        diff.conflicts = diff.fields;
        row = pick === 'remote' ? b : a;
      } else {
        row = { ...a };
        for (const field of diff.fields) {
          const x: unknown = Reflect.get(a, field), y: unknown = Reflect.get(b, field), z: unknown = Reflect.get(before, field);
          let value = x;
          if (field === 'updatedAt' || field === 'visitedAt') value = Math.max(Number(x || 0), Number(y || 0));
          else if (equal(x, z)) value = y;
          else if (!equal(y, z)) {
            if (field === 'visits' && typeof x === 'number' && typeof y === 'number') value = Math.max(x, y, x + y - Number(z || 0));
            else if (field === 'tags' && Array.isArray(z) && Array.isArray(x) && Array.isArray(y)) {
              value = [...new Set([...x, ...y])].filter(t => !z.includes(t) || (x.includes(t) && y.includes(t)));
            } else {
              diff.conflicts.push(field);
              if (pick === 'remote') value = y;
            }
          }
          if (value === undefined) Reflect.deleteProperty(row, field);
          else Object.defineProperty(row, field, { value, configurable: true, writable: true, enumerable: true });
        }
      }
      differences.push(diff);
      if (row) result.push(row);
    }
    return result;
  };
  const groups = merge('groups', local.groups, remote.groups, base?.groups ?? []);
  const bookmarks = merge('bookmarks', local.bookmarks, remote.bookmarks, base?.bookmarks ?? []);
  const unresolved = differences.filter(d => d.conflicts.length && !choices.has(d.key));
  function materialize(target: AppState) {
    if (unresolved.length) throw new Error('请逐项选择冲突处理方式');
    const ids = new Set(groups.map(g => g.id));
    const bindings = new Map(target.bookmarks.map(b => [b.id, b.browserId]));
    const next = validateState({ ...target, groups, bookmarks: bookmarks.map(b => {
      if (b.groupId && !ids.has(b.groupId)) throw new Error('合并后存在缺失分组，请先恢复分组或移动相关书签');
      const copy = { ...b };
      const binding = bindings.get(b.id);
      if (binding) copy.browserId = binding;
      else delete copy.browserId;
      return copy;
    }) });
    if (next.groups.some((g, i) => g.parentId !== groups[i].parentId)) throw new Error('分组层级冲突，请先修正父分组');
    return next;
  }
  return { differences, unresolved, materialize,
    writeLocal: differences.some(d => d.direction !== 'local'),
    writeRemote: differences.some(d => d.direction !== 'remote') };
}
