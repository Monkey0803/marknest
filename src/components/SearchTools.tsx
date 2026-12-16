import type { SearchHistoryItem } from '../types';
import { parseSearchQuery, searchFlags, toggleSearchFlag } from '../lib/features';
import { IconSmartFolder } from './Icons';

interface Props {
  query: string;
  history: SearchHistoryItem[];
  onQuery: (query: string) => void;
  onClearHistory: () => void;
  onSave: () => void;
}

export default function SearchTools({ query, history, onQuery, onClearHistory, onSave }: Props) {
  const parsed = parseSearchQuery(query);
  return (
    <section className="search-tools" aria-label="搜索筛选">
      <div className="search-history">
        {(Object.keys(searchFlags) as (keyof typeof searchFlags)[]).map(flag => (
          <button className="chip" key={flag} aria-pressed={parsed[flag]}
            onClick={() => onQuery(toggleSearchFlag(query, flag))}>{searchFlags[flag]}</button>
        ))}
        <button className="chip search-save" disabled={!query.trim()} onClick={onSave}
          title="将搜索框中的条件保存为智能文件夹，不含当前分组和标签范围">
          <IconSmartFolder size={12} /> 保存搜索
        </button>
      </div>
      {!query && <small className="hint">支持全拼、首字母和拼写容错。试试「未分类」「最近一周」或用双引号精确匹配。</small>}
      {!query && history.length > 0 && (
        <div className="search-history">
          <span>最近搜索</span>
          {history.slice(0, 6).map(h => (
            <button key={h.query} className="chip" onClick={() => onQuery(h.query)}
              title={new Date(h.at).toLocaleString('zh-CN')}>{h.query}</button>
          ))}
          <button className="search-history__clear" onClick={onClearHistory}>清除记录</button>
        </div>
      )}
    </section>
  );
}
