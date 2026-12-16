import { approximate } from '../lib/search';
import React from 'react';
import type { OpenPage } from '../lib/sidebar';
import { loadFavicon } from '../lib/faviconLoader';
import type { Bookmark, Group } from '../types';
import {
  colorFromString, faviconCandidates, getHost, highlightSegments, relativeTime, rememberFavicon,
} from '../lib/utils';
import {
  IconExternal, IconPin, IconPencil, IconTrash, IconTag, IconDots, IconMoveTo, IconCheck, IconCopy,
  IconReadingList,
} from './Icons';
import SaveToGroupMenu from './SaveToGroupMenu';

interface Props {
  bookmark: Bookmark;
  openPage?: OpenPage;
  onSwitchTab: (page: OpenPage) => void;
  group?: Group;
  /** 分组完整层级路径，用于 chip 的 tooltip（同名子分组可区分） */
  groupPathText?: string;
  groups: Group[];
  allBookmarks: Bookmark[];
  view: 'grid' | 'list';
  highlighted?: boolean;
  /** 当前搜索关键词，用于在标题/域名/备注里高亮命中片段 */
  query?: string[];
  /** 多选模式：卡片左侧出现勾选圈，点击卡片不再直接打开 */
  selectMode?: boolean;
  selected?: boolean;
  /** 键盘导航的当前焦点卡片 */
  focused?: boolean;
  inspect?: (bm: Bookmark) => void;
  preview?: boolean;
  inspecting?: boolean;
  /** 「定位当前页面书签」命中后的高亮 */
  located?: boolean;
  onToggleSelect?: (bm: Bookmark, range: boolean) => void;
  onOpen: (bm: Bookmark) => void;
  onEdit: (bm: Bookmark) => void;
  onDelete: (bm: Bookmark) => void;
  onTogglePin: (bm: Bookmark) => void;
  onToggleReadLater: (bm: Bookmark) => void;
  onCopyLink: (bm: Bookmark) => void;
  onMoveToGroup: (id: string, groupId: string | null) => void;
  onRequestCreateGroup: (onDone: (group: Group) => void) => void;
  onTagClick: (tag: string) => void;
  onDragStart: (id: string) => void;
  onDragOver: (id: string) => void;
  onDrop: (id: string) => void;
  onDragEnd: () => void;
  isDragging: boolean;
}

/** 按 query 命中位置渲染文本，命中片段加 <mark> 高亮 */
function Hl({ text, query }: { text: string; query?: string[] }) {
  if (!query?.length) return <>{text}</>;
  const segs = highlightSegments(text, query.map(q =>
    text.toLowerCase().includes(q) ? q : approximate(text, q).toLowerCase() || q));
  return (
    <>
      {segs.map((s, i) => (s.hit ? <mark key={i} className="bm__hl">{s.text}</mark> : <React.Fragment key={i}>{s.text}</React.Fragment>))}
    </>
  );
}

export function Favicon({ bm }: { bm: Bookmark }) {
  // 依次尝试候选图标地址；首字母色块始终垫底，图标加载成功后才淡入覆盖，
  // 切换候选时不会再出现空白/破图闪烁。key 绑定 url 以便切换书签时重置状态
  const candidates = React.useMemo(() => faviconCandidates(bm), [bm.url, bm.favicon]);
  const [idx, setIdx] = React.useState(0);
  const [loadedSrc, setLoadedSrc] = React.useState<string | null>(null);
  const image = React.useRef<HTMLImageElement>(null);
  const src = candidates[idx];
  React.useEffect(() => {
    if (!src || !image.current) return;
    return loadFavicon(image.current, src, ok => {
      if (!ok) setIdx(i => i + 1);
      else {
        rememberFavicon(bm.url, src);
        setLoadedSrc(src);
      }
    });
  }, [src, bm.url]);

  const color = colorFromString(getHost(bm.url));
  const letter = (bm.title || getHost(bm.url)).charAt(0).toUpperCase();


  return (
    <span className="bm-favicon-wrap">
      <span className="bm-favicon bm-favicon--fallback" style={{ background: color }} aria-hidden>
        {letter}
      </span>
      {src && (
        <img
          key={`${bm.id}-${idx}`}
          ref={image}
          className={`bm-favicon bm-favicon--remote ${loadedSrc === src ? 'is-loaded' : ''}`}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
        />
      )}
    </span>
  );
}

export default function BookmarkRow({
  bookmark: bm, openPage, onSwitchTab, group, groupPathText, groups, allBookmarks, view, highlighted, query,
  selectMode, selected, focused, inspect, preview, inspecting, located, onToggleSelect, onOpen, onEdit, onDelete,
  onTogglePin, onToggleReadLater, onCopyLink, onMoveToGroup, onRequestCreateGroup, onTagClick,
  onDragStart, onDragOver, onDrop, onDragEnd, isDragging,
}: Props) {
  const [actionsOpen, setActionsOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [tagsExpanded, setTagsExpanded] = React.useState(false);
  const [moveAnchor, setMoveAnchor] = React.useState<DOMRect | null>(null);
  const COLLAPSED_TAGS = 3;
  const hiddenTags = bm.tags.slice(COLLAPSED_TAGS);
  const visibleTags = tagsExpanded || hiddenTags.length === 0 ? bm.tags : bm.tags.slice(0, COLLAPSED_TAGS);
  return (
    <article
      data-bm-id={bm.id}
      className={`bm ${inspecting ? "bm--inspecting" : ""} bm--${view} ${isDragging ? 'bm--dragging' : ''} ${highlighted ? 'bm--hl' : ''} ${bm.pinned ? 'bm--pinned' : ''} ${selected ? 'bm--selected' : ''} ${focused ? 'bm--focused' : ''} ${located ? 'bm--located' : ''} ${selectMode ? 'bm--select' : ''}`}
      draggable={!selectMode}
      aria-selected={selected || undefined}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        onDragStart(bm.id);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver(bm.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(bm.id);
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        if (!selectMode) return;
        // 多选模式下整卡点击即切换勾选，避免误打开
        if ((e.target as HTMLElement).closest('button, a, input')) return;
        onToggleSelect?.(bm, e.shiftKey);
      }}
    >
      {selectMode && (
        <button
          className={`bm__check ${selected ? 'is-checked' : ''}`}
          onClick={(e) => { e.stopPropagation(); onToggleSelect?.(bm, e.shiftKey); }}
          aria-pressed={!!selected}
          aria-label={selected ? `取消选择 ${bm.title}` : `选择 ${bm.title}`}
        >
          {selected && <IconCheck size={11} />}
        </button>
      )}
      <div
        className="bm__main"
        role={preview ? "button" : "link"}
        tabIndex={selectMode ? -1 : 0}
        aria-label={`${preview ? '查看详情' : '打开书签'} ${bm.title}`}
        aria-pressed={preview ? !!inspecting : undefined}
        onDoubleClick={e => {
          if (preview && !selectMode && !(e.target as HTMLElement).closest('button')) onOpen(bm);
        }}
        onClick={() => { if (!selectMode) (preview && inspect ? inspect : onOpen)(bm); }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || selectMode) return;
          if (e.key === 'Enter') onOpen(bm);
          if (preview && e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            inspect?.(bm);
          }
        }}
      >
        <Favicon key={bm.url + bm.favicon} bm={bm} />
        <div className="bm__info">
          <div className="bm__title-row">
            <span className="bm__title" title={bm.title}><Hl text={bm.title} query={query} /></span>
            {openPage && !selectMode && (
              <button className={`bm__open-tab ${openPage.current ? 'is-current' : ''}`}
                aria-label={`切换到已打开的标签页 ${bm.title}`} title="切换到已打开的标签页"
                onKeyDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); onSwitchTab(openPage); }}>
                {openPage.current ? '当前' : '已打开'}
              </button>
            )}
            {bm.pinned && <IconPin size={12} className="bm__pin-mark" />}
            {bm.readLater && <span className="bm__pin-mark" title="稍后阅读"><IconReadingList size={12} /></span>}
            {bm.archived && <span className="bm__pin-mark bm__archived" title="已归档，仍参与同步">归档</span>}
          </div>
          <span className="bm__url"><Hl text={getHost(bm.url)} query={query} /></span>
          {bm.description && <p className="bm__desc"><Hl text={bm.description} query={query} /></p>}
          <div className="bm__meta">
            {group && (
              <span
                className="bm__group"
                style={{ color: group.color }}
                title={groupPathText ? `分组：${groupPathText}` : `分组：${group.name}`}
              >
                <span className="bm__group-dot" style={{ background: group.color }} />
                <span><Hl text={group.name} query={query} /></span>
              </span>
            )}
            {visibleTags.map((t) => (
              <button
                key={t}
                className="bm__tag"
                onClick={(e) => { e.stopPropagation(); onTagClick(t); }}
                title={`筛选标签 ${t}`}
              >
                <IconTag size={10} /> <span><Hl text={t} query={query} /></span>
              </button>
            ))}
            {hiddenTags.length > 0 && (
              <button
                className={`bm__tag bm__tag--more ${tagsExpanded ? 'is-expanded' : ''}`}
                onClick={(e) => { e.stopPropagation(); setTagsExpanded((v) => !v); }}
                title={tagsExpanded ? '收起标签' : `还有 ${hiddenTags.length} 个标签：${hiddenTags.join('、')}`}
                aria-expanded={tagsExpanded}
              >
                {tagsExpanded ? '收起' : `+${hiddenTags.length}`}
              </button>
            )}
            {bm.visits > 0 && (
              <span className="bm__visits" title={`在 Marknest 中打开过 ${bm.visits} 次`}>
                {bm.visits} 次访问
              </span>
            )}
          </div>
        </div>
      </div>

      {!selectMode && (
        <div className="bm__tools"
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActionsOpen(false);
          }}
          onKeyDown={e => {
            if (e.key === 'Escape' && actionsOpen) {
              e.preventDefault();
              e.stopPropagation();
              setActionsOpen(false);
              triggerRef.current?.focus();
            }
          }}>
          {inspect && <button className="icon-btn row-inspect" type="button"
            title={preview ? '在新标签页打开' : '查看详情'}
            aria-label={`${preview ? '打开网页' : '查看详情'} ${bm.title}`}
            onClick={() => preview ? onOpen(bm) : inspect(bm)}>
            {preview ? <IconExternal size={15}/> : <IconReadingList size={15}/>}
          </button>}
          <button ref={triggerRef} className="icon-btn bm__more" title="书签操作"
            aria-label={`书签操作 ${bm.title}`} aria-expanded={actionsOpen}
            onClick={() => setActionsOpen(v => !v)}>
            <IconDots size={17} />
          </button>
          <div className="bm__actions" role="group" aria-label="书签操作" hidden={!actionsOpen}
            onClick={() => {
              setActionsOpen(false);
              triggerRef.current?.focus();
            }}>
            <button
              className={`icon-btn icon-btn--sm ${bm.pinned ? 'is-active' : ''}`}
              onClick={() => onTogglePin(bm)}
              title={bm.pinned ? '取消置顶' : '置顶'}
              aria-label={bm.pinned ? '取消置顶' : '置顶'}
            >
              <IconPin size={14} />
            </button>
            <button
              className={`icon-btn icon-btn--sm ${bm.readLater ? 'is-active' : ''}`}
              onClick={() => onToggleReadLater(bm)}
              title={bm.readLater ? '移出阅读清单（标记已读）' : '加入阅读清单（稍后阅读）'}
              aria-label={bm.readLater ? `把 ${bm.title} 移出阅读清单` : `把 ${bm.title} 加入阅读清单`}
            >
              <IconReadingList size={14} />
            </button>
            <button
              className="icon-btn icon-btn--sm"
              onClick={(e) => setMoveAnchor(e.currentTarget.getBoundingClientRect())}
              title="移动到分组"
              aria-label={`移动「${bm.title}」到其他分组`}
            >
              <IconMoveTo size={14} />
            </button>
            <button
              className="icon-btn icon-btn--sm"
              onClick={() => onCopyLink(bm)}
              title="复制链接"
              aria-label={`复制「${bm.title}」的链接`}
            >
              <IconCopy size={14} />
            </button>
            <button
              className="icon-btn icon-btn--sm"
              onClick={() => onEdit(bm)}
              title="编辑"
              aria-label={`编辑 ${bm.title}`}
            >
              <IconPencil size={14} />
            </button>
            <button
              className="icon-btn icon-btn--sm icon-btn--danger"
              onClick={() => onDelete(bm)}
              title="删除"
              aria-label={`删除 ${bm.title}`}
            >
              <IconTrash size={14} />
            </button>
          </div>
        </div>
      )}

      <button
        className="bm__goto"
        onClick={() => onOpen(bm)}
        title="在新标签页打开"
        aria-label={`在新标签页打开 ${bm.title}`}
      >
        <IconExternal size={14} />
      </button>
      <span className="bm__updated" title="最后更新于">{relativeTime(bm.updatedAt)}</span>

      {moveAnchor && (
        <SaveToGroupMenu
          groups={groups}
          bookmarks={allBookmarks}
          defaultGroupId={bm.groupId}
          anchor={moveAnchor}
          title="移动到分组"
          hierarchical
          onPick={(gid) => {
            setMoveAnchor(null);
            onMoveToGroup(bm.id, gid);
          }}
          onRequestCreate={() => {
            onRequestCreateGroup((g) => onMoveToGroup(bm.id, g.id));
          }}
          onClose={() => setMoveAnchor(null)}
        />
      )}
    </article>
  );
}
